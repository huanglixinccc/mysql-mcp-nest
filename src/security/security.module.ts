import { Module } from '@nestjs/common';
import { AstValidationService } from './ast-validation.service';
import { PermissionService } from './permission.service';
import { AuditService } from './audit.service';

@Module({
  providers: [AstValidationService, PermissionService, AuditService],
  exports: [AstValidationService, PermissionService, AuditService],
})
export class SecurityModule {}
