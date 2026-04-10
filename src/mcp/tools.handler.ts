import { Injectable } from '@nestjs/common';
import { ConfigService } from '../config/config.service';
import { QueryService } from '../database/query.service';
import { DmlService } from '../database/dml.service';
import { DdlService } from '../database/ddl.service';
import { SchemaService } from '../database/schema.service';
import { ExplainService } from '../database/explain.service';
import { TransactionService } from '../database/transaction.service';
import { AstValidationService } from '../security/ast-validation.service';
import { PermissionService } from '../security/permission.service';
import { AuditService } from '../security/audit.service';

/**
 * MCP 工具请求分发器 —— 整个项目的"大脑"
 *
 * 面试亮点：ToolsHandler 是典型的"门面模式"（Facade Pattern）。
 *
 * 它把复杂的调用链（权限检查 → SQL 校验 → 执行 → 审计）
 * 封装成一个统一的 handle(toolName, args) 接口，
 * 调用方（McpService）不需要知道内部有多少个服务在协作。
 *
 * 依赖注入了 10 个服务，但每个服务职责单一：
 * - ConfigService：读配置
 * - QueryService / DmlService / DdlService / SchemaService / ExplainService / TransactionService：执行
 * - AstValidationService：SQL 安全校验
 * - PermissionService：操作权限检查
 * - AuditService：审计日志
 *
 * 不这样做的后果：如果把所有逻辑都写在一个类里，
 * 这个类会变成几千行的"上帝类"（God Class），
 * 难以测试、难以维护、难以理解。
 */
@Injectable()
export class ToolsHandler {
  constructor(
    private readonly config: ConfigService,
    private readonly query: QueryService,
    private readonly dml: DmlService,
    private readonly ddl: DdlService,
    private readonly schema: SchemaService,
    private readonly explain: ExplainService,
    private readonly transaction: TransactionService,
    private readonly astValidator: AstValidationService,
    private readonly permission: PermissionService,
    private readonly audit: AuditService,
  ) {}

  /**
   * 统一入口：执行工具调用并记录审计日志
   *
   * 面试亮点：handle() 用 try/catch/finally 实现了"横切关注点"（Cross-Cutting Concern）。
   *
   * 审计日志是一个横切关注点：无论哪个工具被调用、成功还是失败，
   * 都需要记录日志。如果在每个 handleXxx 方法里各自记录，
   * 就会有大量重复代码，且容易遗漏（如新增工具时忘记加日志）。
   *
   * finally 块的关键作用：
   * - 成功时：success=true，error=undefined，result 有值
   * - 失败时：success=false，error=err.message，result=undefined
   * 无论哪种情况，finally 都会执行，保证审计日志不丢失。
   *
   * 面试亮点：durationMs = Date.now() - start
   * start 在 try 之前记录，durationMs 在 finally 里计算，
   * 这样无论成功还是失败，都能记录到准确的执行耗时。
   *
   * result?.rowCount ?? result?.affectedRows：
   * - SELECT 返回 rowCount（查询了多少行）
   * - DML 返回 affectedRows（影响了多少行）
   * 用可选链 + 空值合并，兼容两种结果结构，不需要判断工具类型。
   */
  async handle(toolName: string, args: Record<string, any>): Promise<any> {
    const start = Date.now();
    let success = false;
    let error: string | undefined;
    let result: any;

    try {
      result = await this.dispatch(toolName, args);
      success = true;
      return result;
    } catch (err: any) {
      error = err.message;
      throw err;  // 重新抛出，让 McpService 把错误返回给 AI
    } finally {
      // finally 保证：无论成功还是失败，审计日志一定会被写入
      this.audit.log({
        timestamp: new Date().toISOString(),
        tool: toolName,
        // args.sql 不存在时（如 list_databases）记录 'n/a'
        sqlHash: args.sql ? this.audit.hashSql(args.sql) : 'n/a',
        database: args.database,
        success,
        durationMs: Date.now() - start,
        // SELECT 用 rowCount，DML 用 affectedRows，两者取其一
        rowsAffected: result?.rowCount ?? result?.affectedRows,
        error,
      });
    }
  }

