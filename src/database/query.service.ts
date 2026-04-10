import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';
import { ConfigService } from '../config/config.service';

/**
 * SELECT 查询结果结构
 *
 * 面试亮点：为什么要定义 QueryResult 而不是直接返回 any[]？
 *
 * 1. 类型安全：调用方能通过 IDE 自动补全知道有哪些字段，不需要猜。
 * 2. truncated 字段是关键信息：告诉 AI "结果被截断了，还有更多数据"。
 *    如果不返回这个字段，AI 可能误以为查询结果就是全部数据，
 *    做出错误的分析判断（如"表里只有 100 条数据"）。
 * 3. fields 字段：返回列名列表，AI 可以用来生成后续查询的列名，
 *    不需要再发一次 DESCRIBE 请求。
 */
export interface QueryResult {
  rows: any[];
  rowCount: number;
  fields: string[];      // 列名列表，方便 AI 了解结果结构
  truncated: boolean;    // 结果是否被截断，AI 需要知道这一点
}

/**
 * SELECT 查询服务
 *
 * 面试亮点：这个服务只做一件事 —— 安全地执行 SELECT 并返回结构化结果。
 * 它不做权限检查（PermissionService 的职责），不做 SQL 校验（AstValidationService 的职责），
 * 只负责"执行 + 限流 + 格式化结果"。
 * 单一职责原则让每个类都很小、很聚焦，测试和维护都更容易。
 */
@Injectable()
export class QueryService {
  constructor(
    private readonly pool: ConnectionPoolService,
    private readonly config: ConfigService,
  ) {}

  /**
   * 执行 SELECT 查询，自动注入 LIMIT 防止全表扫描
   *
   * 面试亮点：LIMIT 注入策略 —— "多取一行"技巧
   *
   * 为了判断结果是否被截断，我们请求 effectiveLimit + 1 行：
   * - 如果返回了 effectiveLimit + 1 行，说明还有更多数据，truncated = true
   * - 如果返回了 ≤ effectiveLimit 行，说明已经是全部数据，truncated = false
   * 最终只返回前 effectiveLimit 行给调用方。
   *
   * 不这样做的后果：如果只请求 effectiveLimit 行，
   * 当表里恰好有 effectiveLimit 条数据时，无法判断是"恰好全部"还是"被截断了"，
   * AI 会得到错误的 truncated=false 信号。
   *
   * 面试亮点：hardLimit 是用户无法突破的上限。
   * Math.min(limit ?? defaultLimit, hardLimit) 保证：
   * - 用户不传 limit → 用 defaultLimit（如 100）
   * - 用户传了 limit → 取 min(用户值, hardLimit)，防止用户请求 limit=999999
   *
   * @param sql       已经过 AST 校验的 SELECT 语句
   * @param params    参数化查询的参数列表
   * @param database  可选，指定数据库
   * @param limit     调用方期望的行数上限，不能超过 hardLimit
   */
  async query(sql: string, params: any[] = [], database?: string, limit?: number): Promise<QueryResult> {
    const hardLimit = this.config.get('MAX_QUERY_LIMIT_HARD');
    const defaultLimit = this.config.get('MAX_QUERY_LIMIT');
    // Math.min 保证用户传入的 limit 不能突破硬上限
    const effectiveLimit = Math.min(limit ?? defaultLimit, hardLimit);

    // 去掉末尾分号，防止拼接 LIMIT 后出现 "SELECT 1; LIMIT 100" 这样的语法错误
    const normalizedSql = sql.trimEnd().replace(/;$/, '');

    // 如果 SQL 里已经有 LIMIT，尊重用户的意图，不再追加
    // 面试亮点：\b 是单词边界，防止 "SUBLIMIT" 这样的列名被误匹配
    const hasLimit = /\bLIMIT\b/i.test(normalizedSql);

    // 多取一行用于判断 truncated
    const finalSql = hasLimit ? normalizedSql : `${normalizedSql} LIMIT ${effectiveLimit + 1}`;

    const rows = await this.pool.execute<any[]>(finalSql, params, database);

    // 判断是否截断：只有在我们追加了 LIMIT 的情况下才可能截断
    const truncated = !hasLimit && rows.length > effectiveLimit;
    // 截断时只返回前 effectiveLimit 行（去掉多取的那一行）
    const resultRows = truncated ? rows.slice(0, effectiveLimit) : rows;

    // 从第一行提取列名；空结果集时返回空数组
    const fields = resultRows.length > 0 ? Object.keys(resultRows[0]) : [];

    return {
      rows: resultRows,
      rowCount: resultRows.length,
      fields,
      truncated,
    };
  }
}
