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
      throw err;
    } finally {
      this.audit.log({
        timestamp: new Date().toISOString(),
        tool: toolName,
        sqlHash: args.sql ? this.audit.hashSql(args.sql) : 'n/a',
        database: args.database,
        success,
        durationMs: Date.now() - start,
        rowsAffected: result?.rowCount ?? result?.affectedRows,
        error,
      });
    }
  }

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

  private async handleQuery(args: Record<string, any>) {
    const { sql, params = [], database, limit } = args;
    this.checkDb(database);
    const validation = this.astValidator.validate(sql, 'select');
    if (!validation.valid) throw new Error(validation.error);
    return this.query.query(sql, params, database, limit);
  }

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

  private async handleDdl(args: Record<string, any>) {
    const { sql, database } = args;
    if (!this.config.get('ENABLE_DDL')) {
      throw new Error('DDL is disabled. Set ENABLE_DDL=true to enable');
    }
    if (!this.permission.canExecuteDDL()) {
      throw new Error('DDL requires PERMISSION_MODE=full and ENABLE_DDL=true');
    }
    this.checkDb(database);
    const validation = this.astValidator.validate(sql, 'ddl', {
      allowDrop: this.config.get('ALLOW_DROP'),
      allowTruncate: this.config.get('ALLOW_TRUNCATE'),
    });
    if (!validation.valid) throw new Error(validation.error);
    return this.ddl.execute(sql, database);
  }

  private async handleExplain(args: Record<string, any>) {
    const { sql, database } = args;
    this.checkDb(database);
    const validation = this.astValidator.validate(sql, 'select');
    if (!validation.valid) throw new Error(validation.error);
    return this.explain.explain(sql, database);
  }

  private async handleTransaction(args: Record<string, any>) {
    const { statements, database } = args;
    if (!this.config.get('ENABLE_TRANSACTION')) {
      throw new Error('Transactions are disabled. Set ENABLE_TRANSACTION=true to enable');
    }
    if (!this.permission.canExecuteTransaction()) {
      throw new Error('Transactions require PERMISSION_MODE=read_write or full');
    }
    this.checkDb(database);
    // v1: 每条语句必须是 INSERT
    for (const stmt of statements) {
      const validation = this.astValidator.validate(stmt.sql, 'insert', { allowInsertSelect: false });
      if (!validation.valid) throw new Error(`Transaction statement rejected: ${validation.error}`);
    }
    return this.transaction.execute(statements, database);
  }

  private checkDb(database?: string) {
    const check = this.permission.checkDatabase(database);
    if (!check.allowed) throw new Error(check.error);
  }

  private detectDmlType(sql: string): string {
    const trimmed = sql.trimStart().toLowerCase();
    if (trimmed.startsWith('insert')) return 'insert';
    if (trimmed.startsWith('update')) return 'update';
    if (trimmed.startsWith('delete')) return 'delete';
    return 'unknown';
  }
}
