import { Injectable } from '@nestjs/common';
import { ConfigService } from '../config/config.service';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

export interface AuditEntry {
  timestamp: string;
  tool: string;
  sqlHash: string;
  sql?: string;
  database?: string;
  success: boolean;
  durationMs: number;
  rowsAffected?: number;
  error?: string;
}

@Injectable()
export class AuditService {
  private readonly enabled: boolean;
  private readonly logDir: string;
  private readonly logParams: boolean;

  constructor(config: ConfigService) {
    this.enabled = config.get('AUDIT_LOG_ENABLED');
    this.logDir = config.get('AUDIT_LOG_DIR');
    this.logParams = config.get('AUDIT_LOG_PARAMS');

    if (this.enabled) {
      fs.mkdirSync(this.logDir, { recursive: true });
    }
  }

  log(entry: AuditEntry): void {
    if (!this.enabled) return;
    const date = new Date().toISOString().slice(0, 10);
    const file = path.join(this.logDir, `audit-${date}.log`);
    const toWrite = this.logParams ? entry : { ...entry, sql: undefined };
    const line = JSON.stringify(toWrite) + '\n';
    fs.appendFileSync(file, line, 'utf8');
  }

  hashSql(sql: string): string {
    return crypto.createHash('sha256').update(sql).digest('hex').slice(0, 8);
  }
}
