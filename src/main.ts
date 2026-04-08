import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: process.env.LOG_LEVEL === 'debug' ? ['log', 'debug', 'error', 'warn'] : ['error', 'warn'],
  });
  console.info('项目成功启动了！！！！！');
  await app.init();
  // MCP Server 通过 stdio 运行，进程保持存活
}

bootstrap().catch((err) => {
  console.error('Failed to start MySQL MCP Server:', err);
  process.exit(1);
});
