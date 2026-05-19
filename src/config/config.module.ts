import { Module, Global } from '@nestjs/common';
import { ConfigService } from './config.service';

/**
 * 配置模块 —— 全局单例配置提供者
 */
@Global()
@Module({
  providers: [ConfigService],
  exports: [ConfigService],
})
export class ConfigModule {}
