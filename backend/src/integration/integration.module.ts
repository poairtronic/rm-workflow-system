import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SalesOrderComponent } from '../sc/entities/sc.entity.js';
import { RmItem } from '../rm/entities/rm-item.entity.js';
import { MaterialIssueItem } from '../material-issue/entities/material-issue-item.entity.js';
import { IntegrationApiKeyGuard } from './guards/integration-api-key.guard.js';
import { IntegrationScService } from './services/integration-sc.service.js';
import { IntegrationScController } from './controllers/integration-sc.controller.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([SalesOrderComponent, RmItem, MaterialIssueItem]),
  ],
  controllers: [IntegrationScController],
  providers: [IntegrationScService, IntegrationApiKeyGuard],
})
export class IntegrationModule {}
