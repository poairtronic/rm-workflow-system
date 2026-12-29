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
import {
  extractGradeTag,
  gradesMatchExact,
  normMatchText,
  roundDcQty,
} from './utils/vendor-dc-match.util.js';

class LinkExistingDcItemDto {
  @IsUUID()
  dcItemId: string;

  @IsOptional()
  @IsBoolean()
  confirmProductMismatch?: boolean;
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

    const requestIds = rows.map((r) => r.requestId);
    const linkedItems =
      requestIds.length > 0
        ? await this.dcItemRepo.find({
            where: { requestId: In(requestIds) },
            relations: {
              challan: { vendor: true },
            },
            order: { createdAt: 'ASC', id: 'ASC' },
          })
        : [];
    const linesByReqId = new Map<string, any[]>();
    for (const it of linkedItems) {
      if (!it.requestId || !it.challan) continue;
      const list = linesByReqId.get(it.requestId) ?? [];
      const linePending = roundDcQty(Number(it.qcPendingQty ?? 0));
      const linePassed = roundDcQty(Number(it.qcPassedQty ?? 0));
      const lineRejected = roundDcQty(Number(it.qcRejectedQty ?? 0));
      list.push({
        dcId: it.challanId,
        dcNumber: it.challan.challanNumber,
        dcItemId: it.id,
        vendorId: it.challan.vendorId,
        vendorName: it.challan.vendor?.name ?? '',
        quantity: roundDcQty(Number(it.quantityDispatched ?? 0)),
        dcStatus: it.challan.status,
        returnedQty: roundDcQty(linePending + linePassed + lineRejected),
        qcPendingQty: linePending,
        qcPassedQty: linePassed,
        qcRejectedQty: lineRejected,
      });
      linesByReqId.set(it.requestId, list);
    }

    return rows.map((r) => {
      const dcLines = linesByReqId.get(r.requestId) ?? [];
      const raisedQty = roundDcQty(
        dcLines.reduce((sum, l) => sum + Number(l.quantity), 0),
      );
      const pendingQty = roundDcQty(Math.max(0, Number(r.quantity) - raisedQty));
      const effectiveStatus =
        dcLines.length > 0 ? VendorDcRequestStatus.DC_RAISED : r.status;
      return {
        id: r.id,
        requestId: r.requestId,
        status: effectiveStatus,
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
        raisedQty,
        pendingQty,
        dcLines,
        notes: r.notes ?? null,
        dcId: r.dcId ?? dcLines[0]?.dcId ?? null,
        dcNumber: r.dcNumber ?? r.dc?.challanNumber ?? dcLines[0]?.dcNumber ?? null,
        dcItemId: r.dcItemId ?? dcLines[0]?.dcItemId ?? null,
        dcStatus: r.dc?.status ?? dcLines[0]?.dcStatus ?? null,
        createdAt: r.createdAt.toISOString(),
        dcRaisedAt: r.dcRaisedAt ? r.dcRaisedAt.toISOString() : null,
        cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
      };
    });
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
    if (request.status === VendorDcRequestStatus.CANCELLED) {
      throw new ConflictException(`Request ${requestId} is CANCELLED`);
    }

