import { Module } from '@nestjs/common';
import { SelfItrModule } from '../self-itr/self-itr.module';
import { McpAccessController } from './presentation/http/mcp-access.controller';
import { McpAccessService } from './application/mcp-access.service';
import { McpOAuthService } from './application/mcp-oauth.service';

@Module({
  imports: [SelfItrModule],
  controllers: [McpAccessController],
  providers: [McpAccessService, McpOAuthService],
})
export class McpAccessModule {}
