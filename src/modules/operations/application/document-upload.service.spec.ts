import {
  DocumentUploadService,
  type UploadedDocumentFile,
} from './document-upload.service';
import * as fs from 'fs';
import { resolveStorageFilePath } from '../../../shared/storage/storage-file-resolver';

jest.mock('fs', () => ({
  existsSync: jest.fn(() => true),
  mkdirSync: jest.fn(),
  writeFileSync: jest.fn(),
  unlinkSync: jest.fn(),
}));
jest.mock('../../../shared/storage/storage-file-resolver', () => ({
  resolveStorageFilePath: jest.fn((p: string) => p),
}));

const file: UploadedDocumentFile = {
  buffer: Buffer.from('%PDF-synthetic'),
  originalname: 'sample.pdf',
  mimetype: 'application/pdf',
  size: 14,
  type: 'Sample',
};
const oldKey = 'service_documents/7/10/old.pdf';
const original = {
  id: 5,
  userServiceId: 10,
  uploadedById: 7,
  filePath: oldKey,
  version: 1,
  notes: null,
};
const row = { id: 10, serviceId: 2, documents: { Sample: oldKey } };

describe('service document transactional persistence and request scope', () => {
  const tx = {
    userService: {
      findUniqueOrThrow: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    serviceRequestDocument: {
      aggregate: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
  };
  const prisma = {
    userService: { findUnique: jest.fn() },
    serviceRequestDocument: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  let svc: DocumentUploadService;
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.userService.findUnique.mockResolvedValue(row);
    prisma.serviceRequestDocument.findFirst.mockResolvedValue(null);
    prisma.serviceRequestDocument.findUnique.mockResolvedValue(original);
    prisma.serviceRequestDocument.count.mockResolvedValue(0);
    tx.userService.findUnique.mockResolvedValue(row);
    tx.userService.findUniqueOrThrow.mockResolvedValue(row);
    tx.userService.update.mockResolvedValue(row);
    tx.serviceRequestDocument.aggregate.mockResolvedValue({
      _max: { version: 1 },
    });
    tx.serviceRequestDocument.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        ...data,
        id: 6,
      }),
    );
    tx.serviceRequestDocument.update.mockResolvedValue({
      ...original,
      version: 2,
    });
    tx.serviceRequestDocument.delete.mockResolvedValue(original);
    prisma.$transaction.mockImplementation(
      async (fn: (client: typeof tx) => unknown) => fn(tx),
    );
    svc = new DocumentUploadService(prisma as never);
  });
  it('binds customer document lookup to the selected request', async () => {
    await expect(svc.deleteDocument(5, 7, 99)).rejects.toThrow(
      'Document not found',
    );
    expect(prisma.serviceRequestDocument.findFirst).toHaveBeenCalledWith({
      where: { id: 5, uploadedById: 7, userServiceId: 99 },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('removes newly written files when metadata persistence rejects the batch', async () => {
    tx.userService.update.mockRejectedValueOnce(
      new Error('synthetic failed transaction'),
    );
    await expect(svc.uploadDocuments(10, 7, [file, file])).rejects.toThrow(
      'synthetic failed transaction',
    );
    expect(fs.writeFileSync).toHaveBeenCalledTimes(2);
    expect(fs.unlinkSync).toHaveBeenCalledTimes(2);
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  });
  it('retains the original file when replacement metadata update fails', async () => {
    tx.userService.update.mockRejectedValueOnce(
      new Error('synthetic failed replacement'),
    );
    await expect(svc.replaceDocument(5, 7, file)).rejects.toThrow(
      'synthetic failed replacement',
    );
    expect(fs.unlinkSync).toHaveBeenCalledTimes(1);
    expect(fs.unlinkSync).not.toHaveBeenCalledWith('/' + oldKey);
    expect(tx.serviceRequestDocument.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 5, version: 1, filePath: oldKey },
      }),
    );
  });
  it('commits deletion before file cleanup and leaves an existing shared record intact', async () => {
    prisma.serviceRequestDocument.findFirst.mockResolvedValue(original);
    prisma.serviceRequestDocument.count.mockResolvedValueOnce(1);
    await svc.deleteDocument(5, 7, 10);
    expect(tx.serviceRequestDocument.delete).toHaveBeenCalledWith({
      where: { id: 5, filePath: oldKey },
    });
    expect(fs.unlinkSync).not.toHaveBeenCalled();
    tx.userService.update.mockRejectedValueOnce(
      new Error('synthetic delete failure'),
    );
    await expect(svc.deleteDocument(5, 7, 10)).rejects.toThrow(
      'synthetic delete failure',
    );
    expect(fs.unlinkSync).not.toHaveBeenCalled();
  });
});
