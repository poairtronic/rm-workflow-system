import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  DeliveryChallan,
  DeliveryChallanType,
} from '../../delivery-challan/entities/delivery-challan.entity.js';
import { extractGradeTag } from '../../delivery-challan/utils/vendor-dc-match.util.js';

export interface IntegrationDcLineRecord {
  lineId: string;
  dcItemId: string;
  requestId: string | null;
  scId: string | null;
  scNumber: string | null;
  productName: string | null;
  setHalf: 'HM' | 'LM' | null;
  qtySent: number;
  qtyReceived: number;
  actualReceivedQty: number;
  qcPassedQty: number;
  qcRejectedQty: number;
}

export interface IntegrationDcRecord {
  id: string;
  dcNumber: string;
  type: string;
  date: string;
  status: string;
  vendorId: string;
  vendorName: string;
  processName: string | null;
  items: IntegrationDcLineRecord[];
}

export interface IntegrationDcListResponse {
  contractVersion: '1.0';
  serverTime: string;
  fullSnapshot: true;
  hasMore: false;
  nextCursor: null;
  tombstones: [];
  items: IntegrationDcRecord[];
}

@Injectable()
export class IntegrationDcService {
  constructor(
    @InjectRepository(DeliveryChallan)
    private readonly dcRepo: Repository<DeliveryChallan>,
  ) {}

  async listType1Dcs(): Promise<IntegrationDcListResponse> {
    const dcs = await this.dcRepo
      .createQueryBuilder('dc')
      .leftJoin('dc.vendor', 'vendor')
      .leftJoin('dc.process', 'process')
      .leftJoin('dc.sc', 'dcSc')
      .leftJoin('dc.items', 'item')
      .leftJoin('item.sc', 'itemSc')
      .leftJoin('item.product', 'product')
      .select([
        'dc.id',
        'dc.challanNumber',
        'dc.type',
        'dc.dispatchDate',
        'dc.status',
        'dc.vendorId',
        'dc.scId',
        'dc.processName',
        'vendor.id',
        'vendor.name',
        'process.id',
        'process.name',
        'dcSc.id',
        'dcSc.scNumber',
        'item.id',
        'item.requestId',
        'item.scId',
        'item.partNumber',
        'item.partName',
        'item.quantityDispatched',
        'item.quantityReturned',
        'item.actualReceivedQty',
        'item.qcPassedQty',
        'item.qcRejectedQty',
        'item.createdAt',
        'itemSc.id',
        'itemSc.scNumber',
        'product.id',
        'product.name',
      ])
      .where('dc.type = :type', {
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
      })
      .orderBy('dc.dispatchDate', 'ASC')
      .addOrderBy('dc.id', 'ASC')
      .addOrderBy('item.createdAt', 'ASC')
      .addOrderBy('item.id', 'ASC')
      .getMany();

    return {
      contractVersion: '1.0',
      serverTime: new Date().toISOString(),
      fullSnapshot: true,
      hasMore: false,
      nextCursor: null,
      tombstones: [],
      items: dcs.map((dc) => ({
        id: dc.id,
        dcNumber: dc.challanNumber,
        type: dc.type,
        date:
          dc.dispatchDate instanceof Date
            ? dc.dispatchDate.toISOString()
            : new Date(dc.dispatchDate).toISOString(),
        status: dc.status,
        vendorId: dc.vendorId,
        vendorName: dc.vendor?.name ?? '',
        processName: dc.processName ?? dc.process?.name ?? null,
        items: (dc.items ?? []).map((item) => ({
          lineId: item.id,
          dcItemId: item.id,
          requestId: item.requestId ?? null,
          scId: item.scId ?? dc.scId ?? null,
          scNumber:
            item.sc?.scNumber ?? item.partNumber ?? dc.sc?.scNumber ?? null,
          productName: item.partName ?? item.product?.name ?? null,
          setHalf: extractGradeTag(item.partName ?? item.product?.name ?? null),
          qtySent: Number(item.quantityDispatched ?? 0),
          qtyReceived: Number(item.quantityReturned ?? 0),
          actualReceivedQty: Number(item.actualReceivedQty ?? 0),
          qcPassedQty: Number(item.qcPassedQty ?? 0),
          qcRejectedQty: Number(item.qcRejectedQty ?? 0),
        })),
      })),
    };
  }
}
