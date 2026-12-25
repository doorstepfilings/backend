import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

@Injectable()
export class SelfItrPrivateStorage {
  private readonly root = join(process.cwd(), 'var', 'private', 'self-itr');
  private readonly bucket = process.env.ITR_STORAGE_BUCKET;
  private readonly remote = process.env.NODE_ENV === 'production';
  private readonly client: S3Client | null;

  constructor() {
    if (this.remote) {
      const accessKeyId = process.env.ITR_STORAGE_ACCESS_KEY_ID;
      const secretAccessKey = process.env.ITR_STORAGE_SECRET_ACCESS_KEY;
      if (!this.bucket || !accessKeyId || !secretAccessKey) {
        throw new ServiceUnavailableException(
          'Private ITR storage is not configured.',
        );
      }
      this.client = new S3Client({
        region: process.env.ITR_STORAGE_REGION || 'ap-south-1',
        endpoint: process.env.ITR_STORAGE_ENDPOINT || undefined,
        forcePathStyle: Boolean(process.env.ITR_STORAGE_ENDPOINT),
        credentials: { accessKeyId, secretAccessKey },
      });
    } else {
      this.client = null;
    }
  }

  async put(buffer: Buffer): Promise<string> {
    const key = `${randomUUID()}.pdf`;
    if (this.client && this.bucket) {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: buffer,
          ContentType: 'application/pdf',
          ServerSideEncryption: 'AES256',
        }),
      );
    } else {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      await writeFile(join(this.root, key), buffer, {
        flag: 'wx',
        mode: 0o600,
      });
    }
    return key;
  }

  async get(key: string): Promise<Buffer> {
    this.assertKey(key);
    if (this.client && this.bucket) {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!response.Body)
        throw new ServiceUnavailableException('Document is unavailable.');
      return Buffer.from(await response.Body.transformToByteArray());
    }
    return readFile(join(this.root, key));
  }

  async remove(key: string): Promise<void> {
    this.assertKey(key);
    if (this.client && this.bucket) {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      );
    } else {
      await unlink(join(this.root, key));
    }
  }

  private assertKey(key: string): void {
    if (!/^[a-f0-9-]{36}\.pdf$/.test(key)) {
      throw new ServiceUnavailableException('Invalid document key.');
    }
  }
}
