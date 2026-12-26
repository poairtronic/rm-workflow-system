import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { SalesOrderComponent, ScStatus } from '../sc/entities/sc.entity.js';
import { PurchaseOrder } from '../po/entities/po.entity.js';
import { RmRequest } from '../rm/entities/rm-request.entity.js';
import { MaterialIssue, MaterialIssueType } from '../material-issue/entities/material-issue.entity.js';
import { MaterialReceipt } from '../production/entities/production-receipt.entity.js';
import { MaterialConsumption } from '../production/entities/material-consumption.entity.js';
import { MaterialReturn, ReturnStatus } from '../production/entities/material-return.entity.js';
import { AdditionalMaterialRequest } from '../additional-request/entities/additional-request.entity.js';
import { StockTransaction, TransactionType } from '../inventory/entities/stock-transaction.entity.js';
import { Product } from '../inventory/entities/product.entity.js';
import { StockBalance } from '../inventory/entities/stock-balance.entity.js';
import { DeliveryChallan, DeliveryChallanStatus } from '../delivery-challan/entities/delivery-challan.entity.js';
import { DcMovement } from '../delivery-challan/entities/dc-movement.entity.js';
import { DcReworkItem } from '../delivery-challan/entities/dc-rework-item.entity.js';
import { ProductionProcess } from '../production-process/entities/production-process.entity.js';
import { Vendor } from '../vendor/entities/vendor.entity.js';
import { VendorSla } from '../vendor/entities/vendor-sla.entity.js';
import { GeneralIssue, GeneralIssueStatus } from '../general-issue/entities/general-issue.entity.js';
import { QuantityCalculator } from '../common/utils/quantity-calculator.js';
import { formatDateOnly } from '../common/utils/date-only.js';
import {
  FinalRmUsageResponseDto,
  FinalRmUsageSummary,
  RmUsageItemBreakdown,
} from './dto/final-rm-usage.dto.js';
import {
  RmLifecycleCategory,
  RmLifecycleFilterDto,
  RmLifecycleSummaryResponseDto,
  RmLifecycleItemDto,
  RmLifecycleCountsDto,
  RmLifecycleTotalsDto,
  RmReconciliationQueueFilterDto,
  RmReconciliationQueueResponseDto,
  RmReconciliationQueueItemDto,
  ReconciliationReason,
  PendingReturnDetailDto,
} from './dto/rm-lifecycle.dto.js';
import {
  ConsolidatedScTraceabilityDto,
  ConsolidatedScMetaDto,
  ConsolidatedPoDto,
  ConsolidatedRmRequestDto,
  ConsolidatedRmItemDto,
  ConsolidatedIssueDto,
  ConsolidatedReceiptDto,
  ConsolidatedConsumptionDto,
  ConsolidatedReturnDto,
  ConsolidatedAdditionalRequestDto,
  ConsolidatedInventoryTransactionDto,
  ConsolidatedProcessStepDto,
  ConsolidatedDeliveryChallanDto,
  ConsolidatedDcMovementDto,
  ConsolidatedReworkEntryDto,
  ConsolidatedVendorDto,
} from './dto/consolidated-sc-traceability.dto.js';
import {
  ConsolidatedPoTraceabilityDto,
  PoChildComponentNodeDto,
} from './dto/consolidated-po-traceability.dto.js';
import {
  VendorTraceabilityResponseDto,
  VendorTraceabilitySummaryDto,
  VendorDcItemDto,
  VendorChallanBreakdownDto,
  VendorItemInCustodyDto,
  VendorAssociatedProcessDto,
  VendorPerformanceAnalyticsResponseDto,
  VendorPerformanceAnalyticsSummaryDto,
  VendorDcAgeingDistributionDto,
  VendorPerformanceRankingItemDto,
} from './dto/vendor-traceability.dto.js';
import {
  ProcessOutwardAnalyticsResponseDto,
  ProcessOutwardItemDto,
  ItemOutwardAnalyticsResponseDto,
  ItemOutwardItemDto,
  RmConsumptionFilterDto,
  RmConsumptionAnalyticsResponseDto,
  RmConsumptionGroupDto,
  InventoryMslFilterDto,
  InventoryMslStatusResponseDto,
  InventoryMslItemDto,
  MslStockFilterStatus,
} from './dto/enterprise-analytics.dto.js';

@Injectable()
export class TraceabilityService {
  constructor(
    @InjectRepository(SalesOrderComponent)
    private readonly scRepo: Repository<SalesOrderComponent>,
    @InjectRepository(PurchaseOrder)
    private readonly poRepo: Repository<PurchaseOrder>,
    @InjectRepository(RmRequest)
    private readonly rmReqRepo: Repository<RmRequest>,
    @InjectRepository(MaterialIssue)
    private readonly materialIssueRepo: Repository<MaterialIssue>,
    @InjectRepository(MaterialReceipt)
    private readonly materialReceiptRepo: Repository<MaterialReceipt>,
    @InjectRepository(MaterialConsumption)
    private readonly consumptionRepo: Repository<MaterialConsumption>,
    @InjectRepository(MaterialReturn)
    private readonly returnRepo: Repository<MaterialReturn>,
    @InjectRepository(AdditionalMaterialRequest)
    private readonly additionalRequestRepo: Repository<AdditionalMaterialRequest>,
    @InjectRepository(StockTransaction)
    private readonly stockTransactionRepo: Repository<StockTransaction>,
    @InjectRepository(DeliveryChallan)
    private readonly deliveryChallanRepo: Repository<DeliveryChallan>,
    @InjectRepository(ProductionProcess)
    private readonly processRepo: Repository<ProductionProcess>,
    @InjectRepository(Vendor)
    private readonly vendorRepo: Repository<Vendor>,
    @InjectRepository(VendorSla)
    private readonly vendorSlaRepo: Repository<VendorSla>,
    @InjectRepository(GeneralIssue)
    private readonly generalIssueRepo: Repository<GeneralIssue>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(StockBalance)
    private readonly stockBalanceRepo: Repository<StockBalance>,
    @InjectRepository(DcMovement)
    private readonly dcMovementRepo: Repository<DcMovement>,
    @InjectRepository(DcReworkItem)
    private readonly reworkRepo: Repository<DcReworkItem>,
  ) {}

  /**
   * Helper to categorize raw material lifecycle state for an SC.
   */
  classifyLifecycle(status: ScStatus): RmLifecycleCategory {
    if (status === ScStatus.CLOSED) {
      return RmLifecycleCategory.CLOSED;
    }
    if (status === ScStatus.COMPLETED) {
      return RmLifecycleCategory.COMPLETED;
    }
    return RmLifecycleCategory.OPEN;
  }

  /**
   * Helper to compute core material metrics for a given SC.
   */
  private computeScMetrics(sc: SalesOrderComponent, extraGeneralIssueQty: number = 0) {
    let originalRm = 0;
    (sc.rmItems || []).forEach((item) => {
      originalRm += Number(item.quantity) || 0;
    });
    originalRm = QuantityCalculator.roundDecimal(originalRm);

    let initialIssued = 0;
    let additionalIssued = 0;
    (sc.materialIssues || []).forEach((issue) => {
      (issue.items || []).forEach((item) => {
        const qty = Number(item.quantityIssued) || 0;
        if (issue.issueType === MaterialIssueType.INITIAL_ISSUE) {
          initialIssued += qty;
        } else if (issue.issueType === MaterialIssueType.ADDITIONAL_ISSUE) {
          additionalIssued += qty;
        }
      });
    });
    additionalIssued = QuantityCalculator.roundDecimal(additionalIssued + extraGeneralIssueQty);
    initialIssued = QuantityCalculator.roundDecimal(initialIssued);
    const totalIssued = QuantityCalculator.roundDecimal(initialIssued + additionalIssued);

    let totalConsumed = 0;
    (sc.materialConsumptions || []).forEach((c) => {
      totalConsumed += Number(c.consumedQuantity) || 0;
    });
    totalConsumed = QuantityCalculator.roundDecimal(totalConsumed);

    let totalReturned = 0;
    let pendingReturn = 0;
    const pendingReturnsList: PendingReturnDetailDto[] = [];

    (sc.materialReturns || []).forEach((ret) => {
      let retQty = 0;
      (ret.items || []).forEach((item) => {
        retQty += Number(item.quantityReturned) || 0;
      });
      retQty = QuantityCalculator.roundDecimal(retQty);

      if (ret.status === ReturnStatus.ACKNOWLEDGED) {
        totalReturned += retQty;
      } else if (ret.status === ReturnStatus.PENDING_STORE_ACK) {
        pendingReturn += retQty;
        pendingReturnsList.push({
          returnId: ret.id,
          quantity: retQty,
          returnedAt: ret.returnedAt ? new Date(ret.returnedAt).toISOString() : new Date().toISOString(),
          returnedBy: ret.returnedBy?.name || ret.returnedById,
          remarks: ret.remarks,
        });
      }
    });
    totalReturned = QuantityCalculator.roundDecimal(totalReturned);
    pendingReturn = QuantityCalculator.roundDecimal(pendingReturn);

    const outstandingQuantity = QuantityCalculator.roundDecimal(
      Math.max(0, totalIssued - totalConsumed - totalReturned),
    );

    const variance = QuantityCalculator.roundDecimal(
      totalIssued - totalConsumed - totalReturned,
    );
    const isZeroLossVerified = Math.abs(variance) < 0.001;

    const reconciliationReasons: string[] = [];
    if (pendingReturn > 0) {
      reconciliationReasons.push(ReconciliationReason.PENDING_STORE_ACK_RETURN);
    }
    if (!isZeroLossVerified) {
      reconciliationReasons.push(ReconciliationReason.VARIANCE_DISCREPANCY);
    }
    if (sc.status === ScStatus.COMPLETED) {
      reconciliationReasons.push(ReconciliationReason.AWAITING_FINAL_CLOSURE);
    }

    const isPendingReconciliation = reconciliationReasons.length > 0;
    const lifecycleCategory = this.classifyLifecycle(sc.status);

    return {
      originalRm,
      initialIssued,
      additionalIssued,
      totalIssued,
      totalConsumed,
      totalReturned,
      pendingReturn,
      outstandingQuantity,
      variance,
      isZeroLossVerified,
      isPendingReconciliation,
      reconciliationReasons,
      pendingReturnsList,
      lifecycleCategory,
    };
  }