  /**
   * 工具名到处理方法的路由
   *
   * 面试亮点：switch 比 if-else if 链更清晰，
   * 且 V8 引擎对 switch(string) 有哈希表优化，O(1) 查找。
   *
   * Schema 类工具（list_databases、list_tables、describe_table）
   * 不需要 SQL 校验，直接调用 SchemaService，逻辑简单，不单独抽方法。
   * DML/DDL/事务类工具逻辑复杂（需要权限检查 + SQL 校验），单独抽 handleXxx 方法。
   *
   * 不这样做的后果：如果不用 dispatch 分发，handle() 方法会变成一个
   * 几百行的巨型 switch，可读性极差。
   */
  private async dispatch(toolName: string, args: Record<string, any>): Promise<any> {
    switch (toolName) {
      case 'mysql_query':
        return this.handleQuery(args);
      case 'mysql_execute':
        return this.handleExecute(args);
      case 'mysql_ddl':
        return this.handleDdl(args);
      case 'mysql_list_databases':
        return this.schema.listDatabases();
      case 'mysql_list_tables':
        return this.schema.listTables(args.database);
      case 'mysql_describe_table':
        return this.schema.describeTable(args.database, args.table);
      case 'mysql_explain':
        return this.handleExplain(args);
      case 'mysql_transaction':
        return this.handleTransaction(args);
      default:
        throw new Error(`Unknown tool: ${toolName}`);
    }
  }

  /**
   * SELECT 查询处理
   *
   * 面试亮点：安全校验的顺序很重要：
   * 1. checkDb：先检查数据库白名单（快速失败，不需要解析 SQL）
   * 2. astValidator.validate：再做 AST 校验（相对耗时）
   * 3. query.query：最后才执行（最耗时）
   *
   * 这是"快速失败"原则：把最便宜的检查放在最前面，
   * 一旦失败立即返回，不浪费后续步骤的资源。
   *
   * SELECT 不需要权限检查（read_only 模式也允许 SELECT），
   * 所以这里没有 permission.canExecuteWrite() 的调用。
   */
  private async handleQuery(args: Record<string, any>) {
    const { sql, params = [], database, limit } = args;
    this.checkDb(database);
    const validation = this.astValidator.validate(sql, 'select');
    if (!validation.valid) throw new Error(validation.error);
    return this.query.query(sql, params, database, limit);
  }

  /**
   * DML 执行处理（INSERT / UPDATE / DELETE）
   *
   * 面试亮点：DML 的校验链比 SELECT 多了两步：
   * 1. permission.canExecuteWrite()：权限检查（read_only 模式直接拒绝）
   * 2. detectDmlType()：检测语句类型，传给 astValidator 做类型门控
   * 3. requireWhere：UPDATE/DELETE 强制要求 WHERE 子句
   *
   * detectDmlType 用字符串前缀检测而不是 AST 解析，
   * 因为这里只需要粗粒度的类型判断（insert/update/delete），
   * 精确的 AST 校验由 astValidator.validate 完成，不需要解析两次。
   */
  private async handleExecute(args: Record<string, any>) {
    const { sql, params = [], database } = args;
    if (!this.permission.canExecuteWrite()) {
      throw new Error('Write operations are not allowed in current PERMISSION_MODE');
    }
    this.checkDb(database);
    const stmtType = this.detectDmlType(sql);
    const validation = this.astValidator.validate(sql, stmtType as any, {
      requireWhere: this.config.get('REQUIRE_WHERE_CLAUSE'),
    });
    if (!validation.valid) throw new Error(validation.error);
    return this.dml.execute(sql, params, database);
  }

  /**
   * DDL 执行处理（CREATE / ALTER / DROP / TRUNCATE）
   *
   * 面试亮点：DDL 有最严格的校验链，体现了"纵深防御"（Defense in Depth）：
   *
   * 第一道：ENABLE_DDL 配置开关（快速失败）
   * 第二道：permission.canExecuteDDL()（PERMISSION_MODE=full 双重条件）
   * 第三道：数据库白名单检查
   * 第四道：AST 校验（包含 allowDrop、allowTruncate 的额外开关）
   *
   * 四道防线独立，任意一道失败都会拒绝请求。
   * 即使某道防线被绕过（如配置错误），其他防线仍然有效。
   * 这是安全设计中"不依赖单点防御"的体现。
   */
  private async handleDdl(args: Record<string, any>) {
    const { sql, database } = args;
    // 第一道：ENABLE_DDL 开关（默认 false，需要显式开启）
    if (!this.config.get('ENABLE_DDL')) {
      throw new Error('DDL is disabled. Set ENABLE_DDL=true to enable');
    }
    // 第二道：PERMISSION_MODE=full 才允许 DDL
    if (!this.permission.canExecuteDDL()) {
      throw new Error('DDL requires PERMISSION_MODE=full and ENABLE_DDL=true');
    }
    // 第三道：数据库白名单
    this.checkDb(database);
    // 第四道：AST 校验，DROP/TRUNCATE 需要额外的配置开关
    const validation = this.astValidator.validate(sql, 'ddl', {
      allowDrop: this.config.get('ALLOW_DROP'),
      allowTruncate: this.config.get('ALLOW_TRUNCATE'),
    });
    if (!validation.valid) throw new Error(validation.error);
    return this.ddl.execute(sql, database);
  }

