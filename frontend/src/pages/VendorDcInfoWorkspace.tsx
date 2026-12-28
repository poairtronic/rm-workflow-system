import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import { RefreshCw, FilePlus2, Lock, X, AlertCircle, CheckCircle2 } from 'lucide-react';
import { getQcModeLabel, isBothQcMode, isProductionQcMode } from '../utils/vendorDcQcMode';
import { api } from '../services/api';

interface VendorDcRequestItem {
  id: string;
  requestId: string;
  status: 'PENDING' | 'DC_RAISED' | 'CANCELLED';
  verificationMode: 'SINGLE' | 'DUAL';
  qcMode?: 'RM' | 'BOTH' | 'PRODUCTION' | null;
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

interface ScOption {
  id: string;
  scNumber: string;
  poNumber: string;
  productName: string;
}

function todayLocalIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function VendorDcInfoWorkspace() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<'PENDING' | 'DC_RAISED' | 'CANCELLED' | 'ALL'>('PENDING');
  const [search, setSearch] = useState('');

  // Modal state
  const [activeReq, setActiveReq] = useState<VendorDcRequestItem | null>(null);
  const [selectedScId, setSelectedScId] = useState('');
  const [dispatchDate, setDispatchDate] = useState(todayLocalIso());
  const [expectedReturnDate, setExpectedReturnDate] = useState('');
  const [notes, setNotes] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const { data: flagStatus, isLoading: flagLoading } = useQuery<{
    enabled: boolean;
    vendorDcV2Enabled?: boolean;
  }>({
    queryKey: ['vendor-dc-requests-status'],
    queryFn: () =>
      api.get<{ enabled: boolean; vendorDcV2Enabled?: boolean }>(
        '/api/vendor-dc-requests/status',
        'json',
        true,
      ),
    staleTime: 30000,
    retry: false,
  });

  const enabled = flagStatus?.enabled === true;
  const vendorDcV2Enabled = flagStatus?.vendorDcV2Enabled === true;

