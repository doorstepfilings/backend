import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../identity/infrastructure/auth/jwt-auth.guard';
import {
  BridgeDto,
  ConsentDto,
  DecisionDto,
  PrepareDto,
} from '../dto/mcp-contract';
import { McpOAuthService } from '../../application/mcp-oauth.service';
import { McpAccessService } from '../../application/mcp-access.service';

@Controller('mcp-access')
export class McpAccessController {
  constructor(
    private readonly access: McpAccessService,
    private readonly oauth: McpOAuthService,
  ) {}

  @Post('internal/:operation')
  @HttpCode(200)
  internal(
    @Headers('x-mcp-bridge-key') key: string | undefined,
    @Param('operation') operation: string,
    @Body() body: BridgeDto,
  ) {
    this.oauth.bridge(key);
    return this.access.internal(operation, body.token, body.payload);
  }
  @Post('oauth/:operation')
  @HttpCode(200)
  oauthOperation(
    @Headers('x-mcp-bridge-key') key: string | undefined,
    @Param('operation') operation: string,
    @Body() body: BridgeDto,
  ) {
    this.oauth.bridge(key);
    return this.oauth.oauth(operation, body.payload);
  }
  @Get('consent/:id')
  @UseGuards(JwtAuthGuard)
  consentDetails(
    @Req() req: { user: { id: number } },
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.oauth.consentDetails(req.user.id, id);
  }
  @Post('consent/:id')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  consent(
    @Req() req: { user: { id: number } },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConsentDto,
  ) {
    return this.oauth.consent(req.user.id, id, body.approve);
  }
  @Get('connections')
  @UseGuards(JwtAuthGuard)
  connections(@Req() req: { user: { id: number } }) {
    return this.oauth.connections(req.user.id);
  }
  @Post('connections/:id/revoke')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  revoke(@Req() req: { user: { id: number } }, @Param('id') id: string) {
    return this.oauth.disconnect(req.user.id, id);
  }
  @Get('changes/:id')
  @UseGuards(JwtAuthGuard)
  view(
    @Req() req: { user: { id: number } },
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.access.view(req.user.id, id);
  }
  @Post('changes/:id/prepare')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  prepare(
    @Req() req: { user: { id: number } },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PrepareDto,
  ) {
    return this.access.prepare(req.user.id, id, body.revision, body.patch);
  }
  @Post('changes/:id/decision')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  decide(
    @Req() req: { user: { id: number } },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DecisionDto,
  ) {
    return this.access.decide(req.user.id, id, body.revision, body.approve);
  }
}
