/* eslint-disable @typescript-eslint/no-unsafe-assignment -- Jest asymmetric matchers intentionally return an untyped expected value. */
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { SelfItrService } from './self-itr.service';
import { emptyDraft } from '../domain/itr-domain';

const reviewDraft = () => {
  const d = emptyDraft();
  d.setup.declaration = true;
  d.records = {
    personal: [
      { lastName: 'Sample', fatherName: 'Synthetic Parent', dob: '1990-01-01' },
    ],
    contact: [
      {
        pan: 'ABCDE1234F',
        aadhaar: '123412341234',
        email: 'sample@example.com',
        mobile: '9876543210',
      },
    ],
    address: [
      {
        flat: '1',
        locality: 'Sample',
        city: 'Delhi',
        state: 'Delhi',
        country: 'IN',
        pin: '110001',
      },
    ],
    residency: [{ status: 'resident' }],
    eligibility: [
      {
        director: 'no',
        unlisted: 'no',
        foreignAssets: 'no',
        deferredEsop: 'no',
        tds194N: 'no',
        specialConditions: 'no',
      },
    ],
    banks: [
      {
        bankName: 'Bank',
        ifsc: 'ABCD0123456',
        accountNumber: '12345678',
        accountType: 'savings',
        refund: 'yes',
      },
    ],
  };
  return d;
};

