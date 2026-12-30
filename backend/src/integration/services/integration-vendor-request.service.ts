import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { DataSource, Repository } from 'typeorm';
import {
  VendorDcQcMode,
  VendorDcRequest,
  VendorDcRequestStatus,
  VendorDcVerificationMode,
} from '../../delivery-challan/entities/vendor-dc-request.entity.js';
import { Vendor } from '../../vendor/entities/vendor.entity.js';
import { SalesOrderComponent } from '../../sc/entities/sc.entity.js';
import { DeliveryChallan, DeliveryChallanType } from '../../delivery-challan/entities/delivery-challan.entity.js';
import { DeliveryChallanItem } from '../../delivery-challan/entities/delivery-challan-item.entity.js';
import { DcReworkItem, ReworkItemStatus } from '../../delivery-challan/entities/dc-rework-item.entity.js';
import { VendorDcQcVerdict } from '../../delivery-challan/entities/vendor-dc-qc-verdict.entity.js';
import { DeliveryChallanService } from '../../delivery-challan/delivery-challan.service.js';
import {
  gradesMatchExact,
  extractGradeTag,
  roundDcQty,
} from '../../delivery-challan/utils/vendor-dc-match.util.js';

export class CreateVendorDcRequestDto {
  @IsUUID()
  requestId: string;

  @IsUUID()
  vendorId: string;

  @IsOptional()
  @IsUUID()
  rmScId?: string | null;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  scNumber: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  poNumber?: string | null;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  productName: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  operationName: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;

  @IsEnum(VendorDcVerificationMode)
  verificationMode: VendorDcVerificationMode;

  @IsOptional()
  @IsEnum(VendorDcQcMode)
  qcMode?: VendorDcQcMode | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class IntegrationLinkDcItemDto {
  @IsUUID()
  dcItemId: string;
}

export enum QcVerdictAction {
  PASS = 'PASS',
  REWORK = 'REWORK',
  CLOSE_NO_REWORK = 'CLOSE_NO_REWORK',
}

export class SubmitQcVerdictDto {
  @IsUUID()
  verdictId: string;

  @IsOptional()
  @IsUUID()
  dcItemId?: string | null;

  @IsOptional()
  @IsEnum(QcVerdictAction)
  action?: QcVerdictAction | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity?: number | null;

  @IsOptional()
  @IsUUID()
  rmVendorId?: string | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  passedQty?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  rejectedQty?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  remarks?: string | null;

  @IsOptional()
  @IsEnum(VendorDcQcMode)
  qcMode?: VendorDcQcMode | null;

  @IsOptional()
  @IsBoolean()
  isFinal?: boolean | null;

  @IsOptional()
  @IsUUID()
  reworkRef?: string | null;

  @IsOptional()
  @IsUUID()
  parentReworkRef?: string | null;
}

export interface RmVerdictRecordResponse {
  passedQty: number;
  rejectedQty: number;
  remarks: string | null;
  recordedAt: string;
}

export interface ReworkCycleResponse {
  reworkRef: string;
  parentReworkRef: string | null;
  rmReworkItemId: string;
  status: string;
  quantity: number;
  reworkDcId: string | null;
  reworkDcNumber: string | null;
  reworkVendorId: string | null;
  reworkVendorName: string | null;
  suggestedVendorId: string | null;
  suggestedVendorName: string | null;
  vendorChanged: boolean;
  dispatchedAt: string | null;
  totalReturnedQty: number;
  qcPendingQty: number;
  qcPassedQty: number;
  qcRejectedQty: number;
}

export interface QcVerdictResponse {
  verdictId: string;
  requestId: string;
  dcItemId: string | null;
  action?: string | null;
  qcPendingQty: number;
  qcPassedQty: number;
  qcRejectedQty: number;
  dcStatus: string;
  dcLineClosed: boolean | null;
}

export interface DcLineSummary {
  dcId: string;
  dcNumber: string;
  dcItemId: string;
  vendorId: string;
  vendorName: string;
  setHalf: 'HM' | 'LM' | null;
  quantity: number;
  dcStatus: string;
  returnedQty: number;
  actualReceivedQty: number;
  qcPendingQty: number;
  qcPassedQty: number;
  qcRejectedQty: number;
  dcLineClosed?: boolean;
  adminClosed: boolean;
  adminClosedQty: number | null;
  adminClosedAt: string | null;
  adminClosedBy: string | null;
  adminCloseReason: string | null;
}

export interface VendorDcRequestResponse {
  requestId: string;
  status: VendorDcRequestStatus;
  verificationMode: VendorDcVerificationMode;
  vendorId: string;
  vendorName: string;
  rmScId: string | null;
  scNumber: string;
  poNumber: string | null;
  productName: string;
  operationName: string;
  quantity: number;
  pendingQty: number;
  dcLines: DcLineSummary[];
  notes: string | null;
  dcId: string | null;
  dcNumber: string | null;
  dcItemId: string | null;
  dcStatus: string | null;
  totalReturnedQty: number | null;
  qcPendingQty: number | null;
  qcPassedQty: number | null;
  qcRejectedQty: number | null;
  actualReceivedQty: number | null;
  createdAt: string;
  dcRaisedAt: string | null;
  cancelledAt: string | null;
  qcMode?: VendorDcQcMode | null;
  dcLineClosed?: boolean | null;
  rmVerdictRecord?: RmVerdictRecordResponse | null;
  reworkCycles?: ReworkCycleResponse[] | null;
}

@Injectable()
export class IntegrationVendorRequestService {
  constructor(
    @InjectRepository(VendorDcRequest)
    private readonly requestRepo: Repository<VendorDcRequest>,
    @InjectRepository(Vendor)
    private readonly vendorRepo: Repository<Vendor>,
    @InjectRepository(SalesOrderComponent)
    private readonly scRepo: Repository<SalesOrderComponent>,
    @InjectRepository(DeliveryChallan)
    private readonly dcRepo: Repository<DeliveryChallan>,
    private readonly deliveryChallanService: DeliveryChallanService,
    private readonly dataSource: DataSource,
  ) {}

