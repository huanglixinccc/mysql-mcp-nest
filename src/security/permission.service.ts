import { Injectable } from '@nestjs/common';
import { ConfigService } from '../config/config.service';

/**
 * 权限检查服务 —— 运行时的操作门控
 *
 * 面试亮点：为什么要单独抽一个 PermissionService，而不是在每个工具里直接读 ConfigService？
 *
 * 1. 单一职责：权限判断逻辑集中在一处，改权限规则只改这一个文件。
 *    如果散落在各工具里，改一个规则要改 N 个地方，容易遗漏。
 *
 * 2. 可测试性：单元测试只需要 mock ConfigService，就能覆盖所有权限场景，
 *    不需要启动真实数据库。
 *
 * 3. 语义清晰：canExecuteWrite() 比 config.get('PERMISSION_MODE') !== 'read_only' 更易读，
 *    调用方不需要了解权限模式的实现细节。
 *
 * 不这样做的后果：权限逻辑散落各处，某天改了 PERMISSION_MODE 的判断逻辑，
 * 漏改了某个工具，导致权限绕过，安全漏洞难以发现。
 */
@Injectable()
export class PermissionService {
  constructor(private readonly config: ConfigService) {}

  /**
   * 检查数据库是否在白名单内
   *
   * 面试亮点：三段式短路逻辑，每一段都有明确的语义：
   * 1. 没有指定数据库 → 放行（工具可以不指定 database，使用连接默认库）
   * 2. 白名单为空 → 放行（空白名单 = 不限制，而不是"禁止所有"）
   * 3. 不在白名单 → 拒绝，返回具体错误信息
   *
   * 不这样做的后果：如果把"空白名单"理解为"禁止所有"，
   * 用户不配置 ALLOWED_DATABASES 时所有操作都会被拒绝，体验极差。
   * 语义必须明确：空 = 不限制，有值 = 白名单过滤。
   */
  checkDatabase(database?: string): { allowed: boolean; error?: string } {
    if (!database) return { allowed: true };
    const allowedDbs = this.config.allowedDatabases;
    if (allowedDbs.length === 0) return { allowed: true };
    if (!allowedDbs.includes(database)) {
      return { allowed: false, error: `Database '${database}' is not in the allowed list` };
    }
    return { allowed: true };
  }

  /**
   * 是否允许写操作（INSERT/UPDATE/DELETE）
   *
   * 面试亮点：方法名用动词 can，语义是"能否执行"，返回 boolean。
   * 调用方：if (!permission.canExecuteWrite()) throw new Error(...)
   * 比 if (config.get('PERMISSION_MODE') === 'read_only') 更语义化，
   * 且隔离了配置细节（未来改权限模型，调用方代码不需要改）。
   */
  canExecuteWrite(): boolean {
    return this.config.canWrite;
  }

  /**
   * 是否允许 DDL 操作（CREATE/ALTER/DROP/TRUNCATE）
   *
   * 面试亮点：DDL 是最高危的操作类别，需要双重条件：
   * PERMISSION_MODE=full AND ENABLE_DDL=true
   * 这个方法封装了双重条件，调用方只需要调用一次，不需要自己组合条件。
   * 具体的双重条件逻辑在 ConfigService.canDDL 里，这里只是透传。
   */
  canExecuteDDL(): boolean {
    return this.config.canDDL;
  }

  /**
   * 是否允许事务操作
   *
   * 面试亮点：事务需要两个条件同时满足：
   * 1. canWrite：事务里通常包含写操作，只读模式下开事务没有意义
   * 2. ENABLE_TRANSACTION：事务是高风险操作（长事务会锁表），需要显式开启
   *
   * 不这样做的后果：只读模式下如果允许开事务，
   * 虽然写操作会被拦截，但 BEGIN 不会被拦截，
   * 可能导致连接一直持有未提交的事务，占用数据库资源。
   */
  canExecuteTransaction(): boolean {
    return this.config.canWrite && this.config.get('ENABLE_TRANSACTION');
  }
}
