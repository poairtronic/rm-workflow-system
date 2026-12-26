import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { DataSource, Repository } from 'typeorm';
import {
  VendorDcRequest,
  VendorDcRequestStatus,
  VendorDcVerificationMode,
} from '../../delivery-challan/entities/vendor-dc-request.entity.js';
import { Vendor } from '../../vendor/entities/vendor.entity.js';
import { SalesOrderComponent } from '../../sc/entities/sc.entity.js';
import { DeliveryChallan } from '../../delivery-challan/entities/delivery-challan.entity.js';

export class CreateVendorDcRequestDto {
  @IsUUID()
  requestId: string;

  @IsUUID()
  vendorId: string;

  @IsOptional()
  @IsUUID()
  rmScId?: string | null;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  scNumber: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  poNumber?: string | null;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  productName: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  operationName: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;

  @IsEnum(VendorDcVerificationMode)
  verificationMode: VendorDcVerificationMode;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export interface VendorDcRequestResponse {
  requestId: string;
  status: VendorDcRequestStatus;
  verificationMode: VendorDcVerificationMode;
  vendorId: string;
  vendorName: string;
  rmScId: string | null;
  scNumber: string;
  poNumber: string | null;
  productName: string;
  operationName: string;
  quantity: number;
  notes: string | null;
  dcId: string | null;
  dcNumber: string | null;
  dcItemId: string | null;
  dcStatus: string | null;
  createdAt: string;
  dcRaisedAt: string | null;
  cancelledAt: string | null;
}

@Injectable()
export class IntegrationVendorRequestService {
  constructor(
    @InjectRepository(VendorDcRequest)
    private readonly requestRepo: Repository<VendorDcRequest>,
    @InjectRepository(Vendor)
    private readonly vendorRepo: Repository<Vendor>,
    @InjectRepository(SalesOrderComponent)
    private readonly scRepo: Repository<SalesOrderComponent>,
    @InjectRepository(DeliveryChallan)
    private readonly dcRepo: Repository<DeliveryChallan>,
    private readonly dataSource: DataSource,
  ) {}

  async createOrGetIdempotent(
    dto: CreateVendorDcRequestDto,
  ): Promise<VendorDcRequestResponse> {
    const normalizedScNumber = dto.scNumber.trim();
    const normalizedPoNumber = dto.poNumber?.trim() || null;
    const normalizedProductName = dto.productName.trim();
    const normalizedOperationName = dto.operationName.trim();
    const normalizedRmScId = dto.rmScId || null;
    const normalizedQty = Number(dto.quantity);
    const normalizedNotes = dto.notes?.trim() || null;

    if (!normalizedScNumber || !normalizedProductName || !normalizedOperationName) {
      throw new BadRequestException(
        'scNumber, productName, and operationName must not be blank',
      );
    }

    const existing = await this.findWithRelationsByRequestId(dto.requestId);
    if (existing) {
      this.assertPayloadMatches(existing, {
        vendorId: dto.vendorId,
        rmScId: normalizedRmScId,
        scNumber: normalizedScNumber,
        poNumber: normalizedPoNumber,
        productName: normalizedProductName,
        operationName: normalizedOperationName,
        quantity: normalizedQty,
        verificationMode: dto.verificationMode,
      });
      return this.toResponse(existing);
    }

    const vendor = await this.vendorRepo.findOne({
      where: { id: dto.vendorId },
    });
    if (!vendor) {
      throw new BadRequestException({
        code: 'VENDOR_NOT_FOUND',
        message: `Vendor ${dto.vendorId} not found`,
      });
    }

    if (normalizedRmScId) {
      const sc = await this.scRepo.findOne({
        where: { id: normalizedRmScId },
      });
      if (!sc) {
        throw new BadRequestException({
          code: 'SC_NOT_FOUND',
          message: `Sales order component ${normalizedRmScId} not found`,
        });
      }
    }

    try {
      const entity = this.requestRepo.create({
        requestId: dto.requestId,
        status: VendorDcRequestStatus.PENDING,
        verificationMode: dto.verificationMode,
        vendorId: dto.vendorId,
        rmScId: normalizedRmScId,
        scNumber: normalizedScNumber,
        poNumber: normalizedPoNumber,
        productName: normalizedProductName,
        operationName: normalizedOperationName,
        quantity: normalizedQty,
        notes: normalizedNotes,
      });
      await this.requestRepo.save(entity);
    } catch (err: any) {
      if (err?.code === '23505') {
        const raced = await this.findWithRelationsByRequestId(dto.requestId);
        if (raced) {
          this.assertPayloadMatches(raced, {
            vendorId: dto.vendorId,
            rmScId: normalizedRmScId,
            scNumber: normalizedScNumber,
            poNumber: normalizedPoNumber,
            productName: normalizedProductName,
            operationName: normalizedOperationName,
            quantity: normalizedQty,
            verificationMode: dto.verificationMode,
          });
          return this.toResponse(raced);
        }
      }
      throw err;
    }

    const saved = await this.findWithRelationsByRequestId(dto.requestId);
    if (!saved) {
      throw new Error('Vendor DC request not found after creation');
    }
    return this.toResponse(saved);
  }

