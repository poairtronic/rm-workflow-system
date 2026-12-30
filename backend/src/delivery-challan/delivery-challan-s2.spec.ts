import 'reflect-metadata';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DeliveryChallanService } from './delivery-challan.service.js';
import { IntegrationDcService } from '../integration/services/integration-dc.service.js';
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
import { RmItem } from '../rm/entities/rm-item.entity.js';
import { Product } from '../inventory/entities/product.entity.js';

function tomorrowIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString();
}

describe('S2: Sets (odd HM/LM prompt, equal even split, setHalf), auto-link & multi-op DC', () => {
  const origEnv = { ...process.env };
  let service: DeliveryChallanService;
  let savedItems: any[];
  let savedRequests: any[];
  let savedChallans: any[];
  let candidateRequests: VendorDcRequest[];
  let rmItemFixture: any;
  let queryRunner: any;
  let challanRepo: any;
  let reworkRepo: any;

  beforeEach(() => {
    process.env = {
      ...origEnv,
      INTEGRATION_VENDOR_REQUEST_ENABLED: 'true',
      VENDOR_DC_V2_ENABLED: 'true',
    };
    savedItems = [];
    savedRequests = [];
    savedChallans = [];
    candidateRequests = [];
    rmItemFixture = {
      id: 'rm-set-1',
      scId: 'sc-1',
      partName: '5/8 Body',
      material: '5/8 Body',
      isSet: true,
      mappedProductId: null,
    };

    const makeReqQb = () => {
      const qb: any = {
        leftJoinAndSelect: vi.fn().mockReturnThis(),
        setLock: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        andWhere: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        addOrderBy: vi.fn().mockReturnThis(),
        getMany: vi.fn(async () => candidateRequests),
        getOne: vi.fn(async () => ({ challanNumber: 'SDC/2627/0100' })),
      };
      return qb;
    };

    const vendorDcReqRepo = {
      createQueryBuilder: vi.fn(() => makeReqQb()),
      find: vi.fn(async () => candidateRequests),
      save: vi.fn(async (d) => {
        savedRequests.push({ ...d });
        return d;
      }),
    };

    challanRepo = {
      findOne: vi.fn(async () => ({
        id: 'dc-new',
        challanNumber: 'SDC/2627/0101',
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
        status: DeliveryChallanStatus.DISPATCHED,
        vendorId: 'vendor-actual',
        items: savedItems,
      })),
      save: vi.fn(async (d) => {
        savedChallans.push({ ...d });
        return { ...d, id: d.id ?? 'dc-new' };
      }),
      create: vi.fn((d) => ({ ...d, id: 'dc-new' })),
      createQueryBuilder: vi.fn(() => makeReqQb()),
    };

    const itemRepo = {
      find: vi.fn(async () => []),
      save: vi.fn(async (d) => {
        savedItems.push({ ...d });
        return d;
      }),
      create: vi.fn((d) => ({ ...d, id: `item-${savedItems.length + 1}` })),
    };

    reworkRepo = {
      find: vi.fn(async () => []),
      findOne: vi.fn(async () => null),
      create: vi.fn((d) => ({ ...d })),
      save: vi.fn(async (d) => d),
    };

    const movementRepo = {
      findOne: vi.fn(async () => null),
      create: vi.fn((d) => ({ ...d })),
      save: vi.fn(async (d) => d),
    };

    const qcLogRepo = {
      create: vi.fn((d) => ({ ...d })),
      save: vi.fn(async (d) => d),
    };

    queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      manager: {
        findOne: vi.fn(async (entity) => {
          if (entity === SalesOrderComponent) {
            return {
              id: 'sc-1',
              scNumber: 'SC-101',
              productName: '5/8 Body',
              purchaseOrder: { id: 'po-1', poNumber: 'PO-101' },
            };
          }
          if (entity === RmItem) return rmItemFixture;
          if (entity === Product) return null;
          if (entity === Vendor) return { id: 'vendor-actual', name: 'Vendor Actual' };
          return null;
        }),
        find: vi.fn(async () => []),
        create: vi.fn((entity, data) => {
          if (entity === DeliveryChallan) return { ...data, id: 'dc-new' };
          return { ...data, id: `row-${savedItems.length + 1}` };
        }),
        save: vi.fn(async (data) => {
          if (data?.quantityDispatched !== undefined) {
            savedItems.push({ ...data });
          }
          return data;
        }),
        getRepository: vi.fn((entity) => {
          if (entity === VendorDcRequest) return vendorDcReqRepo;
          if (entity === DeliveryChallan) return challanRepo;
          if (entity === DeliveryChallanItem) return itemRepo;
          if (entity === DcReworkItem) return reworkRepo;
          if (entity === DcMovement) return movementRepo;
          if (entity === DcQcInspection) return qcLogRepo;
          if (entity === VendorProcessSlaStub) return { findOne: vi.fn(async () => null) };
          return {
            find: vi.fn(async () => []),
            findOne: vi.fn(async () => null),
            create: vi.fn((d) => ({ ...d })),
            save: vi.fn(async (d) => d),
          };
        }),
      },
    };
    const VendorProcessSlaStub = null;

    const dataSource: any = {
      createQueryRunner: vi.fn(() => queryRunner),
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

  describe('Set splitting rules', () => {
    beforeEach(() => {
      // Seed matching HM/LM pending Production requests so set splitting applies
      candidateRequests = [
        {
          id: 'r-hm',
          requestId: 'req-set-hm',
          status: VendorDcRequestStatus.PENDING,
          vendorId: 'vendor-actual',
          rmScId: 'sc-1',
          scNumber: 'SC-101',
          productName: '5/8 Body HM',
          operationName: 'CNC Turning',
          quantity: 10,
        } as any,
        {
          id: 'r-lm',
          requestId: 'req-set-lm',
          status: VendorDcRequestStatus.PENDING,
          vendorId: 'vendor-actual',
          rmScId: 'sc-1',
          scNumber: 'SC-101',
          productName: '5/8 Body LM',
          operationName: 'CNC Turning',
          quantity: 10,
        } as any,
      ];
    });

    it.each([1, 3, 5])('without matching HM/LM pending request, odd set qty %i creates a plain single line with no prompt', async (qty) => {
      candidateRequests = [];
      await service.createType1Challan(
        {
          type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
          dispatchDate: tomorrowIso(),
          vendorId: 'vendor-actual',
          items: [{ scId: 'sc-1', rmItemId: 'rm-set-1', quantityDispatched: qty }],
        } as any,
        'user-1',
      );
      expect(savedItems).toHaveLength(1);
      expect(savedItems[0].partName).toBe('5/8 Body');
      expect(savedItems[0].quantityDispatched).toBe(qty);
      expect(savedItems[0].requestId).toBeNull();
    });

    it('without matching HM/LM pending request, fractional set qty passes through as a plain single line', async () => {
      candidateRequests = [];
      await service.createType1Challan(
        {
          type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
          dispatchDate: tomorrowIso(),
          vendorId: 'vendor-actual',
          items: [{ scId: 'sc-1', rmItemId: 'rm-set-1', quantityDispatched: 2.5 }],
        } as any,
        'user-1',
      );
      expect(savedItems).toHaveLength(1);
      expect(savedItems[0].partName).toBe('5/8 Body');
      expect(savedItems[0].quantityDispatched).toBe(2.5);
    });

    it('when VENDOR_DC_V2_ENABLED is false, odd set qty 3 creates a plain single line even if HM/LM requests exist', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'false';
      await service.createType1Challan(
        {
          type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
          dispatchDate: tomorrowIso(),
          vendorId: 'vendor-actual',
          items: [{ scId: 'sc-1', rmItemId: 'rm-set-1', quantityDispatched: 3 }],
        } as any,
        'user-1',
      );
      expect(savedItems).toHaveLength(1);
      expect(savedItems[0].partName).toBe('5/8 Body');
      expect(savedItems[0].quantityDispatched).toBe(3);
    });

    it('when pending Production request has NO HM/LM tag, does not split and links as a single line', async () => {
      candidateRequests = [
        {
          id: 'r-plain',
          requestId: 'req-set-plain',
          status: VendorDcRequestStatus.PENDING,
          vendorId: 'vendor-actual',
          rmScId: 'sc-1',
          scNumber: 'SC-101',
          productName: '5/8 Body',
          operationName: 'CNC Turning',
          quantity: 10,
        } as any,
      ];
      await service.createType1Challan(
        {
          type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
          dispatchDate: tomorrowIso(),
          vendorId: 'vendor-actual',
          items: [{ scId: 'sc-1', rmItemId: 'rm-set-1', quantityDispatched: 3 }],
        } as any,
        'user-1',
      );
      expect(savedItems).toHaveLength(1);
      expect(savedItems[0].partName).toBe('5/8 Body');
      expect(savedItems[0].quantityDispatched).toBe(3);
      expect(savedItems[0].requestId).toBe('req-set-plain');
    });

    it.each([1, 3, 5])('odd set qty %i without hmQty/lmQty throws 400 SET_ODD_QTY_CHOICE_REQUIRED', async (qty) => {
      await expect(
        service.createType1Challan(
          {
            type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
            dispatchDate: tomorrowIso(),
            vendorId: 'vendor-actual',
            items: [{ scId: 'sc-1', rmItemId: 'rm-set-1', quantityDispatched: qty }],
          } as any,
          'user-1',
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'SET_ODD_QTY_CHOICE_REQUIRED',
          totalQty: qty,
          options: ['HM', 'LM'],
        }),
      });
    });

    it('odd set qty 1 with explicit LM choice creates only 1 LM line', async () => {
      await service.createType1Challan(
        {
          type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
          dispatchDate: tomorrowIso(),
          vendorId: 'vendor-actual',
          items: [{ scId: 'sc-1', rmItemId: 'rm-set-1', quantityDispatched: 1, hmQty: 0, lmQty: 1 }],
        } as any,
        'user-1',
      );
      expect(savedItems).toHaveLength(1);
      expect(savedItems[0].partName).toBe('5/8 Body LM');
      expect(savedItems[0].quantityDispatched).toBe(1);
    });

    it('odd set qty 5 with explicit LM extra splits 2 HM / 3 LM', async () => {
      await service.createType1Challan(
        {
          type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
          dispatchDate: tomorrowIso(),
          vendorId: 'vendor-actual',
          items: [{ scId: 'sc-1', rmItemId: 'rm-set-1', quantityDispatched: 5, hmQty: 2, lmQty: 3 }],
        } as any,
        'user-1',
      );
      expect(savedItems).toHaveLength(2);
      expect(savedItems[0]).toMatchObject({ partName: '5/8 Body HM', quantityDispatched: 2 });
      expect(savedItems[1]).toMatchObject({ partName: '5/8 Body LM', quantityDispatched: 3 });
    });

    it('even set qty 4 splits equally without asking', async () => {
      await service.createType1Challan(
        {
          type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
          dispatchDate: tomorrowIso(),
          vendorId: 'vendor-actual',
          items: [{ scId: 'sc-1', rmItemId: 'rm-set-1', quantityDispatched: 4 }],
        } as any,
        'user-1',
      );
      expect(savedItems).toHaveLength(2);
      expect(savedItems[0]).toMatchObject({ partName: '5/8 Body HM', quantityDispatched: 2 });
      expect(savedItems[1]).toMatchObject({ partName: '5/8 Body LM', quantityDispatched: 2 });
    });

    it('rejects fractional set qty without flooring', async () => {
      await expect(
        service.createType1Challan(
          {
            type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
            dispatchDate: tomorrowIso(),
            vendorId: 'vendor-actual',
            items: [{ scId: 'sc-1', rmItemId: 'rm-set-1', quantityDispatched: 2.5 }],
          } as any,
          'user-1',
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'SET_QTY_MUST_BE_INTEGER' }),
      });
    });

    it('rejects invalid odd split (5 -> 4 HM / 1 LM)', async () => {
      await expect(
        service.createType1Challan(
          {
            type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
            dispatchDate: tomorrowIso(),
            vendorId: 'vendor-actual',
            items: [{ scId: 'sc-1', rmItemId: 'rm-set-1', quantityDispatched: 5, hmQty: 4, lmQty: 1 }],
          } as any,
          'user-1',
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'INVALID_SET_SPLIT' }),
      });
    });
  });

  describe('Auto-link rules (SC + exact HM/LM + operation, FIFO, any vendor, excess unlinked)', () => {
    beforeEach(() => {
      rmItemFixture = {
        id: 'rm-nonset-1',
        scId: 'sc-1',
        partName: '5/8 Body HM',
        material: '5/8 Body HM',
        isSet: false,
        mappedProductId: null,
      };
    });

    it('throws 409 OPERATION_SELECTION_REQUIRED when pending requests differ by operation and none is specified', async () => {
      candidateRequests = [
        {
          id: 'r1',
          requestId: 'req-turn',
          status: VendorDcRequestStatus.PENDING,
          vendorId: 'vendor-1',
          vendor: { name: 'Vendor A' },
          rmScId: 'sc-1',
          scNumber: 'SC-101',
          productName: '5/8 Body HM',
          operationName: 'CNC Turning',
          quantity: 5,
        } as any,
        {
          id: 'r2',
          requestId: 'req-mill',
          status: VendorDcRequestStatus.PENDING,
          vendorId: 'vendor-2',
          vendor: { name: 'Vendor B' },
          rmScId: 'sc-1',
          scNumber: 'SC-101',
          productName: '5/8 Body HM',
          operationName: 'Milling',
          quantity: 4,
        } as any,
      ];

      await expect(
        service.createType1Challan(
          {
            type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
            dispatchDate: tomorrowIso(),
            vendorId: 'vendor-actual',
            items: [{ scId: 'sc-1', rmItemId: 'rm-nonset-1', quantityDispatched: 5 }],
          } as any,
          'user-1',
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'OPERATION_SELECTION_REQUIRED',
          candidates: expect.arrayContaining([
            expect.objectContaining({ requestId: 'req-turn', operationName: 'CNC Turning' }),
            expect.objectContaining({ requestId: 'req-mill', operationName: 'Milling' }),
          ]),
        }),
      });
    });

    it('auto-links matching operation oldest first across any vendor and leaves excess as unlinked line', async () => {
      candidateRequests = [
        {
          id: 'r1',
          requestId: 'req-mill-old',
          status: VendorDcRequestStatus.PENDING,
          vendorId: 'other-vendor',
          rmScId: 'sc-1',
          scNumber: 'SC-101',
          productName: '5/8 Body HM',
          operationName: 'Milling',
          quantity: 4,
        } as any,
        {
          id: 'r2',
          requestId: 'req-turn-diff-op',
          status: VendorDcRequestStatus.PENDING,
          vendorId: 'other-vendor',
          rmScId: 'sc-1',
          scNumber: 'SC-101',
          productName: '5/8 Body HM',
          operationName: 'CNC Turning',
          quantity: 10,
        } as any,
      ];

      await service.createType1Challan(
        {
          type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
          dispatchDate: tomorrowIso(),
          vendorId: 'vendor-actual',
          items: [
            {
              scId: 'sc-1',
              rmItemId: 'rm-nonset-1',
              processName: 'Milling',
              quantityDispatched: 7,
            },
          ],
        } as any,
        'user-1',
      );

      expect(savedItems).toHaveLength(2);
      expect(savedItems[0]).toMatchObject({ requestId: 'req-mill-old', quantityDispatched: 4 });
      expect(savedItems[1]).toMatchObject({ requestId: null, quantityDispatched: 3 });
    });

    it('populates operation in line description when same SC + product has multiple operations on one DC', async () => {
      await service.createType1Challan(
        {
          type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
          dispatchDate: tomorrowIso(),
          vendorId: 'vendor-actual',
          items: [
            {
              scId: 'sc-1',
              partName: '5/8 Body HM',
              processName: 'CNC Turning',
              quantityDispatched: 3,
            },
            {
              scId: 'sc-1',
              partName: '5/8 Body HM',
              processName: 'Milling',
              quantityDispatched: 3,
            },
          ],
        } as any,
        'user-1',
      );

      expect(savedItems).toHaveLength(2);
      expect(savedItems[0].description).toBe('CNC Turning');
      expect(savedItems[1].description).toBe('Milling');
    });
  });

  describe('Rework DC print collapse & setHalf in GET /api/integration/dcs', () => {
    it('collapses HM/LM set lines into one total line without HM/LM on rework print', async () => {
      challanRepo.findOne = vi.fn(async () => ({
        id: 'dc-rw',
        challanNumber: 'SDC/2627/0200',
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
        status: DeliveryChallanStatus.DISPATCHED,
        vendorId: 'vendor-1',
        vendor: { id: 'vendor-1', code: 'V1', name: 'Abi' },
        dispatchDate: new Date('2026-12-30T00:00:00.000Z'),
        createdAt: new Date('2026-12-30T00:00:00.000Z'),
        items: [],
      }));
      reworkRepo.find = vi.fn(async () => [
        {
          id: 'rw-1',
          sourceDcId: 'dc-rw',
          reworkDcId: 'dc-rw',
          reworkStatus: ReworkItemStatus.RE_DISPATCHED,
          scNumber: 'SC-101',
          productName: '5/8 Body HM',
          rejectedQty: 2,
          uom: 'NOS',
        },
        {
          id: 'rw-2',
          sourceDcId: 'dc-rw',
          reworkDcId: 'dc-rw',
          reworkStatus: ReworkItemStatus.RE_DISPATCHED,
          scNumber: 'SC-101',
          productName: '5/8 Body LM',
          rejectedQty: 1,
          uom: 'NOS',
        },
      ]);

      const printable = await service.getPrintableChallanData('dc-rw');
      expect(printable.isRework).toBe(true);
      expect(printable.lineItems).toHaveLength(1);
      expect(printable.lineItems[0].productName).toBe('5/8 Body');
      expect(printable.lineItems[0].quantityDispatched).toBe(3);
    });

    it('returns setHalf ("HM" | "LM" | null) on GET /api/integration/dcs lines', async () => {
      const qb: any = {
        leftJoin: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        addOrderBy: vi.fn().mockReturnThis(),
        getMany: vi.fn(async () => [
          {
            id: 'dc-1',
            challanNumber: 'SDC/2627/0001',
            type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
            dispatchDate: new Date('2026-12-30T00:00:00.000Z'),
            status: DeliveryChallanStatus.DISPATCHED,
            vendorId: 'v-1',
            vendor: { name: 'Abi' },
            items: [
              { id: 'l-hm', partName: '5/8 Body HM', quantityDispatched: 2 },
              { id: 'l-lm', partName: '5/8 Body LM', quantityDispatched: 1 },
              { id: 'l-plain', partName: 'Shaft A', quantityDispatched: 4 },
            ],
          },
        ]),
      };
      const dcService = new IntegrationDcService({ createQueryBuilder: () => qb } as any);
      const res = await dcService.listType1Dcs();
      expect(res.items[0].items.map((i) => i.setHalf)).toEqual(['HM', 'LM', null]);
    });
  });
});
