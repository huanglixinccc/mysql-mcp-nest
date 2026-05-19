import { Module } from '@nestjs/common';
import { AstValidationService } from './ast-validation.service';
import { PermissionService } from './permission.service';
import { AuditService } from './audit.service';

/**
 * 安全模块 —— 将三个安全相关服务打包对外暴露
 */
@Module({
  providers: [AstValidationService, PermissionService, AuditService],
  exports: [AstValidationService, PermissionService, AuditService],
})
export class SecurityModule {}
