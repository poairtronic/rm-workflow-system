import { Controller, Get, UseGuards } from '@nestjs/common';
import { IntegrationApiKeyGuard } from '../guards/integration-api-key.guard.js';
import {
  IntegrationScService,
  type IntegrationScListResponse,
} from '../services/integration-sc.service.js';

@Controller('api/integration/sc')
@UseGuards(IntegrationApiKeyGuard)
export class IntegrationScController {
  constructor(private readonly integrationScService: IntegrationScService) {}

  @Get()
  list(): Promise<IntegrationScListResponse> {
    return this.integrationScService.listSalesOrderComponents();
  }
}
