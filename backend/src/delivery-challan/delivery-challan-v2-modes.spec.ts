import 'reflect-metadata';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { DeliveryChallanService } from './delivery-challan.service.js';
import {
  DeliveryChallan,
  DeliveryChallanStatus,
  DeliveryChallanType,
} from './entities/delivery-challan.entity.js';
import { DeliveryChallanItem } from './entities/delivery-challan-item.entity.js';
import { DcMovement } from './entities/dc-movement.entity.js';
import { DcQcInspection } from './entities/dc-qc-inspection.entity.js';
import { DcReworkItem, ReworkItemStatus } from './entities/dc-rework-item.entity.js';
import {
  VendorDcQcMode,
  VendorDcRequest,
  VendorDcRequestStatus,
  VendorDcVerificationMode,
} from './entities/vendor-dc-request.entity.js';
import { Vendor } from '../vendor/entities/vendor.entity.js';
import { SalesOrderComponent } from '../sc/entities/sc.entity.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function futureDateStr(daysAhead = 1): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return d.toISOString().split('T')[0];
}

describe('DeliveryChallanService — V1-V4 Vendor DC Rules', () => {
  const origEnv = { ...process.env };
  let service: DeliveryChallanService;
  let mockQueryRunner: any;
  let requestMap: Map<string, VendorDcRequest>;
  let savedReworks: any[];
  let savedRequests: any[];
  let savedItems: any[];
  let savedChallans: any[];

  beforeEach(() => {
    process.env = { ...origEnv };
    requestMap = new Map();
    savedReworks = [];
    savedRequests = [];
    savedItems = [];
    savedChallans = [];

    const makeQb = () => {
      const qb: any = {
        setLock: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        andWhere: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        getOne: vi.fn(async () => ({ challanNumber: 'SDC/2627/0001' })),
        getMany: vi.fn(async () => Array.from(requestMap.values())),
      };
      return qb;
    };

    const vendorDcReqRepo = {
      createQueryBuilder: vi.fn(() => makeQb()),
      find: vi.fn(async () => Array.from(requestMap.values())),
      findOne: vi.fn(async ({ where }: any) => requestMap.get(where?.requestId) ?? null),
      save: vi.fn(async (d) => {
        savedRequests.push({ ...d });
        if (d.requestId) requestMap.set(d.requestId, d);
        return d;
      }),
    };

    const challanRepo = {
      findOne: vi.fn(),
      save: vi.fn(async (d) => {
        savedChallans.push({ ...d });
        return d;
      }),
      create: vi.fn((d) => ({ ...d, id: 'dc-new' })),
      createQueryBuilder: vi.fn(() => makeQb()),
    };

    const itemRepo = {
      find: vi.fn(async () => savedItems),
      save: vi.fn(async (d) => {
        const idx = savedItems.findIndex((i) => i.id === d.id);
        if (idx >= 0) savedItems[idx] = { ...d };
        else savedItems.push({ ...d });
        return d;
      }),
      create: vi.fn((d) => ({ ...d, id: d.id ?? `item-${savedItems.length + 1}` })),
    };

    const reworkRepo = {
      create: vi.fn((d) => ({ ...d, id: `rw-${savedReworks.length + 1}` })),
      save: vi.fn(async (d) => {
        savedReworks.push({ ...d });
        return d;
      }),
      find: vi.fn(async () => savedReworks),
    };

    const movementRepo = {
      findOne: vi.fn(async () => null),
      create: vi.fn((d) => ({ ...d, id: 'mov-1' })),
      save: vi.fn(async (d) => d),
    };

    const qcLogRepo = {
      create: vi.fn((d) => ({ ...d, id: 'qc-1' })),
      save: vi.fn(async (d) => d),
    };

    const vendorRepo = {
      findOne: vi.fn(async (_opts?: any) => ({ id: 'vendor-1', name: 'Abi Vendor', isActive: true })),
    };

    const scRepo = {
      findOne: vi.fn(async ({ where }: any) => ({
        id: where?.id ?? 'sc-1',
        scNumber: 'SC-101',
        purchaseOrder: { id: 'po-1', poNumber: 'PO-101' },
      })),
    };

    mockQueryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      query: vi.fn(async () => []),
      manager: {
        query: vi.fn(async () => []),
        findOne: vi.fn(async (entity, opts) => {
          if (entity === DeliveryChallan) return challanRepo.findOne(opts);
          if (entity === Vendor) return vendorRepo.findOne(opts);
          if (entity === SalesOrderComponent) return scRepo.findOne(opts);
          return null;
        }),
        find: vi.fn(async (entity: any) => {
          if (entity === DeliveryChallanItem) return savedItems;
          if (entity === DcReworkItem) return savedReworks;
          return [];
        }),
        save: vi.fn(async (entityOrData: any, maybeData?: any) => {
          const data = maybeData ?? entityOrData;
          if (data?.reworkStatus !== undefined) {
            savedReworks.push({ ...data });
          }
          return data;
        }),
        create: vi.fn((_entity, data) => ({ ...data })),
        getRepository: vi.fn((entity) => {
          if (entity === VendorDcRequest) return vendorDcReqRepo;
          if (entity === DeliveryChallan) return challanRepo;
          if (entity === DeliveryChallanItem) return itemRepo;
          if (entity === DcReworkItem) return reworkRepo;
          if (entity === DcMovement) return movementRepo;
          if (entity === DcQcInspection) return qcLogRepo;
          if (entity === Vendor) return vendorRepo;
          if (entity === SalesOrderComponent) return scRepo;
          return {
            find: vi.fn(async () => []),
            findOne: vi.fn(async () => null),
            create: vi.fn((d) => ({ ...d })),
            save: vi.fn(async (d) => d),
          };
        }),
      },
    };

    const dataSource: any = {
      createQueryRunner: vi.fn(() => mockQueryRunner),
    };

    service = new DeliveryChallanService(
      challanRepo as any,
      itemRepo as any,
      movementRepo as any,
      qcLogRepo as any,
      reworkRepo as any,
      dataSource,
    );
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  describe('V1: createType1Challan multi-request validation', () => {
    const req1: VendorDcRequest = {
      id: 'r1',
      requestId: '11111111-1111-4111-8111-111111111111',
      status: VendorDcRequestStatus.PENDING,
      verificationMode: VendorDcVerificationMode.DUAL,
      qcMode: VendorDcQcMode.PRODUCTION,
      vendorId: 'vendor-1',
      rmScId: 'sc-1',
      quantity: 5,
    } as any;

    const req2: VendorDcRequest = {
      id: 'r2',
      requestId: '22222222-2222-4222-8222-222222222222',
      status: VendorDcRequestStatus.PENDING,
      verificationMode: VendorDcVerificationMode.DUAL,
      qcMode: VendorDcQcMode.BOTH,
      vendorId: 'vendor-1',
      rmScId: 'sc-1',
      quantity: 3,
    } as any;

    it('rejects multiple items on a linked DC when VENDOR_DC_V2_ENABLED=false', async () => {
      process.env.INTEGRATION_VENDOR_REQUEST_ENABLED = 'true';
      process.env.VENDOR_DC_V2_ENABLED = 'false';
      requestMap.set(req1.requestId, req1);
      requestMap.set(req2.requestId, req2);

      await expect(
        service.createType1Challan(
          {
            type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
            dispatchDate: futureDateStr(1),
            vendorId: 'vendor-1',
            items: [
              { requestId: req1.requestId, scId: 'sc-1', productId: 'p1', quantityDispatched: 5 },
              { requestId: req2.requestId, scId: 'sc-1', productId: 'p2', quantityDispatched: 3 },
            ],
          } as any,
          'user-1',
        ),
      ).rejects.toThrow(/single DC line/i);
    });

    it('locks vendor and full quantity when VENDOR_DC_V2_ENABLED=false, and locks SC when V2=true', async () => {
      process.env.INTEGRATION_VENDOR_REQUEST_ENABLED = 'true';
      process.env.VENDOR_DC_V2_ENABLED = 'false';
      requestMap.set(req1.requestId, req1);

      await expect(
        service.createType1Challan(
          {
            type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
            dispatchDate: futureDateStr(1),
            vendorId: 'vendor-other',
            items: [
              { requestId: req1.requestId, scId: 'sc-1', productId: 'p1', quantityDispatched: 5 },
            ],
          } as any,
          'user-1',
        ),
      ).rejects.toThrow(/Vendor is locked/i);

      await expect(
        service.createType1Challan(
          {
            type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
            dispatchDate: futureDateStr(1),
            vendorId: 'vendor-1',
            items: [
              { requestId: req1.requestId, scId: 'sc-1', productId: 'p1', quantityDispatched: 4 },
            ],
          } as any,
          'user-1',
        ),
      ).rejects.toThrow(/Quantity is locked/i);

      // In V2, SC lock still holds on linked requests
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      await expect(
        service.createType1Challan(
          {
            type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
            dispatchDate: futureDateStr(1),
            vendorId: 'vendor-1',
            items: [
              { requestId: req1.requestId, scId: 'sc-wrong', productId: 'p1', quantityDispatched: 5 },
            ],
          } as any,
          'user-1',
        ),
      ).rejects.toThrow(/SC is locked/i);
    });
  });

  describe('V2 & V4: qcInspectChallanInTransaction', () => {
    function setupChallanWithReq(qcMode: VendorDcQcMode, qty = 5) {
      const reqId = '11111111-1111-4111-8111-111111111111';
      const item: any = {
        id: 'item-1',
        challanId: 'dc-1',
        requestId: reqId,
        scId: 'sc-1',
        sc: { id: 'sc-1', scNumber: 'SC-101' },
        productId: 'prod-1',
        product: { id: 'prod-1', name: 'Shaft A', uom: 'PCS' },
        quantityDispatched: qty,
        actualReceivedQty: qty,
        qcPendingQty: qty,
        qcPassedQty: 0,
        qcRejectedQty: 0,
      };
      const challan: any = {
        id: 'dc-1',
        challanNumber: 'SDC/2627/0001',
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
        status: DeliveryChallanStatus.PARTIALLY_RETURNED,
        vendorId: 'vendor-1',
        vendor: { id: 'vendor-1', name: 'Abi Vendor' },
        items: [item],
      };
      savedItems = [item];
      const req: VendorDcRequest = {
        id: 'r1',
        requestId: reqId,
        qcMode,
        verificationMode:
          qcMode === VendorDcQcMode.RM
            ? VendorDcVerificationMode.SINGLE
            : VendorDcVerificationMode.DUAL,
        status: VendorDcRequestStatus.DC_RAISED,
      } as any;
      requestMap.set(reqId, req);

      mockQueryRunner.manager.findOne = vi.fn(async (entity) => {
        if (entity === DeliveryChallan) return challan;
        return null;
      });
      return { challan, item, req };
    }

    it('blocks manual RM QC in PRODUCTION mode with 409 PRODUCTION_MODE_QC_MANAGED_BY_PRODUCTION', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      setupChallanWithReq(VendorDcQcMode.PRODUCTION);

      await expect(
        service.qcInspectChallanInTransaction(
          mockQueryRunner.manager,
          'dc-1',
          { items: [{ itemId: 'item-1', passedQty: 5, rejectedQty: 0 }] },
          'user-1',
          { source: 'manual' },
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PRODUCTION_MODE_QC_MANAGED_BY_PRODUCTION' }),
      });
    });

    it('blocks manual RM QC on PRODUCTION line even when VENDOR_DC_V2_ENABLED=false', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'false';
      setupChallanWithReq(VendorDcQcMode.PRODUCTION);

      await expect(
        service.qcInspectChallanInTransaction(
          mockQueryRunner.manager,
          'dc-1',
          { items: [{ itemId: 'item-1', passedQty: 5, rejectedQty: 0 }] },
          'user-1',
          { source: 'manual' },
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PRODUCTION_MODE_QC_MANAGED_BY_PRODUCTION' }),
      });
    });

    it('mixed DC (PRODUCTION + RM): blocks PRODUCTION line alone or combined, allows RM line only', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      const prodReqId = '11111111-1111-4111-8111-111111111111';
      const rmReqId = '22222222-2222-4222-8222-222222222222';
      const prodItem: any = {
        id: 'item-prod',
        challanId: 'dc-mix',
        requestId: prodReqId,
        scId: 'sc-1',
        productId: 'prod-1',
        product: { id: 'prod-1', name: 'Part A', uom: 'PCS' },
        quantityDispatched: 5,
        actualReceivedQty: 5,
        qcPendingQty: 5,
        qcPassedQty: 0,
        qcRejectedQty: 0,
      };
      const rmItem: any = {
        id: 'item-rm',
        challanId: 'dc-mix',
        requestId: rmReqId,
        scId: 'sc-1',
        productId: 'prod-2',
        product: { id: 'prod-2', name: 'Part B', uom: 'PCS' },
        quantityDispatched: 3,
        actualReceivedQty: 3,
        qcPendingQty: 3,
        qcPassedQty: 0,
        qcRejectedQty: 0,
      };
      const mixedChallan: any = {
        id: 'dc-mix',
        challanNumber: 'SDC/2627/0055',
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
        status: DeliveryChallanStatus.PARTIALLY_RETURNED,
        vendorId: 'vendor-1',
        vendor: { id: 'vendor-1', name: 'Abi Vendor' },
        items: [prodItem, rmItem],
      };
      savedItems = [prodItem, rmItem];
      requestMap.set(prodReqId, {
        id: 'rp',
        requestId: prodReqId,
        qcMode: VendorDcQcMode.PRODUCTION,
        verificationMode: VendorDcVerificationMode.DUAL,
        status: VendorDcRequestStatus.DC_RAISED,
      } as any);
      requestMap.set(rmReqId, {
        id: 'rr',
        requestId: rmReqId,
        qcMode: VendorDcQcMode.RM,
        verificationMode: VendorDcVerificationMode.SINGLE,
        status: VendorDcRequestStatus.DC_RAISED,
      } as any);
      mockQueryRunner.manager.findOne = vi.fn(async (entity) => {
        if (entity === DeliveryChallan) return mixedChallan;
        return null;
      });

      // Submitting both PRODUCTION + RM together -> 409
      await expect(
        service.qcInspectChallanInTransaction(
          mockQueryRunner.manager,
          'dc-mix',
          {
            items: [
              { itemId: 'item-prod', passedQty: 5, rejectedQty: 0 },
              { itemId: 'item-rm', passedQty: 3, rejectedQty: 0 },
            ],
          },
          'user-1',
          { source: 'manual' },
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PRODUCTION_MODE_QC_MANAGED_BY_PRODUCTION' }),
      });
      expect(rmItem.qcPendingQty).toBe(3);
      expect(prodItem.qcPendingQty).toBe(5);

      // Submitting only RM line succeeds and leaves PRODUCTION line untouched
      const res = await service.qcInspectChallanInTransaction(
        mockQueryRunner.manager,
        'dc-mix',
        { items: [{ itemId: 'item-rm', passedQty: 3, rejectedQty: 0 }] },
        'user-1',
        { source: 'manual' },
      );
      expect(rmItem.qcPassedQty).toBe(3);
      expect(rmItem.qcPendingQty).toBe(0);
      expect(prodItem.qcPendingQty).toBe(5);
      expect(res.challan.status).toBe(DeliveryChallanStatus.PARTIALLY_RETURNED);
    });

    it('records RM entry only in BOTH mode without mutating custody, rework, or DC status', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      const { item, req } = setupChallanWithReq(VendorDcQcMode.BOTH, 5);

      const res = await service.qcInspectChallanInTransaction(
        mockQueryRunner.manager,
        'dc-1',
        {
          items: [
            { itemId: 'item-1', passedQty: 3, rejectedQty: 2, qcRemarks: 'RM scratch note' },
          ],
        },
        'user-1',
        { source: 'manual' },
      );

      expect(req.rmVerdictPassedQty).toBe(3);
      expect(req.rmVerdictRejectedQty).toBe(2);
      expect(req.rmVerdictRemarks).toBe('RM scratch note');
      expect(req.rmVerdictRecordedAt).toBeInstanceOf(Date);
      expect(item.qcPendingQty).toBe(5);
      expect(item.qcPassedQty).toBe(0);
      expect(item.qcRejectedQty).toBe(0);
      expect(savedReworks).toHaveLength(0);
      expect(res.challan.status).toBe(DeliveryChallanStatus.PARTIALLY_RETURNED);
    });

    it('closes the DC normally even with failed qty waiting in rework queue and auto-generates UUID reworkRef in RM mode', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      setupChallanWithReq(VendorDcQcMode.RM, 5);

      const res = await service.qcInspectChallanInTransaction(
        mockQueryRunner.manager,
        'dc-1',
        {
          items: [{ itemId: 'item-1', passedQty: 4, rejectedQty: 1, qcRemarks: 'Dent' }],
        },
        'user-1',
        { source: 'manual' },
      );

      expect(res.challan.status).toBe(DeliveryChallanStatus.CLOSED);
      expect(res.notificationEvent).toBe('DC_CLOSED');
      expect(savedReworks).toHaveLength(1);
      expect(savedReworks[0].reworkStatus).toBe(ReworkItemStatus.PENDING_ACK);
      expect(savedReworks[0].reworkRef).toMatch(UUID_REGEX);
    });

    it('closes the DC normally on PRODUCTION integration verdict with failed qty and stores provided reworkRef', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      setupChallanWithReq(VendorDcQcMode.PRODUCTION, 5);
      const reworkRef = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const parentReworkRef = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

      const res = await service.qcInspectChallanInTransaction(
        mockQueryRunner.manager,
        'dc-1',
        {
          items: [{ itemId: 'item-1', passedQty: 4, rejectedQty: 1, qcRemarks: 'Rework' }],
        },
        null,
        { source: 'integration', reworkRef, parentReworkRef },
      );

      expect(res.challan.status).toBe(DeliveryChallanStatus.CLOSED);
      expect(savedReworks).toHaveLength(1);
      expect(savedReworks[0].reworkRef).toBe(reworkRef);
      expect(savedReworks[0].parentReworkRef).toBe(parentReworkRef);
    });

    it('chains parentReworkRef and preserves requestId on repeat rework failure in RM mode', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      const origReqId = '11111111-1111-4111-8111-111111111111';
      const firstReworkRef = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
      const reworkChallan: any = {
        id: 'dc-rework-1',
        challanNumber: 'SDC/2627/0099',
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
        status: DeliveryChallanStatus.PARTIALLY_RETURNED,
        vendorId: 'vendor-2',
        vendor: { id: 'vendor-2', name: 'Vendor Two' },
        items: [
          {
            id: 'rework-item-line-1',
            challanId: 'dc-rework-1',
            requestId: null,
            scId: 'sc-1',
            sc: { id: 'sc-1', scNumber: 'SC-101' },
            productId: 'prod-1',
            product: { id: 'prod-1', name: 'Shaft A', uom: 'PCS' },
            quantityDispatched: 1,
            actualReceivedQty: 1,
            qcPendingQty: 1,
            qcPassedQty: 0,
            qcRejectedQty: 0,
          },
        ],
      };
      savedItems = [...reworkChallan.items];
      savedReworks = [
        {
          id: 'rw-prior',
          sourceDcId: 'dc-1',
          sourceDcItemId: 'item-1',
          requestId: origReqId,
          productId: 'prod-1',
          reworkDcId: 'dc-rework-1',
          reworkDcNumber: 'SDC/2627/0099',
          reworkRef: firstReworkRef,
          parentReworkRef: null,
          reworkStatus: ReworkItemStatus.RE_DISPATCHED,
        },
      ];
      mockQueryRunner.manager.findOne = vi.fn(async (entity) => {
        if (entity === DeliveryChallan) return reworkChallan;
        return null;
      });

      const res = await service.qcInspectChallanInTransaction(
        mockQueryRunner.manager,
        'dc-rework-1',
        {
          items: [{ itemId: 'rework-item-line-1', passedQty: 0, rejectedQty: 1, qcRemarks: 'Failed again' }],
        },
        'user-1',
        { source: 'manual' },
      );

      expect(res.challan.status).toBe(DeliveryChallanStatus.CLOSED);
      expect(savedReworks).toHaveLength(2);
      const repeatRw = savedReworks[1];
      expect(repeatRw.requestId).toBe(origReqId);
      expect(repeatRw.parentReworkRef).toBe(firstReworkRef);
      expect(repeatRw.reworkRef).toMatch(UUID_REGEX);
      expect(repeatRw.reworkRef).not.toBe(firstReworkRef);
    });
  });
});
