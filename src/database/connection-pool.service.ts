import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '../config/config.service';
import * as mysql from 'mysql2/promise';

/**
 * MySQL 连接池服务
 *
 * 面试亮点：实现了 NestJS 的 OnModuleInit 和 OnModuleDestroy 生命周期钩子。
 *
 * - OnModuleInit：模块初始化时创建连接池，而不是在构造函数里创建。
 *   构造函数应该只做依赖注入，不做 I/O 操作。
 *   如果在构造函数里建连接，单元测试时无法 mock，也无法控制初始化时机。
 *
 * - OnModuleDestroy：进程退出时优雅关闭连接池，释放所有连接。
 *   不这样做的后果：进程退出时连接不会被正确关闭，MySQL 服务端会留下大量 CLOSE_WAIT 连接，
 *   最终耗尽 max_connections 导致其他服务无法连接。
 */
@Injectable()
export class ConnectionPoolService implements OnModuleInit, OnModuleDestroy {
  /**
   * ! 断言操作符：告诉 TypeScript "这个字段会在使用前被赋值，不需要初始化检查"。
   * 因为 pool 在 onModuleInit() 里赋值，构造函数执行时还不存在，
   * 但 NestJS 保证 onModuleInit 在任何方法被调用前执行，所以运行时是安全的。
   */
  private pool!: mysql.Pool;

  constructor(private readonly config: ConfigService) {}

  /**
   * 模块初始化时创建连接池
   *
   * 面试亮点：连接池 vs 每次新建连接
   * - 每次查询新建连接：TCP 三次握手 + MySQL 认证，约 10-50ms 开销
   * - 连接池复用：直接从池中取出已建立的连接，开销接近 0
   * 高并发场景下，连接池是必须的，否则数据库连接数会爆炸。
   *
   * waitForConnections=true：池满时排队等待，而不是直接报错。
   * queueLimit=0：等待队列无上限（生产环境可以设置上限防止内存溢出）。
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
   *
   * 面试亮点：finally 块保证连接一定会被释放。
   * 如果用 try/catch 而不用 finally，一旦 execute 抛出异常，
   * conn.release() 就不会被调用，连接泄漏，池子慢慢被耗尽。
   *
   * conn.execute() vs conn.query()：
   * - execute() 使用 Prepared Statement，参数通过协议层绑定，天然防 SQL 注入
   * - query() 是字符串拼接后发送，存在注入风险
   * 这里统一用 execute()，是安全设计的底层保障。
   *
   * @param database 可选，指定数据库（等同于 USE database）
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
   *
   * 面试亮点：高阶函数模式（回调注入连接）。
   * 调用方拿到 conn 后可以执行 BEGIN/COMMIT/ROLLBACK，
   * 但不需要关心连接的获取和释放，这些由 withConnection 统一管理。
   * 这是"资源管理与业务逻辑分离"的体现。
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
