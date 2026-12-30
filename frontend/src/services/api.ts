import { APP_CONFIG } from '../app/config';
import { toast } from 'react-hot-toast';
import { extractErrorMessage } from '../utils/extractErrorMessage';

export { extractErrorMessage };

class ApiClient {
  private baseUrl: string;

  private refreshPromise: Promise<string | null> | null = null;
  private proactiveTimer: ReturnType<typeof setTimeout> | null = null;
  private authChannel: BroadcastChannel | null = null;
  private authReady = false;
  private authReadyPromise: Promise<void> = Promise.resolve();
  private resolveAuthReady: (() => void) | null = null;
  private unauthorizedDispatched = false;

  constructor() {
    this.baseUrl = APP_CONFIG.apiBaseUrl;
    if (typeof BroadcastChannel !== 'undefined') {
      this.authChannel = new BroadcastChannel('rm_auth_sync');
      this.authChannel.onmessage = (event) => {
        if (event.data?.type === 'TOKEN_REFRESHED' && event.data?.accessToken) {
          localStorage.setItem('rm_access_token', event.data.accessToken);
          if (event.data.refreshToken) {
            localStorage.setItem('rm_refresh_token', event.data.refreshToken);
          }
          this.unauthorizedDispatched = false;
          this.scheduleProactiveRefresh(event.data.accessToken);
        } else if (event.data?.type === 'AUTH_LOGOUT') {
          this.clearProactiveRefresh();
        }
      };
    }
    const existing = localStorage.getItem('rm_access_token');
    if (existing) {
      this.scheduleProactiveRefresh(existing);
    }
  }

  setAuthReady(ready: boolean) {
    if (!ready) {
      if (!this.resolveAuthReady) {
        this.authReadyPromise = new Promise<void>((resolve) => {
          this.resolveAuthReady = resolve;
        });
      }
      this.authReady = false;
    } else {
      this.authReady = true;
      if (this.resolveAuthReady) {
        this.resolveAuthReady();
        this.resolveAuthReady = null;
      }
      this.authReadyPromise = Promise.resolve();
    }
  }

