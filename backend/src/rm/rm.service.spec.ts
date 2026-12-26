import { describe, it, expect, beforeEach, vi } from 'vitest';
import { RmService } from './rm.service.js';
import { RmRequestStatus, FormType } from './entities/rm-request.entity.js';
import { ScStatus } from '../sc/entities/sc.entity.js';
import {
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { UserRole } from '../auth/enums/role.enum.js';
import { PurchaseOrder } from '../po/entities/po.entity.js';
import { Customer } from '../customers/entities/customer.entity.js';
import { SalesOrderComponent } from '../sc/entities/sc.entity.js';

describe('RmService', () => {
  let service: RmService;
  let rmRepo: any;
  let rmItemRepo: any;
  let scRepo: any;

  beforeEach(() => {
    rmRepo = {
      findOne: vi.fn(),
      findOneBy: vi.fn(),
      create: vi.fn((dto) => ({ id: 'rm-1', ...dto })),
      save: vi.fn((rm) => Promise.resolve({ id: 'rm-1', ...rm })),
    };
    rmItemRepo = {
      create: vi.fn((dto) => ({ id: 'item-1', ...dto })),
      save: vi.fn((item) => Promise.resolve({ id: 'item-1', ...item })),
    };
    scRepo = {
      findOneBy: vi.fn(),
      save: vi.fn((sc) => Promise.resolve(sc)),
    };

    const queryRunnerMock = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      manager: {
        findOne: vi.fn(),
        find: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn((_entity, x) => ({ id: 'created-1', ...x })),
        save: vi.fn((typeOrEntity, x) => Promise.resolve(x ?? typeOrEntity)),
      },
    };

    const dataSourceMock = {
      createQueryRunner: vi.fn(() => queryRunnerMock),
    };

    service = new RmService(rmRepo as any, rmItemRepo as any, scRepo as any, dataSourceMock as any);
  });

  let queryRunnerMockRef: any;

  beforeEach(() => {
    queryRunnerMockRef = (service as any).dataSource.createQueryRunner();
  });

  it('should create RM without reducing stock', async () => {
    scRepo.findOneBy.mockResolvedValue({ id: 'sc-1', scNumber: 'SC-001' });
    rmRepo.findOneBy.mockResolvedValue(null);

    const rm = await service.createRm(
      { scId: 'sc-1', remarks: 'New RM Request' },
      'designer-1',
    );

    expect(rm).toBeDefined();
    expect(rm.status).toBe(RmRequestStatus.DRAFT);
  });

  it('should submit RM and update SC status without changing stock', async () => {
    const rm = {
      id: 'rm-1',
      status: RmRequestStatus.DRAFT,
      items: [{ id: 'item-1', material: 'Steel 316L', quantity: 50 }],
      salesOrderComponent: { id: 'sc-1', status: ScStatus.DRAFT },
    };
    queryRunnerMockRef.manager.findOne.mockResolvedValue(rm);
    rmRepo.findOne.mockResolvedValue(rm); // for the final findOne return

    const submittedRm = await service.submitRm('rm-1', {
      remarks: 'Submitted for stores verification',
    });

    expect(submittedRm.status).toBe(RmRequestStatus.SUBMITTED);
    expect(rm.salesOrderComponent.status).toBe(ScStatus.SUBMITTED);
  });

  it('should reject submitting RM without items', async () => {
    const rm = {
      id: 'rm-1',
      status: RmRequestStatus.DRAFT,
      items: [],
    };
    queryRunnerMockRef.manager.findOne.mockResolvedValue(rm);

    await expect(service.submitRm('rm-1')).rejects.toThrow(BadRequestException);
  });

  describe('updateDraftRm PO number & customer handling', () => {
    it('allows Admin to rename poNumber even when non-DRAFT SCs exist', async () => {
      const po = { id: 'po-1', poNumber: 'PO-OLD', customerId: null };
      queryRunnerMockRef.manager.findOne
        .mockResolvedValueOnce(po) // PurchaseOrder by id
        .mockResolvedValueOnce(null); // duplicate check
      queryRunnerMockRef.manager.count.mockResolvedValueOnce(2);
      vi.spyOn(service, 'getDraftRmByPo').mockResolvedValue({ poNumber: 'PO-NEW' } as any);

      await service.updateDraftRm(
        'po-1',
        { poNumber: ' PO-NEW ', scs: [] } as any,
        { userId: 'admin-1', role: UserRole.ADMIN },
      );

      expect(po.poNumber).toBe('PO-NEW');
      expect(queryRunnerMockRef.manager.save).toHaveBeenCalledWith(po);
      expect(queryRunnerMockRef.commitTransaction).toHaveBeenCalled();
    });

    it('blocks non-Admin from renaming poNumber when non-DRAFT SCs exist', async () => {
      const po = { id: 'po-1', poNumber: 'PO-OLD', customerId: null };
      queryRunnerMockRef.manager.findOne.mockResolvedValueOnce(po);
      queryRunnerMockRef.manager.count.mockResolvedValueOnce(1);

      await expect(
        service.updateDraftRm(
          'po-1',
          { poNumber: 'PO-NEW', scs: [] } as any,
          { userId: 'des-1', role: UserRole.DESIGNER },
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(queryRunnerMockRef.rollbackTransaction).toHaveBeenCalled();
    });

    it('allows non-Admin to rename poNumber when all SCs are DRAFT', async () => {
      const po = { id: 'po-1', poNumber: 'PO-OLD', customerId: null };
      queryRunnerMockRef.manager.findOne
        .mockResolvedValueOnce(po)
        .mockResolvedValueOnce(null);
      queryRunnerMockRef.manager.count.mockResolvedValueOnce(0);
      vi.spyOn(service, 'getDraftRmByPo').mockResolvedValue({ poNumber: 'PO-NEW' } as any);

      await service.updateDraftRm(
        'po-1',
        { poNumber: 'PO-NEW', scs: [] } as any,
        { userId: 'des-1', role: UserRole.DESIGNER },
      );

      expect(po.poNumber).toBe('PO-NEW');
      expect(queryRunnerMockRef.commitTransaction).toHaveBeenCalled();
    });

    it('throws ConflictException (409) when renaming to an existing poNumber', async () => {
      const po = { id: 'po-1', poNumber: 'PO-OLD', customerId: null };
      queryRunnerMockRef.manager.findOne
        .mockResolvedValueOnce(po)
        .mockResolvedValueOnce({ id: 'po-2', poNumber: 'PO-TAKEN' });

      await expect(
        service.updateDraftRm(
          'po-1',
          { poNumber: 'PO-TAKEN', scs: [] } as any,
          { userId: 'admin-1', role: UserRole.ADMIN },
        ),
      ).rejects.toThrow(ConflictException);
      expect(queryRunnerMockRef.rollbackTransaction).toHaveBeenCalled();
    });

    it('avoids cleanCode collision when creating a new customer during updateDraftRm', async () => {
      const po = { id: 'po-1', poNumber: 'PO-1', customerId: null };
      queryRunnerMockRef.manager.findOne
        .mockResolvedValueOnce(po) // PO lookup
        .mockResolvedValueOnce(null) // Customer by name/code
        .mockResolvedValueOnce({ id: 'cust-existing', code: 'CUST-ACMECORP' }); // cleanCode collision
      vi.spyOn(service, 'getDraftRmByPo').mockResolvedValue({} as any);

      await service.updateDraftRm(
        'po-1',
        { poNumber: 'PO-1', customerName: 'Acme Corp.', scs: [] } as any,
        { userId: 'admin-1', role: UserRole.ADMIN },
      );

      const createCalls = queryRunnerMockRef.manager.create.mock.calls;
      const customerCreateCall = createCalls.find((c: any[]) => c[0] === Customer);
      expect(customerCreateCall).toBeDefined();
      expect(customerCreateCall[1].name).toBe('Acme Corp.');
      expect(customerCreateCall[1].code).toMatch(/^CUST-ACMECORP-\d{6}$/);
    });

    it('persists poReceivedDate as YYYY-MM-DD when creating a new PO in createDraftRm', async () => {
      queryRunnerMockRef.manager.findOne
        .mockResolvedValueOnce(null) // PO does not exist
        .mockResolvedValueOnce(null) // SC does not exist
        .mockResolvedValueOnce(null) // RM does not exist
        .mockResolvedValueOnce({ id: 'prod-1', name: 'EN8 Bar', isActive: true }); // Product lookup
      vi.spyOn(service, 'getDraftRmByPo').mockResolvedValue({
        poId: 'created-1',
        poNumber: 'PO-NEW-DATE',
        poReceivedDate: '2026-12-20',
      } as any);

      await service.createDraftRm(
        {
          poNumber: 'PO-NEW-DATE',
          poReceivedDate: '2026-12-20T00:00:00.000Z',
          scs: [
            {
              scNumber: 'SC-100',
              productName: 'Shaft',
              targetQuantity: 2,
              items: [{ productId: 'prod-1', quantity: 2 }],
            },
          ],
        } as any,
        { userId: 'des-1', role: UserRole.DESIGNER },
      );

      const poCreateCall = queryRunnerMockRef.manager.create.mock.calls.find(
        (c: any[]) => c[0] === PurchaseOrder,
      );
      expect(poCreateCall).toBeDefined();
      expect(poCreateCall[1].poReceivedDate).toBe('2026-12-20');
      expect(queryRunnerMockRef.commitTransaction).toHaveBeenCalled();
    });

    it('updates and clears poReceivedDate in updateDraftRm', async () => {
      const po = { id: 'po-1', poNumber: 'PO-1', customerId: null, poReceivedDate: '2026-12-10' };
      queryRunnerMockRef.manager.findOne.mockResolvedValueOnce(po);
      vi.spyOn(service, 'getDraftRmByPo').mockResolvedValue({} as any);

      await service.updateDraftRm(
        'po-1',
        { poNumber: 'PO-1', poReceivedDate: '2026-12-22', scs: [] } as any,
        { userId: 'des-1', role: UserRole.DESIGNER },
      );
      expect(po.poReceivedDate).toBe('2026-12-22');

      queryRunnerMockRef.manager.findOne.mockResolvedValueOnce(po);
      await service.updateDraftRm(
        'po-1',
        { poNumber: 'PO-1', poReceivedDate: null, scs: [] } as any,
        { userId: 'des-1', role: UserRole.DESIGNER },
      );
      expect(po.poReceivedDate).toBeNull();
    });

    it('returns poReceivedDate in getMine grouped PO summary', async () => {
      rmRepo.find = vi.fn().mockResolvedValue([
        {
          id: 'rm-1',
          status: RmRequestStatus.DRAFT,
          updatedAt: new Date('2026-12-26T10:00:00Z'),
          items: [],
          salesOrderComponent: {
            id: 'sc-1',
            scNumber: 'SC-1',
            productName: 'Valve',
            purchaseOrder: {
              id: 'po-1',
              poNumber: 'PO-1',
              poReceivedDate: '2026-12-18',
              updatedAt: new Date('2026-12-26T09:00:00Z'),
            },
          },
        },
      ]);

      const result = await service.getMine({ userId: 'des-1', role: UserRole.DESIGNER });
      expect(result).toHaveLength(1);
      expect(result[0].poReceivedDate).toBe('2026-12-18');
    });
  });
});
