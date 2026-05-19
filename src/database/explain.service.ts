import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';
import { ConfigService } from '../config/config.service';

/**
 * EXPLAIN 单行结果结构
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
 */
export interface ExplainResult {
  plan: ExplainRow[];    // 原始 EXPLAIN 结果，供 AI 深度分析
  warnings: string[];    // 服务层主动识别的性能警告
}

/**
 * EXPLAIN 分析服务
 */
@Injectable()
export class ExplainService {
  constructor(
    private readonly pool: ConnectionPoolService,
    private readonly config: ConfigService,
  ) {}

  /**
   * 执行 EXPLAIN 并分析结果
   */
  async explain(sql: string, database?: string): Promise<ExplainResult> {
    const rows = await this.pool.execute<ExplainRow[]>(`EXPLAIN ${sql}`, [], database);
    const warnRows = this.config.get('EXPLAIN_FULL_SCAN_WARN_ROWS');
    const warnings: string[] = [];

    for (const row of rows) {
      if (row.type === 'ALL' && row.rows > warnRows) {
        warnings.push(`Full table scan on '${row.table}' (type=ALL, rows≈${row.rows})`);
      }
    }

    return { plan: rows, warnings };
  }
}
