import { randomUUID } from 'node:crypto';
import { extname, basename, resolve } from 'node:path';

/** New uploads are outside the public static tree. Preserve legacy keys in DB. */
export function serviceDocumentPrivateRoot() {
  return resolve(process.cwd(), 'var', 'private', 'service-uploads');
}

/** Filenames and paths cannot contain ASCII controls, including CR/LF and DEL. */
export function stripUnsafeFilenameCharacters(value: string) {
  return Array.from(value)
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join('');
}
/** A relative storage key, never a filesystem path supplied by a client. */
export function privateServiceDocumentPath(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    value.length > 255 ||
    /[\\:]/.test(value) ||
    stripUnsafeFilenameCharacters(value) !== value
  )
    return null;
  const parts = value.split('/');
  if (
    parts.length !== 4 ||
    parts[0] !== 'service_documents' ||
    !/^\d+$/.test(parts[1]) ||
    !/^\d+$/.test(parts[2]) ||
    !parts[3] ||
    parts[3] === '.' ||
    parts[3] === '..'
  )
    return null;
  return parts.join('/');
}

/** Reject direct unauthenticated static access even with encoded separators. */
export function isPrivateServiceStorageRequest(rawPath: string): boolean {
  try {
    let decoded = rawPath.split('?')[0];
    for (let i = 0; i < 3; i++) {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    }
    const parts = decoded.replace(/\\/g, '/').split('/').filter(Boolean);
    // Normalize dot segments so alternate static URL spellings cannot bypass.
    const normalized: string[] = [];
    for (const part of parts) {
      if (part === '.') continue;
      if (part === '..') normalized.pop();
      else normalized.push(part.toLowerCase());
    }
    return normalized[0] === 'storage' && normalized[1] === 'service_documents';
  } catch {
    // Malformed URL encodings are never served as a private file.
    return true;
  }
}

const allowedExtensions = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.csv',
  '.txt',
  '.zip',
  '.json',
]);
export function serviceDocumentFileName(originalName: string) {
  const displayName = stripUnsafeFilenameCharacters(
    basename(originalName.replace(/\\/g, '/')),
  ).slice(0, 200);
  const extension = extname(displayName).toLowerCase();
  if (!displayName || !allowedExtensions.has(extension)) return null;
  return {
    displayName,
    storedName: randomUUID() + extension,
    extension: extension.slice(1),
  };
}

export function validServiceDocumentContent(extension: string, buffer: Buffer) {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 1 ||
    buffer.length > 10 * 1024 * 1024
  )
    return false;
  const prefix = buffer.subarray(0, 16);
  switch (extension) {
    case 'pdf':
      return prefix.subarray(0, 5).toString() === '%PDF-';
    case 'png':
      return prefix
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    case 'jpg':
    case 'jpeg':
      return prefix[0] === 255 && prefix[1] === 216 && prefix[2] === 255;
    case 'gif':
      return ['GIF87a', 'GIF89a'].includes(prefix.subarray(0, 6).toString());
    case 'webp':
      return (
        prefix.subarray(0, 4).toString() === 'RIFF' &&
        prefix.subarray(8, 12).toString() === 'WEBP'
      );
    case 'doc':
    case 'xls':
      return prefix
        .subarray(0, 8)
        .equals(Buffer.from([208, 207, 17, 224, 161, 177, 26, 225]));
    case 'docx':
    case 'xlsx':
    case 'zip':
      return (
        prefix[0] === 0x50 &&
        prefix[1] === 0x4b &&
        [0x03, 0x05, 0x07].includes(prefix[2])
      );
    case 'csv':
    case 'txt':
    case 'json':
      return !buffer.includes(0);
    default:
      return false;
  }
}
