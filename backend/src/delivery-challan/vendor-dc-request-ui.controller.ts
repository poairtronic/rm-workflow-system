import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Query,
  UseGuards,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository } from 'typeorm';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { UserRole } from '../auth/enums/role.enum.js';
import {
  VendorDcRequest,
  VendorDcRequestStatus,
} from './entities/vendor-dc-request.entity.js';
import { SalesOrderComponent, ScStatus } from '../sc/entities/sc.entity.js';

@Controller('api/vendor-dc-requests')
@UseGuards(JwtAuthGuard, RolesGuard)
export class VendorDcRequestUiController {
  constructor(
    @InjectRepository(VendorDcRequest)
    private readonly requestRepo: Repository<VendorDcRequest>,
    @InjectRepository(SalesOrderComponent)
    private readonly scRepo: Repository<SalesOrderComponent>,
  ) {}

  @Get('status')
  getStatus(): { enabled: boolean; vendorDcV2Enabled: boolean } {
    return {
      enabled: process.env.INTEGRATION_VENDOR_REQUEST_ENABLED === 'true',
      vendorDcV2Enabled: process.env.VENDOR_DC_V2_ENABLED === 'true',
    };
  }

  @Get()
  @Roles(UserRole.STORES, UserRole.ADMIN)
  async list(
    @Query('status') status?: string,
    @Query('vendorId') vendorId?: string,
  ) {
    this.assertEnabled();
    const filterStatus = status?.trim().toUpperCase();
    const where: any = {};
    if (
      filterStatus &&
      filterStatus !== 'ALL' &&
      Object.values(VendorDcRequestStatus).includes(
        filterStatus as VendorDcRequestStatus,
      )
    ) {
      where.status = filterStatus;
    }

    const trimmedVendorId = vendorId?.trim();
    if (trimmedVendorId) {
      const uuidRegex =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidRegex.test(trimmedVendorId)) {
        throw new BadRequestException('Invalid vendorId UUID');
      }
      where.vendorId = trimmedVendorId;
    }

    const rows = await this.requestRepo.find({
      where,
      relations: {
        vendor: true,
        dc: true,
      },
      order: {
        createdAt: 'DESC',
      },
    });

    return rows.map((r) => ({
      id: r.id,
      requestId: r.requestId,
      status: r.status,
      verificationMode: r.verificationMode,
      qcMode: process.env.VENDOR_DC_V2_ENABLED === 'true' ? (r.qcMode ?? null) : null,
      vendorId: r.vendorId,
      vendorName: r.vendor?.name ?? '',
      rmScId: r.rmScId ?? null,
      scNumber: r.scNumber,
      poNumber: r.poNumber ?? null,
      productName: r.productName,
      operationName: r.operationName,
      quantity: Number(r.quantity),
      notes: r.notes ?? null,
      dcId: r.dcId ?? null,
      dcNumber: r.dcNumber ?? r.dc?.challanNumber ?? null,
      dcItemId: r.dcItemId ?? null,
      dcStatus: r.dc?.status ?? null,
      createdAt: r.createdAt.toISOString(),
      dcRaisedAt: r.dcRaisedAt ? r.dcRaisedAt.toISOString() : null,
      cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
    }));
  }

  @Get('scs')
  @Roles(UserRole.STORES, UserRole.ADMIN)
  async listScOptions() {
    this.assertEnabled();
    const scs = await this.scRepo.find({
      where: {
        status: Not(In([ScStatus.DRAFT, ScStatus.REJECTED])),
      },
      relations: {
        purchaseOrder: true,
      },
      order: {
        createdAt: 'DESC',
      },
      take: 300,
    });
    return scs.map((sc) => ({
      id: sc.id,
      scNumber: sc.scNumber,
      poNumber: sc.purchaseOrder?.poNumber ?? '',
      productName: sc.productName,
    }));
  }

  private assertEnabled(): void {
    if (process.env.INTEGRATION_VENDOR_REQUEST_ENABLED !== 'true') {
      throw new NotFoundException({
        code: 'FEATURE_DISABLED',
        message: 'Vendor DC request integration is disabled',
      });
    }
  }
}
