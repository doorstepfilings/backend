import { Module } from '@nestjs/common';
import { SelfItrModule } from '../self-itr/self-itr.module';
import { McpAccessController } from './mcp-access.controller';
import { McpAccessService } from './mcp-access.service';
import { McpOAuthService } from './mcp-oauth.service';

@Module({
  imports: [SelfItrModule],
  controllers: [McpAccessController],
  providers: [McpAccessService, McpOAuthService],
})
export class McpAccessModule {}
