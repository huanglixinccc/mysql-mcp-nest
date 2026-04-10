import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';

/** 数据库列表 */
export interface DatabaseInfo {
  databases: string[];
}

/** 表列表 */
export interface TableInfo {
  database: string;
  tables: string[];
}

/**
 * 列信息
 *
 * 面试亮点：字段名用语义化的英文（nullable、key、extra），
 * 而不是直接透传 MySQL 的原始字段名（Null、Key、Extra）。
 *
 * MySQL DESCRIBE 返回的字段名是大写开头的（Field、Type、Null、Key、Default、Extra），
 * 直接透传给 AI 会让 AI 困惑（Null 字段的值是 'YES'/'NO' 字符串，不是布尔值）。
 * 这里做了语义转换：Null='YES' → nullable=true，让结构更直观。
 */
export interface ColumnInfo {
  name: string;       // 列名（对应 DESCRIBE 的 Field）
  type: string;       // 数据类型（如 varchar(255)、int(11)）
  nullable: boolean;  // 是否允许 NULL（Null='YES' → true）
  key: string;        // 索引类型（PRI=主键, UNI=唯一索引, MUL=普通索引, ''=无索引）
  default: any;       // 默认值，可能是 null
  extra: string;      // 额外信息（如 auto_increment）
}

/**
 * 索引信息
 *
 * 面试亮点：SHOW INDEX FROM 返回的是"索引列"粒度的行，
 * 一个复合索引（如 idx_name_age）会返回两行（name 列和 age 列各一行）。
 * 这里用 Map 聚合，把同一个索引的多列合并成 columns 数组，
 * 让结构更符合直觉（一个索引对象包含它的所有列）。
 */
export interface IndexInfo {
  name: string;       // 索引名（PRIMARY、唯一索引名、普通索引名）
  columns: string[];  // 索引包含的列（复合索引有多个）
  unique: boolean;    // 是否唯一索引（Non_unique=0 → unique=true）
}

/**
 * 表完整描述（列 + 索引 + 建表语句）
 *
 * 面试亮点：createStatement 是 SHOW CREATE TABLE 的输出，
 * 包含完整的建表 DDL，AI 可以直接读取来了解表的完整结构，
 * 比逐字段解析 columns 更高效，也更准确（包含字符集、引擎、注释等信息）。
 */
export interface TableDescription {
  database: string;
  table: string;
  columns: ColumnInfo[];
  indexes: IndexInfo[];
  createStatement: string;  // SHOW CREATE TABLE 的完整输出
}

/**
 * 系统数据库黑名单（Schema 层的过滤）
 *
 * 面试亮点：这里的 SYSTEM_DATABASES 与 ast-validation.service.ts 里的不同。
 * - AST 层：防止 SQL 语句操作系统库（写操作）
 * - Schema 层：过滤 SHOW DATABASES 的结果，不把系统库展示给 AI
 *
 * 注意：这里没有过滤 'mysql' 库，因为 SHOW DATABASES 通常不会显示 mysql 库
 * （除非用户有特殊权限），而 information_schema/performance_schema/sys
 * 是每个 MySQL 实例都有的，对 AI 没有业务价值，过滤掉减少噪音。
 */
const SYSTEM_DATABASES = new Set(['information_schema', 'performance_schema', 'sys']);

/**
 * Schema 探索服务 —— 让 AI 了解数据库结构
 *
 * 面试亮点：Schema 服务是 AI 操作数据库的"地图"。
 * AI 在执行任何查询前，通常需要先：
 * 1. listDatabases() → 知道有哪些数据库
 * 2. listTables(db) → 知道有哪些表
 * 3. describeTable(db, table) → 知道表有哪些列和索引
 * 然后才能生成正确的 SQL。
 *
 * 这三个方法构成了 AI 的"数据库探索工作流"，
 * 是整个 MCP Server 中使用频率最高的工具。
 */
@Injectable()
export class SchemaService {
  constructor(private readonly pool: ConnectionPoolService) {}

