import 'reflect-metadata';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  IntegrationVendorRequestService,
} from './services/integration-vendor-request.service.js';
import { IntegrationQcVerdictEnabledGuard } from './guards/integration-qc-verdict-enabled.guard.js';
import {
  VendorDcQcMode,
  VendorDcRequest,
  VendorDcRequestStatus,
  VendorDcVerificationMode,
} from '../delivery-challan/entities/vendor-dc-request.entity.js';
import { VendorDcQcVerdict } from '../delivery-challan/entities/vendor-dc-qc-verdict.entity.js';
import {
  DeliveryChallan,
  DeliveryChallanStatus,
  DeliveryChallanType,
} from '../delivery-challan/entities/delivery-challan.entity.js';
import { DeliveryChallanItem } from '../delivery-challan/entities/delivery-challan-item.entity.js';
import { DcReworkItem, ReworkItemStatus } from '../delivery-challan/entities/dc-rework-item.entity.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function makeRequest(overrides: Partial<VendorDcRequest> = {}): VendorDcRequest {
  return {
    id: 'row-1',
    requestId: '11111111-1111-4111-8111-111111111111',
    status: VendorDcRequestStatus.DC_RAISED,
    verificationMode: VendorDcVerificationMode.DUAL,
    qcMode: VendorDcQcMode.PRODUCTION,
    vendorId: 'vendor-1',
    vendor: { id: 'vendor-1', name: 'Abi Vendor' } as any,
    rmScId: 'sc-1',
    scNumber: 'SC-101',
    poNumber: 'PO-101',
    productName: 'Shaft A',
    operationName: 'CNC Turning',
    quantity: 5,
    notes: null,
    dcId: 'dc-1',
    dcNumber: 'SDC/2627/0001',
    dcItemId: 'item-1',
    dc: { id: 'dc-1', challanNumber: 'SDC/2627/0001', status: DeliveryChallanStatus.PARTIALLY_RETURNED } as any,
    dcItem: {
      id: 'item-1',
      challanId: 'dc-1',
      quantityDispatched: 5,
      actualReceivedQty: 5,
      qcPendingQty: 5,
      qcPassedQty: 0,
      qcRejectedQty: 0,
    } as any,
    rmVerdictPassedQty: null,
    rmVerdictRejectedQty: null,
    rmVerdictRemarks: null,
    rmVerdictRecordedAt: null,
    dcRaisedAt: new Date('2026-12-28T09:00:00.000Z'),
    cancelledAt: null,
    createdAt: new Date('2026-12-28T08:00:00.000Z'),
    updatedAt: new Date('2026-12-28T09:00:00.000Z'),
    ...overrides,
  } as VendorDcRequest;
}

describe('IntegrationQcVerdictEnabledGuard', () => {
  const origEnv = { ...process.env };
  const guard = new IntegrationQcVerdictEnabledGuard();

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it('blocks with 404 FEATURE_DISABLED when both flags are off', () => {
    delete process.env.VENDOR_DC_V2_ENABLED;
    delete process.env.INTEGRATION_QC_VERDICT_ENABLED;

    expect(() => guard.canActivate()).toThrow(NotFoundException);
  });

  it('allows when VENDOR_DC_V2_ENABLED=true even with INTEGRATION_QC_VERDICT_ENABLED=false', () => {
    process.env.VENDOR_DC_V2_ENABLED = 'true';
    process.env.INTEGRATION_QC_VERDICT_ENABLED = 'false';

    expect(guard.canActivate()).toBe(true);
  });

  it('allows when INTEGRATION_QC_VERDICT_ENABLED=true even with VENDOR_DC_V2_ENABLED=false', () => {
    process.env.VENDOR_DC_V2_ENABLED = 'false';
    process.env.INTEGRATION_QC_VERDICT_ENABLED = 'true';

    expect(guard.canActivate()).toBe(true);
  });
});

