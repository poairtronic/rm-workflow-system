import { api } from './api';

export interface ReworkScItem {
  id: string;
  scNumber: string;
  productName: string;
  targetQuantity: number;
  status: string;
  poNumber: string;
  customerName: string;
  createdAt: string;
}

export interface SC {
  id: string;
  scNumber: string;
  poId?: string;
  purchaseOrder?: { poNumber: string; poReceivedDate?: string | null; customer?: { id?: string; name?: string } };
  productName: string;
  description?: string;
  drawingNumber?: string;
  targetQuantity: number;
  status: string;
  rmRequest?: any;
  rmItems?: any[];
  completedAt?: string;
  createdAt?: string;
}

export interface RMRequest {
  id: string;
  scId: string;
  status: string;
  remarks?: string;
  items?: any[];
  salesOrderComponent?: SC;
}

export interface MaterialIssue {
  id: string;
  scId: string;
  issueNumber: string;
  issueType: string;
  remarks?: string;
  salesOrderComponent?: SC;
  items: any[];
  receipts?: any[];
  issuedBy?: any;
  createdAt: string;
}

export interface AccountingItem {
  rmItemId: string;
  material: string;
  grade: string;
  size: string;
  required: number;
  issued: number;
  unissued?: number;
  received: number;
  consumed: number;
  returned: number;
  pendingReturned: number;
  wip: number;
  unaccounted: number;
}

export interface ConsumptionLogEntry {
  id: string;
  rmItemId: string;
  material: string;
  consumedQuantity: number;
  unit: string;
  remarks?: string;
  recordedBy: string;
  recordedAt: string;
}

export interface IssueLogEntry {
  id: string;
  issueNumber: string;
  issueType: string;
  remarks?: string;
  issuedBy: string;
  createdAt: string;
  items: {
    id: string;
    rmItemId: string;
    productId?: string;
    productName?: string;
    material: string;
    quantityIssued: number;
    heatNumber?: string;
    batchNumber?: string;
  }[];
  totalQuantity: number;
}

export interface ReturnLogEntry {
  id: string;
  status: string;
  remarks?: string;
  returnedBy: string;
  confirmedBy?: string | null;
  createdAt: string;
  confirmedAt?: string | null;
  items: {
    id: string;
    rmItemId: string;
    material: string;
    quantityReturned: number;
  }[];
  totalQuantity: number;
}

export interface MaterialAccounting {
  scId: string;
  scNumber: string;
  status: string;
  productName?: string;
  targetQuantity?: number;
  poNumber?: string | null;
  totalRequired?: number;
  totalIssued?: number;
  totalUnissued?: number;
  isPartiallyIssued?: boolean;
  items: AccountingItem[];
  consumptions?: ConsumptionLogEntry[];
  issues?: IssueLogEntry[];
  returns?: ReturnLogEntry[];
}

