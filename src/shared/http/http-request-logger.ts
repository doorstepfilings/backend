import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export const REQUEST_ID_HEADER = 'x-request-id';
type LoggedRequest = Request & { requestId?: string };
type HttpEvent = {
  event: 'http_request';
  requestId: string;
  method: string;
  route: string;
  status: number;
  durationMs: number;
  aborted: boolean;
};

export function safeRouteTemplate(route: unknown) {
  // Only framework route metadata. Never fall back to raw URL or query.
  return typeof route === 'string' &&
    route.length <= 180 &&
    /^\/[A-Za-z0-9_/:*{}().?-]+$/.test(route)
    ? route
    : 'unmatched_or_static';
}

export function createHttpRequestLogger(emit?: (event: HttpEvent) => void) {
  const logger = new Logger('HttpRequest');
  const output =
    emit ??
    ((event) => {
      if (event.status >= 500) logger.error(event);
      else if (event.status >= 400) logger.warn(event);
      else logger.log(event);
    });
  return (request: LoggedRequest, response: Response, next: NextFunction) => {
    const requestId = randomUUID();
    request.requestId = requestId;
    response.setHeader(REQUEST_ID_HEADER, requestId);
    const started = process.hrtime.bigint();
    let logged = false;
    const finish = (aborted: boolean) => {
      if (logged) return;
      logged = true;
      const event: HttpEvent = {
        event: 'http_request',
        requestId,
        method: /^[A-Z]{1,12}$/.test(request.method) ? request.method : 'OTHER',
        route: safeRouteTemplate(
          (request.route as { path?: unknown } | undefined)?.path,
        ),
        status: aborted ? 499 : response.statusCode,
        durationMs: Math.round(Number(process.hrtime.bigint() - started) / 1e6),
        aborted,
      };
      try {
        output(event);
      } catch {
        /* Logging must never break the API response. */
      }
    };
    response.once('finish', () => finish(false));
    response.once('close', () => finish(!response.writableFinished));
    next();
  };
}
