import { Injectable } from '@nestjs/common';
import * as dotenv from 'dotenv';
import { configSchema, AppConfig } from './config.schema';

// 加载 .env 文件到 process.env，必须在 configSchema.safeParse 之前执行
dotenv.config();

/**
 * 配置服务 —— 全局唯一的配置读取入口
 */
@Injectable()
export class ConfigService {
  private readonly config: AppConfig;

  constructor() {
    const result = configSchema.safeParse(process.env);
    if (!result.success) {
      // 把所有错误格式化成可读的字符串，方便排查
      const errors = result.error.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join('\n');
      throw new Error(`Configuration validation failed:\n${errors}`);
    }
    this.config = result.data;
  }

  /**
   * 泛型 get 方法，保证返回类型与 key 对应
   */
  get<K extends keyof AppConfig>(key: K): AppConfig[K] {
    return this.config[key];
  }

  /**
   * 解析数据库白名单
   */
  get allowedDatabases(): string[] {
    const raw = this.config.ALLOWED_DATABASES;
    if (!raw) return [];
    return raw.split(',').map(d => d.trim()).filter(Boolean);
  }

  /** 是否只读模式（只允许 SELECT 等 Level 1 工具） */
  get isReadOnly(): boolean {
    return this.config.PERMISSION_MODE === 'read_only';
  }

  /** 是否允许写操作（read_write 和 full 模式都允许） */
  get canWrite(): boolean {
    return ['read_write', 'full'].includes(this.config.PERMISSION_MODE);
  }

  /**
   * 是否允许 DDL 操作
   *
   * 双重条件，PERMISSION_MODE=full AND ENABLE_DDL=true 才允许。
   */
  get canDDL(): boolean {
    return this.config.PERMISSION_MODE === 'full' && this.config.ENABLE_DDL;
  }
}
