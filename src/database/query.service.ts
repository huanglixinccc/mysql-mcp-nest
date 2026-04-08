import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';
import { ConfigService } from '../config/config.service';

export interface QueryResult {
  rows: any[];
  rowCount: number;
  fields: string[];
  truncated: boolean;
}

@Injectable()
export class QueryService {
  constructor(
    private readonly pool: ConnectionPoolService,
    private readonly config: ConfigService,
  ) {}

  async query(sql: string, params: any[] = [], database?: string, limit?: number): Promise<QueryResult> {
    const hardLimit = this.config.get('MAX_QUERY_LIMIT_HARD');
    const defaultLimit = this.config.get('MAX_QUERY_LIMIT');
    const effectiveLimit = Math.min(limit ?? defaultLimit, hardLimit);

    // 追加 LIMIT（若 SQL 中没有）
    const normalizedSql = sql.trimEnd().replace(/;$/, '');
    const hasLimit = /\bLIMIT\b/i.test(normalizedSql);
    const finalSql = hasLimit ? normalizedSql : `${normalizedSql} LIMIT ${effectiveLimit + 1}`;

    const rows = await this.pool.execute<any[]>(finalSql, params, database);

    const truncated = !hasLimit && rows.length > effectiveLimit;
    const resultRows = truncated ? rows.slice(0, effectiveLimit) : rows;
    const fields = resultRows.length > 0 ? Object.keys(resultRows[0]) : [];

    return {
      rows: resultRows,
      rowCount: resultRows.length,
      fields,
      truncated,
    };
  }
}
