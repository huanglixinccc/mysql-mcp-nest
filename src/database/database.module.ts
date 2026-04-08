import { Module } from '@nestjs/common';
import { ConnectionPoolService } from './connection-pool.service';
import { QueryService } from './query.service';
import { DmlService } from './dml.service';
import { DdlService } from './ddl.service';
import { SchemaService } from './schema.service';
import { ExplainService } from './explain.service';
import { TransactionService } from './transaction.service';

@Module({
  providers: [
    ConnectionPoolService,
    QueryService,
    DmlService,
    DdlService,
    SchemaService,
    ExplainService,
    TransactionService,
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
