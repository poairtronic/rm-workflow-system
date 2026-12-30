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
import { DcReworkItem, ReworkItemStatus } from './entities/dc-rework-item.entity.js';
import {
  VendorDcQcMode,
  VendorDcRequest,
  VendorDcRequestStatus,
  VendorDcVerificationMode,
} from './entities/vendor-dc-request.entity.js';
import { VendorDcQcVerdict } from './entities/vendor-dc-qc-verdict.entity.js';
import { Vendor } from '../vendor/entities/vendor.entity.js';

const ALLOWED_REWORK_STATUSES = new Set([
  'PENDING_ACK',
  'MARKED_OKAY',
  'RE_DISPATCHED',
  'CLOSED_NO_REWORK',
  'QC_PENDING',
  'PASSED',
  'FAILED_REWORK',
  'PARTIALLY_RETURNED',
]);

describe('S3: Mark Okay guard, qc-verdict response, 8 statuses, dcLineClosed, rework print', () => {
  const origEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...origEnv };
  });

  describe('markReworkItemOkay / reDispatchReworkItem / getReworkItems', () => {
    let service: DeliveryChallanService;
    let reworkRow: any;
    let requestRow: any;
    let reworkRepo: any;
    let reqRepo: any;
    let challanRepo: any;

    beforeEach(() => {
      reworkRow = {
        id: 'rw-1',
        sourceDcId: 'dc-1',
        sourceDcNumber: 'SDC/2627/0010',
        requestId: 'req-1',
        dcType: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
        scId: 'sc-1',
        productId: 'prod-1',
        productName: 'Shaft A',
        uom: 'NOS',
        originalVendorId: 'v-1',
        originalVendorName: 'Vendor 1',
        rejectedQty: 1,
        reworkStatus: ReworkItemStatus.PENDING_ACK,
      };
      requestRow = {
        requestId: 'req-1',
        qcMode: VendorDcQcMode.PRODUCTION,
      };

      reworkRepo = {
        findOne: vi.fn(async () => reworkRow),
        find: vi.fn(async () => [reworkRow]),
        save: vi.fn(async (d) => ({ ...d })),
      };
      reqRepo = {
        findOne: vi.fn(async () => requestRow),
        find: vi.fn(async () => (requestRow ? [requestRow] : [])),
      };
      challanRepo = {
        findOne: vi.fn(async () => null),
        save: vi.fn(async (d) => d),
      };

      const qr: any = {
        connect: vi.fn(),
        startTransaction: vi.fn(),
        commitTransaction: vi.fn(),
        rollbackTransaction: vi.fn(),
        release: vi.fn(),
        manager: {
          findOne: vi.fn(async (entity) => {
            if (entity === DeliveryChallan) {
              return {
                id: 'dc-1',
                challanNumber: 'SDC/2627/0010',
                type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
                status: DeliveryChallanStatus.CLOSED,
                items: [],
              };
            }
            return null;
          }),
          find: vi.fn(async () => []),
          save: vi.fn(async (d) => d),
          create: vi.fn((_e, d) => ({ ...d, id: 'created-1' })),
          getRepository: vi.fn((entity) => {
            if (entity === Vendor) {
              return { findOne: vi.fn(async () => ({ id: 'v-1', name: 'Vendor 1', isActive: true })) };
            }
            return { findOne: vi.fn(async () => null), save: vi.fn(async (d) => d) };
          }),
        },
      };

      const dataSource: any = {
        createQueryRunner: vi.fn(() => qr),
        getRepository: vi.fn((entity) => {
          if (entity === VendorDcRequest) return reqRepo;
          return { findOne: vi.fn(async () => null), find: vi.fn(async () => []) };
        }),
      };

      service = new DeliveryChallanService(
        challanRepo,
        { find: vi.fn(async () => []) } as any,
        {} as any,
        {} as any,
        reworkRepo,
        dataSource,
      );
    });

    it('blocks Mark Okay on PRODUCTION-mode rework item with 409', async () => {
      await expect(service.markReworkItemOkay('rw-1')).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PRODUCTION_MODE_MARK_OKAY_BLOCKED' }),
      });
    });

    it('allows Mark Okay on RM-mode and unlinked rework items as today', async () => {
      requestRow = { requestId: 'req-1', qcMode: VendorDcQcMode.RM };
      const rmRes = await service.markReworkItemOkay('rw-1');
      expect(rmRes.reworkStatus).toBe(ReworkItemStatus.MARKED_OKAY);

      reworkRow.reworkStatus = ReworkItemStatus.PENDING_ACK;
      reworkRow.requestId = null;
      const unlinkedRes = await service.markReworkItemOkay('rw-1');
      expect(unlinkedRes.reworkStatus).toBe(ReworkItemStatus.MARKED_OKAY);
    });

    it('allows re-dispatching PENDING_ACK directly for PRODUCTION mode, keeps RM requiring MARKED_OKAY', async () => {
      // PRODUCTION mode succeeds from PENDING_ACK
      const res = await service.reDispatchReworkItem('rw-1', { vendorId: 'v-1' } as any, 'user-1');
      expect(res.reworkItem.reworkStatus).toBe(ReworkItemStatus.RE_DISPATCHED);

      // RM mode still requires MARKED_OKAY
      reworkRow.reworkStatus = ReworkItemStatus.PENDING_ACK;
      requestRow = { requestId: 'req-1', qcMode: VendorDcQcMode.RM };
      await expect(
        service.reDispatchReworkItem('rw-1', { vendorId: 'v-1' } as any, 'user-1'),
      ).rejects.toThrow(/marked okay/i);
    });

    it('attaches qcMode on getReworkItems for Production-linked items only', async () => {
      const items = await service.getReworkItems();
      expect((items[0] as any).qcMode).toBe(VendorDcQcMode.PRODUCTION);
    });

    it('collapses multiple rework rows of same non-set product into one print line with total qty', async () => {
      challanRepo.findOne = vi.fn(async () => ({
        id: 'dc-rw',
        challanNumber: 'SDC/2627/0250',
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
        status: DeliveryChallanStatus.DISPATCHED,
        vendorId: 'v-1',
        vendor: { id: 'v-1', code: 'V1', name: 'Vendor 1' },
        dispatchDate: new Date('2026-12-30T00:00:00.000Z'),
        createdAt: new Date('2026-12-30T00:00:00.000Z'),
        items: [],
      }));
      reworkRepo.find = vi.fn(async () => [
        {
          id: 'rw-a',
          sourceDcId: 'dc-rw',
          reworkDcId: 'dc-rw',
          reworkStatus: ReworkItemStatus.RE_DISPATCHED,
          scNumber: 'SC-101',
          productName: 'Shaft A',
          rejectedQty: 2,
          uom: 'NOS',
        },
        {
          id: 'rw-b',
          sourceDcId: 'dc-rw',
          reworkDcId: 'dc-rw',
          reworkStatus: ReworkItemStatus.RE_DISPATCHED,
          scNumber: 'SC-101',
          productName: 'Shaft A',
          rejectedQty: 3,
          uom: 'NOS',
        },
      ]);

      const printable = await service.getPrintableChallanData('dc-rw');
      expect(printable.lineItems).toHaveLength(1);
      expect(printable.lineItems[0].productName).toBe('Shaft A');
      expect(printable.lineItems[0].quantityDispatched).toBe(5);
    });
  });

  describe('dcLineClosed, 8 agreed statuses, and qc-verdict response fields', () => {
    let service: IntegrationVendorRequestService;
    let storedRequest: VendorDcRequest;
    let storedItems: DeliveryChallanItem[];
    let storedReworks: DcReworkItem[];
    let storedVerdict: VendorDcQcVerdict | null;

    beforeEach(() => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      storedVerdict = null;
      storedReworks = [];
      storedItems = [
        {
          id: 'item-1',
          challanId: 'dc-1',
          requestId: 'req-1',
          partName: 'Shaft A',
          quantityDispatched: 5,
          actualReceivedQty: 5,
          qcPendingQty: 0,
          qcPassedQty: 4,
          qcRejectedQty: 1,
          challan: {
            id: 'dc-1',
            challanNumber: 'SDC/2627/0001',
            vendorId: 'v-1',
            vendor: { name: 'Vendor 1' },
            status: DeliveryChallanStatus.CLOSED,
          },
        } as any,
      ];
      storedRequest = {
        id: 'row-1',
        requestId: 'req-1',
        status: VendorDcRequestStatus.DC_RAISED,
        verificationMode: VendorDcVerificationMode.DUAL,
        qcMode: VendorDcQcMode.PRODUCTION,
        vendorId: 'v-1',
        vendor: { name: 'Vendor 1' } as any,
        rmScId: 'sc-1',
        scNumber: 'SC-101',
        productName: 'Shaft A',
        operationName: 'CNC Turning',
        quantity: 5,
        dcId: 'dc-1',
        dcItemId: 'item-1',
        dcNumber: 'SDC/2627/0001',
        dc: { id: 'dc-1', challanNumber: 'SDC/2627/0001', status: DeliveryChallanStatus.CLOSED } as any,
        dcItem: storedItems[0],
        createdAt: new Date('2026-12-30T00:00:00.000Z'),
        dcRaisedAt: new Date('2026-12-30T00:00:00.000Z'),
      } as VendorDcRequest;

      const reqRepo: any = {
        findOne: vi.fn(async () => storedRequest),
        createQueryBuilder: vi.fn(() => ({
          setLock: vi.fn().mockReturnThis(),
          where: vi.fn().mockReturnThis(),
          getOne: vi.fn(async () => storedRequest),
        })),
      };
      const verdictRepo: any = {
        findOne: vi.fn(async () => storedVerdict),
        create: vi.fn((d) => ({ ...d, id: 'v-row' })),
        save: vi.fn(async (d) => {
          storedVerdict = { ...d };
          return storedVerdict;
        }),
      };
      const itemRepo: any = {
        find: vi.fn(async () => storedItems),
        findOne: vi.fn(async ({ where }: any) => storedItems.find((i) => i.id === where?.id) ?? null),
      };
      const rwRepo: any = {
        find: vi.fn(async () => storedReworks),
        findOne: vi.fn(async () => null),
      };
      const qr: any = {
        connect: vi.fn(),
        startTransaction: vi.fn(),
        commitTransaction: vi.fn(),
        rollbackTransaction: vi.fn(),
        release: vi.fn(),
        manager: {
          getRepository: vi.fn((entity) => {
            if (entity === VendorDcRequest) return reqRepo;
            if (entity === VendorDcQcVerdict) return verdictRepo;
            if (entity === DeliveryChallanItem) return itemRepo;
            if (entity === DcReworkItem) return rwRepo;
            return { findOne: vi.fn(async () => null), find: vi.fn(async () => []) };
          }),
          findOne: vi.fn(async (entity) => {
            if (entity === DeliveryChallanItem) return storedItems[0];
            if (entity === DeliveryChallan) return storedItems[0].challan;
            return null;
          }),
          find: vi.fn(async () => storedItems),
        },
      };
      const dataSource: any = {
        createQueryRunner: vi.fn(() => qr),
        getRepository: vi.fn((entity) => {
          if (entity === DeliveryChallanItem) return itemRepo;
          if (entity === DcReworkItem) return rwRepo;
          if (entity === VendorDcQcVerdict) return verdictRepo;
          return { find: vi.fn(async () => []) };
        }),
      };
      const dcService: any = {
        qcInspectChallanInTransaction: vi.fn(async (_mgr, _dcId, dto) => {
          const line = dto.items[0];
          storedItems[0].qcPendingQty -= line.passedQty + line.rejectedQty;
          storedItems[0].qcPassedQty += line.passedQty;
          storedItems[0].qcRejectedQty += line.rejectedQty;
          return {
            challan: { ...storedItems[0].challan, status: DeliveryChallanStatus.CLOSED, items: [...storedItems] },
            notificationEvent: 'DC_CLOSED',
          };
        }),
        notifyChallanEvent: vi.fn(),
      };

      service = new IntegrationVendorRequestService(
        reqRepo,
        {} as any,
        {} as any,
        {} as any,
        dcService,
        dataSource,
      );
    });

    it('returns dcItemId and dcLineClosed on qc-verdict response', async () => {
      storedItems[0].qcPendingQty = 5;
      storedItems[0].qcPassedQty = 0;
      storedItems[0].qcRejectedQty = 0;

      const res = await service.submitQcVerdict('req-1', {
        verdictId: '33333333-3333-4333-8333-333333333333',
        dcItemId: 'item-1',
        action: 'PASS' as any,
        quantity: 5,
        qcMode: VendorDcQcMode.PRODUCTION,
      });

      expect(res.dcItemId).toBe('item-1');
      expect(res.dcLineClosed).toBe(true);
      expect(res.qcPendingQty).toBe(0);
    });

    it('evaluates dcLineClosed strictly: actualReceivedQty, qcPendingQty, MARKED_OKAY, and chained FAILED_REWORK', async () => {
      // 1. actualReceivedQty < quantity -> false
      storedItems[0].actualReceivedQty = 4;
      expect((await service.getByRequestId('req-1')).dcLineClosed).toBe(false);
      expect((await service.getByRequestId('req-1')).dcLines[0].dcLineClosed).toBe(false);

      // 2. MARKED_OKAY settles rework -> true
      storedItems[0].actualReceivedQty = 5;
      storedReworks = [
        {
          id: 'rw-ok',
          sourceDcItemId: 'item-1',
          requestId: 'req-1',
          reworkRef: 'ref-ok',
          rejectedQty: 1,
          reworkStatus: ReworkItemStatus.MARKED_OKAY,
        } as any,
      ];
      let res = await service.getByRequestId('req-1');
      expect(res.dcLineClosed).toBe(true);
      expect(res.dcLines[0].dcLineClosed).toBe(true);
      expect(ALLOWED_REWORK_STATUSES.has(res.reworkCycles![0].status)).toBe(true);

      // 3. FAILED_REWORK without child -> false
      storedReworks = [
        {
          id: 'rw-c1',
          sourceDcId: 'dc-1',
          sourceDcItemId: 'item-1',
          requestId: 'req-1',
          reworkRef: 'ref-1',
          parentReworkRef: null,
          rejectedQty: 1,
          reworkStatus: ReworkItemStatus.RE_DISPATCHED,
          reworkDcId: 'dc-rw-1',
          reworkDc: { id: 'dc-rw-1', items: [{ qcPendingQty: 0, qcPassedQty: 0, qcRejectedQty: 1 }] },
          updatedAt: new Date('2026-12-30T00:00:00.000Z'),
        } as any,
      ];
      res = await service.getByRequestId('req-1');
      expect(res.dcLineClosed).toBe(false);
      expect(res.reworkCycles![0].status).toBe('FAILED_REWORK');

      // 4. FAILED_REWORK WITH chained PASSED child -> true
      storedReworks.push({
        id: 'rw-c2',
        sourceDcId: 'dc-1',
        sourceDcItemId: 'item-1',
        requestId: 'req-1',
        reworkRef: 'ref-2',
        parentReworkRef: 'ref-1',
        rejectedQty: 1,
        reworkStatus: ReworkItemStatus.RE_DISPATCHED,
        reworkDcId: 'dc-rw-2',
        reworkDc: { id: 'dc-rw-2', items: [{ qcPendingQty: 0, qcPassedQty: 1, qcRejectedQty: 0 }] },
        updatedAt: new Date('2026-12-30T01:00:00.000Z'),
      } as any);
      res = await service.getByRequestId('req-1');
      expect(res.dcLineClosed).toBe(true);
      expect(res.reworkCycles!.every((c) => ALLOWED_REWORK_STATUSES.has(c.status))).toBe(true);
    });
  });
});
