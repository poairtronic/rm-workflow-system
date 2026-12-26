import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, EntityManager, In, ILike, Not } from 'typeorm';
import {
  RmRequest,
  RmRequestStatus,
  FormType,
} from './entities/rm-request.entity.js';
import { RmItem, AvailabilityStatus } from './entities/rm-item.entity.js';
import { StockBalance } from '../inventory/entities/stock-balance.entity.js';
import { SalesOrderComponent, ScStatus } from '../sc/entities/sc.entity.js';
import { PurchaseOrder } from '../po/entities/po.entity.js';
import { Customer } from '../customers/entities/customer.entity.js';
import { Product } from '../inventory/entities/product.entity.js';
import { CreateRmDto, CreateRmItemDto, SubmitRmDto } from './dto/rm.dto.js';
import { CreateDraftRmDto, UpdateDraftRmDto } from './dto/draft-rm.dto.js';
import { StoresReviewRmDto } from './dto/stores-review.dto.js';
import { QuantityCalculator } from '../common/utils/quantity-calculator.js';
import { normalizeDateOnly, formatDateOnly } from '../common/utils/date-only.js';
import { StateMachineValidator } from '../common/utils/state-machine-validator.js';
import { WorkflowNotificationService } from '../notifications/workflow-notification.service.js';
import { UserRole } from '../auth/enums/role.enum.js';
import { RmItemSnapshot, SnapshotChangeType } from './entities/rm-item-snapshot.entity.js';
import { MaterialIssueItem } from '../material-issue/entities/material-issue-item.entity.js';

@Injectable()
export class RmService {
  constructor(
    @InjectRepository(RmRequest)
    private readonly rmRepo: Repository<RmRequest>,
    @InjectRepository(RmItem)
    private readonly rmItemRepo: Repository<RmItem>,
    @InjectRepository(SalesOrderComponent)
    private readonly scRepo: Repository<SalesOrderComponent>,
    private readonly dataSource: DataSource,
    @Optional()
    private readonly workflowNotificationService?: WorkflowNotificationService,
  ) {}

  async createRm(dto: CreateRmDto, actorId: string) {
    const sc = await this.scRepo.findOneBy({ id: dto.scId });
    if (!sc) {
      throw new NotFoundException(
        `Sales Order Component with ID "${dto.scId}" not found.`,
      );
    }

    const existing = await this.rmRepo.findOne({
      where: { scId: dto.scId },
    });
    if (existing) {
      throw new BadRequestException(
        `RM Request already exists for SC ID "${dto.scId}".`,
      );
    }

    const rm = this.rmRepo.create({
      scId: dto.scId,
      formType: FormType.SC,
      createdById: actorId,
      status: RmRequestStatus.DRAFT,
      remarks: dto.remarks,
    });

    return this.rmRepo.save(rm);
  }

  async addRmItem(rmId: string, dto: CreateRmItemDto) {
    const rm = await this.rmRepo.findOne({
      where: { id: rmId },
      relations: { items: true, salesOrderComponent: true },
    });
    if (!rm) {
      throw new NotFoundException(`RM Request with ID "${rmId}" not found.`);
    }

    StateMachineValidator.assertRmDraft(rm.status, 'add items');

    const item = this.rmItemRepo.create({
      rmFormId: rm.id,
      scId: rm.scId || rm.salesOrderComponent?.id,
      material: dto.material.trim(),
      materialType: dto.materialType || 'ROUND_BAR',
      grade: dto.grade ? dto.grade.trim() : undefined,
      quantity: QuantityCalculator.roundDecimal(dto.quantity),
      size: dto.size ? dto.size.trim() : undefined,
      description: dto.description?.trim(),
      originalMaterial: dto.material.trim(),
      originalGrade: dto.grade ? dto.grade.trim() : undefined,
      originalSize: dto.size ? dto.size.trim() : undefined,
      originalQuantity: QuantityCalculator.roundDecimal(dto.quantity),
      length: dto.length,
      width: dto.width,
      thickness: dto.thickness,
      diameter: dto.diameter,
      weight: dto.weight,
      weightUnit: dto.weightUnit || 'NOS',
      isSet: Boolean(dto.isSet),
      remarks: dto.remarks?.trim(),
    });

    return this.rmItemRepo.save(item);
  }

  async getNextPartNumber(): Promise<{ nextPartNumber: string; maxSequence: number }> {
    let maxNum = 0;
    try {
      const rawRmItems = await this.rmItemRepo
        .createQueryBuilder('i')
        .select('i.partNumber', 'partNumber')
        .where('i.partNumber IS NOT NULL')
        .getRawMany();

      for (const row of rawRmItems) {
        if (row?.partNumber) {
          const match = row.partNumber.match(/PRD\s*0*(\d+)/i);
          if (match) {
            const val = parseInt(match[1], 10);
            if (!isNaN(val) && val > maxNum) {
              maxNum = val;
            }
          }
        }
      }
    } catch (e) {
      console.warn('Error reading rm_items for max partNumber', e);
    }

    try {
      const rawDcItems = await this.dataSource.query(
        `SELECT part_number as "partNumber" FROM delivery_challan_items WHERE part_number IS NOT NULL AND part_number ~* 'PRD\\s*0*\\d+'`
      );
      for (const row of rawDcItems || []) {
        if (row?.partNumber) {
          const match = row.partNumber.match(/PRD\s*0*(\d+)/i);
          if (match) {
            const val = parseInt(match[1], 10);
            if (!isNaN(val) && val > maxNum) {
              maxNum = val;
            }
          }
        }
      }
    } catch {}

    const nextVal = maxNum + 1;
    return {
      maxSequence: maxNum,
      nextPartNumber: `PRD ${String(nextVal).padStart(3, '0')}`,
    };
  }

  async submitRm(rmId: string, dto?: SubmitRmDto) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const rm = await queryRunner.manager.findOne(RmRequest, {
        where: { id: rmId },
        lock: { mode: 'pessimistic_write' },
      });

      const rmWithRelations = await queryRunner.manager.findOne(RmRequest, {
        where: { id: rmId },
        relations: { items: true, salesOrderComponent: true },
      });

      if (rm) {
        Object.assign(rm, rmWithRelations);
      }

      if (!rm) {
        throw new NotFoundException(`RM Request with ID "${rmId}" not found.`);
      }

