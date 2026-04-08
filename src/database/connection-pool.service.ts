import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '../config/config.service';
import * as mysql from 'mysql2/promise';

@Injectable()
export class ConnectionPoolService implements OnModuleInit, OnModuleDestroy {
  private pool!: mysql.Pool;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    this.pool = mysql.createPool({
      host: this.config.get('DB_HOST'),
      port: this.config.get('DB_PORT'),
      user: this.config.get('DB_USER'),
      password: this.config.get('DB_PASSWORD'),
      database: this.config.get('DB_DATABASE'),
      waitForConnections: true,
      connectionLimit: this.config.get('DB_POOL_MAX'),
      queueLimit: 0,
      connectTimeout: this.config.get('DB_POOL_ACQUIRE_TIMEOUT'),
      idleTimeout: this.config.get('DB_POOL_IDLE_TIMEOUT'),
      enableKeepAlive: true,
    });
  }

  async onModuleDestroy() {
    await this.pool.end();
  }

  async getConnection(): Promise<mysql.PoolConnection> {
    return this.pool.getConnection();
  }

  async execute<T = any>(
    sql: string,
    params: any[] = [],
    database?: string,
  ): Promise<T> {
    const conn = await this.getConnection();
    try {
      if (database) {
        await conn.query('USE ??', [database]);
      }
      const [rows] = await conn.execute({ sql, timeout: this.config.get('QUERY_TIMEOUT_MS') }, params);
      return rows as T;
    } finally {
      conn.release();
    }
  }

  async withConnection<T>(
    fn: (conn: mysql.PoolConnection) => Promise<T>,
    database?: string,
  ): Promise<T> {
    const conn = await this.getConnection();
    try {
      if (database) {
        await conn.query('USE ??', [database]);
      }
      return await fn(conn);
    } finally {
      conn.release();
    }
  }
}
