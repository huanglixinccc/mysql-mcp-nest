import { Module } from '@nestjs/common';
import { McpService } from './mcp.service';
import { ToolsService } from './tools.service';
import { ToolsHandler } from './tools.handler';
import { DatabaseModule } from '../database/database.module';
import { SecurityModule } from '../security/security.module';

/**
 * MCP 模块 —— 应用的顶层业务模块
 */
@Module({
  imports: [DatabaseModule, SecurityModule],
  providers: [McpService, ToolsService, ToolsHandler],
})
export class McpModule {}
