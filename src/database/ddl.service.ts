import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';

/**
 * DDL 执行结果结构
 */
export interface DdlResult {
  success: boolean;
  message: string;
  riskLevel: 'high';   // 字面量类型，固定为 high，提醒调用方这是高危操作
}

/**
 * DDL 执行服务（CREATE / ALTER / DROP / TRUNCATE / RENAME）
 */
@Injectable()
export class DdlService {
  constructor(private readonly pool: ConnectionPoolService) {}

  async execute(sql: string, database?: string): Promise<DdlResult> {
    await this.pool.execute(sql, [], database);
    return { success: true, message: 'DDL executed successfully', riskLevel: 'high' };
  }
}
