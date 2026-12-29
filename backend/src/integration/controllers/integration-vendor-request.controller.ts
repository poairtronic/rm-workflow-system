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
import { IntegrationQcVerdictEnabledGuard } from '../guards/integration-qc-verdict-enabled.guard.js';
import { IntegrationApiKeyGuard } from '../guards/integration-api-key.guard.js';
import {
  CreateVendorDcRequestDto,
  IntegrationLinkDcItemDto,
  IntegrationVendorRequestService,
  SubmitQcVerdictDto,
  type QcVerdictResponse,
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

  @Post(':requestId/link-dc-item')
  @HttpCode(HttpStatus.OK)
  linkDcItem(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: IntegrationLinkDcItemDto,
  ): Promise<VendorDcRequestResponse> {
    return this.service.linkDcItem(requestId, dto);
  }

  @Post(':requestId/qc-verdict')
  @HttpCode(HttpStatus.OK)
  @UseGuards(IntegrationQcVerdictEnabledGuard)
  submitQcVerdict(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: SubmitQcVerdictDto,
  ): Promise<QcVerdictResponse> {
    return this.service.submitQcVerdict(requestId, dto);
  }
}
