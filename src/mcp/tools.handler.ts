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
   * 把 permission.checkDatabase() 的结果转换为异常抛出，
   * 统一了错误处理方式（调用方只需要 try/catch，不需要判断返回值）。
   */
  private checkDb(database?: string) {
    const check = this.permission.checkDatabase(database);
    if (!check.allowed) throw new Error(check.error);
  }

  /**
   * 检测 DML 语句类型（粗粒度，用于传给 AST 校验器）
   */
  private detectDmlType(sql: string): string {
    const trimmed = sql.trimStart().toLowerCase();
    if (trimmed.startsWith('insert')) return 'insert';
    if (trimmed.startsWith('update')) return 'update';
    if (trimmed.startsWith('delete')) return 'delete';
    return 'unknown';
  }
}
