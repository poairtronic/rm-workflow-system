import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SalesOrderComponent, ScStatus } from './entities/sc.entity.js';
import { PurchaseOrder } from '../po/entities/po.entity.js';
import { CreateScDto, CompleteScDto, CloseScDto } from './dto/sc.dto.js';
import { ProductionService } from '../production/production.service.js';
import { AdditionalRequestService } from '../additional-request/additional-request.service.js';
import { AdditionalRequestStatus } from '../additional-request/entities/additional-request.entity.js';
import { ReturnStatus } from '../production/entities/material-return.entity.js';
import { WorkflowNotificationService } from '../notifications/workflow-notification.service.js';
import { formatDateOnly } from '../common/utils/date-only.js';

@Injectable()
export class ScService {
  private cache = new Map<string, { data: SalesOrderComponent[]; timestamp: number }>();
  private readonly CACHE_TTL_MS = 60 * 1000;

  constructor(
    @InjectRepository(SalesOrderComponent)
    private readonly scRepo: Repository<SalesOrderComponent>,
    @InjectRepository(PurchaseOrder)
    private readonly poRepo: Repository<PurchaseOrder>,
    private readonly productionService: ProductionService,
    private readonly additionalRequestService: AdditionalRequestService,
    private readonly workflowNotificationService: WorkflowNotificationService,
  ) {}

  clearCache(): void {
    this.cache.clear();
  }

  private getCacheKey(query?: {
    poId?: string;
    scNumber?: string;
    status?: ScStatus;
    search?: string;
  }): string {
    if (!query) return '';
    const poId = query.poId || '';
    const scNumber = query.scNumber || '';
    const status = query.status || '';
    const search = query.search || '';
    if (!poId && !scNumber && !status && !search) {
      return '';
    }
    return `${poId}|${scNumber}|${status}|${search}`;
  }

  async createSc(dto: CreateScDto) {
    const trimmedScNumber = dto.scNumber.trim();

    // Verify PO exists
    const po = await this.poRepo.findOne({
      where: { id: dto.poId },
    });
    if (!po) {
      throw new NotFoundException(
        `Purchase Order with ID "${dto.poId}" not found.`,
      );
    }

    // Check if SC already exists under the SAME PO
    const existingSc = await this.scRepo.findOne({
      where: { scNumber: trimmedScNumber, poId: dto.poId },
    });
    if (existingSc) {
      throw new ConflictException(
        `SC with number "${trimmedScNumber}" already exists under this PO.`,
      );
    }

    const sc = this.scRepo.create({
      poId: dto.poId,
      scNumber: trimmedScNumber,
      productName: dto.productName.trim(),
      description: dto.description?.trim(),
      drawingNumber: dto.drawingNumber?.trim(),
      targetQuantity: dto.targetQuantity ?? 1,
      status: ScStatus.DRAFT,
    });

    const savedSc = await this.scRepo.save(sc);
    this.clearCache();
    return savedSc;
  }

  async findAll(query?: {
    poId?: string;
    scNumber?: string;
    status?: ScStatus;
    search?: string;
  }) {
    const cacheKey = this.getCacheKey(query);
    const cached = this.cache.get(cacheKey);
    const now = Date.now();

    if (cached && now - cached.timestamp < this.CACHE_TTL_MS) {
      return cached.data;
    }

    const qb = this.scRepo
      .createQueryBuilder('sc')
      .leftJoinAndSelect('sc.purchaseOrder', 'po')
      .leftJoinAndSelect('po.customer', 'customer')
      .leftJoinAndSelect('sc.rmRequest', 'rm')
      .leftJoinAndSelect('rm.items', 'items')
      .leftJoinAndSelect('sc.rmItems', 'rmItems');

    if (query?.poId) {
      qb.andWhere('sc.poId = :poId', { poId: query.poId });
    }
    if (query?.scNumber) {
      qb.andWhere('sc.scNumber ILIKE :scNumber', {
        scNumber: `%${query.scNumber}%`,
      });
    }
    if (query?.status) {
      qb.andWhere('sc.status = :status', { status: query.status });
    }
    if (query?.search) {
      qb.andWhere(
        '(sc.scNumber ILIKE :search OR sc.productName ILIKE :search OR po.poNumber ILIKE :search)',
        { search: `%${query.search}%` },
      );
    }

    qb.orderBy('sc.createdAt', 'DESC');
    const result = await qb.getMany();
    this.cache.set(cacheKey, { data: result, timestamp: now });
    return result;
  }

  async findOne(id: string) {
    const sc = await this.scRepo.findOne({
      where: { id },
      relations: {
        purchaseOrder: true,
        rmRequest: { items: true },
        materialIssues: { items: { rmItem: true } },
        materialConsumptions: { rmItem: true },
        materialReturns: { items: { rmItem: true } },
        additionalRequests: { items: true },
      },
    });

    if (!sc) {
      throw new NotFoundException(
        `Sales Order Component with ID "${id}" not found.`,
      );
    }
    return sc;
  }

