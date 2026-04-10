import { Module, Global } from '@nestjs/common';
import { ConfigService } from './config.service';

/**
 * 配置模块 —— 全局单例配置提供者
 *
 * 面试亮点：@Global() 装饰器的作用和使用场景。
 *
 * 正常情况下，NestJS 的模块是有边界的：
 * 模块 A 的服务只有在模块 B imports 了模块 A 之后，才能在模块 B 里注入。
 *
 * @Global() 打破了这个边界：
 * 被标记为 Global 的模块，其 exports 的服务在整个应用中都可以直接注入，
 * 不需要每个模块都显式 imports: [ConfigModule]。
 *
 * ConfigService 适合用 @Global() 的原因：
 * - 几乎每个服务都需要读配置（DB_HOST、PERMISSION_MODE 等）
 * - 如果不用 @Global()，DatabaseModule、SecurityModule、McpModule
 *   都需要 imports: [ConfigModule]，重复且冗余
 * - 配置是无状态的只读服务，全局单例没有副作用
 *
 * 不这样做的后果：每个模块都要手动 imports: [ConfigModule]，
 * 新增模块时容易忘记，导致 "ConfigService is not a provider" 的运行时错误。
 *
 * 注意：@Global() 不应该滥用。只有真正"全局通用"的服务才适合，
 * 业务服务应该保持模块边界，避免隐式依赖。
 */
@Global()
@Module({
  providers: [ConfigService],
  exports: [ConfigService],
})
export class ConfigModule {}
