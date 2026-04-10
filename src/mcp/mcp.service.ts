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
 * 面试亮点：McpService 是整个项目的"协议层"，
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
 *
 * 不这样做的后果：如果直接在 main.ts 里处理 MCP 协议，
 * 协议层和业务层混在一起，无法单独测试，也无法替换传输层
 * （如未来改用 HTTP 传输，只需要换 Transport，不需要改业务逻辑）。
 */
@Injectable()
export class McpService implements OnModuleInit {
  /**
   * ! 断言：server 在 onModuleInit 里赋值，构造函数时还不存在。
   * NestJS 保证 onModuleInit 在任何外部调用前执行，运行时安全。
   */
  private server!: Server;

  constructor(
    private readonly toolsService: ToolsService,
    private readonly toolsHandler: ToolsHandler,
  ) {}

  /**
   * 模块初始化：创建 MCP Server 并注册请求处理器
   *
   * 面试亮点：为什么在 onModuleInit 而不是构造函数里初始化？
   *
   * 1. 异步操作：server.connect() 是异步的，构造函数不能是 async。
   *    onModuleInit 支持返回 Promise，NestJS 会等待它完成再继续。
   *
   * 2. 依赖就绪：onModuleInit 执行时，所有依赖（ToolsService、ToolsHandler）
   *    已经完成初始化（包括 ConnectionPoolService.onModuleInit 建立连接池）。
   *    构造函数执行时，依赖可能还没有完成异步初始化。
   *
   * 不这样做的后果：在构造函数里 connect()，可能在连接池建立之前就开始接收请求，
   * 第一个工具调用会因为连接池未就绪而失败。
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
     *
     * 面试亮点：AI 连接 MCP Server 后，第一件事是调用 ListTools 发现可用工具。
     * 这里直接调用 toolsService.getEnabledTools()，
     * 每次 ListTools 请求都会根据当前配置动态生成工具列表。
     *
     * 这意味着：如果运行时修改了配置（理论上），工具列表会实时更新。
     * 实际上配置在启动时固定，但动态生成的设计保留了这种灵活性。
     */
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: this.toolsService.getEnabledTools(),
    }));

    /**
     * 注册 CallTool 处理器
     *
     * 面试亮点：MCP 协议规定工具调用的响应格式：
     * - 成功：{ content: [{ type: 'text', text: '...' }] }
     * - 失败：{ content: [{ type: 'text', text: 'Error: ...' }], isError: true }
     *
     * 为什么用 JSON.stringify(result, null, 2)？
     * - null：不做替换（replacer 参数）
     * - 2：缩进 2 个空格，生成格式化的 JSON
     * 格式化的 JSON 让 AI 更容易解析和理解结果，
     * 比压缩的单行 JSON 可读性高很多。
     *
     * 错误处理：catch 里返回 isError: true 而不是抛出异常。
     * MCP 协议要求工具错误通过响应体返回，而不是通过协议层的错误机制。
     * 这样 AI 能读到具体的错误信息，而不是收到一个无法解析的协议错误。
     *
     * (args as Record<string, any>) ?? {}：
     * MCP 协议中 arguments 是可选的，某些工具（如 list_databases）不需要参数，
     * ?? {} 保证 args 不为 undefined，避免 ToolsHandler 里的解构报错。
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
     *
     * 面试亮点：connect() 之后，进程的 stdin/stdout 就被 MCP SDK 接管了。
     * 这就是为什么 NestJS 的日志要输出到 stderr（而不是 stdout）：
     * stdout 已经被 MCP 协议占用，任何非 JSON-RPC 格式的输出都会破坏协议通信。
     *
     * 在 main.ts 里用 app.useLogger(new Logger()) 并配置输出到 stderr，
     * 就是为了避免日志污染 MCP 的 stdout 通道。
     */
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
  }
}
