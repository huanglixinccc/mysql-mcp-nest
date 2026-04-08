import { Injectable } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';

export interface DatabaseInfo {
  databases: string[];
}

export interface TableInfo {
  database: string;
  tables: string[];
}

export interface ColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  key: string;
  default: any;
  extra: string;
}

export interface IndexInfo {
  name: string;
  columns: string[];
  unique: boolean;
}

export interface TableDescription {
  database: string;
  table: string;
  columns: ColumnInfo[];
  indexes: IndexInfo[];
  createStatement: string;
}

const SYSTEM_DATABASES = new Set(['information_schema', 'performance_schema', 'sys']);

@Injectable()
export class SchemaService {
  constructor(private readonly pool: ConnectionPoolService) {}

  async listDatabases(): Promise<DatabaseInfo> {
    const rows = await this.pool.execute<any[]>('SHOW DATABASES');
    const databases = rows
      .map((r: any) => r.Database as string)
      .filter(db => !SYSTEM_DATABASES.has(db.toLowerCase()));
    return { databases };
  }

  async listTables(database: string): Promise<TableInfo> {
    const rows = await this.pool.execute<any[]>('SHOW TABLES', [], database);
    const key = `Tables_in_${database}`;
    const tables = rows.map((r: any) => r[key] as string);
    return { database, tables };
  }

  async describeTable(database: string, table: string): Promise<TableDescription> {
    const safeName = table.replace(/`/g, '');
    const columns = await this.pool.execute<any[]>(`DESCRIBE \`${safeName}\``, [], database);
    const indexRows = await this.pool.execute<any[]>(`SHOW INDEX FROM \`${safeName}\``, [], database);
    const [createRows] = await this.pool.execute<any[][]>(`SHOW CREATE TABLE \`${safeName}\``, [], database) as any;

    const columnInfos: ColumnInfo[] = columns.map((c: any) => ({
      name: c.Field,
      type: c.Type,
      nullable: c.Null === 'YES',
      key: c.Key,
      default: c.Default,
      extra: c.Extra,
    }));

    // 聚合索引
    const indexMap = new Map<string, IndexInfo>();
    for (const row of indexRows as any[]) {
      const name = row.Key_name as string;
      if (!indexMap.has(name)) {
        indexMap.set(name, { name, columns: [], unique: row.Non_unique === 0 });
      }
      indexMap.get(name)!.columns.push(row.Column_name);
    }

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