export const workflowService = {
  // SC
  createSc: (data: { poNumber: string; scNumber: string; productName: string; targetQuantity?: number; description?: string }) =>
    api.post<SC>('/api/sc', data),
  getScList: (params?: { search?: string, status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.append('search', params.search);
    if (params?.status) qs.append('status', params.status);
    const qsStr = qs.toString();
    return api.get<SC[]>(`/api/sc${qsStr ? `?${qsStr}` : ''}`);
  },
  getScById: (id: string) => api.get<SC>(`/api/sc/${id}`),
  completeSc: (id: string, remarks?: string) => api.post<SC>(`/api/sc/${id}/complete`, { remarks }),
  closeSc: (id: string, remarks?: string) => api.post<SC>(`/api/sc/${id}/close`, { remarks }),

  // RM
  createDraftRm: (data: { poNumber: string; customerId?: string; customerName?: string; poReceivedDate?: string | null; scs: { scNumber: string; productName: string; targetQuantity?: number; items: { productId: string; partNumber?: string; partName?: string; spec: string; quantity: number; remarks?: string; }[] }[] }) =>
    api.post<any>('/api/rm/draft', data),
  getDraftRmByPo: (poId: string) => api.get<any[]>(`/api/rm/po/${poId}/draft`),
  updateDraftRm: (poId: string, data: any) => api.put<any>(`/api/rm/po/${poId}/draft`, data),
  submitDraftRmByPo: (poId: string) => api.post<any>(`/api/rm/po/${poId}/submit`, {}),
  getMine: () => api.get<any[]>('/api/rm/mine'),
  getStoresQueue: () => api.get<any[]>('/api/rm/stores/queue'),
  getNextPartNumber: () =>
    api.get<{ nextPartNumber: string; maxSequence: number }>('/api/rm/next-part-number'),
  deleteRm: (id: string) => api.delete<any>(`/api/rm/${id}`),
  deleteRmByPo: (poId: string) => api.delete<any>(`/api/rm/po/${poId}`),
  deleteRmItem: (id: string, itemId: string) => api.delete<any>(`/api/rm/${id}/items/${itemId}`),

  createRm: (scId: string, remarks?: string) => api.post<RMRequest>('/api/rm', { scId, remarks }),
  addRmItem: (rmId: string, item: { material: string; grade: string; size: string; quantity: number; remarks?: string }) =>
    api.post<any>(`/api/rm/${rmId}/items`, item),
  submitRm: (rmId: string, remarks?: string) => api.post<RMRequest>(`/api/rm/${rmId}/submit`, { remarks }),
  getRmList: (scId?: string) => api.get<RMRequest[]>(`/api/rm${scId ? `?scId=${scId}` : ''}`),
  getRmById: (id: string) => api.get<RMRequest>(`/api/rm/${id}`),
  reviewRm: (id: string, itemMappings: { rmItemId: string; productId: string }[], remarks?: string) =>
    api.post<any>(`/api/rm/${id}/review`, { itemMappings, remarks }),
  rejectRm: (id: string, remarks?: string) =>
    api.post<any>(`/api/rm/${id}/reject`, { remarks }),

  // Material Issue (Stores)
  createIssue: (
    scId: string,
    items: {
      rmItemId: string;
      binId?: string;
      quantityIssued: number;
      heatNumber?: string;
      batchNumber?: string;
      issuedProductId?: string;
      issuedProductName?: string;
      newRequiredQuantity?: number;
    }[],
    remarks?: string,
    additionalRequestId?: string
  ) =>
    api.post<MaterialIssue>('/api/material-issues', { scId, items, remarks, additionalRequestId }),
  getIssueList: (scId?: string) => api.get<MaterialIssue[]>(`/api/material-issues${scId ? `?scId=${scId}` : ''}`),

  // Production
  receiveMaterial: (materialIssueId: string, scId: string, items: { rmItemId: string; quantityReceived: number }[], remarks?: string) =>
    api.post<any>('/api/production/receipt', { materialIssueId, scId, items, remarks }),
  getReceipts: (scId?: string) =>
    api.get<any[]>(`/api/production/receipts${scId ? `?scId=${scId}` : ''}`),
  recordConsumption: (scId: string, rmItemId: string, quantityConsumed: number, remarks?: string) =>
    api.post<any>(`/api/production/consume`, { scId, rmItemId, quantityConsumed, remarks }),
  recordReturn: (scId: string, items: { rmItemId: string; quantityReturned: number }[], remarks?: string) =>
    api.post<any>('/api/production/return', { scId, items, remarks }),
  verifyReturn: (returnId: string, destinationBinId: string, remarks?: string) =>
    api.post<any>(`/api/production/return/${returnId}/verify`, { destinationBinId, remarks }),
  getAccounting: (scId: string) => api.get<MaterialAccounting>(`/api/production/accounting/${scId}`),
  getReturns: (status?: string) => api.get<any[]>(`/api/production/returns${status ? `?status=${status}` : ''}`),

  // Additional Request
  createAdditionalRequest: (scId: string, items: { rmItemId?: string; productId?: string; quantity: number, remarks?: string }[], reason?: string, remarks?: string) =>
    api.post<any>('/api/additional-requests', { scId, items, reason, remarks }),
  getAdditionalRequests: (scId?: string) =>
    api.get<any[]>(`/api/additional-requests${scId ? `?scId=${scId}` : ''}`),
  approveAdditionalRequest: (id: string) => api.post<any>(`/api/additional-requests/${id}/approve`, {}),
  rejectAdditionalRequest: (id: string) => api.post<any>(`/api/additional-requests/${id}/reject`, {}),

  // Files & Documents (Phase 14.3, 14.5)
  uploadFile: (formData: FormData) => api.upload<any>('/api/files', formData),
  getRmDocuments: (rmId: string) => api.get<any[]>(`/api/rm/${rmId}/documents`),
  attachRmDocument: (rmId: string, fileId: string, documentType?: string) =>
    api.post<any>(`/api/rm/${rmId}/documents`, { fileId, documentType }),
  detachRmDocument: (rmId: string, attachmentId: string) =>
    api.delete<any>(`/api/rm/${rmId}/documents/${attachmentId}`),
  getRmDocumentDownloadUrl: (rmId: string, attachmentId: string) =>
    api.get<{ url: string }>(`/api/rm/${rmId}/documents/${attachmentId}/download`),

  // PO Supporting Documents (Phase 14.5)
  getPoDocuments: (poId: string) => api.get<any[]>(`/api/po/${poId}/documents`),
  attachPoDocument: (poId: string, fileId: string, documentType?: string) =>
    api.post<any>(`/api/po/${poId}/documents`, { fileId, documentType }),
  detachPoDocument: (poId: string, attachmentId: string) =>
    api.delete<any>(`/api/po/${poId}/documents/${attachmentId}`),
  getPoDocumentDownloadUrl: (poId: string, attachmentId: string) =>
    api.get<{ url: string }>(`/api/po/${poId}/documents/${attachmentId}/download`),

  // SC Supporting Documents (Phase 14.5)
  getScDocuments: (scId: string) => api.get<any[]>(`/api/sc/${scId}/documents`),
  attachScDocument: (scId: string, fileId: string, documentType?: string) =>
    api.post<any>(`/api/sc/${scId}/documents`, { fileId, documentType }),
  detachScDocument: (scId: string, attachmentId: string) =>
    api.delete<any>(`/api/sc/${scId}/documents/${attachmentId}`),
  getScDocumentDownloadUrl: (scId: string, attachmentId: string) =>
    api.get<{ url: string }>(`/api/sc/${scId}/documents/${attachmentId}/download`),

  // Rework / QC (Phase 2 & 3)
  getReworkScList: () => api.get<ReworkScItem[]>('/api/rework/sc-list'),
};