describe('SelfItrService draft security', () => {
  const prisma = {
    user: { findUnique: jest.fn() },
    selfItrCase: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    selfItrAuthorization: { updateMany: jest.fn(), create: jest.fn() },
    selfItrDecision: { create: jest.fn() },
    selfItrDraftVersion: { create: jest.fn() },
    selfItrComputation: { create: jest.fn(), findFirst: jest.fn() },
    selfItrImport: { create: jest.fn() },
    selfItrDocument: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  const storage = { put: jest.fn(), get: jest.fn(), remove: jest.fn() };
  const service = new SelfItrService(prisma as never, storage as never);

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof prisma) => unknown) =>
        await callback(prisma),
    );
  });

  it('returns 404 for another customer’s case', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue(null);
    await expect(service.get(7, 'case-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.selfItrCase.findFirst).toHaveBeenCalledWith({
      where: { id: 'case-1', ownerId: 7 },
    });
  });

  it('calculates a temporary draft without saving a case or computation', () => {
    const result = service.previewDraft(reviewDraft());
    expect(result.draftVersion).toBe(0);
    expect(result.selected.totalTax).toBeDefined();
    expect(prisma.selfItrCase.create).not.toHaveBeenCalled();
    expect(prisma.selfItrComputation.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('previews and applies imports without creating database rows', async () => {
    const buffer = Buffer.from('type,name,amount\nsavings,Example Bank,100.25');
    const file = {
      originalname: 'interest.csv',
      mimetype: 'text/csv',
      buffer,
      size: buffer.length,
    };
    const result = await service.previewTemporaryImport(
      7,
      reviewDraft(),
      file,
      'interest',
      ['records.interest'],
    );
    expect(result.draft?.records.interest[0].amount).toBe('100.25');
    expect(result.receipt).toContain('.');
    expect(prisma.selfItrImport.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects incomplete final submissions before storing files or database rows', async () => {
    await expect(
      service.submitTemporary(7, emptyDraft(), [], {
        categories: [],
        removedDocuments: [],
        imports: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.put).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects preview-only, changed PAN, changed selection, tampered and expired receipts', async () => {
    const draft = reviewDraft();
    const buffer = Buffer.from('type,name,amount\nsavings,Example Bank,100.25');
    const file = { originalname: 'interest.csv', buffer, size: buffer.length };
    const preview = await service.previewTemporaryImport(
      7,
      draft,
      file,
      'interest',
    );
    const applied = await service.previewTemporaryImport(
      7,
      draft,
      file,
      'interest',
      ['records.interest'],
    );
    const submit = (
      receipt: string,
      value = draft,
      paths = ['records.interest'],
    ) =>
      service.submitTemporary(7, value, [], {
        categories: [],
        removedDocuments: [],
        imports: [{ receipt, paths }],
      });
    await expect(submit(preview.receipt)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const other = JSON.parse(JSON.stringify(draft)) as ReturnType<
      typeof reviewDraft
    >;
    other.records.contact[0].pan = 'BCDEF1234G';
    await expect(submit(applied.receipt, other)).rejects.toThrow(
      'Import preview expired or is not valid for this return.',
    );
    await expect(
      submit(applied.receipt, draft, ['records.salary']),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(submit(`${applied.receipt}x`)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 86400001);
    try {
      await expect(submit(applied.receipt)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    } finally {
      now.mockRestore();
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('persists reviewed import provenance once at final submit', async () => {
    const draft = reviewDraft();
    const buffer = Buffer.from('type,name,amount\nsavings,Example Bank,100.25');
    const applied = await service.previewTemporaryImport(
      7,
      draft,
      { originalname: 'interest.csv', buffer, size: buffer.length },
      'interest',
      ['records.interest'],
    );
    prisma.user.findUnique.mockResolvedValue({ accountantId: 42 });
    prisma.selfItrCase.create.mockResolvedValue({ id: 'submitted' });
    prisma.selfItrCase.findUniqueOrThrow.mockResolvedValue({
      id: 'submitted',
      status: 'pending_review',
    });
    // Round-trip the JSON request just as the multipart controller does.
    const request = JSON.parse(JSON.stringify(applied.draft)) as ReturnType<
      typeof reviewDraft
    >;
    await service.submitTemporary(7, request, [], {
      categories: [],
      removedDocuments: [],
      imports: [{ receipt: applied.receipt, paths: ['records.interest'] }],
    });
    expect(prisma.selfItrImport.create).toHaveBeenCalledTimes(1);
    expect(prisma.selfItrImport.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sha256: createHash('sha256').update(buffer).digest('hex'),
        }),
      }),
    );
  });

  it('rejects receipts from a different case version and checks ownership before preview', async () => {
    const draft = reviewDraft();
    const buffer = Buffer.from('type,name,amount\nsavings,Example Bank,100.25');
    const file = { originalname: 'interest.csv', buffer, size: buffer.length };
    prisma.selfItrCase.findFirst.mockResolvedValue(null);
    await expect(
      service.previewTemporaryImport(
        7,
        draft,
        file,
        'interest',
        ['records.interest'],
        { id: 'existing', expectedVersion: 1 },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'existing',
      ownerId: 7,
      draft,
      version: 1,
      status: 'draft',
    });
    const applied = await service.previewTemporaryImport(
      7,
      draft,
      file,
      'interest',
      ['records.interest'],
      { id: 'existing', expectedVersion: 1 },
    );
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'existing',
      ownerId: 7,
      draft,
      version: 2,
      status: 'draft',
    });
    await expect(
      service.submitTemporary(7, draft, [], {
        id: 'existing',
        expectedVersion: 2,
        categories: [],
        removedDocuments: [],
        imports: [{ receipt: applied.receipt, paths: ['records.interest'] }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('persists a complete return and its computation only on final submit', async () => {
    prisma.user.findUnique.mockResolvedValue({ accountantId: 42 });
    prisma.selfItrCase.create.mockResolvedValue({ id: 'submitted' });
    prisma.selfItrCase.findUniqueOrThrow.mockResolvedValue({
      id: 'submitted',
      status: 'pending_review',
    });
    const result = await service.submitTemporary(7, reviewDraft(), [], {
      categories: [],
      removedDocuments: [],
      imports: [],
    });
    expect(result.status).toBe('pending_review');
    expect(prisma.selfItrCase.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          ownerId: 7,
          accountantId: 42,
          status: 'pending_review',
        }),
      }),
    );
    expect(prisma.selfItrComputation.create).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('rejects another user’s import receipt before final persistence', async () => {
    const buffer = Buffer.from('type,name,amount\nsavings,Example Bank,100.25');
    const preview = await service.previewTemporaryImport(
      8,
      reviewDraft(),
      { originalname: 'interest.csv', buffer, size: buffer.length },
      'interest',
    );
    await expect(
      service.submitTemporary(7, reviewDraft(), [], {
        categories: [],
        removedDocuments: [],
        imports: [{ receipt: preview.receipt, paths: ['records.interest'] }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects stale saved-return versions before final persistence', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'existing',
      ownerId: 7,
      version: 4,
      status: 'draft',
    });
    await expect(
      service.submitTemporary(7, reviewDraft(), [], {
        id: 'existing',
        expectedVersion: 3,
        categories: [],
        removedDocuments: [],
        imports: [],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('removes staged PDF storage when final submission rolls back', async () => {
    prisma.user.findUnique.mockResolvedValue({ accountantId: 42 });
    storage.put.mockResolvedValue('staged.pdf');
    storage.remove.mockResolvedValue(undefined);
    prisma.$transaction.mockRejectedValue(new Error('Database unavailable'));
    const buffer = Buffer.from('%PDF-1.4\nexample');
    await expect(
      service.submitTemporary(
        7,
        reviewDraft(),
        [
          {
            originalname: 'form16.pdf',
            mimetype: 'application/pdf',
            buffer,
            size: buffer.length,
          },
        ],
        { categories: ['form16'], removedDocuments: [], imports: [] },
      ),
    ).rejects.toThrow('Database unavailable');
    expect(storage.remove).toHaveBeenCalledWith('staged.pdf');
  });

  it('rejects a stale draft version without creating another revision', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
      version: 3,
    });
    prisma.selfItrCase.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.update(7, 'case-1', 2, { name: 'Sample' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.selfItrDraftVersion.create).not.toHaveBeenCalled();
  });

  it('invalidates approval and authorization on a saved edit', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
      version: 2,
    });
    prisma.selfItrCase.updateMany.mockResolvedValue({ count: 1 });
    prisma.selfItrCase.findUniqueOrThrow.mockResolvedValue({
      id: 'case-1',
      version: 3,
    });
    await service.update(7, 'case-1', 2, { name: 'Corrected' });
    expect(prisma.selfItrCase.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ ownerId: 7, version: 2 }),
        data: expect.objectContaining({
          approvedVersion: null,
          authorizedVersion: null,
          status: 'draft',
        }),
      }),
    );
    expect(prisma.selfItrAuthorization.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { caseId: 'case-1', revokedAt: null },
      }),
    );
  });

  it('preserves approval when a draft is saved without changes', async () => {
    const current = {
      id: 'case-1',
      ownerId: 7,
      version: 2,
      status: 'approved',
      approvedVersion: 2,
      draft: { name: 'Unchanged' },
    };
    prisma.selfItrCase.findFirst.mockResolvedValue(current);
    await expect(
      service.update(7, 'case-1', 2, { name: 'Unchanged' }),
    ).resolves.toBe(current);
    expect(prisma.selfItrCase.updateMany).not.toHaveBeenCalled();
    expect(prisma.selfItrAuthorization.updateMany).not.toHaveBeenCalled();
  });
  it('does not let draft edits forge import provenance or erase the original snapshot', async () => {
    const original = reviewDraft();
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
      version: 2,
      status: 'draft',
      draft: original,
    });
    const modified = structuredClone(original);
    modified.imports.push({
      id: 'fake',
      name: 'fake.json',
      sha256: '0'.repeat(64),
      parser: 'fake',
      appliedAt: '2026-12-06',
      paths: ['records.salary'],
    });
    await expect(
      service.update(7, 'case-1', 2, modified),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update(7, 'case-1', 2, { name: 'Downgraded format' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.selfItrCase.updateMany).not.toHaveBeenCalled();
  });

  it('uses the current accountant assignment when sending a draft for review', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
      version: 2,
      status: 'draft',
      accountantId: null,
      draft: reviewDraft(),
    });
    prisma.user.findUnique.mockResolvedValue({ accountantId: 11 });
    prisma.selfItrCase.updateMany.mockResolvedValue({ count: 1 });
    prisma.selfItrComputation.findFirst.mockResolvedValue({
      result: { issues: [] },
    });
    await service.submitForReview(7, 'case-1', 2);
    expect(prisma.selfItrCase.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'pending_review', accountantId: 11 },
      }),
    );
  });

  it('does not expose an unvalidated tax calculation', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
      version: 2,
    });
    await expect(service.compute(7, 'case-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.selfItrComputation.create).not.toHaveBeenCalled();
  });

  it('rejects non-PDF Form 16 uploads and duplicate PDF hashes', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
    });

    await expect(
      service.uploadDocument(7, 'case-1', {
        originalname: 'fake.pdf',
        mimetype: 'application/pdf',
        size: 10,
        buffer: Buffer.from('NOT_A_PDF!'),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.selfItrDocument.findFirst.mockResolvedValue({ id: 'existing-doc' });
    await expect(
      service.uploadDocument(7, 'case-1', {
        originalname: 'form16.pdf',
        mimetype: 'application/pdf',
        size: 16,
        buffer: Buffer.from('%PDF-1.4 sample!'),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('requires approval and blocks authorization until calculations are validated', async () => {
    await expect(
      service.authorize(7, 'case-1', 2, false),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
      version: 2,
    });
    await expect(
      service.authorize(7, 'case-1', 2, true),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
      version: 2,
      approvedVersion: 2,
      status: 'approved',
    });
    await expect(
      service.authorize(7, 'case-1', 2, true),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.selfItrAuthorization.create).not.toHaveBeenCalled();
  });

  it('requires owner access and verifies the private document hash', async () => {
    const buffer = Buffer.from('%PDF-1.4 sample');
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    prisma.selfItrCase.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.downloadDocument(99, 'case-1', 'doc-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.get).not.toHaveBeenCalled();

    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
    });
    prisma.selfItrDocument.findFirst.mockResolvedValue({
      id: 'doc-1',
      caseId: 'case-1',
      objectKey: 'private.pdf',
      sha256,
    });
    storage.get.mockResolvedValue(buffer);
    await expect(
      service.downloadDocument(7, 'case-1', 'doc-1'),
    ).resolves.toEqual(buffer);
  });

  it('returns 404 when an accountant is not assigned to the case', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue(null);
    await expect(service.getAssigned(42, 'case-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.selfItrCase.findFirst).toHaveBeenCalledWith({
      where: { id: 'case-1', accountantId: 42 },
    });
  });

  it('records accountant approval for only the reviewed draft version', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      accountantId: 42,
      version: 4,
      status: 'pending_review',
    });
    prisma.selfItrCase.updateMany.mockResolvedValue({ count: 1 });
    prisma.selfItrCase.findUniqueOrThrow.mockResolvedValue({
      id: 'case-1',
      status: 'approved',
      approvedVersion: 4,
    });
    await service.decide(42, 'case-1', 4, 'approved', 'Verified');
    expect(prisma.selfItrCase.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          accountantId: 42,
          version: 4,
          status: 'pending_review',
        }),
        data: expect.objectContaining({
          approvedVersion: 4,
          authorizedVersion: null,
        }),
      }),
    );
    expect(prisma.selfItrDecision.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          accountantId: 42,
          draftVersion: 4,
          decision: 'approved',
        }),
      }),
    );
  });

  it('validates financial year, draft shape, and duplicate returns on create', async () => {
    await expect(
      service.create(7, 'FY 2024–25', { name: 'Sample' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.create(7, 'FY 2025–26', ['invalid']),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.user.findUnique.mockResolvedValue({ accountantId: 11 });
    prisma.selfItrCase.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.create(7, 'FY 2025–26', { name: 'Sample' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects edits, uploads, and deletions on a filed return before touching storage', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
      version: 2,
      status: 'filed',
      draft: { name: 'Filed' },
    });

    await expect(
      service.update(7, 'case-1', 2, { name: 'Changed' }),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.uploadDocument(7, 'case-1', {
        originalname: 'form16.pdf',
        mimetype: 'application/pdf',
        size: 16,
        buffer: Buffer.from('%PDF-1.4 sample!'),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(storage.put).not.toHaveBeenCalled();

    await expect(
      service.deleteDocument(7, 'case-1', 'doc-1'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('sanitizes document names and cleans up stored objects if upload transaction fails', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
      version: 2,
      status: 'draft',
      draft: { name: 'Sample' },
    });
    prisma.selfItrDocument.findFirst.mockResolvedValue(null);
    storage.put.mockResolvedValue('stored-key.pdf');
    prisma.selfItrCase.updateMany.mockResolvedValue({ count: 0 });
    storage.remove.mockResolvedValue(undefined);

    await expect(
      service.uploadDocument(7, 'case-1', {
        originalname: '/',
        mimetype: 'application/pdf',
        size: 16,
        buffer: Buffer.from('%PDF-1.4 sample!'),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(storage.remove).toHaveBeenCalledWith('stored-key.pdf');

    prisma.selfItrCase.updateMany.mockResolvedValue({ count: 1 });
    prisma.selfItrDocument.create.mockResolvedValue({ id: 'doc-1' });
    await service.uploadDocument(7, 'case-1', {
      originalname: 'C:\\fakepath\\/',
      mimetype: 'application/pdf',
      size: 16,
      buffer: Buffer.from('%PDF-1.4 sample!'),
    });
    expect(prisma.selfItrDocument.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ name: 'form16.pdf' }),
      }),
    );
  });

  it('deletes document, bumps version, and removes private storage object', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
      version: 2,
      status: 'approved',
      draft: { name: 'Sample' },
    });
    prisma.selfItrDocument.findFirst.mockResolvedValue({
      id: 'doc-1',
      caseId: 'case-1',
      objectKey: 'private.pdf',
    });
    prisma.selfItrCase.updateMany.mockResolvedValue({ count: 1 });
    storage.remove.mockResolvedValue(undefined);

    await expect(service.deleteDocument(7, 'case-1', 'doc-1')).resolves.toEqual(
      { deleted: true, id: 'doc-1' },
    );
    expect(prisma.selfItrDraftVersion.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ version: 3 }),
      }),
    );
    expect(storage.remove).toHaveBeenCalledWith('private.pdf');
  });

  it('rejects document deletion while the return is pending_review', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
      version: 2,
      status: 'pending_review',
    });

    await expect(
      service.deleteDocument(7, 'case-1', 'doc-1', 2),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects document downloads when the stored SHA-256 digest mismatches', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
    });
    prisma.selfItrDocument.findFirst.mockResolvedValue({
      id: 'doc-1',
      caseId: 'case-1',
      objectKey: 'private.pdf',
      sha256: '0'.repeat(64),
    });
    storage.get.mockResolvedValue(Buffer.from('%PDF-1.4 tampered'));

    await expect(
      service.downloadDocument(7, 'case-1', 'doc-1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('requires an assigned accountant and draft status when submitting for review', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      ownerId: 7,
      version: 2,
      status: 'draft',
      draft: reviewDraft(),
    });
    prisma.user.findUnique.mockResolvedValue({ accountantId: null });
    prisma.selfItrComputation.findFirst.mockResolvedValue({
      result: { issues: [] },
    });
    await expect(
      service.submitForReview(7, 'case-1', 2),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.user.findUnique.mockResolvedValue({ accountantId: 11 });
    prisma.selfItrCase.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.submitForReview(7, 'case-1', 2),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('validates pending_review status and message when requesting a revision', async () => {
    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      accountantId: 42,
      version: 4,
      status: 'draft',
    });
    await expect(
      service.decide(42, 'case-1', 4, 'revision_requested', 'Fix PAN'),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.selfItrCase.findFirst.mockResolvedValue({
      id: 'case-1',
      accountantId: 42,
      version: 4,
      status: 'pending_review',
    });
    await expect(
      service.decide(42, 'case-1', 4, 'revision_requested', '   '),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.selfItrCase.updateMany.mockResolvedValue({ count: 1 });
    prisma.selfItrCase.findUniqueOrThrow.mockResolvedValue({
      id: 'case-1',
      status: 'revision_requested',
      approvedVersion: null,
    });
    await service.decide(42, 'case-1', 4, 'revision_requested', '  Fix PAN  ');
    expect(prisma.selfItrDecision.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          decision: 'revision_requested',
          message: 'Fix PAN',
        }),
      }),
    );
  });
});