  async createOrGetIdempotent(
    dto: CreateVendorDcRequestDto,
  ): Promise<VendorDcRequestResponse> {
    const normalizedScNumber = dto.scNumber.trim();
    const normalizedPoNumber = dto.poNumber?.trim() || null;
    const normalizedProductName = dto.productName.trim();
    const normalizedOperationName = dto.operationName.trim();
    const normalizedRmScId = dto.rmScId || null;
    const normalizedQty = Number(dto.quantity);
    const normalizedNotes = dto.notes?.trim() || null;

    const v2Enabled = process.env.VENDOR_DC_V2_ENABLED === 'true';
    const normalizedQcMode = v2Enabled
      ? (dto.qcMode ??
        (dto.verificationMode === VendorDcVerificationMode.SINGLE
          ? VendorDcQcMode.RM
          : null))
      : null;

    if (!normalizedScNumber || !normalizedProductName || !normalizedOperationName) {
      throw new BadRequestException(
        'scNumber, productName, and operationName must not be blank',
      );
    }

    const existing = await this.findWithRelationsByRequestId(dto.requestId);
    if (existing) {
      this.assertPayloadMatches(existing, {
        vendorId: dto.vendorId,
        rmScId: normalizedRmScId,
        scNumber: normalizedScNumber,
        poNumber: normalizedPoNumber,
        productName: normalizedProductName,
        operationName: normalizedOperationName,
        quantity: normalizedQty,
        verificationMode: dto.verificationMode,
        qcMode: v2Enabled ? normalizedQcMode : undefined,
      });
      return this.toResponse(existing);
    }

    if (dto.qcMode === VendorDcQcMode.BOTH) {
      throw new BadRequestException({
        code: 'INVALID_QC_MODE',
        message: 'qcMode BOTH is not supported for new vendor DC requests; use PRODUCTION or RM',
      });
    }

    const vendor = await this.vendorRepo.findOne({
      where: { id: dto.vendorId },
    });
    if (!vendor) {
      throw new BadRequestException({
        code: 'VENDOR_NOT_FOUND',
        message: `Vendor ${dto.vendorId} not found`,
      });
    }

    if (normalizedRmScId) {
      const sc = await this.scRepo.findOne({
        where: { id: normalizedRmScId },
      });
      if (!sc) {
        throw new BadRequestException({
          code: 'SC_NOT_FOUND',
          message: `Sales order component ${normalizedRmScId} not found`,
        });
      }
    }

    try {
      const entity = this.requestRepo.create({
        requestId: dto.requestId,
        status: VendorDcRequestStatus.PENDING,
        verificationMode: dto.verificationMode,
        ...(v2Enabled && normalizedQcMode ? { qcMode: normalizedQcMode } : {}),
        vendorId: dto.vendorId,
        rmScId: normalizedRmScId,
        scNumber: normalizedScNumber,
        poNumber: normalizedPoNumber,
        productName: normalizedProductName,
        operationName: normalizedOperationName,
        quantity: normalizedQty,
        notes: normalizedNotes,
      });
      await this.requestRepo.save(entity);
    } catch (err: any) {
      if (err?.code === '23505') {
        const raced = await this.findWithRelationsByRequestId(dto.requestId);
        if (raced) {
          this.assertPayloadMatches(raced, {
            vendorId: dto.vendorId,
            rmScId: normalizedRmScId,
            scNumber: normalizedScNumber,
            poNumber: normalizedPoNumber,
            productName: normalizedProductName,
            operationName: normalizedOperationName,
            quantity: normalizedQty,
            verificationMode: dto.verificationMode,
            qcMode: v2Enabled ? normalizedQcMode : undefined,
          });
          return this.toResponse(raced);
        }
      }
      throw err;
    }

    const saved = await this.findWithRelationsByRequestId(dto.requestId);
    if (!saved) {
      throw new Error('Vendor DC request not found after creation');
    }
    return this.toResponse(saved);
  }

  async getByRequestId(requestId: string): Promise<VendorDcRequestResponse> {
    const existing = await this.findWithRelationsByRequestId(requestId);
    if (!existing) {
      throw new NotFoundException({
        code: 'REQUEST_NOT_FOUND',
        message: `Vendor DC request ${requestId} not found`,
      });
    }
    return this.toResponse(existing);
  }

  async cancelByRequestId(requestId: string): Promise<VendorDcRequestResponse> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      const existing = await queryRunner.manager
        .getRepository(VendorDcRequest)
        .createQueryBuilder('r')
        .setLock('pessimistic_write')
        .where('r.request_id = :requestId', { requestId })
        .getOne();

      if (!existing) {
        throw new NotFoundException({
          code: 'REQUEST_NOT_FOUND',
          message: `Vendor DC request ${requestId} not found`,
        });
      }

      if (existing.status === VendorDcRequestStatus.DC_RAISED || existing.dcId) {
        throw new ConflictException({
          code: 'DC_ALREADY_RAISED',
          message: `Cannot cancel request ${requestId}: DC ${existing.dcNumber ?? existing.dcId} has already been raised`,
        });
      }

      if (existing.status !== VendorDcRequestStatus.CANCELLED) {
        existing.status = VendorDcRequestStatus.CANCELLED;
        existing.cancelledAt = new Date();
        await queryRunner.manager.getRepository(VendorDcRequest).save(existing);
      }

      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }

