import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';
import { ConfigService } from '../config/config.service';

/**
 * EXPLAIN 单行结果结构
 *
 * 面试亮点：字段名与 MySQL EXPLAIN 输出完全对应，方便对照官方文档理解。
 *
 * 关键字段解释（面试常考）：
 * - type：访问类型，性能从好到差依次是：
 *   system > const > eq_ref > ref > range > index > ALL
 *   ALL 表示全表扫描，是性能最差的情况，需要重点关注。
 * - key：实际使用的索引，null 表示没有用到索引。
 * - rows：MySQL 估算需要扫描的行数，不是精确值，但能反映查询代价。
 * - Extra：额外信息，"Using filesort"、"Using temporary" 是性能警告信号。
 *
 * 为什么用 string | null 而不是 string?（可选）：
 * MySQL EXPLAIN 中这些字段在没有值时返回 NULL，
 * mysql2 会把 NULL 映射为 null，用 string | null 准确反映了这一事实。
 */
export interface ExplainRow {
  id: number;
  select_type: string;
  table: string;
  type: string;           // 访问类型，ALL = 全表扫描（性能最差）
  possible_keys: string | null;  // 可能用到的索引
  key: string | null;            // 实际用到的索引，null = 没用索引
  key_len: string | null;        // 使用的索引长度（字节数）
  ref: string | null;            // 与索引比较的列或常量
  rows: number;                  // 估算扫描行数
  Extra: string | null;          // 额外信息（Using filesort 等）
}

/**
 * EXPLAIN 分析结果
 *
 * 面试亮点：warnings 字段是服务层主动分析出的性能问题，
 * 而不是把原始 EXPLAIN 结果直接丢给 AI 让它自己判断。
 *
 * 主动分析的好处：
 * 1. AI 不需要理解 EXPLAIN 的每个字段含义，直接读 warnings 就知道有没有问题
 * 2. 警告信息是人类可读的自然语言，方便直接展示给用户
 * 3. 阈值（EXPLAIN_FULL_SCAN_WARN_ROWS）可配置，不同规模的数据库有不同的标准
 */
export interface ExplainResult {
  plan: ExplainRow[];    // 原始 EXPLAIN 结果，供 AI 深度分析
  warnings: string[];    // 服务层主动识别的性能警告
}

/**
 * EXPLAIN 分析服务
 *
 * 面试亮点：EXPLAIN 工具的价值 —— 让 AI 在执行查询前先"预演"。
 *
 * 工作流程：
 * 1. AI 生成 SELECT 语句
 * 2. 先调用 mysql_explain 分析执行计划
 * 3. 如果有全表扫描警告，AI 可以优化 SQL 或提示用户添加索引
 * 4. 确认没有性能问题后，再调用 mysql_query 执行
 *
 * 这个"先 EXPLAIN 再执行"的模式，是 DBA 的日常工作习惯，
 * 把它内置到 MCP Server 里，让 AI 也能遵循这个最佳实践。
 *
 * 不这样做的后果：AI 直接执行没有索引的查询，
 * 在大表上触发全表扫描，可能导致数据库响应变慢，影响其他业务。
 */
@Injectable()
export class ExplainService {
  constructor(
    private readonly pool: ConnectionPoolService,
    private readonly config: ConfigService,
  ) {}

  /**
   * 执行 EXPLAIN 并分析结果
   *
   * 面试亮点：全表扫描警告的判断条件是 type=ALL AND rows > threshold。
   *
   * 为什么要同时检查 rows？
   * - 小表（如配置表、字典表）全表扫描是正常的，rows 很小，性能影响可以忽略。
   * - 大表全表扫描才是真正的性能问题。
   * 只检查 type=ALL 会产生大量误报，让用户对警告脱敏（"狼来了"效应）。
   * 加上 rows > EXPLAIN_FULL_SCAN_WARN_ROWS（默认 10000）的阈值，
   * 只在真正有风险时才发出警告，提高警告的信噪比。
   *
   * EXPLAIN 本身不执行查询，只分析执行计划，所以不需要 params 参数。
   * （EXPLAIN 不支持参数化查询，直接拼接 SQL 字符串是安全的，
   * 因为 SQL 已经经过 AstValidationService 的 AST 校验）
   */
  async explain(sql: string, database?: string): Promise<ExplainResult> {
    const rows = await this.pool.execute<ExplainRow[]>(`EXPLAIN ${sql}`, [], database);
    const warnRows = this.config.get('EXPLAIN_FULL_SCAN_WARN_ROWS');
    const warnings: string[] = [];

    for (const row of rows) {
      // type=ALL 是全表扫描，rows 超过阈值时才发出警告（避免小表误报）
      if (row.type === 'ALL' && row.rows > warnRows) {
        warnings.push(`Full table scan on '${row.table}' (type=ALL, rows≈${row.rows})`);
      }
    }

    return { plan: rows, warnings };
  }
}
