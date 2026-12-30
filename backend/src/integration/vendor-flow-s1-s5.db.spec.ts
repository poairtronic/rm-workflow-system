import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { DataSource } from 'typeorm';
import { ALL_ENTITIES } from '../config/data-source.js';
import { IntegrationVendorRequestService, QcVerdictAction } from './services/integration-vendor-request.service.js';
import { IntegrationDcService } from './services/integration-dc.service.js';
import { DeliveryChallanService } from '../delivery-challan/delivery-challan.service.js';
import { DeliveryChallan, DeliveryChallanStatus, DeliveryChallanType } from '../delivery-challan/entities/delivery-challan.entity.js';
import { DeliveryChallanItem } from '../delivery-challan/entities/delivery-challan-item.entity.js';
import { DcMovement } from '../delivery-challan/entities/dc-movement.entity.js';
import { DcQcInspection } from '../delivery-challan/entities/dc-qc-inspection.entity.js';
import { DcReworkItem, ReworkItemStatus } from '../delivery-challan/entities/dc-rework-item.entity.js';
import {
  VendorDcQcMode,
  VendorDcRequest,
  VendorDcRequestStatus,
  VendorDcVerificationMode,
} from '../delivery-challan/entities/vendor-dc-request.entity.js';
import { Vendor } from '../vendor/entities/vendor.entity.js';
import { SalesOrderComponent, ScStatus } from '../sc/entities/sc.entity.js';
import { PurchaseOrder } from '../po/entities/po.entity.js';
import { RmRequest } from '../rm/entities/rm-request.entity.js';
import { RmItem } from '../rm/entities/rm-item.entity.js';
import { Role } from '../roles/entities/role.entity.js';
import { User } from '../users/entities/user.entity.js';
import { Customer } from '../customers/entities/customer.entity.js';

const SHOULD_RUN = process.env.RUN_LOCAL_DB_TESTS === 'true';
const LOCAL_DB_URL =
  process.env.LOCAL_TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  'postgresql://postgres:postgres@localhost:5432/rm_vendor_s1_s5_test';

function assertLocalhostOnly(urlStr: string): void {
  const u = new URL(urlStr);
  if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
    throw new Error(`REFUSING to run DB test against non-local host: ${u.hostname}`);
  }
}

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

function tomorrowIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString();
}

function nextWeekIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  return d.toISOString();
}