      if (!rm.items || rm.items.length === 0) {
        throw new BadRequestException(
          `Cannot submit an RM Request without any Material Items.`,
        );
      }

      StateMachineValidator.assertRmDraft(rm.status, 'submit RM Request');

      rm.status = RmRequestStatus.SUBMITTED;
      rm.submittedAt = new Date();
      if (dto?.remarks) {
        rm.remarks = `${rm.remarks || ''} [Submit: ${dto.remarks}]`;
      }

      if (rm.salesOrderComponent) {
        rm.salesOrderComponent.status = ScStatus.SUBMITTED;
        await queryRunner.manager.save(SalesOrderComponent, rm.salesOrderComponent);
      }

      await queryRunner.manager.save(RmRequest, rm);
      await queryRunner.commitTransaction();

      if (this.workflowNotificationService) {
        try {
          await this.workflowNotificationService.notifyRmSubmitted({
            id: rm.id,
            rmNumber: rm.salesOrderComponent?.scNumber || rm.id,
            createdById: rm.createdById,
          });
        } catch (err) {
        }
      }

      return this.findOne(rmId);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async findAll(
    query?: {
      scId?: string;
      status?: RmRequestStatus;
      page?: number;
      limit?: number;
      offset?: number;
    },
    user?: any,
  ) {
    const take = query?.limit ?? 25;
    const skip = query?.offset ?? (query?.page && query.page > 0 ? (query.page - 1) * take : 0);

    const qb = this.rmRepo
      .createQueryBuilder('rm')
      .leftJoinAndSelect('rm.salesOrderComponent', 'sc')
      .leftJoinAndSelect('rm.items', 'items')
      .leftJoinAndSelect('rm.createdBy', 'createdBy');

    if (query?.scId) {
      qb.andWhere('rm.scId = :scId', { scId: query.scId });
    }
    if (query?.status) {
      qb.andWhere('rm.status = :status', { status: query.status });
    }

    if (user && user.role !== UserRole.ADMIN && user.role !== UserRole.DESIGNER) {
       qb.andWhere('rm.status != :draftStatus', { draftStatus: RmRequestStatus.DRAFT });
    }

    qb.orderBy('rm.createdAt', 'DESC');
    qb.take(take).skip(skip);
    return qb.getMany();
  }

  async findOne(id: string, user?: any) {
    const rm = await this.rmRepo.findOne({
      where: { id },
      relations: {
        salesOrderComponent: { purchaseOrder: true },
        items: {
          materialIssues: true,
          materialConsumptions: true,
          materialReturns: true,
        },
        createdBy: true,
      },
    });

    if (!rm) {
      throw new NotFoundException(`RM Request with ID "${id}" not found.`);
    }

    if (user && user.role !== UserRole.ADMIN && user.role !== UserRole.DESIGNER && rm.status === RmRequestStatus.DRAFT) {
      throw new NotFoundException(`RM Request with ID "${id}" not found.`);
    }

    return rm;
  }

  async reviewRm(rmId: string, dto: StoresReviewRmDto, actorId: string) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const rm = await queryRunner.manager.findOne(RmRequest, {
        where: { id: rmId },
        lock: { mode: 'pessimistic_write' },
      });

      const rmWithRelations = await queryRunner.manager.findOne(RmRequest, {
        where: { id: rmId },
        relations: { items: true, salesOrderComponent: true },
      });

      if (rm) {
        Object.assign(rm, rmWithRelations);
        rm.salesOrderComponent = rmWithRelations?.salesOrderComponent;
      }
      if (!rm) {
        throw new NotFoundException(`RM Request with ID "${rmId}" not found.`);
      }

      if (
        rm.status !== RmRequestStatus.SUBMITTED &&
        rm.status !== RmRequestStatus.REVIEWED
      ) {
        throw new BadRequestException(
          `RM Request must be SUBMITTED to be reviewed. Current status: ${rm.status}`,
        );
      }

      for (const mapping of dto.itemMappings) {
        const item = rm.items.find((i) => i.id === mapping.rmItemId);
        if (!item) {
          throw new BadRequestException(
            `RM Item "${mapping.rmItemId}" does not belong to this RM Request.`,
          );
        }

        if (mapping.productId) {
          const balances = await queryRunner.manager.find(StockBalance, {
            where: { productId: mapping.productId },
          });

          const totalAvailable = balances.reduce(
            (sum, b) => sum + Number(b.currentQuantity),
            0,
          );
          const reqQty = Number(item.quantity);

          item.mappedProductId = mapping.productId;
          item.availableQuantitySnapshot = totalAvailable;

          if (totalAvailable >= reqQty) {
            item.availabilityStatus = AvailabilityStatus.AVAILABLE;
          } else if (totalAvailable > 0) {
            item.availabilityStatus = AvailabilityStatus.PARTIAL;
          } else {
            item.availabilityStatus = AvailabilityStatus.NOT_AVAILABLE;
          }
        } else {
          item.mappedProductId = undefined;
          item.availableQuantitySnapshot = 0;
          item.availabilityStatus = AvailabilityStatus.NOT_AVAILABLE;
        }

        await queryRunner.manager.save(RmItem, item);
      }

      rm.status = RmRequestStatus.REVIEWED;
      rm.reviewedAt = new Date();
      rm.reviewedById = actorId;
      if (dto.remarks) {
        rm.remarks = `${rm.remarks || ''} [Review: ${dto.remarks}]`;
      }
      
      if (rm.salesOrderComponent) {
        rm.salesOrderComponent.status = ScStatus.STORES_PENDING;
        await queryRunner.manager.save(SalesOrderComponent, rm.salesOrderComponent);
      }

      await queryRunner.manager.save(RmRequest, rm);
      await queryRunner.commitTransaction();

