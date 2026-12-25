import type { MediaAsset } from '@prisma/client';
import {
  Injectable,
  BadRequestException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../shared/database/prisma.service';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'node:crypto';
import { validServiceDocumentContent } from '../../../shared/storage/private-service-document-path';
import type { AppEnvironment } from '../../../config/environment';
import {
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE_BYTES,
  MediaFolder,
  isMediaFolder,
} from '../domain/media-asset.types';
import type { ListMediaQueryDto } from '../presentation/dto/list-media-query.dto';

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);
  private readonly uploadRoot: string;
  private readonly appUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {
    this.uploadRoot = path.resolve(process.cwd(), 'public', 'storage');
    const env = this.config.get<AppEnvironment>('app');
    this.appUrl = env?.appUrl ?? 'http://localhost:4000';

    // Ensure base media directory exists
    const mediaRoot = path.join(this.uploadRoot, 'media');
    if (!fs.existsSync(mediaRoot)) {
      fs.mkdirSync(mediaRoot, { recursive: true });
    }
  }

  // ─────────────────────────────────────────────────────────────
  //  Upload
  // ─────────────────────────────────────────────────────────────

  async uploadOne(
    file: Express.Multer.File,
    folder: string = 'general',
    uploadedById?: number,
  ) {
    this.validateFolder(folder);
    this.validateFile(file);

    const { filePath, filename } = this.saveToDisk(file, folder);
    const url = this.buildPublicUrl(filePath);
    const ext = path.extname(file.originalname).replace('.', '') || null;

    const asset = await this.prisma.mediaAsset.create({
      data: {
        filename,
        originalName: file.originalname,
        mimeType: file.mimetype,
        fileSize: BigInt(file.size),
        extension: ext,
        filePath,
        url,
        folder,
        uploadedById: uploadedById ?? null,
      },
    });

    this.logger.log({ event: 'media_uploaded', assetId: asset.id });
    return this.serialize(asset);
  }

  async uploadMany(
    files: Express.Multer.File[],
    folder: string = 'general',
    uploadedById?: number,
  ) {
    return Promise.all(
      files.map((f) => this.uploadOne(f, folder, uploadedById)),
    );
  }

  // ─────────────────────────────────────────────────────────────
  //  Query
  // ─────────────────────────────────────────────────────────────

  async findAll(query: ListMediaQueryDto) {
    const { folder, page = 1, limit = 20 } = query;
    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      this.prisma.mediaAsset.findMany({
        where: folder ? { folder } : undefined,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.mediaAsset.count({
        where: folder ? { folder } : undefined,
      }),
    ]);

    return {
      data: data.map((a) => this.serialize(a)),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findById(id: number) {
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id } });
    if (!asset) throw new NotFoundException(`Media asset #${id} not found`);
    return this.serialize(asset);
  }

  // ─────────────────────────────────────────────────────────────
  //  Delete
  // ─────────────────────────────────────────────────────────────

  async deleteById(id: number) {
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id } });
    if (!asset) throw new NotFoundException(`Media asset #${id} not found`);

    // Remove file from disk
    const fullPath = path.join(this.uploadRoot, ...asset.filePath.split('/'));
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
      this.logger.log({ event: 'media_file_deleted' });
    }

    await this.prisma.mediaAsset.delete({ where: { id } });
    return { success: true, id };
  }

  // ─────────────────────────────────────────────────────────────
  //  Helpers
  // ─────────────────────────────────────────────────────────────

  buildPublicUrl(filePath: string): string {
    // filePath is relative like: media/catalog/1234_file.pdf
    return `${this.appUrl}/storage/${filePath}`;
  }

  private saveToDisk(
    file: Express.Multer.File,
    folder: string,
  ): { filePath: string; filename: string } {
    const dir = path.join(this.uploadRoot, 'media', folder);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const ext = path.extname(file.originalname).toLowerCase();
    const filename = randomUUID() + ext;
    const fullPath = path.join(dir, filename);

    fs.writeFileSync(fullPath, file.buffer, { flag: 'wx', mode: 0o644 });

    // Use forward slashes for consistent URL building
    const filePath = `media/${folder}/${filename}`;
    return { filePath, filename };
  }

  private validateFile(file: Express.Multer.File): void {
    if (!file) {
      throw new BadRequestException('No file provided');
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      throw new BadRequestException(
        `File too large. Maximum size is ${MAX_FILE_SIZE_BYTES / 1024 / 1024}MB`,
      );
    }

    const types: Record<string, string> = {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      gif: 'image/gif',
      webp: 'image/webp',
      pdf: 'application/pdf',
      doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xls: 'application/vnd.ms-excel',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      txt: 'text/plain',
    };
    const extension = path.extname(file.originalname).slice(1).toLowerCase();
    if (
      !ALLOWED_MIME_TYPES.includes(file.mimetype) ||
      types[extension] !== file.mimetype ||
      !validServiceDocumentContent(extension, file.buffer) ||
      file.size !== file.buffer.length
    ) {
      throw new BadRequestException('Unsupported or invalid media file.');
    }
  }

  private validateFolder(folder: string): asserts folder is MediaFolder {
    if (!isMediaFolder(folder)) {
      throw new BadRequestException('Unsupported media folder');
    }
  }

  private serialize(asset: MediaAsset) {
    return {
      ...asset,
      fileSize: asset.fileSize?.toString(),
    };
  }
}
