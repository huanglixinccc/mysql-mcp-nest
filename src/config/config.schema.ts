import { z } from 'zod';

export const configSchema = z.object({
  // MySQL 连接
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().default(3306),
  DB_USER: z.string(),
  DB_PASSWORD: z.string(),
  DB_DATABASE: z.string().optional(),

  // 连接池
  DB_POOL_MIN: z.coerce.number().default(2),
  DB_POOL_MAX: z.coerce.number().default(10),
  DB_POOL_ACQUIRE_TIMEOUT: z.coerce.number().default(30000),
  DB_POOL_IDLE_TIMEOUT: z.coerce.number().default(60000),

  // 查询限制
  MAX_QUERY_LIMIT: z.coerce.number().default(100),
  MAX_QUERY_LIMIT_HARD: z.coerce.number().default(1000),
  QUERY_TIMEOUT_MS: z.coerce.number().default(30000),

  // 权限控制
  PERMISSION_MODE: z.enum(['read_only', 'read_write', 'full']).default('read_write'),
  ALLOWED_DATABASES: z.string().default(''),
  REQUIRE_WHERE_CLAUSE: z.coerce.boolean().default(true),

  // Tool 级别开关
  ENABLE_DDL: z.coerce.boolean().default(false),
  ENABLE_TRANSACTION: z.coerce.boolean().default(false),
  ALLOW_DROP: z.coerce.boolean().default(false),
  ALLOW_TRUNCATE: z.coerce.boolean().default(false),

  // EXPLAIN
  EXPLAIN_FULL_SCAN_WARN_ROWS: z.coerce.number().default(10000),

  // 审计日志
  AUDIT_LOG_ENABLED: z.coerce.boolean().default(true),
  AUDIT_LOG_DIR: z.string().default('./logs'),
  AUDIT_LOG_PARAMS: z.coerce.boolean().default(false),

  // 应用日志
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  // 事务
  TRANSACTION_MAX_STATEMENTS: z.coerce.number().default(20),
});

export type AppConfig = z.infer<typeof configSchema>;