  async getByRequestId(requestId: string): Promise<VendorDcRequestResponse> {
    const existing = await this.findWithRelationsByRequestId(requestId);
    if (!existing) {
      throw new NotFoundException({
        code: 'REQUEST_NOT_FOUND',
        message: `Vendor DC request ${requestId} not found`,
      });
    }
    return this.toResponse(existing);
  }

  async cancelByRequestId(requestId: string): Promise<VendorDcRequestResponse> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      const existing = await queryRunner.manager
        .getRepository(VendorDcRequest)
        .createQueryBuilder('r')
        .setLock('pessimistic_write')
        .where('r.request_id = :requestId', { requestId })
        .getOne();

      if (!existing) {
        throw new NotFoundException({
          code: 'REQUEST_NOT_FOUND',
          message: `Vendor DC request ${requestId} not found`,
        });
      }

      if (existing.status === VendorDcRequestStatus.DC_RAISED || existing.dcId) {
        throw new ConflictException({
          code: 'DC_ALREADY_RAISED',
          message: `Cannot cancel request ${requestId}: DC ${existing.dcNumber ?? existing.dcId} has already been raised`,
        });
      }

      if (existing.status !== VendorDcRequestStatus.CANCELLED) {
        existing.status = VendorDcRequestStatus.CANCELLED;
        existing.cancelledAt = new Date();
        await queryRunner.manager.getRepository(VendorDcRequest).save(existing);
      }

      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }

    const updated = await this.findWithRelationsByRequestId(requestId);
    if (!updated) {
      throw new NotFoundException({
        code: 'REQUEST_NOT_FOUND',
        message: `Vendor DC request ${requestId} not found`,
      });
    }
    return this.toResponse(updated);
  }

  private async findWithRelationsByRequestId(
    requestId: string,
  ): Promise<VendorDcRequest | null> {
    return this.requestRepo.findOne({
      where: { requestId },
      relations: {
        vendor: true,
        dc: true,
      },
    });
  }

  private assertPayloadMatches(
    existing: VendorDcRequest,
    incoming: {
      vendorId: string;
      rmScId: string | null;
      scNumber: string;
      poNumber: string | null;
      productName: string;
      operationName: string;
      quantity: number;
      verificationMode: VendorDcVerificationMode;
    },
  ): void {
    const qtyMatch = Math.abs(Number(existing.quantity) - incoming.quantity) < 0.0001;
    const scMatch =
      existing.rmScId === incoming.rmScId ||
      (existing.status === VendorDcRequestStatus.DC_RAISED && incoming.rmScId === null);
    const same =
      existing.vendorId === incoming.vendorId &&
      scMatch &&
      existing.scNumber.trim() === incoming.scNumber &&
      (existing.poNumber?.trim() || null) === incoming.poNumber &&
      existing.productName.trim() === incoming.productName &&
      existing.operationName.trim() === incoming.operationName &&
      qtyMatch &&
      existing.verificationMode === incoming.verificationMode;

    if (!same) {
      throw new ConflictException({
        code: 'REQUEST_PAYLOAD_MISMATCH',
        message: `Request ${existing.requestId} already exists with different payload`,
      });
    }
  }

  private toResponse(r: VendorDcRequest): VendorDcRequestResponse {
    return {
      requestId: r.requestId,
      status: r.status,
      verificationMode: r.verificationMode,
      vendorId: r.vendorId,
      vendorName: r.vendor?.name ?? '',
      rmScId: r.rmScId ?? null,
      scNumber: r.scNumber,
      poNumber: r.poNumber ?? null,
      productName: r.productName,
      operationName: r.operationName,
      quantity: Number(r.quantity),
      notes: r.notes ?? null,
      dcId: r.dcId ?? null,
      dcNumber: r.dcNumber ?? r.dc?.challanNumber ?? null,
      dcItemId: r.dcItemId ?? null,
      dcStatus: r.dc?.status ?? null,
      createdAt: r.createdAt.toISOString(),
      dcRaisedAt: r.dcRaisedAt ? r.dcRaisedAt.toISOString() : null,
      cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
    };
  }
}
