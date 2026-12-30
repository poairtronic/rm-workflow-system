import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Index,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { DeliveryChallan } from './delivery-challan.entity.js';
import { Product } from '../../inventory/entities/product.entity.js';
import { Bin } from '../../inventory/entities/bin.entity.js';
import { DcMovement } from './dc-movement.entity.js';
import { DcQcInspection } from './dc-qc-inspection.entity.js';

@Entity('delivery_challan_items')
@Index('IDX_dci_challan_id', ['challanId'])
@Index('IDX_dci_product_id', ['productId'])
@Index('IDX_dci_output_product_id', ['outputProductId'])
@Index('IDX_dci_bin_id', ['binId'])
@Index('IDX_dci_output_bin_id', ['outputBinId'])
@Index('IDX_dci_sc_id', ['scId'])
@Index('IDX_dci_process_id', ['processId'])
@Index('IDX_dci_return_target_bin_id', ['returnTargetBinId'])
@Index('IDX_dci_request_id', ['requestId'], { where: '"request_id" IS NOT NULL' })
export class DeliveryChallanItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'sc_id', type: 'uuid', nullable: true })
  scId?: string | null;

  @ManyToOne('SalesOrderComponent', { nullable: true })
  @JoinColumn({ name: 'sc_id', foreignKeyConstraintName: 'FK_dci_sc_id' })
  sc?: any;

  @Column({ name: 'process_id', type: 'uuid', nullable: true })
  processId?: string | null;

  @ManyToOne('ProductionProcess', { nullable: true })
  @JoinColumn({ name: 'process_id', foreignKeyConstraintName: 'FK_dci_process_id' })
  process?: any;

  @Column({ name: 'process_name', type: 'varchar', length: 255, nullable: true })
  processName?: string | null;

  @Column({ name: 'part_number', type: 'varchar', length: 100, nullable: true })
  partNumber?: string | null;

  @Column({ name: 'part_name', type: 'varchar', length: 255, nullable: true })
  partName?: string | null;

  @Column({ type: 'text', nullable: true })
  description?: string | null;

  @Column({ name: 'batch_number', type: 'varchar', length: 100, nullable: true })
  batchNumber?: string | null;

  @Column({ name: 'po_part_label', type: 'varchar', nullable: true })
  poPartLabel?: string | null;

  @Column({ name: 'is_extra_item', type: 'boolean', default: false })
  isExtraItem!: boolean;

  @Column({ name: 'merc_item_id', type: 'varchar', nullable: true })
  mercItemId?: string | null;

  @Column({ name: 'challan_id', type: 'uuid' })
  challanId: string;

  @ManyToOne(() => DeliveryChallan, (challan) => challan.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'challan_id' })
  challan: Relation<DeliveryChallan>;

  @Column({ name: 'product_id', type: 'uuid', nullable: true })
  productId?: string | null;

  @ManyToOne(() => Product, { nullable: true })
  @JoinColumn({ name: 'product_id' })
  product?: Product;

  @Column({ name: 'bin_id', type: 'uuid', nullable: true })
  binId?: string | null;

  @ManyToOne(() => Bin, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'bin_id' })
  bin?: Bin;

  // Type 2 Asymmetric Stock Conversion Fields
  @Column({ name: 'output_product_id', type: 'uuid', nullable: true })
  outputProductId?: string | null;

  @ManyToOne(() => Product, { nullable: true })
  @JoinColumn({ name: 'output_product_id' })
  outputProduct?: Product;

  @Column({ name: 'expected_output_quantity', type: 'numeric', precision: 12, scale: 3, nullable: true })
  expectedOutputQuantity?: number | null;

  @Column({ name: 'output_bin_id', type: 'uuid', nullable: true })
  outputBinId?: string | null;

  @ManyToOne(() => Bin, { nullable: true })
  @JoinColumn({ name: 'output_bin_id' })
  outputBin?: Bin;

  @Column({ name: 'quantity_dispatched', type: 'numeric', precision: 12, scale: 3 })
  quantityDispatched: number;

  @Column({ name: 'quantity_returned', type: 'numeric', precision: 12, scale: 3, default: 0 })
  quantityReturned: number;

  // Phase 23 Split-Accounting & QC Gate Fields
  @Column({ name: 'qc_pending_qty', type: 'numeric', precision: 12, scale: 3, default: 0 })
  qcPendingQty: number;

  @Column({ name: 'qc_passed_qty', type: 'numeric', precision: 12, scale: 3, default: 0 })
  qcPassedQty: number;

  @Column({ name: 'qc_rejected_qty', type: 'numeric', precision: 12, scale: 3, default: 0 })
  qcRejectedQty: number;

  @Column({ name: 'initial_expected_qty', type: 'numeric', precision: 12, scale: 3, nullable: true })
  initialExpectedQty?: number | null;

  @Column({ name: 'expected_return_qty', type: 'numeric', precision: 12, scale: 3, nullable: true })
  expectedReturnQty?: number | null;

  @Column({ name: 'actual_received_qty', type: 'numeric', precision: 12, scale: 3, default: 0 })
  actualReceivedQty: number;

  @Column({ name: 'return_target_bin_id', type: 'uuid', nullable: true })
  returnTargetBinId?: string | null;

  @Column({ name: 'request_id', type: 'uuid', nullable: true })
  requestId?: string | null;

  @Column({ name: 'admin_closed', type: 'boolean', default: false })
  adminClosed!: boolean;

  @Column({ name: 'admin_closed_qty', type: 'numeric', precision: 12, scale: 3, nullable: true })
  adminClosedQty?: number | null;

  @Column({ name: 'admin_closed_at', type: 'timestamptz', nullable: true })
  adminClosedAt?: Date | null;

  @Column({ name: 'admin_closed_by', type: 'uuid', nullable: true })
  adminClosedBy?: string | null;

  @Column({ name: 'admin_close_reason', type: 'text', nullable: true })
  adminCloseReason?: string | null;

  @ManyToOne(() => Bin, { nullable: true })
  @JoinColumn({ name: 'return_target_bin_id' })
  returnTargetBin?: Relation<Bin> | null;

  @OneToMany(() => DcMovement, (movement) => movement.challanItem)
  movements?: Relation<DcMovement[]>;

  @OneToMany(() => DcQcInspection, (qc) => qc.challanItem)
  qcInspections?: Relation<DcQcInspection[]>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
