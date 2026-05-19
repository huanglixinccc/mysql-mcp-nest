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