    const updated = await this.findWithRelationsByRequestId(requestId);
    if (!updated) {
      throw new NotFoundException({
        code: 'REQUEST_NOT_FOUND',
        message: `Vendor DC request ${requestId} not found`,
      });
    }
    return this.toResponse(updated);
  }

  async linkDcItem(
    requestId: string,
    dto: IntegrationLinkDcItemDto,
  ): Promise<VendorDcRequestResponse> {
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
        throw new NotFoundException({
          code: 'REQUEST_NOT_FOUND',
          message: `Vendor DC request ${requestId} not found`,
        });
      }
      if (request.status === VendorDcRequestStatus.CANCELLED) {
        throw new ConflictException({
          code: 'REQUEST_CANCELLED',
          message: `Cannot link DC item to cancelled request ${requestId}`,
        });
      }

      const item = await queryRunner.manager
        .getRepository(DeliveryChallanItem)
        .createQueryBuilder('item')
        .setLock('pessimistic_write')
        .where('item.id = :id', { id: dto.dcItemId })
        .getOne();

      if (!item) {
        throw new NotFoundException({
          code: 'DC_ITEM_NOT_FOUND',
          message: `DC line item ${dto.dcItemId} not found`,
        });
      }
      if (item.requestId) {
        throw new ConflictException({
          code: 'DC_ITEM_ALREADY_LINKED',
          message: `DC line item ${dto.dcItemId} is already linked to request ${item.requestId}`,
        });
      }

      const dc = await queryRunner.manager
        .getRepository(DeliveryChallan)
        .findOne({ where: { id: item.challanId } });

      if (!dc || dc.type !== DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD) {
        throw new BadRequestException({
          code: 'INVALID_DC_TYPE',
          message: 'Only Type 1 (Production Process Outward) DC lines can be linked',
        });
      }

      if (request.rmScId && item.scId && item.scId !== request.rmScId) {
        throw new ConflictException({
          code: 'SC_MISMATCH',
          message: 'SC mismatch: existing DC line SC must match the Production request SC',
        });
      }

      const itemLabel = item.partName || item.poPartLabel || item.partNumber || '';
      if (!gradesMatchExact(request.productName, itemLabel)) {
        const reqGrade = extractGradeTag(request.productName) ?? 'no grade';
        const itemGrade = extractGradeTag(itemLabel) ?? 'no grade';
        throw new ConflictException({
          code: 'HM_LM_MISMATCH',
          message: `Grade mismatch: request (${reqGrade}) must match DC line (${itemGrade}) exactly`,
        });
      }

      const existingLinked = await queryRunner.manager
        .getRepository(DeliveryChallanItem)
        .find({ where: { requestId: request.requestId } });
      const alreadyLinkedQty = roundDcQty(
        existingLinked.reduce((sum, it) => sum + Number(it.quantityDispatched ?? 0), 0),
      );
      const reqQty = roundDcQty(Number(request.quantity));
      const pendingQty = roundDcQty(Math.max(0, reqQty - alreadyLinkedQty));
      const itemQty = roundDcQty(Number(item.quantityDispatched ?? 0));

      if (itemQty > pendingQty + 0.0001) {
        const excess = roundDcQty(itemQty - pendingQty);
        throw new BadRequestException({
          code: 'QTY_EXCEEDS_REQUEST_PENDING',
          message: `DC line quantity (${itemQty}) exceeds pending request quantity (${pendingQty}). Please split into ${pendingQty} (linked) and ${excess} (separate line).`,
        });
      }

      item.requestId = request.requestId;
      await queryRunner.manager.getRepository(DeliveryChallanItem).save(item);

      request.status = VendorDcRequestStatus.DC_RAISED;
      if (!request.dcId) {
        request.dcId = dc.id;
      }
      if (!request.dcItemId) {
        request.dcItemId = item.id;
      }
      if (!request.dcNumber) {
        request.dcNumber = dc.challanNumber;
      }
      if (!request.dcRaisedAt) {
        request.dcRaisedAt = new Date();
      }
      if (!request.rmScId && item.scId) {
        request.rmScId = item.scId;
      }
      await queryRunner.manager.getRepository(VendorDcRequest).save(request);

      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }

    return this.getByRequestId(requestId);
  }

  async submitQcVerdict(
    requestId: string,
    dto: SubmitQcVerdictDto,
  ): Promise<QcVerdictResponse> {
    let passedQty = 0;
    let rejectedQty = 0;
    const action = dto.action ?? null;

    if (action) {
      const actionQty = Number(dto.quantity ?? (action === QcVerdictAction.PASS ? dto.passedQty : dto.rejectedQty) ?? 0);
      if (!Number.isFinite(actionQty) || actionQty <= 0) {
        throw new BadRequestException(`quantity must be greater than zero for action ${action}`);
      }
      if (action === QcVerdictAction.PASS) {
        passedQty = actionQty;
        rejectedQty = 0;
      } else {
        passedQty = 0;
        rejectedQty = actionQty;
      }
    } else {
      passedQty = Number(dto.passedQty ?? 0);
      rejectedQty = Number(dto.rejectedQty ?? 0);
    }
    const normalizedRemarks = dto.remarks?.trim() || null;

    if (passedQty < 0 || rejectedQty < 0) {
      throw new BadRequestException('passedQty and rejectedQty cannot be negative');
    }
    if (passedQty + rejectedQty <= 0) {
      throw new BadRequestException(
        'Either passedQty or rejectedQty must be greater than zero',
      );
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let committedChallan: DeliveryChallan | null = null;
    let notificationEvent: 'DC_CLOSED' | 'DC_PARTIALLY_RETURNED' | null = null;
    let response: QcVerdictResponse | null = null;

    try {
      const request = await queryRunner.manager
        .getRepository(VendorDcRequest)
        .createQueryBuilder('r')
        .setLock('pessimistic_write')
        .where('r.request_id = :requestId', { requestId })
        .getOne();

      if (!request) {
        throw new NotFoundException({
          code: 'REQUEST_NOT_FOUND',
          message: `Vendor DC request ${requestId} not found`,
        });
      }

      const verdictRepo = queryRunner.manager.getRepository(VendorDcQcVerdict);
      const existingVerdict = await verdictRepo.findOne({
        where: { verdictId: dto.verdictId },
      });
      if (existingVerdict) {
        await this.assertVerdictPayloadMatches(
          queryRunner.manager,
          existingVerdict,
          this.buildIncomingVerdictPayload(requestId, dto, passedQty, rejectedQty, normalizedRemarks),
        );
        const replayLineClosed = await this.computeLineClosedForItem(
          queryRunner.manager,
          request,
          existingVerdict.challanItemId ?? null,
        );
        response = this.toVerdictResponse(existingVerdict, replayLineClosed);
        await queryRunner.commitTransaction();
        return response;
      }

      const v2Enabled = process.env.VENDOR_DC_V2_ENABLED === 'true';
      const hasV2QcMode = Boolean(v2Enabled && request.qcMode);

      if (hasV2QcMode) {
        // qcMode overrides verificationMode and is not blocked by INTEGRATION_QC_VERDICT_ENABLED
        if (request.qcMode === VendorDcQcMode.RM) {
          throw new ConflictException({
            code: 'RM_MODE_REJECTS_VERDICT',
            message: `Request ${requestId} is RM mode and rejects production QC verdicts`,
          });
        }
      } else {
        // Legacy request (qcMode absent) or flag off: preserve exact legacy behavior
        if (process.env.INTEGRATION_QC_VERDICT_ENABLED !== 'true') {
          throw new NotFoundException({
            code: 'FEATURE_DISABLED',
            message: 'Vendor DC QC verdict integration is disabled',
          });
        }
        if (request.verificationMode === VendorDcVerificationMode.DUAL) {
          throw new ConflictException({
            code: 'DUAL_MODE_REJECTS_VERDICT',
            message: `Request ${requestId} is DUAL mode and rejects production QC verdicts`,
          });
        }
      }

      let dcItem: DeliveryChallanItem | null = null;
      if (dto.dcItemId) {
        dcItem = await queryRunner.manager.findOne(DeliveryChallanItem, {
          where: { id: dto.dcItemId, requestId },
        });
        if (!dcItem) {
          // Also allow targeting a new-vendor rework DC item linked via dc_rework_items.request_id
          const candidateItem = await queryRunner.manager.findOne(DeliveryChallanItem, {
            where: { id: dto.dcItemId },
          });
          if (candidateItem) {
            const rwLink = await queryRunner.manager.findOne(DcReworkItem, {
              where: { requestId, reworkDcId: candidateItem.challanId },
            });
            if (rwLink) {
              dcItem = candidateItem;
            }
          }
        }
        if (!dcItem) {
          throw new ConflictException({
            code: 'DC_ITEM_NOT_FOUND',
            message: `Delivery Challan item ${dto.dcItemId} is not linked to request ${requestId}`,
          });
        }
      } else {
        const linkedItems = await queryRunner.manager.find(DeliveryChallanItem, {
          where: { requestId },
          order: { createdAt: 'ASC', id: 'ASC' },
        });
        if (linkedItems.length > 1) {
          throw new ConflictException({
            code: 'DC_ITEM_ID_REQUIRED',
            message: `Request ${requestId} has ${linkedItems.length} linked DC lines; specify dcItemId in verdict request`,
          });
        }
        if (linkedItems.length === 1) {
          dcItem = linkedItems[0];
        } else if (request.dcId && request.dcItemId) {
          dcItem = await queryRunner.manager.findOne(DeliveryChallanItem, {
            where: { id: request.dcItemId, challanId: request.dcId },
          });
        }
      }

      if (!dcItem) {
        if (request.status !== VendorDcRequestStatus.DC_RAISED) {
          throw new ConflictException({
            code: 'DC_NOT_RAISED',
            message: `Request ${requestId} does not have a raised Delivery Challan item`,
          });
        }
        throw new ConflictException({
          code: 'DC_ITEM_NOT_FOUND',
          message: `Linked Delivery Challan item not found for request ${requestId}`,
        });
      }

      const targetChallanId = dcItem.challanId;
      const targetDcItemId = dcItem.id;

      const challan = await queryRunner.manager.findOne(DeliveryChallan, {
        where: { id: targetChallanId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!challan) {
        throw new ConflictException({
          code: 'DC_NOT_FOUND',
          message: `Linked Delivery Challan ${targetChallanId} not found`,
        });
      }

      const pendingQc = Number(dcItem.qcPendingQty || 0);
      if (passedQty + rejectedQty > pendingQc + 0.0001) {
        throw new ConflictException({
          code: 'INSUFFICIENT_QC_PENDING',
          message: `Requested verdict qty (${passedQty + rejectedQty}) exceeds qcPendingQty (${pendingQc})`,
        });
      }

      let suggestedVendorId: string | null = null;
      let suggestedVendorName: string | null = null;
      if (action === QcVerdictAction.REWORK && dto.rmVendorId) {
        const chosenVendor = await queryRunner.manager.getRepository(Vendor).findOne({
          where: { id: dto.rmVendorId, isActive: true },
        });
        if (!chosenVendor) {
          throw new BadRequestException({
            code: 'VENDOR_NOT_FOUND',
            message: `Rework vendor ${dto.rmVendorId} not found or inactive`,
          });
        }
        suggestedVendorId = chosenVendor.id;
        suggestedVendorName = chosenVendor.name;
      }

      const inspectResult = await this.deliveryChallanService.qcInspectChallanInTransaction(
        queryRunner.manager,
        targetChallanId,
        {
          remarks: normalizedRemarks ?? undefined,
          items: [
            {
              itemId: targetDcItemId,
              passedQty,
              rejectedQty,
              qcRemarks: normalizedRemarks ?? undefined,
            },
          ],
        },
        null,
        {
          source: 'integration',
          reworkRef: hasV2QcMode ? (dto.reworkRef ?? null) : null,
          parentReworkRef: hasV2QcMode ? (dto.parentReworkRef ?? null) : null,
          action,
          suggestedVendorId,
          suggestedVendorName,
        },
      );

      const updatedItem = inspectResult.challan.items.find(
        (i) => i.id === targetDcItemId,
      );
      if (!updatedItem) {
        throw new Error(`Linked DC item ${targetDcItemId} missing after QC inspection`);
      }

      const snapshotPending = this.roundQty(Number(updatedItem.qcPendingQty || 0));
      const snapshotPassed = this.roundQty(Number(updatedItem.qcPassedQty || 0));
      const snapshotRejected = this.roundQty(Number(updatedItem.qcRejectedQty || 0));
      const snapshotStatus = inspectResult.challan.status;

      const verdictEntity = verdictRepo.create({
        verdictId: dto.verdictId,
        requestId,
        challanId: targetChallanId,
        challanItemId: targetDcItemId,
        passedQty,
        rejectedQty,
        remarks: normalizedRemarks,
        resultQcPendingQty: snapshotPending,
        resultQcPassedQty: snapshotPassed,
        resultQcRejectedQty: snapshotRejected,
        resultDcStatus: snapshotStatus,
        action,
        ...(hasV2QcMode
          ? {
              qcMode: dto.qcMode ?? request.qcMode ?? null,
              isFinal: dto.isFinal ?? null,
              reworkRef: dto.reworkRef ?? null,
              parentReworkRef: dto.parentReworkRef ?? null,
            }
          : {}),
      });
      await verdictRepo.save(verdictEntity);

      committedChallan = inspectResult.challan;
      notificationEvent = inspectResult.notificationEvent;
      const committedLineClosed = await this.computeLineClosedForItem(
        queryRunner.manager,
        request,
        targetDcItemId,
        updatedItem,
      );
      response = this.toVerdictResponse(verdictEntity, committedLineClosed);

      await queryRunner.commitTransaction();
    } catch (err: any) {
      await queryRunner.rollbackTransaction();
      if (err?.code === '23505') {
        const raced = await this.dataSource
          .getRepository(VendorDcQcVerdict)
          .findOne({ where: { verdictId: dto.verdictId } });
        if (raced) {
          await this.assertVerdictPayloadMatches(
            this.dataSource,
            raced,
            this.buildIncomingVerdictPayload(requestId, dto, passedQty, rejectedQty, normalizedRemarks),
          );
          const racedReq = await this.requestRepo.findOne({ where: { requestId } });
          const racedLineClosed = racedReq
            ? await this.computeLineClosedForItem(this.dataSource, racedReq, raced.challanItemId ?? null)
            : null;
          return this.toVerdictResponse(raced, racedLineClosed);
        }
      }
      throw err;
    } finally {
      await queryRunner.release();
    }

    if (committedChallan && notificationEvent) {
      this.deliveryChallanService.notifyChallanEvent(
        notificationEvent,
        committedChallan,
        undefined,
      );
    }

    return response!;
  }

  private async findWithRelationsByRequestId(
    requestId: string,
  ): Promise<VendorDcRequest | null> {
    return this.requestRepo.findOne({
      where: { requestId },
      relations: {
        vendor: true,
        dc: true,
        dcItem: true,
      },
    });
  }

  private buildIncomingVerdictPayload(
    requestId: string,
    dto: SubmitQcVerdictDto,
    passedQty: number,
    rejectedQty: number,
    remarks: string | null,
  ) {
    return {
      requestId,
      dcItemId: dto.dcItemId ?? null,
      action: dto.action ?? null,
      quantity: dto.quantity !== undefined && dto.quantity !== null ? Number(dto.quantity) : null,
      rmVendorId: dto.rmVendorId ?? null,
      passedQty,
      rejectedQty,
      remarks,
      qcMode: dto.qcMode ?? null,
      isFinal: dto.isFinal ?? null,
      reworkRef: dto.reworkRef ?? null,
      parentReworkRef: dto.parentReworkRef ?? null,
    };
  }

  private async assertVerdictPayloadMatches(
    repoSource: { getRepository: DataSource['getRepository'] },
    existing: VendorDcQcVerdict,
    incoming: {
      requestId: string;
      dcItemId: string | null;
      action: QcVerdictAction | null;
      quantity: number | null;
      rmVendorId: string | null;
      passedQty: number;
      rejectedQty: number;
      remarks: string | null;
      qcMode: VendorDcQcMode | null;
      isFinal: boolean | null;
      reworkRef: string | null;
      parentReworkRef: string | null;
    },
  ): Promise<void> {
    const existingPassed = Number(existing.passedQty);
    const existingRejected = Number(existing.rejectedQty);
    const existingTotal = existingPassed + existingRejected;

    const passedMatch = Math.abs(existingPassed - incoming.passedQty) < 0.0001;
    const rejectedMatch = Math.abs(existingRejected - incoming.rejectedQty) < 0.0001;
    const quantityMatch =
      incoming.quantity === null || Math.abs(existingTotal - incoming.quantity) < 0.0001;
    const dcItemMatch =
      incoming.dcItemId === null || (existing.challanItemId ?? null) === incoming.dcItemId;
    const actionMatch = (existing.action ?? null) === incoming.action;
    const qcModeMatch = (existing.qcMode ?? null) === incoming.qcMode;
    const isFinalMatch = (existing.isFinal ?? null) === incoming.isFinal;
    const reworkRefMatch = (existing.reworkRef ?? null) === incoming.reworkRef;
    const parentReworkRefMatch = (existing.parentReworkRef ?? null) === incoming.parentReworkRef;
    const remarksMatch = (existing.remarks?.trim() || null) === incoming.remarks;

    let rmVendorMatch = true;
    const shouldCheckRmVendor =
      incoming.rmVendorId !== null || existing.action === QcVerdictAction.REWORK;
    if (shouldCheckRmVendor) {
      let existingSuggestedVendorId: string | null = null;
      if (
        existing.action === QcVerdictAction.REWORK &&
        existing.reworkRef &&
        typeof repoSource?.getRepository === 'function'
      ) {
        const rwRepo = repoSource.getRepository(DcReworkItem);
        if (rwRepo && typeof rwRepo.findOne === 'function') {
          const rwRow = await rwRepo.findOne({
            where: { reworkRef: existing.reworkRef },
          });
          existingSuggestedVendorId = rwRow?.suggestedVendorId ?? null;
        }
      }
      rmVendorMatch = (existingSuggestedVendorId ?? null) === incoming.rmVendorId;
    }

    const same =
      existing.requestId === incoming.requestId &&
      dcItemMatch &&
      actionMatch &&
      quantityMatch &&
      rmVendorMatch &&
      passedMatch &&
      rejectedMatch &&
      remarksMatch &&
      qcModeMatch &&
      isFinalMatch &&
      reworkRefMatch &&
      parentReworkRefMatch;

    if (!same) {
      throw new ConflictException({
        code: 'VERDICT_PAYLOAD_MISMATCH',
        message: `Verdict ${existing.verdictId} already exists with different payload`,
      });
    }
  }

  private toVerdictResponse(
    v: VendorDcQcVerdict,
    dcLineClosed: boolean | null = null,
  ): QcVerdictResponse {
    return {
      verdictId: v.verdictId,
      requestId: v.requestId,
      dcItemId: v.challanItemId ?? null,
      ...(v.action ? { action: v.action } : {}),
      qcPendingQty: this.roundQty(Number(v.resultQcPendingQty)),
      qcPassedQty: this.roundQty(Number(v.resultQcPassedQty)),
      qcRejectedQty: this.roundQty(Number(v.resultQcRejectedQty)),
      dcStatus: v.resultDcStatus,
      dcLineClosed,
    };
  }

  private computeCycleMetrics(rw: DcReworkItem) {
    const isDistinctReworkDc = Boolean(
      rw.reworkDc && rw.reworkDcId && rw.reworkDcId !== rw.sourceDcId,
    );
    const rwItems = isDistinctReworkDc ? (rw.reworkDc?.items ?? []) : [];
    const rwPending = isDistinctReworkDc
      ? this.roundQty(rwItems.reduce((sum, it) => sum + Number(it.qcPendingQty ?? 0), 0))
      : this.roundQty(Number(rw.cycleQcPendingQty ?? 0));
    const rwPassed = isDistinctReworkDc
      ? this.roundQty(rwItems.reduce((sum, it) => sum + Number(it.qcPassedQty ?? 0), 0))
      : this.roundQty(Number(rw.cycleQcPassedQty ?? 0));
    const rwRejected = isDistinctReworkDc
      ? this.roundQty(rwItems.reduce((sum, it) => sum + Number(it.qcRejectedQty ?? 0), 0))
      : this.roundQty(Number(rw.cycleQcRejectedQty ?? 0));
    const rwTotalReturned = isDistinctReworkDc
      ? this.roundQty(rwPending + rwPassed + rwRejected)
      : this.roundQty(Number(rw.cycleReturnedQty ?? rwPending + rwPassed + rwRejected));
    const cycleQty = this.roundQty(Number(rw.rejectedQty ?? 0));
    return { rwPending, rwPassed, rwRejected, rwTotalReturned, cycleQty };
  }

  private deriveReworkCycleStatus(rw: DcReworkItem): {
    cycleStatus: string;
    rwPending: number;
    rwPassed: number;
    rwRejected: number;
    rwTotalReturned: number;
    cycleQty: number;
  } {
    const { rwPending, rwPassed, rwRejected, rwTotalReturned, cycleQty } =
      this.computeCycleMetrics(rw);
    let cycleStatus: string = rw.reworkStatus;
    if (rw.reworkStatus === ReworkItemStatus.RE_DISPATCHED) {
      if (rwPending > 0.0001) {
        cycleStatus = 'QC_PENDING';
      } else if (rwPassed + rwRejected >= cycleQty - 0.0001 && cycleQty > 0) {
        cycleStatus = rwRejected > 0.0001 ? 'FAILED_REWORK' : 'PASSED';
      } else if (rwTotalReturned > 0.0001) {
        cycleStatus = 'PARTIALLY_RETURNED';
      }
    }
    return { cycleStatus, rwPending, rwPassed, rwRejected, rwTotalReturned, cycleQty };
  }

  /**
   * Contract Section 7.2:
   * dcLineClosed is true ONLY when ALL hold:
   * 1. actualReceivedQty >= line.quantity (adminClosedQty never counts)
   * 2. qcPendingQty === 0
   * 3. Every rework cycle on that line is in { PASSED, MARKED_OKAY, CLOSED_NO_REWORK },
   *    OR is FAILED_REWORK with a later chained cycle (parentReworkRef) that satisfies this rule.
   */
  private evaluateDcLineClosed(
    lineQty: number,
    actualReceivedQty: number,
    qcPendingQty: number,
    lineReworks: DcReworkItem[],
  ): boolean {
    if (actualReceivedQty < lineQty - 0.0001) return false;
    if (qcPendingQty > 0.0001) return false;
    if (lineReworks.length === 0) return true;

    const statusByRw = new Map<DcReworkItem, string>();
    const childrenByParentRef = new Map<string, DcReworkItem[]>();
    for (const rw of lineReworks) {
      statusByRw.set(rw, this.deriveReworkCycleStatus(rw).cycleStatus);
      if (rw.parentReworkRef) {
        const list = childrenByParentRef.get(rw.parentReworkRef) ?? [];
        list.push(rw);
        childrenByParentRef.set(rw.parentReworkRef, list);
      }
    }

    const isCycleSettled = (rw: DcReworkItem, visited = new Set<DcReworkItem>()): boolean => {
      if (visited.has(rw)) return false;
      visited.add(rw);
      const st = statusByRw.get(rw) ?? '';
      if (st === 'PASSED' || st === 'MARKED_OKAY' || st === 'CLOSED_NO_REWORK') {
        return true;
      }
      if (st === 'FAILED_REWORK' && rw.reworkRef) {
        const children = childrenByParentRef.get(rw.reworkRef) ?? [];
        return children.length > 0 && children.every((child) => isCycleSettled(child, visited));
      }
      return false;
    };

    return lineReworks.every((rw) => isCycleSettled(rw));
  }

  private async computeLineClosedForItem(
    repoSource: { getRepository: DataSource['getRepository'] },
    request: VendorDcRequest,
    dcItemId: string | null,
    itemSnapshot?: DeliveryChallanItem | null,
  ): Promise<boolean | null> {
    if (!request.qcMode || !dcItemId) return null;
    if (typeof repoSource?.getRepository !== 'function') return null;

    let item = itemSnapshot ?? null;
    if (!item) {
      const itemRepo = repoSource.getRepository(DeliveryChallanItem);
      if (itemRepo && typeof itemRepo.findOne === 'function') {
        item = await itemRepo.findOne({ where: { id: dcItemId } });
      }
    }
    if (!item) return null;

    let allReworks: DcReworkItem[] = [];
    const rwRepo = repoSource.getRepository(DcReworkItem);
    if (rwRepo && typeof rwRepo.find === 'function') {
      allReworks = await rwRepo.find({
        where: { requestId: request.requestId },
        relations: { reworkDc: { vendor: true, items: true } },
        order: { createdAt: 'ASC' },
      });
    }
    const lineReworks = allReworks.filter(
      (rw) => !rw.sourceDcItemId || rw.sourceDcItemId === dcItemId,
    );
    return this.evaluateDcLineClosed(
      this.roundQty(Number(item.quantityDispatched ?? 0)),
      this.roundQty(Number(item.actualReceivedQty ?? 0)),
      this.roundQty(Number(item.qcPendingQty ?? 0)),
      lineReworks,
    );
  }

  private roundQty(n: number): number {
    return Number(n.toFixed(3));
  }

  private assertPayloadMatches(
    existing: VendorDcRequest,
    incoming: {
      vendorId: string;
      rmScId: string | null;
      scNumber: string;
      poNumber: string | null;
      productName: string;
      operationName: string;
      quantity: number;
      verificationMode: VendorDcVerificationMode;
      qcMode?: VendorDcQcMode | null;
    },
  ): void {
    const qtyMatch = Math.abs(Number(existing.quantity) - incoming.quantity) < 0.0001;
    const scMatch =
      existing.rmScId === incoming.rmScId ||
      (existing.status === VendorDcRequestStatus.DC_RAISED && incoming.rmScId === null);
    const qcModeMatch =
      incoming.qcMode === undefined || (existing.qcMode ?? null) === (incoming.qcMode ?? null);
    const same =
      existing.vendorId === incoming.vendorId &&
      scMatch &&
      existing.scNumber.trim() === incoming.scNumber &&
      (existing.poNumber?.trim() || null) === incoming.poNumber &&
      existing.productName.trim() === incoming.productName &&
      existing.operationName.trim() === incoming.operationName &&
      qtyMatch &&
      existing.verificationMode === incoming.verificationMode &&
      qcModeMatch;

    if (!same) {
      throw new ConflictException({
        code: 'REQUEST_PAYLOAD_MISMATCH',
        message: `Request ${existing.requestId} already exists with different payload`,
      });
    }
  }

  private async toResponse(r: VendorDcRequest): Promise<VendorDcRequestResponse> {
    const linkedItems = await this.dataSource
      .getRepository(DeliveryChallanItem)
      .find({
        where: { requestId: r.requestId },
        relations: {
          challan: {
            vendor: true,
          },
        },
        order: { createdAt: 'ASC', id: 'ASC' },
      });

    const dcLines: DcLineSummary[] = linkedItems
      .filter((it) => Boolean(it.challan))
      .map((it) => {
        const linePending = this.roundQty(Number(it.qcPendingQty ?? 0));
        const linePassed = this.roundQty(Number(it.qcPassedQty ?? 0));
        const lineRejected = this.roundQty(Number(it.qcRejectedQty ?? 0));
        return {
          dcId: it.challanId,
          dcNumber: it.challan.challanNumber,
          dcItemId: it.id,
          vendorId: it.challan.vendorId,
          vendorName: it.challan.vendor?.name ?? '',
          setHalf: extractGradeTag(it.partName || it.poPartLabel || it.partNumber || ''),
          quantity: this.roundQty(Number(it.quantityDispatched ?? 0)),
          dcStatus: it.challan.status,
          returnedQty: this.roundQty(linePending + linePassed + lineRejected),
          actualReceivedQty: this.roundQty(Number(it.actualReceivedQty ?? 0)),
          qcPendingQty: linePending,
          qcPassedQty: linePassed,
          qcRejectedQty: lineRejected,
          adminClosed: Boolean(it.adminClosed),
          adminClosedQty:
            it.adminClosedQty !== null && it.adminClosedQty !== undefined
              ? this.roundQty(Number(it.adminClosedQty))
              : null,
          adminClosedAt: it.adminClosedAt
            ? new Date(it.adminClosedAt).toISOString()
            : null,
          adminClosedBy: it.adminClosedBy ?? null,
          adminCloseReason: it.adminCloseReason ?? null,
        };
      });

    const raisedQty = this.roundQty(
      dcLines.reduce((sum, l) => sum + Number(l.quantity), 0),
    );
    const pendingQty = this.roundQty(Math.max(0, Number(r.quantity) - raisedQty));
    const hasAnyLine = dcLines.length > 0;
    const hasLegacyDcItem = Boolean(r.dc && r.dcItem);
    const hasDcItem = hasAnyLine || hasLegacyDcItem;

    const qcPendingQty = hasAnyLine
      ? this.roundQty(dcLines.reduce((sum, l) => sum + l.qcPendingQty, 0))
      : hasLegacyDcItem
        ? this.roundQty(Number(r.dcItem!.qcPendingQty ?? 0))
        : null;
    const qcPassedQty = hasAnyLine
      ? this.roundQty(dcLines.reduce((sum, l) => sum + l.qcPassedQty, 0))
      : hasLegacyDcItem
        ? this.roundQty(Number(r.dcItem!.qcPassedQty ?? 0))
        : null;
    const qcRejectedQty = hasAnyLine
      ? this.roundQty(dcLines.reduce((sum, l) => sum + l.qcRejectedQty, 0))
      : hasLegacyDcItem
        ? this.roundQty(Number(r.dcItem!.qcRejectedQty ?? 0))
        : null;
    const totalReturnedQty = hasDcItem
      ? this.roundQty((qcPendingQty ?? 0) + (qcPassedQty ?? 0) + (qcRejectedQty ?? 0))
      : null;
    const actualReceivedQty = hasAnyLine
      ? this.roundQty(
          linkedItems.reduce((sum, it) => sum + Number(it.actualReceivedQty ?? 0), 0),
        )
      : hasLegacyDcItem
        ? this.roundQty(Number(r.dcItem!.actualReceivedQty ?? 0))
        : null;

    const effectiveStatus = hasAnyLine
      ? VendorDcRequestStatus.DC_RAISED
      : r.status;
    const primaryLine = dcLines[0] ?? null;

    const base: VendorDcRequestResponse = {
      requestId: r.requestId,
      status: effectiveStatus,
      verificationMode: r.verificationMode,
      vendorId: r.vendorId,
      vendorName: r.vendor?.name ?? '',
      rmScId: r.rmScId ?? null,
      scNumber: r.scNumber,
      poNumber: r.poNumber ?? null,
      productName: r.productName,
      operationName: r.operationName,
      quantity: Number(r.quantity),
      pendingQty,
      dcLines,
      notes: r.notes ?? null,
      dcId: r.dcId ?? primaryLine?.dcId ?? null,
      dcNumber: r.dcNumber ?? r.dc?.challanNumber ?? primaryLine?.dcNumber ?? null,
      dcItemId: r.dcItemId ?? primaryLine?.dcItemId ?? null,
      dcStatus: r.dc?.status ?? primaryLine?.dcStatus ?? null,
      totalReturnedQty,
      qcPendingQty,
      qcPassedQty,
      qcRejectedQty,
      actualReceivedQty,
      createdAt: r.createdAt.toISOString(),
      dcRaisedAt: r.dcRaisedAt ? r.dcRaisedAt.toISOString() : null,
      cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
    };

    if (process.env.VENDOR_DC_V2_ENABLED !== 'true') {
      return base;
    }

    // Build rmVerdictRecord (BOTH mode record-only display)
    const rmVerdictRecord: RmVerdictRecordResponse | null = r.rmVerdictRecordedAt
      ? {
          passedQty: this.roundQty(Number(r.rmVerdictPassedQty ?? 0)),
          rejectedQty: this.roundQty(Number(r.rmVerdictRejectedQty ?? 0)),
          remarks: r.rmVerdictRemarks ?? null,
          recordedAt: r.rmVerdictRecordedAt.toISOString(),
        }
      : null;

    // Build reworkCycles[] from dc_rework_items linked to this request
    const reworkItems = await this.dataSource.getRepository(DcReworkItem).find({
      where: { requestId: r.requestId },
      relations: {
        reworkDc: {
          vendor: true,
          items: true,
        },
      },
      order: { createdAt: 'ASC' },
    });

    const reworkCycles: ReworkCycleResponse[] = reworkItems
      .filter((rw) => Boolean(rw.reworkRef))
      .map((rw) => {
        const { cycleStatus, rwPending, rwPassed, rwRejected, rwTotalReturned, cycleQty } =
          this.deriveReworkCycleStatus(rw);

        const actualVendorId =
          rw.reworkDc?.vendorId ??
          (rw.reworkStatus === ReworkItemStatus.RE_DISPATCHED ? rw.originalVendorId : null);
        const actualVendorName =
          rw.reworkDc?.vendor?.name ??
          (rw.reworkStatus === ReworkItemStatus.RE_DISPATCHED ? rw.originalVendorName : null);
        const vendorChanged = Boolean(
          rw.suggestedVendorId &&
            actualVendorId &&
            rw.suggestedVendorId !== actualVendorId,
        );

        return {
          reworkRef: rw.reworkRef!,
          parentReworkRef: rw.parentReworkRef ?? null,
          rmReworkItemId: rw.id,
          status: cycleStatus,
          quantity: cycleQty,
          reworkDcId: rw.reworkDcId ?? null,
          reworkDcNumber: rw.reworkDcNumber ?? rw.reworkDc?.challanNumber ?? null,
          reworkVendorId: actualVendorId,
          reworkVendorName: actualVendorName,
          suggestedVendorId: rw.suggestedVendorId ?? null,
          suggestedVendorName: rw.suggestedVendorName ?? null,
          vendorChanged,
          dispatchedAt: rw.reworkDc?.dispatchDate
            ? new Date(rw.reworkDc.dispatchDate).toISOString()
            : rw.reworkStatus === ReworkItemStatus.RE_DISPATCHED
              ? rw.updatedAt.toISOString()
              : null,
          totalReturnedQty: rwTotalReturned,
          qcPendingQty: rwPending,
          qcPassedQty: rwPassed,
          qcRejectedQty: rwRejected,
        };
      });

    // Compute dcLineClosed per dcLines[] entry AND request summary per Contract Section 7.2
    let dcLineClosed: boolean | null = null;
    if (r.qcMode && hasDcItem) {
      if (dcLines.length > 0) {
        for (const line of dcLines) {
          const lineReworks = reworkItems.filter((rw) =>
            rw.sourceDcItemId ? rw.sourceDcItemId === line.dcItemId : dcLines.length === 1,
          );
          line.dcLineClosed = this.evaluateDcLineClosed(
            line.quantity,
            line.actualReceivedQty,
            line.qcPendingQty,
            lineReworks,
          );
        }
        dcLineClosed = pendingQty <= 0.0001 && dcLines.every((l) => l.dcLineClosed === true);
      } else if (hasLegacyDcItem) {
        dcLineClosed = this.evaluateDcLineClosed(
          Number(r.quantity),
          actualReceivedQty ?? 0,
          qcPendingQty ?? 0,
          reworkItems,
        );
      }
    }

    return {
      ...base,
      qcMode: r.qcMode ?? null,
      dcLineClosed,
      rmVerdictRecord,
      reworkCycles,
    };
  }
}