    const existingLinked = await this.dcItemRepo.find({
      where: { requestId: request.requestId },
    });
    const raisedQty = roundDcQty(
      existingLinked.reduce((sum, it) => sum + Number(it.quantityDispatched ?? 0), 0),
    );
    const pendingQty = roundDcQty(Math.max(0, Number(request.quantity) - raisedQty));
    if (pendingQty <= 0.0001) {
      throw new ConflictException(
        `Request ${requestId} is already fully linked (${raisedQty}/${Number(request.quantity)})`,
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
    const reqProdNorm = normMatchText(request.productName);

    return rows.map((item) => {
      const dc = item.challan;
      const itemLabel = item.partName || item.poPartLabel || item.partNumber || '';
      const itemGrade = extractGradeTag(itemLabel);
      const hmLmConflict = !gradesMatchExact(request.productName, itemLabel);
      const vendorMatch = dc.vendorId === request.vendorId;
      const itemQty = roundDcQty(Number(item.quantityDispatched));
      const qtyFits = itemQty <= pendingQty + 0.0001;
      const exactProductMatch = normMatchText(itemLabel) === reqProdNorm;
      const canLink = qtyFits && !hmLmConflict;
      const excess = roundDcQty(Math.max(0, itemQty - pendingQty));
      const blockReason = !qtyFits
        ? `Quantity (${itemQty}) exceeds pending request qty (${pendingQty}). Split into ${pendingQty} (linked) and ${excess} (separate line).`
        : hmLmConflict
          ? `Grade mismatch (${reqGrade ?? 'no grade'} request cannot link to ${itemGrade ?? 'no grade'} DC line)`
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
        quantityDispatched: itemQty,
        pendingRequestQty: pendingQty,
        actualReceivedQty: Number(item.actualReceivedQty ?? 0),
        qcPendingQty: Number(item.qcPendingQty ?? 0),
        qcPassedQty: Number(item.qcPassedQty ?? 0),
        qcRejectedQty: Number(item.qcRejectedQty ?? 0),
        vendorMatch,
        qtyMatch: qtyFits,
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
      if (request.status === VendorDcRequestStatus.CANCELLED) {
        throw new ConflictException({
          code: 'REQUEST_CANCELLED',
          message: `Request ${requestId} is CANCELLED`,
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

      // Allow part quantity up to remaining pending request qty (different vendor allowed in S2)
      const existingLinked = await queryRunner.manager
        .getRepository(DeliveryChallanItem)
        .find({ where: { requestId: request.requestId } });
      const alreadyLinkedQty = roundDcQty(
        existingLinked.reduce((sum, it) => sum + Number(it.quantityDispatched ?? 0), 0),
      );
      const reqQty = roundDcQty(Number(request.quantity));
      const pendingQty = roundDcQty(Math.max(0, reqQty - alreadyLinkedQty));
      const itemQty = roundDcQty(Number(item.quantityDispatched));
      if (itemQty > pendingQty + 0.0001) {
        const excess = roundDcQty(itemQty - pendingQty);
        throw new ConflictException({
          code: 'QTY_EXCEEDS_REQUEST_PENDING',
          message: `DC line qty (${itemQty}) exceeds pending request qty (${pendingQty}). Please split into ${pendingQty} (linked) and ${excess} (separate line).`,
        });
      }

      // SC check
      if (request.rmScId && item.scId && item.scId !== request.rmScId) {
        throw new ConflictException({
          code: 'SC_MISMATCH',
          message: 'SC mismatch: existing DC line SC must match the Production request SC',
        });
      }

      // HM/LM exact match
      const reqGrade = extractGradeTag(request.productName);
      const itemLabel = item.partName || item.poPartLabel || item.partNumber || '';
      const itemGrade = extractGradeTag(itemLabel);
      if (!gradesMatchExact(request.productName, itemLabel)) {
        throw new ConflictException({
          code: 'HM_LM_MISMATCH',
          message: `Grade mismatch: ${reqGrade ?? 'no grade'} request cannot be linked to ${itemGrade ?? 'no grade'} DC line`,
        });
      }

      // Require explicit confirmation when DC line product differs from request product
      const exactProductMatch = normMatchText(itemLabel) === normMatchText(request.productName);
      if (!exactProductMatch && dto.confirmProductMismatch !== true) {
        throw new ConflictException({
          code: 'PRODUCT_MISMATCH_CONFIRMATION_REQUIRED',
          message: `Product name differs (DC line: "${itemLabel}", Request: "${request.productName}"). Explicit confirmation is required to link.`,
        });
      }

      item.requestId = request.requestId;
      await queryRunner.manager.getRepository(DeliveryChallanItem).save(item);

      request.status = VendorDcRequestStatus.DC_RAISED;
      if (!request.dcId) request.dcId = dc.id;
      if (!request.dcItemId) request.dcItemId = item.id;
      if (!request.dcNumber) request.dcNumber = dc.challanNumber;
      if (!request.dcRaisedAt) request.dcRaisedAt = new Date();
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
