import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';
import { ConfigService } from '../config/config.service';

export interface StatementInput {
  sql: string;
  params?: any[];
}

export interface TransactionResult {
  success: boolean;
  results: Array<{ affectedRows: number; insertId: number }>;
  riskLevel: 'high';
}

@Injectable()
export class TransactionService {
  constructor(
    private readonly pool: ConnectionPoolService,
    private readonly config: ConfigService,
  ) {}

  async execute(statements: StatementInput[], database?: string): Promise<TransactionResult> {
    const maxStatements = this.config.get('TRANSACTION_MAX_STATEMENTS');
    if (statements.length > maxStatements) {
      throw new Error(`Too many statements: ${statements.length} exceeds limit of ${maxStatements}`);
    }

    const results: Array<{ affectedRows: number; insertId: number }> = [];

    await this.pool.withConnection(async (conn) => {
      await conn.beginTransaction();
      try {
        for (const stmt of statements) {
          const [result] = await conn.execute(stmt.sql, stmt.params ?? []) as any;
          results.push({ affectedRows: result.affectedRows ?? 0, insertId: result.insertId ?? 0 });
        }
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      }
    }, database);

    return { success: true, results, riskLevel: 'high' };
  }
}
