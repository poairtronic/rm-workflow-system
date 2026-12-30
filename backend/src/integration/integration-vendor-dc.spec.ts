import 'reflect-metadata';
import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  vi,
} from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { SalesOrderComponent, ScStatus } from '../sc/entities/sc.entity.js';
import { RmItem } from '../rm/entities/rm-item.entity.js';
import { MaterialIssueItem } from '../material-issue/entities/material-issue-item.entity.js';
import { Vendor } from '../vendor/entities/vendor.entity.js';
import {
  DeliveryChallan,
  DeliveryChallanStatus,
  DeliveryChallanType,
} from '../delivery-challan/entities/delivery-challan.entity.js';
import { IntegrationApiKeyGuard } from './guards/integration-api-key.guard.js';
import { IntegrationVendorDcEnabledGuard } from './guards/integration-vendor-dc-enabled.guard.js';
import { IntegrationScService } from './services/integration-sc.service.js';
import { IntegrationVendorService } from './services/integration-vendor.service.js';
import { IntegrationDcService } from './services/integration-dc.service.js';
import { IntegrationScController } from './controllers/integration-sc.controller.js';
import { IntegrationVendorController } from './controllers/integration-vendor.controller.js';
import { IntegrationDcController } from './controllers/integration-dc.controller.js';

const TEST_KEY = 'test-integration-key-d1-verify';
const FORBIDDEN_KEYS = new Set([
  'price',
  'unitPrice',
  'rate',
  'amount',
  'total',
  'totalAmount',
  'cost',
  'value',
  'email',
  'phone',
  'address',
  'contactPerson',
  'notes',
  'remarks',
]);

function collectKeys(obj: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(obj)) {
    for (const item of obj) collectKeys(item, out);
  } else if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      out.add(k);
      collectKeys(v, out);
    }
  }
  return out;
}

function createMockDcQueryBuilder(rows: unknown[]) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const qb: Record<string, any> = {};
  for (const method of [
    'leftJoin',
    'select',
    'where',
    'andWhere',
    'orderBy',
    'addOrderBy',
  ]) {
    qb[method] = vi.fn((...args: unknown[]) => {
      calls.push({ method, args });
      return qb;
    });
  }
  qb.getMany = vi.fn(async () => rows);
  return { qb, calls };
}

