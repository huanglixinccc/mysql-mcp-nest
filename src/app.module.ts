import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { SecurityModule } from './security/security.module';
import { McpModule } from './mcp/mcp.module';

/**
 * 根模块 —— 应用的模块依赖树的根节点
 *
 * 面试亮点：AppModule 是整个应用的"装配图"，
 * 通过阅读 imports 列表，可以快速理解应用由哪些模块组成。
 *
 * 模块依赖关系（从底层到顶层）：
 *
 *   ConfigModule（@Global，全局）
 *       ↓ 被所有模块隐式依赖
 *   DatabaseModule    SecurityModule
 *       ↓                  ↓
 *            McpModule（imports 两者）
 *
 * 为什么 AppModule 要同时 imports DatabaseModule 和 SecurityModule？
 *
 * 虽然 McpModule 已经 imports 了这两个模块，
 * 但 NestJS 的模块导入不是"传递性"的：
 * McpModule imports DatabaseModule，不代表 AppModule 也能访问 DatabaseModule 的服务。
 *
 * 实际上，对于这个项目，AppModule 本身不直接使用 DatabaseModule 和 SecurityModule 的服务，
 * 但显式列出所有模块是一个好习惯：
 * 1. 让模块依赖关系一目了然
 * 2. 保证 NestJS 的模块生命周期钩子（onModuleInit/onModuleDestroy）被正确触发
 * 3. 未来在 AppModule 层面添加全局拦截器或守卫时，这些模块的服务可以直接注入
 *
 * 不这样做的后果：如果只 imports McpModule，
 * ConnectionPoolService 的 onModuleDestroy（关闭连接池）可能不会被触发，
 * 导致进程退出时连接泄漏。
 */
@Module({
  imports: [ConfigModule, DatabaseModule, SecurityModule, McpModule],
})
export class AppModule {}
