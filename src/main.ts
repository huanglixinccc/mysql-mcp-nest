import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

/**
 * 应用入口 —— NestJS 应用的启动函数
 */
async function bootstrap() {
  /**
   * logger 配置：控制 NestJS 内置日志的输出级别
   */
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: process.env.LOG_LEVEL === 'debug'
      ? ['log', 'debug', 'error', 'warn']
      : ['error', 'warn'],
  });

  console.error('MySQL MCP Server started');

  await app.init();
}

/**
 * 启动失败时的兜底处理
 */
bootstrap().catch((err) => {
  console.error('Failed to start MySQL MCP Server:', err);
  process.exit(1);
});
