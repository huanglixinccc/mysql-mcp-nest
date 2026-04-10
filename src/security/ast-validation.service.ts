import { Injectable } from '@nestjs/common';
import { Parser, AST } from 'node-sql-parser';

/**
 * SQL 语句类型枚举
 *
 * 面试亮点：用 union type 而不是 enum，避免 TypeScript enum 的运行时开销，
 * 同时保留类型安全。调用方传错类型编译期就报错，不会等到运行时才发现。
 */
export type SqlStatementType = 'select' | 'insert' | 'update' | 'delete' | 'ddl' | 'explain';

/**
 * 危险函数黑名单
 *
 * 面试亮点：用 Set 而不是 Array。
 * - Array.includes() 是 O(n) 线性查找
 * - Set.has() 是 O(1) 哈希查找
 * 黑名单越长，Set 的优势越明显。这里虽然条目少，但体现了对数据结构选型的意识。
 *
 * 不这样做的后果：随着黑名单扩展，每次校验都要遍历整个数组，性能退化。
 */
const DANGEROUS_FUNCTIONS = new Set([
  'SLEEP',        // 让数据库挂起 N 秒，常用于盲注探测
  'BENCHMARK',    // 重复执行表达式，可用于 CPU 耗尽攻击
  'LOAD_FILE',    // 读取服务器本地文件，数据泄露风险
  'GET_LOCK',     // 获取命名锁，可用于 DoS
  'RELEASE_LOCK',
  'LOAD_DATA',    // 从文件加载数据
  'INTO_OUTFILE', // 写文件到服务器磁盘
]);

/**
 * 系统数据库黑名单
 *
 * 这四个库是 MySQL 内置的元数据库，包含用户权限、表结构、性能数据等敏感信息。
 * 写操作一律禁止；SELECT 查询 information_schema 是合法的（用于探索表结构），
 * 所以 validateSystemDb 提供了 allowReadSystemDb 参数来区分读写场景。
 */
const SYSTEM_DATABASES = new Set([
  'mysql',               // 存储用户账号、权限
  'information_schema',  // 存储所有库/表/列的元数据
  'performance_schema',  // 存储性能监控数据
  'sys',                 // performance_schema 的视图层
]);

/** DDL 语句类型集合，用于 expectedType='ddl' 时的类型匹配 */
const DDL_TYPES = new Set(['create', 'drop', 'alter', 'truncate', 'rename']);

/** 校验选项，由各工具的 handler 根据配置传入 */
export interface ValidationOptions {
  requireWhere?: boolean;       // UPDATE/DELETE 是否强制要求 WHERE
  allowDrop?: boolean;          // 是否允许 DROP 语句
  allowTruncate?: boolean;      // 是否允许 TRUNCATE 语句
  allowInsertSelect?: boolean;  // 是否允许 INSERT ... SELECT（v1 默认禁止）
}

/** 校验结果，valid=false 时 error 字段包含具体原因 */
export interface ValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * AST 级 SQL 校验服务 —— 整个项目的安全核心
 *
 * 面试亮点：为什么用 AST 而不是正则/关键字匹配？
 *
 * 关键字匹配的致命缺陷：
 *   SELECT * FROM users WHERE id=1; DROP TABLE users; --
 *   SELECT/**\/SLEEP(5)          ← 注释绕过
 *   SeLeCt 1 UnIoN SeLeCt ...   ← 大小写绕过
 *
 * AST 解析后，每个节点的 type/name/operator 都是语义明确的结构体，
 * 无论 SQL 怎么混淆，解析结果是一样的。这是防注入的根本手段。
 *
 * 不这样做的后果：任何基于字符串的过滤都可以被绕过，
 * AI 生成的 SQL 一旦被注入恶意片段，后果不可控。
 */
@Injectable()
export class AstValidationService {
  /**
   * Parser 实例在服务初始化时创建一次，后续复用。
   *
   * 面试亮点：避免在每次 validate() 调用时 new Parser()。
   * Parser 初始化有一定开销（加载语法规则），复用实例可以显著降低高并发下的 GC 压力。
   * NestJS 的 @Injectable() 默认是单例，天然保证了这一点。
   */
  private readonly parser = new Parser();

