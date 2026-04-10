import { Injectable } from '@nestjs/common';
import { ConfigService } from '../config/config.service';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

/**
 * 审计日志条目结构
 *
 * 面试亮点：sql 字段是可选的（sql?），
 * 当 AUDIT_LOG_PARAMS=false 时不记录原始 SQL，只记录 sqlHash。
 * 这样既能追溯"执行了什么类型的操作"，又不会把用户数据（如密码、手机号）写入日志文件。
 * 合规要求（GDPR、等保）通常要求日志不能包含明文敏感数据。
 */
export interface AuditEntry {
  timestamp: string;
  tool: string;
  sqlHash: string;      // SQL 的 SHA256 前 8 位，用于关联同一条 SQL 的多次执行
  sql?: string;         // 原始 SQL，仅 AUDIT_LOG_PARAMS=true 时记录
  database?: string;
  success: boolean;
  durationMs: number;   // 执行耗时，用于性能分析
  rowsAffected?: number;
  error?: string;       // 失败时记录错误信息
}

/**
 * 审计日志服务
 *
 * 面试亮点：审计日志的核心价值是"事后可追溯"。
 * AI 执行了什么操作、什么时候执行的、成功还是失败、影响了多少行，
 * 这些信息在出现数据异常时是排查的第一手资料。
 *
 * 设计决策：
 * - 按日期滚动日志文件（audit-2024-01-01.log），避免单文件过大
 * - 每行一个 JSON，方便 grep/jq 等工具处理
 * - 同步写入（appendFileSync）：保证日志不丢失，代价是轻微的 I/O 阻塞
 *   （MCP Server 是低并发场景，同步写入可以接受）
 */
@Injectable()
export class AuditService {
  private readonly enabled: boolean;
  private readonly logDir: string;
  private readonly logParams: boolean;

  /**
   * 构造函数只读取配置，不做 I/O。
   * 日志目录的创建放在这里（而不是 onModuleInit），
   * 因为 AuditService 没有异步初始化需求，同步 mkdirSync 足够。
   *
   * recursive: true：目录已存在时不报错，等同于 mkdir -p。
   */
  constructor(config: ConfigService) {
    this.enabled = config.get('AUDIT_LOG_ENABLED');
    this.logDir = config.get('AUDIT_LOG_DIR');
    this.logParams = config.get('AUDIT_LOG_PARAMS');

    if (this.enabled) {
      fs.mkdirSync(this.logDir, { recursive: true });
    }
  }

  /**
   * 写入一条审计日志
   *
   * 面试亮点：logParams 控制是否记录原始 SQL。
   * { ...entry, sql: undefined } 展开后 sql 字段值为 undefined，
   * JSON.stringify 会自动忽略值为 undefined 的字段，
   * 所以日志文件里不会出现 "sql": null 这样的噪音字段。
   *
   * 不这样做的后果：如果直接记录原始 SQL + 参数，
   * 日志文件里会出现明文密码、手机号等敏感数据，违反数据安全规范。
   */
  log(entry: AuditEntry): void {
    if (!this.enabled) return;
    const date = new Date().toISOString().slice(0, 10); // "2024-01-01"
    const file = path.join(this.logDir, `audit-${date}.log`);
    const toWrite = this.logParams ? entry : { ...entry, sql: undefined };
    const line = JSON.stringify(toWrite) + '\n';
    fs.appendFileSync(file, line, 'utf8');
  }

  /**
   * 计算 SQL 的短哈希，用于日志关联
   *
   * 面试亮点：为什么用 SHA256 而不是直接记录 SQL？
   * 1. 隐私：哈希不可逆，无法从哈希还原出原始 SQL
   * 2. 关联：同一条 SQL 多次执行，哈希相同，可以统计执行频率
   * 3. 简洁：只取前 8 位（hex），碰撞概率极低（1/2^32），日志更紧凑
   */
  hashSql(sql: string): string {
    return crypto.createHash('sha256').update(sql).digest('hex').slice(0, 8);
  }
}
