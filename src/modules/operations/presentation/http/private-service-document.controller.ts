import {
  Controller,
  Get,
  NotFoundException,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { openSync, readSync, closeSync } from 'node:fs';
import { PrismaService } from '../../../../shared/database/prisma.service';
import { JwtAuthGuard } from '../../../identity/infrastructure/auth/jwt-auth.guard';
import {
  privateServiceDocumentPath,
  serviceDocumentPrivateRoot,
  stripUnsafeFilenameCharacters,
} from '../../../../shared/storage/private-service-document-path';
import {
  buildStorageRoots,
  resolveStorageFilePath,
} from '../../../../shared/storage/storage-file-resolver';
import { isClientVisibleDocument } from '../../application/operations.mapper';

type Actor = { id: number; role: string };
type AccessRecord = {
  uploadedById: number;
  uploadedBy?: { role: string } | null;
  documentType: string | null;
  documentCategory: string | null;
  fileName: string;
  status: string;
  isFinal: boolean;
  userService: {
    userId: number;
    accountantId: number | null;
    user: { accountantId: number | null; rmId: number | null };
  };
};

export function canReadServiceDocument(actor: Actor, doc: AccessRecord) {
  if (!Number.isSafeInteger(actor.id) || actor.id <= 0) return false;
  const service = doc.userService;
  if (actor.role === 'super_admin') return true;
  if (actor.role === 'accountant')
    return (
      service.accountantId === actor.id ||
      service.user.accountantId === actor.id
    );
  if (actor.role === 'regional_manager' || actor.role === 'rm')
    return (
      service.user.rmId === actor.id &&
      isClientVisibleDocument(doc, service.userId)
    );
  return (
    actor.role === 'user' &&
    service.userId === actor.id &&
    isClientVisibleDocument(doc, service.userId)
  );
}

function safeInlineType(filePath: string): string | null {
  const buffer = Buffer.alloc(16);
  const fd = openSync(filePath, 'r');
  try {
    readSync(fd, buffer, 0, buffer.length, 0);
  } finally {
    closeSync(fd);
  }
  if (buffer.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  if (
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return 'image/png';
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255)
    return 'image/jpeg';
  if (['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString()))
    return 'image/gif';
  if (
    buffer.subarray(0, 4).toString() === 'RIFF' &&
    buffer.subarray(8, 12).toString() === 'WEBP'
  )
    return 'image/webp';
  return null;
}

@Controller('service/documents')
@UseGuards(JwtAuthGuard)
export class PrivateServiceDocumentController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  @Get('download')
  async download(
    @Req() request: Request & { user: Actor },
    @Query('path') rawPath: string,
    @Res() response: Response,
  ) {
    const key = privateServiceDocumentPath(rawPath);
    if (!key) throw new NotFoundException('Document not found');
    // Exact DB record, not the uploader-supplied folder, identifies ownership.
    const matches = await this.prisma.serviceRequestDocument.findMany({
      where: {
        filePath: { in: [key, '/' + key, 'storage/' + key, '/storage/' + key] },
      },
      select: {
        uploadedById: true,
        documentType: true,
        documentCategory: true,
        fileName: true,
        status: true,
        isFinal: true,
        uploadedBy: { select: { role: true } },
        userService: {
          select: {
            userId: true,
            accountantId: true,
            user: { select: { accountantId: true, rmId: true } },
          },
        },
      },
      take: 2,
    });
    if (
      matches.length !== 1 ||
      !canReadServiceDocument(request.user, matches[0])
    )
      throw new NotFoundException('Document not found');
    const filePath = resolveStorageFilePath(
      '/' + key.split('/').map(encodeURIComponent).join('/'),
      [
        serviceDocumentPrivateRoot(),
        ...buildStorageRoots(this.config.get<string>('LEGACY_STORAGE_ROOTS')),
      ],
    );
    if (!filePath) throw new NotFoundException('Document not found');
    const type = safeInlineType(filePath);
    const displayName =
      stripUnsafeFilenameCharacters(matches[0].fileName).slice(0, 200) ||
      'document';
    const encodedName = encodeURIComponent(displayName).replace(
      /['()*]/g,
      (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
    );
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Type', type ?? 'application/octet-stream');
    response.setHeader(
      'Content-Disposition',
      (type ? 'inline' : 'attachment') +
        '; filename="document"; filename*=UTF-8\'\'' +
        encodedName,
    );
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader(
      'Content-Security-Policy',
      "sandbox; default-src 'none'",
    );
    return response.sendFile(filePath, { cacheControl: false });
  }
}
