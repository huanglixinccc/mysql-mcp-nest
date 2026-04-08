import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';

export interface DmlResult {
  affectedRows: number;
  insertId: number;
  changedRows: number;
  riskLevel: 'medium';
}

@Injectable()
export class DmlService {
  constructor(private readonly pool: ConnectionPoolService) {}

  async execute(sql: string, params: any[] = [], database?: string): Promise<DmlResult> {
    const result = await this.pool.execute<any>(sql, params, database);
    return {
      affectedRows: result.affectedRows ?? 0,
      insertId: result.insertId ?? 0,
      changedRows: result.changedRows ?? 0,
      riskLevel: 'medium',
    };
  }
}
