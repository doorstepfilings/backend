import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service';
import type { Prisma, ServiceRequestDocument } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import { resolveStorageFilePath } from '../../../shared/storage/storage-file-resolver';
import {
  privateServiceDocumentPath,
  serviceDocumentFileName,
  validServiceDocumentContent,
  serviceDocumentPrivateRoot,
} from '../../../shared/storage/private-service-document-path';

export type UploadedDocumentFile = {
  buffer: Buffer;
  documentCategory?: string;
  documentType?: string;
  isFinal?: boolean;
  fieldname?: string;
  mimetype: string;
  notes?: string;
  originalname: string;
  serviceDocumentId?: number;
  size: number;
  sourceDocumentId?: number;
  type?: string;
};

@Injectable()
export class DocumentUploadService {
  private readonly uploadRoot = serviceDocumentPrivateRoot();

  constructor(private readonly prisma: PrismaService) {
    if (!fs.existsSync(this.uploadRoot)) {
      fs.mkdirSync(this.uploadRoot, { recursive: true, mode: 0o700 });
    }
  }

  async uploadDocuments(
    userServiceId: number,
    userId: number,
    files: UploadedDocumentFile[],
  ) {
    const userService = await this.prisma.userService.findUnique({
      where: { id: userServiceId },
    });

    if (!userService) {
      throw new BadRequestException('User service not found');
    }

    // Validate the complete batch before any file is created, including link scope.
    const validated = await Promise.all(
      files.map(async (file) => {
        const names = serviceDocumentFileName(file.originalname);
        if (
          !names ||
          !validServiceDocumentContent(names.extension, file.buffer) ||
          file.size !== file.buffer.length
        )
          throw new BadRequestException('Unsupported or invalid document.');
        if (
          file.serviceDocumentId != null &&
          !(await this.prisma.serviceDocument.findFirst({
            where: {
              id: file.serviceDocumentId,
              serviceId: userService.serviceId,
            },
            select: { id: true },
          }))
        )
          throw new BadRequestException(
            'Document requirement does not belong to this service.',
          );
        if (
          file.sourceDocumentId != null &&
          !(await this.prisma.serviceRequestDocument.findFirst({
            where: { id: file.sourceDocumentId, userServiceId },
            select: { id: true },
          }))
        )
          throw new BadRequestException(
            'Source document does not belong to this request.',
          );
        return { file, names };
      }),
    );
    const createdPaths: string[] = [];
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const uploadedDocs: ServiceRequestDocument[] = [];
          const freshService = await tx.userService.findUniqueOrThrow({
            where: { id: userServiceId },
          });
          for (const { file, names } of validated) {
            const folder = `service_documents/${userId}/${userServiceId}`;
            const fullFolder = path.join(this.uploadRoot, folder);

            if (!fs.existsSync(fullFolder)) {
              fs.mkdirSync(fullFolder, { recursive: true, mode: 0o700 });
            }

            const extension = names.extension;
            const filePath = path.posix.join(folder, names.storedName);
            const fullPath = path.join(this.uploadRoot, ...filePath.split('/'));
            const documentName = file.type?.trim() || null;
            const documentType = this.resolveDocumentType(file.documentType);
            const version = await this.resolveNextVersion(
              userServiceId,
              documentName,
              tx,
            );

            fs.writeFileSync(fullPath, file.buffer, {
              flag: 'wx',
              mode: 0o600,
            });
            createdPaths.push(filePath);

            const doc = await tx.serviceRequestDocument.create({
              data: {
                documentCategory:
                  documentType === 'client'
                    ? (file.documentCategory ?? null)
                    : null,
                documentName,
                userServiceId,
                uploadedById: userId,
                serviceDocumentId: file.serviceDocumentId ?? null,
                sourceDocumentId: file.sourceDocumentId ?? null,
                documentType,
                fileName: names.displayName,
                filePath,
                fileExtension: extension || null,
                fileSize: BigInt(file.size),
                isFinal:
                  documentType === 'client' ? Boolean(file.isFinal) : false,
                mimeType: file.mimetype,
                notes: file.notes ?? null,
                status:
                  documentType === 'client' && file.isFinal
                    ? 'approved'
                    : 'pending',
                version,
              },
            });

            uploadedDocs.push(doc);
          }

          // Update the JSON documents field in user_service for backward compatibility/easy access
          const currentDocs = Object.assign(
            Object.create(null) as Record<string, string>,
            freshService.documents ?? {},
          );
          uploadedDocs.forEach((doc) => {
            const key = doc.documentName || doc.documentType || doc.fileName;
            currentDocs[key] = doc.filePath;
          });

          await tx.userService.update({
            where: { id: userServiceId },
            data: { documents: currentDocs },
          });

          return uploadedDocs;
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      for (const key of createdPaths) this.deleteNewFile(key);
      throw error;
    }
  }

  async deleteDocument(docId: number, userId: number, userServiceId: number) {
    const doc = await this.prisma.serviceRequestDocument.findFirst({
      where: { id: docId, uploadedById: userId, userServiceId },
    });

    if (!doc) {
      throw new BadRequestException('Document not found or access denied');
    }

    return this.deleteDocumentRecord(doc);
  }

  async deleteDocumentById(docId: number) {
    const doc = await this.prisma.serviceRequestDocument.findUnique({
      where: { id: docId },
    });

    if (!doc) {
      throw new BadRequestException('Document not found');
    }

    return this.deleteDocumentRecord(doc);
  }

  async replaceDocument(
    docId: number,
    uploadedById: number,
    file: UploadedDocumentFile,
    notes?: string,
  ) {
    const document = await this.prisma.serviceRequestDocument.findUnique({
      where: { id: docId },
    });

    if (!document) {
      throw new BadRequestException('Document not found');
    }

    const folder = `service_documents/${uploadedById}/${document.userServiceId}`;
    const fullFolder = path.join(this.uploadRoot, folder);
    if (!fs.existsSync(fullFolder)) {
      fs.mkdirSync(fullFolder, { recursive: true, mode: 0o700 });
    }

    const names = serviceDocumentFileName(file.originalname);
    if (
      !names ||
      !validServiceDocumentContent(names.extension, file.buffer) ||
      file.size !== file.buffer.length
    )
      throw new BadRequestException('Unsupported or invalid document.');
    const extension = names.extension;
    const filePath = path.posix.join(folder, names.storedName);
    const fullPath = path.join(this.uploadRoot, ...filePath.split('/'));

    fs.writeFileSync(fullPath, file.buffer, { flag: 'wx', mode: 0o600 });

    try {
      const updated = await this.prisma.$transaction(
        async (tx) => {
          const result = await tx.serviceRequestDocument.update({
            where: {
              id: document.id,
              version: document.version,
              filePath: document.filePath,
            },
            data: {
              uploadedById,
              fileName: names.displayName,
              filePath,
              fileExtension: extension || null,
              fileSize: BigInt(file.size),
              mimeType: file.mimetype,
              notes: notes ?? document.notes,
              sourceDocumentId: null,
              status: 'pending',
              version: document.version + 1,
            },
          });

          if (document.userServiceId) {
            const userService = await tx.userService.findUnique({
              where: { id: document.userServiceId },
            });

            if (userService?.documents) {
              const currentDocs = userService.documents as Record<
                string,
                string
              >;
              const entries = Object.entries(currentDocs).map(
                ([key, value]): [string, string] => [
                  key,
                  value === document.filePath ? filePath : value,
                ],
              );

              await tx.userService.update({
                where: { id: document.userServiceId },
                data: {
                  documents: Object.fromEntries(entries),
                },
              });
            }
          }

          return result;
        },
        { isolationLevel: 'Serializable' },
      );
      await this.cleanupUnreferencedFile(document.filePath);
      return updated;
    } catch (error) {
      this.deleteNewFile(filePath);
      throw error;
    }
  }

  private resolveDocumentType(documentType?: string | null) {
    if (!documentType) {
      return 'client';
    }

    const normalized = documentType.trim().toLowerCase();

    if (
      normalized === 'internal' ||
      normalized === 'internal_only' ||
      normalized === 'internal_document'
    ) {
      return 'internal';
    }

    return 'client';
  }

  private async resolveNextVersion(
    userServiceId: number,
    documentName: string | null,
    tx: Prisma.TransactionClient,
  ) {
    if (!documentName) {
      return 1;
    }

    const existing = await tx.serviceRequestDocument.aggregate({
      where: {
        userServiceId,
        documentName,
      },
      _max: {
        version: true,
      },
    });

    return (existing._max.version ?? 0) + 1;
  }

  private deleteNewFile(filePath: string) {
    try {
      const key = privateServiceDocumentPath(filePath);
      if (!key) return;
      const fullPath = resolveStorageFilePath(
        '/' + key.split('/').map(encodeURIComponent).join('/'),
        [this.uploadRoot],
      );
      if (fullPath) fs.unlinkSync(fullPath);
    } catch {
      Logger.warn(
        { event: 'service_document_file_cleanup_failed' },
        'DocumentUploadService',
      );
    }
  }

  private async cleanupUnreferencedFile(filePath: string) {
    try {
      // Never remove ambiguous legacy files or a file still referenced by another record.
      const key = privateServiceDocumentPath(
        filePath.replace(/^\/?storage\//, '').replace(/^\//, ''),
      );
      if (!key) return;
      const references = await this.prisma.serviceRequestDocument.count({
        where: {
          filePath: {
            in: [key, '/' + key, 'storage/' + key, '/storage/' + key],
          },
        },
      });
      if (references !== 0) return;
      // New private writes only; legacy public storage needs a reviewed migration.
      this.deleteNewFile(key);
    } catch {
      Logger.warn(
        { event: 'service_document_file_cleanup_failed' },
        'DocumentUploadService',
      );
    }
  }

  private async deleteDocumentRecord(doc: {
    id: number;
    filePath: string;
    userServiceId: number;
  }) {
    await this.prisma.$transaction(
      async (tx) => {
        const userService = await tx.userService.findUnique({
          where: { id: doc.userServiceId },
        });
        await tx.serviceRequestDocument.delete({
          where: { id: doc.id, filePath: doc.filePath },
        });
        if (userService?.documents) {
          const currentDocs = userService.documents as Record<string, string>;
          const entries = Object.entries(currentDocs).filter(
            ([, filePath]) => filePath !== doc.filePath,
          );
          await tx.userService.update({
            where: { id: userService.id },
            data: { documents: Object.fromEntries(entries) },
          });
        }
      },
      { isolationLevel: 'Serializable' },
    );
    await this.cleanupUnreferencedFile(doc.filePath);
    return true;
  }
}
