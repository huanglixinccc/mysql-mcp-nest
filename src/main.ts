import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

/**
 * 应用入口 —— NestJS 应用的启动函数
 *
 * 面试亮点：为什么用 createApplicationContext 而不是 create？
 *
 * NestFactory.create()：创建一个 HTTP 服务器（Express/Fastify），
 * 会监听端口，适合 REST API 服务。
 *
 * NestFactory.createApplicationContext()：只创建 IoC 容器，
 * 不启动 HTTP 服务器，适合：
 * - CLI 工具
 * - 消息队列消费者
 * - MCP Server（通过 stdio 通信，不需要 HTTP）
 *
 * 不这样做的后果：如果用 create()，NestJS 会尝试监听一个 HTTP 端口，
 * 但 MCP Server 根本不需要 HTTP，浪费资源，还可能端口冲突。
 *
 * import 'reflect-metadata'：
 * NestJS 的依赖注入依赖 TypeScript 的装饰器元数据（@Injectable、@Module 等）。
 * reflect-metadata 是这个机制的 polyfill，必须在应用启动前最先导入。
 * 不这样做的后果：NestJS 无法读取装饰器元数据，依赖注入失败，
 * 报 "Cannot read property 'prototype' of undefined" 等难以排查的错误。
 */
async function bootstrap() {
  /**
   * logger 配置：控制 NestJS 内置日志的输出级别
   *
   * 面试亮点：为什么要限制日志级别？
   *
   * MCP Server 通过 stdio 通信：
   * - stdout：MCP 协议的 JSON-RPC 消息（由 MCP SDK 管理）
   * - stderr：日志输出
   *
   * NestJS 默认把日志输出到 stdout，这会污染 MCP 协议通道，
   * 导致 Claude Code 收到非 JSON-RPC 格式的数据，解析失败。
   *
   * 通过限制 logger 只输出 error 和 warn（生产模式），
   * 减少 stdout 的噪音。debug 模式下输出更多日志用于排查问题。
   *
   * 注意：NestJS 的 logger 默认输出到 process.stdout，
   * 理想情况下应该重定向到 stderr，但这里通过减少日志量来缓解问题。
   */
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: process.env.LOG_LEVEL === 'debug'
      ? ['log', 'debug', 'error', 'warn']
      : ['error', 'warn'],
  });

  console.info('项目成功启动了！！！！！');

  /**
   * app.init() 触发所有模块的 onModuleInit 生命周期钩子：
   * 1. ConnectionPoolService.onModuleInit()：建立 MySQL 连接池
   * 2. McpService.onModuleInit()：创建 MCP Server 并连接 stdio 传输层
   *
   * 执行完 init() 后，MCP Server 开始监听 stdin，进程保持存活，
   * 等待 Claude Code 发送工具调用请求。
   *
   * 面试亮点：进程为什么不会退出？
   * McpService 连接了 StdioServerTransport，SDK 内部持有对 stdin 的引用，
   * Node.js 的事件循环因为有活跃的 I/O 监听器而不会退出。
   * 这是 MCP Server 作为长驻进程运行的机制。
   */
  await app.init();
}

/**
 * 启动失败时的兜底处理
 *
 * 面试亮点：bootstrap().catch() 而不是 try/catch 包裹 bootstrap()。
 * 这是处理顶层 async 函数异常的标准模式。
 *
 * process.exit(1)：以非零退出码退出，告诉 Claude Code 进程启动失败，
 * 让 Claude Code 能感知到 MCP Server 异常，而不是静默失败。
 * 不这样做的后果：进程挂起或以 0 退出，Claude Code 可能误以为服务正常，
 * 但实际上所有工具调用都会超时。
 */
bootstrap().catch((err) => {
  console.error('Failed to start MySQL MCP Server:', err);
  process.exit(1);
});