describe('D1 Integration: vendors & dcs endpoints', () => {
  const originalEnv = { ...process.env };
  let app: INestApplication;
  let baseUrl: string;

  const mockVendors = [
    { id: 'v-1', code: 'V1', name: 'Abi', isActive: true },
    { id: 'v-2', code: 'V2', name: 'Inactive Co', isActive: false },
    { id: 'v-3', code: 'V10', name: 'Std Engg', isActive: true },
  ];

  const mockDcs = [
    {
      id: 'dc-1',
      challanNumber: 'SDC/2627/0001',
      type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
      dispatchDate: new Date('2024-01-15T06:00:00.000Z'), // old date (no cutoff)
      status: DeliveryChallanStatus.OPEN,
      vendorId: 'v-1',
      vendor: { id: 'v-1', name: 'Abi' },
      scId: 'sc-header',
      sc: { id: 'sc-header', scNumber: 'SC-HDR-01' },
      processName: 'CNC Turning',
      process: { id: 'p-1', name: 'Fallback Process' },
      items: [
        {
          id: 'line-1',
          scId: 'sc-1',
          sc: { id: 'sc-1', scNumber: 'SC-001' },
          partNumber: 'PART-SHOULD-NOT-WIN',
          partName: 'Shaft A',
          product: { id: 'prod-1', name: 'Fallback Product' },
          quantityDispatched: '10.500',
          quantityReturned: '6.000',
          actualReceivedQty: '8.250',
          qcPassedQty: '5.000',
          qcRejectedQty: '1.000',
        },
        {
          // Tests every null fallback path: scId -> dc.scId, scNumber -> item.partNumber, productName -> product.name
          id: 'line-2',
          scId: null,
          sc: null,
          partNumber: 'SC-FROM-PARTNO',
          partName: null,
          product: { id: 'prod-2', name: 'Product From Relation' },
          quantityDispatched: '4',
          quantityReturned: null,
          actualReceivedQty: null,
          qcPassedQty: null,
          qcRejectedQty: null,
        },
      ],
    },
    {
      id: 'dc-2',
      challanNumber: 'SDC/2627/0002',
      type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
      dispatchDate: '2026-12-20T09:30:00.000Z', // string date input
      status: DeliveryChallanStatus.PARTIALLY_RETURNED,
      vendorId: 'v-2',
      vendor: null, // null vendor fallback -> ''
      scId: 'sc-header-2',
      sc: { id: 'sc-header-2', scNumber: 'SC-HDR-02' },
      processName: null, // falls back to process.name
      process: { id: 'p-2', name: 'Heat Treatment' },
      items: [
        {
          // Falls back scNumber -> dc.sc.scNumber, productName -> null
          id: 'line-3',
          scId: null,
          sc: null,
          partNumber: null,
          partName: null,
          product: null,
          quantityDispatched: '12',
          quantityReturned: '0',
          actualReceivedQty: '5',
          qcPassedQty: '0',
          qcRejectedQty: '0',
        },
      ],
    },
    {
      id: 'dc-3',
      challanNumber: 'SDC/2627/0003',
      type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
      dispatchDate: new Date('2025-06-01T00:00:00.000Z'),
      status: DeliveryChallanStatus.CLOSED,
      vendorId: 'v-3',
      vendor: { id: 'v-3', name: 'Std Engg' },
      scId: null,
      sc: null,
      processName: null,
      process: null, // processName -> null
      items: [], // empty items
    },
  ];

  const mockScs = [
    {
      id: 'sc-1',
      scNumber: 'SC-001',
      purchaseOrder: { poNumber: 'PO-001' },
      status: ScStatus.APPROVED,
      productName: 'Valve',
      targetQuantity: '10',
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    },
  ];

  let vendorRepoMock: { find: ReturnType<typeof vi.fn> };
  let dcQbState: ReturnType<typeof createMockDcQueryBuilder>;
  let dcRepoMock: { createQueryBuilder: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    process.env.INTEGRATION_API_KEY = TEST_KEY;
    process.env.INTEGRATION_SC_FROM_DATE = '2026-01-01';
    delete process.env.INTEGRATION_VENDOR_DC_ENABLED;

    vendorRepoMock = {
      find: vi.fn(async () => mockVendors),
    };
    dcQbState = createMockDcQueryBuilder(mockDcs);
    dcRepoMock = {
      createQueryBuilder: vi.fn(() => dcQbState.qb),
    };

    const scRepoMock = {
      find: vi.fn(async () => mockScs),
    };
    const rmItemRepoMock = {
      find: vi.fn(async () => []),
    };
    const issueItemRepoMock = {
      createQueryBuilder: vi.fn(),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [
        IntegrationScController,
        IntegrationVendorController,
        IntegrationDcController,
      ],
      providers: [
        IntegrationScService,
        IntegrationVendorService,
        IntegrationDcService,
        IntegrationApiKeyGuard,
        IntegrationVendorDcEnabledGuard,
        { provide: getRepositoryToken(SalesOrderComponent), useValue: scRepoMock },
        { provide: getRepositoryToken(RmItem), useValue: rmItemRepoMock },
        { provide: getRepositoryToken(MaterialIssueItem), useValue: issueItemRepoMock },
        { provide: getRepositoryToken(Vendor), useValue: vendorRepoMock },
        { provide: getRepositoryToken(DeliveryChallan), useValue: dcRepoMock },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    const addr = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await app.close();
    process.env = { ...originalEnv };
  });

  it('1. Flag unset, false, or non-"true": both endpoints return 404 with and without key', async () => {
    for (const flagValue of [undefined, '', 'false', 'TRUE', '1']) {
      if (flagValue === undefined) {
        delete process.env.INTEGRATION_VENDOR_DC_ENABLED;
      } else {
        process.env.INTEGRATION_VENDOR_DC_ENABLED = flagValue;
      }

      for (const path of ['/api/integration/vendors', '/api/integration/dcs']) {
        const noKey = await fetch(`${baseUrl}${path}`);
        const wrongKey = await fetch(`${baseUrl}${path}`, {
          headers: { 'x-integration-key': 'wrong-key' },
        });
        const rightKey = await fetch(`${baseUrl}${path}`, {
          headers: { 'x-integration-key': TEST_KEY },
        });
        expect(noKey.status).toBe(404);
        expect(wrongKey.status).toBe(404);
        expect(rightKey.status).toBe(404);
      }
    }
  });

  it('2. Flag "true": no key 401, wrong key 401, right key 200', async () => {
    process.env.INTEGRATION_VENDOR_DC_ENABLED = 'true';

    for (const path of ['/api/integration/vendors', '/api/integration/dcs']) {
      const noKey = await fetch(`${baseUrl}${path}`);
      const wrongKey = await fetch(`${baseUrl}${path}`, {
        headers: { 'x-integration-key': 'wrong-key' },
      });
      const rightKey = await fetch(`${baseUrl}${path}`, {
        headers: { 'x-integration-key': TEST_KEY },
      });
      expect(noKey.status).toBe(401);
      expect(wrongKey.status).toBe(401);
      expect(rightKey.status).toBe(200);
    }

    // Missing configured server API key also returns 401
    delete process.env.INTEGRATION_API_KEY;
    const unconfigured = await fetch(`${baseUrl}/api/integration/vendors`, {
      headers: { 'x-integration-key': TEST_KEY },
    });
    expect(unconfigured.status).toBe(401);
  });

  it('3. Envelope matches /api/integration/sc', async () => {
    process.env.INTEGRATION_VENDOR_DC_ENABLED = 'true';

    const [scBody, vendorBody, dcBody] = await Promise.all([
      fetch(`${baseUrl}/api/integration/sc`, {
        headers: { 'x-integration-key': TEST_KEY },
      }).then((r) => r.json()),
      fetch(`${baseUrl}/api/integration/vendors`, {
        headers: { 'x-integration-key': TEST_KEY },
      }).then((r) => r.json()),
      fetch(`${baseUrl}/api/integration/dcs`, {
        headers: { 'x-integration-key': TEST_KEY },
      }).then((r) => r.json()),
    ]);

    const scKeys = Object.keys(scBody).sort();
    expect(Object.keys(vendorBody).sort()).toEqual(scKeys);
    expect(Object.keys(dcBody).sort()).toEqual(scKeys);

    for (const body of [vendorBody, dcBody]) {
      expect(body.contractVersion).toBe('1.0');
      expect(Number.isNaN(Date.parse(body.serverTime))).toBe(false);
      expect(body.fullSnapshot).toBe(true);
      expect(body.hasMore).toBe(false);
      expect(body.nextCursor).toBeNull();
      expect(body.tombstones).toEqual([]);
      expect(Array.isArray(body.items)).toBe(true);
    }
  });

  it('4. Vendors: returns active and inactive, exact fields & projection', async () => {
    process.env.INTEGRATION_VENDOR_DC_ENABLED = 'true';

    const res = await fetch(`${baseUrl}/api/integration/vendors`, {
      headers: { 'x-integration-key': TEST_KEY },
    });
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(vendorRepoMock.find).toHaveBeenCalledWith({
      select: { id: true, code: true, name: true, isActive: true },
      order: { code: 'ASC', id: 'ASC' },
    });

    expect(body.items).toEqual([
      { id: 'v-1', code: 'V1', name: 'Abi', active: true },
      { id: 'v-2', code: 'V2', name: 'Inactive Co', active: false },
      { id: 'v-3', code: 'V10', name: 'Std Engg', active: true },
    ]);
  });

  it('5. DCs: PRODUCTION_PROCESS_OUTWARD only, all statuses, no date cutoff, all mappings & fallbacks', async () => {
    process.env.INTEGRATION_VENDOR_DC_ENABLED = 'true';

    const res = await fetch(`${baseUrl}/api/integration/dcs`, {
      headers: { 'x-integration-key': TEST_KEY },
    });
    expect(res.status).toBe(200);
    const body = await res.json();

    // Assert query filters strictly by Type 1 with no status filter and no date cutoff
    const whereCalls = dcQbState.calls.filter(
      (c) => c.method === 'where' || c.method === 'andWhere',
    );
    expect(whereCalls).toEqual([
      {
        method: 'where',
        args: [
          'dc.type = :type',
          { type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD },
        ],
      },
    ]);

    expect(body.items).toEqual([
      {
        id: 'dc-1',
        dcNumber: 'SDC/2627/0001',
        type: 'PRODUCTION_PROCESS_OUTWARD',
        date: '2024-01-15T06:00:00.000Z',
        status: 'OPEN',
        vendorId: 'v-1',
        vendorName: 'Abi',
        processName: 'CNC Turning',
        items: [
          {
            lineId: 'line-1',
            dcItemId: 'line-1',
            requestId: null,
            scId: 'sc-1',
            scNumber: 'SC-001',
            productName: 'Shaft A',
            setHalf: null,
            qtySent: 10.5,
            qtyReceived: 6,
            actualReceivedQty: 8.25,
            qcPassedQty: 5,
            qcRejectedQty: 1,
          },
          {
            lineId: 'line-2',
            dcItemId: 'line-2',
            requestId: null,
            scId: 'sc-header',
            scNumber: 'SC-FROM-PARTNO',
            productName: 'Product From Relation',
            setHalf: null,
            qtySent: 4,
            qtyReceived: 0,
            actualReceivedQty: 0,
            qcPassedQty: 0,
            qcRejectedQty: 0,
          },
        ],
      },
      {
        id: 'dc-2',
        dcNumber: 'SDC/2627/0002',
        type: 'PRODUCTION_PROCESS_OUTWARD',
        date: '2026-12-20T09:30:00.000Z',
        status: 'PARTIALLY_RETURNED',
        vendorId: 'v-2',
        vendorName: '',
        processName: 'Heat Treatment',
        items: [
          {
            lineId: 'line-3',
            dcItemId: 'line-3',
            requestId: null,
            scId: 'sc-header-2',
            scNumber: 'SC-HDR-02',
            productName: null,
            setHalf: null,
            qtySent: 12,
            qtyReceived: 0,
            actualReceivedQty: 5,
            qcPassedQty: 0,
            qcRejectedQty: 0,
          },
        ],
      },
      {
        id: 'dc-3',
        dcNumber: 'SDC/2627/0003',
        type: 'PRODUCTION_PROCESS_OUTWARD',
        date: '2025-06-01T00:00:00.000Z',
        status: 'CLOSED',
        vendorId: 'v-3',
        vendorName: 'Std Engg',
        processName: null,
        items: [],
      },
    ]);
  });

  it('6. No prices, amounts, or contact details in any response', async () => {
    process.env.INTEGRATION_VENDOR_DC_ENABLED = 'true';

    const [vendorBody, dcBody] = await Promise.all([
      fetch(`${baseUrl}/api/integration/vendors`, {
        headers: { 'x-integration-key': TEST_KEY },
      }).then((r) => r.json()),
      fetch(`${baseUrl}/api/integration/dcs`, {
        headers: { 'x-integration-key': TEST_KEY },
      }).then((r) => r.json()),
    ]);

    for (const body of [vendorBody, dcBody]) {
      const keys = collectKeys(body);
      for (const forbidden of FORBIDDEN_KEYS) {
        expect(keys.has(forbidden)).toBe(false);
      }
    }

    // Strict allow-lists for record keys
    expect(Object.keys(vendorBody.items[0]).sort()).toEqual([
      'active',
      'code',
      'id',
      'name',
    ]);
    expect(Object.keys(dcBody.items[0]).sort()).toEqual([
      'date',
      'dcNumber',
      'id',
      'items',
      'processName',
      'status',
      'type',
      'vendorId',
      'vendorName',
    ]);
    expect(Object.keys(dcBody.items[0].items[0]).sort()).toEqual([
      'actualReceivedQty',
      'dcItemId',
      'lineId',
      'productName',
      'qcPassedQty',
      'qcRejectedQty',
      'qtyReceived',
      'qtySent',
      'requestId',
      'scId',
      'scNumber',
      'setHalf',
    ]);
  });

  it('7. GET only; /api/integration/sc unaffected by INTEGRATION_VENDOR_DC_ENABLED', async () => {
    // SC works when flag is off
    delete process.env.INTEGRATION_VENDOR_DC_ENABLED;
    const scOff = await fetch(`${baseUrl}/api/integration/sc`, {
      headers: { 'x-integration-key': TEST_KEY },
    });
    expect(scOff.status).toBe(200);
    const scOffBody = await scOff.json();
    expect(scOffBody.items).toHaveLength(1);
    expect(scOffBody.items[0].scNumber).toBe('SC-001');

    // SC works identically when flag is on; write methods rejected on all integration routes
    process.env.INTEGRATION_VENDOR_DC_ENABLED = 'true';
    const scOn = await fetch(`${baseUrl}/api/integration/sc`, {
      headers: { 'x-integration-key': TEST_KEY },
    });
    expect(scOn.status).toBe(200);

    for (const path of [
      '/api/integration/vendors',
      '/api/integration/dcs',
      '/api/integration/sc',
    ]) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = await fetch(`${baseUrl}${path}`, {
          method,
          headers: { 'x-integration-key': TEST_KEY },
        });
        expect(res.status).toBe(404);
      }
    }
  });
});
