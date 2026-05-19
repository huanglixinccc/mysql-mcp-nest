import { Injectable } from '@nestjs/common';
import { ConfigService } from '../config/config.service';

/**
 * 权限检查服务 —— 运行时的操作门控
 */
@Injectable()
export class PermissionService {
  constructor(private readonly config: ConfigService) {}

  /**
   * 检查数据库是否在白名单内
   *
   * 三段式短路逻辑，每一段都有明确的语义：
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
   */
  canExecuteWrite(): boolean {
    return this.config.canWrite;
  }

  /**
   * 是否允许 DDL 操作（CREATE/ALTER/DROP/TRUNCATE）
   */
  canExecuteDDL(): boolean {
    return this.config.canDDL;
  }

  /**
   * 是否允许事务操作
   */
  canExecuteTransaction(): boolean {
    return this.config.canWrite && this.config.get('ENABLE_TRANSACTION');
  }
}
