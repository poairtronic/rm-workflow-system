import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, MoreThanOrEqual, Repository } from 'typeorm';
import {
  SalesOrderComponent,
  ScStatus,
} from '../../sc/entities/sc.entity.js';
import { RmItem } from '../../rm/entities/rm-item.entity.js';
import { MaterialIssueItem } from '../../material-issue/entities/material-issue-item.entity.js';

export interface IntegrationScMaterialIssued {
  issued: boolean;
  totalIssuedQty: number;
  lastIssuedAt: string | null;
}

export interface IntegrationScRmItem {
  rmItemId: string;
  partName: string | null;
  quantity: number;
  qtyPerUnit: number | null;
  isSet: boolean;
  weightUnit: string;
  materialIssued: IntegrationScMaterialIssued;
}

export interface IntegrationScRecord {
  rmScId: string;
  scNumber: string;
  poNumber: string;
  status: ScStatus;
  productName: string;
  targetQuantity: number;
  updatedAt: string;
  rmItems: IntegrationScRmItem[];
}

export interface IntegrationScListResponse {
  contractVersion: '1.0';
  serverTime: string;
  fullSnapshot: boolean;
  hasMore: false;
  nextCursor: null;
  tombstones: [];
  items: IntegrationScRecord[];
}

@Injectable()
export class IntegrationScService {
  constructor(
    @InjectRepository(SalesOrderComponent)
    private readonly scRepo: Repository<SalesOrderComponent>,
    @InjectRepository(RmItem)
    private readonly rmItemRepo: Repository<RmItem>,
    @InjectRepository(MaterialIssueItem)
    private readonly issueItemRepo: Repository<MaterialIssueItem>,
  ) {}

  async listSalesOrderComponents(): Promise<IntegrationScListResponse> {
    const baseResponse: IntegrationScListResponse = {
      contractVersion: '1.0',
      serverTime: new Date().toISOString(),
      fullSnapshot: false,
      hasMore: false,
      nextCursor: null,
      tombstones: [],
      items: [],
    };

    const rawFromDate = process.env.INTEGRATION_SC_FROM_DATE?.trim();
    if (!rawFromDate) {
      return baseResponse;
    }

    const fromDate = new Date(rawFromDate);
    if (Number.isNaN(fromDate.getTime())) {
      return baseResponse;
    }

    const scs = await this.scRepo.find({
      where: {
        status: Not(In([ScStatus.DRAFT, ScStatus.REJECTED])),
        createdAt: MoreThanOrEqual(fromDate),
      },
      relations: {
        purchaseOrder: true,
      },
      order: {
        createdAt: 'ASC',
        id: 'ASC',
      },
    });

    if (scs.length === 0) {
      baseResponse.fullSnapshot = true;
      return baseResponse;
    }

    const scIds = scs.map((sc) => sc.id);

    const rmItems = await this.rmItemRepo.find({
      where: {
        scId: In(scIds),
      },
      order: {
        createdAt: 'ASC',
        id: 'ASC',
      },
    });

    const rmItemIds = rmItems.map((item) => item.id);
    const issuedByRmItemId = new Map<
      string,
      { totalIssuedQty: number; lastIssuedAt: string | null }
    >();

    if (rmItemIds.length > 0) {
      const aggregates = await this.issueItemRepo
        .createQueryBuilder('mii')
        .innerJoin('mii.materialIssue', 'mi')
        .select('mii.rmItemId', 'rmItemId')
        .addSelect('COALESCE(SUM(mii.quantityIssued), 0)', 'totalIssuedQty')
        .addSelect('MAX(mi.issueDate)', 'lastIssuedAt')
        .where('mii.rmItemId IN (:...rmItemIds)', { rmItemIds })
        .groupBy('mii.rmItemId')
        .getRawMany<{
          rmItemId: string;
          totalIssuedQty: string;
          lastIssuedAt: Date | string | null;
        }>();

      for (const row of aggregates) {
        issuedByRmItemId.set(row.rmItemId, {
          totalIssuedQty: Number(row.totalIssuedQty ?? 0),
          lastIssuedAt: row.lastIssuedAt
            ? new Date(row.lastIssuedAt).toISOString()
            : null,
        });
      }
    }

    const targetQtyByScId = new Map<string, number>();
    for (const sc of scs) {
      targetQtyByScId.set(sc.id, Number(sc.targetQuantity));
    }

    const rmItemsByScId = new Map<string, IntegrationScRmItem[]>();
    for (const item of rmItems) {
      if (!item.scId) continue;
      const issued = issuedByRmItemId.get(item.id) ?? {
        totalIssuedQty: 0,
        lastIssuedAt: null,
      };
      const isSet = Boolean(item.isSet);
      const totalQuantity = Number(item.quantity);
      const targetQty = targetQtyByScId.get(item.scId) ?? 0;
      const divisor = targetQty * (isSet ? 2 : 1);
      const qtyPerUnit =
        divisor > 0
          ? Math.round((totalQuantity / divisor) * 1000) / 1000
          : null;

      const mappedItem: IntegrationScRmItem = {
        rmItemId: item.id,
        partName: item.partName ?? null,
        quantity: totalQuantity,
        qtyPerUnit,
        isSet,
        weightUnit: item.weightUnit,
        materialIssued: {
          issued: issued.totalIssuedQty > 0,
          totalIssuedQty: issued.totalIssuedQty,
          lastIssuedAt: issued.lastIssuedAt,
        },
      };

      const existing = rmItemsByScId.get(item.scId);
      if (existing) {
        existing.push(mappedItem);
      } else {
        rmItemsByScId.set(item.scId, [mappedItem]);
      }
    }

    baseResponse.fullSnapshot = true;
    baseResponse.items = scs.map((sc) => ({
      rmScId: sc.id,
      scNumber: sc.scNumber,
      poNumber: sc.purchaseOrder?.poNumber ?? '',
      status: sc.status,
      productName: sc.productName,
      targetQuantity: Number(sc.targetQuantity),
      updatedAt: sc.updatedAt.toISOString(),
      rmItems: rmItemsByScId.get(sc.id) ?? [],
    }));

    return baseResponse;
  }
}
