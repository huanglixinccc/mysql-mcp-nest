import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';

/**
 * DML 执行结果结构
 */
export interface DmlResult {
  affectedRows: number;   // 受影响的行数（UPDATE/DELETE 时有意义）
  insertId: number;       // 自增主键 ID（INSERT 时有意义，其他操作为 0）
  changedRows: number;    // 实际变更的行数（UPDATE 时：值没变的行不计入）
  riskLevel: 'medium';    // 字面量类型，固定为 medium
}

/**
 * DML 执行服务（INSERT / UPDATE / DELETE）
 */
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