  const {
    data: requests = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery<VendorDcRequestItem[]>({
    queryKey: ['vendor-dc-requests', statusFilter],
    queryFn: () => api.get<VendorDcRequestItem[]>(`/api/vendor-dc-requests?status=${statusFilter}`),
    enabled,
    staleTime: 15000,
  });

  const { data: scOptions = [], isLoading: scLoading } = useQuery<ScOption[]>({
    queryKey: ['vendor-dc-requests-scs'],
    queryFn: () => api.get<ScOption[]>('/api/vendor-dc-requests/scs'),
    enabled: enabled && Boolean(activeReq && !activeReq.rmScId),
    staleTime: 60000,
  });

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return requests;
    return requests.filter(
      (r) =>
        r.scNumber.toLowerCase().includes(q) ||
        (r.poNumber ?? '').toLowerCase().includes(q) ||
        r.productName.toLowerCase().includes(q) ||
        r.vendorName.toLowerCase().includes(q) ||
        r.operationName.toLowerCase().includes(q) ||
        r.requestId.toLowerCase().includes(q) ||
        (r.dcNumber ?? '').toLowerCase().includes(q),
    );
  }, [requests, search]);

  const openRaiseModal = (req: VendorDcRequestItem) => {
    setActiveReq(req);
    setSelectedScId(req.rmScId ?? '');
    setDispatchDate(todayLocalIso());
    setExpectedReturnDate('');
    setNotes(req.notes ?? '');
    setRemarks('');
    setModalError(null);
  };

  const closeModal = () => {
    if (submitting) return;
    setActiveReq(null);
    setModalError(null);
  };

  const handleRaiseDc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReq) return;
    const scIdToUse = activeReq.rmScId ?? selectedScId.trim();
    if (!scIdToUse) {
      setModalError('Please select an SC before raising the DC.');
      return;
    }
    if (!dispatchDate) {
      setModalError('Dispatch date is required.');
      return;
    }

    setSubmitting(true);
    setModalError(null);
    try {
      const dispatchIso = new Date(`${dispatchDate}T00:00:00.000Z`).toISOString();
      const expectedIso = expectedReturnDate
        ? new Date(`${expectedReturnDate}T00:00:00.000Z`).toISOString()
        : undefined;

      const created = await api.post<{ id: string; challanNumber?: string; dcNumber?: string }>(
        '/api/delivery-challans/type-1',
        {
          type: 'PRODUCTION_PROCESS_OUTWARD',
          vendorId: activeReq.vendorId,
          scId: scIdToUse,
          processName: activeReq.operationName,
          dispatchDate: dispatchIso,
          ...(expectedIso ? { expectedReturnDate: expectedIso } : {}),
          notes: notes.trim() || undefined,
          remarks: remarks.trim() || undefined,
          items: [
            {
              requestId: activeReq.requestId,
              scId: scIdToUse,
              partName: activeReq.productName,
              processName: activeReq.operationName,
              quantityDispatched: Number(activeReq.quantity),
            },
          ],
        },
      );

      const dcNum = created?.challanNumber || created?.dcNumber || '';
      toast.success(`DC ${dcNum} raised for ${activeReq.scNumber}`);
      setActiveReq(null);
      await queryClient.invalidateQueries({ queryKey: ['vendor-dc-requests'] });
      await queryClient.invalidateQueries({ queryKey: ['vendor-dc-requests-pending-count'] });
    } catch (err: any) {
      const code =
        err?.data?.code ||
        err?.data?.error?.code ||
        err?.response?.data?.code ||
        err?.response?.data?.error?.code;
      if (vendorDcV2Enabled && code === 'RM_ITEM_REQUIRED') {
        const rawMsg =
          err?.data?.message ||
          err?.data?.error?.message ||
          err?.response?.data?.message ||
          err?.response?.data?.error?.message ||
          'Product name does not uniquely match an RM item on this SC.';
        const msgText = Array.isArray(rawMsg) ? rawMsg.join(', ') : String(rawMsg);
        setModalError(
          msgText.includes('DC Type 1')
            ? msgText
            : `${msgText} Please raise this request from DC Type 1 to pick the matching RM item.`,
        );
      } else {
        const msg =
          err?.data?.message ||
          err?.response?.data?.message ||
          err?.message ||
          'Failed to raise DC';
        setModalError(Array.isArray(msg) ? msg.join(', ') : String(msg));
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (flagLoading) {
    return (
      <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
        Checking feature status...
      </div>
    );
  }

  if (!enabled) {
    return (
      <div className="p-6">
        <div className="max-w-xl rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800 p-5 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <h1 className="text-base font-semibold text-amber-900 dark:text-amber-200">
              Vendor DC Info is Disabled
            </h1>
            <p className="text-sm text-amber-800 dark:text-amber-300 mt-1">
              Enable <code>INTEGRATION_VENDOR_REQUEST_ENABLED=true</code> on the backend to receive and process vendor DC requests from Production.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Vendor DC Info
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Vendor DC requests sent from Production. One request creates one locked Type 1 DC line for the full quantity.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refetch()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800 text-white text-sm font-medium hover:bg-slate-700 cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#0f1322] border border-slate-200 dark:border-[#1f2640] rounded-lg p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['PENDING', 'DC_RAISED', 'CANCELLED', 'ALL'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                statusFilter === tab
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-[#161b30] text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#1e2540]'
              }`}
            >
              {tab === 'DC_RAISED' ? 'DC Raised' : tab === 'ALL' ? 'All' : tab.charAt(0) + tab.slice(1).toLowerCase()}
            </button>
          ))}
        </div>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search SC, PO, Product, Vendor, Request ID, DC..."
          className="w-full sm:w-80 px-3 py-1.5 text-sm rounded-md border border-slate-300 dark:border-[#2a3352] bg-white dark:bg-[#0b0e1a] text-slate-900 dark:text-slate-100"
        />
      </div>

      <div className="bg-white dark:bg-[#0f1322] border border-slate-200 dark:border-[#1f2640] rounded-lg overflow-x-auto">
        {isLoading ? (
          <div className="p-6 text-sm text-slate-500">Loading vendor DC requests...</div>
        ) : isError ? (
          <div className="p-6 text-sm text-rose-600">
            Failed to load vendor DC requests: {error instanceof Error ? error.message : 'Unknown error'}
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">No vendor DC requests found.</div>
        ) : (
          <table className="min-w-full divide-y divide-slate-200 dark:divide-[#1f2640] text-xs">
            <thead className="bg-slate-50 dark:bg-[#14182a] text-slate-600 dark:text-slate-300">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">SC / PO</th>
                <th className="px-3 py-2.5 text-left font-semibold">Product</th>
                <th className="px-3 py-2.5 text-left font-semibold">Operation</th>
                <th className="px-3 py-2.5 text-left font-semibold">Vendor</th>
                <th className="px-3 py-2.5 text-right font-semibold">Qty</th>
                <th className="px-3 py-2.5 text-left font-semibold">Verification</th>
                <th className="px-3 py-2.5 text-left font-semibold">Status</th>
                <th className="px-3 py-2.5 text-left font-semibold">DC Number</th>
                <th className="px-3 py-2.5 text-left font-semibold">Request ID</th>
                <th className="px-3 py-2.5 text-left font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-[#1f2640]">
              {filteredRequests.map((req) => (
                <tr key={req.id} className="hover:bg-slate-50 dark:hover:bg-[#14182a]/60">
                  <td className="px-3 py-2.5">
                    <div className="font-mono font-semibold text-slate-900 dark:text-white">
                      {req.scNumber}
                    </div>
                    {req.poNumber && (
                      <div className="font-mono text-[11px] text-slate-500">{req.poNumber}</div>
                    )}
                    {!req.rmScId && req.status === 'PENDING' && (
                      <span className="inline-block mt-0.5 px-1.5 py-0.5 text-[10px] rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                        Pick SC required
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-slate-800 dark:text-slate-200">{req.productName}</td>
                  <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">{req.operationName}</td>
                  <td className="px-3 py-2.5 text-slate-800 dark:text-slate-200">{req.vendorName}</td>
                  <td className="px-3 py-2.5 text-right font-semibold text-slate-900 dark:text-white">
                    {req.quantity}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-col items-start gap-1">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        {vendorDcV2Enabled && req.qcMode ? req.qcMode : req.verificationMode}
                      </span>
                      {vendorDcV2Enabled && isProductionQcMode(req.qcMode) && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800">
                          {getQcModeLabel(req.qcMode, req.verificationMode)}
                        </span>
                      )}
                      {vendorDcV2Enabled && isBothQcMode(req.qcMode) && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">
                          {getQcModeLabel(req.qcMode, req.verificationMode)}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        req.status === 'PENDING'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                          : req.status === 'DC_RAISED'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                            : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {req.status}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-slate-800 dark:text-slate-200">
                    {req.dcNumber || '-'}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500" title={req.requestId}>
                    {req.requestId.slice(0, 8)}...
                  </td>
                  <td className="px-3 py-2.5">
                    {req.status === 'PENDING' ? (
                      <button
                        type="button"
                        onClick={() => openRaiseModal(req)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 cursor-pointer"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        Raise DC
                      </button>
                    ) : req.status === 'DC_RAISED' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 text-[11px] font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Linked
                      </span>
                    ) : (
                      <span className="text-slate-400 text-[11px]">Cancelled</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {activeReq && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-[#0f1322] border border-slate-200 dark:border-[#1f2640] rounded-xl shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1f2640] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Raise Type 1 DC for Request
                </h2>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleRaiseDc(e)} className="p-5 space-y-4 text-sm">
              {modalError && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs">
                  {modalError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 bg-slate-50 dark:bg-[#14182a] p-3.5 rounded-lg border border-slate-200 dark:border-[#1f2640] text-xs">
                <div>
                  <div className="text-slate-500">Vendor (locked)</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">{activeReq.vendorName}</div>
                </div>
                <div>
                  <div className="text-slate-500">Quantity (locked, full)</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">{activeReq.quantity}</div>
                </div>
                <div>
                  <div className="text-slate-500">Product (locked)</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">{activeReq.productName}</div>
                </div>
                <div>
                  <div className="text-slate-500">Operation</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">{activeReq.operationName}</div>
                </div>
                <div>
                  <div className="text-slate-500">QC Mode</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                    {vendorDcV2Enabled && activeReq.qcMode
                      ? `${activeReq.qcMode}${isProductionQcMode(activeReq.qcMode) || isBothQcMode(activeReq.qcMode) ? ` — ${getQcModeLabel(activeReq.qcMode, activeReq.verificationMode)}` : ''}`
                      : activeReq.verificationMode}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Request ID</div>
                  <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300 mt-0.5 break-all">
                    {activeReq.requestId}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  SC {activeReq.rmScId ? '(locked)' : '(required — pick RM SC)'}
                </label>
                {activeReq.rmScId ? (
                  <input
                    type="text"
                    readOnly
                    value={`${activeReq.scNumber}${activeReq.poNumber ? ` (${activeReq.poNumber})` : ''}`}
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-[#2a3352] bg-slate-100 dark:bg-[#1a1f36] text-slate-700 dark:text-slate-300 text-xs font-mono"
                  />
                ) : (
                  <select
                    required
                    value={selectedScId}
                    onChange={(e) => setSelectedScId(e.target.value)}
                    className="w-full px-3 py-2 rounded-md border border-slate-300 dark:border-[#2a3352] bg-white dark:bg-[#0b0e1a] text-slate-900 dark:text-slate-100 text-xs"
                  >
                    <option value="">
                      {scLoading ? 'Loading SCs...' : 'Select matching SC...'}
                    </option>
                    {scOptions.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {sc.scNumber} {sc.poNumber ? `(${sc.poNumber})` : ''} — {sc.productName}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Dispatch Date *
                  </label>
                  <input
                    type="date"
                    required
                    min={todayLocalIso()}
                    value={dispatchDate}
                    onChange={(e) => setDispatchDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-md border border-slate-300 dark:border-[#2a3352] bg-white dark:bg-[#0b0e1a] text-slate-900 dark:text-slate-100 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Expected Return Date
                  </label>
                  <input
                    type="date"
                    min={dispatchDate || todayLocalIso()}
                    value={expectedReturnDate}
                    onChange={(e) => setExpectedReturnDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-md border border-slate-300 dark:border-[#2a3352] bg-white dark:bg-[#0b0e1a] text-slate-900 dark:text-slate-100 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Notes
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-md border border-slate-300 dark:border-[#2a3352] bg-white dark:bg-[#0b0e1a] text-slate-900 dark:text-slate-100 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Remarks
                </label>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  className="w-full px-3 py-2 rounded-md border border-slate-300 dark:border-[#2a3352] bg-white dark:bg-[#0b0e1a] text-slate-900 dark:text-slate-100 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-[#1f2640]">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-[#2a3352] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1a1f36] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Raising DC...' : 'Confirm & Raise DC'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
