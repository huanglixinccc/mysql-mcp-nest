import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';

/**
 * DML 执行结果结构
 *
 * 面试亮点：riskLevel 字段的类型是字面量类型 'medium'，而不是 string。
 *
 * 用字面量类型的好处：
 * - 调用方可以用 result.riskLevel === 'high' 做类型收窄（Type Narrowing）
 * - IDE 自动补全时只会提示 'medium'，不会提示任意字符串
 * - 编译期就能发现 riskLevel: 'low' 这样的拼写错误
 *
 * DML（INSERT/UPDATE/DELETE）固定是 medium 风险：
 * - 比 SELECT（low）高：会修改数据
 * - 比 DDL（high）低：不会改变表结构，可以通过事务回滚
 * 这个风险等级会透传给 AI，让 AI 在展示结果时给出适当的提示。
 */
export interface DmlResult {
  affectedRows: number;   // 受影响的行数（UPDATE/DELETE 时有意义）
  insertId: number;       // 自增主键 ID（INSERT 时有意义，其他操作为 0）
  changedRows: number;    // 实际变更的行数（UPDATE 时：值没变的行不计入）
  riskLevel: 'medium';    // 字面量类型，固定为 medium
}

/**
 * DML 执行服务（INSERT / UPDATE / DELETE）
 *
 * 面试亮点：DmlService 极其简单，只有一个方法，只做一件事：
 * 执行 DML 并把 mysql2 的原始结果格式化成统一的 DmlResult。
 *
 * 为什么要格式化？
 * mysql2 返回的 ResultSetHeader 包含很多字段（fieldCount、info、serverStatus 等），
 * 大部分对 AI 没有意义。格式化后只保留有用的字段，减少噪音。
 *
 * affectedRows vs changedRows 的区别（面试常考）：
 * - affectedRows：WHERE 条件匹配到的行数
 * - changedRows：实际发生值变化的行数
 * 例如：UPDATE users SET status=1 WHERE status=1
 * affectedRows=5（匹配了 5 行），changedRows=0（值没变，没有实际写入）
 * 这个区别对于判断"操作是否真的生效"很重要。
 *
 * ?? 0 的作用：mysql2 在某些情况下这些字段可能是 undefined，
 * 用空值合并运算符提供默认值 0，保证返回结构的完整性。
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
