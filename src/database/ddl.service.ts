import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';

/**
 * DDL 执行结果结构
 *
 * 面试亮点：riskLevel 固定为字面量类型 'high'，与 DmlResult 的 'medium' 形成对比。
 *
 * DDL 为什么是 high 风险？
 * - DDL 操作（CREATE/ALTER/DROP/TRUNCATE）会修改表结构，且大多数不可回滚。
 *   MySQL 中 DDL 会隐式提交当前事务（Implicit Commit），
 *   即使在事务里执行 DROP TABLE，也无法通过 ROLLBACK 撤销。
 * - DROP TABLE 删除的数据无法通过普通手段恢复（需要 binlog 回放）。
 *
 * success + message 的设计：
 * - DDL 执行成功时 mysql2 不返回 affectedRows，只有执行是否成功的信息。
 * - 用 success: boolean + message: string 比直接返回 void 更友好，
 *   AI 可以把 message 展示给用户，确认操作已完成。
 */
export interface DdlResult {
  success: boolean;
  message: string;
  riskLevel: 'high';   // 字面量类型，固定为 high，提醒调用方这是高危操作
}

/**
 * DDL 执行服务（CREATE / ALTER / DROP / TRUNCATE / RENAME）
 *
 * 面试亮点：DDL 服务故意设计得很薄（Thin Service）。
 *
 * 所有的安全校验（是否允许 DDL、是否允许 DROP、系统库保护）
 * 都在 tools.handler.ts 的调用链上游完成（AstValidationService + PermissionService）。
 * 到达 DdlService.execute() 时，SQL 已经是"经过审查的安全 SQL"。
 *
 * 这是"关注点分离"的体现：
 * - 安全层（Security）：决定"能不能执行"
 * - 服务层（Service）：只管"怎么执行"
 * 两层职责清晰，互不干扰。
 *
 * 不这样做的后果：如果在 DdlService 里再做一遍权限检查，
 * 就会出现重复逻辑，两处逻辑可能不一致，产生安全漏洞或误拦截。
 *
 * DDL 不需要 params 参数：
 * DDL 语句（如 CREATE TABLE、ALTER TABLE）通常不包含用户输入的动态参数，
 * 所以不需要参数化查询，直接传空数组 []。
 */
@Injectable()
export class DdlService {
  constructor(private readonly pool: ConnectionPoolService) {}

  async execute(sql: string, database?: string): Promise<DdlResult> {
    await this.pool.execute(sql, [], database);
    return { success: true, message: 'DDL executed successfully', riskLevel: 'high' };
  }
}