describe('IntegrationVendorRequestService — V0 to V4 rules', () => {
  const origEnv = { ...process.env };
  let requestRepo: any;
  let vendorRepo: any;
  let scRepo: any;
  let dcRepo: any;
  let reworkRepo: any;
  let verdictRepo: any;
  let deliveryChallanService: any;
  let queryRunner: any;
  let dataSource: any;
  let service: IntegrationVendorRequestService;

  let storedRequest: VendorDcRequest | null;
  let storedVerdict: VendorDcQcVerdict | null;
  let storedChallan: DeliveryChallan | null;
  let storedDcItem: DeliveryChallanItem | null;
  let storedReworks: DcReworkItem[];

  beforeEach(() => {
    process.env = { ...origEnv };
    storedRequest = makeRequest();
    storedVerdict = null;
    storedChallan = {
      id: 'dc-1',
      challanNumber: 'SDC/2627/0001',
      type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
      status: DeliveryChallanStatus.PARTIALLY_RETURNED,
    } as any;
    storedDcItem = {
      id: 'item-1',
      challanId: 'dc-1',
      quantityDispatched: 5,
      actualReceivedQty: 5,
      qcPendingQty: 5,
      qcPassedQty: 0,
      qcRejectedQty: 0,
    } as any;
    storedReworks = [];

    requestRepo = {
      findOne: vi.fn(async () => storedRequest),
      create: vi.fn((d) => ({ ...d, id: 'new-req-id', createdAt: new Date('2026-12-28T08:00:00.000Z') })),
      save: vi.fn(async (d) => {
        storedRequest = { ...d };
        return storedRequest;
      }),
      createQueryBuilder: vi.fn(() => {
        const qb: any = {
          setLock: vi.fn().mockReturnThis(),
          where: vi.fn().mockReturnThis(),
          getOne: vi.fn(async () => storedRequest),
        };
        return qb;
      }),
    };

    vendorRepo = {
      findOne: vi.fn(async () => ({ id: 'vendor-1', name: 'Abi Vendor', isActive: true })),
    };

    scRepo = {
      findOne: vi.fn(async () => ({ id: 'sc-1', scNumber: 'SC-101' })),
    };

    dcRepo = { findOne: vi.fn(async () => storedChallan) };

    reworkRepo = {
      find: vi.fn(async () => storedReworks),
      findOne: vi.fn(async ({ where }: any) =>
        storedReworks.find((rw) => !where?.reworkRef || rw.reworkRef === where.reworkRef) ?? null,
      ),
    };

    verdictRepo = {
      findOne: vi.fn(async () => storedVerdict),
      create: vi.fn((d) => ({ ...d, id: 'verdict-row-1' })),
      save: vi.fn(async (d) => {
        storedVerdict = { ...d };
        return storedVerdict;
      }),
    };

    queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      manager: {
        getRepository: vi.fn((entity) => {
          if (entity === VendorDcRequest) return requestRepo;
          if (entity === VendorDcQcVerdict) return verdictRepo;
          if (entity === DcReworkItem) return reworkRepo;
          return { findOne: vi.fn(), save: vi.fn(async (d) => d) };
        }),
        findOne: vi.fn(async (entity) => {
          if (entity === DeliveryChallan) return storedChallan;
          if (entity === DeliveryChallanItem) return storedDcItem;
          return null;
        }),
        find: vi.fn(async (entity) => {
          if (entity === DeliveryChallanItem) return storedDcItem ? [storedDcItem] : [];
          if (entity === DcReworkItem) return storedReworks;
          return [];
        }),
      },
    };

    dataSource = {
      createQueryRunner: vi.fn(() => queryRunner),
      getRepository: vi.fn((entity) => {
        if (entity === DcReworkItem) return reworkRepo;
        if (entity === VendorDcQcVerdict) return verdictRepo;
        return { findOne: vi.fn(), find: vi.fn(async () => []) };
      }),
    };

    deliveryChallanService = {
      qcInspectChallanInTransaction: vi.fn(async (_mgr, _dcId, dto) => {
        const line = dto.items[0];
        storedDcItem!.qcPendingQty = Number(storedDcItem!.qcPendingQty) - (line.passedQty + line.rejectedQty);
        storedDcItem!.qcPassedQty = Number(storedDcItem!.qcPassedQty) + line.passedQty;
        storedDcItem!.qcRejectedQty = Number(storedDcItem!.qcRejectedQty) + line.rejectedQty;
        storedChallan!.status =
          storedDcItem!.qcPendingQty <= 0.0001
            ? DeliveryChallanStatus.CLOSED
            : DeliveryChallanStatus.PARTIALLY_RETURNED;
        return {
          challan: { ...storedChallan, items: [{ ...storedDcItem }] },
          notificationEvent:
            storedChallan!.status === DeliveryChallanStatus.CLOSED
              ? 'DC_CLOSED'
              : 'DC_PARTIALLY_RETURNED',
        };
      }),
      notifyChallanEvent: vi.fn(),
    };

    service = new IntegrationVendorRequestService(
      requestRepo,
      vendorRepo,
      scRepo,
      dcRepo,
      deliveryChallanService,
      dataSource,
    );
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  describe('createOrGetIdempotent (POST /api/integration/vendor-dc-requests)', () => {
    it('stores qcMode PRODUCTION when VENDOR_DC_V2_ENABLED=true and rejects BOTH', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      storedRequest = null;

      const res = await service.createOrGetIdempotent({
        requestId: '22222222-2222-4222-8222-222222222222',
        vendorId: 'vendor-1',
        rmScId: 'sc-1',
        scNumber: 'SC-101',
        poNumber: 'PO-101',
        productName: 'Shaft A',
        operationName: 'CNC Turning',
        quantity: 5,
        verificationMode: VendorDcVerificationMode.DUAL,
        qcMode: VendorDcQcMode.PRODUCTION,
      });

      expect(requestRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ qcMode: VendorDcQcMode.PRODUCTION }),
      );
      expect(res.qcMode).toBe(VendorDcQcMode.PRODUCTION);

      storedRequest = null;
      await expect(
        service.createOrGetIdempotent({
          requestId: '22222222-2222-4222-8222-222222222229',
          vendorId: 'vendor-1',
          rmScId: 'sc-1',
          scNumber: 'SC-101',
          poNumber: 'PO-101',
          productName: 'Shaft A',
          operationName: 'CNC Turning',
          quantity: 5,
          verificationMode: VendorDcVerificationMode.DUAL,
          qcMode: VendorDcQcMode.BOTH,
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'INVALID_QC_MODE' }),
      });
    });

    it('derives qcMode=RM from SINGLE and keeps DUAL legacy when qcMode is omitted under V2', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      storedRequest = null;

      const singleRes = await service.createOrGetIdempotent({
        requestId: '22222222-2222-4222-8222-222222222222',
        vendorId: 'vendor-1',
        rmScId: 'sc-1',
        scNumber: 'SC-101',
        productName: 'Shaft A',
        operationName: 'CNC Turning',
        quantity: 5,
        verificationMode: VendorDcVerificationMode.SINGLE,
      });
      expect(singleRes.qcMode).toBe(VendorDcQcMode.RM);

      storedRequest = null;
      const dualRes = await service.createOrGetIdempotent({
        requestId: '22222222-2222-4222-8222-222222222223',
        vendorId: 'vendor-1',
        rmScId: 'sc-1',
        scNumber: 'SC-101',
        productName: 'Shaft A',
        operationName: 'CNC Turning',
        quantity: 5,
        verificationMode: VendorDcVerificationMode.DUAL,
      });
      expect(dualRes.qcMode).toBeNull();
    });

    it('omits V2 fields when VENDOR_DC_V2_ENABLED=false', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'false';
      storedRequest = null;

      const res = await service.createOrGetIdempotent({
        requestId: '22222222-2222-4222-8222-222222222222',
        vendorId: 'vendor-1',
        rmScId: 'sc-1',
        scNumber: 'SC-101',
        productName: 'Shaft A',
        operationName: 'CNC Turning',
        quantity: 5,
        verificationMode: VendorDcVerificationMode.SINGLE,
        qcMode: VendorDcQcMode.PRODUCTION,
      });

      expect(requestRepo.create).toHaveBeenCalledTimes(1);
      expect(requestRepo.create.mock.calls[0][0]).not.toHaveProperty('qcMode');
      expect('qcMode' in res).toBe(false);
      expect('reworkCycles' in res).toBe(false);
      expect('rmVerdictRecord' in res).toBe(false);
    });

    it('returns existing request on idempotent replay and throws 409 on payload mismatch', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      storedRequest = makeRequest({
        status: VendorDcRequestStatus.PENDING,
        qcMode: VendorDcQcMode.PRODUCTION,
        dcId: null,
        dcItemId: null,
        dc: null,
        dcItem: null,
      });

      const replay = await service.createOrGetIdempotent({
        requestId: storedRequest.requestId,
        vendorId: 'vendor-1',
        rmScId: 'sc-1',
        scNumber: 'SC-101',
        poNumber: 'PO-101',
        productName: 'Shaft A',
        operationName: 'CNC Turning',
        quantity: 5,
        verificationMode: VendorDcVerificationMode.DUAL,
        qcMode: VendorDcQcMode.PRODUCTION,
      });
      expect(replay.requestId).toBe(storedRequest.requestId);

      await expect(
        service.createOrGetIdempotent({
          requestId: storedRequest.requestId,
          vendorId: 'vendor-1',
          rmScId: 'sc-1',
          scNumber: 'SC-101',
          poNumber: 'PO-101',
          productName: 'Shaft A',
          operationName: 'CNC Turning',
          quantity: 8,
          verificationMode: VendorDcVerificationMode.DUAL,
          qcMode: VendorDcQcMode.PRODUCTION,
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('submitQcVerdict (POST .../qc-verdict)', () => {
    const verdictDto = {
      verdictId: '33333333-3333-4333-8333-333333333333',
      passedQty: 4,
      rejectedQty: 1,
      remarks: 'Scratch on piece 5',
      qcMode: VendorDcQcMode.PRODUCTION,
      isFinal: true,
      reworkRef: '44444444-4444-4444-8444-444444444444',
      parentReworkRef: '55555555-5555-4555-8555-555555555555',
    };

    it('accepts PRODUCTION verdict when VENDOR_DC_V2_ENABLED=true even with INTEGRATION_QC_VERDICT_ENABLED=false', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      process.env.INTEGRATION_QC_VERDICT_ENABLED = 'false';

      const res = await service.submitQcVerdict(storedRequest!.requestId, verdictDto);

      expect(deliveryChallanService.qcInspectChallanInTransaction).toHaveBeenCalledWith(
        queryRunner.manager,
        'dc-1',
        expect.objectContaining({
          items: [
            expect.objectContaining({ itemId: 'item-1', passedQty: 4, rejectedQty: 1 }),
          ],
        }),
        null,
        {
          source: 'integration',
          reworkRef: verdictDto.reworkRef,
          parentReworkRef: verdictDto.parentReworkRef,
          action: null,
          suggestedVendorId: null,
          suggestedVendorName: null,
        },
      );
      expect(verdictRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          qcMode: VendorDcQcMode.PRODUCTION,
          isFinal: true,
          reworkRef: verdictDto.reworkRef,
          parentReworkRef: verdictDto.parentReworkRef,
        }),
      );
      expect(res.qcPassedQty).toBe(4);
      expect(res.qcRejectedQty).toBe(1);
      expect(res.qcPendingQty).toBe(0);
      expect(res.dcStatus).toBe(DeliveryChallanStatus.CLOSED);
    });

    it('accepts BOTH mode verdict when VENDOR_DC_V2_ENABLED=true even with legacy flag off', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      process.env.INTEGRATION_QC_VERDICT_ENABLED = 'false';
      storedRequest = makeRequest({ qcMode: VendorDcQcMode.BOTH });

      const res = await service.submitQcVerdict(storedRequest.requestId, {
        ...verdictDto,
        qcMode: VendorDcQcMode.BOTH,
      });
      expect(res.qcPassedQty).toBe(4);
      expect(res.qcRejectedQty).toBe(1);
    });

    it('rejects RM mode verdict with 409 RM_MODE_REJECTS_VERDICT', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      process.env.INTEGRATION_QC_VERDICT_ENABLED = 'true';
      storedRequest = makeRequest({ qcMode: VendorDcQcMode.RM });

      await expect(
        service.submitQcVerdict(storedRequest.requestId, verdictDto),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'RM_MODE_REJECTS_VERDICT' }),
      });
    });

    it('keeps legacy SINGLE blocked when INTEGRATION_QC_VERDICT_ENABLED=false even if V2 is true', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      process.env.INTEGRATION_QC_VERDICT_ENABLED = 'false';
      storedRequest = makeRequest({
        qcMode: null,
        verificationMode: VendorDcVerificationMode.SINGLE,
      });

      await expect(
        service.submitQcVerdict(storedRequest.requestId, {
          verdictId: verdictDto.verdictId,
          passedQty: 4,
          rejectedQty: 1,
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'FEATURE_DISABLED' }),
      });
    });

    it('keeps legacy DUAL rejected with 409 DUAL_MODE_REJECTS_VERDICT when legacy flag is true', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'false';
      process.env.INTEGRATION_QC_VERDICT_ENABLED = 'true';
      storedRequest = makeRequest({
        qcMode: null,
        verificationMode: VendorDcVerificationMode.DUAL,
      });

      await expect(
        service.submitQcVerdict(storedRequest.requestId, {
          verdictId: verdictDto.verdictId,
          passedQty: 4,
          rejectedQty: 1,
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'DUAL_MODE_REJECTS_VERDICT' }),
      });
    });

    it('throws 409 INSUFFICIENT_QC_PENDING when verdict qty exceeds qcPendingQty', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      storedDcItem!.qcPendingQty = 2;

      await expect(
        service.submitQcVerdict(storedRequest!.requestId, verdictDto),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'INSUFFICIENT_QC_PENDING' }),
      });
    });

    it('returns cached verdict on identical idempotent replay and throws 409 on any field mismatch', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      storedVerdict = {
        id: 'v-1',
        verdictId: verdictDto.verdictId,
        requestId: storedRequest!.requestId,
        challanItemId: 'item-1',
        passedQty: 4,
        rejectedQty: 1,
        remarks: verdictDto.remarks,
        qcMode: VendorDcQcMode.PRODUCTION,
        action: null,
        isFinal: true,
        reworkRef: verdictDto.reworkRef,
        parentReworkRef: verdictDto.parentReworkRef,
        resultQcPendingQty: 0,
        resultQcPassedQty: 4,
        resultQcRejectedQty: 1,
        resultDcStatus: DeliveryChallanStatus.CLOSED,
      } as VendorDcQcVerdict;

      const replay = await service.submitQcVerdict(storedRequest!.requestId, {
        ...verdictDto,
        dcItemId: 'item-1',
      });
      expect(replay.verdictId).toBe(verdictDto.verdictId);
      expect(deliveryChallanService.qcInspectChallanInTransaction).not.toHaveBeenCalled();

      const mismatches: Array<[string, Record<string, any>]> = [
        ['passedQty/rejectedQty', { passedQty: 3, rejectedQty: 2 }],
        ['dcItemId', { dcItemId: '66666666-6666-4666-8666-666666666666' }],
        ['remarks', { remarks: 'Different remark' }],
        ['qcMode', { qcMode: VendorDcQcMode.RM }],
        ['isFinal', { isFinal: false }],
        ['reworkRef', { reworkRef: '77777777-7777-4777-8777-777777777777' }],
        ['parentReworkRef', { parentReworkRef: '88888888-8888-4888-8888-888888888888' }],
        ['action', { action: 'PASS', quantity: 5 }],
        ['quantity', { quantity: 6 }],
        ['rmVendorId', { rmVendorId: '99999999-9999-4999-8999-999999999999' }],
      ];

      for (const [label, override] of mismatches) {
        await expect(
          service.submitQcVerdict(storedRequest!.requestId, {
            ...verdictDto,
            dcItemId: 'item-1',
            ...override,
          }),
          `Expected 409 VERDICT_PAYLOAD_MISMATCH for differing ${label}`,
        ).rejects.toMatchObject({
          response: expect.objectContaining({ code: 'VERDICT_PAYLOAD_MISMATCH' }),
        });
      }
    });

    it('rejects REWORK vs CLOSE_NO_REWORK and differing rmVendorId on duplicate verdictId', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      const rwRef = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      storedVerdict = {
        id: 'v-2',
        verdictId: verdictDto.verdictId,
        requestId: storedRequest!.requestId,
        challanItemId: 'item-1',
        passedQty: 0,
        rejectedQty: 1,
        remarks: 'Burr',
        qcMode: VendorDcQcMode.PRODUCTION,
        action: 'REWORK',
        isFinal: true,
        reworkRef: rwRef,
        parentReworkRef: null,
        resultQcPendingQty: 4,
        resultQcPassedQty: 0,
        resultQcRejectedQty: 1,
        resultDcStatus: DeliveryChallanStatus.PARTIALLY_RETURNED,
      } as VendorDcQcVerdict;
      storedReworks = [
        {
          id: 'rw-match',
          reworkRef: rwRef,
          suggestedVendorId: 'vendor-sugg-1',
        } as any,
      ];

      // Identical replay succeeds
      const replay = await service.submitQcVerdict(storedRequest!.requestId, {
        verdictId: verdictDto.verdictId,
        dcItemId: 'item-1',
        action: 'REWORK' as any,
        quantity: 1,
        rmVendorId: 'vendor-sugg-1',
        remarks: 'Burr',
        qcMode: VendorDcQcMode.PRODUCTION,
        isFinal: true,
        reworkRef: rwRef,
        parentReworkRef: null,
      });
      expect(replay.verdictId).toBe(verdictDto.verdictId);

      // Same quantity & rejectedQty, different action (CLOSE_NO_REWORK vs REWORK) -> 409
      await expect(
        service.submitQcVerdict(storedRequest!.requestId, {
          verdictId: verdictDto.verdictId,
          dcItemId: 'item-1',
          action: 'CLOSE_NO_REWORK' as any,
          quantity: 1,
          remarks: 'Burr',
          qcMode: VendorDcQcMode.PRODUCTION,
          isFinal: true,
          reworkRef: rwRef,
          parentReworkRef: null,
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'VERDICT_PAYLOAD_MISMATCH' }),
      });

      // Same REWORK action, different rmVendorId -> 409
      await expect(
        service.submitQcVerdict(storedRequest!.requestId, {
          verdictId: verdictDto.verdictId,
          dcItemId: 'item-1',
          action: 'REWORK' as any,
          quantity: 1,
          rmVendorId: 'vendor-sugg-2',
          remarks: 'Burr',
          qcMode: VendorDcQcMode.PRODUCTION,
          isFinal: true,
          reworkRef: rwRef,
          parentReworkRef: null,
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'VERDICT_PAYLOAD_MISMATCH' }),
      });
    });
  });

  describe('getByRequestId (GET /api/integration/vendor-dc-requests/:requestId)', () => {
    it('returns rmVerdictRecord, reworkCycles[], and dcLineClosed=false while rework DC is not yet raised', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      const rwRef = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const parentRef = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const recordedAt = new Date('2026-12-28T10:30:00.000Z');
      storedRequest = makeRequest({
        qcMode: VendorDcQcMode.BOTH,
        rmVerdictPassedQty: 4,
        rmVerdictRejectedQty: 1,
        rmVerdictRemarks: 'RM noted burr',
        rmVerdictRecordedAt: recordedAt,
        dcItem: {
          id: 'item-1',
          quantityDispatched: 5,
          actualReceivedQty: 5,
          qcPendingQty: 0,
          qcPassedQty: 4,
          qcRejectedQty: 1,
        } as any,
      });
      storedReworks = [
        {
          id: 'rw-1',
          requestId: storedRequest.requestId,
          sourceDcId: 'dc-1',
          reworkRef: rwRef,
          parentReworkRef: parentRef,
          rejectedQty: 1,
          reworkStatus: ReworkItemStatus.PENDING_ACK,
          originalVendorId: 'vendor-1',
          originalVendorName: 'Abi Vendor',
          reworkDcId: null,
          reworkDcNumber: null,
          reworkDc: null,
          updatedAt: recordedAt,
        } as any,
        {
          // Entry without reworkRef must be omitted cleanly
          id: 'rw-no-ref',
          requestId: storedRequest.requestId,
          reworkRef: null,
          rejectedQty: 1,
          reworkStatus: ReworkItemStatus.PENDING_ACK,
        } as any,
      ];

      const res = await service.getByRequestId(storedRequest.requestId);

      expect(res.qcMode).toBe(VendorDcQcMode.BOTH);
      expect(res.dcLineClosed).toBe(false);
      expect(res.rmVerdictRecord).toEqual({
        passedQty: 4,
        rejectedQty: 1,
        remarks: 'RM noted burr',
        recordedAt: recordedAt.toISOString(),
      });
      expect(res.reworkCycles).toHaveLength(1);
      expect(res.reworkCycles![0]).toMatchObject({
        reworkRef: rwRef,
        parentReworkRef: parentRef,
        rmReworkItemId: 'rw-1',
        status: ReworkItemStatus.PENDING_ACK,
        quantity: 1,
      });
      expect(res.reworkCycles![0].reworkRef).toMatch(UUID_REGEX);
    });

    it('reports distinct rework DC return/QC status accurately in reworkCycles[]', async () => {
      process.env.VENDOR_DC_V2_ENABLED = 'true';
      const rwRef = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
      const dispatchDate = new Date('2026-12-28T11:00:00.000Z');
      storedReworks = [
        {
          id: 'rw-2',
          requestId: storedRequest!.requestId,
          sourceDcId: 'dc-1',
          reworkRef: rwRef,
          parentReworkRef: null,
          rejectedQty: 2,
          reworkStatus: ReworkItemStatus.RE_DISPATCHED,
          originalVendorId: 'vendor-1',
          originalVendorName: 'Abi Vendor',
          reworkDcId: 'dc-rework-2',
          reworkDcNumber: 'SDC/2627/0099',
          reworkDc: {
            id: 'dc-rework-2',
            challanNumber: 'SDC/2627/0099',
            vendorId: 'vendor-2',
            vendor: { id: 'vendor-2', name: 'Vendor Two' },
            dispatchDate,
            items: [{ qcPendingQty: 0, qcPassedQty: 2, qcRejectedQty: 0 }],
          },
          updatedAt: dispatchDate,
        } as any,
      ];

      const res = await service.getByRequestId(storedRequest!.requestId);

      expect(res.reworkCycles).toHaveLength(1);
      expect(res.reworkCycles![0]).toMatchObject({
        reworkRef: rwRef,
        status: 'PASSED',
        reworkDcId: 'dc-rework-2',
        reworkDcNumber: 'SDC/2627/0099',
        reworkVendorId: 'vendor-2',
        reworkVendorName: 'Vendor Two',
        totalReturnedQty: 2,
        qcPassedQty: 2,
        qcRejectedQty: 0,
        qcPendingQty: 0,
        dispatchedAt: dispatchDate.toISOString(),
      });
    });
  });
});
