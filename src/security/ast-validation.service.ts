import { Injectable } from '@nestjs/common';
import { Parser, AST } from 'node-sql-parser';

export type SqlStatementType = 'select' | 'insert' | 'update' | 'delete' | 'ddl' | 'explain';

const DANGEROUS_FUNCTIONS = new Set([
  'SLEEP', 'BENCHMARK', 'LOAD_FILE', 'GET_LOCK', 'RELEASE_LOCK',
  'LOAD_DATA', 'INTO_OUTFILE',
]);

const SYSTEM_DATABASES = new Set([
  'mysql', 'information_schema', 'performance_schema', 'sys',
]);

const DDL_TYPES = new Set(['create', 'drop', 'alter', 'truncate', 'rename']);

export interface ValidationOptions {
  requireWhere?: boolean;
  allowDrop?: boolean;
  allowTruncate?: boolean;
  allowInsertSelect?: boolean;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

@Injectable()
export class AstValidationService {
  private readonly parser = new Parser();

  validate(sql: string, expectedType: SqlStatementType, options: ValidationOptions = {}): ValidationResult {
    // Step 1: AST 解析
    let ast: AST | AST[];
    try {
      ast = this.parser.astify(sql, { database: 'MySQL' });
    } catch {
      return { valid: false, error: 'Invalid SQL syntax' };
    }

    // Step 2: 禁止多语句
    if (Array.isArray(ast)) {
      return { valid: false, error: 'Multiple statements are not allowed' };
    }

    const node = ast as any;
    const actualType = (node.type as string).toLowerCase();

    // Step 3: 语句类型校验
    if (expectedType === 'ddl') {
      if (!DDL_TYPES.has(actualType)) {
        return { valid: false, error: `Statement type '${actualType}' is not allowed for DDL tool` };
      }
    } else if (expectedType !== 'explain') {
      if (actualType !== expectedType) {
        return { valid: false, error: `Statement type '${actualType}' is not allowed for this tool (expected: ${expectedType})` };
      }
    }

    // Step 4: 按类型执行具体规则
    switch (actualType) {
      case 'select':
        return this.validateSelect(node);
      case 'insert':
        return this.validateInsert(node, options);
      case 'update':
        return this.validateUpdate(node, options);
      case 'delete':
        return this.validateDelete(node, options);
      case 'drop':
        if (!options.allowDrop) {
          return { valid: false, error: 'DROP is disabled. Set ALLOW_DROP=true to enable' };
        }
        return this.validateSystemDb(node);
      case 'truncate':
        if (!options.allowTruncate) {
          return { valid: false, error: 'TRUNCATE is disabled. Set ALLOW_TRUNCATE=true to enable' };
        }
        return this.validateSystemDb(node);
      case 'create':
      case 'alter':
      case 'rename':
        return this.validateSystemDb(node);
    }

    return { valid: true };
  }

  private validateSelect(node: any): ValidationResult {
    // 禁止 UNION
    if (node.union) {
      return { valid: false, error: 'UNION is not allowed' };
    }
    // 禁止 INTO OUTFILE/DUMPFILE
    if (node.into && node.into.position != null) {
      const pos = String(node.into.position).toLowerCase();
      if (pos === 'outfile' || pos === 'dumpfile') {
        return { valid: false, error: 'INTO OUTFILE/DUMPFILE is not allowed' };
      }
    }
    // 危险函数
    const fnCheck = this.checkDangerousFunctions(node);
    if (!fnCheck.valid) return fnCheck;
    // 子查询写操作
    const subCheck = this.checkSubqueryWrites(node);
    if (!subCheck.valid) return subCheck;
    // 系统库（SELECT 允许读 information_schema）
    return this.validateSystemDb(node, true);
  }

  private validateInsert(node: any, options: ValidationOptions): ValidationResult {
    // 禁止 INSERT SELECT（v1）
    if (!options.allowInsertSelect && node.select) {
      return { valid: false, error: 'INSERT ... SELECT is not allowed in v1' };
    }
    return this.validateSystemDb(node);
  }

