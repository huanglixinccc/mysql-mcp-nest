import { Injectable } from '@nestjs/common';
import { ConfigService } from '../config/config.service';

@Injectable()
export class PermissionService {
  constructor(private readonly config: ConfigService) {}

  checkDatabase(database?: string): { allowed: boolean; error?: string } {
    if (!database) return { allowed: true };
    const allowedDbs = this.config.allowedDatabases;
    if (allowedDbs.length === 0) return { allowed: true };
    if (!allowedDbs.includes(database)) {
      return { allowed: false, error: `Database '${database}' is not in the allowed list` };
    }
    return { allowed: true };
  }

  canExecuteWrite(): boolean {
    return this.config.canWrite;
  }

  canExecuteDDL(): boolean {
    return this.config.canDDL;
  }

  canExecuteTransaction(): boolean {
    return this.config.canWrite && this.config.get('ENABLE_TRANSACTION');
  }
}
