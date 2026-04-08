import { Injectable } from '@nestjs/common';
import * as dotenv from 'dotenv';
import { configSchema, AppConfig } from './config.schema';

dotenv.config();

@Injectable()
export class ConfigService {
  private readonly config: AppConfig;

  constructor() {
    const result = configSchema.safeParse(process.env);
    if (!result.success) {
      const errors = result.error.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join('\n');
      throw new Error(`Configuration validation failed:\n${errors}`);
    }
    this.config = result.data;
  }

  get<K extends keyof AppConfig>(key: K): AppConfig[K] {
    return this.config[key];
  }

  get allowedDatabases(): string[] {
    const raw = this.config.ALLOWED_DATABASES;
    if (!raw) return [];
    return raw.split(',').map(d => d.trim()).filter(Boolean);
  }

  get isReadOnly(): boolean {
    return this.config.PERMISSION_MODE === 'read_only';
  }

  get canWrite(): boolean {
    return ['read_write', 'full'].includes(this.config.PERMISSION_MODE);
  }

  get canDDL(): boolean {
    return this.config.PERMISSION_MODE === 'full' && this.config.ENABLE_DDL;
  }
}
