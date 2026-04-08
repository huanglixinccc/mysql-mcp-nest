import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';

export interface DdlResult {
  success: boolean;
  message: string;
  riskLevel: 'high';
}

@Injectable()
export class DdlService {
  constructor(private readonly pool: ConnectionPoolService) {}

  async execute(sql: string, database?: string): Promise<DdlResult> {
    await this.pool.execute(sql, [], database);
    return { success: true, message: 'DDL executed successfully', riskLevel: 'high' };
  }
}