  /**
   * EXPLAIN 分析处理
   *
   * 面试亮点：EXPLAIN 复用了 SELECT 的 AST 校验（expectedType='select'），
   * 因为 EXPLAIN 的参数就是一条 SELECT 语句。
   * EXPLAIN 本身不修改数据，所以不需要权限检查。
   */
  private async handleExplain(args: Record<string, any>) {
    const { sql, database } = args;
    this.checkDb(database);
    // EXPLAIN 的参数是 SELECT，复用 SELECT 的校验规则
    const validation = this.astValidator.validate(sql, 'select');
    if (!validation.valid) throw new Error(validation.error);
    return this.explain.explain(sql, database);
  }

  /**
   * 事务执行处理
   *
   * 面试亮点：v1 版本的事务只允许 INSERT 语句，这是有意为之的限制。
   *
   * 为什么 v1 只允许 INSERT？
   * - 批量插入是最常见的事务场景（如订单 + 订单明细同时插入）
   * - UPDATE/DELETE 在事务里风险更高（可能影响大量行）
   * - v1 先支持最安全的子集，后续版本再逐步放开
   *
   * 这是"渐进式开放"的设计哲学：
   * 宁可功能少一点，也要保证安全；
   * 功能可以后加，数据丢了找不回来。
   *
   * 每条语句都单独做 AST 校验，而不是整体校验，
   * 保证事务里的每一条语句都是合法的 INSERT。
   */
  private async handleTransaction(args: Record<string, any>) {
    const { statements, database } = args;
    if (!this.config.get('ENABLE_TRANSACTION')) {
      throw new Error('Transactions are disabled. Set ENABLE_TRANSACTION=true to enable');
    }
    if (!this.permission.canExecuteTransaction()) {
      throw new Error('Transactions require PERMISSION_MODE=read_write or full');
    }
    this.checkDb(database);
    // v1：逐条校验，每条语句必须是 INSERT（不允许 INSERT ... SELECT）
    for (const stmt of statements) {
      const validation = this.astValidator.validate(stmt.sql, 'insert', { allowInsertSelect: false });
      if (!validation.valid) throw new Error(`Transaction statement rejected: ${validation.error}`);
    }
    return this.transaction.execute(statements, database);
  }

  /**
   * 数据库白名单检查的包装方法
   *
   * 面试亮点：把 permission.checkDatabase() 的结果转换为异常抛出，
   * 统一了错误处理方式（调用方只需要 try/catch，不需要判断返回值）。
   * 这是"命令查询分离"（CQS）原则的变体：
   * 检查失败时抛异常，而不是返回错误对象，让调用链更简洁。
   */
  private checkDb(database?: string) {
    const check = this.permission.checkDatabase(database);
    if (!check.allowed) throw new Error(check.error);
  }

  /**
   * 检测 DML 语句类型（粗粒度，用于传给 AST 校验器）
   *
   * 面试亮点：用 trimStart().toLowerCase() + startsWith() 而不是正则，
   * 因为这里只需要判断语句的第一个关键字，字符串操作比正则更快、更直观。
   *
   * 为什么不直接用 AST 解析来检测类型？
   * AST 解析会在 astValidator.validate() 里做，这里提前检测是为了
   * 给 validate() 传入正确的 expectedType 参数，形成"类型门控"。
   * 如果 detectDmlType 返回 'unknown'，validate() 会因为类型不匹配而拒绝，
   * 这是一个额外的安全保障。
   */
  private detectDmlType(sql: string): string {
    const trimmed = sql.trimStart().toLowerCase();
    if (trimmed.startsWith('insert')) return 'insert';
    if (trimmed.startsWith('update')) return 'update';
    if (trimmed.startsWith('delete')) return 'delete';
    return 'unknown';
  }
}
