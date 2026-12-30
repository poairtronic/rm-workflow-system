import 'reflect-metadata';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DeliveryChallanService } from './delivery-challan.service.js';
import {
  DeliveryChallan,
  DeliveryChallanStatus,
  DeliveryChallanType,
} from './entities/delivery-challan.entity.js';
import { DeliveryChallanItem } from './entities/delivery-challan-item.entity.js';
import { DcReworkItem, ReworkItemStatus } from './entities/dc-rework-item.entity.js';
import { VendorDcQcMode, VendorDcRequest } from './entities/vendor-dc-request.entity.js';

describe('Rework item closure & same-vendor rework inward', () => {
  let service: DeliveryChallanService;
  let reworkRow: any;
  let otherReworkRows: any[];
  let sourceDcRow: any;
  let dcItemRows: any[];
  let requestRow: any;
  let savedEntities: any[];
  let fireNotificationSpy: any;

  beforeEach(() => {
    savedEntities = [];
    reworkRow = {
      id: 'rw-1',
      sourceDcId: 'dc-1',
      sourceDcNumber: 'SDC/2627/0349',
      requestId: null,
      dcType: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
      productId: 'prod-1',
      productName: 'ARG DIA 17.001/17.009-CARBIDE',
      partNumber: 'P01051-LUCAS TVS - 2295',
      uom: 'PCS',
      originalVendorId: 'v-1',
      originalVendorName: 'SURESH CNC',
      rejectedQty: 1,
      reworkStatus: ReworkItemStatus.PENDING_ACK,
      closureReason: null,
      closedAt: null,
      closedById: null,
    };
    otherReworkRows = [];
    sourceDcRow = {
      id: 'dc-1',
      challanNumber: 'SDC/2627/0349',
      type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
      status: DeliveryChallanStatus.PARTIALLY_RETURNED,
      vendorId: 'v-1',
    };
    dcItemRows = [
      {
        id: 'item-1',
        challanId: 'dc-1',
        productId: 'prod-1',
        partNumber: 'P01051-LUCAS TVS - 2295',
        quantityDispatched: 1,
        actualReceivedQty: 1,
        qcPendingQty: 0,
        qcPassedQty: 0,
        qcRejectedQty: 1,
      },
    ];
    requestRow = null;

    const rwRepo = {
      findOne: vi.fn(async () => reworkRow),
      find: vi.fn(async () => [reworkRow, ...otherReworkRows]),
      save: vi.fn(async (d: any) => {
        savedEntities.push({ kind: 'rework', data: { ...d } });
        return { ...d };
      }),
    };

    const dcRepo = {
      findOne: vi.fn(async () => sourceDcRow),
      save: vi.fn(async (d: any) => {
        savedEntities.push({ kind: 'dc', data: { ...d } });
        return { ...d };
      }),
    };

    const itemRepo = {
      find: vi.fn(async () => dcItemRows),
      save: vi.fn(async (d: any) => {
        savedEntities.push({ kind: 'item', data: { ...d } });
        return { ...d };
      }),
    };

    const reqRepo = {
      findOne: vi.fn(async () => requestRow),
      find: vi.fn(async () => (requestRow ? [requestRow] : [])),
    };

    const manager: any = {
      findOne: vi.fn(async (entity: any) => {
        if (entity === DeliveryChallan) return sourceDcRow;
        if (entity === DcReworkItem) return reworkRow;
        return null;
      }),
      find: vi.fn(async (entity: any) => {
        if (entity === DeliveryChallanItem) return dcItemRows;
        if (entity === DcReworkItem) return [reworkRow, ...otherReworkRows];
        return [];
      }),
      save: vi.fn(async (d: any) => {
        savedEntities.push({ kind: 'generic', data: { ...d } });
        return { ...d };
      }),
      getRepository: vi.fn((entity: any) => {
        if (entity === DcReworkItem) return rwRepo;
        if (entity === DeliveryChallan) return dcRepo;
        if (entity === DeliveryChallanItem) return itemRepo;
        if (entity === VendorDcRequest) return reqRepo;
        return { findOne: vi.fn(async () => null), find: vi.fn(async () => []), save: vi.fn(async (d: any) => d) };
      }),
    };

    const qr: any = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      manager,
    };

    const dataSource: any = {
      createQueryRunner: () => qr,
      getRepository: manager.getRepository,
    };

    service = new DeliveryChallanService(
      dcRepo as any,
      itemRepo as any,
      {} as any,
      {} as any,
      rwRepo as any,
      dataSource,
    );

    fireNotificationSpy = vi
      .spyOn(service as any, 'fireNotification')
      .mockImplementation(() => undefined);
  });

  it('closes a PENDING_ACK rework item with reason and closes source DC when all accounted', async () => {
    const res = await service.closeReworkItem(
      'rw-1',
      { reason: 'Accepted with deviation by customer' },
      'user-1',
    );

    expect(res.reworkItem.reworkStatus).toBe(ReworkItemStatus.CLOSED_NO_REWORK);
    expect(res.reworkItem.closureReason).toBe('Accepted with deviation by customer');
    expect(res.reworkItem.closedById).toBe('user-1');
    expect(res.reworkItem.closedAt).toBeInstanceOf(Date);
    expect(res.sourceDc?.status).toBe(DeliveryChallanStatus.CLOSED);
    expect(fireNotificationSpy).toHaveBeenCalledWith('DC_CLOSED', expect.any(Object), 'user-1');
  });

  it('closes a MARKED_OKAY rework item with reason', async () => {
    reworkRow.reworkStatus = ReworkItemStatus.MARKED_OKAY;

    const res = await service.closeReworkItem(
      'rw-1',
      { reason: 'Scrapped internally' },
      'user-2',
    );

    expect(res.reworkItem.reworkStatus).toBe(ReworkItemStatus.CLOSED_NO_REWORK);
    expect(res.reworkItem.closureReason).toBe('Scrapped internally');
    expect(res.reworkItem.closedById).toBe('user-2');
  });

  it('rejects closing when reason is blank/whitespace', async () => {
    await expect(
      service.closeReworkItem('rw-1', { reason: '   ' }, 'user-1'),
    ).rejects.toThrow(/reason is required/i);
  });

  it('blocks closing a PRODUCTION-mode rework item with 409', async () => {
    reworkRow.requestId = 'req-prod-1';
    requestRow = { requestId: 'req-prod-1', qcMode: VendorDcQcMode.PRODUCTION };

    await expect(
      service.closeReworkItem('rw-1', { reason: 'Try close' }, 'user-1'),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'PRODUCTION_MODE_CLOSE_BLOCKED' }),
    });
  });

  it('rejects closing an already RE_DISPATCHED or CLOSED_NO_REWORK item', async () => {
    reworkRow.reworkStatus = ReworkItemStatus.RE_DISPATCHED;
    await expect(
      service.closeReworkItem('rw-1', { reason: 'Already sent' }, 'user-1'),
    ).rejects.toThrow(/cannot be closed from status RE_DISPATCHED/i);

    reworkRow.reworkStatus = ReworkItemStatus.CLOSED_NO_REWORK;
    await expect(
      service.closeReworkItem('rw-1', { reason: 'Already closed' }, 'user-1'),
    ).rejects.toThrow(/cannot be closed from status CLOSED_NO_REWORK/i);
  });

  it('keeps source DC open when another rework item on the same DC is still open', async () => {
    otherReworkRows = [
      {
        id: 'rw-2',
        sourceDcId: 'dc-1',
        reworkStatus: ReworkItemStatus.RE_DISPATCHED,
        reworkDc: { id: 'dc-2', status: DeliveryChallanStatus.DISPATCHED },
      },
    ];

    const res = await service.closeReworkItem(
      'rw-1',
      { reason: 'No rework needed for batch 1' },
      'user-1',
    );

    expect(res.reworkItem.reworkStatus).toBe(ReworkItemStatus.CLOSED_NO_REWORK);
    expect(res.sourceDc?.status).toBe(DeliveryChallanStatus.PARTIALLY_RETURNED);
    expect(fireNotificationSpy).not.toHaveBeenCalled();
  });

  it('allows same-vendor rework inwarding when actualReceivedQty already equals quantityDispatched', async () => {
    reworkRow.reworkStatus = ReworkItemStatus.RE_DISPATCHED;
    reworkRow.reworkDcId = 'dc-1';
    sourceDcRow.status = DeliveryChallanStatus.DISPATCHED;
    dcItemRows = [
      {
        id: 'item-1',
        challanId: 'dc-1',
        productId: 'prod-1',
        partNumber: 'P01051-LUCAS TVS - 2295',
        quantityDispatched: 1,
        actualReceivedQty: 1,
        qcPendingQty: 0,
        qcPassedQty: 0,
        qcRejectedQty: 1,
      },
    ];

    const res = await service.processChallanReturn(
      'dc-1',
      {
        actualReceiptDate: new Date().toISOString(),
        items: [
          {
            itemId: 'item-1',
            receivedQty: 1,
            actualReceivedQty: 1,
          } as any,
        ],
      },
      'user-1',
    );

    expect(res.status).toBe(DeliveryChallanStatus.PARTIALLY_RETURNED);
    expect(dcItemRows[0].qcPendingQty).toBe(1);
    expect(dcItemRows[0].actualReceivedQty).toBe(1);
  });
});
