import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';
import { ConfigService } from '../config/config.service';

/**
 * 单条事务语句的输入结构
 *
 * 面试亮点：params 是可选的（params?），
 * 因为有些语句（如纯 INSERT VALUES）可能不需要参数化，
 * 但大多数情况下应该使用参数化查询防止注入。
 * ?? [] 在 execute 时提供默认值，保证 mysql2 不会收到 undefined。
 */
export interface StatementInput {
  sql: string;
  params?: any[];
}

/**
 * 事务执行结果
 *
 * 面试亮点：results 是数组，与 statements 输入一一对应。
 * AI 可以通过 results[i] 知道第 i 条语句影响了多少行，
 * 方便在事务执行后做结果验证（如"预期插入 3 行，实际插入了 3 行"）。
 *
 * riskLevel: 'high' —— 事务比单条 DML 风险更高：
 * - 事务持有锁的时间更长，可能导致其他查询等待
 * - 多条语句组合执行，影响范围更大
 * - 一旦 commit，所有变更同时生效，无法部分回滚
 */
export interface TransactionResult {
  success: boolean;
  results: Array<{ affectedRows: number; insertId: number }>;
  riskLevel: 'high';
}

/**
 * 事务执行服务
 *
 * 面试亮点：事务的核心挑战是"要么全成功，要么全回滚"。
 * 这个服务用 try/catch/rollback 模式保证了原子性（Atomicity）。
 *
 * ACID 特性在这里的体现：
 * - A（原子性）：catch 里 rollback，保证部分失败时全部撤销
 * - C（一致性）：由 MySQL 的约束（外键、唯一索引）保证
 * - I（隔离性）：由 MySQL 的事务隔离级别保证（默认 REPEATABLE READ）
 * - D（持久性）：commit 后由 MySQL 的 redo log 保证
 *
 * 为什么用 withConnection 而不是 execute？
 * 事务需要在同一个连接上执行 BEGIN/多条SQL/COMMIT，
 * 如果用 execute（每次从池里取连接），三次调用可能拿到三个不同的连接，
 * 事务就无法正常工作。withConnection 保证整个事务在同一个连接上执行。
 *
 * 不这样做的后果：事务语句分散在不同连接上，
 * BEGIN 在连接 A，INSERT 在连接 B，COMMIT 在连接 C，
 * 实际上没有任何事务保护，数据一致性无法保证。
 */
@Injectable()
export class TransactionService {
  constructor(
    private readonly pool: ConnectionPoolService,
    private readonly config: ConfigService,
  ) {}

  /**
   * 在单个连接上执行多条语句，保证原子性
   *
   * 面试亮点：TRANSACTION_MAX_STATEMENTS 限制的必要性。
   *
   * 为什么要限制事务语句数？
   * 1. 防止超大事务：事务越大，持有锁的时间越长，阻塞其他操作的风险越高。
   * 2. 防止 AI 误操作：AI 可能生成包含几百条语句的事务，
   *    一旦执行，影响范围极大，且难以回滚（commit 后无法撤销）。
   * 3. 内存保护：results 数组会随语句数增长，超大事务可能耗尽内存。
   *
   * try/catch 模式（面试必考）：
   * - try：逐条执行语句，收集结果
   * - catch：任意一条失败 → rollback → 重新抛出异常（让调用方知道失败了）
   * - 没有 finally：连接的释放由 withConnection 的 finally 负责，职责分离
   *
   * 为什么 catch 里要 throw err？
   * 如果只 rollback 不 throw，调用方会收到 success=true 的假象，
   * 以为事务成功了，实际上什么都没执行。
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
