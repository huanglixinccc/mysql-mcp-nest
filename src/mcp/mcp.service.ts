import { Injectable, OnModuleInit } from '@nestjs/common';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { ToolsService } from './tools.service';
import { ToolsHandler } from './tools.handler';

/**
 * MCP 协议服务 —— 连接 AI 与数据库的桥梁
 *
 * 是整个项目的"协议层"，
 * 它把 MCP SDK 的底层协议细节封装起来，
 * 上层（ToolsService、ToolsHandler）完全不需要知道 MCP 协议的存在。
 *
 * MCP（Model Context Protocol）是 Anthropic 开源的 AI 工具调用协议：
 * - AI（Claude）通过 MCP 协议发现工具（ListTools）
 * - AI 决定调用哪个工具后，通过 MCP 协议发送调用请求（CallTool）
 * - MCP Server 执行工具并返回结果
 * - AI 根据结果继续对话
 *
 * StdioServerTransport：通过标准输入/输出（stdin/stdout）通信。
 * 这是 MCP 的本地进程通信模式：
 * - Claude Code 启动这个 Node.js 进程
 * - 通过 stdin 发送 JSON-RPC 请求
 * - 通过 stdout 接收 JSON-RPC 响应
 * - 进程的 stderr 用于日志输出（不影响协议通信）
 */
@Injectable()
export class McpService implements OnModuleInit {
  private server!: Server;

  constructor(
    private readonly toolsService: ToolsService,
    private readonly toolsHandler: ToolsHandler,
  ) {}

  /**
   * 模块初始化：创建 MCP Server 并注册请求处理器
   */
  async onModuleInit() {
    // 创建 MCP Server 实例，声明服务器名称、版本和能力
    // capabilities: { tools: {} } 告诉客户端"这个服务器支持工具调用"
    this.server = new Server(
      { name: 'mysql-mcp-server', version: '1.0.0' },
      { capabilities: { tools: {} } },
    );

    /**
     * 注册 ListTools 处理器
     */
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: this.toolsService.getEnabledTools(),
    }));

    /**
     * 注册 CallTool 处理器
     */
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;
      try {
        const result = await this.toolsHandler.handle(name, (args as Record<string, any>) ?? {});
        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text', text: `Error: ${err.message}` }],
          isError: true,
        };
      }
    });

    /**
     * 连接 Stdio 传输层，开始监听来自 Claude Code 的请求
     */
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
  }
}
