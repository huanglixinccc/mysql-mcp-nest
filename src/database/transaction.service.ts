import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';
import { ConfigService } from '../config/config.service';

/**
 * 单条事务语句的输入结构
 */
export interface StatementInput {
  sql: string;
  params?: any[];
}

/**
 * 事务执行结果
 */
export interface TransactionResult {
  success: boolean;
  results: Array<{ affectedRows: number; insertId: number }>;
  riskLevel: 'high';
}

/**
 * 事务执行服务
 */
@Injectable()
export class TransactionService {
  constructor(
    private readonly pool: ConnectionPoolService,
    private readonly config: ConfigService,
  ) {}

  /**
   * 在单个连接上执行多条语句，保证原子性
   */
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
          // conn.execute 而不是 pool.execute，保证在同一个连接上执行
          const [result] = await conn.execute(stmt.sql, stmt.params ?? []) as any;
          results.push({ affectedRows: result.affectedRows ?? 0, insertId: result.insertId ?? 0 });
        }
        await conn.commit();
      } catch (err) {
        // 任意语句失败 → 回滚所有已执行的语句 → 重新抛出让调用方感知
        await conn.rollback();
        throw err;
      }
      // 连接释放由 withConnection 的 finally 负责，这里不需要 conn.release()
    }, database);

    return { success: true, results, riskLevel: 'high' };
  }
}
