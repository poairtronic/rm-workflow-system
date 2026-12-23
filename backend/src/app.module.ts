import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ALL_ENTITIES } from './config/data-source.js';
import { RefreshToken } from './auth/entities/refresh-token.entity.js';
import { EcrMaterialPending } from './ecr-issues/entities/ecr-material-pending.entity.js';
import { AuthModule } from './auth/auth.module.js';
import { UsersModule } from './users/users.module.js';
import { RolesModule } from './roles/roles.module.js';
import { PermissionsModule } from './permissions/permissions.module.js';
import { CustomersModule } from './customers/customers.module.js';
import { PoModule } from './po/po.module.js';
import { ScModule } from './sc/sc.module.js';
import { RmModule } from './rm/rm.module.js';
import { StoresModule } from './stores/stores.module.js';
import { MaterialIssueModule } from './material-issue/material-issue.module.js';
import { ProductionModule } from './production/production.module.js';
import { MaterialMovementModule } from './material-movement/material-movement.module.js';
import { AdditionalRequestModule } from './additional-request/additional-request.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { AuditModule } from './audit/audit.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { MasterDataModule } from './master-data/master-data.module.js';
import { FilesModule } from './files/files.module.js';
import { AttachmentsModule } from './attachments/attachments.module.js';
import { EmailModule } from './email/email.module.js';
import { GeneralIssueModule } from './general-issue/general-issue.module.js';
import { ProductionProcessModule } from './production-process/production-process.module.js';
import { VendorModule } from './vendor/vendor.module.js';
import { DeliveryChallanModule } from './delivery-challan/delivery-challan.module.js';
import { TraceabilityModule } from './traceability/traceability.module.js';
import { DashboardsModule } from './dashboards/dashboards.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { MasterDataCacheModule } from './common/cache/master-data-cache.module.js';
import { ConsumablesModule } from './consumables/consumables.module.js';
import { ReworkModule } from './rework/rework.module.js';
import { EcrIssuesModule } from './ecr-issues/ecr-issues.module.js';
import { MercIndentModule } from './merc-indent/merc-indent.module.js';
import { AlertSweepModule } from './alert-sweeps/alert-sweeps.module.js';
import { IntegrationModule } from './integration/integration.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', 'backend/.env', '../.env'],
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const dbUrl =
          configService.get<string>('DATABASE_URL') ||
          configService.get<string>('DATABASE_URL_DIRECT') ||
          process.env.DATABASE_URL ||
          process.env.DATABASE_URL_DIRECT ||
          'postgresql://postgres:postgres@localhost:5432/rm_workflow_db';
        let dbHost = '';
        try {
          dbHost = new URL(dbUrl).hostname;
        } catch {
          // If URL parsing fails, retain empty dbHost
        }
        const isLocalhost = dbHost === 'localhost' || dbHost === '127.0.0.1';
        const isSsl =
          dbUrl.includes('sslmode=require') ||
          (configService.get<string>('NODE_ENV') === 'production' && !isLocalhost);

        return {
          type: 'postgres',
          url: dbUrl,
          entities: [RefreshToken, EcrMaterialPending, ...ALL_ENTITIES.filter((e) => e !== RefreshToken)],
          autoLoadEntities: true,
          synchronize: (() => {
            if (process.env.NODE_ENV === 'production') return false;
            if (process.env.TYPEORM_SYNC === 'false') return false;
            if (process.env.TYPEORM_SYNC === 'true') {
              console.warn('WARNING: TYPEORM_SYNC is enabled — never use in production');
            }
            return (
              process.env.TYPEORM_SYNC === 'true' ||
              isLocalhost
            );
          })(),
          ssl: isSsl ? { rejectUnauthorized: false } : false,
          retryAttempts: 2,
          retryDelay: 3000,
          extra: {
            min: 0,
            max: 10,
            idleTimeoutMillis: 10000,
          },
        };
      },
    }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60000,
        limit: 10000, // Enterprise ERP safe limit: prevents false-positive ThrottlerException on grid loading
      },
    ]),
    AuthModule,
    UsersModule,
    RolesModule,
    PermissionsModule,
    CustomersModule,
    PoModule,
    ScModule,
    RmModule,
    StoresModule,
    MaterialIssueModule,
    ProductionModule,
    MaterialMovementModule,
    AdditionalRequestModule,
    NotificationsModule,
    AnalyticsModule,
    AuditModule,
    InventoryModule,
    MasterDataModule,
    FilesModule,
    AttachmentsModule,
    EmailModule,
    GeneralIssueModule,
    ProductionProcessModule,
    VendorModule,
    DeliveryChallanModule,
    TraceabilityModule,
    DashboardsModule,
    ReportsModule,
    MasterDataCacheModule,
    ConsumablesModule,
    ReworkModule,
    EcrIssuesModule,
    MercIndentModule,
    AlertSweepModule,
    IntegrationModule,
  ],

  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
