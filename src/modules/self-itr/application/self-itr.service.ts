import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, type SelfItrCase } from '@prisma/client';
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'crypto';
import { isDeepStrictEqual } from 'node:util';
import { PrismaService } from '../../../shared/database/prisma.service';
import { SelfItrPrivateStorage } from '../infrastructure/storage/private-storage.service';
import {
  MODULES,
  migrateDraft,
  type ItrForm,
  type ItrDraft,
  type Issue,
} from '../domain/itr-domain';
import { assertSafeJson, validateDraft } from '../domain/itr-validation';
import { generateGuidedSchedules } from './itr-prefill';
import {
  calculateReturn,
  RULES_VERSION,
  type ItrComputation,
} from '../domain/itr-calculation';
import {
  guidedStateCode,
  officialSchema,
  SCHEMA_FILES,
  validateCompleteOfficial,
  validateOfficial,
} from '../infrastructure/schemas/itr-schema';
import {
  mergeImport,
  parseImport,
  type ImportFile,
  type ImportPayload,
} from '../infrastructure/imports/itr-import';

const FINANCIAL_YEAR = 'FY 2025–26';
const ASSESSMENT_YEAR = 'AY 2026–27';
const MAX_DRAFT_BYTES = 2 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

@Injectable()
export class SelfItrService {
  private readonly previewKey = process.env.JWT_SECRET
    ? createHash('sha256')
        .update('self-itr-import-preview-v1:')
        .update(process.env.JWT_SECRET)
        .digest()
    : randomBytes(32);

  previewDraft(value: unknown) {
    this.assertDraft(value);
    return calculateReturn(migrateDraft(value), 0);
  }

  previewPayload(value: unknown) {
    this.assertDraft(value);
    const draft = migrateDraft(value);
    const form = calculateReturn(draft, 0).form;
    const root: Record<string, unknown> = structuredClone(draft.official);
    const issues: Issue[] = validateDraft(draft, true);
    const objectAt = (parent: Record<string, unknown>, key: string) => {
      const current = parent[key];
      if (current && typeof current === 'object' && !Array.isArray(current))
        return current as Record<string, unknown>;
      if (current !== undefined) return null;
      const created: Record<string, unknown> = {};
      parent[key] = created;
      return created;
    };
    const parent =
      form === 'ITR2' || form === 'ITR3' ? objectAt(root, 'PartA_GEN1') : root;
    const personal = parent && objectAt(parent, 'PersonalInfo');
    const name = personal && objectAt(personal, 'AssesseeName');
    const put = (
      target: Record<string, unknown> | null,
      key: string,
      input: string | number | undefined,
      path: string,
    ) => {
      if (
        !target ||
        input === undefined ||
        (typeof input === 'string' && !input.trim())
      )
        return;
      if (target[key] !== undefined && target[key] !== input) {
        issues.push({
          fieldPath: path,
          severity: 'error',
          message:
            'Guided and official values differ. Reconcile them before using the draft.',
        });
      } else target[key] = input;
    };
    const p = draft.records.personal?.[0];
    const contact = draft.records.contact?.[0];
    put(name, 'FirstName', p?.firstName, 'records.personal');
    put(name, 'MiddleName', p?.middleName, 'records.personal');
    put(name, 'SurNameOrOrgName', p?.lastName, 'records.personal');
    put(personal, 'DOB', p?.dob, 'records.personal');
    put(personal, 'PAN', contact?.pan, 'records.contact');
    put(personal, 'AadhaarCardNo', contact?.aadhaar, 'records.contact');
    const address = personal && objectAt(personal, 'Address');
    const a = draft.records.address?.[0];
    put(address, 'ResidenceNo', a?.flat, 'records.address');
    put(address, 'RoadOrStreet', a?.street, 'records.address');
    put(address, 'LocalityOrArea', a?.locality, 'records.address');
    put(address, 'CityOrTownOrDistrict', a?.city, 'records.address');
    if (a?.state) {
      put(
        address,
        'StateCode',
        guidedStateCode(a.state, address?.StateCode),
        'records.address',
      );
    }
    if (a?.pin && /^[1-9]\d{5}$/.test(a.pin))
      put(address, 'PinCode', Number(a.pin), 'records.address');
    put(address, 'EmailAddress', contact?.email, 'records.contact');
    put(address, 'EmailAddressSec', contact?.alternateEmail, 'records.contact');
    if (contact?.mobile && /^[1-9]\d{9}$/.test(contact.mobile))
      put(address, 'MobileNo', Number(contact.mobile), 'records.contact');
    if (
      contact?.alternateMobile &&
      /^[1-9]\d{9}$/.test(contact.alternateMobile)
    )
      put(
        address,
        'MobileNoSec',
        Number(contact.alternateMobile),
        'records.contact',
      );
    if (
      Object.keys(draft.records).some(
        (key) =>
          !['personal', 'contact'].includes(key) && draft.records[key]?.length,
      )
    )
      issues.push({
        fieldPath: 'official',
        severity: 'warning',
        message:
          'Some schedule fields are generated from your entries. Complete the remaining schedules and reconcile all amounts in Advanced schedules.',
      });
    issues.push(...generateGuidedSchedules(draft, form, root));
    const schemaIssues = validateCompleteOfficial(root, form);
    return {
      form,
      payload: { ITR: { [form]: root } },
      schemaIssues,
      issues,
      filingReady: false as const,
      source: SCHEMA_FILES[form].url,
    };
  }

