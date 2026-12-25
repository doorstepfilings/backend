import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UploadedFiles,
  BadRequestException,
  UseGuards,
  UseInterceptors,
  UseFilters,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Min,
  ArrayMaxSize,
  MaxLength,
} from 'class-validator';
import { successResponse } from '../../../../shared/http/api-response';
import { JwtAuthGuard } from '../../../identity/infrastructure/auth/jwt-auth.guard';
import { Roles } from '../../../identity/infrastructure/auth/roles.decorator';
import { RolesGuard } from '../../../identity/infrastructure/auth/roles.guard';
import { SelfItrService } from '../../application/self-itr.service';
import type { ItrForm } from '../../domain/itr-domain';
import { ItrValidationFilter } from '../filters/itr-validation.filter';

class CreateSelfItrDto {
  @IsString()
  financialYear!: string;

  @IsObject()
  draft!: Record<string, unknown>;
}

class TemporaryImportDto {
  @IsString()
  draft!: string;

  @IsOptional()
  @IsString()
  moduleId?: string;

  @IsOptional()
  @IsString()
  paths?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  sourceFormat?: string;

  @IsOptional()
  @IsString()
  context?: string;
}

class TemporarySubmitDto {
  @IsString()
  draft!: string;

  @IsString()
  options!: string;
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new BadRequestException('Invalid submission JSON.');
  }
}

class UpdateSelfItrDto {
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @IsObject()
  draft!: Record<string, unknown>;
}

class AuthorizeSelfItrDto {
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @IsBoolean()
  declaration!: boolean;
}

class SubmitReviewDto {
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

class ApplyImportDto extends SubmitReviewDto {
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  paths!: string[];
}

class UploadDto extends SubmitReviewDto {
  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  moduleId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  sourceFormat?: string;
}

type AuthenticatedRequest = { user: { id: number } };

@Controller('self-itr')
@UseFilters(ItrValidationFilter)
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('user')
export class SelfItrController {
  constructor(private readonly service: SelfItrService) {}

  @Post('preview')
  previewDraft(@Body() body: CreateSelfItrDto) {
    return successResponse(this.service.previewDraft(body.draft));
  }

  @Post('payload-preview')
  previewPayload(@Body() body: CreateSelfItrDto) {
    return successResponse(this.service.previewPayload(body.draft));
  }

  @Post('temporary/import')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 5 * 1024 * 1024,
        files: 1,
        fields: 5,
        fieldSize: 2 * 1024 * 1024,
      },
    }),
  )
  async temporaryImport(
    @Req() req: AuthenticatedRequest,
    @Body() body: TemporaryImportDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    const paths = body.paths ? parseJson(body.paths) : undefined;
    if (
      paths !== undefined &&
      (!Array.isArray(paths) ||
        paths.some((path: unknown) => typeof path !== 'string'))
    )
      throw new BadRequestException('Invalid import sections.');
    return successResponse(
      await this.service.previewTemporaryImport(
        req.user.id,
        parseJson(body.draft),
        file || {},
        body.moduleId,
        paths as string[] | undefined,
        body.context
          ? (parseJson(body.context) as {
              id?: string;
              expectedVersion?: number;
            })
          : {},
        body.sourceFormat,
      ),
    );
  }

  @Post('submit')
  @UseInterceptors(
    FilesInterceptor('files', 10, {
      limits: {
        fileSize: 5 * 1024 * 1024,
        files: 10,
        fields: 2,
        fieldSize: 2 * 1024 * 1024,
      },
    }),
  )
  async submitTemporary(
    @Req() req: AuthenticatedRequest,
    @Body() body: TemporarySubmitDto,
    @UploadedFiles() files: Express.Multer.File[] = [],
  ) {
    return successResponse(
      await this.service.submitTemporary(
        req.user.id,
        parseJson(body.draft),
        files,
        parseJson(body.options),
      ),
    );
  }

  @Get('config')
  config(@Query('form') form?: ItrForm) {
    return successResponse(this.service.config(form));
  }

  @Post()
  async create(
    @Req() req: AuthenticatedRequest,
    @Body() body: CreateSelfItrDto,
  ) {
    return successResponse(
      await this.service.create(req.user.id, body.financialYear, body.draft),
    );
  }

  @Get()
  async list(@Req() req: AuthenticatedRequest) {
    return successResponse(await this.service.list(req.user.id));
  }

  @Get(':id')
  async get(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return successResponse(await this.service.get(req.user.id, id));
  }

  @Patch(':id')
  async update(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateSelfItrDto,
  ) {
    return successResponse(
      await this.service.update(
        req.user.id,
        id,
        body.expectedVersion,
        body.draft,
      ),
    );
  }

  @Get(':id/status')
  async status(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return successResponse(await this.service.filingStatus(req.user.id, id));
  }

  @Post(':id/compute')
  async compute(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SubmitReviewDto,
  ) {
    return successResponse(
      await this.service.compute(req.user.id, id, body.expectedVersion),
    );
  }

  @Post(':id/validate')
  async validate(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SubmitReviewDto,
  ) {
    return successResponse(
      await this.service.validate(req.user.id, id, body.expectedVersion),
    );
  }

  @Get(':id/review-data')
  async reviewData(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return successResponse(await this.service.reviewData(req.user.id, id));
  }

  @Post(':id/imports/preview')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 4 },
    }),
  )
  async previewImport(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UploadDto,
    @UploadedFile()
    file?: {
      originalname?: string;
      mimetype?: string;
      size?: number;
      buffer?: Buffer;
    },
  ) {
    return successResponse(
      await this.service.previewImport(
        req.user.id,
        id,
        body.expectedVersion,
        file || {},
        body.moduleId,
        body.sourceFormat,
      ),
    );
  }

  @Post(':id/imports/:importId/apply')
  async applyImport(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('importId', ParseUUIDPipe) importId: string,
    @Body() body: ApplyImportDto,
  ) {
    return successResponse(
      await this.service.applyImport(
        req.user.id,
        id,
        importId,
        body.expectedVersion,
        body.paths,
      ),
    );
  }

  @Get(':id/documents')
  async listDocuments(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return successResponse(await this.service.listDocuments(req.user.id, id));
  }

  @Post(':id/documents')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  async uploadDocument(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UploadDto,
    @UploadedFile()
    file?: {
      originalname?: string;
      mimetype?: string;
      size?: number;
      buffer?: Buffer;
    },
  ) {
    return successResponse(
      await this.service.uploadDocument(
        req.user.id,
        id,
        file,
        body.expectedVersion,
        body.category,
      ),
    );
  }

  @Delete(':id/documents/:docId')
  async deleteDocument(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @Body() body: SubmitReviewDto,
  ) {
    return successResponse(
      await this.service.deleteDocument(
        req.user.id,
        id,
        docId,
        body.expectedVersion,
      ),
    );
  }

  @Get(':id/documents/:docId')
  async downloadDocument(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
  ) {
    const buffer = await this.service.downloadDocument(req.user.id, id, docId);
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: 'attachment; filename="form16.pdf"',
    });
  }

  @Post(':id/authorize')
  async authorize(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AuthorizeSelfItrDto,
  ) {
    return successResponse(
      await this.service.authorize(
        req.user.id,
        id,
        body.expectedVersion,
        body.declaration,
      ),
    );
  }

  @Post(':id/submit-review')
  async submitReview(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SubmitReviewDto,
  ) {
    return successResponse(
      await this.service.submitForReview(req.user.id, id, body.expectedVersion),
    );
  }

  @Post(':id/file')
  async file(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.unavailable(req.user.id, id);
  }
}
