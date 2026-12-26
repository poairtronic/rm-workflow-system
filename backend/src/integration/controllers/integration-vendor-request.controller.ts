import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IntegrationVendorRequestEnabledGuard } from '../guards/integration-vendor-request-enabled.guard.js';
import { IntegrationApiKeyGuard } from '../guards/integration-api-key.guard.js';
import {
  CreateVendorDcRequestDto,
  IntegrationVendorRequestService,
  type VendorDcRequestResponse,
} from '../services/integration-vendor-request.service.js';

@Controller('api/integration/vendor-dc-requests')
@UseGuards(IntegrationVendorRequestEnabledGuard, IntegrationApiKeyGuard)
export class IntegrationVendorRequestController {
  constructor(
    private readonly service: IntegrationVendorRequestService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  create(
    @Body() dto: CreateVendorDcRequestDto,
  ): Promise<VendorDcRequestResponse> {
    return this.service.createOrGetIdempotent(dto);
  }

  @Get(':requestId')
  getOne(
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ): Promise<VendorDcRequestResponse> {
    return this.service.getByRequestId(requestId);
  }

  @Post(':requestId/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ): Promise<VendorDcRequestResponse> {
    return this.service.cancelByRequestId(requestId);
  }
}