  async previewTemporaryImport(
    ownerId: number,
    value: unknown,
    file: ImportFile,
    moduleId?: string,
    paths?: string[],
    context: { id?: string; expectedVersion?: number } = {},
    sourceFormat?: string,
  ) {
    this.assertDraft(value);
    if (
      !context ||
      typeof context !== 'object' ||
      Array.isArray(context) ||
      (context.id !== undefined && typeof context.id !== 'string') ||
      (context.id !== undefined &&
        (!Number.isInteger(context.expectedVersion) ||
          Number(context.expectedVersion) < 1)) ||
      (context.id === undefined && context.expectedVersion !== undefined)
    )
      throw new BadRequestException('Invalid import return context.');
    if (context.id) {
      const current = await this.get(ownerId, context.id);
      if (
        current.version !== context.expectedVersion ||
        !['draft', 'revision_requested'].includes(current.status)
      )
        throw new ConflictException(
          'The return changed. Reload before importing.',
        );
    }
    const draft = migrateDraft(value);
    const preview = await parseImport(file, draft, moduleId, sourceFormat);
    if (
      paths &&
      (!paths.length ||
        paths.length > 100 ||
        new Set(paths).size !== paths.length ||
        paths.some((path) => !preview.paths.includes(path)))
    )
      throw new BadRequestException('Select valid, unique import sections.');
    const metadata = {
      ownerId,
      name: preview.name,
      sha256: preview.sha256,
      parser: preview.parser,
      availablePaths: preview.paths,
      selectedPaths: paths || [],
      year: draft.year,
      pan: draft.records.contact?.[0]?.pan || '',
      caseId: context.id || null,
      version: context.expectedVersion || 0,
      receiptVersion: 2,
      rulesVersion: RULES_VERSION,
      expiresAt: Date.now() + 86400000,
    };
    const encoded = Buffer.from(JSON.stringify(metadata)).toString('base64url');
    const signature = createHmac('sha256', this.previewKey)
      .update(encoded)
      .digest('base64url');
    return {
      ...preview,
      receipt: `${encoded}.${signature}`,
      ...(paths ? { draft: mergeImport(draft, preview.payload, paths) } : {}),
    };
  }

  private readReceipt(
    ownerId: number,
    receipt: string,
    paths: string[],
    draft: ItrDraft,
    caseId: string | null,
    version: number,
  ) {
    const [encoded, signature, extra] = receipt.split('.');
    if (!encoded || !signature || extra || receipt.length > 20000)
      throw new BadRequestException(
        'Preview this import again before submitting.',
      );
    const expected = createHmac('sha256', this.previewKey)
      .update(encoded)
      .digest();
    const received = Buffer.from(signature, 'base64url');
    if (
      received.length !== expected.length ||
      !timingSafeEqual(received, expected)
    )
      throw new BadRequestException(
        'Preview this import again before submitting.',
      );
    const meta = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as {
      ownerId: number;
      name: string;
      sha256: string;
      parser: string;
      availablePaths: string[];
      selectedPaths: string[];
      year: string;
      pan: string;
      caseId: string | null;
      version: number;
      receiptVersion: number;
      rulesVersion: string;
      expiresAt: number;
    };
    if (
      meta.ownerId !== ownerId ||
      meta.receiptVersion !== 2 ||
      meta.rulesVersion !== RULES_VERSION ||
      meta.year !== draft.year ||
      meta.pan !== (draft.records.contact?.[0]?.pan || '') ||
      meta.caseId !== caseId ||
      meta.version !== version ||
      !Array.isArray(meta.selectedPaths) ||
      meta.selectedPaths.length !== paths.length ||
      paths.some((path) => !meta.selectedPaths.includes(path)) ||
      meta.expiresAt < Date.now() ||
      !paths.length ||
      paths.length > 100 ||
      new Set(paths).size !== paths.length ||
      paths.some((path) => !meta.availablePaths.includes(path))
    )
      throw new BadRequestException(
        'Import preview expired or is not valid for this return.',
      );
    return {
      id: randomUUID(),
      name: meta.name,
      sha256: meta.sha256,
      parser: meta.parser,
      appliedAt: new Date().toISOString(),
      paths,
    };
  }

