import { Injectable } from '@nestjs/common';
import { ConfigService } from '../config/config.service';

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: object;
}

@Injectable()
export class ToolsService {
  constructor(private readonly config: ConfigService) {}

  getEnabledTools(): ToolDefinition[] {
    const tools: ToolDefinition[] = [
      // Level 1 — 始终开放
      {
        name: 'mysql_query',
        description: 'Execute a SELECT query against MySQL. Returns rows, field names, and row count. Results are automatically limited.',
        inputSchema: {
          type: 'object',
          properties: {
            sql: { type: 'string', description: 'SELECT statement. Use ? as placeholders.' },
            params: { type: 'array', description: 'Values for ? placeholders', items: {} },
            database: { type: 'string', description: 'Target database (optional)' },
            limit: { type: 'number', description: 'Max rows to return (default 100, max 1000)' },
          },
          required: ['sql'],
        },
      },
      {
        name: 'mysql_explain',
        description: 'Run EXPLAIN on a SELECT statement to analyze query performance. Returns execution plan and full-scan warnings.',
        inputSchema: {
          type: 'object',
          properties: {
            sql: { type: 'string', description: 'SELECT statement to analyze' },
            database: { type: 'string', description: 'Target database (optional)' },
          },
          required: ['sql'],
        },
      },
      {
        name: 'mysql_list_databases',
        description: 'List all accessible databases (system databases are excluded).',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'mysql_list_tables',
        description: 'List all tables in a database.',
        inputSchema: {
          type: 'object',
          properties: {
            database: { type: 'string', description: 'Database name' },
          },
          required: ['database'],
        },
      },
      {
        name: 'mysql_describe_table',
        description: 'Get column structure, indexes, and CREATE statement for a table.',
        inputSchema: {
          type: 'object',
          properties: {
            database: { type: 'string', description: 'Database name' },
            table: { type: 'string', description: 'Table name' },
          },
          required: ['database', 'table'],
        },
      },
    ];

    // Level 2 — read_write 或 full 模式
    if (this.config.canWrite) {
      tools.push({
        name: 'mysql_execute',
        description: '[riskLevel: medium] Execute an INSERT, UPDATE, or DELETE statement. UPDATE/DELETE without WHERE are rejected by default.',
        inputSchema: {
          type: 'object',
          properties: {
            sql: { type: 'string', description: 'DML statement. Use ? as placeholders.' },
            params: { type: 'array', description: 'Values for ? placeholders', items: {} },
            database: { type: 'string', description: 'Target database (optional)' },
          },
          required: ['sql'],
        },
      });
    }

    // Level 3 — 需显式开启
    if (this.config.get('ENABLE_DDL') && this.config.canDDL) {
      tools.push({
        name: 'mysql_ddl',
        description: '[riskLevel: high] Execute a DDL statement (CREATE, ALTER, DROP, TRUNCATE). DROP and TRUNCATE require additional config flags.',
        inputSchema: {
          type: 'object',
          properties: {
            sql: { type: 'string', description: 'DDL statement' },
            database: { type: 'string', description: 'Target database (optional)' },
          },
          required: ['sql'],
        },
      });
    }

    if (this.config.get('ENABLE_TRANSACTION')) {
      tools.push({
        name: 'mysql_transaction',
        description: '[riskLevel: high] Execute multiple INSERT statements in a transaction. All succeed or all roll back. v1: INSERT only.',
        inputSchema: {
          type: 'object',
          properties: {
            statements: {
              type: 'array',
              description: 'Array of { sql, params? } objects. v1: INSERT only.',
              items: {
                type: 'object',
                properties: {
                  sql: { type: 'string' },
                  params: { type: 'array', items: {} },
                },
                required: ['sql'],
              },
            },
            database: { type: 'string', description: 'Target database (optional)' },
          },
          required: ['statements'],
        },
      });
    }

    return tools;
  }
}
