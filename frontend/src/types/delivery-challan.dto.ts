export type DcType =
  | 'PRODUCTION_PROCESS_OUTWARD'
  | 'GENERAL_INVENTORY_OUTWARD'
  | 'SPL_PROCESS'
  | 'PRODUCTION_OUTWARD'
  | 'RETURN_INWARD'
  | 'SCRAP_DISPATCH'
  | 'VENDOR_TRANSFER'
  | 'GENERAL_OUTWARD'
  | string;

export interface CreateDeliveryChallanItemDto {
  productId?: string;
  binId?: string;
  materialCode?: string;
  sourceBinId?: string;
  batchNumber?: string;
  quantity?: number;
  quantityDispatched?: number;
  outputProductId?: string;
  expectedOutputQuantity?: number;
  outputBinId?: string;
  uom?: string;
  description?: string;
}

export interface CreateDeliveryChallanDto {
  type: DcType;
  scId?: string;
  scCode?: string;
  poNumber?: string;
  layoutNumber?: string;
  mercIndentId?: string;
  mercIndentNumber?: string;
  processId?: string;
  vendorId?: string;
  dispatchDate?: string;
  expectedReturnDate?: string; // ISO format
  destinationEntity?: string;
  purpose?: string;
  notes?: string;
  items: CreateDeliveryChallanItemDto[];
}

export interface DcReworkItemDto {
  id: string;
  sourceDcId: string;
  sourceDcNumber: string;
  sourceDcItemId?: string | null;
  requestId?: string | null;
  qcMode?: 'RM' | 'BOTH' | 'PRODUCTION' | null;
  dcType: string;
  scId?: string | null;
  scNumber?: string | null;
  poId?: string | null;
  poNumber?: string | null;
  productId: string;
  productName: string;
  partNumber?: string | null;
  uom: string;
  originalVendorId: string;
  originalVendorName: string;
  suggestedVendorId?: string | null;
  suggestedVendorName?: string | null;
  rejectedQty: number;
  qcRemarks?: string | null;
  reworkStatus: 'PENDING_ACK' | 'MARKED_OKAY' | 'RE_DISPATCHED' | 'CLOSED_NO_REWORK';
  reworkDcId?: string | null;
  reworkDcNumber?: string | null;
  closureReason?: string | null;
  closedAt?: string | null;
  closedById?: string | null;
  closedBy?: { id: string; name?: string | null; email?: string | null } | null;
  createdAt: string;
  updatedAt: string;
  sourceDc?: any;
  sc?: any;
  po?: any;
  product?: any;
  originalVendor?: any;
  reworkDc?: any;
}

export interface DeliveryChallanLineItemDto extends CreateDeliveryChallanItemDto {
  id: string;
  quantityDispatched?: number;
  quantityReturned?: number;
  qcPendingQty?: number;
  qcPassedQty?: number;
  qcRejectedQty?: number;
  initialExpectedQty?: number;
  expectedReturnQty?: number;
  actualReceivedQty?: number;
  returnTargetBinId?: string;
  returnTargetBin?: any;
  product?: any;
  bin?: any;
  sc?: any;
  process?: any;
  partNumber?: string | null;
  partName?: string | null;
  poPartLabel?: string | null;
  isExtraItem?: boolean;
  mercItemId?: string | null;
  requestId?: string | null;
  qcMode?: 'RM' | 'BOTH' | 'PRODUCTION' | null;
  verificationMode?: 'SINGLE' | 'DUAL' | null;
}

export interface DeliveryChallanDto {
  id: string;
  dcNumber: string;
  challanNumber?: string;
  status: 'OPEN' | 'DISPATCHED' | 'PARTIALLY_RETURNED' | 'RETURNED' | 'CLOSED' | 'DRAFT' | string;
  type: DcType;
  scId?: string;
  scCode?: string;
  poNumber?: string;
  layoutNumber?: string;
  mercIndentId?: string;
  mercIndentNumber?: string;
  processId?: string;
  vendorId?: string;
  vendorName?: string;
  vendor?: { id: string; name: string; code?: string };
  destinationEntity?: string;
  purpose?: string;
  notes?: string;
  processName?: string;
  issueDate?: string;
  dispatchDate?: string;
  expectedReturnDate?: string;
  actualReturnDate?: string;
  items: DeliveryChallanLineItemDto[];
  reworkItems?: DcReworkItemDto[];
  qcInspections?: any[];
  totalGrossWeight?: number;
  cryptographicHash?: string;
}