  async submitTemporary(
    ownerId: number,
    value: unknown,
    files: ImportFile[],
    rawOptions: unknown,
  ) {
    this.assertDraft(value);
    if (
      !rawOptions ||
      typeof rawOptions !== 'object' ||
      Array.isArray(rawOptions)
    )
      throw new BadRequestException('Invalid submission options.');
    const raw = rawOptions as Record<string, unknown>;
    const strings = (items: unknown): items is string[] =>
      Array.isArray(items) &&
      items.every((item: unknown) => typeof item === 'string');
    if (
      !strings(raw.categories) ||
      !strings(raw.removedDocuments) ||
      !Array.isArray(raw.imports) ||
      raw.imports.some(
        (item: unknown) =>
          !item ||
          typeof item !== 'object' ||
          typeof (item as Record<string, unknown>).receipt !== 'string' ||
          !strings((item as Record<string, unknown>).paths),
      ) ||
      (raw.id !== undefined && typeof raw.id !== 'string') ||
      (raw.id !== undefined &&
        (!Number.isInteger(raw.expectedVersion) ||
          Number(raw.expectedVersion) < 1))
    )
      throw new BadRequestException('Invalid submission options.');
    const options = raw as unknown as {
      id?: string;
      expectedVersion?: number;
      categories: string[];
      removedDocuments: string[];
      imports: Array<{ receipt: string; paths: string[] }>;
    };
    if (
      files.length > 10 ||
      options.categories.length !== files.length ||
      options.imports.length > 30 ||
      options.removedDocuments.length > 100
    )
      throw new BadRequestException('Invalid submission attachments.');
    const current = options.id ? await this.get(ownerId, options.id) : null;
    if (
      current &&
      (current.version !== options.expectedVersion ||
        !['draft', 'revision_requested'].includes(current.status))
    )
      throw new ConflictException(
        'The return changed or cannot be edited. Reload before submitting.',
      );
    const draft = migrateDraft(value);
    const original = current ? migrateDraft(current.draft) : null;
    if (
      !isDeepStrictEqual(draft.imports, original?.imports || []) ||
      !isDeepStrictEqual(draft.legacy, original?.legacy)
    )
      throw new BadRequestException(
        'Import history and original snapshots are managed by the server.',
      );
    const imports = options.imports.map((item) =>
      this.readReceipt(
        ownerId,
        item.receipt,
        item.paths,
        draft,
        current?.id || null,
        current?.version || 0,
      ),
    );
    const hashes = new Set(draft.imports.map((item) => item.sha256));
    for (const item of imports) {
      if (hashes.has(item.sha256))
        throw new BadRequestException('This import has already been applied.');
      hashes.add(item.sha256);
      draft.imports.push(item);
    }
    const version = current ? current.version + 1 : 1;
    const computation = calculateReturn(draft, version);
    const issues = [...validateDraft(draft, true), ...computation.issues];
    if (issues.some((issue) => issue.severity === 'error'))
      throw new BadRequestException({
        message: 'Complete required details before submitting.',
        issues,
      });
    const owner = await this.prisma.user.findUnique({
      where: { id: ownerId },
      select: { accountantId: true },
    });
    if (!owner?.accountantId)
      throw new BadRequestException(
        'An accountant must be assigned before review.',
      );
    const existingDocuments = current
      ? await this.prisma.selfItrDocument.findMany({
          where: { caseId: current.id },
        })
      : [];
    if (
      options.removedDocuments.some(
        (id) => !existingDocuments.some((doc) => doc.id === id),
      )
    )
      throw new BadRequestException('Document not found in this return.');
    const documentHashes = new Set(
      existingDocuments
        .filter((doc) => !options.removedDocuments.includes(doc.id))
        .map((doc) => doc.sha256),
    );
    const attachments = files.map((file, index) => {
      const category = options.categories[index];
      if (
        ![
          'form16',
          'annexure',
          'ais',
          '26as',
          'investment',
          'deduction',
          'other',
        ].includes(category) ||
        !file.buffer?.length ||
        file.buffer.length > MAX_DOCUMENT_BYTES ||
        file.mimetype !== 'application/pdf' ||
        file.buffer.subarray(0, 5).toString('ascii') !== '%PDF-'
      )
        throw new BadRequestException(
          'Attach valid PDF files under 5 MB with supported categories.',
        );
      const sha256 = createHash('sha256').update(file.buffer).digest('hex');
      if (documentHashes.has(sha256))
        throw new BadRequestException('Duplicate supporting PDF.');
      documentHashes.add(sha256);
      return {
        buffer: file.buffer,
        name: (file.originalname?.split(/[\\/]/).pop() || 'document.pdf').slice(
          0,
          255,
        ),
        size: file.buffer.length,
        category,
        sha256,
      };
    });
    const objectKeys: string[] = [];
    try {
      for (const file of attachments)
        objectKeys.push(await this.storage.put(file.buffer));
      const result = await this.prisma.$transaction(async (tx) => {
        let id: string;
        if (current) {
          const lock = await tx.selfItrCase.updateMany({
            where: {
              id: current.id,
              ownerId,
              version: current.version,
              status: { in: ['draft', 'revision_requested'] },
            },
            data: { updatedAt: new Date() },
          });
          if (lock.count !== 1)
            throw new ConflictException(
              'The return changed during submission.',
            );
          await this.bumpDraftVersion(tx, {
            id: current.id,
            ownerId,
            expectedVersion: current.version,
            draft,
            snapshot: draft,
            conflictMessage: 'The return changed during submission.',
          });
          id = current.id;
          await tx.selfItrCase.updateMany({
            where: { id, ownerId, version },
            data: {
              status: 'pending_review',
              accountantId: owner.accountantId,
            },
          });
        } else {
          const created = await tx.selfItrCase.create({
            data: {
              ownerId,
              accountantId: owner.accountantId,
              financialYear: FINANCIAL_YEAR,
              assessmentYear: ASSESSMENT_YEAR,
              status: 'pending_review',
              draft,
              revisions: {
                create: {
                  version,
                  snapshot: draft,
                },
              },
            },
          });
          id = created.id;
        }
        await tx.selfItrComputation.create({
          data: {
            caseId: id,
            draftVersion: version,
            rulesVersion: RULES_VERSION,
            result: computation as unknown as Prisma.InputJsonValue,
          },
        });
        for (const imported of imports)
          await tx.selfItrImport.create({
            data: {
              id: imported.id,
              caseId: id,
              draftVersion: version,
              name: imported.name,
              sha256: imported.sha256,
              parser: imported.parser,
              warnings: [],
              payload: { paths: imported.paths },
              appliedAt: new Date(imported.appliedAt),
            },
          });
        for (let index = 0; index < attachments.length; index++) {
          const { name, size, category, sha256 } = attachments[index];
          const metadata = { name, size, category, sha256 };
          await tx.selfItrDocument.create({
            data: {
              ...metadata,
              caseId: id,
              objectKey: objectKeys[index],
              mimeType: 'application/pdf',
            },
          });
        }
        if (options.removedDocuments.length)
          await tx.selfItrDocument.deleteMany({
            where: { caseId: id, id: { in: options.removedDocuments } },
          });
        return tx.selfItrCase.findUniqueOrThrow({ where: { id } });
      });
      for (const doc of existingDocuments.filter((item) =>
        options.removedDocuments.includes(item.id),
      ))
        await this.storage.remove(doc.objectKey).catch(() => undefined);
      return result;
    } catch (error) {
      await Promise.all(
        objectKeys.map((key) =>
          this.storage.remove(key).catch(() => undefined),
        ),
      );
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(
          'A return already exists. Reload before submitting again.',
        );
      throw error;
    }
  }
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: SelfItrPrivateStorage,
  ) {}

  private assertDraft(
    value: unknown,
  ): asserts value is Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException('Draft must be an object.');
    }
    if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_DRAFT_BYTES) {
      throw new BadRequestException('Draft is too large.');
    }
    try {
      assertSafeJson(value);
    } catch {
      throw new BadRequestException('Invalid draft structure.');
    }
    if ((value as Record<string, unknown>).schemaVersion === 2) {
      const raw = value as Record<string, unknown>;
      if (
        !raw.records ||
        Array.isArray(raw.records) ||
        typeof raw.records !== 'object' ||
        !raw.setup ||
        Array.isArray(raw.setup) ||
        typeof raw.setup !== 'object' ||
        !raw.official ||
        Array.isArray(raw.official) ||
        typeof raw.official !== 'object' ||
        !Array.isArray(raw.imports)
      )
        throw new BadRequestException('Invalid versioned draft.');
      const issues = validateDraft(migrateDraft(value));
      const normalized = migrateDraft(value);
      const explicitForm = Object.keys(normalized.official)
        .find((k) => /^Form_ITR[1-4]$/.test(k))
        ?.slice(5) as ItrForm | undefined;
      if (
        !issues.some((issue) => issue.severity === 'error') &&
        Object.keys(normalized.official).length
      )
        issues.push(
          ...validateOfficial(
            normalized.official,
            explicitForm || calculateReturn(normalized, 0).form,
          ),
        );
      if (issues.some((i) => i.severity === 'error'))
        throw new BadRequestException({
          message: 'Correct invalid field values before saving.',
          issues,
        });
    }
  }

  private assertExpectedVersion(expectedVersion: number): void {
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
      throw new BadRequestException('A valid expectedVersion is required.');
    }
  }

  private async bumpDraftVersion(
    tx: Prisma.TransactionClient,
    params: {
      id: string;
      ownerId: number;
      expectedVersion: number;
      snapshot: Prisma.InputJsonValue;
      draft?: Prisma.InputJsonValue;
      conflictMessage: string;
    },
  ): Promise<void> {
    const changed = await tx.selfItrCase.updateMany({
      where: {
        id: params.id,
        ownerId: params.ownerId,
        version: params.expectedVersion,
        status: { not: 'filed' },
      },
      data: {
        ...(params.draft !== undefined ? { draft: params.draft } : {}),
        version: { increment: 1 },
        status: 'draft',
        approvedVersion: null,
        authorizedVersion: null,
      },
    });
    if (changed.count !== 1) {
      throw new ConflictException(params.conflictMessage);
    }
    await tx.selfItrAuthorization.updateMany({
      where: { caseId: params.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.selfItrDraftVersion.create({
      data: {
        caseId: params.id,
        version: params.expectedVersion + 1,
        snapshot: params.snapshot,
      },
    });
  }

  async create(ownerId: number, financialYear: string, draft: unknown) {
    if (financialYear !== FINANCIAL_YEAR) {
      throw new BadRequestException('This financial year is not supported.');
    }
    this.assertDraft(draft);
    if (
      draft.schemaVersion === 2 &&
      (migrateDraft(draft).imports.length || migrateDraft(draft).legacy)
    )
      throw new BadRequestException(
        'Import history and original snapshots are managed by the server.',
      );
    const owner = await this.prisma.user.findUnique({
      where: { id: ownerId },
      select: { accountantId: true },
    });
    if (!owner) throw new NotFoundException('Account not found.');
    try {
      return await this.prisma.selfItrCase.create({
        data: {
          ownerId,
          accountantId: owner.accountantId,
          financialYear,
          assessmentYear: ASSESSMENT_YEAR,
          draft: draft as Prisma.InputJsonValue,
          revisions: {
            create: { version: 1, snapshot: draft as Prisma.InputJsonValue },
          },
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A return for this financial year already exists.',
        );
      }
      throw error;
    }
  }

  private selectYearHistory(where: Prisma.SelfItrCaseWhereInput) {
    return this.prisma.selfItrCase.findMany({
      where,
      orderBy: [{ financialYear: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        financialYear: true,
        assessmentYear: true,
        status: true,
        version: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  list(ownerId: number) {
    return this.selectYearHistory({ ownerId });
  }

  listProfileHistory(ownerId: number, accountantId: number | null) {
    if (accountantId === null) return this.selectYearHistory({ ownerId });
    return this.selectYearHistory({
      ownerId,
      accountantId,
      owner: { accountantId },
    });
  }

  async get(ownerId: number, id: string): Promise<SelfItrCase> {
    const found = await this.prisma.selfItrCase.findFirst({
      where: { id, ownerId },
    });
    if (!found) throw new NotFoundException('Return not found.');
    return found;
  }

  async update(
    ownerId: number,
    id: string,
    expectedVersion: number,
    draft: unknown,
    transaction?: Prisma.TransactionClient,
  ) {
    this.assertDraft(draft);
    this.assertExpectedVersion(expectedVersion);
    const current = transaction
      ? await transaction.selfItrCase.findFirst({ where: { id, ownerId } })
      : await this.get(ownerId, id);
    if (!current) throw new NotFoundException('Return not found.');
    if (current.status === 'filed') {
      throw new ConflictException('A filed return cannot be modified.');
    }
    if (current.version !== expectedVersion) {
      throw new ConflictException(
        'The return changed. Reload it before saving.',
      );
    }
    if (
      current.draft &&
      typeof current.draft === 'object' &&
      !Array.isArray(current.draft) &&
      current.draft.schemaVersion === 2 &&
      draft.schemaVersion !== 2
    )
      throw new BadRequestException(
        'This return requires the current draft format. Reload before editing.',
      );
    if (draft.schemaVersion === 2) {
      const incoming = migrateDraft(draft);
      const original = migrateDraft(current.draft);
      if (
        !isDeepStrictEqual(incoming.imports, original.imports) ||
        !isDeepStrictEqual(incoming.legacy, original.legacy)
      )
        throw new BadRequestException(
          'Import history and original snapshots cannot be changed by a draft edit.',
        );
    }
    if (isDeepStrictEqual(current.draft, draft)) return current;
    const apply = async (tx: Prisma.TransactionClient) => {
      await this.bumpDraftVersion(tx, {
        id,
        ownerId,
        expectedVersion,
        draft: draft as Prisma.InputJsonValue,
        snapshot: draft as Prisma.InputJsonValue,
        conflictMessage: 'The return changed. Reload it before saving.',
      });
      return tx.selfItrCase.findUniqueOrThrow({ where: { id } });
    };
    return transaction ? apply(transaction) : this.prisma.$transaction(apply);
  }

  async filingStatus(ownerId: number, id: string) {
    const filingCase = await this.get(ownerId, id);
    return {
      caseId: filingCase.id,
      status: filingCase.status,
      version: filingCase.version,
      approvedVersion: filingCase.approvedVersion,
      authorizedVersion: filingCase.authorizedVersion,
      filingEnabled: false,
      message:
        'Filing is unavailable until an authorized provider and release checks are complete.',
    };
  }

  config(form: ItrForm = 'ITR1') {
    if (!Object.prototype.hasOwnProperty.call(SCHEMA_FILES, form))
      throw new BadRequestException('Unsupported ITR form.');
    const official = officialSchema(form);
    return {
      year: FINANCIAL_YEAR,
      assessmentYear: ASSESSMENT_YEAR,
      modules: MODULES,
      rulesVersion: RULES_VERSION,
      form,
      source: SCHEMA_FILES[form],
      fields: official.fields,
      tree: official.tree,
      filingEnabled: false,
    };
  }

  async validate(ownerId: number, id: string, expectedVersion: number) {
    const current = await this.get(ownerId, id);
    if (current.version !== expectedVersion)
      throw new ConflictException(
        'The return changed. Reload before validating.',
      );
    return {
      draftVersion: current.version,
      issues: validateDraft(migrateDraft(current.draft), true),
    };
  }

  async compute(ownerId: number, id: string, expectedVersion?: number) {
    const current = await this.get(ownerId, id);
    if (expectedVersion === undefined || current.version !== expectedVersion)
      throw new ConflictException(
        'The return changed. Save and reload before calculating.',
      );
    this.assertDraft(current.draft);
    const result = calculateReturn(
      migrateDraft(current.draft),
      current.version,
    );
    return this.prisma.$transaction(async (tx) => {
      const lock = await tx.selfItrCase.updateMany({
        where: { id, ownerId, version: expectedVersion },
        data: { updatedAt: new Date() },
      });
      if (lock.count !== 1)
        throw new ConflictException('The return changed during calculation.');
      const computation = await tx.selfItrComputation.create({
        data: {
          caseId: id,
          draftVersion: current.version,
          rulesVersion: RULES_VERSION,
          result: result as unknown as Prisma.InputJsonValue,
        },
      });
      return { ...result, computationId: computation.id };
    });
  }

  async reviewData(actorId: number, id: string, accountant = false) {
    const current = accountant
      ? await this.getAssigned(actorId, id)
      : await this.get(actorId, id);
    const [computation, history] = await Promise.all([
      this.prisma.selfItrComputation.findFirst({
        where: {
          caseId: id,
          draftVersion: current.version,
          rulesVersion: RULES_VERSION,
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.selfItrDecision.findMany({
        where: { caseId: id },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return {
      draftVersion: current.version,
      computation: computation
        ? { ...(computation.result as object), computationId: computation.id }
        : null,
      history,
    };
  }

  async previewImport(
    ownerId: number,
    id: string,
    expectedVersion: number,
    file: ImportFile,
    moduleId?: string,
    sourceFormat?: string,
  ) {
    const current = await this.get(ownerId, id);
    if (current.version !== expectedVersion)
      throw new ConflictException('Save and reload before importing.');
    const preview = await parseImport(
      file,
      migrateDraft(current.draft),
      moduleId,
      sourceFormat,
    );
    const duplicate = await this.prisma.selfItrImport.findUnique({
      where: { caseId_sha256: { caseId: id, sha256: preview.sha256 } },
    });
    if (duplicate) {
      if (duplicate.appliedAt)
        throw new ConflictException(
          'This file has already been applied to your return.',
        );
      const refreshed = await this.prisma.selfItrImport.update({
        where: { id: duplicate.id },
        data: {
          draftVersion: current.version,
          payload: preview.payload,
          warnings: preview.warnings,
        },
      });
      return { ...refreshed, paths: preview.paths };
    }
    const batch = await this.prisma.selfItrImport.create({
      data: {
        caseId: id,
        draftVersion: current.version,
        name: preview.name,
        sha256: preview.sha256,
        parser: preview.parser,
        payload: preview.payload,
        warnings: preview.warnings,
      },
    });
    return { ...batch, paths: preview.paths };
  }

  async applyImport(
    ownerId: number,
    id: string,
    importId: string,
    expectedVersion: number,
    paths: string[],
  ) {
    const current = await this.get(ownerId, id);
    if (current.version !== expectedVersion)
      throw new ConflictException(
        'The return changed. Preview the import again.',
      );
    const batch = await this.prisma.selfItrImport.findFirst({
      where: { id: importId, caseId: id },
    });
    if (!batch) throw new NotFoundException('Import not found.');
    if (batch.appliedAt || batch.draftVersion !== expectedVersion)
      throw new ConflictException(
        'Import was already applied or its preview is stale.',
      );
    if (
      !paths.length ||
      paths.length > 100 ||
      new Set(paths).size !== paths.length
    )
      throw new BadRequestException(
        'Select at least one unique import section.',
      );
    const draft = mergeImport(
      migrateDraft(current.draft),
      batch.payload as unknown as ImportPayload,
      paths,
    );
    draft.imports.push({
      id: batch.id,
      name: batch.name,
      sha256: batch.sha256,
      parser: batch.parser,
      appliedAt: new Date().toISOString(),
      paths,
    });
    this.assertDraft(draft);
    return this.prisma.$transaction(async (tx) => {
      await this.bumpDraftVersion(tx, {
        id,
        ownerId,
        expectedVersion,
        draft: draft,
        snapshot: draft,
        conflictMessage: 'The return changed during import.',
      });
      await tx.selfItrImport.update({
        where: { id: batch.id },
        data: { appliedAt: new Date() },
      });
      return tx.selfItrCase.findUniqueOrThrow({ where: { id } });
    });
  }

  async listDocuments(ownerId: number, id: string) {
    await this.get(ownerId, id);
    return this.prisma.selfItrDocument.findMany({
      where: { caseId: id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        mimeType: true,
        size: true,
        sha256: true,
        reviewedAt: true,
        category: true,
        createdAt: true,
      },
    });
  }

  async uploadDocument(
    ownerId: number,
    id: string,
    file?: {
      originalname?: string;
      mimetype?: string;
      size?: number;
      buffer?: Buffer;
    },
    expectedVersion?: number,
    category = 'form16',
  ) {
    const filingCase = await this.get(ownerId, id);
    if (expectedVersion !== undefined && filingCase.version !== expectedVersion)
      throw new ConflictException('Reload before uploading a document.');
    if (
      ![
        'form16',
        'annexure',
        'ais',
        '26as',
        'investment',
        'deduction',
        'other',
      ].includes(category)
    )
      throw new BadRequestException('Invalid document category.');
    if (
      filingCase.status === 'filed' ||
      filingCase.status === 'pending_review' ||
      filingCase.status === 'confirmed'
    ) {
      throw new ConflictException(
        'Supporting documents cannot be modified while a return is submitted, confirmed, or filed.',
      );
    }
    if (!file || !file.buffer || file.buffer.length === 0 || !file.size) {
      throw new BadRequestException('A Form 16 PDF file is required.');
    }
    if (
      file.size > MAX_DOCUMENT_BYTES ||
      file.buffer.length > MAX_DOCUMENT_BYTES
    ) {
      throw new BadRequestException('Form 16 PDF must be under 5 MB.');
    }
    const isPdfMime = file.mimetype === 'application/pdf';
    const hasPdfMagic =
      file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    if (!isPdfMime || !hasPdfMagic) {
      throw new BadRequestException('Only valid PDF files are accepted.');
    }

    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const existing = await this.prisma.selfItrDocument.findFirst({
      where: { caseId: id, sha256 },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(
        'This Form 16 PDF has already been uploaded to your return.',
      );
    }

    const baseName = (file.originalname || '').split(/[\\/]/).pop()?.trim();
    const safeName = (baseName || 'form16.pdf').slice(0, 255);
    const objectKey = await this.storage.put(file.buffer);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.bumpDraftVersion(tx, {
          id,
          ownerId,
          expectedVersion: filingCase.version,
          snapshot: filingCase.draft as Prisma.InputJsonValue,
          conflictMessage: 'The return changed. Reload before uploading.',
        });
        return tx.selfItrDocument.create({
          data: {
            caseId: id,
            objectKey,
            name: safeName,
            mimeType: 'application/pdf',
            size: file.size!,
            sha256,
            category,
          },
          select: {
            id: true,
            name: true,
            mimeType: true,
            size: true,
            sha256: true,
            reviewedAt: true,
            category: true,
            createdAt: true,
          },
        });
      });
    } catch (error) {
      await this.storage.remove(objectKey).catch(() => undefined);
      throw error;
    }
  }

  async deleteDocument(
    ownerId: number,
    id: string,
    docId: string,
    expectedVersion?: number,
  ) {
    const filingCase = await this.get(ownerId, id);
    if (expectedVersion !== undefined && filingCase.version !== expectedVersion)
      throw new ConflictException('Reload before removing a document.');
    if (
      filingCase.status === 'filed' ||
      filingCase.status === 'pending_review' ||
      filingCase.status === 'confirmed'
    ) {
      throw new ConflictException(
        'Supporting documents cannot be modified while a return is submitted, confirmed, or filed.',
      );
    }
    const doc = await this.prisma.selfItrDocument.findFirst({
      where: { id: docId, caseId: id },
    });
    if (!doc) {
      throw new NotFoundException('Document not found.');
    }
    await this.prisma.$transaction(async (tx) => {
      await this.bumpDraftVersion(tx, {
        id,
        ownerId,
        expectedVersion: filingCase.version,
        snapshot: filingCase.draft as Prisma.InputJsonValue,
        conflictMessage:
          'The return changed. Reload before removing a document.',
      });
      await tx.selfItrDocument.delete({ where: { id: doc.id } });
    });
    await this.storage.remove(doc.objectKey).catch(() => undefined);
    return { deleted: true, id: doc.id };
  }

  async downloadDocument(ownerId: number, id: string, docId: string) {
    await this.get(ownerId, id);
    return this.readDocument(id, docId);
  }

  private async readDocument(id: string, docId: string) {
    const doc = await this.prisma.selfItrDocument.findFirst({
      where: { id: docId, caseId: id },
    });
    if (!doc) throw new NotFoundException('Document not found.');
    const buffer = await this.storage.get(doc.objectKey);
    const digest = createHash('sha256').update(buffer).digest('hex');
    if (digest !== doc.sha256) {
      throw new ServiceUnavailableException('Document integrity check failed.');
    }
    return buffer;
  }

  async submitForReview(ownerId: number, id: string, expectedVersion: number) {
    this.assertExpectedVersion(expectedVersion);
    const filingCase = await this.get(ownerId, id);
    if (filingCase.version !== expectedVersion) {
      throw new ConflictException(
        'The return changed. Reload before submitting for review.',
      );
    }
    const draft = migrateDraft(filingCase.draft);
    const issues = validateDraft(draft, true);
    if (issues.some((i) => i.severity === 'error'))
      throw new BadRequestException({
        message: 'Complete required details and declaration before review.',
        issues,
      });
    const computed = await this.prisma.selfItrComputation.findFirst({
      where: {
        caseId: id,
        draftVersion: expectedVersion,
        rulesVersion: RULES_VERSION,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!computed)
      throw new BadRequestException(
        'Calculate this exact draft before submitting for review.',
      );
    const result = computed.result as unknown as ItrComputation;
    if (result.issues.some((i) => i.severity === 'error'))
      throw new BadRequestException({
        message: 'Resolve calculation errors before review.',
        issues: result.issues,
      });
    const owner = await this.prisma.user.findUnique({
      where: { id: ownerId },
      select: { accountantId: true },
    });
    if (!owner?.accountantId) {
      throw new BadRequestException(
        'An accountant must be assigned before review.',
      );
    }
    const changed = await this.prisma.selfItrCase.updateMany({
      where: {
        id,
        ownerId,
        version: expectedVersion,
        status: { in: ['draft', 'revision_requested'] },
      },
      data: { status: 'pending_review', accountantId: owner.accountantId },
    });
    if (changed.count !== 1) {
      throw new ConflictException(
        'This return cannot be submitted for review in its current state.',
      );
    }
    return this.get(ownerId, id);
  }

  listAssigned(accountantId: number) {
    return this.prisma.selfItrCase.findMany({
      where: { accountantId },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        ownerId: true,
        financialYear: true,
        status: true,
        version: true,
        updatedAt: true,
      },
    });
  }

  async getAssigned(accountantId: number, id: string) {
    const found = await this.prisma.selfItrCase.findFirst({
      where: { id, accountantId },
    });
    if (!found) throw new NotFoundException('Return not found.');
    return found;
  }

  async listAssignedDocuments(accountantId: number, id: string) {
    await this.getAssigned(accountantId, id);
    return this.prisma.selfItrDocument.findMany({
      where: { caseId: id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        mimeType: true,
        size: true,
        sha256: true,
        createdAt: true,
        category: true,
      },
    });
  }

  async downloadAssignedDocument(
    accountantId: number,
    id: string,
    docId: string,
  ) {
    await this.getAssigned(accountantId, id);
    return this.readDocument(id, docId);
  }

  async decide(
    accountantId: number,
    id: string,
    expectedVersion: number,
    decision: 'approved' | 'revision_requested',
    message?: string,
  ) {
    this.assertExpectedVersion(expectedVersion);
    const filingCase = await this.getAssigned(accountantId, id);
    if (filingCase.version !== expectedVersion) {
      throw new ConflictException(
        'The return changed. Reload before recording a decision.',
      );
    }
    if (filingCase.status !== 'pending_review') {
      throw new BadRequestException(
        'Only a return pending review can receive a decision.',
      );
    }
    if (decision === 'revision_requested' && !message?.trim()) {
      throw new BadRequestException('Explain the requested revision.');
    }
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.selfItrCase.updateMany({
        where: {
          id,
          accountantId,
          version: expectedVersion,
          status: 'pending_review',
        },
        data: {
          status: decision,
          approvedVersion: decision === 'approved' ? expectedVersion : null,
          authorizedVersion: null,
        },
      });
      if (changed.count !== 1)
        throw new ConflictException('The return changed during review.');
      await tx.selfItrDecision.create({
        data: {
          caseId: id,
          accountantId,
          draftVersion: expectedVersion,
          decision,
          message: message?.trim() || null,
        },
      });
      return tx.selfItrCase.findUniqueOrThrow({ where: { id } });
    });
  }

  async authorize(
    ownerId: number,
    id: string,
    expectedVersion: number,
    declaration: boolean,
  ) {
    this.assertExpectedVersion(expectedVersion);
    if (!declaration) {
      throw new BadRequestException(
        'You must confirm the declaration before authorizing this return.',
      );
    }
    const filingCase = await this.get(ownerId, id);
    if (filingCase.version !== expectedVersion) {
      throw new ConflictException(
        'The return changed. Reload and compute again before authorizing.',
      );
    }
    if (
      filingCase.approvedVersion !== expectedVersion ||
      filingCase.status !== 'approved'
    ) {
      throw new BadRequestException(
        'An assigned accountant must approve this exact draft before authorization.',
      );
    }

    const computation = await this.prisma.selfItrComputation.findFirst({
      where: {
        caseId: id,
        draftVersion: expectedVersion,
        rulesVersion: RULES_VERSION,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!computation)
      throw new BadRequestException(
        'Calculate this exact draft before confirming.',
      );
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.selfItrCase.updateMany({
        where: {
          id,
          ownerId,
          version: expectedVersion,
          approvedVersion: expectedVersion,
          status: 'approved',
        },
        data: { status: 'confirmed', authorizedVersion: expectedVersion },
      });
      if (updated.count !== 1)
        throw new ConflictException(
          'The approved return changed before confirmation.',
        );
      await tx.selfItrAuthorization.create({
        data: { caseId: id, draftVersion: expectedVersion },
      });
      return tx.selfItrCase.findUniqueOrThrow({ where: { id } });
    });
  }

  async unavailable(ownerId: number, id: string): Promise<never> {
    await this.get(ownerId, id);
    throw new ServiceUnavailableException(
      'This filing step is unavailable until official rules and an authorized provider are verified.',
    );
  }
}