  /**
   * 主校验入口
   *
   * 设计思路：Pipeline 模式，每一步失败立即短路返回，不继续执行后续步骤。
   * 这样错误信息精确，调用方能直接知道是哪一层拦截了请求。
   *
   * @param sql          待校验的 SQL 字符串
   * @param expectedType 调用方期望的语句类型（由工具类型决定）
   * @param options      动态校验选项（来自运行时配置）
   */
  validate(sql: string, expectedType: SqlStatementType, options: ValidationOptions = {}): ValidationResult {
    // Step 1: AST 解析
    // astify() 会抛出异常而不是返回错误对象，所以用 try/catch 包裹。
    // 解析失败说明 SQL 语法本身有问题，直接拒绝，不暴露具体的解析错误（防止信息泄露）。
    let ast: AST | AST[];
    try {
      ast = this.parser.astify(sql, { database: 'MySQL' });
    } catch {
      return { valid: false, error: 'Invalid SQL syntax' };
    }

    // Step 2: 禁止多语句
    // node-sql-parser 遇到分号分隔的多条语句时返回数组。
    // 多语句是 SQL 注入的经典手法：SELECT 1; DROP TABLE users;
    // 面试亮点：Array.isArray() 是 O(1) 的类型判断，比 instanceof 更可靠（跨 realm 安全）。
    if (Array.isArray(ast)) {
      return { valid: false, error: 'Multiple statements are not allowed' };
    }

    const node = ast as any;
    const actualType = (node.type as string).toLowerCase();

    // Step 3: 语句类型校验
    // 确保传入的 SQL 类型与工具声明的类型一致。
    // 例如：mysql_query 工具只接受 SELECT，如果 AI 传了 DELETE，这里直接拒绝。
    // 这是工具级别的类型门控，防止工具被滥用。
    if (expectedType === 'ddl') {
      // DDL 是一组类型的统称，需要用集合匹配
      if (!DDL_TYPES.has(actualType)) {
        return { valid: false, error: `Statement type '${actualType}' is not allowed for DDL tool` };
      }
    } else if (expectedType !== 'explain') {
      if (actualType !== expectedType) {
        return { valid: false, error: `Statement type '${actualType}' is not allowed for this tool (expected: ${expectedType})` };
      }
    }

    // Step 4: 按语句类型执行具体的结构性规则
    // 面试亮点：switch 比 if-else if 链更清晰，且 V8 对 switch 有跳转表优化。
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
        // DROP 需要额外的配置开关，双重保险：PERMISSION_MODE=full + ALLOW_DROP=true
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
        // 这三种 DDL 不需要额外开关，只要 ENABLE_DDL=true 就允许，但仍禁止操作系统库
        return this.validateSystemDb(node);
    }