  private decodeJwtExpMs(token: string): number | null {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const payload = JSON.parse(atob(base64));
      return typeof payload?.exp === 'number' ? payload.exp * 1000 : null;
    } catch {
      return null;
    }
  }

  private isTokenExpiringSoon(token: string, thresholdMs = 60_000): boolean {
    const expMs = this.decodeJwtExpMs(token);
    if (!expMs) return false;
    return expMs - Date.now() <= thresholdMs;
  }

  clearProactiveRefresh() {
    if (this.proactiveTimer) {
      clearTimeout(this.proactiveTimer);
      this.proactiveTimer = null;
    }
  }

  scheduleProactiveRefresh(token: string) {
    this.clearProactiveRefresh();
    const expMs = this.decodeJwtExpMs(token);
    if (!expMs) return;
    const delayMs = Math.max(0, expMs - Date.now() - 60_000);
    if (delayMs > 0 && delayMs < 2_147_483_647) {
      this.proactiveTimer = setTimeout(() => {
        if (localStorage.getItem('rm_access_token')) {
          this.refreshAccessToken(token).catch(() => {});
        }
      }, delayMs);
    }
  }

  private clearAuthStorageAndNotifyOnce() {
    this.clearProactiveRefresh();
    localStorage.removeItem('rm_access_token');
    localStorage.removeItem('rm_refresh_token');
    if (!this.unauthorizedDispatched) {
      this.unauthorizedDispatched = true;
      this.authChannel?.postMessage({ type: 'AUTH_LOGOUT' });
      window.dispatchEvent(new Event('auth:unauthorized'));
      setTimeout(() => {
        this.unauthorizedDispatched = false;
      }, 3000);
    }
  }

  private getHeaders(): HeadersInit {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const token = localStorage.getItem('rm_access_token');
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }

  private isAuthRoute(endpoint: string): boolean {
    return (
      endpoint.includes('/auth/login') ||
      endpoint.includes('/auth/refresh') ||
      endpoint.includes('/auth/logout') ||
      endpoint.includes('/auth/forgot-password') ||
      endpoint.includes('/auth/verify-reset-token') ||
      endpoint.includes('/auth/reset-password')
    );
  }

  private async executeRefreshRequest(failedToken?: string | null): Promise<string | null> {
    const currentAccess = localStorage.getItem('rm_access_token');
    // Another tab already refreshed the access token while we waited for the lock
    if (failedToken && currentAccess && currentAccess !== failedToken && !this.isTokenExpiringSoon(currentAccess, 15_000)) {
      return currentAccess;
    }

    const storedRefreshToken = localStorage.getItem('rm_refresh_token');
    try {
      const response = await fetch(`${this.baseUrl}/api/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(storedRefreshToken ? { refreshToken: storedRefreshToken } : {}),
      });

      if (!response.ok) {
        return null;
      }

      const data = await response.json();
      if (data?.accessToken) {
        localStorage.setItem('rm_access_token', data.accessToken);
        if (data.refreshToken) {
          localStorage.setItem('rm_refresh_token', data.refreshToken);
        }
        this.unauthorizedDispatched = false;
        this.scheduleProactiveRefresh(data.accessToken);
        this.authChannel?.postMessage({
          type: 'TOKEN_REFRESHED',
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
        });
        return data.accessToken;
      }
      return null;
    } catch {
      return null;
    }
  }

  private refreshAccessToken(failedToken?: string | null): Promise<string | null> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    const runWithCrossTabLock = async (): Promise<string | null> => {
      if (typeof navigator !== 'undefined' && navigator.locks?.request) {
        return navigator.locks.request('rm_auth_refresh', async () => {
          return this.executeRefreshRequest(failedToken);
        });
      }
      return this.executeRefreshRequest(failedToken);
    };

    this.refreshPromise = runWithCrossTabLock().finally(() => {
      this.refreshPromise = null;
    });

    return this.refreshPromise;
  }

  private async handleError(response: Response, endpoint: string, method: string, silent = false): Promise<never> {
    if (response.status === 401 && !this.isAuthRoute(endpoint)) {
      window.dispatchEvent(new Event('auth:unauthorized'));
    }
    
    let errorMsg = `${method} ${endpoint} failed: ${response.status} ${response.statusText}`;
    let errorJson: any = null;
    try {
      errorJson = await response.json();
      errorMsg = extractErrorMessage({ response: { data: errorJson } }, errorMsg);
    } catch {}

    // Global toast for errors, skip 401 as it's handled by AuthContext, and skip if silent
    if (!silent) {
      if (response.status === 429) {
        toast.error('Too many requests. Please wait a moment.', { id: 'rate-limit-error' });
      } else if (
        response.status === 409 &&
        (errorJson?.code === 'DC_PRODUCT_LOCKED' || errorJson?.error?.code === 'DC_PRODUCT_LOCKED')
      ) {
        // Suppress generic toast so that DcLockModal presents the rich modal without double-alerting
      } else if (response.status !== 401) {
        toast.error(errorMsg);
      }
    }

    const err: any = new Error(errorMsg);
    err.response = { status: response.status, data: errorJson };
    err.status = response.status;
    err.data = errorJson;
    throw err;
  }

  private async parseResponseBody<T>(response: Response): Promise<T> {
    const text = await response.text();
    if (!text || !text.trim()) {
      return null as any;
    }
    try {
      return JSON.parse(text);
    } catch {
      return text as any;
    }
  }

  private async safeFetch(url: string, options: RequestInit & { silent?: boolean }): Promise<Response> {
    const method = (options.method || 'GET').toUpperCase();
    const maxAttempts = method === 'GET' ? 2 : 1; // Retry idempotent GET once on Render cold-start network error/timeout

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await fetch(url, { ...options, credentials: 'include' });
      } catch (err: any) {
        const isConnError =
          err?.name === 'TypeError' ||
          err?.name === 'AbortError' ||
          err?.message?.includes('fetch') ||
          err?.message?.includes('Failed to fetch') ||
          err?.message?.includes('NetworkError');

        if (attempt < maxAttempts && isConnError) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }

        const msg = isConnError
          ? 'Cannot connect to backend server. Please verify the API is running.'
          : (err?.message || 'Network request failed');
        if (!options?.silent) {
          toast.error(msg, { id: 'network-connection-refused' });
        }
        throw new Error(msg);
      }
    }
    throw new Error('Network request failed');
  }

  private async requestWithRetry<T>(
    endpoint: string,
    options: RequestInit & { silent?: boolean },
    responseType: 'json' | 'blob' = 'json',
    _retry = false,
  ): Promise<T> {
    const isAuthEndpoint = this.isAuthRoute(endpoint) || endpoint.includes('/auth/me');
    if (!this.authReady && !isAuthEndpoint) {
      await this.authReadyPromise;
    }

    // Proactive refresh ~60s before access token expiry
    if (!_retry && !this.isAuthRoute(endpoint)) {
      const currentToken = localStorage.getItem('rm_access_token');
      if (currentToken && this.isTokenExpiringSoon(currentToken, 60_000)) {
        const refreshed = await this.refreshAccessToken(currentToken);
        if (refreshed) {
          options = {
            ...options,
            headers: {
              ...(options.headers as Record<string, string>),
              Authorization: `Bearer ${refreshed}`,
            },
          };
        }
      }
    }

    const usedToken = (options.headers as Record<string, string>)?.Authorization?.replace(/^Bearer\s+/i, '') || null;
    const response = await this.safeFetch(`${this.baseUrl}${endpoint}`, options);

    if (response.status === 401 && !_retry && !this.isAuthRoute(endpoint)) {
      const newToken = await this.refreshAccessToken(usedToken);

      if (newToken) {
        const retryHeaders: HeadersInit = {
          ...(options.headers as Record<string, string>),
          Authorization: `Bearer ${newToken}`,
        };
        return this.requestWithRetry<T>(
          endpoint,
          { ...options, headers: retryHeaders },
          responseType,
          true,
        );
      } else {
        this.clearAuthStorageAndNotifyOnce();
        const err: any = new Error('Session expired');
        err.status = 401;
        err.response = { status: 401, data: { code: 'REFRESH_INVALID' } };
        throw err;
      }
    }

    if (!response.ok) {
      await this.handleError(response, endpoint, options.method || 'GET', options.silent);
    }

    if (responseType === 'blob') {
      return (await response.blob()) as any;
    }
    return this.parseResponseBody<T>(response);
  }

  async get<T>(endpoint: string, responseType: 'json' | 'blob' = 'json', silent = false): Promise<T> {
    return this.requestWithRetry<T>(endpoint, { method: 'GET', headers: this.getHeaders(), silent }, responseType);
  }

  async post<T>(endpoint: string, body?: any): Promise<T> {
    return this.requestWithRetry<T>(endpoint, {
      method: 'POST',
      headers: this.getHeaders(),
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async put<T>(endpoint: string, body?: any): Promise<T> {
    return this.requestWithRetry<T>(endpoint, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async patch<T>(endpoint: string, body?: any): Promise<T> {
    return this.requestWithRetry<T>(endpoint, {
      method: 'PATCH',
      headers: this.getHeaders(),
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async delete<T>(endpoint: string): Promise<T> {
    return this.requestWithRetry<T>(endpoint, {
      method: 'DELETE',
      headers: this.getHeaders(),
    });
  }

  async upload<T>(endpoint: string, formData: FormData): Promise<T> {
    const headers: Record<string, string> = {};
    const token = localStorage.getItem('rm_access_token');
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return this.requestWithRetry<T>(endpoint, {
      method: 'POST',
      headers,
      body: formData,
    });
  }
}

export const api = new ApiClient();

export function unwrapList(response: any): any[] {
  if (Array.isArray(response)) return response;
  if (response && Array.isArray(response.data)) return response.data;
  if (response && Array.isArray(response.items)) return response.items;
  return [];
}

import type { SweepStatus, InventoryMslStatusResponseDto } from '../types/msl.dto';

export const mslApi = {
  getMslSweepStatus: () => api.get<SweepStatus>('/api/inventory/msl/sweep-status'),
  getInventoryMslStatus: () => api.get<InventoryMslStatusResponseDto>('/api/traceability/analytics/inventory-msl-status'),
  generateEmergencyPO: (payload: any) => api.post<{ success: boolean; message: string }>('/api/po/emergency', payload),
};

import type { ProductionProcessDto, CreateProductionProcessDto, UpdateProductionProcessDto, VendorDto } from '../types/process-master.dto';

export const authApi = {
  login: async (data: any) => {
    const res = await api.post<{ accessToken: string; refreshToken: string; user: any }>('/api/auth/login', {
      email: data.employeeId || data.username || data.email,
      password: data.password,
    });
    return { token: res.accessToken, refreshToken: res.refreshToken, user: res.user };
  },
  refresh: async (refreshToken: string) => {
    return api.post<{ accessToken: string; refreshToken: string; user: any }>('/api/auth/refresh', {
      refreshToken,
    });
  },
  logout: async (refreshToken?: string) => {
    return api.post<{ success: boolean; message: string }>('/api/auth/logout', {
      refreshToken,
    });
  },
  getMe: () => api.get<{ status: string; user: any }>('/api/auth/me'),
  changePassword: (data: { currentPassword: string; newPassword: string }) =>
    api.post<{ success: boolean; message: string }>('/api/auth/change-password', data),
  forgotPassword: (email: string) =>
    api.post<{ success: boolean; message: string }>('/api/auth/forgot-password', { email }),
  verifyResetToken: (token: string) =>
    api.get<{ valid: boolean; email?: string; message?: string }>(
      `/api/auth/verify-reset-token?token=${encodeURIComponent(token)}`,
    ),
  resetPassword: (data: { token: string; newPassword: string }) =>
    api.post<{ success: boolean; message: string }>('/api/auth/reset-password', data),
};

export const productionProcessApi = {
  getAll: async () => {
    const [data, slas] = await Promise.all([
      api.get<any[]>('/api/production-processes'),
      api.get<any[]>('/api/vendors/slas').catch(() => []) // fallback
    ]);
    
    // Group vendors by processId
    const vendorMap = new Map<string, Set<string>>();
    for (const sla of slas) {
      if (!vendorMap.has(sla.processId)) vendorMap.set(sla.processId, new Set());
      vendorMap.get(sla.processId)!.add(sla.vendorId);
    }

    return data.map(p => ({
      id: p.id,
      sequenceId: p.sequenceNumber?.toString() || '',
      nomenclature: p.name || '',
      internalCode: p.code || '',
      description: p.description || '',
      baseUom: 'NOS', // missing in backend
      isActive: p.isActive ?? true,
      expectedCycleTimeMs: 0,
      costCenter: '',
      qcCheckpoints: [],
      linkedVendorIds: Array.from(vendorMap.get(p.id) || []), // REAL data from SLAs!
    })) as ProductionProcessDto[];
  },
  getById: (id: string) => api.get<ProductionProcessDto>(`/api/production-processes/${id}`),
  create: (data: CreateProductionProcessDto) => {
    const backendData = {
      code: data.internalCode,
      name: data.nomenclature,
      sequenceNumber: parseInt(data.sequenceId, 10),
      description: data.description,
      isActive: true,
    };
    return api.post<ProductionProcessDto>('/api/production-processes', backendData);
  },
  update: (id: string, data: UpdateProductionProcessDto) => {
    const backendData = {
      ...(data.internalCode && { code: data.internalCode }),
      ...(data.nomenclature && { name: data.nomenclature }),
      ...(data.sequenceId && { sequenceNumber: parseInt(data.sequenceId, 10) }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.isActive !== undefined && { isActive: data.isActive }),
    };
    return api.patch<ProductionProcessDto>(`/api/production-processes/${id}`, backendData);
  },
  delete: (id: string) =>
    api.delete<{ success: boolean; message: string }>(`/api/production-processes/${id}`),
  getVendors: async () => {
    const vendors = await api.get<any[]>('/api/vendors?isActive=true');
    return vendors.map(v => ({
      id: v.id,
      vendorName: v.name,
      code: v.code,
      isApproved: v.isActive
    })) as VendorDto[];
  },
};

import type {
  VendorSlaDto,
  CreateVendorSlaDto,
  SlaOverrideDto,
  VendorComplianceResult,
  VendorComparisonResult,
  VendorSlaOverrideItem,
} from '../types/vendor-sla.dto';

export const vendorSlaApi = {
  getAll: async () => {
    const raw = await api.get<any>('/api/vendors/slas');
    const slas = unwrapList(raw);
    return slas.map(sla => ({
      id: sla.id,
      vendorName: sla.vendor?.name || sla.vendorName || (sla.vendorId ? `Vendor ${sla.vendorId.slice(0, 8)}` : 'Unknown Vendor'),
      vendorId: sla.vendorId,
      processName: sla.process?.name || sla.processName || (sla.processId ? `Process ${sla.processId.slice(0, 8)}` : 'Standard Process'),
      processId: sla.processId,
      standardTatDays: sla.slaDays ?? sla.standardTatDays ?? 5,
      leadTimeMultiplier: Number(sla.leadTimeMultiplier) || 1.0,
      toleranceBufferDays: sla.toleranceBufferDays ?? 1,
      isActive: sla.isActive !== undefined ? sla.isActive : true,
      alert24h: sla.alert24h,
      alert48h: sla.alert48h,
      alert72h: sla.alert72h,
      emailAlertsEnabled: sla.emailAlertsEnabled,
      smsAlertsEnabled: sla.smsAlertsEnabled,
    })) as VendorSlaDto[];
  },
  create: async (data: CreateVendorSlaDto) => {
    const backendPayload = {
      processId: data.processId,
      slaDays: data.standardTatDays,
      effectiveDate: new Date().toISOString(),
      isActive: true,
      leadTimeMultiplier: data.leadTimeMultiplier || 1.0,
      toleranceBufferDays: data.toleranceBufferDays || 1,
      alert24h: data.alert24h !== undefined ? data.alert24h : true,
      alert48h: !!data.alert48h,
      alert72h: !!data.alert72h,
      emailAlertsEnabled: data.emailAlertsEnabled !== undefined ? data.emailAlertsEnabled : true,
      smsAlertsEnabled: !!data.smsAlertsEnabled,
    };
    const sla = await api.post<any>(`/api/vendors/${data.vendorId}/slas`, backendPayload);
    return {
      id: sla.id,
      vendorName: sla.vendor?.name || sla.vendorName || (sla.vendorId ? `Vendor ${sla.vendorId.slice(0, 8)}` : 'Unknown Vendor'),
      vendorId: sla.vendorId,
      processName: sla.process?.name || sla.processName || (sla.processId ? `Process ${sla.processId.slice(0, 8)}` : 'Standard Process'),
      processId: sla.processId,
      standardTatDays: sla.slaDays ?? sla.standardTatDays ?? 5,
      leadTimeMultiplier: Number(sla.leadTimeMultiplier) || 1.0,
      toleranceBufferDays: sla.toleranceBufferDays ?? 1,
      isActive: sla.isActive,
      alert24h: sla.alert24h,
      alert48h: sla.alert48h,
      alert72h: sla.alert72h,
      emailAlertsEnabled: sla.emailAlertsEnabled,
      smsAlertsEnabled: sla.smsAlertsEnabled,
    } as VendorSlaDto;
  },
  updateSla: async (slaId: string, data: Partial<CreateVendorSlaDto & { isActive: boolean }>) => {
    const payload: any = {};
    if (data.standardTatDays !== undefined) payload.slaDays = data.standardTatDays;
    if (data.leadTimeMultiplier !== undefined) payload.leadTimeMultiplier = data.leadTimeMultiplier;
    if (data.toleranceBufferDays !== undefined) payload.toleranceBufferDays = data.toleranceBufferDays;
    if (data.isActive !== undefined) payload.isActive = data.isActive;
    return api.patch<any>(`/api/vendors/slas/${slaId}`, payload);
  },
  deleteSla: (slaId: string) =>
    api.delete<{ success: boolean; message: string }>(`/api/vendors/slas/${slaId}`),
  cleanupDuplicates: () =>
    api.post<{ removedCount: number; keptCount: number; message: string }>('/api/vendors/slas/cleanup-duplicates'),
  overrideSla: (slaId: string, data: SlaOverrideDto) =>
    api.post<VendorSlaOverrideItem>(`/api/vendors/slas/${slaId}/override`, data),
  getOverrides: (slaId: string) =>
    api.get<VendorSlaOverrideItem[]>(`/api/vendors/slas/${slaId}/overrides`),
  getCompliance: (vendorId: string) =>
    api.get<VendorComplianceResult>(`/api/vendors/${vendorId}/compliance`),
  compareByProcess: (processId: string) =>
    api.get<VendorComparisonResult[]>(`/api/vendors/compare/by-process/${processId}`),
};

import type {
  DeliveryChallanDto,
  DcReworkItemDto,
  DcLifecycleReportResponse,
  MercPoItemsResponse,
  CreateSplDcPayload,
  SplDcSummary,
  ProductLockConflict,
  BlockingDcInfo,
} from '../types/delivery-challan.dto';
import type { ProcessDcReturnDto, CloseDcDto, QcInspectDcDto, ReworkReDispatchDto } from '../types/dc-return.dto';

export const deliveryChallanApi = {
  getAll: async () => {
    const res = unwrapList(await api.get<any[]>('/api/delivery-challans'));
    return res.map((dc: any) => ({
      ...dc,
      dcNumber: dc.challanNumber || dc.dcNumber,
      vendorName: dc.vendor?.name || dc.vendorName,
    })) as DeliveryChallanDto[];
  },
  getAllMovements: async () => {
    return api.get<any[]>('/api/delivery-challans/all-movements');
  },
  create: (data: any) => {
    const isType1 = data.type === 'PRODUCTION_PROCESS_OUTWARD';
    const endpoint = isType1 ? '/api/delivery-challans/type-1' : '/api/delivery-challans/type-2';
    
    const resolvedProcessName =
      data.processName?.trim() ||
      data.scBlocks?.[0]?.processName?.trim() ||
      undefined;

    const backendPayload = {
      type: data.type,
      vendorId: data.vendorId,
      ...(isType1 && data.scId && { scId: data.scId, processId: data.processId }),
      ...(isType1 && { expectedReturnDate: data.expectedReturnDate }),
      processName: resolvedProcessName,
      dispatchDate: new Date().toISOString(),
      notes: data.notes || '',
      remarks: data.remarks || '',
      items: data.items.map((i: any) => ({
        productId: i.productId || undefined,
        rmItemId: i.rmItemId || (i.scItemId && i.scItemId !== 'sc_assembly' ? i.scItemId : undefined),
        partNumber: i.partNumber?.trim() || undefined,
        partName: i.partName?.trim() || undefined,
        binId: i.binId || undefined,
        quantityDispatched: Number(i.quantity) || Number(i.quantityDispatched),
        processName: i.processName?.trim() || resolvedProcessName,
        ...(isType1 && { scId: i.scId, processId: i.processId, description: i.description, batchNumber: i.batchNumber }),
        ...(!isType1 && {
          outputProductId: i.outputProductId || undefined,
          expectedOutputQuantity: i.expectedOutputQuantity ? Number(i.expectedOutputQuantity) : undefined,
          outputBinId: i.outputBinId || undefined,
          description: i.description,
          batchNumber: i.batchNumber,
        }),
      }))
    };
    
    return api.post<DeliveryChallanDto>(endpoint, backendPayload);
  },
  processReturn: (id: string, data: ProcessDcReturnDto | any) => {
    const rawItems = Array.isArray(data?.items) ? data.items : [];
    const backendPayload = {
      actualReceiptDate: data?.actualReceiptDate || new Date().toISOString(),
      verificationRemarks: data?.verificationRemarks || '',
      items: rawItems.map((i: any) => {
        const rawQty = i.quantityToReturn !== undefined && i.quantityToReturn !== null
          ? i.quantityToReturn
          : i.receivedQuantity;
        return {
          itemId: i.itemId,
          quantityToReturn: Number(rawQty),
          receivedQty: Number(rawQty),
          ...(i.returnedProductId && { returnedProductId: i.returnedProductId }),
          ...(i.destinationBinId && { destinationBinId: i.destinationBinId }),
          ...(i.targetBinId && { targetBinId: i.targetBinId }),
          ...(i.actualInwardQty !== undefined && { actualInwardQty: Number(i.actualInwardQty) }),
          ...(i.actualReceivedQty !== undefined && { actualReceivedQty: Number(i.actualReceivedQty) }),
          ...(i.expectedReturnQty !== undefined && i.expectedReturnQty !== null && { expectedReturnQty: Number(i.expectedReturnQty) }),
          ...(i.expectedOutputQuantity !== undefined && i.expectedOutputQuantity !== null && { expectedOutputQuantity: Number(i.expectedOutputQuantity) }),
          ...(i.remarks && { remarks: i.remarks }),
        };
      })
    };
    return api.post<DeliveryChallanDto>(`/api/delivery-challans/${id}/return`, backendPayload);
  },
  dockReturn: (id: string, data: ProcessDcReturnDto | any) => {
    return deliveryChallanApi.processReturn(id, data);
  },
  qcInspect: (id: string, data: QcInspectDcDto) => {
    return api.post<DeliveryChallanDto>(`/api/delivery-challans/${id}/qc-inspect`, data);
  },
  getReworkItems: async () => {
    const res = await api.get<DcReworkItemDto[]>('/api/delivery-challans/rework-items');
    return unwrapList(res);
  },
  markReworkItemOkay: (reworkId: string) => {
    return api.patch<DcReworkItemDto>(`/api/delivery-challans/rework-items/${reworkId}/mark-okay`);
  },
  closeReworkItem: (reworkId: string, reason: string) => {
    return api.patch<{ reworkItem: DcReworkItemDto; sourceDc?: DeliveryChallanDto | null }>(
      `/api/delivery-challans/rework-items/${reworkId}/close`,
      { reason },
    );
  },
  reDispatchReworkItem: (reworkId: string, data: ReworkReDispatchDto) => {
    return api.post<{ reworkItem: DcReworkItemDto; deliveryChallan: DeliveryChallanDto }>(
      `/api/delivery-challans/rework-items/${reworkId}/re-dispatch`,
      data
    );
  },
  close: (id: string, data: CloseDcDto) => api.patch<DeliveryChallanDto>(`/api/delivery-challans/${id}/close`, data),
  delete: (id: string) => api.delete<{ success: boolean; message: string }>(`/api/delivery-challans/${id}`),
  deleteItem: (challanId: string, itemId: string) =>
    api.delete<{ success: boolean; message: string; challanDeleted?: boolean }>(
      `/api/delivery-challans/${challanId}/items/${itemId}`,
    ),
  getPrintable: (id: string, reworkId?: string, view?: string) => {
    const params = new URLSearchParams();
    if (reworkId) params.append('reworkId', reworkId);
    if (view) params.append('view', view);
    const qs = params.toString();
    return api.get<any>(`/api/delivery-challans/${id}/printable${qs ? `?${qs}` : ''}`);
  },
  getNextType2ItemSequence: () =>
    api.get<{ nextSequence: number; formattedCode: string }>('/api/delivery-challans/next-type2-item-sequence'),
  getLifecycleReport: (params?: {
    type?: string;
    vendorId?: string;
    startDate?: string;
    endDate?: string;
    status?: string;
    reworkOnly?: boolean;
    search?: string;
  }) => {
    const query = new URLSearchParams();
    if (params?.type && params.type !== 'ALL') query.append('type', params.type);
    if (params?.vendorId) query.append('vendorId', params.vendorId);
    if (params?.startDate) query.append('startDate', params.startDate);
    if (params?.endDate) query.append('endDate', params.endDate);
    if (params?.status && params.status !== 'ALL') query.append('status', params.status);
    if (params?.reworkOnly) query.append('reworkOnly', 'true');
    if (params?.search) query.append('search', params.search);
    const queryString = query.toString();
    return api.get<DcLifecycleReportResponse>(
      `/api/delivery-challans/lifecycle-report${queryString ? `?${queryString}` : ''}`
    );
  },
  getMercPos: (search?: string) => {
    const qs = search ? `?search=${encodeURIComponent(search.trim())}` : '';
    return api.get<
      Array<{
        id: string;
        poNumber: string;
        actualPoNumber: string | null;
        layoutNumber: string | null;
        indentNumber: string;
        customerName: string | null;
        lineItemCount: number;
      }>
    >(`/api/delivery-challans/merc-pos${qs}`);
  },
  getMercPoItems: (poNumber: string) =>
    api.get<MercPoItemsResponse>(`/api/delivery-challans/merc-po/${encodeURIComponent(poNumber.trim())}`),
  createSplDc: (payload: CreateSplDcPayload) =>
    api.post<{ id: string; dcNumber: string }>('/api/delivery-challans/type-3', payload),
  getSplDcs: (filters?: { status?: string; poNumber?: string }) => {
    const query = new URLSearchParams();
    if (filters?.status) query.append('status', filters.status);
    if (filters?.poNumber) query.append('poNumber', filters.poNumber);
    const qs = query.toString();
    return api.get<SplDcSummary[]>(`/api/delivery-challans/type-3${qs ? `?${qs}` : ''}`);
  },
  checkLock: (payload: {
    type: string;
    scId?: string;
    poNumber?: string;
    items: Array<{
      productId?: string;
      partName?: string;
      mercItemId?: string;
      isExtraItem?: boolean;
      quantity?: number;
    }>;
  }) =>
    api.post<{
      allowed: boolean;
      conflicts: ProductLockConflict[];
      items: Array<{
        lockKey: string;
        productLabel: string;
        requestedQty: number;
        cap?: number | null;
        capQty?: number | null;
        baseline: number | null;
        outstanding: number;
        available: number;
        allowed: boolean;
        blockingDcs: BlockingDcInfo[];
      }>;
    }>('/api/delivery-challans/lock-check', payload),
};

import type { ConsolidatedTraceabilityDto } from '../types/traceability.dto';
import type { PoConsolidatedTraceabilityDto } from '../types/po-traceability.dto';
import { buildTraceabilityEvents } from '../utils/traceabilityEvents';
import { getCanonicalStage } from '../utils/canonicalStages';

export const traceabilityApi = {
  getConsolidated: async (scId: string) => {
    const raw = await api.get<any>(`/api/traceability/sc/${scId}/consolidated`);
    const canonicalStage = getCanonicalStage(raw?.sc);

    const masterData = {
      scCode: raw?.sc?.scNumber || 'SC',
      poNumber: raw?.po?.poNumber || 'UNKNOWN',
      customerName: raw?.po?.customer?.name || '',
      nomenclature: raw?.sc?.productName || 'Component',
      drawingNumber: raw?.sc?.drawingNumber || 'N/A',
      fulfillmentStatus: canonicalStage,
    };

    const finalSummary = raw?.finalRmUsage?.summary;
    const rawItems = raw?.rmRequests?.[0]?.items || raw?.finalRmUsage?.items || raw?.rmItems || [];
    const detectedUom =
      raw?.reconciliation?.uom ||
      finalSummary?.uom ||
      rawItems[0]?.weightUnit ||
      rawItems[0]?.uom ||
      'KG';

    const totalIssued = Number(finalSummary?.totalIssued ?? raw?.reconciliation?.totalIssuedKg ?? 0);
    const totalReturned = Number(finalSummary?.totalReturned ?? raw?.reconciliation?.totalReturnedUsableKg ?? 0);
    const totalScrap = Number(finalSummary?.totalScrapKg ?? raw?.reconciliation?.totalScrapKg ?? 0);

    // Production receipts sum:
    const totalReceivedFromReceipts = (raw?.receipts || []).reduce((sum: number, rec: any) => {
      const recSum = (rec.items || []).reduce((s: number, it: any) => s + (Number(it.quantityReceived) || 0), 0);
      return sum + recSum;
    }, 0);

    let totalConsumed = Number(finalSummary?.totalConsumed ?? raw?.reconciliation?.totalConsumedKg ?? 0);
    if (totalConsumed <= 0 && totalReceivedFromReceipts > 0) {
      totalConsumed = totalReceivedFromReceipts;
    } else if (totalReceivedFromReceipts > totalConsumed) {
      totalConsumed = totalReceivedFromReceipts;
    } else if (
      totalConsumed <= 0 &&
      (canonicalStage === 'Production Received' ||
        raw?.sc?.status === 'IN_PRODUCTION' ||
        raw?.sc?.status === 'COMPLETED' ||
        raw?.sc?.status === 'PRODUCTION_RECEIVED')
    ) {
      totalConsumed = Math.max(0, totalIssued - totalReturned);
    }

    const rawRecon = raw?.reconciliation;
    const finalTotalIssued = Number(rawRecon?.totalIssuedKg ?? totalIssued);
    const finalTotalReturned = Number(rawRecon?.totalReturnedUsableKg ?? totalReturned);
    const finalTotalScrap = Number(rawRecon?.totalScrapKg ?? totalScrap);
    const finalTotalConsumed = (rawRecon?.totalConsumedKg && Number(rawRecon.totalConsumedKg) > 0)
      ? Number(rawRecon.totalConsumedKg)
      : totalConsumed;
    const finalVariance = Number((finalTotalIssued - finalTotalConsumed - (finalTotalReturned + finalTotalScrap)).toFixed(2));
    const finalIsBalanced = Math.abs(finalVariance) < 0.001;

    const reconciliation = {
      ...(rawRecon || {}),
      totalIssuedKg: finalTotalIssued,
      totalConsumedKg: finalTotalConsumed,
      totalReturnedUsableKg: finalTotalReturned,
      totalScrapKg: finalTotalScrap,
      varianceKg: finalVariance,
      isBalanced: finalIsBalanced,
      uom: rawRecon?.uom || detectedUom,
    };

    const events = raw?.events && Array.isArray(raw.events) && raw.events.length > 0
      ? raw.events
      : buildTraceabilityEvents(raw);

    return {
      ...raw,
      masterData: raw?.masterData || masterData,
      events,
      reconciliation,
    } as ConsolidatedTraceabilityDto & any;
  },
  getPoConsolidated: (poId: string) => api.get<PoConsolidatedTraceabilityDto>(`/api/traceability/po/${poId}/consolidated`),
  getPoList: () => api.get<any[]>('/api/po'),
  getScList: (search?: string) => api.get<any[]>(`/api/sc${search ? `?search=${encodeURIComponent(search)}` : ''}`),
};

export const poApi = {
  getAll: () => api.get<any[]>('/api/po'),
  getById: (id: string) => api.get<any>(`/api/po/${id}`),
  delete: (id: string) => api.delete<{ success: boolean; message: string }>(`/api/po/${id}`),
};

export const scApi = {
  getAll: (search?: string) => api.get<any[]>(`/api/sc${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  getById: (id: string) => api.get<any>(`/api/sc/${id}`),
  delete: (id: string) => api.delete<{ success: boolean; message: string }>(`/api/sc/${id}`),
};

import type { GlobalVendorMetrics, VendorProfileDto, EscalateDcDto } from '../types/vendor-analytics.dto';

export const vendorAnalyticsApi = {
  getPerformanceAnalytics: () => api.get<GlobalVendorMetrics>('/api/traceability/vendors/performance-analytics'),
  getVendorProfile: (vendorId: string) => api.get<VendorProfileDto>(`/api/traceability/vendors/${vendorId}/traceability`),
  escalateDc: (dcNumber: string, data: EscalateDcDto) => api.post(`/api/vendor-slas/escalate/${dcNumber}`, data),
};

export const reportApi = {
  exportReport: (type: string, startDate: string, endDate: string) => 
    api.get<Blob>(`/api/reports/generation?type=${type}&startDate=${startDate}&endDate=${endDate}`, 'blob'),
  exportTraceabilityExcel: (archive = false) =>
    api.get<Blob>(`/api/reports/export/excel/traceability?archive=${archive}`, 'blob'),
  exportStockMovementExcel: (archive = false) =>
    api.get<Blob>(`/api/reports/export/excel/stock-movement?archive=${archive}`, 'blob'),
  exportVendorSlaExcel: (archive = false) =>
    api.get<Blob>(`/api/reports/export/excel/vendor-sla?archive=${archive}`, 'blob'),
  exportDeliveryChallanPdf: (id: string, archive = false) =>
    api.get<Blob>(`/api/reports/export/pdf/delivery-challan/${id}?archive=${archive}`, 'blob'),
  exportMaterialIssueSlipPdf: (id: string, archive = false) =>
    api.get<Blob>(`/api/reports/export/pdf/material-issue/${id}?archive=${archive}`, 'blob'),
};

export { vendorMasterApi } from './vendorMaster.service';
export { userMasterApi } from './userMaster.service';

export const systemSettingsApi = {
  getConfig: () => api.get<any>('/api/notifications/system-config'),
  updateConfig: (data: any) => api.patch<any>('/api/notifications/system-config', data),
  resetSystemData: (payload: Record<string, any>) =>
    api.post<any>('/api/notifications/system-config/reset-data', payload),
};

export const auditLogsApi = {
  getLogs: (params: { search?: string; module?: string; action?: string; limit?: number; offset?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.search) q.append('search', params.search);
    if (params.module && params.module !== 'ALL') q.append('module', params.module);
    if (params.action && params.action !== 'ALL') q.append('action', params.action);
    if (params.limit) q.append('limit', String(params.limit));
    if (params.offset) q.append('offset', String(params.offset));
    return api.get<{ logs: any[]; total: number; limit: number; offset: number }>(`/api/audit/logs?${q.toString()}`);
  },
  exportCsv: (params: { search?: string; module?: string; action?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.search) q.append('search', params.search);
    if (params.module && params.module !== 'ALL') q.append('module', params.module);
    if (params.action && params.action !== 'ALL') q.append('action', params.action);
    return api.get<Blob>(`/api/audit/export-csv?${q.toString()}`, 'blob');
  },
};

export const emailCommunicationApi = {
  getHealth: () =>
    api.get<{
      status: 'ok' | 'degraded';
      gmailTokenValid: boolean;
      invalidGrantFailuresLast60Min: number;
      stuckRetryingJobs: number;
      alert: string | null;
      checkedAt: string;
    }>('/api/email/health'),
  getObservability: (tz?: string) => {
    const userTz = tz || (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'Asia/Kolkata');
    return api.get<any>(`/api/email/observability?tz=${encodeURIComponent(userTz)}`);
  },
  getLogs: (params: { status?: string; search?: string; limit?: number; offset?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.status && params.status !== 'ALL') q.append('status', params.status);
    if (params.search) q.append('search', params.search);
    if (params.limit) q.append('limit', String(params.limit));
    if (params.offset) q.append('offset', String(params.offset));
    return api.get<{ logs: any[]; total: number; limit: number; offset: number }>(`/api/email/logs?${q.toString()}`);
  },
  retryJob: (jobId: string) => api.post<any>(`/api/email/jobs/${jobId}/retry`),
  sendTestEmail: (data: { recipientEmail: string; subject?: string; message?: string }) =>
    api.post<{ success: boolean; message: string; providerMessageId?: string; error?: string }>('/api/email/test-send', data),
};

export const profileApi = {
  getMe: () => api.get<any>('/api/auth/me'),
  updateProfile: (data: { name?: string; department?: string }) => api.patch<any>('/api/auth/profile', data),
  changePassword: (data: { currentPassword: string; newPassword: string }) => api.post<any>('/api/auth/change-password', data),
};

export { consumablesApi } from './consumables.service';


