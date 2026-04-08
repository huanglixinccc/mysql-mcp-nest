import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';
import { ConfigService } from '../config/config.service';

export interface ExplainRow {
  id: number;
  select_type: string;
  table: string;
  type: string;
  possible_keys: string | null;
  key: string | null;
  key_len: string | null;
  ref: string | null;
  rows: number;
  Extra: string | null;
}

export interface ExplainResult {
  plan: ExplainRow[];
  warnings: string[];
}

@Injectable()
export class ExplainService {
  constructor(
    private readonly pool: ConnectionPoolService,
    private readonly config: ConfigService,
  ) {}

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
