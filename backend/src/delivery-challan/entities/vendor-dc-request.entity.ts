import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { Vendor } from '../../vendor/entities/vendor.entity.js';
import { SalesOrderComponent } from '../../sc/entities/sc.entity.js';
import { DeliveryChallan } from './delivery-challan.entity.js';
import { DeliveryChallanItem } from './delivery-challan-item.entity.js';

export enum VendorDcRequestStatus {
  PENDING = 'PENDING',
  DC_RAISED = 'DC_RAISED',
  CANCELLED = 'CANCELLED',
}

export enum VendorDcVerificationMode {
  SINGLE = 'SINGLE',
  DUAL = 'DUAL',
}

export enum VendorDcQcMode {
  RM = 'RM',
  BOTH = 'BOTH',
  PRODUCTION = 'PRODUCTION',
}

@Entity('vendor_dc_requests')
@Index('IDX_vendor_dc_requests_status', ['status'])
@Index('IDX_vendor_dc_requests_vendor_id', ['vendorId'])
@Index('IDX_vendor_dc_requests_dc_id', ['dcId'], { where: '"dc_id" IS NOT NULL' })
export class VendorDcRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'request_id', type: 'uuid', unique: true })
  requestId: string;

  @Column({
    type: 'varchar',
    length: 24,
    default: VendorDcRequestStatus.PENDING,
  })
  status: VendorDcRequestStatus;

  @Column({
    name: 'verification_mode',
    type: 'varchar',
    length: 16,
    default: VendorDcVerificationMode.SINGLE,
  })
  verificationMode: VendorDcVerificationMode;

  @Column({ name: 'qc_mode', type: 'varchar', length: 16, nullable: true })
  qcMode?: VendorDcQcMode | null;

  @Column({ name: 'rm_verdict_passed_qty', type: 'numeric', precision: 12, scale: 3, nullable: true })
  rmVerdictPassedQty?: number | null;

  @Column({ name: 'rm_verdict_rejected_qty', type: 'numeric', precision: 12, scale: 3, nullable: true })
  rmVerdictRejectedQty?: number | null;

  @Column({ name: 'rm_verdict_remarks', type: 'text', nullable: true })
  rmVerdictRemarks?: string | null;

  @Column({ name: 'rm_verdict_recorded_at', type: 'timestamptz', nullable: true })
  rmVerdictRecordedAt?: Date | null;

  @Column({ name: 'vendor_id', type: 'uuid' })
  vendorId: string;

  @ManyToOne(() => Vendor, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'vendor_id' })
  vendor?: Relation<Vendor>;

  @Column({ name: 'rm_sc_id', type: 'uuid', nullable: true })
  rmScId?: string | null;

  @ManyToOne(() => SalesOrderComponent, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'rm_sc_id' })
  rmSc?: Relation<SalesOrderComponent> | null;

  @Column({ name: 'sc_number', type: 'varchar', length: 100 })
  scNumber: string;

  @Column({ name: 'po_number', type: 'varchar', length: 100, nullable: true })
  poNumber?: string | null;

  @Column({ name: 'product_name', type: 'varchar', length: 255 })
  productName: string;

  @Column({ name: 'operation_name', type: 'varchar', length: 255 })
  operationName: string;

  @Column({ type: 'numeric', precision: 12, scale: 3 })
  quantity: number;

  @Column({ type: 'text', nullable: true })
  notes?: string | null;

  @Column({ name: 'dc_id', type: 'uuid', nullable: true })
  dcId?: string | null;

  @ManyToOne(() => DeliveryChallan, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'dc_id' })
  dc?: Relation<DeliveryChallan> | null;

  @Column({ name: 'dc_item_id', type: 'uuid', nullable: true })
  dcItemId?: string | null;

  @ManyToOne(() => DeliveryChallanItem, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'dc_item_id' })
  dcItem?: Relation<DeliveryChallanItem> | null;

  @Column({ name: 'dc_number', type: 'varchar', length: 50, nullable: true })
  dcNumber?: string | null;

  @Column({ name: 'dc_raised_at', type: 'timestamptz', nullable: true })
  dcRaisedAt?: Date | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt?: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
