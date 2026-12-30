import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  Clock,
  AlertTriangle,
  CheckCircle2,
  Eye,
  ArrowRight,
  ShieldCheck,
  PackageCheck,
  RotateCcw,
  Printer,
  Trash2,
} from 'lucide-react';
import { deliveryChallanApi } from '../../services/api';
import { collapseSetItemsForDisplay, getDcQcActionState, isBothQcMode, isProductionQcMode } from '../../utils/vendorDcQcMode';
import type { DcReworkItemDto, DeliveryChallanDto } from '../../types/delivery-challan.dto';
import { ReworkQueueTable, getReworkQueueTypeInfo, isReworkItemClosed } from './ReworkQueueTable';

export type CustodyBoardTab =
  | 'ALL'
  | 'OPEN'
  | 'PARTIALLY_RETURNED'
  | 'QUALITY_CHECK'
  | 'REWORK'
  | 'CLOSED';

interface ActiveCustodyBoardProps {
  challans: DeliveryChallanDto[];
  onSelect: (dc: DeliveryChallanDto) => void;
  onInspectQc?: (dc: DeliveryChallanDto) => void;
  onDeleteDc?: (dc: DeliveryChallanDto) => void;
  defaultTab?: CustodyBoardTab;
}

export const getDcTypeLabel = (dcType?: string, isRework?: boolean) => {
  switch (dcType) {
    case 'TYPE_1_PROCESS':
    case 'PRODUCTION_PROCESS_OUTWARD':
      return {
        label: isRework ? 'Type 1: Process (Rework)' : 'Type 1: Process',
        shortLabel: isRework ? 'Type 1 (Rework)' : 'Type 1: Process',
        tag: 'Type 1',
        color: 'blue',
        className: 'text-blue-700 bg-blue-50 border-blue-200',
      };
    case 'TYPE_2_GENERAL':
    case 'GENERAL_INVENTORY_OUTWARD':
      return {
        label: isRework ? 'Type 2: Conversion (Rework)' : 'Type 2: Conversion',
        shortLabel: isRework ? 'Type 2 (Rework)' : 'Type 2: Conversion',
        tag: 'Type 2',
        color: 'green',
        className: 'text-green-700 bg-green-50 border-green-200',
      };
    case 'SPL_PROCESS':
      return {
        label: isRework ? 'Type 3: SPL (Rework)' : 'Type 3: SPL',
        shortLabel: isRework ? 'Type 3 (Rework)' : 'Type 3: SPL',
        tag: 'Type 3',
        color: 'purple',
        className: 'text-purple-700 bg-purple-100 border-purple-200',
      };
    default:
      return {
        label: isRework ? `${dcType || 'Standard'} (Rework)` : (dcType || 'Standard'),
        shortLabel: isRework ? `${dcType || 'Standard'} (Rework)` : (dcType || 'Standard'),
        tag: dcType || 'Standard',
        color: 'grey',
        className: 'text-slate-600 bg-slate-50 border-slate-200',
      };
  }
};

export function getDcItemStats(dc: DeliveryChallanDto) {
  const items = dc.items || [];
  let totalDispatched = 0;
  let totalQcPending = 0;
  let totalQcPassed = 0;
  let totalQcRejected = 0;

  for (const item of items) {
    const isProcessType = dc.type === 'PRODUCTION_PROCESS_OUTWARD' || dc.type === 'SPL_PROCESS';
    const target =
      !isProcessType
        ? Number(item.expectedReturnQty ?? item.expectedOutputQuantity ?? item.quantityDispatched ?? item.quantity ?? 0)
        : Number(item.quantityDispatched ?? item.quantity ?? 0);
    totalDispatched += target;
    totalQcPending += Number(item.qcPendingQty || 0);
    totalQcPassed += Number(item.qcPassedQty || 0);
    totalQcRejected += Number(item.qcRejectedQty || 0);
  }

  const dcNumber = dc.challanNumber || dc.dcNumber;
  const activeReworkAtVendor = (dc.reworkItems || [])
    .filter(
      (r: any) =>
        r.reworkStatus === 'RE_DISPATCHED' &&
        (r.reworkDcNumber === dcNumber || r.sourceDcNumber === dcNumber),
    )
    .reduce((sum: number, r: any) => sum + Number(r.rejectedQty || 0), 0);
  const settledRejected = Math.max(0, totalQcRejected - activeReworkAtVendor);

  const pendingVendorQty = Math.max(
    0,
    totalDispatched - totalQcPending - totalQcPassed - settledRejected,
  );

  return {
    totalDispatched,
    totalQcPending,
    totalQcPassed,
    totalQcRejected,
    pendingVendorQty,
    activeReworkAtVendor,
  };
}