      return this.findOne(rmId);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async rejectRm(rmId: string, remarks: string, actorId: string) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const rm = await queryRunner.manager.findOne(RmRequest, {
        where: { id: rmId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!rm) {
        throw new NotFoundException(`RM Request with ID "${rmId}" not found.`);
      }

      rm.salesOrderComponent =
        (await queryRunner.manager.findOne(SalesOrderComponent, {
          where: { id: rm.scId },
        })) || undefined;

      if (rm.status !== RmRequestStatus.SUBMITTED && rm.status !== RmRequestStatus.REVIEWED) {
        throw new BadRequestException(
          `Only SUBMITTED or REVIEWED requests can be rejected. Current status: ${rm.status}`,
        );
      }

      rm.status = RmRequestStatus.REJECTED;
      rm.remarks = `${rm.remarks || ''} [Rejected by Stores: ${remarks}]`.trim();
      if (rm.salesOrderComponent) {
        rm.salesOrderComponent.status = ScStatus.REJECTED;
        await queryRunner.manager.save(SalesOrderComponent, rm.salesOrderComponent);
      }

      await queryRunner.manager.save(RmRequest, rm);
      await queryRunner.commitTransaction();

      return this.findOne(rmId);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  // --- NEW DRAFT ENDPOINTS ---

  private async resolveCustomerId(
    manager: EntityManager,
    customerId?: string | null,
    customerName?: string,
  ): Promise<string | null> {
    let resolvedId = customerId || null;
    if (!resolvedId && customerName?.trim()) {
      const trimmedName = customerName.trim();
      let cust = await manager.findOne(Customer, {
        where: [{ name: ILike(trimmedName) }, { code: ILike(trimmedName) }],
      });
      if (!cust) {
        const rawClean = trimmedName
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 15);
        const baseCode = rawClean
          ? `CUST-${rawClean}`
          : `CUST-${Date.now().toString().slice(-6)}`;
        const existingCode = await manager.findOne(Customer, {
          where: { code: baseCode },
        });
        const finalCode = existingCode
          ? `${baseCode.slice(0, 40)}-${Date.now().toString().slice(-6)}`
          : baseCode;
        cust = manager.create(Customer, {
          name: trimmedName,
          code: finalCode,
        });
        cust = await manager.save(cust);
      }
      resolvedId = cust.id;
    }
    return resolvedId;
  }

  async createDraftRm(dto: CreateDraftRmDto, user: any) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      let po = await queryRunner.manager.findOne(PurchaseOrder, {
        where: { poNumber: dto.poNumber.trim() },
      });

      if (!po) {
        const customerId = await this.resolveCustomerId(
          queryRunner.manager,
          dto.customerId,
          dto.customerName,
        );

        po = queryRunner.manager.create(PurchaseOrder, {
          poNumber: dto.poNumber.trim(),
          customerId,
          poReceivedDate: normalizeDateOnly(dto.poReceivedDate) ?? null,
        });
        try {
          po = await queryRunner.manager.save(po);
        } catch (e: any) {
          if (e.code === '23505') { 
            po = await queryRunner.manager.findOne(PurchaseOrder, {
              where: { poNumber: dto.poNumber.trim() },
            });
            if (!po) throw e;
          } else {
            throw e;
          }
        }
      } else if (dto.poReceivedDate !== undefined && dto.poReceivedDate !== null && dto.poReceivedDate.trim() !== '') {
        po.poReceivedDate = normalizeDateOnly(dto.poReceivedDate) ?? null;
        po = await queryRunner.manager.save(po);
      }

      for (const scDto of dto.scs) {
        const scNumber = scDto.scNumber.trim();
        let sc = await queryRunner.manager.findOne(SalesOrderComponent, {
          where: { poId: po.id, scNumber },
          relations: { rmRequest: true }
        });

        if (sc) {
          if (sc.rmRequest && sc.rmRequest.status !== RmRequestStatus.DRAFT && sc.rmRequest.status !== RmRequestStatus.REJECTED) {
            throw new ConflictException(`SC ${scNumber} already has an active RM Request.`);
          }
        } else {
          sc = queryRunner.manager.create(SalesOrderComponent, {
            poId: po.id,
            scNumber,
            productName: scDto.productName,
            targetQuantity: scDto.targetQuantity || 1,
            status: ScStatus.DRAFT,
          });
          sc = await queryRunner.manager.save(sc);
        }

        let rm = await queryRunner.manager.findOne(RmRequest, {
          where: { scId: sc.id }
        });

        if (!rm) {
          rm = queryRunner.manager.create(RmRequest, {
            poId: po.id,
            scId: sc.id,
            createdById: user.userId,
            status: RmRequestStatus.DRAFT,
          });
          rm = await queryRunner.manager.save(rm);
        } else if (rm.status === RmRequestStatus.REJECTED) {
          rm.status = RmRequestStatus.DRAFT;
          await queryRunner.manager.delete(RmItem, { rmFormId: rm.id });
          rm = await queryRunner.manager.save(rm);
        } else if (rm.status !== RmRequestStatus.DRAFT) {
          if (user.role !== UserRole.ADMIN) {
            throw new ConflictException(`SC ${scNumber} already has a non-DRAFT RM Request.`);
          }
        }

        for (const itemDto of scDto.items) {
          const product = await queryRunner.manager.findOne(Product, { where: { id: itemDto.productId } });
          if (!product || !product.isActive) {
            throw new BadRequestException(`Product ${itemDto.productId} not found or inactive`);
          }

          const partNameVal = itemDto.partName?.trim() || itemDto.remarks?.trim() || undefined;
          const existingItemsForProduct = await queryRunner.manager.find(RmItem, {
            where: { rmFormId: rm.id, mappedProductId: product.id },
          });
          const normalizedPartName = (partNameVal || '').toLowerCase();
          const existingItem = existingItemsForProduct.find(
            (ei) => ((ei.partName || ei.remarks || '').trim().toLowerCase() === normalizedPartName),
          );
          if (existingItem) {
            if (user.role === UserRole.ADMIN) {
              existingItem.grade = itemDto.spec ? itemDto.spec.trim() : '';
              existingItem.size = itemDto.spec ? itemDto.spec.trim() : '';
              existingItem.description = itemDto.description ? itemDto.description.trim() : undefined;
              existingItem.quantity = QuantityCalculator.roundDecimal(itemDto.quantity);
              existingItem.partNumber = itemDto.partNumber?.trim() || existingItem.partNumber;
              existingItem.partName = partNameVal || existingItem.partName;
              existingItem.remarks = itemDto.remarks?.trim() || itemDto.partName?.trim() || existingItem.remarks;
              existingItem.isSet = Boolean(itemDto.isSet);
              await queryRunner.manager.save(RmItem, existingItem);
              continue;
            } else {
              throw new BadRequestException(
                `Duplicate product ${product.name} with the same part name "${partNameVal || ''}" in SC ${scNumber}`,
              );
            }
          }

          const item = queryRunner.manager.create(RmItem, {
            rmFormId: rm.id,
            scId: sc.id,
            material: product.name,
            mappedProductId: product.id,
            materialType: 'ROUND_BAR',
            grade: itemDto.spec ? itemDto.spec.trim() : '',
            size: itemDto.spec ? itemDto.spec.trim() : '',
            description: itemDto.description ? itemDto.description.trim() : undefined,
            originalMaterial: product.name,
            originalGrade: itemDto.spec ? itemDto.spec.trim() : '',
            originalSize: itemDto.spec ? itemDto.spec.trim() : '',
            originalQuantity: QuantityCalculator.roundDecimal(itemDto.quantity),
            quantity: QuantityCalculator.roundDecimal(itemDto.quantity),
            partNumber: itemDto.partNumber?.trim() || undefined,
            partName: itemDto.partName?.trim() || itemDto.remarks?.trim() || undefined,
            remarks: itemDto.remarks?.trim() || itemDto.partName?.trim() || undefined,
            isSet: Boolean(itemDto.isSet),
          });
          await queryRunner.manager.save(item);
        }
      }

      await queryRunner.commitTransaction();
      console.log('[DEBUG] createDraftRm transaction committed');
      const res = await this.getDraftRmByPo(po!.id, user);
      return res;
    } catch (error) {
      console.log('[DEBUG] createDraftRm rolling back transaction', error);
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      console.log('[DEBUG] createDraftRm releasing queryRunner');
      await queryRunner.release();
      console.log('[DEBUG] createDraftRm queryRunner released');
    }
  }

  async getDraftRmByPo(poId: string, user: any) {
    // 1. Try to find draft or rejected RMs first
    const qb = this.rmRepo.createQueryBuilder('rm')
      .leftJoinAndSelect('rm.salesOrderComponent', 'sc')
      .leftJoinAndSelect('rm.items', 'items')
      .leftJoinAndSelect('rm.purchaseOrder', 'po')
      .where('rm.po_id = :poId', { poId })
      .andWhere('rm.status IN (:...statuses)', { statuses: [RmRequestStatus.DRAFT, RmRequestStatus.REJECTED] });
      
    if (user.role !== UserRole.ADMIN && user.role !== UserRole.DESIGNER) {
      qb.andWhere('rm.created_by_id = :userId', { userId: user.userId });
    }

    let records = await qb.getMany();

    // 2. If no draft or rejected RM found, check if ANY RM exists for this PO (e.g. SUBMITTED, REVIEWED)
    if (!records.length) {
      const allRmQb = this.rmRepo.createQueryBuilder('rm')
        .leftJoinAndSelect('rm.salesOrderComponent', 'sc')
        .leftJoinAndSelect('rm.items', 'items')
        .leftJoinAndSelect('rm.purchaseOrder', 'po')
        .where('rm.po_id = :poId', { poId });

      if (user.role !== UserRole.ADMIN && user.role !== UserRole.DESIGNER) {
        allRmQb.andWhere('rm.created_by_id = :userId', { userId: user.userId });
      }
      records = await allRmQb.getMany();
    }

    // 3. Fallback: check if the PO exists directly
    const targetPoId = (records.length > 0 && records[0].purchaseOrder) ? records[0].purchaseOrder.id : poId;
    const po = await this.dataSource.getRepository(PurchaseOrder).findOne({
      where: { id: targetPoId },
      relations: { customer: true },
    });

    if (!po && !records.length) return null;

    return {
       poId: po ? po.id : poId,
       poNumber: po ? po.poNumber : '',
       customerId: po?.customer?.id || null,
       customerName: po?.customer?.name || '',
       poReceivedDate: formatDateOnly(po?.poReceivedDate) || null,
       scs: records.map(rm => ({
         scId: rm.scId,
         scNumber: rm.salesOrderComponent?.scNumber || '',
         productName: rm.salesOrderComponent?.productName || '',
         targetQuantity: rm.salesOrderComponent?.targetQuantity || 1,
         status: rm.status,
         remarks: rm.remarks,
         items: (rm.items || []).map(i => ({
           id: i.id,
           productId: i.mappedProductId,
           spec: i.grade || '',
           quantity: i.quantity,
           material: i.material,
           partNumber: i.partNumber || '',
           partName: i.partName || i.remarks || '',
           remarks: i.remarks || i.partName || '',
           description: i.description || '',
           originalMaterial: i.originalMaterial || i.material,
           originalGrade: i.originalGrade || i.grade || '',
           originalQuantity: Number(i.originalQuantity || i.quantity) || 0,
           isSet: Boolean(i.isSet)
         }))
       }))
    };
  }

  async updateDraftRm(poId: string, dto: UpdateDraftRmDto, user: any) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const po = await queryRunner.manager.findOne(PurchaseOrder, { where: { id: poId } });
      if (!po) throw new NotFoundException('PO not found');

      const isAdmin = user.role === UserRole.ADMIN;
      const isDesigner = user.role === UserRole.DESIGNER;

      const newPoNumber = dto.poNumber?.trim();
      if (newPoNumber && newPoNumber !== po.poNumber) {
        if (!isAdmin) {
          const nonDraftScCount = await queryRunner.manager.count(SalesOrderComponent, {
            where: { poId: po.id, status: Not(ScStatus.DRAFT) },
          });
          if (nonDraftScCount > 0) {
            throw new ForbiddenException(
              'Only an Admin can rename a PO number once requisitions are submitted.',
            );
          }
        }

        const existingPo = await queryRunner.manager.findOne(PurchaseOrder, {
          where: { poNumber: newPoNumber, id: Not(po.id) },
        });
        if (existingPo) {
          throw new ConflictException(`PO number ${newPoNumber} already exists.`);
        }

        po.poNumber = newPoNumber;
        await queryRunner.manager.save(po);
      }

      // Update customer on PO if specified
      if (dto.customerId !== undefined || dto.customerName !== undefined) {
        po.customerId = await this.resolveCustomerId(
          queryRunner.manager,
          dto.customerId,
          dto.customerName,
        );
        await queryRunner.manager.save(po);
      }

      // Update PO received date on PO if specified (null clears it, string updates it)
      if (dto.poReceivedDate !== undefined) {
        po.poReceivedDate = normalizeDateOnly(dto.poReceivedDate) ?? null;
        await queryRunner.manager.save(po);
      }

      let existingDrafts: RmRequest[];
      if (isAdmin || isDesigner) {
        existingDrafts = await queryRunner.manager.find(RmRequest, {
          where: [
            { poId, status: RmRequestStatus.DRAFT },
            { poId, status: RmRequestStatus.REJECTED },
          ],
          relations: { salesOrderComponent: true, items: true },
        });
        if (isAdmin && existingDrafts.length === 0) {
          existingDrafts = await queryRunner.manager.find(RmRequest, {
            where: { poId },
            relations: { salesOrderComponent: true, items: true },
          });
        }
      } else {
        existingDrafts = await queryRunner.manager.find(RmRequest, {
          where: [
            { poId, status: RmRequestStatus.DRAFT, createdById: user.userId },
            { poId, status: RmRequestStatus.REJECTED, createdById: user.userId },
          ],
          relations: { salesOrderComponent: true, items: true },
        });
      }

      const inputScNumbers = dto.scs.map(sc => sc.scNumber.trim());

      for (const draft of existingDrafts) {
        if (!inputScNumbers.includes(draft.salesOrderComponent!.scNumber)) {
          const issueCount = await queryRunner.manager.count(MaterialIssueItem, {
            where: { rmItem: { rmFormId: draft.id } },
          });
          if (issueCount === 0) {
            await queryRunner.manager.delete(RmItem, { rmFormId: draft.id });
            await queryRunner.manager.delete(RmRequest, { id: draft.id });
            await queryRunner.manager.delete(SalesOrderComponent, { id: draft.scId });
          }
        }
      }

      for (const scDto of dto.scs) {
        const scNumber = scDto.scNumber.trim();
        let draft = existingDrafts.find(d => d.salesOrderComponent?.scNumber === scNumber);

        let sc: SalesOrderComponent | null = null;
        if (draft) {
          sc = draft.salesOrderComponent!;
          sc.productName = scDto.productName;
          sc.targetQuantity = scDto.targetQuantity || 1;
          await queryRunner.manager.save(sc);
          await queryRunner.manager.save(draft);
        } else {
          console.log(`[DEBUG] updateDraftRm finding SC ${scNumber} for PO ${po.id}`);
          sc = await queryRunner.manager.findOne(SalesOrderComponent, {
            where: { poId: po.id, scNumber },
            relations: { rmRequest: true }
          });
          console.log(`[DEBUG] updateDraftRm found SC:`, sc?.id);
          if (sc) {
            const isAllowed = isAdmin || sc.rmRequest?.status === RmRequestStatus.DRAFT;
            if (sc.rmRequest && !isAllowed) {
              console.log(`[DEBUG] throwing ConflictException for SC ${scNumber}`);
              throw new ConflictException(`SC ${scNumber} already has a non-DRAFT RM Request.`);
            } else if (sc.rmRequest) {
              draft = sc.rmRequest;
              sc.productName = scDto.productName;
              sc.targetQuantity = scDto.targetQuantity || 1;
              await queryRunner.manager.save(sc);
            }
          } else {
            sc = queryRunner.manager.create(SalesOrderComponent, {
              poId: po.id,
              scNumber,
              productName: scDto.productName,
              targetQuantity: scDto.targetQuantity || 1,
              status: ScStatus.DRAFT,
            });
            sc = await queryRunner.manager.save(sc);
          }

          if (!draft) {
            draft = queryRunner.manager.create(RmRequest, {
              poId: po.id,
              scId: sc.id,
              createdById: user.userId,
              status: RmRequestStatus.DRAFT,
            });
            draft = await queryRunner.manager.save(draft);
          }
        }

        // Upsert items safely in-place so existing foreign key references are not broken
        const existingItems = await queryRunner.manager.find(RmItem, {
          where: { rmFormId: draft.id },
        });

        const processedItemIds = new Set<string>();

        for (const itemDto of scDto.items) {
          const product = await queryRunner.manager.findOne(Product, { where: { id: itemDto.productId } });
          if (!product || !product.isActive) {
            throw new BadRequestException(`Product ${itemDto.productId} not found or inactive`);
          }

          const normalizedPartName = (itemDto.partName?.trim() || itemDto.remarks?.trim() || '').toLowerCase();
          let matchedItem = existingItems.find(
            ei =>
              !processedItemIds.has(ei.id) &&
              ei.mappedProductId === product.id &&
              (ei.partName || ei.remarks || '').trim().toLowerCase() === normalizedPartName,
          );
          if (!matchedItem && itemDto.partNumber) {
            matchedItem = existingItems.find(
              ei => !processedItemIds.has(ei.id) && ei.partNumber === itemDto.partNumber,
            );
          }
          if (!matchedItem) {
            matchedItem = existingItems.find(
              ei => !processedItemIds.has(ei.id) && ei.mappedProductId === product.id,
            );
          }

          const specVal = itemDto.spec ? itemDto.spec.trim() : '';
          const descVal = itemDto.description ? itemDto.description.trim() : undefined;
          const qtyVal = QuantityCalculator.roundDecimal(itemDto.quantity);
          const partNoVal = itemDto.partNumber?.trim() || undefined;
          const partNameVal = itemDto.partName?.trim() || itemDto.remarks?.trim() || undefined;
          const remarksVal = itemDto.remarks?.trim() || itemDto.partName?.trim() || undefined;

          if (matchedItem) {
            matchedItem.material = product.name;
            matchedItem.mappedProductId = product.id;
            matchedItem.grade = specVal;
            matchedItem.size = specVal;
            matchedItem.description = descVal;
            matchedItem.quantity = qtyVal;
            matchedItem.partNumber = partNoVal;
            matchedItem.partName = partNameVal;
            matchedItem.remarks = remarksVal;
            matchedItem.isSet = Boolean(itemDto.isSet);
            matchedItem.originalMaterial = product.name;
            if (!matchedItem.originalGrade) matchedItem.originalGrade = specVal;
            if (!matchedItem.originalQuantity) matchedItem.originalQuantity = qtyVal;
            await queryRunner.manager.save(RmItem, matchedItem);
            processedItemIds.add(matchedItem.id);
          } else {
            const newItem = queryRunner.manager.create(RmItem, {
              rmFormId: draft.id,
              scId: sc!.id,
              material: product.name,
              mappedProductId: product.id,
              materialType: 'ROUND_BAR',
              grade: specVal,
              size: specVal,
              description: descVal,
              originalMaterial: product.name,
              originalGrade: specVal,
              originalSize: specVal,
              originalQuantity: qtyVal,
              quantity: qtyVal,
              partNumber: partNoVal,
              partName: partNameVal,
              remarks: remarksVal,
              isSet: Boolean(itemDto.isSet),
            });
            const saved = await queryRunner.manager.save(RmItem, newItem);
            processedItemIds.add(saved.id);
          }
        }

        // Clean up unreferenced deleted items
        for (const ei of existingItems) {
          if (!processedItemIds.has(ei.id)) {
            const issueCount = await queryRunner.manager.count(MaterialIssueItem, {
              where: { rmItemId: ei.id },
            });
            if (issueCount === 0) {
              await queryRunner.manager.delete(RmItem, { id: ei.id });
            }
          }
        }
      }

      await queryRunner.commitTransaction();
      console.log('[DEBUG] updateDraftRm transaction committed');
      const res = await this.getDraftRmByPo(poId, user);
      return res;
    } catch (error) {
      console.log('[DEBUG] updateDraftRm rolling back transaction');
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      console.log('[DEBUG] updateDraftRm releasing queryRunner');
      await queryRunner.release();
      console.log('[DEBUG] updateDraftRm queryRunner released');
    }
  }

  async submitDraftRmByPo(poId: string, user: any) {
    let result: any;
    const queryRunner = this.dataSource.createQueryRunner();
    console.log('[DEBUG] submitDraftRmByPo connecting...');
    await queryRunner.connect();
    console.log('[DEBUG] submitDraftRmByPo starting transaction...');
    await queryRunner.startTransaction();

    try {
      const isAdmin = user.role === UserRole.ADMIN;
      const isDesigner = user.role === UserRole.DESIGNER;

      const targetStatuses = isAdmin
        ? [
            RmRequestStatus.DRAFT,
            RmRequestStatus.SUBMITTED,
            RmRequestStatus.REVIEWED,
            RmRequestStatus.COMPLETED,
            RmRequestStatus.REJECTED,
          ]
        : [RmRequestStatus.DRAFT];

      const qb = queryRunner.manager.createQueryBuilder(RmRequest, 'rm')
        .select('rm.id')
        .where('rm.po_id = :poId', { poId })
        .andWhere('rm.status IN (:...statuses)', { statuses: targetStatuses });
      if (!isAdmin && !isDesigner) {
        qb.andWhere('rm.created_by_id = :userId', { userId: user.userId });
      }
      qb.setLock('pessimistic_write');
      console.log('[DEBUG] submitDraftRmByPo getting lock...');
      const draftsToLock = await qb.getMany();
      console.log('[DEBUG] submitDraftRmByPo lock acquired');

      const ownerCond = (!isAdmin && !isDesigner) ? { createdById: user.userId } : {};
      const drafts = await queryRunner.manager.find(RmRequest, {
         where: { poId, status: In(targetStatuses), ...ownerCond },
         relations: { salesOrderComponent: true, items: true }
      });

      if (!drafts.length) {
        throw new BadRequestException('No RM Requests found for this PO.');
      }

      const submittedScs: string[] = [];
      const draftsToSave: RmRequest[] = [];
      const scsToSave: SalesOrderComponent[] = [];
      const snapsToSave: RmItemSnapshot[] = [];

      for (const draft of drafts) {
        if (!draft.items || draft.items.length === 0) {
          throw new BadRequestException(`Cannot submit RM for SC ${draft.salesOrderComponent!.scNumber} without items.`);
        }

        draft.status = RmRequestStatus.SUBMITTED;
        draft.submittedAt = new Date();
        draft.salesOrderComponent!.status = ScStatus.SUBMITTED;
        
        scsToSave.push(draft.salesOrderComponent!);
        draftsToSave.push(draft);

        for (const item of draft.items) {
          const latestSnap = await queryRunner.manager.findOne(RmItemSnapshot, {
            where: { rmItemId: item.id },
            order: { revisionNumber: 'DESC' },
          });
          const revisionNumber = latestSnap ? latestSnap.revisionNumber + 1 : 1;
          const changeType = latestSnap
            ? SnapshotChangeType.DESIGNER_REVISION
            : SnapshotChangeType.ORIGINAL_SUBMISSION;

          const snap = queryRunner.manager.create(RmItemSnapshot, {
            rmItemId: item.id,
            rmFormId: draft.id,
            revisionNumber,
            changeType,
            changedById: user.userId,
            material: item.material,
            materialType: item.materialType,
            grade: item.grade,
            quantity: item.quantity,
            size: item.size,
            length: item.length,
            width: item.width,
            thickness: item.thickness,
            diameter: item.diameter,
            weight: item.weight,
            weightUnit: item.weightUnit,
          });
          snapsToSave.push(snap);
        }

        submittedScs.push(draft.salesOrderComponent!.scNumber);
      }

      await queryRunner.manager.save(SalesOrderComponent, scsToSave);
      await queryRunner.manager.save(RmRequest, draftsToSave);
      if (snapsToSave.length > 0) {
        await queryRunner.manager.save(RmItemSnapshot, snapsToSave);
      }

      await queryRunner.commitTransaction();
      console.log('[DEBUG] submitDraftRmByPo transaction committed');

      result = { 
        submittedScs, 
        draftId: drafts[0].id, 
        createdById: drafts[0].createdById 
      };
    } catch (error) {
      console.log('[DEBUG] submitDraftRmByPo rolling back transaction');
      if (queryRunner.isTransactionActive) {
         await queryRunner.rollbackTransaction();
      }
      throw error;
    } finally {
      console.log('[DEBUG] submitDraftRmByPo releasing queryRunner');
      await queryRunner.release();
      console.log('[DEBUG] submitDraftRmByPo queryRunner released');
    }

    if (this.workflowNotificationService && result) {
      // Do not wait for notifications (fire and forget)
      this.workflowNotificationService.notifyRmSubmitted({
        id: result.draftId,
        rmNumber: `SCs: ${result.submittedScs.join(', ')}`,
        createdById: result.createdById,
      }).catch(err => {
        console.error('[ERROR] Failed to send notifications', err);
      });
    }

    return { submittedScs: result.submittedScs };
  }

  async getMine(user: any) {
    // Both ADMIN and DESIGNER see all PO requisitions in My Requisitions
    const requests = await this.rmRepo.find({
      relations: { salesOrderComponent: { purchaseOrder: true }, items: true },
      order: { updatedAt: 'DESC' }
    });

    const grouped = new Map<string, any>();
    
    for (const req of requests) {
      const po = req.salesOrderComponent?.purchaseOrder;
      if (!po) continue;

      if (!grouped.has(po.id)) {
        grouped.set(po.id, {
          poId: po.id,
          poNumber: po.poNumber,
          poReceivedDate: formatDateOnly(po.poReceivedDate) || null,
          draftCount: 0,
          submittedCount: 0,
          rejectedCount: 0,
          scs: [],
          updatedAt: po.updatedAt,
        });
      }

      const group = grouped.get(po.id);
      
      if (req.status === RmRequestStatus.DRAFT) group.draftCount++;
      else if (req.status === RmRequestStatus.REJECTED) group.rejectedCount++;
      else group.submittedCount++;

      group.scs.push({
        rmId: req.id,
        scId: req.salesOrderComponent!.id,
        scNumber: req.salesOrderComponent!.scNumber,
        productName: req.salesOrderComponent!.productName,
        status: req.status,
        remarks: req.remarks,
        itemCount: req.items?.length || 0,
        items: (req.items || []).map((it) => ({
          id: it.id,
          material: it.material,
          grade: it.grade,
          quantity: it.quantity,
          size: it.size,
        })),
      });

      if (req.updatedAt > group.updatedAt) group.updatedAt = req.updatedAt;
    }

    return Array.from(grouped.values()).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  async getStoresQueue() {
    const requests = await this.rmRepo.find({
      where: {
        status: In([
          RmRequestStatus.SUBMITTED,
          RmRequestStatus.REVIEWED,
          RmRequestStatus.COMPLETED,
        ]),
      },
      relations: { purchaseOrder: true, salesOrderComponent: { purchaseOrder: true }, items: true },
      order: { updatedAt: 'DESC' },
    });

    const scIds = requests
      .map((r) => r.salesOrderComponent?.id || r.scId)
      .filter((id): id is string => !!id);

    const issuedMap = new Map<string, number>();
    const issuedItemsMap = new Map<string, any[]>();
    if (scIds.length > 0) {
      const issueSums: { scId: string; totalIssued: string }[] = await this.dataSource.query(
        `SELECT mi.sc_id as "scId", COALESCE(SUM(mii.quantity_issued), 0) as "totalIssued"
         FROM material_issue_items mii
         JOIN material_issues mi ON mi.id = mii.material_issue_id
         WHERE mi.sc_id = ANY($1) AND mi.issue_type = 'INITIAL_ISSUE'
         GROUP BY mi.sc_id`,
        [scIds],
      );
      for (const row of issueSums) {
        issuedMap.set(row.scId, Number(row.totalIssued) || 0);
      }

      const issueRows: any[] = await this.dataSource.query(
        `SELECT mi.sc_id as "scId", mii.rm_item_id as "rmItemId", mii.quantity_issued as "quantityIssued",
                COALESCE(mii.issued_product_name, p.name, ri.material) as "issuedProductName",
                COALESCE(mii.issued_product_id, ri.mapped_product_id::text) as "issuedProductId",
                ri.material as "requestedMaterial",
                ri.original_material as "originalMaterial",
                ri.original_grade as "originalGrade",
                ri.original_quantity as "originalQuantity",
                mi.issue_number as "issueNumber", mi.created_at as "issuedAt"
         FROM material_issue_items mii
         JOIN material_issues mi ON mi.id = mii.material_issue_id
         LEFT JOIN rm_items ri ON ri.id = mii.rm_item_id
         LEFT JOIN products p ON p.id::text = mii.issued_product_id
         WHERE mi.sc_id = ANY($1) AND mi.issue_type = 'INITIAL_ISSUE'
         ORDER BY mi.created_at ASC`,
        [scIds],
      );
      for (const row of issueRows) {
        if (!issuedItemsMap.has(row.scId)) {
          issuedItemsMap.set(row.scId, []);
        }
        issuedItemsMap.get(row.scId)!.push({
          rmItemId: row.rmItemId,
          issuedProductId: row.issuedProductId,
          issuedProductName: row.issuedProductName,
          requestedMaterial: row.requestedMaterial,
          originalMaterial: row.originalMaterial || row.requestedMaterial,
          originalGrade: row.originalGrade || '',
          originalQuantity: Number(row.originalQuantity) || 0,
          quantityIssued: Number(row.quantityIssued) || 0,
          issueNumber: row.issueNumber,
          issuedAt: row.issuedAt,
        });
      }
    }

    const grouped = new Map<string, any>();
    
    for (const req of requests) {
      const po = req.salesOrderComponent?.purchaseOrder || req.purchaseOrder;
      if (!po) continue;

      if (!grouped.has(po.id)) {
        grouped.set(po.id, {
          poId: po.id,
          poNumber: po.poNumber,
          poReceivedDate: formatDateOnly(po.poReceivedDate) || null,
          scs: [],
          updatedAt: po.updatedAt,
        });
      }

      const group = grouped.get(po.id);
      const scId = req.salesOrderComponent?.id || req.scId || req.id;
      const totalIssued = QuantityCalculator.roundDecimal(issuedMap.get(scId) || 0);
      const totalRequired = QuantityCalculator.roundDecimal(
        (req.items || []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)
      );
      const isFullyIssued = totalRequired > 0 && totalIssued >= totalRequired;
      const isPartiallyIssued = totalIssued > 0 && totalIssued < totalRequired;
      const remainingQuantity = Math.max(0, QuantityCalculator.roundDecimal(totalRequired - totalIssued));

      group.scs.push({
        rmId: req.id,
        scId,
        scNumber: req.salesOrderComponent?.scNumber || req.purchaseOrder?.poNumber || 'SC',
        productName: req.salesOrderComponent?.productName || 'Material Component',
        status: req.status,
        scStatus: req.salesOrderComponent?.status || ScStatus.SUBMITTED,
        itemCount: req.items?.length || 0,
        totalRequired,
        totalIssued,
        remainingQuantity,
        isFullyIssued,
        isPartiallyIssued,
        items: (req.items || []).map((it) => ({
          id: it.id,
          material: it.material,
          grade: it.grade || '',
          size: it.size || '',
          quantity: Number(it.quantity) || 0,
          partNumber: it.partNumber || '',
          partName: it.partName || '',
          description: it.description || '',
          originalMaterial: it.originalMaterial || it.material,
          originalGrade: it.originalGrade || it.grade || '',
          originalQuantity: Number(it.originalQuantity || it.quantity) || 0,
          mappedProductId: it.mappedProductId,
        })),
        issuedItems: issuedItemsMap.get(scId) || [],
      });

      if (req.updatedAt > group.updatedAt) group.updatedAt = req.updatedAt;
    }

    return Array.from(grouped.values()).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  async deleteRm(id: string, user: any) {
    const rm = await this.rmRepo.findOne({ where: { id }, relations: { salesOrderComponent: true } });
    if (!rm) throw new NotFoundException('RM not found');
    if (user && user.role !== UserRole.ADMIN && user.role !== UserRole.DESIGNER) {
      throw new NotFoundException('RM not found');
    }

    const scId = rm.scId || rm.salesOrderComponent?.id;
    if (scId) {
      const issues = await this.dataSource.query(
        `SELECT 1 FROM material_issues WHERE sc_id = $1 LIMIT 1`,
        [scId],
      );
      if (issues.length > 0) {
        throw new BadRequestException(
          'Cannot delete RM Requisition because materials have already been issued from stock. Material issues must be reversed first.',
        );
      }
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      await queryRunner.query(`DELETE FROM rm_item_snapshots WHERE rm_form_id = $1`, [id]);
      await queryRunner.query(`DELETE FROM rm_form_scs WHERE rm_form_id = $1 OR sc_id = $2`, [id, scId || '00000000-0000-0000-0000-000000000000']);
      await queryRunner.query(`DELETE FROM rm_items WHERE rm_form_id = $1`, [id]);
      await queryRunner.query(`DELETE FROM rm_requests WHERE id = $1`, [id]);

      // If the associated SC was in DRAFT, SUBMITTED, STORES_PENDING, or REJECTED with no material issues, clean it up too
      if (rm.salesOrderComponent && [ScStatus.DRAFT, ScStatus.SUBMITTED, ScStatus.STORES_PENDING, ScStatus.REJECTED].includes(rm.salesOrderComponent.status)) {
        await queryRunner.query(`DELETE FROM sales_order_components WHERE id = $1`, [rm.salesOrderComponent.id]);
      }

      await queryRunner.commitTransaction();
      return { success: true, message: 'RM Requisition deleted successfully.' };
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async deleteRmByPo(poId: string, user: any) {
    // Find all RM requests for this PO (either directly or via SC)
    const rms = await this.rmRepo.find({
      where: [
        { poId },
        { salesOrderComponent: { poId } },
      ],
      relations: { salesOrderComponent: true },
    });

    if (rms.length === 0) {
      throw new NotFoundException(`No RM requisitions found for Purchase Order "${poId}".`);
    }

    if (user && user.role !== UserRole.ADMIN && user.role !== UserRole.DESIGNER) {
      throw new BadRequestException('You do not have permission to delete these requisitions.');
    }

    const scIds = rms.map((r) => r.scId || r.salesOrderComponent?.id).filter(Boolean);
    if (scIds.length > 0) {
      const issues = await this.dataSource.query(
        `SELECT 1 FROM material_issues WHERE sc_id = ANY($1) LIMIT 1`,
        [scIds],
      );
      if (issues.length > 0) {
        throw new BadRequestException(
          'Cannot delete RM Requisitions because one or more components already have materials issued from stock.',
        );
      }
    }

    const rmIds = rms.map((r) => r.id);
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      await queryRunner.query(`DELETE FROM rm_item_snapshots WHERE rm_form_id = ANY($1)`, [rmIds]);
      await queryRunner.query(`DELETE FROM rm_form_scs WHERE rm_form_id = ANY($1) OR sc_id = ANY($2)`, [rmIds, scIds.length ? scIds : ['00000000-0000-0000-0000-000000000000']]);
      await queryRunner.query(`DELETE FROM rm_items WHERE rm_form_id = ANY($1)`, [rmIds]);
      await queryRunner.query(`DELETE FROM rm_requests WHERE id = ANY($1)`, [rmIds]);

      if (scIds.length > 0) {
        await queryRunner.query(`DELETE FROM sales_order_components WHERE id = ANY($1)`, [scIds]);
      }

      await queryRunner.commitTransaction();
      return { success: true, count: rmIds.length, message: `Deleted ${rmIds.length} RM requisition(s) successfully.` };
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async deleteRmItem(id: string, itemId: string, user: any) {
    const rm = await this.rmRepo.findOne({ where: { id } });
    if (!rm) throw new NotFoundException('RM not found');
    if (user.role !== UserRole.ADMIN && user.role !== UserRole.DESIGNER) throw new NotFoundException('RM not found');
    StateMachineValidator.assertRmDraft(rm.status, 'delete RM item');

    const item = await this.rmItemRepo.findOne({ where: { id: itemId, rmFormId: id } });
    if (!item) throw new NotFoundException('Item not found');

    await this.rmItemRepo.remove(item);
    return { success: true };
  }

  async updateRmItem(id: string, itemId: string, dto: any, user: any) {
    const rm = await this.rmRepo.findOne({ where: { id } });
    if (!rm) throw new NotFoundException('RM not found');
    if (user.role !== UserRole.ADMIN && user.role !== UserRole.DESIGNER) throw new NotFoundException('RM not found');
    if (user.role !== UserRole.ADMIN) {
      StateMachineValidator.assertRmDraft(rm.status, 'update RM item');
    }

    const item = await this.rmItemRepo.findOne({ where: { id: itemId, rmFormId: id } });
    if (!item) throw new NotFoundException('Item not found');

    if (dto.quantity !== undefined) item.quantity = QuantityCalculator.roundDecimal(dto.quantity);
    if (dto.spec !== undefined) {
      item.grade = dto.spec.trim();
      item.size = dto.spec.trim();
    }

    return this.rmItemRepo.save(item);
  }
}
