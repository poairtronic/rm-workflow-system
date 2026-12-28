import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Not, Repository } from 'typeorm';
import { IsBoolean, IsOptional, IsUUID } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { UserRole } from '../auth/enums/role.enum.js';
import {
  VendorDcRequest,
  VendorDcRequestStatus,
} from './entities/vendor-dc-request.entity.js';
import {
  DeliveryChallan,
  DeliveryChallanType,
} from './entities/delivery-challan.entity.js';
import { DeliveryChallanItem } from './entities/delivery-challan-item.entity.js';
import { SalesOrderComponent, ScStatus } from '../sc/entities/sc.entity.js';

class LinkExistingDcItemDto {
  @IsUUID()
  dcItemId: string;

  @IsOptional()
  @IsBoolean()
  confirmProductMismatch?: boolean;
}

function normText(s?: string | null): string {
  return (s || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

function extractGradeTag(s?: string | null): 'HM' | 'LM' | null {
  const upper = (s || '').toUpperCase();
  const hasHm = /\bHM\b/.test(upper);
  const hasLm = /\bLM\b/.test(upper);
  if (hasHm && !hasLm) return 'HM';
  if (hasLm && !hasHm) return 'LM';
  return null;
}

@Controller('api/vendor-dc-requests')
@UseGuards(JwtAuthGuard, RolesGuard)
export class VendorDcRequestUiController {
  constructor(
    @InjectRepository(VendorDcRequest)
    private readonly requestRepo: Repository<VendorDcRequest>,
    @InjectRepository(SalesOrderComponent)
    private readonly scRepo: Repository<SalesOrderComponent>,
    @InjectRepository(DeliveryChallanItem)
    private readonly dcItemRepo: Repository<DeliveryChallanItem>,
    private readonly dataSource: DataSource,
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

  @Get(':requestId/link-candidates')
  @Roles(UserRole.STORES, UserRole.ADMIN)
  async listLinkCandidates(@Param('requestId', ParseUUIDPipe) requestId: string) {
    this.assertEnabled();
    const request = await this.requestRepo.findOne({
      where: { requestId },
      relations: { vendor: true },
    });
    if (!request) {
      throw new NotFoundException(`Vendor DC request ${requestId} not found`);
    }
    if (request.status !== VendorDcRequestStatus.PENDING) {
      throw new ConflictException(
        `Request ${requestId} is ${request.status}, expected PENDING`,
      );
    }

    const qb = this.dcItemRepo
      .createQueryBuilder('item')
      .innerJoinAndSelect('item.challan', 'dc')
      .leftJoinAndSelect('dc.vendor', 'vendor')
      .leftJoinAndSelect('item.sc', 'sc')
      .where('dc.type = :type', {
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
      })
      .andWhere('item.request_id IS NULL');

    if (request.rmScId) {
      qb.andWhere('item.sc_id = :scId', { scId: request.rmScId });
    } else {
      qb.andWhere('LOWER(TRIM(sc.sc_number)) = LOWER(TRIM(:scNumber))', {
        scNumber: request.scNumber,
      });
    }

    const rows = await qb
      .orderBy('dc.createdAt', 'DESC')
      .addOrderBy('item.createdAt', 'ASC')
      .getMany();

    const reqGrade = extractGradeTag(request.productName);
    const reqProdNorm = normText(request.productName);
    const reqQty = Number(request.quantity);

    return rows.map((item) => {
      const dc = item.challan;
      const itemLabel = item.partName || item.poPartLabel || item.partNumber || '';
      const itemGrade = extractGradeTag(itemLabel);
      const hmLmConflict =
        (reqGrade === 'HM' && itemGrade === 'LM') ||
        (reqGrade === 'LM' && itemGrade === 'HM');
      const vendorMatch = dc.vendorId === request.vendorId;
      const qtyMatch = Math.abs(Number(item.quantityDispatched) - reqQty) <= 0.0001;
      const exactProductMatch = normText(itemLabel) === reqProdNorm;
      const canLink = vendorMatch && qtyMatch && !hmLmConflict;
      const blockReason = !vendorMatch
        ? `Vendor mismatch (DC: ${dc.vendor?.name ?? dc.vendorId}, Request: ${request.vendor?.name ?? request.vendorId})`
        : !qtyMatch
          ? `Quantity mismatch (DC: ${Number(item.quantityDispatched)}, Request: ${reqQty})`
          : hmLmConflict
            ? `Grade mismatch (${reqGrade} request cannot link to ${itemGrade} DC line)`
            : null;

      return {
        dcId: dc.id,
        dcItemId: item.id,
        dcNumber: dc.challanNumber,
        dcStatus: dc.status,
        dispatchDate: dc.dispatchDate ? new Date(dc.dispatchDate).toISOString() : null,
        vendorId: dc.vendorId,
        vendorName: dc.vendor?.name ?? '',
        scId: item.scId ?? null,
        scNumber: item.sc?.scNumber ?? request.scNumber,
        productName: itemLabel,
        quantityDispatched: Number(item.quantityDispatched),
        actualReceivedQty: Number(item.actualReceivedQty ?? 0),
        qcPendingQty: Number(item.qcPendingQty ?? 0),
        qcPassedQty: Number(item.qcPassedQty ?? 0),
        qcRejectedQty: Number(item.qcRejectedQty ?? 0),
        vendorMatch,
        qtyMatch,
        exactProductMatch,
        hmLmConflict,
        canLink,
        blockReason,
      };
    });
  }

  @Post(':requestId/link-dc-item')
  @Roles(UserRole.STORES, UserRole.ADMIN)
  async linkExistingDcItem(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: LinkExistingDcItemDto,
  ) {
    this.assertEnabled();
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const request = await queryRunner.manager
        .getRepository(VendorDcRequest)
        .createQueryBuilder('r')
        .setLock('pessimistic_write')
        .where('r.request_id = :requestId', { requestId })
        .getOne();

      if (!request) {
        throw new NotFoundException(`Vendor DC request ${requestId} not found`);
      }
      if (request.status !== VendorDcRequestStatus.PENDING) {
        throw new ConflictException({
          code: 'REQUEST_NOT_PENDING',
          message: `Request ${requestId} is ${request.status}, expected PENDING`,
        });
      }

      const item = await queryRunner.manager
        .getRepository(DeliveryChallanItem)
        .createQueryBuilder('item')
        .setLock('pessimistic_write')
        .where('item.id = :id', { id: dto.dcItemId })
        .getOne();

      if (!item) {
        throw new NotFoundException(`DC line item ${dto.dcItemId} not found`);
      }
      if (item.requestId) {
        throw new ConflictException({
          code: 'DC_ITEM_ALREADY_LINKED',
          message: `DC line item ${dto.dcItemId} is already linked to another request`,
        });
      }

      const dc = await queryRunner.manager
        .getRepository(DeliveryChallan)
        .findOne({ where: { id: item.challanId } });

      if (!dc || dc.type !== DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD) {
        throw new BadRequestException('Only Type 1 (Production Process Outward) DC lines can be linked');
      }

      // D1: Hard-block vendor mismatch (no override)
      if (dc.vendorId !== request.vendorId) {
        throw new ConflictException({
          code: 'VENDOR_MISMATCH',
          message: 'Vendor mismatch: existing DC vendor must match the Production request vendor',
        });
      }

      // D2: Exact quantity match only
      const reqQty = Number(request.quantity);
      const itemQty = Number(item.quantityDispatched);
      if (Math.abs(itemQty - reqQty) > 0.0001) {
        throw new ConflictException({
          code: 'QUANTITY_MISMATCH',
          message: `Quantity mismatch: DC line qty (${itemQty}) must equal request qty (${reqQty})`,
        });
      }

      // SC check
      if (request.rmScId && item.scId && item.scId !== request.rmScId) {
        throw new ConflictException({
          code: 'SC_MISMATCH',
          message: 'SC mismatch: existing DC line SC must match the Production request SC',
        });
      }

      // D4: HM <-> LM mutual exclusion
      const reqGrade = extractGradeTag(request.productName);
      const itemLabel = item.partName || item.poPartLabel || item.partNumber || '';
      const itemGrade = extractGradeTag(itemLabel);
      if (
        (reqGrade === 'HM' && itemGrade === 'LM') ||
        (reqGrade === 'LM' && itemGrade === 'HM')
      ) {
        throw new ConflictException({
          code: 'HM_LM_MISMATCH',
          message: `${reqGrade} request cannot be linked to an ${itemGrade} DC line`,
        });
      }

      // Require explicit confirmation when DC line product differs from request product
      const exactProductMatch = normText(itemLabel) === normText(request.productName);
      if (!exactProductMatch && dto.confirmProductMismatch !== true) {
        throw new ConflictException({
          code: 'PRODUCT_MISMATCH_CONFIRMATION_REQUIRED',
          message: `Product name differs (DC line: "${itemLabel}", Request: "${request.productName}"). Explicit confirmation is required to link.`,
        });
      }

      // Check existing DC item isn't already linked in vendor_dc_requests
      const existingByItem = await queryRunner.manager
        .getRepository(VendorDcRequest)
        .findOne({ where: { dcItemId: item.id } });
      if (existingByItem) {
        throw new ConflictException({
          code: 'DC_ITEM_ALREADY_LINKED',
          message: `DC line item ${dto.dcItemId} is already linked to request ${existingByItem.requestId}`,
        });
      }

      item.requestId = request.requestId;
      await queryRunner.manager.getRepository(DeliveryChallanItem).save(item);

      request.status = VendorDcRequestStatus.DC_RAISED;
      request.dcId = dc.id;
      request.dcItemId = item.id;
      request.dcNumber = dc.challanNumber;
      request.dcRaisedAt = new Date();
      if (!request.rmScId && item.scId) {
        request.rmScId = item.scId;
      }
      await queryRunner.manager.getRepository(VendorDcRequest).save(request);

      await queryRunner.commitTransaction();

      return {
        requestId: request.requestId,
        status: request.status,
        dcId: dc.id,
        dcItemId: item.id,
        dcNumber: dc.challanNumber,
        dcStatus: dc.status,
        actualReceivedQty: Number(item.actualReceivedQty ?? 0),
        qcPendingQty: Number(item.qcPendingQty ?? 0),
        qcPassedQty: Number(item.qcPassedQty ?? 0),
        qcRejectedQty: Number(item.qcRejectedQty ?? 0),
      };
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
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