export function getDcPrimaryCategory(
  dc: DeliveryChallanDto,
  stats: ReturnType<typeof getDcItemStats>,
): 'CLOSED' | 'QUALITY_CHECK' | 'OPEN' | 'PARTIALLY_RETURNED' {
  // 1. Closed: DC status is closed/returned or all items fully verified passed with zero remaining
  if (
    dc.status === 'CLOSED' ||
    dc.status === 'RETURNED' ||
    (stats.totalDispatched > 0 &&
      stats.totalQcPassed >= stats.totalDispatched &&
      stats.totalQcPending === 0 &&
      stats.pendingVendorQty === 0)
  ) {
    return 'CLOSED';
  }

  // 2. Quality Check: Any material inwarded from vendor awaiting inspector QC
  if (stats.totalQcPending > 0) {
    return 'QUALITY_CHECK';
  }

  // 3. Partial: DC status is PARTIALLY_RETURNED OR has partial activity with remaining balance still at vendor
  if (
    dc.status === 'PARTIALLY_RETURNED' ||
    (stats.pendingVendorQty > 0 && (stats.totalQcPassed > 0 || stats.totalQcRejected > 0))
  ) {
    return 'PARTIALLY_RETURNED';
  }

  // 4. Open:
  // - New DC not yet processed (nothing passed, rejected, or in QC)
  // - OR Rework DC re-dispatched to vendor awaiting receipt (outstanding balance is the active rework batch)
  const isFreshDispatched =
    dc.status !== 'PARTIALLY_RETURNED' &&
    stats.totalQcPassed === 0 &&
    stats.totalQcRejected === 0 &&
    stats.totalQcPending === 0;

  const isAwaitingReworkReturn =
    stats.activeReworkAtVendor > 0 &&
    stats.pendingVendorQty > 0 &&
    stats.totalQcPending === 0 &&
    stats.pendingVendorQty === stats.activeReworkAtVendor;

  if (isFreshDispatched || isAwaitingReworkReturn) {
    return 'OPEN';
  }

  // 5. Partial fallback: Partially received and passed, with remaining balance still at vendor
  return 'PARTIALLY_RETURNED';
}