export interface DcLifecycleReworkEntry {
  id: string;
  status: 'PENDING_ACK' | 'MARKED_OKAY' | 'RE_DISPATCHED';
  rejectedQty: number;
  uom: string;
  isSameVendor: boolean;
  vendorName: string;
  reworkDcNumber?: string | null;
  dispatchDate?: string | null;
  actualReturnDate?: string | null;
  qcRemarks?: string | null;
  summary: string;
}

export interface DcComprehensiveLifecycleItemDto {
  id: string;
  rowId: string;
  challanId: string;
  challanNumber: string;
  type: DcType;
  typeLabel: string;
  vendorId: string;
  vendorName: string;
  vendorCode: string;
  partNumber: string;
  partName: string;
  productName: string;
  productCode: string;
  uom: string;
  scNumber: string;
  processName: string;

  // Dates & Delivery SLA
  dispatchDate: string | null;
  dispatchDateFormatted: string;
  expectedReturnDate: string | null;
  expectedReturnDateFormatted: string;
  actualReturnDate: string | null;
  actualReturnDateFormatted: string;
  estimatedDays: number | null;
  actualDays: number | null;
  deliveryTurnaround: string;
  isOnTime: boolean;

  // Quantities & Variation
  quantityDispatched: number;
  initialExpectedQty: number;
  revisedExpectedQty: number;
  expectedVariation: number;
  hasVariation: boolean;
  actualReceivedQty: number;
  unreceivedBalance: number;
  isFullyReceived: boolean;

  // QC & Rework
  qcPendingQty: number;
  qcPassedQty: number;
  qcRejectedQty: number;
  reworkEntries: DcLifecycleReworkEntry[];
  reworkSummary: string;

  status: string;
  notes: string;
}

export interface DcLifecycleReportResponse {
  items: DcComprehensiveLifecycleItemDto[];
  kpis: {
    totalChallans: number;
    totalDispatchedUnits: number;
    totalReceivedUnits: number;
    totalVariationUnits: number;
    totalQcPendingUnits: number;
    totalReworkUnits: number;
    onTimeRate: number;
    totalReceiptsCount: number;
    onTimeReceiptCount: number;
  };
}

export interface BlockingDcInfo {
  dcId: string;
  dcNumber: string;
  pendingQty: number;
}

export interface DcProductLockInfo {
  cap?: number | null;
  capQty?: number | null;
  baseline: number | null;
  outstanding: number;
  available: number;
  blockingDcs: BlockingDcInfo[];
}

export interface ProductLockConflict {
  dcType: string;
  scNumber: string | null;
  poNumber: string | null;
  productLabel: string;
  requestedQty: number;
  availableQty: number;
  pendingQty: number;
  capQty?: number | null;
  blockingDcs: BlockingDcInfo[];
}

export interface MercPoLineItem {
  mercItemId: string;
  itemType: 'RAW_MATERIAL' | 'BROUGHT_OUT';
  name: string;
  material: string | null;
  shape: string | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  diameterMm: number | null;
  quantityRequired: number;
  unit: string | null;
  vendorName: string | null;
  source: string | null;
  poPartLabel: string; // "PO123 - BASE PLATE"
  lock?: DcProductLockInfo;
}

export interface AvailableStockProduct {
  productId: string;
  productName: string;
  totalStock: number;
}

export interface MercPoItemsResponse {
  poNumber: string;
  indentNumber: string;
  customerName: string | null;
  layoutNumber: string | null;
  mercIndentId: string;
  lineItems: MercPoLineItem[];
  availableStockProducts: AvailableStockProduct[];
}

export interface SplDcItem {
  poPartLabel: string;
  mercItemId?: string;
  partNo: string;
  poNumber?: string;
  dispatchedQty: number;
  batchNo?: string;
  description?: string;
  isExtraItem?: boolean;
  productId?: string;
  itemType?: 'RAW_MATERIAL' | 'BROUGHT_OUT';
  lock?: DcProductLockInfo;
  isSelected?: boolean;
}

export interface SplDispatchGroup {
  processName: string;
  targetProcess?: string;
  items: SplDcItem[];
}

export interface CreateSplDcPayload {
  vendorId: string;
  poNumber: string;
  layoutNumber?: string;
  mercIndentId?: string;
  mercIndentNumber?: string;
  expectedReturnDate?: string;
  remarks?: string;
  dispatchGroups: SplDispatchGroup[];
}

export interface SplDcSummary {
  id: string;
  dcNumber: string;
  dcType: string;
  status: string;
  poNumber: string;
  layoutNumber?: string;
  vendorName: string;
  itemCount: number;
  totalQuantity: number;
  createdAt: string;
  expectedReturnDate?: string;
}

