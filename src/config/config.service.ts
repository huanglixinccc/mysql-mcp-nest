import { Injectable } from '@nestjs/common';
import * as dotenv from 'dotenv';
import { configSchema, AppConfig } from './config.schema';

// 加载 .env 文件到 process.env，必须在 configSchema.safeParse 之前执行
dotenv.config();

/**
 * 配置服务 —— 全局唯一的配置读取入口
 *
 * 面试亮点：为什么要封装一个 ConfigService，而不是直接读 process.env？
 *
 * 1. 类型安全：get<K>() 返回的类型由 AppConfig[K] 决定，
 *    读 DB_PORT 返回 number，读 DB_HOST 返回 string，编译期就能发现类型错误。
 *    直接读 process.env.DB_PORT 永远是 string | undefined。
 *
 * 2. 启动时 Fail Fast：构造函数里做校验，配置有问题进程直接退出，
 *    不会等到第一次查询才报错。
 *
 * 3. 单一来源：所有模块通过注入 ConfigService 读配置，
 *    不会出现各模块各自解析 process.env 导致的不一致。
 */
@Injectable()
export class ConfigService {
  private readonly config: AppConfig;

  constructor() {
    /**
     * safeParse 不抛异常，返回 { success, data } 或 { success: false, error }。
     *
     * 面试亮点：用 safeParse 而不是 parse（parse 直接抛异常）。
     * safeParse 让我们能拿到所有校验错误，一次性展示给用户，
     * 而不是修一个报一个，用户体验更好。
     */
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
   *
   * 面试亮点：K extends keyof AppConfig 约束了 key 只能是 AppConfig 的合法字段，
   * 返回类型 AppConfig[K] 是索引访问类型，自动推导出对应字段的类型。
   * 传入不存在的 key 编译期报错，不会等到运行时。
   */
  get<K extends keyof AppConfig>(key: K): AppConfig[K] {
    return this.config[key];
  }

  /**
   * 解析数据库白名单
   *
   * 面试亮点：把字符串解析逻辑封装在 getter 里，调用方不需要关心格式细节。
   * "db1, db2, db3" → ['db1', 'db2', 'db3']
   * filter(Boolean) 过滤掉空字符串（处理末尾逗号等边界情况）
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
   * 面试亮点：双重条件，PERMISSION_MODE=full AND ENABLE_DDL=true 才允许。
   * 两个开关独立控制，防止误操作：
   * - 只设 PERMISSION_MODE=full 不够，还需要显式开启 ENABLE_DDL
   * - 只设 ENABLE_DDL=true 不够，还需要 full 权限模式
   */
  get canDDL(): boolean {
    return this.config.PERMISSION_MODE === 'full' && this.config.ENABLE_DDL;
  }
}
