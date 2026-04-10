import { Injectable } from '@nestjs/common';
import { ConfigService } from '../config/config.service';

/**
 * MCP 工具定义结构
 *
 * 面试亮点：这个结构直接对应 MCP 协议的 Tool 规范。
 *
 * MCP 协议要求每个工具提供：
 * - name：工具的唯一标识符，AI 调用时用这个名字
 * - description：工具的自然语言描述，AI 根据这个决定"什么时候用这个工具"
 * - inputSchema：JSON Schema 格式的参数定义，AI 根据这个生成正确的参数
 *
 * description 的质量直接影响 AI 的工具选择准确率。
 * 好的 description 应该包含：
 * 1. 工具做什么（动词 + 宾语）
 * 2. 返回什么（让 AI 知道结果格式）
 * 3. 风险提示（[riskLevel: high] 让 AI 谨慎使用）
 */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: object;  // JSON Schema，定义工具的参数结构
}

/**
 * 工具定义服务 —— 动态生成 AI 可用的工具列表
 *
 * 面试亮点：工具列表是"动态的"，根据配置决定暴露哪些工具。
 *
 * 为什么要动态生成而不是静态定义所有工具？
 *
 * 最小权限原则（Principle of Least Privilege）：
 * - read_only 模式下，AI 根本看不到 mysql_execute 工具，
 *   不是"看到了但被拒绝"，而是"根本不知道有这个工具"。
 * - 这样 AI 就不会尝试调用写操作，从根源上消除了误操作的可能。
 *
 * 对比"看到但拒绝"的方案：
 * - 如果所有工具都暴露，AI 可能反复尝试调用被拒绝的工具，
 *   浪费 token，也让用户体验变差。
 * - 动态暴露工具，AI 只会在"能用"的工具里选择，更高效。
 *
 * 不这样做的后果：AI 在 read_only 模式下仍然尝试调用 mysql_execute，
 * 每次都被拒绝，AI 可能陷入"为什么不能写"的困惑循环。
 */
@Injectable()
export class ToolsService {
  constructor(private readonly config: ConfigService) {}

  /**
   * 根据当前配置返回 AI 可用的工具列表
   *
   * 面试亮点：工具分三个级别，体现了"渐进式权限开放"：
   *
   * Level 1（始终开放）：只读操作，零风险
   * - mysql_query：SELECT 查询
   * - mysql_explain：EXPLAIN 分析
   * - mysql_list_databases：列出数据库
   * - mysql_list_tables：列出表
   * - mysql_describe_table：查看表结构
   *
   * Level 2（read_write/full 模式）：写操作，中等风险
   * - mysql_execute：INSERT/UPDATE/DELETE
   *
   * Level 3（需显式开启）：高危操作，高风险
   * - mysql_ddl：DDL 操作（需要 ENABLE_DDL=true + PERMISSION_MODE=full）
   * - mysql_transaction：事务（需要 ENABLE_TRANSACTION=true）
   *
   * 面试亮点：description 里的 [riskLevel: medium/high] 标注
   * 是给 AI 看的"风险提示"，让 AI 在调用高风险工具前更谨慎，
   * 可能会先向用户确认，而不是直接执行。
   */
  getEnabledTools(): ToolDefinition[] {
    const tools: ToolDefinition[] = [
      // ── Level 1：始终开放，只读操作 ──────────────────────────────────────────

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

    // ── Level 2：read_write 或 full 模式才暴露 ────────────────────────────────
    // 面试亮点：canWrite 是 ConfigService 的 getter，封装了权限模式的判断逻辑，
    // 这里不需要关心 PERMISSION_MODE 的具体值，只需要问"能不能写"。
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

    // ── Level 3：需要显式开启的高危工具 ──────────────────────────────────────
    // 面试亮点：DDL 工具需要同时满足两个条件才暴露：
    // ENABLE_DDL=true（显式开关）AND canDDL（PERMISSION_MODE=full）
    // 双重条件防止单个配置项误操作导致高危工具意外暴露。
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