  /**
   * Phase 20.1 — Computes authoritative Final Raw Material (RM) Usage for a Sales Order Component (SC).
   */
  async getFinalRmUsage(scId: string): Promise<FinalRmUsageResponseDto> {
    const sc = await this.scRepo.findOne({
      where: { id: scId },
      relations: {
        rmItems: true,
        materialIssues: { items: true },
        materialConsumptions: true,
        materialReturns: { items: true },
      },
    });

    if (!sc) {
      throw new NotFoundException(`Sales Order Component with ID "${scId}" not found`);
    }

    const generalIssues = await this.generalIssueRepo.find({
      where: { scId, status: GeneralIssueStatus.ISSUED },
      relations: { items: true },
    });

    const issueIds = (sc.materialIssues || []).map((i) => i.id);
    let receipts: MaterialReceipt[] = [];
    if (issueIds.length > 0) {
      receipts = await this.materialReceiptRepo.find({
        where: { materialIssueId: In(issueIds) },
        relations: { items: true },
      });
    }

    let scGeneralIssueExtra = 0;
    generalIssues.forEach((gi) => {
      (gi.items || []).forEach((item) => {
        scGeneralIssueExtra += Number(item.quantityIssued) || 0;
      });
    });
    scGeneralIssueExtra = QuantityCalculator.roundDecimal(scGeneralIssueExtra);

    const itemsBreakdown: RmUsageItemBreakdown[] = (sc.rmItems || []).map((rmItem) => {
      const originalRequested = QuantityCalculator.roundDecimal(Number(rmItem.quantity) || 0);

      let initialIssued = 0;
      (sc.materialIssues || []).forEach((issue) => {
        if (issue.issueType === MaterialIssueType.INITIAL_ISSUE) {
          (issue.items || []).forEach((item) => {
            if (item.rmItemId === rmItem.id) {
              initialIssued += Number(item.quantityIssued) || 0;
            }
          });
        }
      });
      initialIssued = QuantityCalculator.roundDecimal(initialIssued);

      let additionalIssued = 0;
      (sc.materialIssues || []).forEach((issue) => {
        if (issue.issueType === MaterialIssueType.ADDITIONAL_ISSUE) {
          (issue.items || []).forEach((item) => {
            if (item.rmItemId === rmItem.id) {
              additionalIssued += Number(item.quantityIssued) || 0;
            }
          });
        }
      });
      additionalIssued = QuantityCalculator.roundDecimal(additionalIssued);

      const totalIssued = QuantityCalculator.roundDecimal(initialIssued + additionalIssued);

      let totalReceived = 0;
      receipts.forEach((rec) => {
        (rec.items || []).forEach((item) => {
          if (item.rmItemId === rmItem.id) {
            totalReceived += Number(item.quantityReceived) || 0;
          }
        });
      });
      totalReceived = QuantityCalculator.roundDecimal(totalReceived);

      let totalReturned = 0;
      (sc.materialReturns || []).forEach((ret) => {
        if (ret.status === ReturnStatus.ACKNOWLEDGED) {
          (ret.items || []).forEach((item) => {
            if (item.rmItemId === rmItem.id) {
              totalReturned += Number(item.quantityReturned) || 0;
            }
          });
        }
      });
      totalReturned = QuantityCalculator.roundDecimal(totalReturned);

      let pendingReturned = 0;
      (sc.materialReturns || []).forEach((ret) => {
        if (ret.status === ReturnStatus.PENDING_STORE_ACK) {
          (ret.items || []).forEach((item) => {
            if (item.rmItemId === rmItem.id) {
              pendingReturned += Number(item.quantityReturned) || 0;
            }
          });
        }
      });
      pendingReturned = QuantityCalculator.roundDecimal(pendingReturned);

      let totalShiftConsumed = 0;
      (sc.materialConsumptions || []).forEach((c) => {
        if (c.rmItemId === rmItem.id) {
          totalShiftConsumed += Number(c.consumedQuantity) || 0;
        }
      });
      totalShiftConsumed = QuantityCalculator.roundDecimal(totalShiftConsumed);

      // "consumed is when production received means consumed"
      let totalConsumed = totalShiftConsumed;
      if (totalReceived > 0) {
        if (totalShiftConsumed > 0) {
          totalConsumed = totalShiftConsumed;
        } else {
          totalConsumed = QuantityCalculator.roundDecimal(Math.max(0, totalReceived - totalReturned));
        }
      } else if (
        totalConsumed === 0 &&
        ((sc.status as string) === 'IN_PRODUCTION' ||
          (sc.status as string) === 'PRODUCTION_RECEIVED' ||
          sc.status === ScStatus.COMPLETED ||
          sc.status === ScStatus.CLOSED ||
          sc.status === ScStatus.ISSUED)
      ) {
        totalConsumed = QuantityCalculator.roundDecimal(Math.max(0, totalIssued - totalReturned));
      }

      const finalRmUsed = QuantityCalculator.roundDecimal(
        Math.max(0, originalRequested + additionalIssued - totalReturned),
      );

      const variance = QuantityCalculator.roundDecimal(
        totalIssued - totalConsumed - totalReturned,
      );
      const isZeroLossVerified = Math.abs(variance) < 0.001;

      return {
        rmItemId: rmItem.id,
        material: rmItem.material,
        grade: rmItem.grade || undefined,
        size: rmItem.size || undefined,
        description: rmItem.description || undefined,
        uom: rmItem.weightUnit || 'NOS',
        originalRequested,
        initialIssued,
        additionalIssued,
        totalIssued,
        totalConsumed,
        totalReturned,
        pendingReturned,
        finalRmUsed,
        variance,
        isZeroLossVerified,
      };
    });

    const originalRm = QuantityCalculator.roundDecimal(
      itemsBreakdown.reduce((acc, i) => acc + i.originalRequested, 0),
    );
    const initialIssued = QuantityCalculator.roundDecimal(
      itemsBreakdown.reduce((acc, i) => acc + i.initialIssued, 0),
    );
    const additionalRm = QuantityCalculator.roundDecimal(
      itemsBreakdown.reduce((acc, i) => acc + i.additionalIssued, 0) + scGeneralIssueExtra,
    );
    const totalIssued = QuantityCalculator.roundDecimal(initialIssued + additionalRm);
    const totalConsumed = QuantityCalculator.roundDecimal(
      itemsBreakdown.reduce((acc, i) => acc + i.totalConsumed, 0),
    );
    const totalReturned = QuantityCalculator.roundDecimal(
      itemsBreakdown.reduce((acc, i) => acc + i.totalReturned, 0),
    );
    const pendingReturned = QuantityCalculator.roundDecimal(
      itemsBreakdown.reduce((acc, i) => acc + i.pendingReturned, 0),
    );
    const finalRmUsed = QuantityCalculator.roundDecimal(
      Math.max(0, originalRm + additionalRm - totalReturned),
    );
    const variance = QuantityCalculator.roundDecimal(
      totalIssued - totalConsumed - totalReturned,
    );
    const isZeroLossVerified = Math.abs(variance) < 0.001;

    const summary: FinalRmUsageSummary = {
      originalRm,
      initialIssued,
      additionalRm,
      totalIssued,
      totalConsumed,
      totalReturned,
      pendingReturned,
      finalRmUsed,
      variance,
      isZeroLossVerified,
      uom: itemsBreakdown[0]?.uom || (sc.rmItems && sc.rmItems[0]?.weightUnit) || 'NOS',
    };

    return {
      scId: sc.id,
      scNumber: sc.scNumber,
      productName: sc.productName,
      targetQuantity: Number(sc.targetQuantity) || 1,
      status: sc.status,
      summary,
      items: itemsBreakdown,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Phase 20.2 — Aggregates and reports Raw Material Lifecycle Summary across SCs.
   */
  async getRmLifecycleSummary(
    filterDto: RmLifecycleFilterDto,
  ): Promise<RmLifecycleSummaryResponseDto> {
    const page = filterDto.page && filterDto.page > 0 ? Number(filterDto.page) : 1;
    const limit = filterDto.limit && filterDto.limit > 0 ? Math.min(Number(filterDto.limit), 100) : 20;

    const scs = await this.scRepo.find({
      relations: {
        purchaseOrder: { customer: true },
        rmItems: true,
        materialIssues: { items: true },
        materialConsumptions: true,
        materialReturns: { items: true, returnedBy: true },
      },
      order: { createdAt: 'DESC' },
    });

    const generalIssues = await this.generalIssueRepo.find({
      where: { status: GeneralIssueStatus.ISSUED },
      relations: { items: true },
    });

    const giMap = new Map<string, number>();
    generalIssues.forEach((gi) => {
      if (gi.scId) {
        let total = giMap.get(gi.scId) || 0;
        (gi.items || []).forEach((item) => {
          total += Number(item.quantityIssued) || 0;
        });
        giMap.set(gi.scId, QuantityCalculator.roundDecimal(total));
      }
    });

    const allItems: RmLifecycleItemDto[] = [];
    const searchLower = filterDto.search ? filterDto.search.toLowerCase().trim() : undefined;
    const startTimestamp = filterDto.startDate ? new Date(filterDto.startDate).getTime() : undefined;
    const endTimestamp = filterDto.endDate ? new Date(filterDto.endDate).getTime() : undefined;

    for (const sc of scs) {
      if (startTimestamp && new Date(sc.createdAt).getTime() < startTimestamp) {
        continue;
      }
      if (endTimestamp && new Date(sc.createdAt).getTime() > endTimestamp) {
        continue;
      }

      if (searchLower) {
        const scNum = (sc.scNumber || '').toLowerCase();
        const prod = (sc.productName || '').toLowerCase();
        const poNum = (sc.purchaseOrder?.poNumber || '').toLowerCase();
        const custName = (sc.purchaseOrder?.customer?.name || '').toLowerCase();

        if (
          !scNum.includes(searchLower) &&
          !prod.includes(searchLower) &&
          !poNum.includes(searchLower) &&
          !custName.includes(searchLower)
        ) {
          continue;
        }
      }

      const extraGI = giMap.get(sc.id) || 0;
      const metrics = this.computeScMetrics(sc, extraGI);

      allItems.push({
        scId: sc.id,
        scNumber: sc.scNumber,
        poId: sc.poId,
        poNumber: sc.purchaseOrder?.poNumber,
        customerName: sc.purchaseOrder?.customer?.name,
        poReceivedDate: formatDateOnly(sc.purchaseOrder?.poReceivedDate),
        productName: sc.productName,
        drawingNumber: sc.drawingNumber,
        targetQuantity: Number(sc.targetQuantity) || 1,
        scStatus: sc.status,
        lifecycleCategory: metrics.lifecycleCategory,
        originalRm: metrics.originalRm,
        totalIssued: metrics.totalIssued,
        totalConsumed: metrics.totalConsumed,
        totalReturned: metrics.totalReturned,
        pendingReturn: metrics.pendingReturn,
        outstandingQuantity: metrics.outstandingQuantity,
        variance: metrics.variance,
        isZeroLossVerified: metrics.isZeroLossVerified,
        isPendingReconciliation: metrics.isPendingReconciliation,
        createdAt: new Date(sc.createdAt).toISOString(),
        completedAt: sc.completedAt ? new Date(sc.completedAt).toISOString() : undefined,
      });
    }

    let openRmCount = 0;
    let completedRmCount = 0;
    let closedRmCount = 0;
    let pendingReconciliationCount = 0;

    let totalOriginalRm = 0;
    let totalIssued = 0;
    let totalConsumed = 0;
    let totalReturned = 0;
    let totalPendingReturn = 0;
    let totalOutstanding = 0;

    allItems.forEach((item) => {
      if (item.lifecycleCategory === RmLifecycleCategory.OPEN) openRmCount++;
      else if (item.lifecycleCategory === RmLifecycleCategory.COMPLETED) completedRmCount++;
      else if (item.lifecycleCategory === RmLifecycleCategory.CLOSED) closedRmCount++;

      if (item.isPendingReconciliation) pendingReconciliationCount++;

      totalOriginalRm += item.originalRm;
      totalIssued += item.totalIssued;
      totalConsumed += item.totalConsumed;
      totalReturned += item.totalReturned;
      totalPendingReturn += item.pendingReturn;
      totalOutstanding += item.outstandingQuantity;
    });

    const counts: RmLifecycleCountsDto = {
      totalSc: allItems.length,
      openRmCount,
      completedRmCount,
      closedRmCount,
      pendingReconciliationCount,
    };

    const totals: RmLifecycleTotalsDto = {
      totalOriginalRm: QuantityCalculator.roundDecimal(totalOriginalRm),
      totalIssued: QuantityCalculator.roundDecimal(totalIssued),
      totalConsumed: QuantityCalculator.roundDecimal(totalConsumed),
      totalReturned: QuantityCalculator.roundDecimal(totalReturned),
      totalPendingReturn: QuantityCalculator.roundDecimal(totalPendingReturn),
      totalOutstanding: QuantityCalculator.roundDecimal(totalOutstanding),
    };

    let filteredItems = allItems;
    if (filterDto.category) {
      filteredItems = allItems.filter((i) => i.lifecycleCategory === filterDto.category);
    }

    const total = filteredItems.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const paginatedItems = filteredItems.slice((page - 1) * limit, page * limit);

    return {
      counts,
      totals,
      data: paginatedItems,
      pagination: {
        total,
        page,
        limit,
        totalPages,
      },
    };
  }

  /**
   * Phase 20.2 — Retrieves the raw material reconciliation queue.
   */
  async getRmReconciliationQueue(
    filterDto: RmReconciliationQueueFilterDto,
  ): Promise<RmReconciliationQueueResponseDto> {
    const page = filterDto.page && filterDto.page > 0 ? Number(filterDto.page) : 1;
    const limit = filterDto.limit && filterDto.limit > 0 ? Math.min(Number(filterDto.limit), 100) : 20;

    const scs = await this.scRepo.find({
      relations: {
        purchaseOrder: { customer: true },
        rmItems: true,
        materialIssues: { items: true },
        materialConsumptions: true,
        materialReturns: { items: true, returnedBy: true },
      },
      order: { createdAt: 'DESC' },
    });

    const generalIssues = await this.generalIssueRepo.find({
      where: { status: GeneralIssueStatus.ISSUED },
      relations: { items: true },
    });

    const giMap = new Map<string, number>();
    generalIssues.forEach((gi) => {
      if (gi.scId) {
        let total = giMap.get(gi.scId) || 0;
        (gi.items || []).forEach((item) => {
          total += Number(item.quantityIssued) || 0;
        });
        giMap.set(gi.scId, QuantityCalculator.roundDecimal(total));
      }
    });

    const queueItems: RmReconciliationQueueItemDto[] = [];
    const searchLower = filterDto.search ? filterDto.search.toLowerCase().trim() : undefined;

    for (const sc of scs) {
      if (searchLower) {
        const scNum = (sc.scNumber || '').toLowerCase();
        const prod = (sc.productName || '').toLowerCase();
        const poNum = (sc.purchaseOrder?.poNumber || '').toLowerCase();
        const custName = (sc.purchaseOrder?.customer?.name || '').toLowerCase();

        if (
          !scNum.includes(searchLower) &&
          !prod.includes(searchLower) &&
          !poNum.includes(searchLower) &&
          !custName.includes(searchLower)
        ) {
          continue;
        }
      }

      const extraGI = giMap.get(sc.id) || 0;
      const metrics = this.computeScMetrics(sc, extraGI);

      if (!metrics.isPendingReconciliation) {
        continue;
      }

      if (filterDto.reason && filterDto.reason !== ReconciliationReason.ALL) {
        if (!metrics.reconciliationReasons.includes(filterDto.reason)) {
          continue;
        }
      }

      queueItems.push({
        scId: sc.id,
        scNumber: sc.scNumber,
        poId: sc.poId,
        poNumber: sc.purchaseOrder?.poNumber,
        customerName: sc.purchaseOrder?.customer?.name,
        poReceivedDate: formatDateOnly(sc.purchaseOrder?.poReceivedDate),
        productName: sc.productName,
        scStatus: sc.status,
        lifecycleCategory: metrics.lifecycleCategory,
        originalRm: metrics.originalRm,
        totalIssued: metrics.totalIssued,
        totalConsumed: metrics.totalConsumed,
        totalReturned: metrics.totalReturned,
        pendingReturn: metrics.pendingReturn,
        outstandingQuantity: metrics.outstandingQuantity,
        variance: metrics.variance,
        reconciliationReasons: metrics.reconciliationReasons,
        pendingReturns: metrics.pendingReturnsList,
        completedAt: sc.completedAt ? new Date(sc.completedAt).toISOString() : undefined,
        createdAt: new Date(sc.createdAt).toISOString(),
      });
    }

    queueItems.sort((a, b) => {
      if (b.pendingReturn !== a.pendingReturn) {
        return b.pendingReturn - a.pendingReturn;
      }
      return Math.abs(b.variance) - Math.abs(a.variance);
    });

    const total = queueItems.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const paginatedItems = queueItems.slice((page - 1) * limit, page * limit);

    return {
      total,
      page,
      limit,
      totalPages,
      items: paginatedItems,
    };
  }

  /**
   * Phase 20.3 — Build the comprehensive, single-call consolidated traceability API for a Sales Order Component (SC).
   * Aggregates SC metadata, parent PO, RM requests, material issues, store receipts, consumptions, returns,
   * additional material requests, immutable stock transactions, production processes, delivery challans,
   * participating vendors, and authoritative Final RM usage calculation.
   */
  async getConsolidatedScTraceability(scInput: string): Promise<ConsolidatedScTraceabilityDto> {
    const trimmedInput = (scInput || '').trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmedInput);

    let sc = await this.scRepo.findOne({
      where: isUuid ? { id: trimmedInput } : { scNumber: trimmedInput },
      relations: {
        purchaseOrder: { customer: true },
        rmItems: true,
        completedBy: true,
      },
    });

    if (!sc && !isUuid) {
      sc = await this.scRepo
        .createQueryBuilder('sc')
        .leftJoinAndSelect('sc.purchaseOrder', 'purchaseOrder')
        .leftJoinAndSelect('purchaseOrder.customer', 'customer')
        .leftJoinAndSelect('sc.rmItems', 'rmItems')
        .leftJoinAndSelect('sc.completedBy', 'completedBy')
        .where('LOWER(sc.scNumber) = LOWER(:scNumber)', { scNumber: trimmedInput })
        .getOne();
    }

    if (!sc) {
      throw new NotFoundException(`Sales Order Component with identifier "${scInput}" not found`);
    }

    const scId = sc.id;

    // 1. RM Requests
    const rmRequests = await this.rmReqRepo.find({
      where: { scId },
      relations: { items: true, createdBy: true, reviewedBy: true },
      order: { revisionNumber: 'ASC' },
    });

    // 2. Material Issues
    const issues = await this.materialIssueRepo.find({
      where: { scId },
      relations: { items: { rmItem: { mappedProduct: true } }, issuedBy: true },
      order: { issueDate: 'ASC' },
    });
    const issueIds = issues.map((i) => i.id);

    // 3. Material Receipts (Inward store receipts for this SC's issues)
    let receipts: MaterialReceipt[] = [];
    if (issueIds.length > 0) {
      receipts = await this.materialReceiptRepo.find({
        where: { materialIssueId: In(issueIds) },
        relations: { items: true, receivedBy: true },
        order: { receivedAt: 'ASC' },
      });
    }

    // 4. Consumptions
    const consumptions = await this.consumptionRepo.find({
      where: { scId },
      relations: { recordedBy: true },
      order: { recordedAt: 'ASC' },
    });

    // 5. Returns
    const returns = await this.returnRepo.find({
      where: { scId },
      relations: { items: true, returnedBy: true, confirmedBy: true },
      order: { returnedAt: 'ASC' },
    });
    const returnIds = returns.map((r) => r.id);

    // 6. Additional Material Requests
    const additionalRequests = await this.additionalRequestRepo.find({
      where: { scId },
      relations: { items: true, requestedBy: true, approvedBy: true },
      order: { requestedAt: 'ASC' },
    });

    // 7. Delivery Challans
    const deliveryChallans = await this.deliveryChallanRepo.find({
      where: [
        { scId },
        { items: { scId } }
      ],
      relations: {
        vendor: true,
        process: true,
        items: { product: true, outputProduct: true },
        qcInspections: true,
        reworkItems: {
          reworkDc: { vendor: true },
          product: true,
        },
      },
      order: { dispatchDate: 'ASC' },
    });
    const dcIds = deliveryChallans.map((d) => d.id);

    // 7b. Direct Rework Items linked to this SC or these Challans
    const reworkItems = await this.reworkRepo.find({
      where: [
        { scId },
        ...(dcIds.length > 0 ? [{ sourceDcId: In(dcIds) }] : []),
      ],
      relations: {
        reworkDc: { vendor: true, items: { product: true } },
        product: true,
        sourceDc: { vendor: true, process: true },
      },
      order: { createdAt: 'ASC' },
    });

    // 7c. DC Movements (Separate WIP movement ledger for process challans)
    const dcMovements = await this.dcMovementRepo.find({
      where: { scId },
      relations: {
        challan: { vendor: true, process: true, items: { product: true, outputProduct: true } },
        dispatchedProduct: true,
        returnedProduct: true,
      },
      order: { createdAt: 'ASC' },
    });

    // 8. General Issues linked to SC
    const generalIssues = await this.generalIssueRepo.find({
      where: { scId },
      relations: { items: true },
    });
    const giIds = generalIssues.map((g) => g.id);

    // 9. Stock Transactions (Immutable ledger records tied to this SC and related operations)
    const relatedIds = Array.from(
      new Set([sc.id, ...issueIds, ...returnIds, ...dcIds, ...giIds].filter(Boolean)),
    );
    let stockTransactions: StockTransaction[] = [];
    if (relatedIds.length > 0) {
      stockTransactions = await this.stockTransactionRepo.find({
        where: { referenceId: In(relatedIds) },
        relations: { product: true, createdBy: true },
        order: { createdAt: 'DESC' },
      });
    }

    // 10. Production Processes
    const allProcesses = await this.processRepo.find({
      where: { isActive: true },
      order: { sequenceNumber: 'ASC' },
    });
    const productionProcesses: ConsolidatedProcessStepDto[] = allProcesses.map((p) => {
      const linkedDcs = deliveryChallans.filter((dc) => dc.processId === p.id);
      const vendorsForProcess = Array.from(
        new Set(linkedDcs.map((dc) => dc.vendor?.name).filter(Boolean)),
      ) as string[];

      let status = 'INTERNAL_OR_PENDING';
      if (linkedDcs.length > 0) {
        const allClosed = linkedDcs.every(
          (dc) => dc.status === 'CLOSED' || dc.status === 'RETURNED',
        );
        const anyDispatched = linkedDcs.some(
          (dc) => dc.status === 'DISPATCHED' || dc.status === 'PARTIALLY_RETURNED',
        );
        if (allClosed) {
          status = 'COMPLETED';
        } else if (anyDispatched) {
          status = 'DISPATCHED';
        } else {
          status = 'OPEN';
        }
      }

      return {
        processId: p.id,
        name: p.name,
        code: p.code,
        sequenceNumber: p.sequenceNumber,
        allowsOutsideVendor: p.allowsOutsideVendor,
        status,
        deliveryChallanCount: linkedDcs.length,
        vendorNames: vendorsForProcess,
      };
    });

    // 11. Deduplicated Participating Vendors
    const vendorMap = new Map<string, { vendor: Vendor; total: number; active: number }>();
    deliveryChallans.forEach((dc) => {
      if (dc.vendor) {
        let entry = vendorMap.get(dc.vendor.id);
        if (!entry) {
          entry = { vendor: dc.vendor, total: 0, active: 0 };
          vendorMap.set(dc.vendor.id, entry);
        }
        entry.total++;
        if (dc.status !== 'CLOSED' && dc.status !== 'RETURNED') {
          entry.active++;
        }
      }
    });

    const vendors: ConsolidatedVendorDto[] = Array.from(vendorMap.values()).map((v) => ({
      id: v.vendor.id,
      name: v.vendor.name,
      code: v.vendor.code,
      contactPerson: v.vendor.contactPerson || undefined,
      email: v.vendor.email || undefined,
      phone: v.vendor.phone || undefined,
      totalChallans: v.total,
      activeChallans: v.active,
    }));

    // 12. Authoritative Final RM Usage from Phase 20.1
    const finalRmUsageResponse = await this.getFinalRmUsage(sc.id);

    // Build the consolidated response payload
    const scMeta: ConsolidatedScMetaDto = {
      id: sc.id,
      scNumber: sc.scNumber,
      productName: sc.productName,
      drawingNumber: sc.drawingNumber,
      description: sc.description,
      targetQuantity: Number(sc.targetQuantity) || 1,
      status: sc.status,
      createdAt: new Date(sc.createdAt).toISOString(),
      updatedAt: new Date(sc.updatedAt).toISOString(),
      completedAt: sc.completedAt ? new Date(sc.completedAt).toISOString() : undefined,
      completedBy: sc.completedBy
        ? {
            id: sc.completedBy.id,
            name: sc.completedBy.name,
            email: sc.completedBy.email,
          }
        : undefined,
      completionRemarks: sc.completionRemarks,
    };

    const poMeta: ConsolidatedPoDto = {
      id: sc.purchaseOrder?.id || sc.poId,
      poNumber: sc.purchaseOrder?.poNumber || 'UNKNOWN',
      externalReference: sc.purchaseOrder?.externalReference,
      referenceDate: sc.purchaseOrder?.referenceDate
        ? new Date(sc.purchaseOrder.referenceDate).toISOString()
        : undefined,
      poReceivedDate: formatDateOnly(sc.purchaseOrder?.poReceivedDate),
      remarks: sc.purchaseOrder?.remarks,
      customer: sc.purchaseOrder?.customer
        ? {
            id: sc.purchaseOrder.customer.id,
            code: sc.purchaseOrder.customer.code,
            name: sc.purchaseOrder.customer.name,
            email: sc.purchaseOrder.customer.email,
            phone: sc.purchaseOrder.customer.phone,
          }
        : undefined,
    };

    const rmRequestsDto: ConsolidatedRmRequestDto[] = rmRequests.map((req) => ({
      id: req.id,
      formType: req.formType,
      status: req.status,
      revisionNumber: req.revisionNumber,
      submittedAt: req.submittedAt ? new Date(req.submittedAt).toISOString() : undefined,
      reviewedAt: req.reviewedAt ? new Date(req.reviewedAt).toISOString() : undefined,
      completedAt: req.completedAt ? new Date(req.completedAt).toISOString() : undefined,
      createdBy: req.createdBy ? { id: req.createdBy.id, name: req.createdBy.name } : undefined,
      reviewedBy: req.reviewedBy ? { id: req.reviewedBy.id, name: req.reviewedBy.name } : undefined,
      items: (req.items || []).map((item) => ({
        id: item.id,
        partNumber: item.partNumber || scMeta.scNumber,
        partName: item.partName || item.material || 'Component Part',
        material: item.material,
        materialType: item.materialType,
        grade: item.grade,
        size: item.size,
        quantity: Number(item.quantity) || 0,
        weightUnit: item.weightUnit || 'NOS',
        remarks: item.remarks,
      })),
    }));

    const rawChildSource = (sc.rmItems && sc.rmItems.length > 0)
      ? sc.rmItems
      : rmRequests.flatMap((r) => r.items || []);
    const childItems: ConsolidatedRmItemDto[] = rawChildSource.map((item) => ({
      id: item.id,
      partNumber: item.partNumber || scMeta.scNumber,
      partName: item.partName || item.material || 'Component Part',
      material: item.material,
      materialType: item.materialType || 'ROUND_BAR',
      grade: item.grade || 'STANDARD',
      size: item.size || 'N/A',
      quantity: Number(item.quantity) || 0,
      weightUnit: item.weightUnit || 'NOS',
      remarks: item.remarks,
    }));

    const issuesDto: ConsolidatedIssueDto[] = issues.map((iss) => ({
      id: iss.id,
      issueNumber: iss.issueNumber,
      issueType: iss.issueType,
      issueDate: new Date(iss.issueDate).toISOString(),
      issuedBy: iss.issuedBy ? { id: iss.issuedBy.id, name: iss.issuedBy.name } : undefined,
      remarks: iss.remarks,
      items: (iss.items || []).map((item) => {
        const prodName = item.rmItem?.mappedProduct?.name || item.rmItem?.material || 'Material';
        const prodId = item.rmItem?.mappedProductId || item.rmItem?.mappedProduct?.id;
        return {
          id: item.id,
          rmItemId: item.rmItemId,
          productId: prodId,
          productName: prodName,
          material: prodName,
          quantityIssued: Number(item.quantityIssued) || 0,
          remarks: item.remarks,
        };
      }),
    }));

    const receiptsDto: ConsolidatedReceiptDto[] = receipts.map((rec) => ({
      id: rec.id,
      materialIssueId: rec.materialIssueId,
      status: rec.status,
      receivedAt: new Date(rec.receivedAt).toISOString(),
      receivedBy: rec.receivedBy ? { id: rec.receivedBy.id, name: rec.receivedBy.name } : undefined,
      remarks: rec.remarks,
      items: (rec.items || []).map((item) => ({
        id: item.id,
        rmItemId: item.rmItemId,
        quantityReceived: Number(item.quantityReceived) || 0,
        remarks: item.remarks,
      })),
    }));

    const consumptionDto: ConsolidatedConsumptionDto[] = consumptions.map((c) => ({
      id: c.id,
      rmItemId: c.rmItemId,
      consumedQuantity: Number(c.consumedQuantity) || 0,
      unit: c.unit,
      recordedAt: new Date(c.recordedAt).toISOString(),
      recordedBy: c.recordedBy ? { id: c.recordedBy.id, name: c.recordedBy.name } : undefined,
      remarks: c.remarks,
    }));

    const returnsDto: ConsolidatedReturnDto[] = returns.map((r) => ({
      id: r.id,
      status: r.status,
      returnedAt: new Date(r.returnedAt).toISOString(),
      returnedBy: r.returnedBy ? { id: r.returnedBy.id, name: r.returnedBy.name } : undefined,
      confirmedAt: r.confirmedAt ? new Date(r.confirmedAt).toISOString() : undefined,
      confirmedBy: r.confirmedBy ? { id: r.confirmedBy.id, name: r.confirmedBy.name } : undefined,
      remarks: r.remarks,
      items: (r.items || []).map((item) => ({
        id: item.id,
        rmItemId: item.rmItemId,
        quantityReturned: Number(item.quantityReturned) || 0,
        remarks: item.remarks,
      })),
    }));

    const additionalMaterialDto: ConsolidatedAdditionalRequestDto[] = additionalRequests.map((a) => ({
      id: a.id,
      status: a.status,
      reason: a.reason,
      requestedAt: new Date(a.requestedAt).toISOString(),
      requestedBy: a.requestedBy ? { id: a.requestedBy.id, name: a.requestedBy.name } : undefined,
      approvedAt: a.approvedAt ? new Date(a.approvedAt).toISOString() : undefined,
      approvedBy: a.approvedBy ? { id: a.approvedBy.id, name: a.approvedBy.name } : undefined,
      remarks: a.remarks,
      items: (a.items || []).map((item) => ({
        id: item.id,
        rmItemId: item.rmItemId,
        requestedQuantity: Number(item.quantityRequested) || 0,
        approvedQuantity: item.quantityApproved ? Number(item.quantityApproved) : undefined,
        remarks: item.remarks,
      })),
    }));

    const inventoryTransactionsDto: ConsolidatedInventoryTransactionDto[] = stockTransactions.map((tx) => ({
      id: tx.id,
      transactionType: tx.transactionType,
      quantity: Number(tx.quantity) || 0,
      referenceType: tx.referenceType,
      referenceId: tx.referenceId,
      createdAt: new Date(tx.createdAt).toISOString(),
      createdBy: tx.createdBy ? { id: tx.createdBy.id, name: tx.createdBy.name } : undefined,
      product: tx.product ? { id: tx.product.id, name: tx.product.name } : undefined,
      remarks: tx.remarks,
    }));

    const deliveryChallansDto: ConsolidatedDeliveryChallanDto[] = deliveryChallans.map((dc) => {
      const dispDate = dc.dispatchDate ? new Date(dc.dispatchDate).toISOString() : new Date().toISOString();
      const expRetDate = dc.expectedReturnDate ? new Date(dc.expectedReturnDate).toISOString() : undefined;
      const actRetDate = dc.actualReturnDate ? new Date(dc.actualReturnDate).toISOString() : undefined;

      let deliveryTurnaround: string | undefined;
      if (dc.dispatchDate && dc.actualReturnDate) {
        const estDays = dc.expectedReturnDate
          ? Math.max(0, Math.round((new Date(dc.expectedReturnDate).getTime() - new Date(dc.dispatchDate).getTime()) / (1000 * 60 * 60 * 24)))
          : null;
        const actDays = Math.max(0, Math.round((new Date(dc.actualReturnDate).getTime() - new Date(dc.dispatchDate).getTime()) / (1000 * 60 * 60 * 24)));
        if (estDays !== null) {
          const delta = estDays - actDays;
          deliveryTurnaround = delta > 0
            ? `${actDays}d (${delta}d ahead of schedule)`
            : delta === 0
            ? `On-time (${actDays}d SLA)`
            : `${actDays}d (${Math.abs(delta)}d delayed)`;
        } else {
          deliveryTurnaround = `Delivered in ${actDays} days`;
        }
      }

      const matchingReworks = (dc.reworkItems || []).concat(
        reworkItems.filter((rw) => rw.sourceDcId === dc.id || rw.sourceDcNumber === dc.challanNumber)
      );
      const uniqueReworksMap = new Map<string, any>();
      for (const rw of matchingReworks) {
        if (!uniqueReworksMap.has(rw.id)) {
          uniqueReworksMap.set(rw.id, rw);
        }
      }
      const uniqueReworks = Array.from(uniqueReworksMap.values());

      const formattedReworks: ConsolidatedReworkEntryDto[] = uniqueReworks.map((rw) => {
        const isSame = !rw.reworkDcId || rw.originalVendorId === (rw.reworkDc?.vendorId || rw.originalVendorId);
        const rwVendor = rw.reworkDc?.vendor?.name || (isSame ? rw.originalVendorName : 'Alternative Vendor');
        const rwDcNum = rw.reworkDcNumber || (rw.reworkStatus === 'RE_DISPATCHED' ? dc.challanNumber : 'Pending');
        const rwDispDate = rw.reworkDc?.dispatchDate
          ? new Date(rw.reworkDc.dispatchDate).toISOString()
          : (rw.reworkStatus === 'RE_DISPATCHED' ? rw.updatedAt?.toISOString() : undefined);
        const rwRetDate = rw.reworkDc?.actualReturnDate
          ? new Date(rw.reworkDc.actualReturnDate).toISOString()
          : undefined;

        let summary = '';
        if (rw.reworkStatus === 'RE_DISPATCHED') {
          summary = isSame
            ? `Rework (${rw.rejectedQty} ${rw.uom}) sent to Same Vendor under DC ${rw.sourceDcNumber}${rwDispDate ? ` on ${new Date(rwDispDate).toLocaleDateString()}` : ''}${rwRetDate ? `, received on ${new Date(rwRetDate).toLocaleDateString()}` : ' (pending return)'}`
            : `Rework (${rw.rejectedQty} ${rw.uom}) sent to Another Vendor (${rwVendor}) under New DC ${rwDcNum}${rwDispDate ? ` on ${new Date(rwDispDate).toLocaleDateString()}` : ''}${rwRetDate ? `, received on ${new Date(rwRetDate).toLocaleDateString()}` : ' (pending return)'}`;
        } else {
          summary = `QC Defect: ${rw.rejectedQty} ${rw.uom} rejected (${rw.qcRemarks || 'Pending Rework'})`;
        }

        return {
          id: rw.id,
          sourceDcNumber: rw.sourceDcNumber,
          reworkDcNumber: rwDcNum,
          rejectedQty: Number(rw.rejectedQty || 0),
          uom: rw.uom || 'Units',
          isSameVendor: isSame,
          reworkVendorName: rwVendor,
          originalVendorName: rw.originalVendorName,
          reworkDispatchDate: rwDispDate,
          reworkActualReturnDate: rwRetDate,
          reworkStatus: rw.reworkStatus,
          qcRemarks: rw.qcRemarks,
          summary,
        };
      });

      return {
        id: dc.id,
        challanNumber: dc.challanNumber,
        type: dc.type,
        status: dc.status,
        dispatchDate: dispDate,
        expectedReturnDate: expRetDate,
        actualReturnDate: actRetDate,
        deliveryTurnaround,
        vendor: dc.vendor ? { id: dc.vendor.id, name: dc.vendor.name, code: dc.vendor.code } : undefined,
        process: dc.process ? { id: dc.process.id, name: dc.process.name, code: dc.process.code } : undefined,
        items: (dc.items || []).filter(item => item.scId === scId || dc.scId === scId || !item.scId).map((item) => {
          const quantityDispatched = Number(item.quantityDispatched) || 0;
          const initialExpectedQty = Number(item.initialExpectedQty ?? item.expectedOutputQuantity ?? item.quantityDispatched ?? 0);
          const expectedReturnQty = Number(item.expectedReturnQty ?? item.initialExpectedQty ?? item.expectedOutputQuantity ?? item.quantityDispatched ?? 0);
          const expectedVariation = Math.max(0, initialExpectedQty - expectedReturnQty);
          const actualReceivedQty = Number(item.actualReceivedQty || 0);
          const qcPassedQty = Number(item.qcPassedQty || 0);
          const qcRejectedQty = Number(item.qcRejectedQty || 0);
          const qcPendingQty = Number(item.qcPendingQty || 0);
          const quantityReturned = Number(item.quantityReturned || actualReceivedQty || 0);
          const balanceQuantity = QuantityCalculator.roundDecimal(Math.max(0, quantityDispatched - quantityReturned));
          return {
            id: item.id,
            productId: item.productId ?? undefined,
            productName: item.product?.name,
            partNumber: item.partNumber,
            quantityDispatched,
            initialExpectedQty,
            expectedReturnQty,
            expectedVariation,
            actualReceivedQty,
            qcPassedQty,
            qcRejectedQty,
            qcPendingQty,
            quantityReturned,
            balanceQuantity,
          };
        }),
        reworkItems: formattedReworks,
      };
    });

    const dcMovementsDto: ConsolidatedDcMovementDto[] = [];
    if (dcMovements.length > 0) {
      for (const m of dcMovements) {
        const dispQty = Number(m.dispatchedQty) || 0;
        const retQty = Number(m.returnedQty) || 0;
        const balQty = Math.max(0, dispQty - retQty);
        const ch = m.challan;
        const dispDate = ch?.dispatchDate ? new Date(ch.dispatchDate).toISOString() : undefined;
        const expRetDate = ch?.expectedReturnDate ? new Date(ch.expectedReturnDate).toISOString() : undefined;
        const actRetDate = ch?.actualReturnDate ? new Date(ch.actualReturnDate).toISOString() : undefined;

        let deliveryTurnaround: string | undefined;
        if (ch?.dispatchDate && ch?.actualReturnDate) {
          const estDays = ch.expectedReturnDate
            ? Math.max(0, Math.round((new Date(ch.expectedReturnDate).getTime() - new Date(ch.dispatchDate).getTime()) / (1000 * 60 * 60 * 24)))
            : null;
          const actDays = Math.max(0, Math.round((new Date(ch.actualReturnDate).getTime() - new Date(ch.dispatchDate).getTime()) / (1000 * 60 * 60 * 24)));
          if (estDays !== null) {
            const delta = estDays - actDays;
            deliveryTurnaround = delta > 0
              ? `${actDays}d (${delta}d ahead)`
              : delta === 0
              ? `On-time (${actDays}d SLA)`
              : `${actDays}d (${Math.abs(delta)}d delayed)`;
          } else {
            deliveryTurnaround = `${actDays}d turnaround`;
          }
        }

        const matchingItems = (ch?.items || []).filter(
          (it) => it.productId === m.dispatchedProductId || it.outputProductId === m.returnedProductId || !it.productId
        );
        const qcPassedQty = matchingItems.reduce((s, it) => s + Number(it.qcPassedQty || 0), 0);
        const qcRejectedQty = matchingItems.reduce((s, it) => s + Number(it.qcRejectedQty || 0), 0);
        const qcPendingQty = matchingItems.reduce((s, it) => s + Number(it.qcPendingQty || 0), 0);

        const chDto = deliveryChallansDto.find((d) => d.id === m.challanId || d.challanNumber === ch?.challanNumber);
        const reworks = chDto?.reworkItems || [];

        dcMovementsDto.push({
          id: m.id,
          challanId: m.challanId,
          challanNumber: ch?.challanNumber || m.challanId?.slice(0, 8),
          processName: ch?.process?.name || 'Subcontract Process',
          vendorName: ch?.vendor?.name || 'Vendor',
          vendorCode: ch?.vendor?.code,
          dispatchedProductId: m.dispatchedProductId,
          dispatchedProductName: m.dispatchedProduct?.name,
          dispatchedQty: dispQty,
          returnedProductId: m.returnedProductId || undefined,
          returnedProductName: m.returnedProduct?.name,
          returnedQty: retQty,
          balanceQty: balQty,
          status: m.status,
          dispatchDate: dispDate,
          expectedReturnDate: expRetDate,
          actualReturnDate: actRetDate,
          deliveryTurnaround,
          qcPassedQty,
          qcRejectedQty,
          qcPendingQty,
          hasRework: reworks.length > 0 || qcRejectedQty > 0,
          reworkItems: reworks,
          createdAt: new Date(m.createdAt).toISOString(),
        });
      }
    } else {
      for (const dc of deliveryChallansDto) {
        for (const it of dc.items) {
          dcMovementsDto.push({
            id: `mov-${dc.id}-${it.id}`,
            challanId: dc.id,
            challanNumber: dc.challanNumber,
            processName: dc.process?.name || 'Subcontract Process',
            vendorName: dc.vendor?.name || 'Vendor',
            vendorCode: dc.vendor?.code,
            dispatchedProductId: it.productId || 'item',
            dispatchedProductName: it.productName || it.partNumber || 'Component',
            dispatchedQty: it.quantityDispatched,
            returnedProductId: it.productId,
            returnedProductName: it.productName,
            returnedQty: it.actualReceivedQty || it.quantityReturned,
            balanceQty: it.balanceQuantity,
            status: dc.status,
            dispatchDate: dc.dispatchDate,
            expectedReturnDate: dc.expectedReturnDate,
            actualReturnDate: dc.actualReturnDate,
            deliveryTurnaround: dc.deliveryTurnaround,
            qcPassedQty: it.qcPassedQty,
            qcRejectedQty: it.qcRejectedQty,
            qcPendingQty: it.qcPendingQty,
            hasRework: (dc.reworkItems && dc.reworkItems.length > 0) || (it.qcRejectedQty ? it.qcRejectedQty > 0 : false),
            reworkItems: dc.reworkItems,
            createdAt: dc.dispatchDate,
          });
        }
      }
    }

    const events: any[] = [];
    events.push({
      id: `evt-order-${sc.id}`,
      type: 'ORDER_CREATED',
      timestamp: scMeta.createdAt,
      actor: scMeta.completedBy?.name || 'Production Planning & Control',
      title: `Sales Component Initialized (${scMeta.scNumber})`,
      details: {
        scNumber: scMeta.scNumber,
        assemblyComponent: scMeta.productName,
        drawingNumber: scMeta.drawingNumber || 'N/A',
        parentPoNumber: poMeta.poNumber,
        customer: poMeta.customer?.name || '',
        ...(poMeta.poReceivedDate ? { poReceivedDate: poMeta.poReceivedDate } : {}),
        targetBatchQuantity: `${scMeta.targetQuantity} NOS`,
      },
    });

    rmRequestsDto.forEach((req, idx) => {
      const totalBomQty = (req.items || []).reduce((s, it) => s + (Number(it.quantity) || 0), 0);
      events.push({
        id: `evt-req-${req.id || idx}`,
        type: 'RM_REQUESTED',
        timestamp: req.submittedAt || req.reviewedAt || scMeta.createdAt,
        actor: req.createdBy?.name || 'Design Engineering',
        title: `Design BOM Issued (${req.formType} - Rev ${req.revisionNumber})`,
        details: {
          formType: req.formType,
          revision: `Rev ${req.revisionNumber}`,
          totalRequiredQuantity: `${totalBomQty.toFixed(2)} NOS`,
          reviewedBy: req.reviewedBy?.name || 'Approved',
        },
      });
    });

    issuesDto.forEach((iss, idx) => {
      const totalIss = (iss.items || []).reduce((s, it) => s + (Number(it.quantityIssued) || 0), 0);
      events.push({
        id: `evt-iss-${iss.id || idx}`,
        type: 'MATERIAL_ISSUED',
        timestamp: iss.issueDate,
        actor: iss.issuedBy?.name || 'Stores Warehouse Officer',
        title: `Stores Material Issued (${iss.issueNumber || `Issue #${idx + 1}`})`,
        details: {
          issueNumber: iss.issueNumber,
          issueType: iss.issueType,
          issueDateTime: new Date(iss.issueDate).toLocaleString(),
          totalQuantityIssued: `${totalIss.toFixed(2)} NOS`,
          issuedBy: iss.issuedBy?.name || 'Stores Warehouse',
          remarks: iss.remarks || 'Raw material issued to production',
          itemsBreakdown:
            (iss.items || [])
              .map(
                (it: any, itemIdx: number) =>
                  `${it.productName || it.material || 'Part #' + (itemIdx + 1)}: ${Number(it.quantityIssued || 0)} issued`
              )
              .join('; ') || 'N/A',
        },
      });
    });

    receiptsDto.forEach((rec, idx) => {
      const totalRec = (rec.items || []).reduce((s, it) => s + (Number(it.quantityReceived) || 0), 0);
      events.push({
        id: `evt-rec-${rec.id || idx}`,
        type: 'FINAL_INSPECTION',
        timestamp: rec.receivedAt,
        actor: rec.receivedBy?.name || 'Shop Floor Supervisor',
        title: `Production Floor Received & Verified`,
        details: {
          status: 'Production Received',
          receivedDateTime: new Date(rec.receivedAt).toLocaleString(),
          totalQuantityReceived: `${totalRec.toFixed(2)} NOS`,
          receivedBy: rec.receivedBy?.name || 'Shop Floor Inward Officer',
        },
      });
    });

    // 1. Sent to Vendor & 2. Received from Vendor Events
    deliveryChallansDto.forEach((dc, idx) => {
      const totalDisp = (dc.items || []).reduce((s, it) => s + (Number(it.quantityDispatched) || 0), 0);
      const totalRet = (dc.items || []).reduce((s, it) => s + (Number(it.actualReceivedQty || it.quantityReturned) || 0), 0);
      const totalPassed = (dc.items || []).reduce((s, it) => s + (Number(it.qcPassedQty) || 0), 0);
      const totalRejected = (dc.items || []).reduce((s, it) => s + (Number(it.qcRejectedQty) || 0), 0);
      const vName = dc.vendor?.name || 'External Vendor';
      const pName = dc.process?.name || dc.type;

      events.push({
        id: `evt-dc-disp-${dc.id || idx}`,
        type: 'DISPATCH_TYPE_1',
        timestamp: dc.dispatchDate,
        actor: `Subcontract Stores -> ${vName}`,
        title: `Sent to Vendor (Dispatch #${idx + 1}): ${dc.challanNumber}`,
        details: {
          challanNumber: dc.challanNumber,
          sentToVendor: vName,
          vendorCode: dc.vendor?.code || 'N/A',
          subcontractProcess: pName,
          dispatchedDateTime: new Date(dc.dispatchDate).toLocaleString(),
          dispatchedQuantity: `${totalDisp.toFixed(2)} Units`,
          expectedReturnDate: dc.expectedReturnDate ? new Date(dc.expectedReturnDate).toLocaleDateString() : 'N/A',
          challanStatus: dc.status,
        },
      });

      if (totalRet > 0 || dc.actualReturnDate || dc.status === 'RETURNED' || dc.status === 'CLOSED' || dc.status === 'PARTIALLY_RETURNED') {
        events.push({
          id: `evt-dc-ret-${dc.id || idx}`,
          type: 'DC_RETURNED',
          timestamp: dc.actualReturnDate || dc.dispatchDate,
          actor: `${vName} -> Stores Inward (QC)`,
          title: `Received from Vendor: ${dc.challanNumber} (${vName})`,
          details: {
            challanNumber: dc.challanNumber,
            receivedFromVendor: vName,
            subcontractProcess: pName,
            receivedDateTime: dc.actualReturnDate ? new Date(dc.actualReturnDate).toLocaleString() : 'Recorded Inward',
            receivedQuantity: `${totalRet.toFixed(2)} Units`,
            qcPassedQuantity: `${totalPassed.toFixed(2)} Units Passed`,
            qcRejectedQuantity: totalRejected > 0 ? `${totalRejected.toFixed(2)} Units Rejected (Rework)` : '0 Units',
            deliveryTurnaround: dc.deliveryTurnaround || 'Recorded Inward',
            balancePendingAtVendor: `${Math.max(0, totalDisp - totalRet).toFixed(2)} Units`,
            returnStatus: dc.status === 'CLOSED' || dc.status === 'RETURNED' ? 'Fully Returned' : 'Partially Returned',
          },
        });
      }
    });

    // 3. Sent to Rework Vendor & 4. Received from Rework Vendor Events
    const allReworks = deliveryChallansDto.flatMap((d) => d.reworkItems || []).concat(
      reworkItems.map((rw) => {
        const isSame = !rw.reworkDcId || rw.originalVendorId === (rw.reworkDc?.vendorId || rw.originalVendorId);
        const rwVendor = rw.reworkDc?.vendor?.name || (isSame ? rw.originalVendorName : 'Alternative Vendor');
        const rwDcNum = rw.reworkDcNumber || (rw.reworkStatus === 'RE_DISPATCHED' ? rw.sourceDcNumber : 'Pending');
        const rwDispDate = rw.reworkDc?.dispatchDate
          ? new Date(rw.reworkDc.dispatchDate).toISOString()
          : (rw.reworkStatus === 'RE_DISPATCHED' ? rw.updatedAt?.toISOString() : undefined);
        const rwRetDate = rw.reworkDc?.actualReturnDate
          ? new Date(rw.reworkDc.actualReturnDate).toISOString()
          : undefined;

        let summary = '';
        if (rw.reworkStatus === 'RE_DISPATCHED') {
          summary = isSame
            ? `Rework (${rw.rejectedQty} ${rw.uom}) sent to Same Vendor under DC ${rw.sourceDcNumber}${rwDispDate ? ` on ${new Date(rwDispDate).toLocaleDateString()}` : ''}${rwRetDate ? `, received on ${new Date(rwRetDate).toLocaleDateString()}` : ' (pending return)'}`
            : `Rework (${rw.rejectedQty} ${rw.uom}) sent to Another Vendor (${rwVendor}) under New DC ${rwDcNum}${rwDispDate ? ` on ${new Date(rwDispDate).toLocaleDateString()}` : ''}${rwRetDate ? `, received on ${new Date(rwRetDate).toLocaleDateString()}` : ' (pending return)'}`;
        } else {
          summary = `QC Defect: ${rw.rejectedQty} ${rw.uom} rejected (${rw.qcRemarks || 'Pending Rework'})`;
        }

        return {
          id: rw.id,
          sourceDcNumber: rw.sourceDcNumber,
          reworkDcNumber: rwDcNum,
          rejectedQty: Number(rw.rejectedQty || 0),
          uom: rw.uom || 'Units',
          isSameVendor: isSame,
          reworkVendorName: rwVendor,
          originalVendorName: rw.originalVendorName,
          reworkDispatchDate: rwDispDate,
          reworkActualReturnDate: rwRetDate,
          reworkStatus: rw.reworkStatus,
          qcRemarks: rw.qcRemarks,
          summary,
        };
      })
    );

    const dedupReworks = Array.from(new Map(allReworks.map((r) => [r.id, r])).values());

    dedupReworks.forEach((rw, idx) => {
      if (rw.reworkStatus === 'RE_DISPATCHED' || rw.reworkDispatchDate) {
        events.push({
          id: `evt-rw-disp-${rw.id || idx}`,
          type: 'REWORK_DISPATCHED',
          timestamp: rw.reworkDispatchDate || new Date().toISOString(),
          actor: `Stores QC -> ${rw.reworkVendorName} (${rw.isSameVendor ? 'Same Vendor' : 'Another Vendor'})`,
          title: rw.isSameVendor
            ? `Sent for Rework to Same Vendor (${rw.reworkVendorName}) under DC ${rw.reworkDcNumber || rw.sourceDcNumber}`
            : `Sent for Rework to Another Vendor (${rw.reworkVendorName}) under New DC ${rw.reworkDcNumber}`,
          details: {
            reworkDcNumber: rw.reworkDcNumber || rw.sourceDcNumber,
            sourceDcNumber: rw.sourceDcNumber,
            reworkVendor: rw.reworkVendorName,
            vendorClassification: rw.isSameVendor ? 'Same Vendor (Same DC)' : 'Another Vendor (New DC)',
            originalVendor: rw.originalVendorName || 'Initial Vendor',
            rejectedQuantitySent: `${rw.rejectedQty} ${rw.uom}`,
            reworkSentDateTime: rw.reworkDispatchDate ? new Date(rw.reworkDispatchDate).toLocaleString() : 'N/A',
            defectRemarks: rw.qcRemarks || 'Dimensional defect / QC rejection',
            reworkStatus: rw.reworkStatus,
          },
        });
      }

      if (rw.reworkActualReturnDate) {
        events.push({
          id: `evt-rw-ret-${rw.id || idx}`,
          type: 'REWORK_RETURNED',
          timestamp: rw.reworkActualReturnDate,
          actor: `${rw.reworkVendorName} -> Stores Inward (QC Cleared)`,
          title: rw.isSameVendor
            ? `Rework Received from Same Vendor: ${rw.reworkDcNumber || rw.sourceDcNumber} (${rw.reworkVendorName})`
            : `Rework Received from Another Vendor: ${rw.reworkDcNumber} (${rw.reworkVendorName})`,
          details: {
            reworkDcNumber: rw.reworkDcNumber || rw.sourceDcNumber,
            receivedFromVendor: rw.reworkVendorName,
            vendorClassification: rw.isSameVendor ? 'Received from Same Vendor' : 'Received from Another Vendor',
            reworkReceivedDateTime: new Date(rw.reworkActualReturnDate).toLocaleString(),
            reworkQuantityReceived: `${rw.rejectedQty} ${rw.uom}`,
            qcClearanceStatus: 'QC Cleared & Accepted into Stock',
          },
        });
      }
    });

    consumptionDto.forEach((c, idx) => {
      events.push({
        id: `evt-cons-${c.id || idx}`,
        type: 'FINAL_INSPECTION',
        timestamp: c.recordedAt,
        actor: c.recordedBy?.name || 'Production Shift Operator',
        title: `Shift Consumption Logged: ${c.consumedQuantity} ${c.unit || 'Units'}`,
        details: {
          consumedQuantity: `${c.consumedQuantity} ${c.unit || 'Units'}`,
          loggedDateTime: new Date(c.recordedAt).toLocaleString(),
          recordedBy: c.recordedBy?.name || 'Production Shift Team',
        },
      });
    });

    returnsDto.forEach((r, idx) => {
      const totalR = (r.items || []).reduce((s, it) => s + (Number(it.quantityReturned) || 0), 0);
      events.push({
        id: `evt-ret-${r.id || idx}`,
        type: 'DC_RETURNED',
        timestamp: r.returnedAt,
        actor: r.returnedBy?.name || 'Shop Floor Team',
        title: `Floor Material Return (${r.status})`,
        details: {
          returnStatus: r.status,
          returnedDateTime: new Date(r.returnedAt).toLocaleString(),
          quantityReturned: `${totalR.toFixed(2)} NOS`,
          returnedBy: r.returnedBy?.name || 'Production Floor',
        },
      });
    });

    events.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    const reconciliation = {
      totalIssuedKg: Number(finalRmUsageResponse.summary.totalIssued) || 0,
      totalConsumedKg: Number(finalRmUsageResponse.summary.totalConsumed) || 0,
      totalReturnedUsableKg: Number(finalRmUsageResponse.summary.totalReturned) || 0,
      totalScrapKg: 0,
      varianceKg: Number(finalRmUsageResponse.summary.variance) || 0,
      isBalanced: Boolean(finalRmUsageResponse.summary.isZeroLossVerified),
      uom: finalRmUsageResponse.summary.uom || (sc.rmItems && sc.rmItems[0]?.weightUnit) || 'NOS',
    };

    return {
      sc: scMeta,
      po: poMeta,
      rmRequests: rmRequestsDto,
      childItems,
      issues: issuesDto,
      receipts: receiptsDto,
      consumption: consumptionDto,
      returns: returnsDto,
      additionalMaterial: additionalMaterialDto,
      inventoryTransactions: inventoryTransactionsDto,
      productionProcesses,
      deliveryChallans: deliveryChallansDto,
      dcMovements: dcMovementsDto,
      reworkItems: dedupReworks,
      vendors,
      finalRmUsage: {
        summary: finalRmUsageResponse.summary,
        items: finalRmUsageResponse.items,
      },
      events,
      reconciliation,
      masterData: {
        scCode: scMeta.scNumber,
        poNumber: poMeta.poNumber,
        customerName: poMeta.customer?.name || '',
        poReceivedDate: poMeta.poReceivedDate || null,
        nomenclature: scMeta.productName,
        drawingNumber: scMeta.drawingNumber || 'N/A',
        fulfillmentStatus: this.mapToCanonicalStage(scMeta.status),
      },
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Phase 20.4 — Build the comprehensive, top-level PO Consolidated Traceability API.
   * Aggregates all child SCs tied to a Purchase Order, computing macro-level summaries,
   * child SC breakdowns, cumulative RM usage, inventory transaction activity, production routing,
   * delivery challans, and engaged vendors across the entire order.
   */
  async getConsolidatedPoTraceability(poInput: string): Promise<ConsolidatedPoTraceabilityDto> {
    const trimmedInput = (poInput || '').trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmedInput);

    let po = await this.poRepo.findOne({
      where: isUuid ? { id: trimmedInput } : { poNumber: trimmedInput },
      relations: { customer: true },
    });

    if (!po && !isUuid) {
      po = await this.poRepo
        .createQueryBuilder('po')
        .leftJoinAndSelect('po.customer', 'customer')
        .where('LOWER(po.poNumber) = LOWER(:poNumber)', { poNumber: trimmedInput })
        .getOne();
    }

    if (!po) {
      throw new NotFoundException(`Purchase Order with identifier "${poInput}" not found`);
    }

    const poId = po.id;

    const scs = await this.scRepo.find({
      where: { poId },
      relations: {
        rmItems: true,
        materialIssues: { items: true },
        materialConsumptions: true,
        materialReturns: { items: true, returnedBy: true },
      },
      order: { createdAt: 'ASC' },
    });
    const scIds = scs.map((s) => s.id);

    // Fetch General Issues linked to child SCs or PO
    const generalIssues = await this.generalIssueRepo.find({
      where: [
        ...(scIds.length > 0 ? [{ scId: In(scIds), status: GeneralIssueStatus.ISSUED }] : []),
        { poId, status: GeneralIssueStatus.ISSUED },
      ],
      relations: { items: true },
    });

    const giMap = new Map<string, number>();
    const giIds: string[] = [];
    generalIssues.forEach((gi) => {
      giIds.push(gi.id);
      if (gi.scId) {
        let total = giMap.get(gi.scId) || 0;
        (gi.items || []).forEach((item) => {
          total += Number(item.quantityIssued) || 0;
        });
        giMap.set(gi.scId, QuantityCalculator.roundDecimal(total));
      }
    });

    // Delivery Challans linked to child SCs
    let deliveryChallans: DeliveryChallan[] = [];
    if (scIds.length > 0) {
      deliveryChallans = await this.deliveryChallanRepo.find({
        where: [
          { scId: In(scIds) },
          { items: { scId: In(scIds) } }
        ],
        relations: { vendor: true, process: true, items: { product: true } },
        order: { dispatchDate: 'ASC' },
      });
    }
    const dcIds = deliveryChallans.map((d) => d.id);

    // Stock Transactions tied to PO or its child components
    const issueIds: string[] = [];
    const returnIds: string[] = [];
    scs.forEach((sc) => {
      (sc.materialIssues || []).forEach((i) => issueIds.push(i.id));
      (sc.materialReturns || []).forEach((r) => returnIds.push(r.id));
    });

    const relatedIds = Array.from(
      new Set([po.id, ...scIds, ...issueIds, ...returnIds, ...dcIds, ...giIds].filter(Boolean)),
    );

    let stockTransactions: StockTransaction[] = [];
    if (relatedIds.length > 0) {
      stockTransactions = await this.stockTransactionRepo.find({
        where: { referenceId: In(relatedIds) },
        relations: { product: true, createdBy: true },
        order: { createdAt: 'DESC' },
      });
    }

    // Process Steps definition
    const allProcesses = await this.processRepo.find({
      where: { isActive: true },
      order: { sequenceNumber: 'ASC' },
    });
    const activeProcesses: ConsolidatedProcessStepDto[] = allProcesses.map((p) => {
      const linkedDcs = deliveryChallans.filter((dc) => dc.processId === p.id || dc.items?.some((i) => i.processId === p.id));
      const vendorsForProcess = Array.from(
        new Set(linkedDcs.map((dc) => dc.vendor?.name).filter(Boolean)),
      ) as string[];

      let status = 'INTERNAL_OR_PENDING';
      if (linkedDcs.length > 0) {
        const allClosed = linkedDcs.every(
          (dc) => dc.status === DeliveryChallanStatus.CLOSED || dc.status === DeliveryChallanStatus.RETURNED,
        );
        const anyDispatched = linkedDcs.some(
          (dc) => dc.status === DeliveryChallanStatus.DISPATCHED || dc.status === DeliveryChallanStatus.PARTIALLY_RETURNED,
        );
        if (allClosed) {
          status = 'COMPLETED';
        } else if (anyDispatched) {
          status = 'DISPATCHED';
        } else {
          status = 'OPEN';
        }
      }

      return {
        processId: p.id,
        name: p.name,
        code: p.code,
        sequenceNumber: p.sequenceNumber,
        allowsOutsideVendor: p.allowsOutsideVendor,
        status,
        deliveryChallanCount: linkedDcs.length,
        vendorNames: vendorsForProcess,
      };
    });

    // Deduplicated Vendors across all child SC DCs
    const vendorMap = new Map<string, { vendor: Vendor; total: number; active: number }>();
    deliveryChallans.forEach((dc) => {
      if (dc.vendor) {
        let entry = vendorMap.get(dc.vendor.id);
        if (!entry) {
          entry = { vendor: dc.vendor, total: 0, active: 0 };
          vendorMap.set(dc.vendor.id, entry);
        }
        entry.total++;
        if (dc.status !== DeliveryChallanStatus.CLOSED && dc.status !== DeliveryChallanStatus.RETURNED) {
          entry.active++;
        }
      }
    });

    const vendors: ConsolidatedVendorDto[] = Array.from(vendorMap.values()).map((v) => ({
      id: v.vendor.id,
      name: v.vendor.name,
      code: v.vendor.code,
      contactPerson: v.vendor.contactPerson || undefined,
      email: v.vendor.email || undefined,
      phone: v.vendor.phone || undefined,
      totalChallans: v.total,
      activeChallans: v.active,
    }));

    // Map Child Component Nodes and accumulate metrics
    const statusBreakdown: Record<string, number> = {};
    const childComponents: PoChildComponentNodeDto[] = [];

    let totalOriginalRm = 0;
    let totalInitialIssued = 0;
    let totalAdditionalIssued = 0;
    let totalIssued = 0;
    let totalConsumed = 0;
    let totalReturned = 0;
    let totalPendingReturn = 0;
    let totalFinalRmUsed = 0;
    let totalVariance = 0;
    let openScCount = 0;
    let completedScCount = 0;
    let closedScCount = 0;
    let totalTargetQuantity = 0;
    let completedTargetQuantity = 0;

    for (const sc of scs) {
      statusBreakdown[sc.status] = (statusBreakdown[sc.status] || 0) + 1;
      const targetQty = Number(sc.targetQuantity) || 1;
      totalTargetQuantity += targetQty;

      const extraGI = giMap.get(sc.id) || 0;
      const metrics = this.computeScMetrics(sc, extraGI);

      if (metrics.lifecycleCategory === RmLifecycleCategory.OPEN) {
        openScCount++;
      } else if (metrics.lifecycleCategory === RmLifecycleCategory.COMPLETED) {
        completedScCount++;
        completedTargetQuantity += targetQty;
      } else if (metrics.lifecycleCategory === RmLifecycleCategory.CLOSED) {
        closedScCount++;
        completedTargetQuantity += targetQty;
      }

      const scFinalRmUsed = QuantityCalculator.roundDecimal(
        Math.max(0, metrics.originalRm + metrics.additionalIssued - metrics.totalReturned),
      );

      totalOriginalRm += metrics.originalRm;
      totalInitialIssued += metrics.initialIssued;
      totalAdditionalIssued += metrics.additionalIssued;
      totalIssued += metrics.totalIssued;
      totalConsumed += metrics.totalConsumed;
      totalReturned += metrics.totalReturned;
      totalPendingReturn += metrics.pendingReturn;
      totalFinalRmUsed += scFinalRmUsed;
      totalVariance += metrics.variance;

      const childDcs = deliveryChallans.filter((d) => d.scId === sc.id || d.items?.some((i) => i.scId === sc.id));
      const childVendors = Array.from(
        new Set(childDcs.map((d) => d.vendor?.name).filter(Boolean)),
      ) as string[];

      childComponents.push({
        scId: sc.id,
        scNumber: sc.scNumber,
        productName: sc.productName,
        drawingNumber: sc.drawingNumber,
        targetQuantity: targetQty,
        status: sc.status,
        lifecycleCategory: metrics.lifecycleCategory,
        rmSummary: {
          originalRm: metrics.originalRm,
          initialIssued: metrics.initialIssued,
          additionalRm: metrics.additionalIssued,
          totalIssued: metrics.totalIssued,
          totalConsumed: metrics.totalConsumed,
          totalReturned: metrics.totalReturned,
          pendingReturned: metrics.pendingReturn,
          finalRmUsed: scFinalRmUsed,
          variance: metrics.variance,
          isZeroLossVerified: metrics.isZeroLossVerified,
        },
        deliveryChallanCount: childDcs.length,
        vendorNames: childVendors,
        isZeroLossVerified: metrics.isZeroLossVerified,
        isPendingReconciliation: metrics.isPendingReconciliation,
        createdAt: new Date(sc.createdAt).toISOString(),
        completedAt: sc.completedAt ? new Date(sc.completedAt).toISOString() : undefined,
      });
    }

    const totalScCount = scs.length;
    totalTargetQuantity = QuantityCalculator.roundDecimal(totalTargetQuantity);
    completedTargetQuantity = QuantityCalculator.roundDecimal(completedTargetQuantity);

    const overallFulfillmentPercentage = totalTargetQuantity > 0
      ? QuantityCalculator.roundDecimal((completedTargetQuantity / totalTargetQuantity) * 100)
      : (totalScCount > 0 ? QuantityCalculator.roundDecimal(((completedScCount + closedScCount) / totalScCount) * 100) : 0);

    const totalOutstanding = QuantityCalculator.roundDecimal(
      Math.max(0, totalIssued - totalConsumed - totalReturned),
    );

    const isAllZeroLossVerified = childComponents.length > 0
      ? childComponents.every((c) => c.isZeroLossVerified)
      : true;

    // Inventory transactions aggregation
    let totalStockOut = 0;
    let totalStockIn = 0;
    stockTransactions.forEach((tx) => {
      const q = Number(tx.quantity) || 0;
      if (tx.transactionType === TransactionType.STOCK_OUT || tx.transactionType === TransactionType.STORES_ISSUE || tx.transactionType === TransactionType.DC_DISPATCH) {
        totalStockOut += q;
      } else if (tx.transactionType === TransactionType.STOCK_IN || tx.transactionType === TransactionType.RETURN || tx.transactionType === TransactionType.GRN_RECEIPT || tx.transactionType === TransactionType.DC_RETURN) {
        totalStockIn += q;
      }
    });

    // Delivery Challans summary
    let dispatchedChallans = 0;
    let closedChallans = 0;
    deliveryChallans.forEach((dc) => {
      if (dc.status === DeliveryChallanStatus.DISPATCHED || dc.status === DeliveryChallanStatus.PARTIALLY_RETURNED) {
        dispatchedChallans++;
      } else if (dc.status === DeliveryChallanStatus.CLOSED || dc.status === DeliveryChallanStatus.RETURNED) {
        closedChallans++;
      }
    });

    return {
      po: {
        id: po.id,
        poNumber: po.poNumber,
        externalReference: po.externalReference,
        referenceDate: po.referenceDate ? new Date(po.referenceDate).toISOString() : undefined,
        poReceivedDate: formatDateOnly(po.poReceivedDate),
        remarks: po.remarks,
        customer: po.customer
          ? {
              id: po.customer.id,
              code: po.customer.code,
              name: po.customer.name,
              email: po.customer.email,
              phone: po.customer.phone,
            }
          : undefined,
        createdAt: new Date(po.createdAt).toISOString(),
        updatedAt: new Date(po.updatedAt).toISOString(),
      },
      summary: {
        totalScCount,
        openScCount,
        completedScCount,
        closedScCount,
        totalTargetQuantity,
        completedTargetQuantity,
        overallFulfillmentPercentage,
      },
      rmSummary: {
        totalOriginalRm: QuantityCalculator.roundDecimal(totalOriginalRm),
        totalInitialIssued: QuantityCalculator.roundDecimal(totalInitialIssued),
        totalAdditionalIssued: QuantityCalculator.roundDecimal(totalAdditionalIssued),
        totalIssued: QuantityCalculator.roundDecimal(totalIssued),
        totalConsumed: QuantityCalculator.roundDecimal(totalConsumed),
        totalReturned: QuantityCalculator.roundDecimal(totalReturned),
        totalPendingReturn: QuantityCalculator.roundDecimal(totalPendingReturn),
        totalOutstanding,
        totalFinalRmUsed: QuantityCalculator.roundDecimal(totalFinalRmUsed),
        totalVariance: QuantityCalculator.roundDecimal(totalVariance),
        isAllZeroLossVerified,
      },
      inventorySummary: {
        totalTransactions: stockTransactions.length,
        totalStockOut: QuantityCalculator.roundDecimal(totalStockOut),
        totalStockIn: QuantityCalculator.roundDecimal(totalStockIn),
        transactions: stockTransactions.map((tx) => ({
          id: tx.id,
          transactionType: tx.transactionType,
          quantity: Number(tx.quantity) || 0,
          referenceType: tx.referenceType,
          referenceId: tx.referenceId,
          createdAt: new Date(tx.createdAt).toISOString(),
          createdBy: tx.createdBy ? { id: tx.createdBy.id, name: tx.createdBy.name } : undefined,
          product: tx.product ? { id: tx.product.id, name: tx.product.name } : undefined,
          remarks: tx.remarks,
        })),
      },
      productionStatus: {
        totalTargetQuantity,
        completedTargetQuantity,
        statusBreakdown,
        activeProcesses,
      },
      deliveryChallans: {
        totalChallans: deliveryChallans.length,
        dispatchedChallans,
        closedChallans,
        items: deliveryChallans.flatMap((dc) => {
          const scIdsInDc = new Set<string | undefined>(dc.items?.map(i => i.scId).filter((id): id is string => Boolean(id)));
          if (dc.scId) scIdsInDc.add(dc.scId);
          if (scIdsInDc.size === 0) scIdsInDc.add(undefined);
          return Array.from(scIdsInDc).filter(id => !id || scIds.includes(id)).map(scIdForDc => ({
            id: dc.id,
            challanNumber: dc.challanNumber,
            type: dc.type,
            status: dc.status,
            dispatchDate: new Date(dc.dispatchDate).toISOString(),
            expectedReturnDate: dc.expectedReturnDate ? new Date(dc.expectedReturnDate).toISOString() : undefined,
            actualReturnDate: dc.actualReturnDate ? new Date(dc.actualReturnDate).toISOString() : undefined,
            vendor: dc.vendor ? { id: dc.vendor.id, name: dc.vendor.name, code: dc.vendor.code } : undefined,
            process: dc.process ? { id: dc.process.id, name: dc.process.name, code: dc.process.code } : undefined,
            items: (dc.items || []).filter(item => item.scId === scIdForDc || dc.scId === scIdForDc || (!item.scId && !dc.scId)).map((item) => {
              const quantityDispatched = Number(item.quantityDispatched) || 0;
              const quantityReturned = Number(item.quantityReturned) || 0;
              const balanceQuantity = QuantityCalculator.roundDecimal(Math.max(0, quantityDispatched - quantityReturned));
              return {
                id: item.id,
                productId: item.productId ?? undefined,
                productName: item.product?.name,
                quantityDispatched,
                quantityReturned,
                balanceQuantity,
              };
            }),
          }));
        }),
      },
      vendors,
      childComponents,
      generatedAt: new Date().toISOString(),

      // Pre-calculated fields for PO Macro-Traceability Dashboard UI
      kpis: {
        totalScs: totalScCount,
        overallFulfillmentPercentage,
        cumulativeMaterialWeightKg: QuantityCalculator.roundDecimal(totalOriginalRm),
        activeVendorDispatches: dispatchedChallans,
      },
      poNumber: po.poNumber,
      customerName: po.customer?.name || '',
      poReceivedDate: formatDateOnly(po.poReceivedDate),
      poDate: po.referenceDate ? new Date(po.referenceDate).toISOString() : (po.createdAt ? new Date(po.createdAt).toISOString() : ''),
      targetDeliveryDate: po.referenceDate ? new Date(po.referenceDate).toISOString() : '',
      scs: childComponents.map((c) => ({
        scId: c.scNumber || c.scId,
        scNumber: c.scNumber,
        rawScId: c.scId,
        nomenclature: c.productName || c.scNumber,
        quantityOrdered: c.targetQuantity,
        quantityCompleted: c.rmSummary.totalConsumed || 0,
        status: this.mapToCanonicalStage(c.status, c.rmSummary),
      })),
      materialChartData: [
        {
          materialCategory: 'Raw Material',
          requestedKg: QuantityCalculator.roundDecimal(totalOriginalRm + totalAdditionalIssued),
          consumedKg: QuantityCalculator.roundDecimal(totalConsumed),
        },
      ],
      statusDistribution: this.buildCanonicalStatusDistribution(childComponents),
      dcLogs: deliveryChallans.map((dc) => {
        const matchingSc = scs.find((s) => s.id === dc.scId || dc.items?.some((i) => i.scId === s.id));
        return {
          dcNumber: dc.challanNumber,
          scReference: matchingSc ? matchingSc.scNumber : (dc.scId ? `SC: ${String(dc.scId).slice(0, 8)}...` : 'General / Multi-SC'),
          vendorName: dc.vendor?.name || 'N/A',
          dispatchDate: dc.dispatchDate ? new Date(dc.dispatchDate).toISOString() : '',
          expectedReturnDate: dc.expectedReturnDate ? new Date(dc.expectedReturnDate).toISOString() : '',
          status: dc.status === DeliveryChallanStatus.DISPATCHED ? 'ISSUED' : (dc.status === DeliveryChallanStatus.PARTIALLY_RETURNED ? 'PARTIAL_RETURN' : (dc.status === DeliveryChallanStatus.CLOSED || dc.status === DeliveryChallanStatus.RETURNED ? 'CLOSED' : 'DRAFT')),
        };
      }),
    };
  }

  private mapToCanonicalStage(status: string, rmSummary?: any): string {
    const s = (status || '').toUpperCase().trim();
    if (rmSummary && rmSummary.totalIssued > 0 && rmSummary.originalRm > 0 && rmSummary.totalIssued < rmSummary.originalRm) {
      return 'Stores Issued Partially';
    }
    if (s === 'DRAFT' || s === 'PENDING') return 'Draft';
    if (s === 'SUBMITTED' || s === 'DESIGN_ISSUED' || s === 'STORES_PENDING') return 'Stores Pending';
    if (s === 'PARTIALLY_ISSUED' || s === 'STORES_ISSUED_PARTIALLY') return 'Stores Issued Partially';
    if (s === 'PRODUCTION_PENDING') return 'Stores Issued';
    if (s === 'PRODUCTION_RECEIVED') return 'Production Received';
    if (s === 'ISSUED' || s === 'STORES_ISSUED') {
      if (rmSummary && rmSummary.totalConsumed > 0) return 'Production Received';
      return 'Stores Issued';
    }
    if (s === 'IN_PRODUCTION' || s === 'COMPLETED' || s === 'CLOSED' || s === 'ADDITIONAL_REQUEST') {
      return 'Production Received';
    }
    return 'Draft';
  }

  private buildCanonicalStatusDistribution(childComponents: PoChildComponentNodeDto[]) {
    const counts: Record<string, number> = {
      'Draft': 0,
      'Stores Pending': 0,
      'Stores Issued Partially': 0,
      'Stores Issued': 0,
      'Production Received': 0,
    };
    const colors: Record<string, string> = {
      'Draft': '#94a3b8',
      'Stores Pending': '#f59e0b',
      'Stores Issued Partially': '#8b5cf6',
      'Stores Issued': '#3b82f6',
      'Production Received': '#10b981',
    };

    childComponents.forEach((c) => {
      const stage = this.mapToCanonicalStage(c.status, c.rmSummary);
      counts[stage] = (counts[stage] || 0) + 1;
    });

    return Object.entries(counts)
      .filter(([_, value]) => value > 0)
      .map(([name, value]) => ({
        name,
        value,
        color: colors[name] || '#3b82f6',
      }));
  }

  /**
   * Phase 20.5 — Aggregates and reports comprehensive vendor traceability.
   * Tracks total DCs, open DCs, closed DCs, overdue DCs, items in custody,
   * associated processes, turnaround times, and SLA compliance.
   */
  async getVendorTraceability(vendorId: string): Promise<VendorTraceabilityResponseDto> {
    const vendor = await this.vendorRepo.findOne({ where: { id: vendorId } });
    if (!vendor) {
      throw new NotFoundException(`Vendor with ID "${vendorId}" was not found.`);
    }

    const dcs = await this.deliveryChallanRepo.find({
      where: { vendorId },
      relations: {
        sc: { purchaseOrder: true },
        process: true,
        items: { product: true },
      },
      order: { dispatchDate: 'DESC' },
    });

    const reworkItems = await this.reworkRepo.find({
      where: { originalVendorId: vendorId },
    });
    const reworkByDcId = new Map<string, number>();
    let totalReworkUnitsCount = 0;
    for (const rw of reworkItems) {
      const qty = Number(rw.rejectedQty) || 0;
      totalReworkUnitsCount += qty;
      const current = reworkByDcId.get(rw.sourceDcId) || 0;
      reworkByDcId.set(rw.sourceDcId, current + qty);
    }

    const slas = await this.vendorSlaRepo.find({
      where: { vendorId, isActive: true },
    });
    const slaByProcessId = new Map<string, number>();
    for (const sla of slas) {
      slaByProcessId.set(sla.processId, sla.slaDays);
    }

    let openDcCount = 0;
    let closedDcCount = 0;
    let overdueDcCount = 0;
    let totalReworkDcsCount = 0;
    let totalDispatchedQty = 0;
    let totalReturnedQty = 0;

    let turnaroundDaysSum = 0;
    let turnaroundCount = 0;

    let evaluatedCount = 0;
    let breachedCount = 0;

    const challanBreakdown: VendorChallanBreakdownDto[] = [];
    const itemCustodyMap = new Map<
      string,
      {
        productId: string;
        productName: string;
        totalDispatched: number;
        totalReturned: number;
      }
    >();

    const processMap = new Map<
      string,
      {
        processId: string;
        processCode: string;
        processName: string;
        totalDcCount: number;
        openDcCount: number;
        totalDispatchedQty: number;
        totalReturnedQty: number;
      }
    >();

    for (const dc of dcs) {
      const isClosed =
        dc.status === DeliveryChallanStatus.CLOSED ||
        dc.status === DeliveryChallanStatus.RETURNED;

      if (isClosed) {
        closedDcCount++;
      } else {
        openDcCount++;
      }

      const isOverdue =
        !isClosed &&
        !!dc.expectedReturnDate &&
        new Date(dc.expectedReturnDate).getTime() < Date.now();

      if (isOverdue) {
        overdueDcCount++;
      }

      let actualTimeTakenDays: number | null = null;
      if (dc.actualReturnDate && dc.dispatchDate) {
        const diffMs =
          new Date(dc.actualReturnDate).getTime() -
          new Date(dc.dispatchDate).getTime();
        actualTimeTakenDays = QuantityCalculator.roundDecimal(
          Math.max(0, diffMs / (1000 * 60 * 60 * 24)),
        );
        turnaroundDaysSum += actualTimeTakenDays;
        turnaroundCount++;
      }

      const effectiveProcessId = dc.processId || (dc.items && dc.items.length > 0 ? dc.items[0].processId : null);
      const effectiveScId = dc.scId || (dc.items && dc.items.length > 0 ? dc.items[0].scId : null);

      const slaDays = effectiveProcessId ? (slaByProcessId.get(effectiveProcessId) ?? null) : null;

      // Quality rejection / rework detection
      const itemsQcRejected = (dc.items || []).reduce(
        (sum, item) => sum + (Number(item.qcRejectedQty) || 0),
        0,
      );
      const reworkQtyFromMap = reworkByDcId.get(dc.id) || 0;
      const effectiveReworkQty = QuantityCalculator.roundDecimal(
        Math.max(reworkQtyFromMap, itemsQcRejected),
      );
      const hasRework = effectiveReworkQty > 0;
      if (hasRework) {
        totalReworkDcsCount++;
        if (!reworkByDcId.has(dc.id)) {
          totalReworkUnitsCount += itemsQcRejected;
        }
      }

      let isTurnaroundBreached = false;
      if (isClosed) {
        if (dc.expectedReturnDate && dc.actualReturnDate) {
          isTurnaroundBreached =
            new Date(dc.actualReturnDate).getTime() >
            new Date(dc.expectedReturnDate).getTime();
        } else if (slaDays !== null && actualTimeTakenDays !== null) {
          isTurnaroundBreached = actualTimeTakenDays > slaDays;
        }
      } else {
        if (isOverdue) {
          isTurnaroundBreached = true;
        }
      }

      // Quality failure breaches SLA adherence
      const isQualityBreached = hasRework;
      const isSlaBreached = isTurnaroundBreached || isQualityBreached;

      let slaBreachReason: string = 'ON_TRACK';
      if (isTurnaroundBreached && isQualityBreached) {
        slaBreachReason = 'OVERDUE_AND_REWORK';
      } else if (isTurnaroundBreached) {
        slaBreachReason = 'TURNAROUND_OVERDUE';
      } else if (isQualityBreached) {
        slaBreachReason = 'QUALITY_REWORK';
      }

      if (isClosed || isOverdue || hasRework) {
        evaluatedCount++;
        if (isSlaBreached) breachedCount++;
      }

      const dcItems: VendorDcItemDto[] = (dc.items || []).map((item) => {
        const dispatched = Number(item.quantityDispatched) || 0;
        const returned = Number(item.quantityReturned) || 0;
        const balance = QuantityCalculator.roundDecimal(
          Math.max(0, dispatched - returned),
        );

        totalDispatchedQty += dispatched;
        totalReturnedQty += returned;

        const prodId = item.productId || 'UNKNOWN';
        const prodName = item.product?.name ?? 'Unknown Product';

        let existingItem = itemCustodyMap.get(prodId);
        if (!existingItem) {
          existingItem = {
            productId: prodId,
            productName: prodName,
            totalDispatched: 0,
            totalReturned: 0,
          };
          itemCustodyMap.set(prodId, existingItem);
        }
        existingItem.totalDispatched += dispatched;
        existingItem.totalReturned += returned;

        return {
          id: item.id,
          productId: prodId,
          productName: prodName,
          quantityDispatched: dispatched,
          quantityReturned: returned,
          balanceInCustody: balance,
        };
      });

      if (effectiveProcessId) {
        let existingProc = processMap.get(effectiveProcessId);
        if (!existingProc) {
          const procObj = dc.process || (dc.items?.[0]?.process ?? null);
          existingProc = {
            processId: effectiveProcessId,
            processCode: procObj?.code ?? 'UNKNOWN',
            processName: procObj?.name ?? 'Unknown Process',
            totalDcCount: 0,
            openDcCount: 0,
            totalDispatchedQty: 0,
            totalReturnedQty: 0,
          };
          processMap.set(effectiveProcessId, existingProc);
        }
        existingProc.totalDcCount++;
        if (!isClosed) {
          existingProc.openDcCount++;
        }
        for (const item of dcItems) {
          existingProc.totalDispatchedQty += item.quantityDispatched;
          existingProc.totalReturnedQty += item.quantityReturned;
        }
      }

      challanBreakdown.push({
        dcId: dc.id,
        challanNumber: dc.challanNumber,
        type: dc.type,
        status: dc.status,
        givenDate: new Date(dc.dispatchDate).toISOString(),
        expectedReturnDate: dc.expectedReturnDate
          ? new Date(dc.expectedReturnDate).toISOString()
          : null,
        actualReceiptDate: dc.actualReturnDate
          ? new Date(dc.actualReturnDate).toISOString()
          : null,
        actualTimeTakenDays,
        isOverdue,
        slaDays,
        isSlaBreached,
        hasRework,
        reworkQty: effectiveReworkQty,
        slaBreachReason,
        scNumber: dc.sc?.scNumber ?? (dc.items?.[0]?.sc?.scNumber ?? null),
        scId: effectiveScId,
        poNumber: dc.sc?.purchaseOrder?.poNumber ?? (dc.items?.[0]?.sc?.purchaseOrder?.poNumber ?? null),
        poId: dc.sc?.purchaseOrder?.id ?? (dc.items?.[0]?.sc?.purchaseOrder?.id ?? null),
        processName: dc.process?.name ?? (dc.items?.[0]?.process?.name ?? null),
        processCode: dc.process?.code ?? (dc.items?.[0]?.process?.code ?? null),
        processId: effectiveProcessId,
        items: dcItems,
      });
    }

    const netBalanceInCustody = QuantityCalculator.roundDecimal(
      Math.max(0, totalDispatchedQty - totalReturnedQty),
    );

    const averageTurnaroundDays =
      turnaroundCount > 0
        ? QuantityCalculator.roundDecimal(turnaroundDaysSum / turnaroundCount)
        : 0;

    const slaComplianceRate =
      evaluatedCount > 0
        ? QuantityCalculator.roundDecimal(
            Math.max(0, ((evaluatedCount - breachedCount) / evaluatedCount) * 100),
          )
        : 100;

    const itemsInCustody: VendorItemInCustodyDto[] = Array.from(
      itemCustodyMap.values(),
    )
      .map((item) => ({
        productId: item.productId,
        productName: item.productName,
        totalDispatched: QuantityCalculator.roundDecimal(item.totalDispatched),
        totalReturned: QuantityCalculator.roundDecimal(item.totalReturned),
        balanceInCustody: QuantityCalculator.roundDecimal(
          Math.max(0, item.totalDispatched - item.totalReturned),
        ),
      }))
      .filter((item) => item.balanceInCustody > 0);

    const associatedProcesses: VendorAssociatedProcessDto[] = Array.from(
      processMap.values(),
    ).map((proc) => ({
      processId: proc.processId,
      processCode: proc.processCode,
      processName: proc.processName,
      totalDcCount: proc.totalDcCount,
      openDcCount: proc.openDcCount,
      totalDispatchedQty: QuantityCalculator.roundDecimal(proc.totalDispatchedQty),
      totalReturnedQty: QuantityCalculator.roundDecimal(proc.totalReturnedQty),
      balanceInCustody: QuantityCalculator.roundDecimal(
        Math.max(0, proc.totalDispatchedQty - proc.totalReturnedQty),
      ),
    }));

    return {
      vendor: {
        id: vendor.id,
        code: vendor.code,
        name: vendor.name,
        category: vendor.category,
        contactPerson: vendor.contactPerson,
        email: vendor.email,
        phone: vendor.phone,
        address: vendor.address,
        isActive: vendor.isActive,
      },
      summary: {
        totalDcCount: dcs.length,
        openDcCount,
        closedDcCount,
        overdueDcCount,
        totalDispatchedQty: QuantityCalculator.roundDecimal(totalDispatchedQty),
        totalReturnedQty: QuantityCalculator.roundDecimal(totalReturnedQty),
        netBalanceInCustody,
        averageTurnaroundDays,
        slaComplianceRate,
        reworkDcsCount: totalReworkDcsCount,
        reworkUnitsCount: QuantityCalculator.roundDecimal(totalReworkUnitsCount),
      },
      challanBreakdown,
      itemsInCustody,
      associatedProcesses,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Phase 20.5 — Aggregates global vendor performance analytics across all vendors.
   * Computes overall SLA compliance, average turnaround duration, DC ageing distribution,
   * and individual vendor performance rankings.
   */
  async getVendorPerformanceAnalytics(): Promise<VendorPerformanceAnalyticsResponseDto> {
    const vendors = await this.vendorRepo.find({
      order: { name: 'ASC' },
    });

    // 1. DC Performance, Custody, and SLA Evaluation per vendor and globally
    const dcStatsQuery = `
      WITH dc_item_agg AS (
        SELECT
          challan_id,
          COALESCE(SUM(GREATEST(0, COALESCE(quantity_dispatched, 0) - COALESCE(quantity_returned, 0))), 0) AS balance_qty,
          COALESCE(SUM(COALESCE(qc_rejected_qty, 0)), 0) AS item_qc_rejected_qty
        FROM delivery_challan_items
        GROUP BY challan_id
      ),
      dc_rework_agg AS (
        SELECT
          source_dc_id,
          COALESCE(SUM(COALESCE(rejected_qty, 0)), 0) AS rework_rejected_qty
        FROM dc_rework_items
        GROUP BY source_dc_id
      ),
      dc_enriched AS (
        SELECT
          dc.id,
          dc.vendor_id,
          dc.status,
          dc.dispatch_date,
          dc.expected_return_date,
          dc.actual_return_date,
          dc.process_id,
          COALESCE(dia.balance_qty, 0) AS balance_qty,
          CASE WHEN COALESCE(dra.rework_rejected_qty, 0) > 0 OR COALESCE(dia.item_qc_rejected_qty, 0) > 0 THEN 1 ELSE 0 END AS has_rework,
          CASE WHEN dc.status IN ('CLOSED', 'RETURNED') THEN 1 ELSE 0 END AS is_closed,
          CASE WHEN dc.status NOT IN ('CLOSED', 'RETURNED') AND dc.expected_return_date IS NOT NULL AND dc.expected_return_date < NOW() THEN 1 ELSE 0 END AS is_overdue,
          CASE
            WHEN dc.status IN ('CLOSED', 'RETURNED') AND dc.actual_return_date IS NOT NULL AND dc.dispatch_date IS NOT NULL THEN
              ROUND(GREATEST(0, (EXTRACT(EPOCH FROM (dc.actual_return_date - dc.dispatch_date)) / 86400.0))::numeric, 3)
            ELSE NULL
          END AS actual_time_taken,
          vs.sla_days
        FROM delivery_challans dc
        LEFT JOIN dc_item_agg dia ON dia.challan_id = dc.id
        LEFT JOIN dc_rework_agg dra ON dra.source_dc_id = dc.id
        LEFT JOIN vendor_slas vs ON vs.vendor_id = dc.vendor_id AND vs.process_id = dc.process_id AND vs.is_active = true
      ),
      dc_evaluated AS (
        SELECT
          e.*,
          CASE
            WHEN e.is_closed = 1 THEN 1
            WHEN e.is_overdue = 1 OR e.has_rework = 1 THEN 1
            ELSE 0
          END AS is_evaluated,
          CASE
            WHEN e.is_closed = 1 THEN
              CASE
                WHEN e.has_rework = 1 THEN 1
                WHEN e.expected_return_date IS NOT NULL AND e.actual_return_date IS NOT NULL AND e.actual_return_date > e.expected_return_date THEN 1
                WHEN e.expected_return_date IS NULL AND e.sla_days IS NOT NULL AND e.actual_time_taken IS NOT NULL AND e.actual_time_taken > e.sla_days THEN 1
                ELSE 0
              END
            WHEN e.is_overdue = 1 OR e.has_rework = 1 THEN 1
            ELSE 0
          END AS is_breached
        FROM dc_enriched e
      )
      SELECT
        vendor_id,
        COUNT(id) AS total_dcs,
        SUM(CASE WHEN is_closed = 0 THEN 1 ELSE 0 END) AS open_dcs,
        SUM(CASE WHEN is_closed = 1 THEN 1 ELSE 0 END) AS closed_dcs,
        SUM(CASE WHEN is_overdue = 1 THEN 1 ELSE 0 END) AS overdue_dcs,
        SUM(CASE WHEN is_closed = 0 THEN balance_qty ELSE 0 END) AS custody_qty,
        SUM(CASE WHEN is_closed = 1 AND actual_time_taken IS NOT NULL THEN actual_time_taken ELSE 0 END) AS turnaround_days_sum,
        SUM(CASE WHEN is_closed = 1 AND actual_time_taken IS NOT NULL THEN 1 ELSE 0 END) AS turnaround_dcs_count,
        SUM(is_evaluated) AS evaluated_dcs,
        SUM(is_breached) AS breached_dcs
      FROM dc_evaluated
      GROUP BY vendor_id;
    `;

    // 2. Rework item units & distinct DC count per vendor
    const reworkQuery = `
      WITH rework_from_items AS (
        SELECT
          rw.original_vendor_id AS vendor_id,
          rw.source_dc_id AS dc_id,
          SUM(COALESCE(rw.rejected_qty, 0)) AS qty
        FROM dc_rework_items rw
        WHERE rw.original_vendor_id IS NOT NULL
        GROUP BY rw.original_vendor_id, rw.source_dc_id
      ),
      fallback_from_qc AS (
        SELECT
          dc.vendor_id,
          dc.id AS dc_id,
          SUM(COALESCE(dci.qc_rejected_qty, 0)) AS qty
        FROM delivery_challans dc
        JOIN delivery_challan_items dci ON dci.challan_id = dc.id
        WHERE dc.vendor_id IS NOT NULL
          AND dci.qc_rejected_qty > 0
          AND NOT EXISTS (
            SELECT 1 FROM dc_rework_items rw WHERE rw.source_dc_id = dc.id
          )
        GROUP BY dc.vendor_id, dc.id
      ),
      combined_rework AS (
        SELECT * FROM rework_from_items
        UNION ALL
        SELECT * FROM fallback_from_qc
      )
      SELECT
        vendor_id,
        COUNT(DISTINCT dc_id) AS rework_dcs_count,
        COALESCE(SUM(qty), 0) AS rework_units_count
      FROM combined_rework
      GROUP BY vendor_id;
    `;

    // 3. Global Rework Summary (overall distinct rework DCs and total units)
    const reworkGlobalQuery = `
      WITH all_rework_dcs AS (
        SELECT source_dc_id AS dc_id, SUM(COALESCE(rejected_qty, 0)) AS qty
        FROM dc_rework_items
        GROUP BY source_dc_id
        UNION ALL
        SELECT dc.id AS dc_id, SUM(COALESCE(dci.qc_rejected_qty, 0)) AS qty
        FROM delivery_challans dc
        JOIN delivery_challan_items dci ON dci.challan_id = dc.id
        WHERE dci.qc_rejected_qty > 0
          AND NOT EXISTS (
            SELECT 1 FROM dc_rework_items rw WHERE rw.source_dc_id = dc.id
          )
        GROUP BY dc.id
      )
      SELECT
        COUNT(DISTINCT dc_id) AS total_rework_dcs,
        COALESCE(SUM(qty), 0) AS total_rework_units
      FROM all_rework_dcs;
    `;

    // 4. Ageing Distribution for Open DCs
    const ageingQuery = `
      WITH open_dc_balance AS (
        SELECT
          dc.id,
          GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - dc.dispatch_date)) / 86400.0)) AS age_days,
          COALESCE(SUM(GREATEST(0, COALESCE(dci.quantity_dispatched, 0) - COALESCE(dci.quantity_returned, 0))), 0) AS balance_qty
        FROM delivery_challans dc
        LEFT JOIN delivery_challan_items dci ON dci.challan_id = dc.id
        WHERE dc.status NOT IN ('CLOSED', 'RETURNED')
          AND dc.dispatch_date IS NOT NULL
        GROUP BY dc.id, dc.dispatch_date
      )
      SELECT
        COUNT(CASE WHEN age_days < 7 THEN 1 END) AS count_less_7,
        COALESCE(SUM(CASE WHEN age_days < 7 THEN balance_qty ELSE 0 END), 0) AS balance_less_7,
        COUNT(CASE WHEN age_days >= 7 AND age_days <= 14 THEN 1 END) AS count_7_14,
        COALESCE(SUM(CASE WHEN age_days >= 7 AND age_days <= 14 THEN balance_qty ELSE 0 END), 0) AS balance_7_14,
        COUNT(CASE WHEN age_days > 14 AND age_days <= 30 THEN 1 END) AS count_15_30,
        COALESCE(SUM(CASE WHEN age_days > 14 AND age_days <= 30 THEN balance_qty ELSE 0 END), 0) AS balance_15_30,
        COUNT(CASE WHEN age_days > 30 THEN 1 END) AS count_more_30,
        COALESCE(SUM(CASE WHEN age_days > 30 THEN balance_qty ELSE 0 END), 0) AS balance_more_30
      FROM open_dc_balance;
    `;

    const [dcStatsRows, reworkRows, reworkGlobalRows, ageingRows] = await Promise.all([
      this.deliveryChallanRepo.query(dcStatsQuery),
      this.deliveryChallanRepo.query(reworkQuery),
      this.deliveryChallanRepo.query(reworkGlobalQuery),
      this.deliveryChallanRepo.query(ageingQuery),
    ]);

    const dcStatsByVendor = new Map<string, any>();
    let totalDcs = 0;
    let openDcs = 0;
    let closedDcs = 0;
    let overdueDcs = 0;
    let totalCustodyQty = 0;
    let totalTurnaroundDays = 0;
    let closedWithDurationCount = 0;
    let evaluatedDcs = 0;
    let breachedDcs = 0;

    for (const row of dcStatsRows) {
      if (row.vendor_id) {
        dcStatsByVendor.set(row.vendor_id, row);
      }
      totalDcs += Number(row.total_dcs || 0);
      openDcs += Number(row.open_dcs || 0);
      closedDcs += Number(row.closed_dcs || 0);
      overdueDcs += Number(row.overdue_dcs || 0);
      totalCustodyQty += Number(row.custody_qty || 0);
      totalTurnaroundDays += Number(row.turnaround_days_sum || 0);
      closedWithDurationCount += Number(row.turnaround_dcs_count || 0);
      evaluatedDcs += Number(row.evaluated_dcs || 0);
      breachedDcs += Number(row.breached_dcs || 0);
    }

    const reworkByVendor = new Map<string, any>();
    for (const row of reworkRows) {
      if (row.vendor_id) {
        reworkByVendor.set(row.vendor_id, row);
      }
    }

    // Build per-vendor rankings
    const vendorRankings: VendorPerformanceRankingItemDto[] = [];
    for (const vendor of vendors) {
      const stats = dcStatsByVendor.get(vendor.id);
      const rework = reworkByVendor.get(vendor.id);

      const vTotal = Number(stats?.total_dcs || 0);
      const vOpen = Number(stats?.open_dcs || 0);
      const vClosed = Number(stats?.closed_dcs || 0);
      const vOverdue = Number(stats?.overdue_dcs || 0);
      const vCustody = Number(stats?.custody_qty || 0);
      const vTurnaroundSum = Number(stats?.turnaround_days_sum || 0);
      const vTurnaroundCount = Number(stats?.turnaround_dcs_count || 0);
      const vEvaluated = Number(stats?.evaluated_dcs || 0);
      const vBreached = Number(stats?.breached_dcs || 0);

      const vReworkDcs = Number(rework?.rework_dcs_count || 0);
      const vReworkUnits = Number(rework?.rework_units_count || 0);

      const vComplianceRate =
        vEvaluated > 0
          ? QuantityCalculator.roundDecimal(
              Math.max(0, ((vEvaluated - vBreached) / vEvaluated) * 100),
            )
          : 100;

      const vAvgTurnaround =
        vTurnaroundCount > 0
          ? QuantityCalculator.roundDecimal(vTurnaroundSum / vTurnaroundCount)
          : 0;

      vendorRankings.push({
        vendorId: vendor.id,
        vendorCode: vendor.code,
        vendorName: vendor.name,
        totalDcs: vTotal,
        openDcs: vOpen,
        closedDcs: vClosed,
        overdueDcs: vOverdue,
        slaComplianceRate: vComplianceRate,
        avgTurnaroundDays: vAvgTurnaround,
        activeItemsInCustody: QuantityCalculator.roundDecimal(vCustody),
        reworkDcsCount: vReworkDcs,
        reworkUnitsCount: QuantityCalculator.roundDecimal(vReworkUnits),
      });
    }

    // Sort rankings: highest SLA compliance first, then lowest overdue, then lowest rework, then highest total DCs
    vendorRankings.sort((a, b) => {
      if (b.slaComplianceRate !== a.slaComplianceRate) {
        return b.slaComplianceRate - a.slaComplianceRate;
      }
      if (a.overdueDcs !== b.overdueDcs) {
        return a.overdueDcs - b.overdueDcs;
      }
      if ((a.reworkDcsCount || 0) !== (b.reworkDcsCount || 0)) {
        return (a.reworkDcsCount || 0) - (b.reworkDcsCount || 0);
      }
      return b.totalDcs - a.totalDcs;
    });

    const overallSlaComplianceRate =
      evaluatedDcs > 0
        ? QuantityCalculator.roundDecimal(
            Math.max(0, ((evaluatedDcs - breachedDcs) / evaluatedDcs) * 100),
          )
        : 100;

    const avgTurnaroundDays =
      closedWithDurationCount > 0
        ? QuantityCalculator.roundDecimal(
            totalTurnaroundDays / closedWithDurationCount,
          )
        : 0;

    const totalReworkDcs = Number(reworkGlobalRows[0]?.total_rework_dcs || 0);
    const totalReworkUnits = Number(reworkGlobalRows[0]?.total_rework_units || 0);

    const ageing = ageingRows[0] || {};

    return {
      summary: {
        totalVendors: vendors.length,
        activeVendors: vendors.filter((v) => v.isActive).length,
        totalDcs,
        openDcs,
        closedDcs,
        overdueDcs,
        overallSlaComplianceRate,
        avgTurnaroundDays,
        totalCustodyQty: QuantityCalculator.roundDecimal(totalCustodyQty),
        totalReworkDcs,
        totalReworkUnits: QuantityCalculator.roundDecimal(totalReworkUnits),
      },
      ageingDistribution: {
        lessThan7Days: {
          count: Number(ageing.count_less_7 || 0),
          totalBalanceQty: QuantityCalculator.roundDecimal(Number(ageing.balance_less_7 || 0)),
        },
        sevenTo14Days: {
          count: Number(ageing.count_7_14 || 0),
          totalBalanceQty: QuantityCalculator.roundDecimal(Number(ageing.balance_7_14 || 0)),
        },
        fifteenTo30Days: {
          count: Number(ageing.count_15_30 || 0),
          totalBalanceQty: QuantityCalculator.roundDecimal(Number(ageing.balance_15_30 || 0)),
        },
        moreThan30Days: {
          count: Number(ageing.count_more_30 || 0),
          totalBalanceQty: QuantityCalculator.roundDecimal(Number(ageing.balance_more_30 || 0)),
        },
      },
      vendorRankings,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Phase 20.6 — Aggregated volume and count of Delivery Challans categorized by production process steps.
   */
  async getProcessOutwardAnalytics(): Promise<ProcessOutwardAnalyticsResponseDto> {
    const processes = await this.processRepo.find({
      order: { sequenceNumber: 'ASC' },
    });

    const dcs = await this.deliveryChallanRepo.find({
      relations: { process: true, vendor: true, items: true },
    });

    // Group DCs by processId
    const dcsByProcessId = new Map<string, DeliveryChallan[]>();
    for (const dc of dcs) {
      if (dc.processId) {
        let list = dcsByProcessId.get(dc.processId);
        if (!list) {
          list = [];
          dcsByProcessId.set(dc.processId, list);
        }
        list.push(dc);
      }
    }

    let totalCustodyQty = 0;
    let activeProcesses = 0;

    const items: ProcessOutwardItemDto[] = processes.map((proc) => {
      const procDcs = dcsByProcessId.get(proc.id) || [];
      let openDcCount = 0;
      let closedDcCount = 0;
      let overdueDcCount = 0;
      let totalDispatchedQty = 0;
      let totalReturnedQty = 0;
      const vendorNamesSet = new Set<string>();
      const activeVendorSet = new Set<string>();

      for (const dc of procDcs) {
        const isClosed =
          dc.status === DeliveryChallanStatus.CLOSED ||
          dc.status === DeliveryChallanStatus.RETURNED;

        if (isClosed) {
          closedDcCount++;
        } else {
          openDcCount++;
          if (dc.vendor?.name) {
            activeVendorSet.add(dc.vendor.name);
          }
        }

        const isOverdue =
          !isClosed &&
          !!dc.expectedReturnDate &&
          new Date(dc.expectedReturnDate).getTime() < Date.now();

        if (isOverdue) {
          overdueDcCount++;
        }

        if (dc.vendor?.name) {
          vendorNamesSet.add(dc.vendor.name);
        }

        for (const item of dc.items || []) {
          totalDispatchedQty += Number(item.quantityDispatched) || 0;
          totalReturnedQty += Number(item.quantityReturned) || 0;
        }
      }

      const balanceInCustody = QuantityCalculator.roundDecimal(
        Math.max(0, totalDispatchedQty - totalReturnedQty),
      );

      if (procDcs.length > 0) {
        activeProcesses++;
      }
      totalCustodyQty += balanceInCustody;

      return {
        processId: proc.id,
        processCode: proc.code,
        processName: proc.name,
        sequenceNumber: proc.sequenceNumber,
        allowsOutsideVendor: proc.allowsOutsideVendor,
        totalDcCount: procDcs.length,
        openDcCount,
        closedDcCount,
        overdueDcCount,
        totalDispatchedQty: QuantityCalculator.roundDecimal(totalDispatchedQty),
        totalReturnedQty: QuantityCalculator.roundDecimal(totalReturnedQty),
        balanceInCustody,
        activeVendorCount: activeVendorSet.size,
        vendorNames: Array.from(vendorNamesSet),
      };
    });

    return {
      summary: {
        totalProcesses: processes.length,
        activeProcesses,
        totalDcs: dcs.length,
        totalCustodyQty: QuantityCalculator.roundDecimal(totalCustodyQty),
      },
      processes: items,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Phase 20.6 — Total quantities dispatched externally per raw material product/item.
   */
  async getItemOutwardAnalytics(): Promise<ItemOutwardAnalyticsResponseDto> {
    const dcs = await this.deliveryChallanRepo.find({
      relations: {
        vendor: true,
        items: {
          product: {
            family: {
              category: true,
            },
          },
        },
      },
    });

    const itemMap = new Map<
      string,
      {
        productId: string;
        productName: string;
        categoryName: string;
        familyName: string;
        uom: string;
        totalDispatchedQty: number;
        totalReturnedQty: number;
        dcSet: Set<string>;
        vendorSet: Set<string>;
        activeVendorBalances: Map<string, number>;
      }
    >();

    for (const dc of dcs) {
      const vendorName = dc.vendor?.name ?? 'Unknown Vendor';
      for (const item of dc.items || []) {
        const prodId = item.productId || 'UNKNOWN';
        const prod = item.product;
        const prodName = prod?.name ?? 'Unknown Product';
        const catName = prod?.family?.category?.name ?? 'General';
        const famName = prod?.family?.name ?? 'Standard';
        const uom = 'PCS';

        let entry = itemMap.get(prodId);
        if (!entry) {
          entry = {
            productId: prodId,
            productName: prodName,
            categoryName: catName,
            familyName: famName,
            uom,
            totalDispatchedQty: 0,
            totalReturnedQty: 0,
            dcSet: new Set<string>(),
            vendorSet: new Set<string>(),
            activeVendorBalances: new Map<string, number>(),
          };
          itemMap.set(prodId, entry);
        }

        const disp = Number(item.quantityDispatched) || 0;
        const ret = Number(item.quantityReturned) || 0;
        entry.totalDispatchedQty += disp;
        entry.totalReturnedQty += ret;
        entry.dcSet.add(dc.id);
        if (dc.vendor?.name) {
          entry.vendorSet.add(dc.vendor.name);
          const currentBal = entry.activeVendorBalances.get(vendorName) || 0;
          entry.activeVendorBalances.set(vendorName, currentBal + Math.max(0, disp - ret));
        }
      }
    }

    let globalDispatched = 0;
    let globalReturned = 0;
    let globalBalance = 0;

    const items: ItemOutwardItemDto[] = Array.from(itemMap.values()).map((entry) => {
      const balanceInCustody = QuantityCalculator.roundDecimal(
        Math.max(0, entry.totalDispatchedQty - entry.totalReturnedQty),
      );

      globalDispatched += entry.totalDispatchedQty;
      globalReturned += entry.totalReturnedQty;
      globalBalance += balanceInCustody;

      const activeVendors = Array.from(entry.activeVendorBalances.entries())
        .filter(([, bal]) => bal > 0)
        .map(([vName]) => vName);

      return {
        productId: entry.productId,
        productName: entry.productName,
        categoryName: entry.categoryName,
        familyName: entry.familyName,
        uom: entry.uom,
        totalDispatchedQty: QuantityCalculator.roundDecimal(entry.totalDispatchedQty),
        totalReturnedQty: QuantityCalculator.roundDecimal(entry.totalReturnedQty),
        balanceInCustody,
        dcCount: entry.dcSet.size,
        vendorCount: entry.vendorSet.size,
        activeVendors,
      };
    });

    // Sort items by balanceInCustody DESC, then totalDispatchedQty DESC
    items.sort((a, b) => b.balanceInCustody - a.balanceInCustody || b.totalDispatchedQty - a.totalDispatchedQty);

    return {
      summary: {
        totalItemsDispatched: items.length,
        totalDispatchedQty: QuantityCalculator.roundDecimal(globalDispatched),
        totalReturnedQty: QuantityCalculator.roundDecimal(globalReturned),
        totalBalanceInCustody: QuantityCalculator.roundDecimal(globalBalance),
      },
      items,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Phase 20.6 — Total raw materials consumed across all shop-floor operations grouped by material & category.
   */
  async getRmConsumptionAnalytics(
    filter: RmConsumptionFilterDto,
  ): Promise<RmConsumptionAnalyticsResponseDto> {
    const qb = this.consumptionRepo
      .createQueryBuilder('mc')
      .leftJoinAndSelect('mc.rmItem', 'rmItem')
      .leftJoinAndSelect('mc.salesOrderComponent', 'sc')
      .orderBy('mc.recordedAt', 'DESC');

    if (filter.startDate) {
      qb.andWhere('mc.recordedAt >= :startDate', { startDate: new Date(filter.startDate) });
    }
    if (filter.endDate) {
      qb.andWhere('mc.recordedAt <= :endDate', { endDate: new Date(filter.endDate) });
    }
    if (filter.scId) {
      qb.andWhere('mc.scId = :scId', { scId: filter.scId });
    }

    const consumptions = await qb.getMany();

    const groupMap = new Map<
      string,
      {
        materialName: string;
        materialType: string;
        grade: string;
        unit: string;
        totalConsumedQty: number;
        consumptionCount: number;
        scSet: Set<string>;
        lastRecordedAt: Date;
      }
    >();

    const scSetAll = new Set<string>();
    let totalConsumedQty = 0;

    for (const c of consumptions) {
      const mat = c.rmItem?.material ?? 'Unknown Material';
      const type = c.rmItem?.materialType ?? 'ROUND_BAR';
      const grade = c.rmItem?.grade ?? 'Standard';
      const unit = c.unit ?? 'NOS';
      const qty = Number(c.consumedQuantity) || 0;
      const recDate = new Date(c.recordedAt);

      const key = `${mat}__${grade}__${unit}`;
      let entry = groupMap.get(key);
      if (!entry) {
        entry = {
          materialName: mat,
          materialType: type,
          grade,
          unit,
          totalConsumedQty: 0,
          consumptionCount: 0,
          scSet: new Set<string>(),
          lastRecordedAt: recDate,
        };
        groupMap.set(key, entry);
      }

      entry.totalConsumedQty += qty;
      entry.consumptionCount++;
      if (c.scId) {
        entry.scSet.add(c.scId);
        scSetAll.add(c.scId);
      }
      if (recDate.getTime() > entry.lastRecordedAt.getTime()) {
        entry.lastRecordedAt = recDate;
      }

      totalConsumedQty += qty;
    }

    const groupedList: RmConsumptionGroupDto[] = Array.from(groupMap.values()).map((g) => ({
      materialName: g.materialName,
      materialType: g.materialType,
      grade: g.grade,
      unit: g.unit,
      totalConsumedQty: QuantityCalculator.roundDecimal(g.totalConsumedQty),
      consumptionCount: g.consumptionCount,
      scCount: g.scSet.size,
      lastRecordedAt: g.lastRecordedAt.toISOString(),
    }));

    // Sort by totalConsumedQty DESC
    groupedList.sort((a, b) => b.totalConsumedQty - a.totalConsumedQty);

    return {
      summary: {
        totalConsumptionsLogged: consumptions.length,
        totalConsumedQty: QuantityCalculator.roundDecimal(totalConsumedQty),
        uniqueMaterialsCount: groupedList.length,
        uniqueScsCount: scSetAll.size,
      },
      consumptions: groupedList,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Phase 20.6 — Real-time stock alerts returning items below Minimum Stock Level (MSL),
   * critical stock deficiencies, and complete out-of-stock items.
   */
  async getInventoryMslStatus(
    filter: InventoryMslFilterDto,
  ): Promise<InventoryMslStatusResponseDto> {
    const products = await this.productRepo.find({
      where: { isActive: true },
      relations: {
        family: {
          category: true,
        },
        stockBalances: true,
      },
      order: { name: 'ASC' },
    });

    let normalStockCount = 0;
    let belowMslCount = 0;
    let criticalStockCount = 0;
    let outOfStockCount = 0;
    let totalDeficitQty = 0;
    let monitoredCount = 0;
    let healthyCount = 0;

    const allItems: InventoryMslItemDto[] = [];
    
    for (const prod of products) {
      const minimumInventory = Number(prod.minimumInventory) || 0;
      if (minimumInventory <= 0) {
        continue;
      }
      
      monitoredCount++;

      const currentStock = QuantityCalculator.roundDecimal(
        (prod.stockBalances || []).reduce(
          (sum, b) => sum + (Number(b.currentQuantity) || 0),
          0,
        ),
      );
      
      const maximumInventory =
        prod.maximumInventory !== null && prod.maximumInventory !== undefined
          ? Number(prod.maximumInventory)
          : null;

      const deficitQty = QuantityCalculator.roundDecimal(
        Math.max(0, minimumInventory - currentStock),
      );

      let status = 'NORMAL';
      if (currentStock <= 0) {
        status = 'OUT_OF_STOCK';
        outOfStockCount++;
      } else if (currentStock <= minimumInventory * 0.5) {
        status = 'CRITICAL';
        criticalStockCount++;
      } else if (currentStock < minimumInventory) {
        status = 'BELOW_MSL';
        belowMslCount++;
      } else {
        status = 'NORMAL';
        normalStockCount++;
        healthyCount++;
      }

      totalDeficitQty += deficitQty;

      allItems.push({
        productId: prod.id,
        productName: prod.name,
        categoryName: prod.family?.category?.name ?? 'General',
        familyName: prod.family?.name ?? 'Standard',
        currentStock,
        minimumInventory,
        maximumInventory,
        deficitQty,
        status,
        uom: prod.uom || 'NOS',
      });
    }

    let filteredItems = allItems;
    if (filter.status && filter.status !== MslStockFilterStatus.ALL) {
      filteredItems = allItems.filter((i) => i.status === filter.status);
    }

    const healthIndex = monitoredCount === 0 ? 100 : QuantityCalculator.roundDecimal((healthyCount / monitoredCount) * 100);

    return {
      summary: {
        totalMonitoredProducts: monitoredCount,
        normalStockCount,
        belowMslCount,
        criticalStockCount,
        outOfStockCount,
        totalDeficitQty: QuantityCalculator.roundDecimal(totalDeficitQty),
        healthIndex,
      },
      items: filteredItems,
      generatedAt: new Date().toISOString(),
    };
  }
}



