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
 */
export interface IndexInfo {
  name: string;       // 索引名（PRIMARY、唯一索引名、普通索引名）
  columns: string[];  // 索引包含的列（复合索引有多个）
  unique: boolean;    // 是否唯一索引（Non_unique=0 → unique=true）
}

/**
 * 表完整描述（列 + 索引 + 建表语句）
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
 */
const SYSTEM_DATABASES = new Set(['information_schema', 'performance_schema', 'sys']);

/**
 * Schema 探索服务 —— 让 AI 了解数据库结构
 */
@Injectable()
export class SchemaService {
  constructor(private readonly pool: ConnectionPoolService) {}

  /**
   * 列出所有用户数据库（过滤系统库）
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
   */
  async listTables(database: string): Promise<TableInfo> {
    const rows = await this.pool.execute<any[]>('SHOW TABLES', [], database);
    const key = `Tables_in_${database}`;
    const tables = rows.map((r: any) => r[key] as string);
    return { database, tables };
  }

  /**
   * 获取表的完整描述（列、索引、建表语句）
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
