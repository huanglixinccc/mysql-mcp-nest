import { Module } from '@nestjs/common';
import { McpService } from './mcp.service';
import { ToolsService } from './tools.service';
import { ToolsHandler } from './tools.handler';
import { DatabaseModule } from '../database/database.module';
import { SecurityModule } from '../security/security.module';

@Module({
  imports: [DatabaseModule, SecurityModule],
  providers: [McpService, ToolsService, ToolsHandler],
})
export class McpModule {}
