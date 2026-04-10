import { Module } from '@nestjs/common';
import { McpService } from './mcp.service';
import { ToolsService } from './tools.service';
import { ToolsHandler } from './tools.handler';
import { DatabaseModule } from '../database/database.module';
import { SecurityModule } from '../security/security.module';

/**
 * MCP 模块 —— 应用的顶层业务模块
 *
 * 面试亮点：McpModule 是整个应用的"组装层"，
 * 它把 DatabaseModule 和 SecurityModule 组合在一起，
 * 提供完整的 MCP Server 功能。
 *
 * imports: [DatabaseModule, SecurityModule]
 * - 导入这两个模块后，McpModule 的 providers 可以注入它们 exports 的所有服务
 * - ToolsHandler 需要注入 QueryService、DmlService 等（来自 DatabaseModule）
 * - ToolsHandler 还需要注入 AstValidationService、PermissionService 等（来自 SecurityModule）
 * - 不需要在 McpModule 的 providers 里重复声明这些服务，模块系统自动处理
 *
 * providers: [McpService, ToolsService, ToolsHandler]
 * - 这三个服务只在 McpModule 内部使用，不需要 exports
 * - McpService：MCP 协议层，管理 Server 生命周期
 * - ToolsService：工具定义层，告诉 AI 有哪些工具可用
 * - ToolsHandler：工具执行层，处理 AI 的工具调用请求
 *
 * 不这样做的后果：如果不用模块系统，直接在 main.ts 里手动 new 所有服务并传参，
 * 依赖关系会变成一棵手动管理的树，新增服务时需要修改多处，极易出错。
 */
@Module({
  imports: [DatabaseModule, SecurityModule],
  providers: [McpService, ToolsService, ToolsHandler],
})
export class McpModule {}