  /**
   * 列出所有用户数据库（过滤系统库）
   *
   * 面试亮点：filter 过滤系统库，减少 AI 的干扰信息。
   * toLowerCase() 保证大小写不敏感的比较（MySQL 数据库名在某些系统上大小写敏感）。
   */
  async listDatabases(): Promise<DatabaseInfo> {
    const rows = await this.pool.execute<any[]>('SHOW DATABASES');
    const databases = rows
      .map((r: any) => r.Database as string)
      .filter(db => !SYSTEM_DATABASES.has(db.toLowerCase()));
    return { databases };
  }

  /**
   * 列出指定数据库的所有表
   *
   * 面试亮点：SHOW TABLES 返回的列名是动态的（Tables_in_${database}），
   * 例如数据库名为 "myapp" 时，列名是 "Tables_in_myapp"。
   * 必须动态构造 key 才能正确读取，不能硬编码列名。
   *
   * 不这样做的后果：硬编码 r['Tables_in_mydb'] 在其他数据库上会返回 undefined，
   * tables 数组全是 undefined，AI 无法获取表名。
   */
  async listTables(database: string): Promise<TableInfo> {
    const rows = await this.pool.execute<any[]>('SHOW TABLES', [], database);
    const key = `Tables_in_${database}`;
    const tables = rows.map((r: any) => r[key] as string);
    return { database, tables };
  }

  /**
   * 获取表的完整描述（列、索引、建表语句）
   *
   * 面试亮点：为什么用反引号转义而不是参数化查询？
   *
   * MySQL 的 DESCRIBE、SHOW INDEX FROM、SHOW CREATE TABLE 这类元数据命令
   * 不支持 Prepared Statement 的 ? 占位符（只有 DML/SELECT 支持）。
   * 所以必须用字符串拼接，但需要防止表名注入。
   *
   * 安全处理方式：
   * 1. safeName = table.replace(/`/g, '') —— 移除所有反引号，防止注入
   * 2. 用反引号包裹：`${safeName}` —— MySQL 反引号是标识符引用，不是字符串
   *
   * 例如：table = "users`; DROP TABLE users; --"
   * safeName = "users; DROP TABLE users; --"（反引号被移除）
   * 最终 SQL：DESCRIBE `users; DROP TABLE users; --`（整体作为表名，语法错误，安全）
   *
   * 面试亮点：索引聚合用 Map 而不是数组 + find。
   * Map.get() 是 O(1)，Array.find() 是 O(n)。
   * 对于有很多列的复合索引，Map 的性能优势明显。
   * indexMap.get(name)! 的 ! 是非空断言，因为上面刚 set 过，一定存在。
   */
  async describeTable(database: string, table: string): Promise<TableDescription> {
    // 移除反引号防止标识符注入，然后用反引号包裹作为安全的标识符引用
    const safeName = table.replace(/`/g, '');
    const columns = await this.pool.execute<any[]>(`DESCRIBE \`${safeName}\``, [], database);
    const indexRows = await this.pool.execute<any[]>(`SHOW INDEX FROM \`${safeName}\``, [], database);
    const [createRows] = await this.pool.execute<any[][]>(`SHOW CREATE TABLE \`${safeName}\``, [], database) as any;

    // 把 MySQL 原始字段名映射为语义化的 ColumnInfo 结构
    const columnInfos: ColumnInfo[] = columns.map((c: any) => ({
      name: c.Field,
      type: c.Type,
      nullable: c.Null === 'YES',  // 字符串 'YES' → boolean true
      key: c.Key,
      default: c.Default,
      extra: c.Extra,
    }));

    // 聚合索引：SHOW INDEX 是列粒度，需要按 Key_name 合并成索引粒度
    const indexMap = new Map<string, IndexInfo>();
    for (const row of indexRows as any[]) {
      const name = row.Key_name as string;
      if (!indexMap.has(name)) {
        // Non_unique=0 表示唯一索引（包括 PRIMARY KEY）
        indexMap.set(name, { name, columns: [], unique: row.Non_unique === 0 });
      }
      // 复合索引的多列按 Seq_in_index 顺序追加（SHOW INDEX 已按此排序）
      indexMap.get(name)!.columns.push(row.Column_name);
    }

    // SHOW CREATE TABLE 返回 { Table: 'xxx', 'Create Table': 'CREATE TABLE ...' }
    const createStatement = createRows?.['Create Table'] ?? '';

    return {
      database,
      table,
      columns: columnInfos,
      indexes: Array.from(indexMap.values()),
      createStatement,
    };
  }
}
