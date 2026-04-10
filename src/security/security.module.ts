import { Module } from '@nestjs/common';
import { AstValidationService } from './ast-validation.service';
import { PermissionService } from './permission.service';
import { AuditService } from './audit.service';

/**
 * 安全模块 —— 将三个安全相关服务打包对外暴露
 *
 * 面试亮点：为什么要把安全服务单独抽成一个 Module？
 *
 * NestJS 的模块系统是依赖注入的边界。
 * 如果不抽模块，每个需要安全服务的模块都要在自己的 providers 里重复声明
 * AstValidationService、PermissionService、AuditService，
 * 违反 DRY 原则，且容易遗漏。
 *
 * 抽成 SecurityModule 后：
 * - providers：声明这三个服务由本模块负责实例化
 * - exports：声明这三个服务可以被导入本模块的其他模块使用
 * - 其他模块只需要 imports: [SecurityModule]，就能注入这三个服务
 *
 * 不这样做的后果：DatabaseModule 和 McpModule 都需要安全服务，
 * 如果不抽模块，两个模块各自声明，NestJS 会创建两个独立的实例，
 * 不仅浪费内存，还可能导致状态不一致（如 AuditService 的日志目录被初始化两次）。
 *
 * 面试亮点：NestJS 模块默认是单例作用域（Singleton scope），
 * 同一个模块导出的服务在整个应用中只有一个实例，
 * 这保证了 AstValidationService 的 Parser 实例只被创建一次。
 */
@Module({
  providers: [AstValidationService, PermissionService, AuditService],
  exports: [AstValidationService, PermissionService, AuditService],
})
export class SecurityModule {}
