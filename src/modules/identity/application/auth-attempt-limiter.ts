import { createHash } from 'node:crypto';
import { HttpException, HttpStatus } from '@nestjs/common';

export class AuthAttemptLimiter {
  private readonly windows = new Map<
    string,
    { count: number; expires: number }
  >();
  constructor(private readonly maxEntries = 20_000) {}
  check(
    kind: string,
    identifier: string,
    maximum: number,
    windowMs: number,
    now = Date.now(),
  ) {
    const key = createHash('sha256')
      .update(kind + '\n' + identifier.trim().toLowerCase())
      .digest('hex');
    const existing = this.windows.get(key);
    if (existing && existing.expires > now) {
      if (existing.count >= maximum)
        throw new HttpException(
          'Too many attempts. Please try again later.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      existing.count++;
      return;
    }
    // Bound state; expired entries only are evicted. Fail closed when saturated.
    if (this.windows.size >= this.maxEntries) {
      for (const [k, item] of this.windows)
        if (item.expires <= now) this.windows.delete(k);
      if (this.windows.size >= this.maxEntries && !existing)
        throw new HttpException(
          'Too many attempts. Please try again later.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
    }
    this.windows.set(key, { count: 1, expires: now + windowMs });
  }
}