describe.skipIf(!SHOULD_RUN)('S1-S5 Vendor Flow End-to-End (Local Postgres ONLY)', () => {
  let ds: DataSource;
  let dcService: DeliveryChallanService;
  let intReqService: IntegrationVendorRequestService;
  let intDcService: IntegrationDcService;

  let userId: string;
  let vendorAId: string;
  let vendorBId: string;
  let scSeq = 0;

  async function seedSc(opts: { partName: string; qty: number; isSet?: boolean }) {
    scSeq++;
    const tag = `${Date.now()}-${scSeq}`;
    const customer = await ds.getRepository(Customer).save(
      ds.getRepository(Customer).create({
        code: `CUST-${tag}`,
        name: `Test Customer ${tag}`,
      } as any),
    ) as unknown as Customer;
    const po = await ds.getRepository(PurchaseOrder).save(
      ds.getRepository(PurchaseOrder).create({
        poNumber: `PO-${tag}`,
        customerId: customer.id,
        createdById: userId,
      } as any),
    ) as unknown as PurchaseOrder;
    const sc = await ds.getRepository(SalesOrderComponent).save(
      ds.getRepository(SalesOrderComponent).create({
        scNumber: `SC-${tag}`,
        poId: po.id,
        productName: opts.partName,
        targetQuantity: opts.qty,
        status: ScStatus.SUBMITTED,
        createdById: userId,
      } as any),
    ) as unknown as SalesOrderComponent;
    const rmReq = await ds.getRepository(RmRequest).save(
      ds.getRepository(RmRequest).create({
        poId: po.id,
        scId: sc.id,
        createdById: userId,
      } as any),
    ) as unknown as RmRequest;
    const rmItem = await ds.getRepository(RmItem).save(
      ds.getRepository(RmItem).create({
        rmFormId: rmReq.id,
        scId: sc.id,
        partName: opts.partName,
        material: opts.partName,
        grade: 'TEST',
        size: 'STD',
        quantity: opts.qty,
        isSet: Boolean(opts.isSet),
      } as any),
    ) as unknown as RmItem;
    return { po, sc, rmItem };
  }

  beforeAll(async () => {
    assertLocalhostOnly(LOCAL_DB_URL);
    process.env.INTEGRATION_VENDOR_REQUEST_ENABLED = 'true';
    process.env.INTEGRATION_VENDOR_DC_ENABLED = 'true';
    process.env.INTEGRATION_QC_VERDICT_ENABLED = 'true';
    process.env.VENDOR_DC_V2_ENABLED = 'true';

    ds = new DataSource({
      type: 'postgres',
      url: LOCAL_DB_URL,
      entities: ALL_ENTITIES,
      synchronize: false,
      ssl: false,
    });
    await ds.initialize();

    dcService = new DeliveryChallanService(
      ds.getRepository(DeliveryChallan),
      ds.getRepository(DeliveryChallanItem),
      ds.getRepository(DcMovement),
      ds.getRepository(DcQcInspection),
      ds.getRepository(DcReworkItem),
      ds,
    );
    intReqService = new IntegrationVendorRequestService(
      ds.getRepository(VendorDcRequest),
      ds.getRepository(Vendor),
      ds.getRepository(SalesOrderComponent),
      ds.getRepository(DeliveryChallan),
      dcService,
      ds,
    );
    intDcService = new IntegrationDcService(ds.getRepository(DeliveryChallan));

    const role = await ds.getRepository(Role).save(
      ds.getRepository(Role).create({ name: `ADMIN_S1S5_${Date.now()}` } as any),
    ) as unknown as Role;
    const user = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        name: 'S1-S5 Tester',
        email: `s1s5-${Date.now()}@local.test`,
        passwordHash: 'not-used',
        roleId: role.id,
        isActive: true,
      } as any),
    ) as unknown as User;
    userId = user.id;

    const vA = await ds.getRepository(Vendor).save(
      ds.getRepository(Vendor).create({
        code: `VA-${Date.now()}`,
        name: 'Vendor A',
        isActive: true,
      } as any),
    ) as unknown as Vendor;
    const vB = await ds.getRepository(Vendor).save(
      ds.getRepository(Vendor).create({
        code: `VB-${Date.now()}`,
        name: 'Vendor B',
        isActive: true,
      } as any),
    ) as unknown as Vendor;
    vendorAId = vA.id;
    vendorBId = vB.id;
  });

  afterAll(async () => {
    if (ds?.isInitialized) {
      await ds.destroy();
    }
  });

  it('S0/S4 migration verification: all 5 admin_closed columns exist and 1795900000000 is recorded', async () => {
    const cols = await ds.query(`
      SELECT column_name, data_type, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_name = 'delivery_challan_items'
        AND column_name IN ('admin_closed','admin_closed_qty','admin_closed_at','admin_closed_by','admin_close_reason')
      ORDER BY column_name
    `);
    expect(cols).toHaveLength(5);
    const mig = await ds.query(
      `SELECT name FROM migrations WHERE name = 'AddAdminClosureColumnsToDeliveryChallanItems1795900000000'`,
    );
    expect(mig).toHaveLength(1);
  });

  it('S0: rejects qcMode BOTH on create, handles idempotent create/cancel/conflict', async () => {
    const { sc, po } = await seedSc({ partName: 'Valve Body', qty: 10 });
    await expect(
      intReqService.createOrGetIdempotent({
        requestId: randomUUID(),
        vendorId: vendorAId,
        rmScId: sc.id,
        scNumber: sc.scNumber,
        poNumber: po.poNumber,
        productName: 'Valve Body',
        operationName: 'Turning',
        quantity: 5,
        verificationMode: VendorDcVerificationMode.DUAL,
        qcMode: VendorDcQcMode.BOTH,
      }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'INVALID_QC_MODE' }) });

    const reqId = randomUUID();
    const created = await intReqService.createOrGetIdempotent({
      requestId: reqId,
      vendorId: vendorAId,
      rmScId: sc.id,
      scNumber: sc.scNumber,
      poNumber: po.poNumber,
      productName: 'Valve Body',
      operationName: 'Turning',
      quantity: 5,
      verificationMode: VendorDcVerificationMode.DUAL,
      qcMode: VendorDcQcMode.PRODUCTION,
    });
    expect(created.status).toBe(VendorDcRequestStatus.PENDING);
    expect(created.qcMode).toBe(VendorDcQcMode.PRODUCTION);

    const replay = await intReqService.createOrGetIdempotent({
      requestId: reqId,
      vendorId: vendorAId,
      rmScId: sc.id,
      scNumber: sc.scNumber,
      poNumber: po.poNumber,
      productName: 'Valve Body',
      operationName: 'Turning',
      quantity: 5,
      verificationMode: VendorDcVerificationMode.DUAL,
      qcMode: VendorDcQcMode.PRODUCTION,
    });
    expect(replay.requestId).toBe(reqId);

    const cancelled = await intReqService.cancelByRequestId(reqId);
    expect(cancelled.status).toBe(VendorDcRequestStatus.CANCELLED);
  });

  it('S1 + S3 + S4: full PRODUCTION mode lifecycle (guard QC, verdictId replay/mismatch, PASS, REWORK, vendorChanged, repeat chain, CLOSE_NO_REWORK, Admin Closure)', async () => {
    const { sc, po, rmItem } = await seedSc({ partName: 'Prod Shaft', qty: 6 });
    const reqId = randomUUID();
    await intReqService.createOrGetIdempotent({
      requestId: reqId,
      vendorId: vendorAId,
      rmScId: sc.id,
      scNumber: sc.scNumber,
      poNumber: po.poNumber,
      productName: 'Prod Shaft',
      operationName: 'CNC Turning',
      quantity: 6,
      verificationMode: VendorDcVerificationMode.DUAL,
      qcMode: VendorDcQcMode.PRODUCTION,
    });

    const dc = await dcService.createType1Challan(
      {
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
        vendorId: vendorAId,
        dispatchDate: tomorrowIso(),
        expectedReturnDate: nextWeekIso(),
        items: [
          {
            requestId: reqId,
            scId: sc.id,
            rmItemId: rmItem.id,
            partName: 'Prod Shaft',
            processName: 'CNC Turning',
            quantityDispatched: 6,
          },
        ],
      } as any,
      userId,
    );
    const dcItemId = dc.items[0].id;

    // Cancel after DC raised must fail with 409
    await expect(intReqService.cancelByRequestId(reqId)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'DC_ALREADY_RAISED' }),
    });

    // Partial inward 4 of 6
    await dcService.processChallanReturn(
      dc.id,
      {
        actualReceiptDate: new Date().toISOString(),
        items: [{ itemId: dcItemId, receivedQty: 4, actualReceivedQty: 4 }],
      } as any,
      userId,
    );

    // S1: Manual RM QC blocked on PRODUCTION line
    await expect(
      dcService.qcInspectChallan(
        dc.id,
        { items: [{ itemId: dcItemId, passedQty: 1, rejectedQty: 0 }] } as any,
        userId,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PRODUCTION_MODE_QC_MANAGED_BY_PRODUCTION' }),
    });

    // S4: Admin Closure without reason rejected; with reason keeps qcPendingQty=4 and DC open
    await expect(dcService.closeChallan(dc.id, userId, '  ')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ADMIN_CLOSE_REASON_REQUIRED' }),
    });
    const ac1 = await dcService.closeChallan(dc.id, userId, 'Clear inwarded 4');
    expect(ac1.status).toBe(DeliveryChallanStatus.PARTIALLY_RETURNED);

    let polled = await intReqService.getByRequestId(reqId);
    expect(polled.dcLines[0]).toMatchObject({
      actualReceivedQty: 4,
      qcPendingQty: 4,
      adminClosed: true,
      adminClosedQty: 4,
      adminClosedBy: userId,
      adminCloseReason: 'Clear inwarded 4',
      dcLineClosed: false,
    });
    expect(polled.dcLines[0].adminClosedAt).toBeTruthy();

    // Inward remaining 2 -> total 6
    await dcService.processChallanReturn(
      dc.id,
      {
        actualReceiptDate: new Date().toISOString(),
        items: [{ itemId: dcItemId, receivedQty: 2, actualReceivedQty: 2 }],
      } as any,
      userId,
    );

    // S1: PASS verdict for 4 + idempotent replay + mismatch 409
    const passVerdictId = randomUUID();
    const passRes = await intReqService.submitQcVerdict(reqId, {
      verdictId: passVerdictId,
      dcItemId,
      action: QcVerdictAction.PASS,
      quantity: 4,
      qcMode: VendorDcQcMode.PRODUCTION,
      isFinal: true,
      remarks: 'Good',
    });
    expect(passRes.dcItemId).toBe(dcItemId);
    expect(passRes.qcPendingQty).toBe(2);
    expect(passRes.qcPassedQty).toBe(4);
    expect(passRes.dcLineClosed).toBe(false);

    const passReplay = await intReqService.submitQcVerdict(reqId, {
      verdictId: passVerdictId,
      dcItemId,
      action: QcVerdictAction.PASS,
      quantity: 4,
      qcMode: VendorDcQcMode.PRODUCTION,
      isFinal: true,
      remarks: 'Good',
    });
    expect(passReplay.qcPendingQty).toBe(2);

    await expect(
      intReqService.submitQcVerdict(reqId, {
        verdictId: passVerdictId,
        dcItemId,
        action: QcVerdictAction.PASS,
        quantity: 4,
        qcMode: VendorDcQcMode.PRODUCTION,
        isFinal: true,
        remarks: 'Tampered remark',
      }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'VERDICT_PAYLOAD_MISMATCH' }) });

    // S3: REWORK verdict (qty 1, suggested Vendor B) + CLOSE_NO_REWORK (qty 1)
    const rwRef1 = randomUUID();
    const rwVerdictId = randomUUID();
    await intReqService.submitQcVerdict(reqId, {
      verdictId: rwVerdictId,
      dcItemId,
      action: QcVerdictAction.REWORK,
      quantity: 1,
      rmVendorId: vendorBId,
      qcMode: VendorDcQcMode.PRODUCTION,
      isFinal: true,
      reworkRef: rwRef1,
      remarks: 'Scratch',
    });
    // Reusing rwVerdictId with CLOSE_NO_REWORK -> 409
    await expect(
      intReqService.submitQcVerdict(reqId, {
        verdictId: rwVerdictId,
        dcItemId,
        action: QcVerdictAction.CLOSE_NO_REWORK,
        quantity: 1,
        qcMode: VendorDcQcMode.PRODUCTION,
        isFinal: true,
        reworkRef: rwRef1,
        remarks: 'Scratch',
      }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'VERDICT_PAYLOAD_MISMATCH' }) });

    await intReqService.submitQcVerdict(reqId, {
      verdictId: randomUUID(),
      dcItemId,
      action: QcVerdictAction.CLOSE_NO_REWORK,
      quantity: 1,
      qcMode: VendorDcQcMode.PRODUCTION,
      isFinal: true,
      reworkRef: randomUUID(),
      remarks: 'Remake',
    });

    // S3: Mark Okay blocked on PRODUCTION rework item, direct re-dispatch allowed
    const rwItems = await dcService.getReworkItems();
    const rw1 = rwItems.find((r) => r.reworkRef === rwRef1)!;
    expect(rw1).toBeTruthy();
    expect((rw1 as any).qcMode).toBe(VendorDcQcMode.PRODUCTION);
    await expect(dcService.markReworkItemOkay(rw1.id)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PRODUCTION_MODE_MARK_OKAY_BLOCKED' }),
    });

    // Dispatch rework to Vendor A (different from suggested Vendor B -> vendorChanged = true, same DC number)
    const redispatch = await dcService.reDispatchReworkItem(
      rw1.id,
      { vendorId: vendorAId, remarks: 'Same vendor rework' } as any,
      userId,
    );
    expect(redispatch.deliveryChallan.challanNumber).toBe(dc.challanNumber);

    polled = await intReqService.getByRequestId(reqId);
    expect(polled.dcLineClosed).toBe(false);
    const cyc1 = polled.reworkCycles!.find((c) => c.reworkRef === rwRef1)!;
    expect(cyc1.vendorChanged).toBe(true);
    expect(cyc1.status).toBe('RE_DISPATCHED');

    // Inward rework 1 & pass it via Production verdict
    await dcService.processChallanReturn(
      dc.id,
      {
        actualReceiptDate: new Date().toISOString(),
        items: [{ itemId: dcItemId, receivedQty: 1, actualReceivedQty: 0 }],
      } as any,
      userId,
    );
    await intReqService.submitQcVerdict(reqId, {
      verdictId: randomUUID(),
      dcItemId,
      action: QcVerdictAction.PASS,
      quantity: 1,
      qcMode: VendorDcQcMode.PRODUCTION,
      isFinal: true,
      remarks: 'Rework passed',
    });

    polled = await intReqService.getByRequestId(reqId);
    expect(polled.reworkCycles!.every((c) => ALLOWED_REWORK_STATUSES.has(c.status))).toBe(true);
    expect(polled.dcLineClosed).toBe(true);
    expect(polled.dcLines[0].dcLineClosed).toBe(true);
  });

  it('S1 + S3 + S4: RM mode lifecycle (manual QC, Mark Okay, mixed DC block, Admin Closure passes pending only)', async () => {
    const { sc: scRm, po: poRm, rmItem: rmRm } = await seedSc({ partName: 'RM Gear', qty: 6 });
    const { sc: scProd, po: poProd, rmItem: rmProd } = await seedSc({ partName: 'Prod Pin', qty: 3 });

    const rmReqId = randomUUID();
    const prodReqId = randomUUID();
    await intReqService.createOrGetIdempotent({
      requestId: rmReqId,
      vendorId: vendorAId,
      rmScId: scRm.id,
      scNumber: scRm.scNumber,
      poNumber: poRm.poNumber,
      productName: 'RM Gear',
      operationName: 'Grinding',
      quantity: 6,
      verificationMode: VendorDcVerificationMode.SINGLE,
      qcMode: VendorDcQcMode.RM,
    });
    await intReqService.createOrGetIdempotent({
      requestId: prodReqId,
      vendorId: vendorAId,
      rmScId: scProd.id,
      scNumber: scProd.scNumber,
      poNumber: poProd.poNumber,
      productName: 'Prod Pin',
      operationName: 'Grinding',
      quantity: 3,
      verificationMode: VendorDcVerificationMode.DUAL,
      qcMode: VendorDcQcMode.PRODUCTION,
    });

    // Mixed DC with both RM + PRODUCTION lines
    const dc = await dcService.createType1Challan(
      {
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
        vendorId: vendorAId,
        dispatchDate: tomorrowIso(),
        expectedReturnDate: nextWeekIso(),
        items: [
          { requestId: rmReqId, scId: scRm.id, rmItemId: rmRm.id, partName: 'RM Gear', processName: 'Grinding', quantityDispatched: 6 },
          { requestId: prodReqId, scId: scProd.id, rmItemId: rmProd.id, partName: 'Prod Pin', processName: 'Grinding', quantityDispatched: 3 },
        ],
      } as any,
      userId,
    );
    const rmDcItem = dc.items.find((i) => i.requestId === rmReqId)!;
    const prodDcItem = dc.items.find((i) => i.requestId === prodReqId)!;

    // Inward 4 of 6 on RM line, 3 of 3 on PROD line
    await dcService.processChallanReturn(
      dc.id,
      {
        actualReceiptDate: new Date().toISOString(),
        items: [
          { itemId: rmDcItem.id, receivedQty: 4, actualReceivedQty: 4 },
          { itemId: prodDcItem.id, receivedQty: 3, actualReceivedQty: 3 },
        ],
      } as any,
      userId,
    );

    // Mixed QC submission must be rejected with 409 and mutate nothing
    await expect(
      dcService.qcInspectChallan(
        dc.id,
        {
          items: [
            { itemId: rmDcItem.id, passedQty: 1, rejectedQty: 0 },
            { itemId: prodDcItem.id, passedQty: 3, rejectedQty: 0 },
          ],
        } as any,
        userId,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PRODUCTION_MODE_QC_MANAGED_BY_PRODUCTION' }),
    });

    // RM-only QC: 1 pass, 1 reject -> creates PENDING_ACK with reworkRef; 2 remain pending QC
    await dcService.qcInspectChallan(
      dc.id,
      { items: [{ itemId: rmDcItem.id, passedQty: 1, rejectedQty: 1, qcRemarks: 'Burr' }] } as any,
      userId,
    );

    const rmRw = (await dcService.getReworkItems()).find((r) => r.requestId === rmReqId)!;
    expect(rmRw.reworkRef).toBeTruthy();
    expect(rmRw.reworkStatus).toBe(ReworkItemStatus.PENDING_ACK);

    // Admin Closure passes only inwarded qcPendingQty (2) on RM line, leaves rejected (1) on Rework, keeps PROD qcPendingQty (3), keeps DC open
    const ac = await dcService.closeChallan(dc.id, userId, 'RM partial closure');
    expect(ac.status).toBe(DeliveryChallanStatus.PARTIALLY_RETURNED);

    const rmPolled = await intReqService.getByRequestId(rmReqId);
    expect(rmPolled.dcLines[0]).toMatchObject({
      qcPendingQty: 0,
      qcPassedQty: 3,
      qcRejectedQty: 1,
      actualReceivedQty: 4,
      adminClosed: true,
      adminClosedQty: 4,
      dcLineClosed: false,
    });
    const prodPolled = await intReqService.getByRequestId(prodReqId);
    expect(prodPolled.dcLines[0]).toMatchObject({ qcPendingQty: 3, adminClosed: true, adminClosedQty: 3 });

    // RM Mark Okay succeeds normally
    const marked = await dcService.markReworkItemOkay(rmRw.id);
    expect(marked.reworkStatus).toBe(ReworkItemStatus.MARKED_OKAY);
  });

  it('S2 + S5: odd set prompt (only with HM/LM request), plain set without request, setHalf, rework print collapse, op-aware FIFO auto-link + excess unlinked, multi-op DC, GET /dcs fields', async () => {
    // Option 1: set item with NO matching pending HM/LM Production request -> plain single line, no prompt
    const { sc: scPlainSet, rmItem: rmPlainSet } = await seedSc({ partName: '5/8 Plain Ring', qty: 10, isSet: true });
    const plainSetDc = await dcService.createType1Challan(
      {
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
        vendorId: vendorAId,
        dispatchDate: tomorrowIso(),
        expectedReturnDate: nextWeekIso(),
        items: [{ scId: scPlainSet.id, rmItemId: rmPlainSet.id, quantityDispatched: 3 }],
      } as any,
      userId,
    );
    expect(plainSetDc.items).toHaveLength(1);
    expect(plainSetDc.items[0].partName).toBe('5/8 Plain Ring');
    expect(Number(plainSetDc.items[0].quantityDispatched)).toBe(3);
    expect(plainSetDc.items[0].requestId).toBeNull();

    // Odd set qty 3 WITH matching HM/LM pending Production requests and without choice -> 400
    const { sc: scSet, po: poSet, rmItem: rmSet } = await seedSc({ partName: '5/8 Ring', qty: 10, isSet: true });
    await intReqService.createOrGetIdempotent({
      requestId: randomUUID(),
      vendorId: vendorAId,
      rmScId: scSet.id,
      scNumber: scSet.scNumber,
      poNumber: poSet.poNumber,
      productName: '5/8 Ring HM',
      operationName: 'Turning',
      quantity: 5,
      verificationMode: VendorDcVerificationMode.DUAL,
      qcMode: VendorDcQcMode.PRODUCTION,
    });
    await intReqService.createOrGetIdempotent({
      requestId: randomUUID(),
      vendorId: vendorAId,
      rmScId: scSet.id,
      scNumber: scSet.scNumber,
      poNumber: poSet.poNumber,
      productName: '5/8 Ring LM',
      operationName: 'Turning',
      quantity: 5,
      verificationMode: VendorDcVerificationMode.DUAL,
      qcMode: VendorDcQcMode.PRODUCTION,
    });
    await expect(
      dcService.createType1Challan(
        {
          type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
          vendorId: vendorAId,
          dispatchDate: tomorrowIso(),
          expectedReturnDate: nextWeekIso(),
          items: [{ scId: scSet.id, rmItemId: rmSet.id, quantityDispatched: 3 }],
        } as any,
        userId,
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'SET_ODD_QTY_CHOICE_REQUIRED' }) });

    // Explicit 1 HM / 2 LM -> prints as 1 line qty 3 without HM/LM, GET /dcs has setHalf
    const setDc = await dcService.createType1Challan(
      {
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
        vendorId: vendorAId,
        dispatchDate: tomorrowIso(),
        expectedReturnDate: nextWeekIso(),
        items: [{ scId: scSet.id, rmItemId: rmSet.id, quantityDispatched: 3, hmQty: 1, lmQty: 2 }],
      } as any,
      userId,
    );
    expect(setDc.items).toHaveLength(2);
    const printable = await dcService.getPrintableChallanData(setDc.id);
    expect(printable.lineItems).toHaveLength(1);
    expect(printable.lineItems[0].productName).toBe('5/8 Ring');
    expect(printable.lineItems[0].quantityDispatched).toBe(3);

    const dcsResp = await intDcService.listType1Dcs();
    const setDcResp = dcsResp.items.find((d) => d.id === setDc.id)!;
    expect(setDcResp.items.map((i) => i.setHalf).sort()).toEqual(['HM', 'LM']);

    // Op-aware FIFO auto-link + excess unlinked + Option 3 mixed DC Admin Closure
    const { sc: scAuto, po: poAuto, rmItem: rmAuto } = await seedSc({ partName: 'Auto Block', qty: 10 });
    const reqTurn = randomUUID();
    const reqMill = randomUUID();
    await intReqService.createOrGetIdempotent({
      requestId: reqTurn,
      vendorId: vendorAId,
      rmScId: scAuto.id,
      scNumber: scAuto.scNumber,
      poNumber: poAuto.poNumber,
      productName: 'Auto Block',
      operationName: 'Turning',
      quantity: 4,
      verificationMode: VendorDcVerificationMode.DUAL,
      qcMode: VendorDcQcMode.PRODUCTION,
    });
    await intReqService.createOrGetIdempotent({
      requestId: reqMill,
      vendorId: vendorAId,
      rmScId: scAuto.id,
      scNumber: scAuto.scNumber,
      poNumber: poAuto.poNumber,
      productName: 'Auto Block',
      operationName: 'Milling',
      quantity: 4,
      verificationMode: VendorDcVerificationMode.DUAL,
      qcMode: VendorDcQcMode.PRODUCTION,
    });

    // Without processName -> 409 OPERATION_SELECTION_REQUIRED
    await expect(
      dcService.createType1Challan(
        {
          type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
          vendorId: vendorBId,
          dispatchDate: tomorrowIso(),
          expectedReturnDate: nextWeekIso(),
          items: [{ scId: scAuto.id, rmItemId: rmAuto.id, quantityDispatched: 6 }],
        } as any,
        userId,
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'OPERATION_SELECTION_REQUIRED' }) });

    // With processName = Milling and qty 6 -> 4 linked to reqMill (Vendor B recorded) + 2 unlinked
    const autoDc = await dcService.createType1Challan(
      {
        type: DeliveryChallanType.PRODUCTION_PROCESS_OUTWARD,
        vendorId: vendorBId,
        dispatchDate: tomorrowIso(),
        expectedReturnDate: nextWeekIso(),
        items: [{ scId: scAuto.id, rmItemId: rmAuto.id, processName: 'Milling', quantityDispatched: 6 }],
      } as any,
      userId,
    );
    expect(autoDc.items).toHaveLength(2);
    const linkedLine = autoDc.items.find((i) => i.requestId === reqMill)!;
    const unlinkedLine = autoDc.items.find((i) => i.requestId === null)!;
    expect(Number(linkedLine.quantityDispatched)).toBe(4);
    expect(Number(unlinkedLine.quantityDispatched)).toBe(2);

    const millPolled = await intReqService.getByRequestId(reqMill);
    expect(millPolled.dcLines[0].vendorId).toBe(vendorBId);

    // Option 3 mixed DC: inward all 4 on linked, 1 of 2 on unlinked -> Admin Closure stamps linked ONLY, DC stays PARTIALLY_RETURNED
    await dcService.processChallanReturn(
      autoDc.id,
      {
        actualReceiptDate: new Date().toISOString(),
        items: [
          { itemId: linkedLine.id, receivedQty: 4, actualReceivedQty: 4 },
          { itemId: unlinkedLine.id, receivedQty: 1, actualReceivedQty: 1 },
        ],
      } as any,
      userId,
    );
    const acMix = await dcService.closeChallan(autoDc.id, userId, 'Option 3 mixed test');
    expect(acMix.status).toBe(DeliveryChallanStatus.PARTIALLY_RETURNED);
    const unlinkedAfter = await ds.getRepository(DeliveryChallanItem).findOneByOrFail({ id: unlinkedLine.id });
    expect(unlinkedAfter.adminClosed).toBe(false);
    expect(unlinkedAfter.adminClosedQty).toBeNull();
  });
});