export function ActiveCustodyBoard({
  challans,
  onSelect,
  onInspectQc,
  onDeleteDc,
  defaultTab = 'ALL',
}: ActiveCustodyBoardProps) {
  const [statusFilter, setStatusFilter] = useState<CustodyBoardTab>(defaultTab);
  const [closedView, setClosedView] = useState<'DCS' | 'REWORK'>('DCS');

  const { data: reworkItems = [] } = useQuery({
    queryKey: ['rework-items'],
    queryFn: () => deliveryChallanApi.getReworkItems(),
    staleTime: 30000,
  });

  const activeReworkCount = useMemo(() => {
    return (reworkItems as DcReworkItemDto[]).filter(
      (r) => !isReworkItemClosed(r),
    ).length;
  }, [reworkItems]);

  const closedReworkItems = useMemo(() => {
    return (reworkItems as DcReworkItemDto[]).filter(
      (r) => r.reworkStatus === 'CLOSED_NO_REWORK',
    );
  }, [reworkItems]);

  const reworkTargetMap = useMemo(() => {
    const map = new Map<string, any>();
    (reworkItems as any[]).forEach((r) => {
      if (r.reworkDcNumber) map.set(r.reworkDcNumber, r);
      if (r.reworkDcId) map.set(r.reworkDcId, r);
    });
    return map;
  }, [reworkItems]);

  // Compute stats and categorization for all challans
  const challanStatsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getDcItemStats>>();
    for (const dc of challans) {
      map.set(dc.id, getDcItemStats(dc));
    }
    return map;
  }, [challans]);

  const counts = useMemo(() => {
    let all = 0;
    let open = 0;
    let partial = 0;
    let qc = 0;
    let closed = 0;

    for (const dc of challans) {
      if (dc.status === 'DRAFT') continue;
      all++;
      const stats = challanStatsMap.get(dc.id) || getDcItemStats(dc);
      const cat = getDcPrimaryCategory(dc, stats);

      if (cat === 'CLOSED') closed++;
      else if (cat === 'QUALITY_CHECK') qc++;
      else if (cat === 'OPEN') open++;
      else if (cat === 'PARTIALLY_RETURNED') partial++;
    }

    return {
      all,
      open,
      partial,
      qc,
      rework: activeReworkCount,
      closed,
    };
  }, [challans, challanStatsMap, activeReworkCount]);

  // Filter based on selected status
  const activeChallans = useMemo(() => {
    return challans.filter((dc) => {
      if (dc.status === 'DRAFT') return false;
      if (statusFilter === 'ALL') return true;
      if (statusFilter === 'REWORK') return false; // Handled by ReworkQueueTable

      const stats = challanStatsMap.get(dc.id) || getDcItemStats(dc);
      const cat = getDcPrimaryCategory(dc, stats);

      if (statusFilter === 'PARTIALLY_RETURNED') {
        return cat === 'PARTIALLY_RETURNED' || dc.status === 'PARTIALLY_RETURNED';
      }

      return cat === statusFilter;
    });
  }, [challans, statusFilter, challanStatsMap]);

  const getSlaStatus = (expectedReturnDate?: string, status?: string) => {
    if (status === 'CLOSED' || status === 'RETURNED') {
      return {
        label: 'Closed',
        color: 'bg-slate-100 text-slate-700',
        icon: CheckCircle2,
      };
    }
    if (!expectedReturnDate)
      return { label: 'No SLA', color: 'bg-slate-100 text-slate-700', icon: Clock };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const target = new Date(expectedReturnDate);
    target.setHours(0, 0, 0, 0);

    const diffTime = target.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
      return {
        label: 'Overdue',
        color: 'bg-red-100 text-red-700',
        icon: AlertTriangle,
      };
    } else if (diffDays === 0) {
      return {
        label: 'Due Today',
        color: 'bg-amber-100 text-amber-700',
        icon: Clock,
      };
    } else {
      return {
        label: 'On Track',
        color: 'bg-green-100 text-green-700',
        icon: CheckCircle2,
      };
    }
  };

  const getStatusBadge = (dc: DeliveryChallanDto, stats: ReturnType<typeof getDcItemStats>) => {
    const cat = getDcPrimaryCategory(dc, stats);
    if (cat === 'CLOSED') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
          Closed
        </span>
      );
    }
    if (cat === 'QUALITY_CHECK') {
      if (getDcQcActionState(dc.items) === 'DO_QC_IN_PRODUCTION') {
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
            Production QC
          </span>
        );
      }
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-purple-100 text-purple-800 border border-purple-200 animate-pulse">
          QC Pending
        </span>
      );
    }
    if (cat === 'OPEN') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-100 text-blue-700 border border-blue-200">
          {stats.activeReworkAtVendor > 0 ? 'Open (Rework)' : 'Open'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-700 border border-amber-200">
        Partial
      </span>
    );
  };


  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden mb-6">
      {/* Tab Navigation Header */}
      <div className="px-6 py-4 border-b border-slate-100 bg-slate-50 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-[15px] font-semibold text-slate-900 uppercase tracking-wide flex items-center gap-2">
            <PackageCheck className="w-5 h-5 text-primary" />
            Active Custody Board & QC Engine
          </h2>
          <div className="flex flex-wrap gap-2 mt-3">
            {/* Tab 1: All */}
            <button
              type="button"
              onClick={() => setStatusFilter('ALL')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5 ${
                statusFilter === 'ALL'
                  ? 'bg-primary text-white shadow-sm'
                  : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
              }`}
            >
              All
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                  statusFilter === 'ALL'
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-300 text-slate-800'
                }`}
              >
                {counts.all}
              </span>
            </button>

            {/* Tab 2: Open */}
            <button
              type="button"
              onClick={() => setStatusFilter('OPEN')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5 ${
                statusFilter === 'OPEN'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200/60'
              }`}
            >
              Open
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                  statusFilter === 'OPEN'
                    ? 'bg-white/20 text-white'
                    : 'bg-blue-200 text-blue-900'
                }`}
              >
                {counts.open}
              </span>
            </button>

            {/* Tab 3: Partial */}
            <button
              type="button"
              onClick={() => setStatusFilter('PARTIALLY_RETURNED')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5 ${
                statusFilter === 'PARTIALLY_RETURNED'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'bg-amber-50 text-amber-700 hover:bg-amber-100 border border-amber-200/60'
              }`}
            >
              Partial
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                  statusFilter === 'PARTIALLY_RETURNED'
                    ? 'bg-white/20 text-white'
                    : 'bg-amber-200 text-amber-900'
                }`}
              >
                {counts.partial}
              </span>
            </button>

            {/* Tab 4: Quality Check (NEW) */}
            <button
              type="button"
              onClick={() => setStatusFilter('QUALITY_CHECK')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5 ${
                statusFilter === 'QUALITY_CHECK'
                  ? 'bg-purple-600 text-white shadow-sm ring-2 ring-purple-300'
                  : 'bg-purple-50 text-purple-700 hover:bg-purple-100 border border-purple-200'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Quality Check
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                  statusFilter === 'QUALITY_CHECK'
                    ? 'bg-white/20 text-white'
                    : 'bg-purple-200 text-purple-900'
                }`}
              >
                {counts.qc}
              </span>
            </button>

            {/* Tab 5: Rework (NEW) */}
            <button
              type="button"
              onClick={() => setStatusFilter('REWORK')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5 ${
                statusFilter === 'REWORK'
                  ? 'bg-rose-600 text-white shadow-sm ring-2 ring-rose-300'
                  : 'bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Rework Queue
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                  statusFilter === 'REWORK'
                    ? 'bg-white/20 text-white'
                    : 'bg-rose-200 text-rose-900'
                }`}
              >
                {counts.rework}
              </span>
            </button>

            {/* Tab 6: Closed DC */}
            <button
              type="button"
              onClick={() => setStatusFilter('CLOSED')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5 ${
                statusFilter === 'CLOSED'
                  ? 'bg-slate-700 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-300/60'
              }`}
            >
              Closed DC
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                  statusFilter === 'CLOSED'
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-200 text-slate-800'
                }`}
              >
                {counts.closed}
              </span>
            </button>
          </div>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap gap-4 text-xs font-medium items-center">
          <span className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full bg-green-600"></div>On Track
          </span>
          <span className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full bg-amber-500"></div>Due Today
          </span>
          <span className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full bg-red-600"></div>Overdue
          </span>
        </div>
      </div>

      {/* Closed DC sub-toggle */}
      {statusFilter === 'CLOSED' && (
        <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setClosedView('DCS')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer ${
              closedView === 'DCS'
                ? 'bg-slate-800 text-white shadow-sm'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            Closed DCs
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                closedView === 'DCS' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-800'
              }`}
            >
              {counts.closed}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setClosedView('REWORK')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer ${
              closedView === 'REWORK'
                ? 'bg-slate-800 text-white shadow-sm'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            Closed Rework
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                closedView === 'REWORK' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-800'
              }`}
            >
              {closedReworkItems.length}
            </span>
          </button>
        </div>
      )}

      {/* Render Rework Queue if Tab 5 selected */}
      {statusFilter === 'REWORK' ? (
        <div className="p-4 bg-slate-50/50">
          <ReworkQueueTable onSelectDc={onSelect} challans={challans} />
        </div>
      ) : statusFilter === 'CLOSED' && closedView === 'REWORK' ? (
        <div className="overflow-x-auto w-full">
          <table className="w-full text-sm text-left whitespace-nowrap">
            <thead className="bg-white border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">Source DC #</th>
                <th className="px-5 py-3">Type</th>
                <th className="px-5 py-3">SC # / PO #</th>
                <th className="px-5 py-3">Item / Material</th>
                <th className="px-5 py-3">Original Vendor</th>
                <th className="px-5 py-3 text-right">Rejected Qty</th>
                <th className="px-5 py-3">QC Remarks</th>
                <th className="px-5 py-3">Closure Reason</th>
                <th className="px-5 py-3">Closed By / At</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {closedReworkItems.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-6 py-12 text-center text-sm text-slate-500">
                    No rework items have been closed without a rework DC.
                  </td>
                </tr>
              ) : (
                closedReworkItems.map((item) => {
                  const typeInfo = getReworkQueueTypeInfo(item.dcType);
                  const matchedDc = challans.find(
                    (c) =>
                      c.id === item.sourceDcId ||
                      (c.challanNumber || c.dcNumber) === item.sourceDcNumber,
                  );
                  return (
                    <tr key={item.id} className="hover:bg-slate-50 transition-colors h-14">
                      <td className="px-5 py-2 font-mono text-xs font-semibold text-slate-900">
                        {item.sourceDcNumber}
                      </td>
                      <td className="px-5 py-2">
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${typeInfo.className}`}>
                          {typeInfo.shortLabel}
                        </span>
                      </td>
                      <td className="px-5 py-2 text-xs">
                        {item.scNumber || item.poNumber ? (
                          <div className="flex flex-col">
                            {item.scNumber && (
                              <span className="font-mono font-bold text-blue-700">{item.scNumber}</span>
                            )}
                            {item.poNumber && (
                              <span className="text-[10px] text-purple-700 font-mono font-semibold">{item.poNumber}</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400 italic text-xs">General / Stock</span>
                        )}
                      </td>
                      <td className="px-5 py-2 max-w-xs">
                        <p className="font-semibold text-slate-900 text-xs truncate" title={item.productName}>
                          {item.productName}
                        </p>
                        {item.partNumber && item.partNumber !== item.productName && (
                          <p className="text-[11px] text-slate-400 font-mono truncate">{item.partNumber}</p>
                        )}
                      </td>
                      <td className="px-5 py-2 text-xs text-slate-700 font-medium">
                        {item.originalVendorName}
                      </td>
                      <td className="px-5 py-2 text-right tabular-nums">
                        <span className="font-mono font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 text-xs">
                          {item.rejectedQty} {item.uom}
                        </span>
                      </td>
                      <td className="px-5 py-2 text-xs text-slate-600 max-w-xs truncate" title={item.qcRemarks || ''}>
                        {item.qcRemarks || <span className="text-slate-400 italic">None noted</span>}
                      </td>
                      <td className="px-5 py-2 text-xs text-slate-800 max-w-sm whitespace-normal break-words">
                        {item.closureReason || <span className="text-slate-400 italic">—</span>}
                      </td>
                      <td className="px-5 py-2 text-xs text-slate-600">
                        <div className="font-medium text-slate-800">
                          {item.closedBy?.name || 'System'}
                        </div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          {item.closedAt ? new Date(item.closedAt).toLocaleString() : '—'}
                        </div>
                      </td>
                      <td className="px-5 py-2 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {matchedDc && (
                            <button
                              type="button"
                              onClick={() => onSelect(matchedDc)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 border border-slate-200 text-slate-700 text-xs font-medium rounded-md hover:bg-slate-200 cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              View DC
                            </button>
                          )}
                          {item.sourceDcId && (
                            <button
                              type="button"
                              onClick={() =>
                                window.open(`/dispatch/delivery-challan/${item.sourceDcId}/print`, '_blank')
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 rounded-md border border-slate-300 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5 text-blue-600" />
                              Print
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : (
        /* Regular DC Custody Table */
        <div className="overflow-x-auto w-full">
          <table className="w-full text-sm text-left whitespace-nowrap">
            <thead className="bg-white border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-6 py-3">DC Number & Type</th>
                <th className="px-6 py-3">Status</th>
                <th className="px-6 py-3">Vendor / Destination</th>
                <th className="px-6 py-3">Custody Split Matrix (10 → 5 → 2/3)</th>
                <th className="px-6 py-3">Items & Materials</th>
                <th className="px-6 py-3">Issue Date</th>
                <th className="px-6 py-3">Target Return & SLA</th>
                <th className="px-6 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {activeChallans.map((dc) => {
                const stats = challanStatsMap.get(dc.id) || getDcItemStats(dc);
                const sla = getSlaStatus(dc.expectedReturnDate, dc.status);
                const SlaIcon = sla.icon;
                const isClosed =
                  dc.status === 'CLOSED' || dc.status === 'RETURNED';

                const dcNum = (dc.dcNumber || dc.challanNumber || '') as string;
                const matchingTargetRw = dcNum ? reworkTargetMap.get(dcNum) : (dc.id ? reworkTargetMap.get(dc.id) : null);
                const isRework = Boolean(matchingTargetRw) ||
                  (dc as any).processName === 'REWORK PROCESSING' ||
                  Boolean((dc as any).isRework) ||
                  Boolean((dc.notes || '').toLowerCase().includes('rework'));
                const sourceDcNumber = matchingTargetRw?.sourceDcNumber || (dc as any).sourceDcNumber || null;
                const effectiveType = matchingTargetRw?.dcType || (dc as any).dcType || dc.type || '';
                const typeInfo = getDcTypeLabel(effectiveType, isRework);

                return (
                  <tr
                    key={dc.id}
                    className="hover:bg-slate-50 transition-colors h-16"
                  >
                    {/* DC Number & Type */}
                    <td className="px-6 py-3 font-medium text-slate-900 font-mono text-xs">
                      <div className="flex flex-col items-start">
                        <span className="font-bold text-slate-900">
                          {dcNum}
                        </span>
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold border mt-0.5 w-fit ${typeInfo.className}`}
                        >
                          {typeInfo.label}
                        </span>
                        {sourceDcNumber && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono font-medium text-amber-800 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200 mt-0.5 w-fit">
                            <RotateCcw className="w-2.5 h-2.5 text-amber-600" />
                            Rework of: {sourceDcNumber}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Status */}
                    <td className="px-6 py-3">
                      {getStatusBadge(dc, stats)}
                    </td>

                    {/* Vendor */}
                    <td className="px-6 py-3 text-slate-700 font-medium">
                      <div className="flex flex-col gap-1 items-start">
                        <span>
                          {(dc as any).vendor?.name ||
                            dc.vendorName ||
                            dc.destinationEntity ||
                            dc.vendorId ||
                            'N/A'}
                        </span>
                        {((dc as any).type === 'SPL_PROCESS' || (dc as any).dcType === 'SPL_PROCESS' || matchingTargetRw?.dcType === 'SPL_PROCESS') && (dc as any).poNumber && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-purple-100 text-purple-800 border border-purple-200 font-mono">
                            PO: {(dc as any).poNumber}
                          </span>
                        )}
                        {/* Sent for rework indicator */}
                        {(() => {
                          const sentReworks = (dc.reworkItems || []).filter(
                            (r: any) => r.reworkStatus === 'RE_DISPATCHED' && r.reworkDcNumber && r.reworkDcNumber !== dcNum
                          );
                          if (sentReworks.length === 0) return null;
                          return sentReworks.map((r: any, rIdx: number) => {
                            const rwTypeInfo = getDcTypeLabel(r.dcType || effectiveType);
                            return (
                              <span
                                key={rIdx}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-purple-50 text-purple-800 border border-purple-200 font-mono"
                              >
                                <RotateCcw className="w-3 h-3 text-purple-600" />
                                Sent for Rework: {r.reworkDcNumber} ({rwTypeInfo.shortLabel})
                              </span>
                            );
                          });
                        })()}
                      </div>
                    </td>

                    {/* Custody Split Matrix Badge (10 -> 5 -> 2/3 Rule) */}
                    <td className="px-6 py-3">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono tabular-nums">
                        <span
                          className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200"
                          title="Original Dispatched Quantity"
                        >
                          Sent: <strong>{stats.totalDispatched}</strong>
                        </span>
                        <span
                          className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold"
                          title="Quality Check Passed Quantity"
                        >
                          Passed: <strong>{stats.totalQcPassed}</strong>
                        </span>
                        {stats.totalQcRejected > 0 && (
                          <span
                            className="px-2 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200 font-semibold"
                            title="Rejected / In Rework Loop"
                          >
                            Rework: <strong>{stats.totalQcRejected}</strong>
                          </span>
                        )}
                        {stats.totalQcPending > 0 && (
                          <span
                            className="px-2 py-0.5 rounded bg-purple-100 text-purple-900 border border-purple-300 font-bold animate-pulse"
                            title="Awaiting Inspector Quality Check"
                          >
                            QC: <strong>{stats.totalQcPending}</strong>
                          </span>
                        )}
                        {stats.pendingVendorQty > 0 && (
                          <span
                            className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200"
                            title="Remaining Balance in Vendor Custody"
                          >
                            Vendor: <strong>{stats.pendingVendorQty}</strong>
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Items & Materials */}
                    <td className="px-6 py-3 text-slate-600 max-w-xs">
                      {dc.items && dc.items.length > 0 ? (() => {
                        const displayItems = collapseSetItemsForDisplay(dc.items);
                        return (
                        <div className="flex flex-col gap-1">
                          {displayItems.slice(0, 2).map((item: any, idx: number) => {
                            const itemDispatched = Number(item.quantityDispatched ?? item.quantity ?? 0);
                            const itemPassed = Number(item.qcPassedQty || 0);
                            const itemRejected = Number(item.qcRejectedQty || 0);
                            const itemDcNumber = dc.challanNumber || dc.dcNumber;
                            const itemActiveRework = (dc.reworkItems || [])
                              .filter(
                                (r: any) =>
                                  r.reworkStatus === 'RE_DISPATCHED' &&
                                  (r.reworkDcNumber === itemDcNumber || r.sourceDcNumber === itemDcNumber) &&
                                  (r.productId === item.productId || r.partNumber === (item.partNumber || item.product?.code)),
                              )
                              .reduce((sum: number, r: any) => sum + Number(r.rejectedQty || 0), 0);
                            const itemSettledRejected = Math.max(0, itemRejected - itemActiveRework);
                            const itemQc = Number(item.qcPendingQty || 0);
                            const itemVendor = Math.max(0, itemDispatched - (itemPassed + itemSettledRejected + itemQc));
                            const hasActivity = itemPassed > 0 || itemRejected > 0 || itemQc > 0;
                            const itemTitle = item.poPartLabel || item.partName || item.partNumber || item.product?.code || item.product?.name || 'Material';

                            return (
                              <div key={idx} className="flex flex-col gap-0.5">
                                <div className="flex items-center gap-1.5 text-xs truncate">
                                  <span className={`inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-sans font-bold border shrink-0 ${typeInfo.className}`}>
                                    {typeInfo.shortLabel}
                                  </span>
                                  <span className="font-semibold text-slate-800 truncate" title={itemTitle}>
                                    {itemTitle}
                                  </span>
                                  <span className="text-slate-500 text-[11px] shrink-0">
                                    ({itemDispatched} {item.__displayUom || item.product?.uom || 'qty'})
                                  </span>
                                  {item.sc?.scNumber && (
                                    <span className="text-[10px] bg-blue-50 text-blue-700 px-1 py-0.2 rounded border border-blue-200 font-mono font-medium shrink-0">
                                      {item.sc.scNumber}
                                    </span>
                                  )}
                                  {isProductionQcMode(item.qcMode) && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toast('Do the QC in Production', { icon: 'ℹ️' });
                                      }}
                                      className="text-[10px] bg-indigo-50 text-indigo-700 px-1.5 py-0.2 rounded border border-indigo-200 font-semibold shrink-0 cursor-pointer hover:bg-indigo-100"
                                      title="Do the QC in Production"
                                    >
                                      Do QC in Production
                                    </button>
                                  )}
                                  {isBothQcMode(item.qcMode) && (
                                    <span className="text-[10px] bg-amber-50 text-amber-800 px-1.5 py-0.2 rounded border border-amber-200 font-semibold shrink-0">
                                      Do QC in Production (RM record-only)
                                    </span>
                                  )}
                                </div>
                                {hasActivity && (
                                  <div className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums text-slate-500 pl-1">
                                    <span className="text-emerald-700 font-medium">P: {itemPassed}</span>
                                    {itemRejected > 0 && (
                                      <span className="text-rose-700 font-medium">R: {itemRejected}</span>
                                    )}
                                    {itemQc > 0 && (
                                      <span className="text-purple-700 font-medium">QC: {itemQc}</span>
                                    )}
                                    {itemVendor > 0 && (
                                      <span className="text-amber-700 font-medium">V: {itemVendor}</span>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                          {displayItems.length > 2 && (
                            <span className="text-[10px] text-slate-400 font-medium pl-1">
                              +{displayItems.length - 2} more item{displayItems.length - 2 > 1 ? 's' : ''}
                            </span>
                          )}
                        </div>
                        );
                      })() : (
                        <span className="text-xs text-slate-400 italic">No materials assigned</span>
                      )}
                    </td>

                    {/* Issue Date */}
                    <td className="px-6 py-3 tabular-nums text-slate-600 text-xs">
                      {dc.dispatchDate
                        ? new Date(dc.dispatchDate).toLocaleDateString()
                        : 'N/A'}
                    </td>

                    {/* Target Return & SLA */}
                    <td className="px-6 py-3">
                      <div className="flex flex-col gap-1">
                        <span className="text-xs text-slate-600 tabular-nums">
                          {dc.expectedReturnDate
                            ? new Date(
                                dc.expectedReturnDate
                              ).toLocaleDateString()
                            : 'N/A'}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium w-fit ${sla.color}`}
                        >
                          <SlaIcon className="w-3 h-3" />
                          {sla.label}
                        </span>
                      </div>
                    </td>

                    {/* Action */}
                    <td className="px-6 py-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {/* Print DC Button */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const rwQuery = matchingTargetRw?.id ? `?reworkId=${matchingTargetRw.id}` : '';
                            window.open(`/dispatch/delivery-challan/${dc.id}/print${rwQuery}`, '_blank');
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-md border border-slate-200 transition-colors shadow-2xs text-xs font-medium cursor-pointer"
                          title="Print Supplier Delivery Challan"
                        >
                          <Printer className="w-3.5 h-3.5 text-slate-500" />
                          <span>Print</span>
                        </button>

                        {(() => {
                          const qcAction = getDcQcActionState(dc.items);
                          if (qcAction === 'DO_QC_IN_PRODUCTION') {
                            return (
                              <button
                                type="button"
                                onClick={() => toast('Do the QC in Production', { icon: 'ℹ️' })}
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-semibold rounded-md cursor-pointer hover:bg-indigo-100"
                                title="All pending-QC lines on this DC are managed by Production QC"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                                Do QC in Production
                              </button>
                            );
                          }
                          if (qcAction === 'INSPECT_QC') {
                            return (
                              <button
                                type="button"
                                onClick={() =>
                                  onInspectQc ? onInspectQc(dc) : onSelect(dc)
                                }
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-purple-600 text-white text-xs font-semibold rounded-md hover:bg-purple-700 transition-colors shadow-sm ring-1 ring-purple-700 cursor-pointer"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                                Inspect QC
                              </button>
                            );
                          }
                          if (isClosed) {
                            return (
                              <button
                                type="button"
                                onClick={() => onSelect(dc)}
                                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 bg-slate-100 border border-slate-200 text-slate-700 text-xs font-medium rounded-md hover:bg-slate-200 hover:text-slate-900 transition-colors shadow-sm cursor-pointer"
                              >
                                <Eye className="w-3 h-3 text-slate-500" />
                                View DC
                              </button>
                            );
                          }
                          return (
                            <button
                              type="button"
                              onClick={() => onSelect(dc)}
                              className="inline-flex items-center justify-center gap-1 px-3 py-1.5 bg-white border border-slate-200 text-slate-700 text-xs font-medium rounded-md hover:bg-slate-50 hover:text-primary transition-colors focus:outline-none focus:ring-2 focus:ring-slate-200 shadow-sm cursor-pointer"
                            >
                              Process Return
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          );
                        })()}

                        {onDeleteDc && !isClosed && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteDc(dc);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-red-600 hover:text-red-700 hover:bg-red-50 rounded-md border border-red-200 transition-colors shadow-2xs text-xs font-medium cursor-pointer"
                            title="Delete Delivery Challan"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-red-500" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {activeChallans.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-6 py-12 text-center text-sm text-slate-500"
                  >
                    No delivery challans match your criteria.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
