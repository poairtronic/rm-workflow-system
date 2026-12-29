import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { VendorDcRequest } from './vendor-dc-request.entity.js';
import { DeliveryChallan } from './delivery-challan.entity.js';
import { DeliveryChallanItem } from './delivery-challan-item.entity.js';

@Entity('vendor_dc_qc_verdicts')
@Index('IDX_vendor_dc_qc_verdicts_request_id', ['requestId'])
export class VendorDcQcVerdict {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'verdict_id', type: 'uuid', unique: true })
  verdictId: string;

  @Column({ name: 'request_id', type: 'uuid' })
  requestId: string;

  @ManyToOne(() => VendorDcRequest, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'request_id', referencedColumnName: 'requestId' })
  request?: Relation<VendorDcRequest>;

  @Column({ name: 'challan_id', type: 'uuid', nullable: true })
  challanId?: string | null;

  @ManyToOne(() => DeliveryChallan, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'challan_id' })
  challan?: Relation<DeliveryChallan> | null;

  @Column({ name: 'challan_item_id', type: 'uuid', nullable: true })
  challanItemId?: string | null;

  @ManyToOne(() => DeliveryChallanItem, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'challan_item_id' })
  challanItem?: Relation<DeliveryChallanItem> | null;

  @Column({ name: 'passed_qty', type: 'numeric', precision: 12, scale: 3 })
  passedQty: number;

  @Column({ name: 'rejected_qty', type: 'numeric', precision: 12, scale: 3 })
  rejectedQty: number;

  @Column({ type: 'text', nullable: true })
  remarks?: string | null;

  @Column({ name: 'result_qc_pending_qty', type: 'numeric', precision: 12, scale: 3 })
  resultQcPendingQty: number;

  @Column({ name: 'result_qc_passed_qty', type: 'numeric', precision: 12, scale: 3 })
  resultQcPassedQty: number;

  @Column({ name: 'result_qc_rejected_qty', type: 'numeric', precision: 12, scale: 3 })
  resultQcRejectedQty: number;

  @Column({ name: 'result_dc_status', type: 'varchar', length: 30 })
  resultDcStatus: string;

  @Column({ name: 'qc_mode', type: 'varchar', length: 16, nullable: true })
  qcMode?: string | null;

  @Column({ name: 'action', type: 'varchar', length: 24, nullable: true })
  action?: string | null;

  @Column({ name: 'is_final', type: 'boolean', nullable: true })
  isFinal?: boolean | null;

  @Column({ name: 'rework_ref', type: 'uuid', nullable: true })
  reworkRef?: string | null;

  @Column({ name: 'parent_rework_ref', type: 'uuid', nullable: true })
  parentReworkRef?: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
