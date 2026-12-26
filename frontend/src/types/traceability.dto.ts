export type TraceabilityEventType = 
  | 'ORDER_CREATED' 
  | 'RM_REQUESTED' 
  | 'MATERIAL_ISSUED' 
  | 'DISPATCH_TYPE_1' 
  | 'DC_RETURNED' 
  | 'REWORK_DISPATCHED'
  | 'REWORK_RETURNED'
  | 'FINAL_INSPECTION';

export interface TraceabilityEvent {
  id: string;
  type: TraceabilityEventType;
  timestamp: string;
  actor: string;
  title: string;
  details: Record<string, string | number | boolean>;
}

export interface ScMasterData {
  scCode: string;
  poNumber: string;
  customerName: string;
  poReceivedDate?: string | null;
  nomenclature: string;
  drawingNumber: string;
  fulfillmentStatus: 'PENDING' | 'IN_PROGRESS' | 'PARTIAL' | 'COMPLETED' | 'CANCELLED';
}

export interface ReconciliationMetrics {
  totalIssuedKg: number;
  totalConsumedKg: number;
  totalReturnedUsableKg: number;
  totalScrapKg: number;
  varianceKg: number;
  isBalanced: boolean;
  uom?: string;
}

export interface ScChildItemDto {
  id: string;
  partNumber?: string;
  partName: string;
  material: string;
  materialType?: string;
  grade?: string;
  size?: string;
  quantity: number;
  weightUnit?: string;
  remarks?: string;
}

export interface ConsolidatedTraceabilityDto {
  masterData: ScMasterData;
  events: TraceabilityEvent[];
  reconciliation: ReconciliationMetrics;
  childItems?: ScChildItemDto[];
  rmRequests?: any[];
  reworkItems?: any[];
  dcMovements?: any[];
  deliveryChallans?: any[];
}
