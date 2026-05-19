import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';
import { ConfigService } from '../config/config.service';

/**
 * SELECT 查询结果结构
 */
export interface QueryResult {
  rows: any[];
  rowCount: number;
  fields: string[];      // 列名列表，方便 AI 了解结果结构
  truncated: boolean;    // 结果是否被截断，AI 需要知道这一点
}

/**
 * SELECT 查询服务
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
