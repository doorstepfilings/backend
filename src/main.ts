import { ConsoleLogger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import type { AppEnvironment } from './config/environment';
import { ObserveInstrument, isObserveEnabled } from './config/observe.config';
import { ApiExceptionFilter } from './shared/http/api-exception.filter';
import { isPrivateServiceStorageRequest } from './shared/storage/private-service-document-path';
import {
  createHttpRequestLogger,
  REQUEST_ID_HEADER,
} from './shared/observability/http-request-logger';
import {
  buildStorageRoots,
  resolveStorageFilePath,
} from './shared/storage/storage-file-resolver';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    logger: new ConsoleLogger({ json: true }),
    rawBody: true,
    ...(isObserveEnabled() ? { instrument: ObserveInstrument } : {}),
  });
  app.enableShutdownHooks();
  // Official individual-return schedules can exceed Express's 100 KB default.
  app.use(createHttpRequestLogger());
  app.useBodyParser('json', { limit: '3mb' });
  const configService = app.get(ConfigService);
  const appEnvironment = configService.getOrThrow<AppEnvironment>('app');
  const storageRoots = buildStorageRoots(
    configService.get<string>('LEGACY_STORAGE_ROOTS'),
  );

  // Security & Performance Middleware
  app.use(helmet());
  app.use(compression());

  const httpAdapter = app.getHttpAdapter().getInstance();

  // Protect service uploads before both the legacy resolver and Nest static serving.
  httpAdapter.use(
    (request: Request, response: Response, next: NextFunction) => {
      if (isPrivateServiceStorageRequest(request.path)) {
        response.status(404).end();
        return;
      }
      next();
    },
  );

  // Preserve access to approved public assets in old Laravel storage.
  httpAdapter.use(
    '/storage',
    (request: Request, response: Response, next: NextFunction) => {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        next();
        return;
      }

      const resolvedFilePath = resolveStorageFilePath(
        request.path,
        storageRoots,
      );

      if (resolvedFilePath === null) {
        next();
        return;
      }

      response.sendFile(resolvedFilePath, (error) => {
        if (error) {
          next(error);
        }
      });
    },
  );

  app.setGlobalPrefix(appEnvironment.apiPrefix);
  app.enableCors({
    origin: [appEnvironment.frontendUrl],
    credentials: true,
    exposedHeaders: [REQUEST_ID_HEADER],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter(configService));

  await app.listen(appEnvironment.port);
}

void bootstrap();
