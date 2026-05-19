import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '../config/config.service';
import * as mysql from 'mysql2/promise';

/**
 * MySQL 连接池服务
 */
@Injectable()
export class ConnectionPoolService implements OnModuleInit, OnModuleDestroy {
  private pool!: mysql.Pool;

  constructor(private readonly config: ConfigService) {}

  /**
   * 模块初始化时创建连接池
   */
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
      // 定期发送心跳包，防止连接被防火墙/NAT 因空闲超时断开
      enableKeepAlive: true,
    });
  }

  /** 进程退出时优雅关闭所有连接 */
  async onModuleDestroy() {
    await this.pool.end();
  }

  /** 从连接池获取一个连接，调用方负责 release() */
  async getConnection(): Promise<mysql.PoolConnection> {
    return this.pool.getConnection();
  }

  /**
   * 执行单条 SQL 的便捷方法
   */
  async execute<T = any>(
    sql: string,
    params: any[] = [],
    database?: string,
  ): Promise<T> {
    const conn = await this.getConnection();
    try {
      if (database) {
        // USE ?? 用参数化方式切换数据库，防止数据库名注入
        await conn.query('USE ??', [database]);
      }
      // timeout 在协议层控制，超时后 MySQL 服务端会主动终止查询，
      // 防止慢查询长期占用连接
      const [rows] = await conn.execute({ sql, timeout: this.config.get('QUERY_TIMEOUT_MS') }, params);
      return rows as T;
    } finally {
      conn.release();
    }
  }

  /**
   * 需要手动控制连接生命周期时使用（如事务）
   */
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