  async completeSc(id: string, actorId: string, dto?: CompleteScDto) {
    const queryRunner = this.scRepo.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const sc = await queryRunner.manager.findOne(SalesOrderComponent, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      const scWithRelations = await queryRunner.manager.findOne(SalesOrderComponent, {
        where: { id },
        relations: {
          additionalRequests: true,
        },
      });

      if (!sc) {
        throw new NotFoundException(`Sales Order Component with ID "${id}" not found.`);
      }

      if (sc.status === ScStatus.COMPLETED) {
        throw new BadRequestException(
          `SC "${sc.scNumber}" is already COMPLETED.`,
        );
      }
      if (sc.status === ScStatus.CLOSED) {
        throw new BadRequestException(
          `SC "${sc.scNumber}" is already CLOSED and cannot be completed again.`,
        );
      }

      // 1. Verify Status
      if (sc.status !== ScStatus.IN_PRODUCTION && sc.status !== ScStatus.ADDITIONAL_REQUEST) {
        throw new BadRequestException(
          `SC "${sc.scNumber}" cannot be completed from status ${sc.status}. Must be IN_PRODUCTION or ADDITIONAL_REQUEST.`,
        );
      }

      // 2. Check pending Additional Requests
      const hasPendingAddl = scWithRelations?.additionalRequests?.some(
        (r) =>
          r.status === AdditionalRequestStatus.REQUESTED ||
          r.status === AdditionalRequestStatus.APPROVED,
      );
      if (hasPendingAddl) {
        throw new BadRequestException(
          `Cannot complete SC with pending additional material requests.`,
        );
      }

      // 3. Check pending Material Returns
      const hasPendingReturns = await queryRunner.manager
        .createQueryBuilder('material_returns', 'mr')
        .where('mr.sc_id = :id', { id })
        .andWhere('mr.status = :status', { status: ReturnStatus.PENDING_STORE_ACK })
        .getCount() > 0;
      if (hasPendingReturns) {
        throw new BadRequestException(
          `Cannot complete SC with pending material returns awaiting Stores ACK.`,
        );
      }

      // 4. Check Unaccounted = 0
      const accounting = await this.productionService.getAccounting(id);
      for (const item of accounting.items) {
        if (item.unaccounted > 0) {
          throw new BadRequestException(
            `Cannot complete SC: RM Item ${item.rmItemId} has ${item.unaccounted} unaccounted quantity.`,
          );
        }
      }

      sc.status = ScStatus.COMPLETED;
      sc.completedAt = new Date();
      sc.completedById = actorId;
      sc.completionRemarks = dto?.remarks;

      await queryRunner.manager.save(SalesOrderComponent, sc);
      await queryRunner.commitTransaction();

      this.clearCache();

      // Post-commit notification for SC_COMPLETED
      try {
        await this.workflowNotificationService.notifyScCompleted({
          id: sc.id,
          scNumber: sc.scNumber,
        });
      } catch (notifyErr: any) {
        console.error('Workflow notification for SC_COMPLETED failed post-commit:', notifyErr);
      }

      return this.findOne(id);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async closeSc(id: string, actorId: string, dto?: CloseScDto) {
    const queryRunner = this.scRepo.manager.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const sc = await queryRunner.manager.findOne(SalesOrderComponent, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!sc) {
        throw new NotFoundException(`Sales Order Component with ID "${id}" not found.`);
      }

      if (sc.status === ScStatus.CLOSED) {
        throw new BadRequestException(`SC "${sc.scNumber}" is already CLOSED.`);
      }
      if (sc.status !== ScStatus.COMPLETED) {
        throw new BadRequestException(
          `SC "${sc.scNumber}" cannot be closed from status ${sc.status}. Must be COMPLETED first.`,
        );
      }

      sc.status = ScStatus.CLOSED;
      sc.completionRemarks = dto?.remarks
        ? `${sc.completionRemarks || ''} [Closed: ${dto.remarks}]`
        : sc.completionRemarks;

      await queryRunner.manager.save(SalesOrderComponent, sc);
      await queryRunner.commitTransaction();

      this.clearCache();

      return this.findOne(id);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async getStoresPendingGrouped() {
    const scs = await this.scRepo.find({
      where: [
        { status: ScStatus.STORES_PENDING },
        { status: ScStatus.PARTIALLY_ISSUED },
        { status: ScStatus.ADDITIONAL_REQUEST },
        { status: ScStatus.IN_PRODUCTION },
      ],
      relations: {
        purchaseOrder: { customer: true },
        additionalRequests: true,
        rmRequest: { items: true },
      },
      order: {
        createdAt: 'ASC',
      },
    });

    const filteredScs: SalesOrderComponent[] = [];
    for (const sc of scs) {
      if (sc.status === ScStatus.IN_PRODUCTION) {
        const totalReq = (sc.rmRequest?.items || []).reduce((s, i) => s + (Number(i.quantity) || 0), 0);
        const sumResult = await this.scRepo.query(
          `SELECT COALESCE(SUM(mii.quantity_issued), 0) as total
           FROM material_issue_items mii
           JOIN material_issues mi ON mi.id = mii.material_issue_id
           WHERE mi.sc_id = $1 AND mi.issue_type = 'INITIAL_ISSUE'`,
          [sc.id],
        );
        const totalIss = Number(sumResult[0]?.total) || 0;
        if (totalReq > 0 && totalIss < totalReq) {
          filteredScs.push(sc);
        }
      } else {
        filteredScs.push(sc);
      }
    }

    return this.groupByPo(filteredScs);
  }

  async getProductionGrouped() {
    const scs = await this.scRepo.find({
      where: [
        { status: ScStatus.ISSUED },
        { status: ScStatus.PARTIALLY_ISSUED },
        { status: ScStatus.IN_PRODUCTION },
      ],
      relations: {
        purchaseOrder: { customer: true },
        additionalRequests: true,
        rmRequest: { items: true },
      },
      order: {
        createdAt: 'ASC',
      },
    });
    return this.groupByPo(scs);
  }

  private groupByPo(scs: SalesOrderComponent[]) {
    const grouped = new Map<string, any>();
    for (const sc of scs) {
      if (!sc.purchaseOrder) continue;
      const poId = sc.purchaseOrder.id;
      if (!grouped.has(poId)) {
        grouped.set(poId, {
          poId: sc.purchaseOrder.id,
          poNumber: sc.purchaseOrder.poNumber,
          customerName: sc.purchaseOrder.customer?.name,
          poReceivedDate: formatDateOnly(sc.purchaseOrder.poReceivedDate) || null,
          scs: [],
        });
      }
      grouped.get(poId).scs.push(sc);
    }
    return Array.from(grouped.values());
  }

  async deleteSc(id: string, user: any) {
    const sc = await this.scRepo.findOne({
      where: { id },
      relations: {
        rmRequest: { items: true },
        materialIssues: true,
      },
    });

    if (!sc) {
      throw new NotFoundException(`Sales Order Component with ID "${id}" not found.`);
    }

    const dataSource = this.scRepo.manager.connection;

    // Check if active material issues or DCs or production records exist
    const hasMaterialIssues =
      (sc.materialIssues && sc.materialIssues.length > 0) ||
      (await dataSource.query(`SELECT 1 FROM material_issues WHERE sc_id = $1 LIMIT 1`, [id])).length > 0;

    const hasDcs =
      (await dataSource.query(`SELECT 1 FROM delivery_challans WHERE sc_id = $1 LIMIT 1`, [id])).length > 0 ||
      (await dataSource.query(`SELECT 1 FROM delivery_challan_items WHERE sc_id = $1 LIMIT 1`, [id])).length > 0;

    const hasConsumptions =
      (await dataSource.query(`SELECT 1 FROM material_consumptions WHERE sc_id = $1 LIMIT 1`, [id])).length > 0;

    if (hasMaterialIssues || hasDcs || hasConsumptions) {
      throw new BadRequestException(
        `Cannot delete SC "${sc.scNumber}" because active material issues, delivery challans, or production transactions exist for this component.`,
      );
    }

    const queryRunner = dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      if (sc.rmRequest) {
        await queryRunner.query(`DELETE FROM rm_item_snapshots WHERE rm_form_id = $1`, [sc.rmRequest.id]);
        await queryRunner.query(`DELETE FROM rm_form_scs WHERE rm_form_id = $1 OR sc_id = $2`, [sc.rmRequest.id, id]);
        await queryRunner.query(`DELETE FROM rm_items WHERE rm_form_id = $1 OR sc_id = $2`, [sc.rmRequest.id, id]);
        await queryRunner.query(`DELETE FROM rm_requests WHERE id = $1`, [sc.rmRequest.id]);
      } else {
        await queryRunner.query(`DELETE FROM rm_form_scs WHERE sc_id = $1`, [id]);
        await queryRunner.query(`DELETE FROM rm_items WHERE sc_id = $1`, [id]);
      }

      await queryRunner.query(`DELETE FROM additional_material_requests WHERE sc_id = $1`, [id]);
      await queryRunner.query(`DELETE FROM attachments WHERE record_id = $1 AND context IN ('SC', 'SC_DOCUMENT', 'RM_REQUEST')`, [id]);
      await queryRunner.query(`DELETE FROM sales_order_components WHERE id = $1`, [id]);

      await queryRunner.commitTransaction();
      this.clearCache();
      return { success: true, message: `SC ${sc.scNumber} deleted successfully.` };
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }
}
