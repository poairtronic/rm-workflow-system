import { Controller, Get, UseGuards } from '@nestjs/common';
import { IntegrationVendorDcEnabledGuard } from '../guards/integration-vendor-dc-enabled.guard.js';
import { IntegrationApiKeyGuard } from '../guards/integration-api-key.guard.js';
import {
  IntegrationDcService,
  type IntegrationDcListResponse,
} from '../services/integration-dc.service.js';

@Controller('api/integration/dcs')
@UseGuards(IntegrationVendorDcEnabledGuard, IntegrationApiKeyGuard)
export class IntegrationDcController {
  constructor(private readonly integrationDcService: IntegrationDcService) {}

  @Get()
  list(): Promise<IntegrationDcListResponse> {
    return this.integrationDcService.listType1Dcs();
  }
}
