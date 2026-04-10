import { Module } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';
import { QueryService } from './query.service';
import { DmlService } from './dml.service';
import { DdlService } from './ddl.service';
import { SchemaService } from './schema.service';
import { ExplainService } from './explain.service';
import { TransactionService } from './transaction.service';

/**
 * 数据库模块 —— 封装所有与 MySQL 交互的服务
 *
 * 面试亮点：DatabaseModule 的设计体现了"高内聚、低耦合"原则。
 *
 * 高内聚：所有数据库相关的服务（连接池、查询、DML、DDL、Schema、EXPLAIN、事务）
 * 都在这一个模块里，职责边界清晰。
 *
 * 低耦合：DatabaseModule 不依赖 SecurityModule，
 * 安全校验在 McpModule 的 tools.handler.ts 里完成，
 * 数据库服务只管"执行"，不管"是否允许执行"。
 * 这样 DatabaseModule 可以独立测试，不需要 mock 安全服务。
 *
 * providers vs exports 的区别（面试常考）：
 * - providers：声明这些服务由本模块的 NestJS IoC 容器负责实例化和管理
 * - exports：声明哪些服务可以被其他导入本模块的模块使用
 * - 只在 providers 不在 exports 的服务是"私有的"，外部模块无法注入
 *
 * 这里 providers 和 exports 完全相同，说明所有数据库服务都是公开的，
 * McpModule 导入 DatabaseModule 后可以注入任意一个服务。
 *
 * 不这样做的后果：如果不用模块系统，直接在每个需要的地方 new Service()，
 * 就失去了 NestJS 的依赖注入能力，无法做单元测试，也无法利用单例保证。
 */
@Module({
  providers: [
    ConnectionPoolService,  // 连接池，所有服务的底层依赖
    QueryService,           // SELECT 查询 + 自动 LIMIT
    DmlService,             // INSERT / UPDATE / DELETE
    DdlService,             // CREATE / ALTER / DROP / TRUNCATE
    SchemaService,          // SHOW DATABASES / SHOW TABLES / DESCRIBE
    ExplainService,         // EXPLAIN + 全表扫描警告
    TransactionService,     // 多语句原子事务
  ],
  exports: [
    ConnectionPoolService,
    QueryService,
    DmlService,
    DdlService,
    SchemaService,
    ExplainService,
    TransactionService,
  ],
})
export class DatabaseModule {}
