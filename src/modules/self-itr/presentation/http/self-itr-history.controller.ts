import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Req,
  UseGuards,
} from '@nestjs/common';
import { successResponse } from '../../../../shared/http/api-response';
import { JwtAuthGuard } from '../../../identity/infrastructure/auth/jwt-auth.guard';
import { SelfItrService } from '../../application/self-itr.service';

type RequestActor = { user: { id: number; role?: string } };

@Controller('self-itr/history')
@UseGuards(JwtAuthGuard)
export class SelfItrHistoryController {
  constructor(private readonly service: SelfItrService) {}

  @Get('profile/:ownerId')
  async profile(
    @Req() req: RequestActor,
    @Param('ownerId', ParseIntPipe) ownerId: number,
  ) {
    const { id, role } = req.user;
    // This metadata-only view does not inherit the existing broad role matcher.
    if (!Number.isSafeInteger(id) || id < 1 || ownerId < 1) {
      throw new ForbiddenException('Return history is not available.');
    }
    if (role === 'super_admin') {
      return successResponse(
        await this.service.listProfileHistory(ownerId, null),
      );
    }
    if (role === 'accountant') {
      return successResponse(
        await this.service.listProfileHistory(ownerId, id),
      );
    }
    throw new ForbiddenException('Return history is not available.');
  }
}
