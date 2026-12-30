import 'reflect-metadata';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DeliveryChallanService } from './delivery-challan.service.js';
import { IntegrationVendorRequestService } from '../integration/services/integration-vendor-request.service.js';
import {
  DeliveryChallan,
  DeliveryChallanStatus,
  DeliveryChallanType,
} from './entities/delivery-challan.entity.js';
import { DeliveryChallanItem } from './entities/delivery-challan-item.entity.js';
import { DcMovement, DcMovementStatus } from './entities/dc-movement.entity.js';
import { DcQcInspection } from './entities/dc-qc-inspection.entity.js';
import { DcReworkItem } from './entities/dc-rework-item.entity.js';
import {
  VendorDcQcMode,
  VendorDcRequest,
  VendorDcRequestStatus,
  VendorDcVerificationMode,
} from './entities/vendor-dc-request.entity.js';

describe('S4: Admin Closure on Production-linked DC lines (Option 3)', () => {
  const origEnv = { ...process.env };
  let service: DeliveryChallanService;
  let challan: any;
  let items: any[];
  let requests: VendorDcRequest[];
  let movements: any[];
  let savedLogs: any[];
  let challanRepo: any;

  beforeEach(() => {
    process.env = { ...origEnv, VENDOR_DC_V2_ENABLED: 'true' };
    items = [];
    requests = [];
    movements = [];
    savedLogs = [];

    challan = {
      id: 'dc-1',
      challanNumber: 'SDC/2627/0300',
      type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
      status: DeliveryChallanStatus.PARTIALLY_RETURNED,
      vendorId: 'v-1',
      items,
    };

    challanRepo = {
      findOne: vi.fn(async () => ({ ...challan, items })),
      save: vi.fn(async (d) => {
        challan = { ...d };
        return challan;
      }),
    };

    const itemRepo: any = {
      find: vi.fn(async () => items),
      save: vi.fn(async (d) => {
        const idx = items.findIndex((i) => i.id === d.id);
        if (idx >= 0) items[idx] = { ...d };
        return d;
      }),
    };
    const movementRepo: any = {
      findOne: vi.fn(async ({ where }: any) =>
        movements.find((m) => m.challanItemId === where?.challanItemId) ?? null,
      ),
      save: vi.fn(async (d) => {
        const idx = movements.findIndex((m) => m.challanItemId === d.challanItemId);
        if (idx >= 0) movements[idx] = { ...d };
        return d;
      }),
    };
    const qcLogRepo: any = {
      create: vi.fn((d) => ({ ...d })),
      save: vi.fn(async (d) => {
        savedLogs.push({ ...d });
        return d;
      }),
    };
    const reqRepo: any = {
      find: vi.fn(async () => requests),
    };

    const qr: any = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      manager: {
        findOne: vi.fn(async (entity) => {
          if (entity === DeliveryChallan) return challan;
          return null;
        }),
        find: vi.fn(async (entity) => {
          if (entity === DeliveryChallanItem) return items;
          return [];
        }),
        save: vi.fn(async (d) => {
          if (d?.challanNumber) challan = { ...d };
          else if (d?.batchReceivedQty !== undefined) savedLogs.push({ ...d });
          return d;
        }),
        getRepository: vi.fn((entity) => {
          if (entity === DeliveryChallanItem) return itemRepo;
          if (entity === VendorDcRequest) return reqRepo;
          if (entity === DcMovement) return movementRepo;
          if (entity === DcQcInspection) return qcLogRepo;
          return { find: vi.fn(async () => []), save: vi.fn(async (d) => d) };
        }),
      },
    };

    service = new DeliveryChallanService(
      challanRepo,
      itemRepo,
      movementRepo,
      qcLogRepo,
      {} as any,
      { createQueryRunner: vi.fn(() => qr) } as any,
    );
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it('non-Production DC (no requestId) closes permanently without requiring a reason', async () => {
    items = [
      {
        id: 'item-unlinked',
        requestId: null,
        quantityDispatched: 10,
        actualReceivedQty: 4,
      },
    ];
    challan.items = items;

    const res = await service.closeChallan('dc-1', 'admin-1');
    expect(res.status).toBe(DeliveryChallanStatus.CLOSED);
    expect(items[0].adminClosed).toBeUndefined();
  });

  it('Production-linked DC requires a non-blank reason', async () => {
    items = [
      {
        id: 'item-1',
        requestId: 'req-1',
        quantityDispatched: 10,
        actualReceivedQty: 6,
        qcPendingQty: 6,
      },
    ];
    challan.items = items;
    requests = [{ requestId: 'req-1', qcMode: VendorDcQcMode.PRODUCTION } as any];

    await expect(service.closeChallan('dc-1', 'admin-1', '   ')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ADMIN_CLOSE_REASON_REQUIRED' }),
    });
  });

  it('PRODUCTION line: records cumulative adminClosed fields, does NOT change qcPendingQty, keeps DC open while qty left', async () => {
    items = [
      {
        id: 'item-prod',
        requestId: 'req-prod',
        quantityDispatched: 10,
        actualReceivedQty: 6,
        qcPendingQty: 6,
        qcPassedQty: 0,
        qcRejectedQty: 0,
      },
    ];
    challan.items = items;
    requests = [{ requestId: 'req-prod', qcMode: VendorDcQcMode.PRODUCTION } as any];

    const res1 = await service.closeChallan('dc-1', 'admin-uuid-1', 'Partial batch cleared');
    expect(res1.status).toBe(DeliveryChallanStatus.PARTIALLY_RETURNED);
    expect(items[0].adminClosed).toBe(true);
    expect(items[0].adminClosedQty).toBe(6);
    expect(items[0].adminClosedBy).toBe('admin-uuid-1');
    expect(items[0].adminCloseReason).toBe('Partial batch cleared');
    expect(items[0].adminClosedAt).toBeInstanceOf(Date);
    expect(items[0].qcPendingQty).toBe(6);
    expect(items[0].qcPassedQty).toBe(0);

    // Later inward brings total to 10; second Admin Closure updates cumulative qty and closes DC
    items[0].actualReceivedQty = 10;
    const res2 = await service.closeChallan('dc-1', 'admin-uuid-2', 'Final batch cleared');
    expect(res2.status).toBe(DeliveryChallanStatus.CLOSED);
    expect(items[0].adminClosedQty).toBe(10);
    expect(items[0].adminClosedBy).toBe('admin-uuid-2');
    expect(items[0].qcPendingQty).toBe(6);
  });

  it('RM line: passes only inwarded qcPendingQty, keeps rejected on Rework, updates movement, keeps DC open', async () => {
    items = [
      {
        id: 'item-rm',
        requestId: 'req-rm',
        quantityDispatched: 10,
        actualReceivedQty: 6,
        qcPendingQty: 4,
        qcPassedQty: 1,
        qcRejectedQty: 1,
      },
    ];
    movements = [
      {
        challanId: 'dc-1',
        challanItemId: 'item-rm',
        dispatchedQty: 10,
        returnedQty: 1,
        status: DcMovementStatus.PARTIALLY_RETURNED,
      },
    ];
    challan.items = items;
    requests = [{ requestId: 'req-rm', qcMode: VendorDcQcMode.RM } as any];

    const res = await service.closeChallan('dc-1', 'admin-uuid-1', 'Pass inwarded RM pieces');
    expect(res.status).toBe(DeliveryChallanStatus.PARTIALLY_RETURNED);
    expect(items[0].qcPendingQty).toBe(0);
    expect(items[0].qcPassedQty).toBe(5);
    expect(items[0].qcRejectedQty).toBe(1);
    expect(items[0].quantityReturned).toBe(6);
    expect(items[0].adminClosed).toBe(true);
    expect(items[0].adminClosedQty).toBe(6);
    expect(movements[0].returnedQty).toBe(5);
    expect(savedLogs).toHaveLength(1);
  });

  it('Option 3 mixed DC: applies adminClosed fields only to linked lines and keeps DC open while ANY line has qty left', async () => {
    items = [
      {
        id: 'item-linked',
        requestId: 'req-1',
        quantityDispatched: 4,
        actualReceivedQty: 4,
        qcPendingQty: 0,
        qcPassedQty: 4,
        qcRejectedQty: 0,
      },
      {
        id: 'item-unlinked',
        requestId: null,
        quantityDispatched: 3,
        actualReceivedQty: 1,
        qcPendingQty: 0,
        qcPassedQty: 0,
        qcRejectedQty: 0,
      },
    ];
    challan.items = items;
    requests = [{ requestId: 'req-1', qcMode: VendorDcQcMode.PRODUCTION } as any];

    const res = await service.closeChallan('dc-1', 'admin-uuid-1', 'Close linked qty');
    expect(res.status).toBe(DeliveryChallanStatus.PARTIALLY_RETURNED);
    expect(items[0].adminClosed).toBe(true);
    expect(items[0].adminClosedQty).toBe(4);
    expect(items[1].adminClosed).toBeUndefined();
    expect(items[1].adminClosedQty).toBeUndefined();
  });

  it('GET /vendor-dc-requests/:requestId returns all 6 Admin Closure fields and dcLineClosed ignores adminClosedQty', async () => {
    const closedAt = new Date('2026-12-30T06:00:00.000Z');
    const dcItem: any = {
      id: 'item-1',
      challanId: 'dc-1',
      requestId: 'req-1',
      partName: 'Shaft A',
      quantityDispatched: 10,
      actualReceivedQty: 6,
      qcPendingQty: 0,
      qcPassedQty: 6,
      qcRejectedQty: 0,
      adminClosed: true,
      adminClosedQty: 6,
      adminClosedAt: closedAt,
      adminClosedBy: 'admin-uuid-1',
      adminCloseReason: 'Partial admin closure',
      challan: {
        id: 'dc-1',
        challanNumber: 'SDC/2627/0300',
        vendorId: 'v-1',
        vendor: { name: 'Vendor 1' },
        status: DeliveryChallanStatus.PARTIALLY_RETURNED,
      },
    };
    const req: VendorDcRequest = {
      id: 'row-1',
      requestId: 'req-1',
      status: VendorDcRequestStatus.DC_RAISED,
      verificationMode: VendorDcVerificationMode.DUAL,
      qcMode: VendorDcQcMode.PRODUCTION,
      vendorId: 'v-1',
      vendor: { name: 'Vendor 1' } as any,
      scNumber: 'SC-101',
      productName: 'Shaft A',
      operationName: 'CNC Turning',
      quantity: 10,
      dcId: 'dc-1',
      dcItemId: 'item-1',
      dcNumber: 'SDC/2627/0300',
      dc: dcItem.challan,
      dcItem,
      createdAt: closedAt,
    } as any;
    const integrationService = new IntegrationVendorRequestService(
      { findOne: vi.fn(async () => req) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {
        getRepository: vi.fn((entity) => {
          if (entity === DeliveryChallanItem) return { find: vi.fn(async () => [dcItem]) };
          if (entity === DcReworkItem) return { find: vi.fn(async () => []) };
          return { find: vi.fn(async () => []) };
        }),
      } as any,
    );

    const out = await integrationService.getByRequestId('req-1');
    expect(out.dcLines[0]).toMatchObject({
      actualReceivedQty: 6,
      adminClosed: true,
      adminClosedQty: 6,
      adminClosedAt: closedAt.toISOString(),
      adminClosedBy: 'admin-uuid-1',
      adminCloseReason: 'Partial admin closure',
      dcLineClosed: false,
    });
    expect(out.dcLineClosed).toBe(false);
  });
});
