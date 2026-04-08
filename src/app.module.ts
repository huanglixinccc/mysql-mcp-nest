import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { SecurityModule } from './security/security.module';
import { McpModule } from './mcp/mcp.module';

@Module({
  imports: [ConfigModule, DatabaseModule, SecurityModule, McpModule],
})
export class AppModule {}