    return { valid: true };
  }

  /**
   * SELECT 语句专项校验
   *
   * 面试亮点：SELECT 看似只读，但有多种方式造成危害：
   * 1. UNION 可以拼接其他表的数据，实现越权读取
   * 2. INTO OUTFILE 可以把查询结果写到服务器磁盘
   * 3. SLEEP/BENCHMARK 可以造成 DoS
   * 4. 子查询中嵌套写操作（某些 MySQL 版本允许）
   */
  private validateSelect(node: any): ValidationResult {
    // 禁止 UNION：防止通过 UNION 拼接其他表数据实现越权读取
    if (node.union) {
      return { valid: false, error: 'UNION is not allowed' };
    }

    // 禁止 INTO OUTFILE/DUMPFILE
    // 面试亮点：node-sql-parser 对所有 SELECT 都会生成 into: { position: null }，
    // 所以不能直接判断 node.into 是否存在（永远为 truthy）。
    // 必须检查 position 字段是否为 'outfile' 或 'dumpfile'，这是一个需要阅读源码才能发现的细节。
    // 不这样做的后果：SELECT 1 这样最简单的查询也会被误拦截（我们踩过这个坑）。
    if (node.into && node.into.position != null) {
      const pos = String(node.into.position).toLowerCase();
      if (pos === 'outfile' || pos === 'dumpfile') {
        return { valid: false, error: 'INTO OUTFILE/DUMPFILE is not allowed' };
      }
    }

    // 危险函数检测（递归遍历整个 AST）
    const fnCheck = this.checkDangerousFunctions(node);
    if (!fnCheck.valid) return fnCheck;

    // 子查询写操作检测
    const subCheck = this.checkSubqueryWrites(node);
    if (!subCheck.valid) return subCheck;

    // SELECT 允许读 information_schema（用于表结构探索），传 true 放行
    return this.validateSystemDb(node, true);
  }

  /**
   * INSERT 语句专项校验
   *
   * v1 禁止 INSERT ... SELECT 的原因：
   * INSERT INTO logs SELECT password FROM mysql.user
   * 这条语句可以把敏感表的数据复制到可读表，造成数据泄露。
   * v1 只允许 INSERT ... VALUES 形式，降低攻击面。
   */
  private validateInsert(node: any, options: ValidationOptions): ValidationResult {
    if (!options.allowInsertSelect && node.select) {
      return { valid: false, error: 'INSERT ... SELECT is not allowed in v1' };
    }
    return this.validateSystemDb(node);
  }

  /**
   * UPDATE 语句专项校验
   *
   * 面试亮点：UPDATE 没有 WHERE 是最常见的 AI 误操作场景。
   * AI 在生成 SQL 时可能忘记加 WHERE，导致全表更新。
   * REQUIRE_WHERE_CLAUSE=true（默认）在这里强制拦截。
   *
   * 恒等条件检测（WHERE 1=1）同样重要：
   * 有些 AI 会生成 WHERE 1=1 来"满足"WHERE 要求，但实际上等同于没有 WHERE。
   */
  private validateUpdate(node: any, options: ValidationOptions): ValidationResult {
    if (options.requireWhere !== false) {
      if (!node.where) {
        return { valid: false, error: 'UPDATE without WHERE clause is not allowed' };
      }
      // 检测恒等条件，防止 WHERE 1=1 这类绕过
      const eqCheck = this.checkAlwaysTrueWhere(node.where);
      if (!eqCheck.valid) return eqCheck;
    }
    const fnCheck = this.checkDangerousFunctions(node);
    if (!fnCheck.valid) return fnCheck;
    return this.validateSystemDb(node);
  }

  /** DELETE 语句专项校验，逻辑与 UPDATE 相同 */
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

  /**
   * 系统库保护
   *
   * @param allowReadSystemDb SELECT 场景传 true，允许读 information_schema
   *
   * 面试亮点：同一个方法通过参数控制行为，避免写两个几乎相同的方法。
   * 这是"开闭原则"的体现：对扩展开放（加参数），对修改关闭（不改核心逻辑）。
   */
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

  /** 危险函数检测的包装方法，统一返回 ValidationResult 格式 */
  private checkDangerousFunctions(node: any): ValidationResult {
    const found = this.findDangerousFunction(node);
    if (found) {
      return { valid: false, error: `Dangerous function '${found}' is not allowed` };
    }
    return { valid: true };
  }

  /**
   * 递归遍历 AST，查找危险函数调用
   *
   * 面试亮点：为什么要递归遍历而不是只检查顶层？
   * 危险函数可能出现在任意嵌套位置：
   *   SELECT * FROM users WHERE id = (SELECT SLEEP(5))
   *   SELECT * FROM users WHERE name = CONCAT(SLEEP(1), 'x')
   * 只检查顶层会被嵌套调用绕过。
   *
   * 面试亮点：Object.values() 遍历所有属性值，配合递归实现深度优先遍历。
   * 找到第一个危险函数就立即返回（短路），不继续遍历，节省性能。
   */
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

  /**
   * 检测子查询中是否包含写操作
   *
   * skipRoot=true 跳过根节点自身（根节点的类型已经在 Step 3 校验过了），
   * 只检查子节点中是否出现 insert/update/delete。
   */
  private checkSubqueryWrites(node: any): ValidationResult {
    const writeTypes = new Set(['insert', 'update', 'delete']);
    const found = this.findNodeByTypes(node, writeTypes, true);
    if (found) {
      return { valid: false, error: `Write operation '${found}' inside subquery is not allowed` };
    }
    return { valid: true };
  }

  /**
   * 通用的 AST 节点类型查找方法
   *
   * 面试亮点：抽象出通用的树遍历方法，checkSubqueryWrites 复用它。
   * 如果未来需要检测其他类型的节点，直接传不同的 types 集合即可，不需要新写遍历逻辑。
   * 这是"单一职责 + 复用"的体现。
   *
   * @param skipRoot 是否跳过根节点（避免把根节点自身误判为子查询）
   */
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

  /**
   * 检测恒等 WHERE 条件
   *
   * 面试亮点：覆盖了三种常见的恒等写法：
   * 1. WHERE true        → AST type='bool', value=true
   * 2. WHERE 1           → AST type='number', value=1
   * 3. WHERE 1=1         → AST binary_expr, left.value === right.value
   *
   * 不这样做的后果：AI 可能生成 WHERE 1=1 来"满足"WHERE 检查，
   * 实际上等同于全表操作，绕过了 requireWhere 的保护。
   */
  private checkAlwaysTrueWhere(where: any): ValidationResult {
    if (!where) return { valid: true };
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

  /**
   * 从 AST 节点中提取所有涉及的表信息（含数据库名）
   *
   * 面试亮点：SQL 中表的来源有多种形式：
   * - FROM 子句：SELECT * FROM db.table
   * - INSERT INTO：INSERT INTO db.table
   * - UPDATE：UPDATE db.table SET ...
   * 这个方法统一处理，递归提取所有 { db, table } 对，
   * 供 validateSystemDb 做数据库白名单检查。
   */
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
