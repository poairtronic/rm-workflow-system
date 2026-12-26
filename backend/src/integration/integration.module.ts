import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SalesOrderComponent } from '../sc/entities/sc.entity.js';
import { RmItem } from '../rm/entities/rm-item.entity.js';
import { MaterialIssueItem } from '../material-issue/entities/material-issue-item.entity.js';
import { Vendor } from '../vendor/entities/vendor.entity.js';
import { DeliveryChallan } from '../delivery-challan/entities/delivery-challan.entity.js';
import { DeliveryChallanItem } from '../delivery-challan/entities/delivery-challan-item.entity.js';
import { IntegrationApiKeyGuard } from './guards/integration-api-key.guard.js';
import { IntegrationVendorDcEnabledGuard } from './guards/integration-vendor-dc-enabled.guard.js';
import { IntegrationScService } from './services/integration-sc.service.js';
import { IntegrationVendorService } from './services/integration-vendor.service.js';
import { IntegrationDcService } from './services/integration-dc.service.js';
import { IntegrationScController } from './controllers/integration-sc.controller.js';
import { IntegrationVendorController } from './controllers/integration-vendor.controller.js';
import { IntegrationDcController } from './controllers/integration-dc.controller.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SalesOrderComponent,
      RmItem,
      MaterialIssueItem,
      Vendor,
      DeliveryChallan,
      DeliveryChallanItem,
    ]),
  ],
  controllers: [
    IntegrationScController,
    IntegrationVendorController,
    IntegrationDcController,
  ],
  providers: [
    IntegrationScService,
    IntegrationVendorService,
    IntegrationDcService,
    IntegrationApiKeyGuard,
    IntegrationVendorDcEnabledGuard,
  ],
})
export class IntegrationModule {}
