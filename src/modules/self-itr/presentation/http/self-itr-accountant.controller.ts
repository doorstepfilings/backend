import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { successResponse } from '../../../../shared/http/api-response';
import { JwtAuthGuard } from '../../../identity/infrastructure/auth/jwt-auth.guard';
import { Roles } from '../../../identity/infrastructure/auth/roles.decorator';
import { RolesGuard } from '../../../identity/infrastructure/auth/roles.guard';
import { SelfItrService } from '../../application/self-itr.service';

class DecisionDto {
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @IsIn(['approved', 'revision_requested'])
  decision!: 'approved' | 'revision_requested';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;
}

type AuthenticatedRequest = { user: { id: number } };

@Controller('self-itr/accountant')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('accountant')
export class SelfItrAccountantController {
  constructor(private readonly service: SelfItrService) {}

  @Get(':id/review-data')
  async reviewData(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return successResponse(
      await this.service.reviewData(req.user.id, id, true),
    );
  }

  @Get('cases')
  async list(@Req() req: AuthenticatedRequest) {
    return successResponse(await this.service.listAssigned(req.user.id));
  }

  @Get(':id')
  async get(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return successResponse(await this.service.getAssigned(req.user.id, id));
  }

  @Post(':id/decision')
  async decide(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DecisionDto,
  ) {
    return successResponse(
      await this.service.decide(
        req.user.id,
        id,
        body.expectedVersion,
        body.decision,
        body.message,
      ),
    );
  }

  @Get(':id/documents')
  async documents(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return successResponse(
      await this.service.listAssignedDocuments(req.user.id, id),
    );
  }

  @Get(':id/documents/:docId')
  async downloadDocument(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
  ) {
    const buffer = await this.service.downloadAssignedDocument(
      req.user.id,
      id,
      docId,
    );
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: 'attachment; filename="form16.pdf"',
    });
  }
}
