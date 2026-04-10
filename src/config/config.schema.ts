import { z } from 'zod';

/**
 * 应用配置 Schema —— 使用 Zod 在启动时校验所有环境变量
 *
 * 面试亮点：为什么用 Zod 而不是直接读 process.env？
 *
 * process.env 的问题：
 * 1. 所有值都是 string 类型，DB_PORT 读出来是 "3306" 不是 3306，
 *    传给 mysql2 的 port 参数时会出现类型错误，且很难排查。
 * 2. 缺少必填校验，DB_USER 没配置时运行时才报错，而不是启动时就失败。
 * 3. 没有默认值机制，每处读取都要写 ?? 'default'，容易遗漏。
 *
 * Zod 的好处：
 * - 启动时一次性校验，配置有问题立即报错，不会等到第一次查询才发现
 * - z.coerce 自动做类型转换（string → number/boolean）
 * - z.infer<typeof configSchema> 自动生成 TypeScript 类型，全程类型安全
 * - 不这样做的后果：线上跑了半天才发现某个配置项写错了，排查成本极高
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
  // 面试亮点：权限分三档而不是简单的 true/false，
  // 可以精细控制 AI 的操作范围，最小权限原则的体现
  PERMISSION_MODE: z.enum(['read_only', 'read_write', 'full']).default('read_write'),
  ALLOWED_DATABASES: z.string().default(''), // 空字符串表示不限制，逗号分隔白名单
  REQUIRE_WHERE_CLAUSE: z.coerce.boolean().default(true), // UPDATE/DELETE 强制要求 WHERE

  // ── Tool 级别开关（Level 3 默认全部关闭）──────────────────────────────────
  // 面试亮点：高危操作默认关闭，需要显式开启。
  // 这是"默认安全"原则：宁可用户多配置一步，也不能默认开放危险能力。
  // 不这样做的后果：AI 可能在用户不知情的情况下执行 DROP TABLE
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

/**
 * 从 Schema 自动推导出 TypeScript 类型
 *
 * 面试亮点：z.infer 让类型定义和校验规则保持单一来源（Single Source of Truth）。
 * 不需要手动维护一个 interface AppConfig，Schema 改了类型自动跟着变，不会出现不一致。
 */
export type AppConfig = z.infer<typeof configSchema>;
