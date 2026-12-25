import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import type { Issue } from '../../domain/itr-domain';

/** Keep field references in Self ITR errors without changing other API contracts. */
@Catch(BadRequestException)
export class ItrValidationFilter implements ExceptionFilter {
  catch(exception: BadRequestException, host: ArgumentsHost) {
    const payload = exception.getResponse();
    const data =
      typeof payload === 'object'
        ? (payload as { message?: string | string[]; issues?: Issue[] })
        : { message: payload };
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(400)
      .json({
        success: false,
        message: Array.isArray(data.message)
          ? data.message.join(' ')
          : data.message || 'Check the entered details.',
        ...(data.issues ? { issues: data.issues } : {}),
      });
  }
}