  private validateUpdate(node: any, options: ValidationOptions): ValidationResult {
    // WHERE 检查
    if (options.requireWhere !== false) {
      if (!node.where) {
        return { valid: false, error: 'UPDATE without WHERE clause is not allowed' };
      }
      const eqCheck = this.checkAlwaysTrueWhere(node.where);
      if (!eqCheck.valid) return eqCheck;
    }
    const fnCheck = this.checkDangerousFunctions(node);
    if (!fnCheck.valid) return fnCheck;
    return this.validateSystemDb(node);
  }

  private validateDelete(node: any, options: ValidationOptions): ValidationResult {
    if (options.requireWhere !== false) {
      if (!node.where) {
        return { valid: false, error: 'DELETE without WHERE clause is not allowed' };
      }
      const eqCheck = this.checkAlwaysTrueWhere(node.where);
      if (!eqCheck.valid) return eqCheck;
    }
    return this.validateSystemDb(node);
  }

  private validateSystemDb(node: any, allowReadSystemDb = false): ValidationResult {
    const tables = this.extractTables(node);
    for (const t of tables) {
      if (t.db && SYSTEM_DATABASES.has(t.db.toLowerCase())) {
        if (!allowReadSystemDb) {
          return { valid: false, error: `Access to system database '${t.db}' is not allowed` };
        }
      }
    }
    return { valid: true };
  }

  private checkDangerousFunctions(node: any): ValidationResult {
    const found = this.findDangerousFunction(node);
    if (found) {
      return { valid: false, error: `Dangerous function '${found}' is not allowed` };
    }
    return { valid: true };
  }

  private findDangerousFunction(node: any): string | null {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'function' && node.name) {
      const name = (typeof node.name === 'string' ? node.name : node.name?.name ?? '').toUpperCase();
      if (DANGEROUS_FUNCTIONS.has(name)) return name;
    }
    for (const val of Object.values(node)) {
      const result = this.findDangerousFunction(val);
      if (result) return result;
    }
    return null;
  }

  private checkSubqueryWrites(node: any): ValidationResult {
    const writeTypes = new Set(['insert', 'update', 'delete']);
    const found = this.findNodeByTypes(node, writeTypes, true);
    if (found) {
      return { valid: false, error: `Write operation '${found}' inside subquery is not allowed` };
    }
    return { valid: true };
  }

  private findNodeByTypes(node: any, types: Set<string>, skipRoot = false): string | null {
    if (!node || typeof node !== 'object') return null;
    if (!skipRoot && node.type && types.has((node.type as string).toLowerCase())) {
      return node.type;
    }
    for (const val of Object.values(node)) {
      const result = this.findNodeByTypes(val, types, false);
      if (result) return result;
    }
    return null;
  }

  private checkAlwaysTrueWhere(where: any): ValidationResult {
    if (!where) return { valid: true };
    // WHERE 1=1, WHERE 1, WHERE true
    if (where.type === 'bool' && where.value === true) {
      return { valid: false, error: 'Always-true WHERE condition is not allowed' };
    }
    if (where.type === 'number' && where.value === 1) {
      return { valid: false, error: 'Always-true WHERE condition is not allowed' };
    }
    if (
      where.type === 'binary_expr' &&
      where.operator === '=' &&
      where.left?.type === 'number' &&
      where.right?.type === 'number' &&
      where.left.value === where.right.value
    ) {
      return { valid: false, error: 'Always-true WHERE condition (e.g. 1=1) is not allowed' };
    }
    return { valid: true };
  }

  private extractTables(node: any): Array<{ db?: string; table?: string }> {
    const tables: Array<{ db?: string; table?: string }> = [];
    if (!node || typeof node !== 'object') return tables;
    if (node.table && typeof node.table === 'string') {
      tables.push({ db: node.db, table: node.table });
    }
    if (Array.isArray(node.from)) {
      for (const item of node.from) {
        tables.push(...this.extractTables(item));
      }
    }
    if (node.table && Array.isArray(node.table)) {
      for (const item of node.table) {
        tables.push(...this.extractTables(item));
      }
    }
    return tables;
  }
}
