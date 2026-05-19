import { z } from 'zod';

/**
 * 应用配置 Schema —— 使用 Zod 在启动时校验所有环境变量
 */
export const configSchema = z.object({
  // ── MySQL 连接 ──────────────────────────────────────────────────────────────
  DB_HOST: z.string().default('127.0.0.1'),
  // z.coerce.number()：环境变量是字符串 "3306"，coerce 自动转成数字 3306
  DB_PORT: z.coerce.number().default(3306),
  DB_USER: z.string(),      // 必填，没有 default，缺少时启动报错
  DB_PASSWORD: z.string(),  // 必填
  DB_DATABASE: z.string().optional(), // 可选，工具调用时可以动态指定

  // ── 连接池 ──────────────────────────────────────────────────────────────────
  DB_POOL_MIN: z.coerce.number().default(2),
  DB_POOL_MAX: z.coerce.number().default(10),
  DB_POOL_ACQUIRE_TIMEOUT: z.coerce.number().default(30000), // 获取连接的最大等待时间(ms)
  DB_POOL_IDLE_TIMEOUT: z.coerce.number().default(60000),    // 空闲连接的最大存活时间(ms)

  // ── 查询限制 ────────────────────────────────────────────────────────────────
  MAX_QUERY_LIMIT: z.coerce.number().default(100),       // 默认返回行数上限
  MAX_QUERY_LIMIT_HARD: z.coerce.number().default(1000), // 硬上限，用户无法突破
  QUERY_TIMEOUT_MS: z.coerce.number().default(30000),    // 单次查询超时时间

  // ── 权限控制 ────────────────────────────────────────────────────────────────
  // z.enum 限制只能是这三个值之一，传入其他值启动时报错
  PERMISSION_MODE: z.enum(['read_only', 'read_write', 'full']).default('read_write'),
  ALLOWED_DATABASES: z.string().default(''), // 空字符串表示不限制，逗号分隔白名单
  REQUIRE_WHERE_CLAUSE: z.coerce.boolean().default(true), // UPDATE/DELETE 强制要求 WHERE

  // ── Tool 级别开关（Level 3 默认全部关闭）──────────────────────────────────
  ENABLE_DDL: z.coerce.boolean().default(false),
  ENABLE_TRANSACTION: z.coerce.boolean().default(false),
  ALLOW_DROP: z.coerce.boolean().default(false),      // DROP 需要在 ENABLE_DDL 基础上再开
  ALLOW_TRUNCATE: z.coerce.boolean().default(false),  // TRUNCATE 同上

  // ── EXPLAIN ─────────────────────────────────────────────────────────────────
  EXPLAIN_FULL_SCAN_WARN_ROWS: z.coerce.number().default(10000), // 全表扫描超过此行数时输出警告

  // ── 审计日志 ────────────────────────────────────────────────────────────────
  AUDIT_LOG_ENABLED: z.coerce.boolean().default(true),
  AUDIT_LOG_DIR: z.string().default('./logs'),
  // false：只记录 SQL hash，不记录原始参数值，防止密码等敏感数据落盘
  AUDIT_LOG_PARAMS: z.coerce.boolean().default(false),

  // ── 应用日志 ────────────────────────────────────────────────────────────────
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  // ── 事务 ────────────────────────────────────────────────────────────────────
  TRANSACTION_MAX_STATEMENTS: z.coerce.number().default(20), // 单次事务最大语句数，防止超大事务
});

export type AppConfig = z.infer<typeof configSchema>;
