import { Controller, Get, UseGuards } from '@nestjs/common';
import { IntegrationVendorDcEnabledGuard } from '../guards/integration-vendor-dc-enabled.guard.js';
import { IntegrationApiKeyGuard } from '../guards/integration-api-key.guard.js';
import {
  IntegrationVendorService,
  type IntegrationVendorListResponse,
} from '../services/integration-vendor.service.js';

@Controller('api/integration/vendors')
@UseGuards(IntegrationVendorDcEnabledGuard, IntegrationApiKeyGuard)
export class IntegrationVendorController {
  constructor(
    private readonly integrationVendorService: IntegrationVendorService,
  ) {}

  @Get()
  list(): Promise<IntegrationVendorListResponse> {
    return this.integrationVendorService.listVendors();
  }
}
