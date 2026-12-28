import { useEffect, useState, useMemo } from 'react';
import { useForm, FormProvider, Controller, useFieldArray } from 'react-hook-form';
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Loader2, Lock, Plus, Trash2, Printer, CheckCircle2, Info, AlertTriangle } from 'lucide-react';
import { deliveryChallanApi, api, unwrapList } from '../../services/api';
import { DispatchPayloadGrid } from './DispatchPayloadGrid';
import { SearchSelect } from '../ui/SearchSelect';
import { VendorSlaSelector } from '../dc/VendorSlaSelector';
import { DcLockModal } from '../dc/DcLockModal';
import { getQcModeLabel, isBothQcMode, isProductionQcMode } from '../../utils/vendorDcQcMode';
import type { ProductLockConflict } from '../../types/delivery-challan.dto';

interface PendingVendorDcRequest {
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
}

interface SelectedRequestState {
  selectedScId: string;
  pickedRmChoice: string; // '' | 'sc_assembly' | rm_items.id
  batchNumber: string;
  description: string;
}

interface RmMatchResult {
  status: 'NO_SC' | 'UNIQUE_RM' | 'UNIQUE_SC' | 'AMBIGUOUS' | 'NONE';
  matchedRm?: any;
  partName?: string;
  productId?: string | null;
  scRmItems: any[];
}

function normIgnoreCaseSpaces(value?: string | null): string {
  return String(value ?? '').replace(/\s+/g, '').toUpperCase();
}

function resolveRmMatchForRequest(req: PendingVendorDcRequest, sc: any): RmMatchResult {
  if (!sc) {
    return { status: 'NO_SC', scRmItems: [] };
  }
  const scRmItems: any[] = (sc?.rmRequest?.items as any[]) || [];
  const hasRmItems = scRmItems.length > 0;
  const reqNorm = normIgnoreCaseSpaces(req.productName);

  if (hasRmItems) {
    const matchedRmItems = reqNorm
      ? scRmItems.filter((r: any) => {
          const pName = normIgnoreCaseSpaces(r.partName || r.part_name);
          const mat = normIgnoreCaseSpaces(r.material);
          return pName === reqNorm || mat === reqNorm;
        })
      : [];

    const distinctProductKeys = new Set<string>();
    for (const r of matchedRmItems) {
      const mappedPid = r.mappedProductId || r.mapped_product_id;
      distinctProductKeys.add(
        mappedPid
          ? `PID:${mappedPid}`
          : `NAME:${normIgnoreCaseSpaces(r.partName || r.part_name || r.material)}`,
      );
    }

    if (matchedRmItems.length > 0 && distinctProductKeys.size === 1) {
      const matchedRm = matchedRmItems[0];
      const partName = String(
        matchedRm.partName || matchedRm.part_name || matchedRm.material || '',
      ).trim();
      if (!partName) {
        return { status: 'NONE', scRmItems };
      }
      return {
        status: 'UNIQUE_RM',
        matchedRm,
        partName,
        productId: matchedRm.mappedProductId || matchedRm.mapped_product_id || null,
        scRmItems,
      };
    }
    if (distinctProductKeys.size > 1) {
      return { status: 'AMBIGUOUS', scRmItems };
    }
    return { status: 'NONE', scRmItems };
  }

  const scMatches = Boolean(reqNorm && normIgnoreCaseSpaces(sc.productName) === reqNorm);
  if (scMatches) {
    return {
      status: 'UNIQUE_SC',
      partName: String(sc.productName || '').trim(),
      productId: null,
      scRmItems,
    };
  }
  return { status: 'NONE', scRmItems };
}

function isBlankManualBlock(block: any): boolean {
  if (block?.scId?.trim?.() || block?.processName?.trim?.() || block?.processId?.trim?.()) {
    return false;
  }
  const items = block?.items || [];
  return items.every((it: any) => {
    const qtyNum = Number(it?.quantity);
    const hasQty =
      it?.quantity !== '' &&
      it?.quantity !== null &&
      it?.quantity !== undefined &&
      !isNaN(qtyNum) &&
      qtyNum > 0;
    return (
      !it?.productId &&
      !hasQty &&
      !it?.batchNumber?.trim?.() &&
      !it?.description?.trim?.()
    );
  });
}

export function Type1DispatchWizard() {
  const queryClient = useQueryClient();

  const methods = useForm<any>({
    defaultValues: {
      type: 'PRODUCTION_PROCESS_OUTWARD',
      vendorId: '',
      expectedReturnDate: '',
      notes: 'HT AND RETURN',
      scBlocks: [
        {
          scId: '',
          processName: '',
          processId: '',
          items: [{ productId: '', binId: '', batchNumber: '', quantity: '' as any, description: '' }]
        }
      ]
    },
    mode: 'onChange'
  });

  const { register, watch, setValue, handleSubmit, formState: { isValid }, control } = methods;

  const vendorId = watch('vendorId');
  const scBlocks = watch('scBlocks');
  
  const { fields: blockFields, append: appendBlock, remove: removeBlock } = useFieldArray({
    control,
    name: 'scBlocks'
  });

  const { data: vendorList } = useQuery({ 
    queryKey: ['vendors'], 
    queryFn: async () => unwrapList(await api.get<any[]>('/api/vendors?isActive=true')) 
  });

  const sortedVendorList = useMemo(() => {
    if (!vendorList) return [];
    return (vendorList as any[])
      .slice()
      .sort((a, b) => {
        const numA = parseInt((a.code || '').replace(/\D/g, ''), 10);
        const numB = parseInt((b.code || '').replace(/\D/g, ''), 10);
        if (!isNaN(numA) && !isNaN(numB) && numA !== numB) {
          return numA - numB;
        }
        return (a.name || '').localeCompare(b.name || '');
      });
  }, [vendorList]);

  const { data: scList } = useQuery({ queryKey: ['sc'], queryFn: async () => unwrapList(await api.get<any[]>('/api/sc')) });
  const { data: processList } = useQuery({ queryKey: ['processes'], queryFn: async () => unwrapList(await api.get<any[]>('/api/production-processes')) });
  const { data: slaList } = useQuery({ queryKey: ['vendor-slas'], queryFn: async () => unwrapList(await api.get<any[]>('/api/vendors/slas')) });

  // Auto-calculate expected return date from real SLA slaDays
  // Using the first processId as the driver for SLA, if it exists
  const firstProcessId = scBlocks?.[0]?.processId;
  useEffect(() => {
    if (vendorId) {
      if (firstProcessId && slaList && slaList.length > 0) {
        const sla = slaList.find((s: any) => s.vendorId === vendorId && s.processId === firstProcessId);
        if (sla?.slaDays) {
          const date = new Date();
          date.setDate(date.getDate() + Number(sla.slaDays));
          setValue('expectedReturnDate', date.toISOString().split('T')[0]);
          return;
        }
      }
      // Fallback: 7 days default SLA
      const date = new Date();
      date.setDate(date.getDate() + 7);
      setValue('expectedReturnDate', date.toISOString().split('T')[0]);
    }
  }, [vendorId, firstProcessId, slaList, setValue]);

  const [generatedDc, setGeneratedDc] = useState<any | null>(null);

  // Selected Production requests (keyed by requestId)
  const [selectedRequests, setSelectedRequests] = useState<Record<string, SelectedRequestState>>({});

  // Manual line duplicate / link suggestion modal (D4)
  const [manualDupWarning, setManualDupWarning] = useState<{
    groups: Array<{
      manualItemIdx: number;
      manualLabel: string;
      hasGradeTag: boolean;
      candidates: Array<{
        req: PendingVendorDcRequest;
        vendorMatch: boolean;
        qtyMatch: boolean;
        exactProductMatch: boolean;
        eligible: boolean;
      }>;
    }>;
    payload: any;
  } | null>(null);
  const [modalLinkChoices, setModalLinkChoices] = useState<Record<number, string>>({});

  // Product-level Lock Modal state
  const [lockConflicts, setLockConflicts] = useState<ProductLockConflict[]>([]);
  const [showLockModal, setShowLockModal] = useState(false);

  const { data: vrFlagStatus } = useQuery<{ enabled: boolean; vendorDcV2Enabled?: boolean }>({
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
  const vendorRequestsEnabled =
    vrFlagStatus?.enabled === true && vrFlagStatus?.vendorDcV2Enabled === true;

  const { data: allPendingRequests = [] } = useQuery<PendingVendorDcRequest[]>({
    queryKey: ['vendor-dc-requests', 'PENDING', 'ALL_VENDORS'],
    queryFn: async () =>
      unwrapList(
        await api.get<PendingVendorDcRequest[]>(
          '/api/vendor-dc-requests?status=PENDING',
        ),
      ),
    enabled: vendorRequestsEnabled,
    staleTime: 10000,
  });

  const { data: pendingRequests = [], isLoading: pendingLoading } = useQuery<PendingVendorDcRequest[]>({
    queryKey: ['vendor-dc-requests', 'PENDING', vendorId],
    queryFn: async () =>
      unwrapList(
        await api.get<PendingVendorDcRequest[]>(
          `/api/vendor-dc-requests?status=PENDING&vendorId=${encodeURIComponent(vendorId)}`,
        ),
      ),
    enabled: vendorRequestsEnabled && Boolean(vendorId),
    staleTime: 10000,
  });

  // Reset ticked requests whenever vendor changes
  useEffect(() => {
    setSelectedRequests({});
  }, [vendorId]);

  const getEffectiveRequestInfo = (
    req: PendingVendorDcRequest,
    sel?: SelectedRequestState,
  ) => {
    const effectiveScId = req.rmScId || sel?.selectedScId || '';
    const sc = (scList as any[])?.find((s: any) => s.id === effectiveScId) || null;
    const match = resolveRmMatchForRequest(req, sc);

    let resolvedPartName = '';
    let resolvedProductId: string | null = null;
    let resolvedRmItemId: string | undefined = undefined;
    let useScAssembly = false;
    let isRmResolved = false;

    const hasRmItems = match.scRmItems.length > 0;

    if (sel?.pickedRmChoice === 'sc_assembly' && sc && !hasRmItems) {
      resolvedPartName = String(sc.productName || '').trim();
      resolvedProductId = null;
      useScAssembly = true;
      isRmResolved = Boolean(resolvedPartName);
    } else if (sel?.pickedRmChoice && sel.pickedRmChoice !== 'sc_assembly' && sc) {
      const pickedRm = match.scRmItems.find((r: any) => r.id === sel.pickedRmChoice);
      if (pickedRm) {
        resolvedPartName = String(
          pickedRm.partName ||
            pickedRm.part_name ||
            pickedRm.material ||
            (hasRmItems ? '' : sc.productName) ||
            '',
        ).trim();
        resolvedProductId = pickedRm.mappedProductId || pickedRm.mapped_product_id || null;
        resolvedRmItemId = pickedRm.id;
        isRmResolved = Boolean(resolvedPartName);
      }
    } else if (match.status === 'UNIQUE_RM' && match.matchedRm) {
      resolvedPartName = match.partName || '';
      resolvedProductId = match.productId || null;
      resolvedRmItemId = match.matchedRm.id;
      isRmResolved = Boolean(resolvedPartName);
    } else if (match.status === 'UNIQUE_SC' && !hasRmItems) {
      resolvedPartName = match.partName || '';
      resolvedProductId = null;
      useScAssembly = false;
      isRmResolved = Boolean(resolvedPartName);
    }

    const fallbackProdKey = normIgnoreCaseSpaces(resolvedPartName || req.productName);
    const lockScKey = effectiveScId || `SCNUM:${normIgnoreCaseSpaces(req.scNumber)}`;
    const lockKey = resolvedProductId
      ? `${lockScKey}|PID:${resolvedProductId}`
      : `${lockScKey}|NAME:${fallbackProdKey}`;

    return {
      effectiveScId,
      sc,
      match,
      resolvedPartName,
      resolvedProductId,
      resolvedRmItemId,
      useScAssembly,
      isRmResolved,
      needsRmPick: Boolean(sc && !isRmResolved),
      lockScKey,
      lockKey,
      fallbackProdKey,
    };
  };

  const selectedEntries = useMemo(() => {
    return pendingRequests
      .filter((r) => Boolean(selectedRequests[r.requestId]))
      .map((req) => {
        const sel = selectedRequests[req.requestId];
        return {
          req,
          sel,
          info: getEffectiveRequestInfo(req, sel),
        };
      });
  }, [pendingRequests, selectedRequests, scList]);

  const selectedCount = selectedEntries.length;

  const doesConflictWithSelected = (
    candidateReq: PendingVendorDcRequest,
    candidateSel?: SelectedRequestState,
    excludeRequestId?: string,
  ): boolean => {
    const candInfo = getEffectiveRequestInfo(candidateReq, candidateSel);
    return selectedEntries.some((entry) => {
      if (excludeRequestId && entry.req.requestId === excludeRequestId) return false;
      if (candInfo.lockScKey !== entry.info.lockScKey) return false;
      if (candInfo.resolvedProductId && entry.info.resolvedProductId) {
        return candInfo.resolvedProductId === entry.info.resolvedProductId;
      }
      return candInfo.fallbackProdKey === entry.info.fallbackProdKey;
    });
  };

  const hasSelectedDuplicate = useMemo(() => {
    return selectedEntries.some((entry) =>
      doesConflictWithSelected(entry.req, entry.sel, entry.req.requestId),
    );
  }, [selectedEntries]);

  const allSelectedValid = useMemo(() => {
    return selectedEntries.every(
      (entry) => Boolean(entry.info.effectiveScId) && entry.info.isRmResolved,
    );
  }, [selectedEntries]);

  const touchedManualBlocksValid = useMemo(() => {
    const blocks = scBlocks || [];
    return blocks.every((block: any) => {
      if (selectedCount > 0 && isBlankManualBlock(block)) return true;
      if (!block?.scId) return false;
      const items = block?.items || [];
      if (items.length === 0) return false;
      return items.every((it: any) => {
        const q = Number(it?.quantity);
        return !isNaN(q) && q > 0;
      });
    });
  }, [scBlocks, selectedCount]);

  const expectedReturnDateVal = watch('expectedReturnDate');
  const canSubmit =
    selectedCount === 0
      ? isValid
      : Boolean(
          vendorId &&
            expectedReturnDateVal &&
            allSelectedValid &&
            !hasSelectedDuplicate &&
            touchedManualBlocksValid,
        );

  const groupedSelectedEntries = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        scLabel: string;
        poNumber: string | null;
        operationName: string;
        entries: typeof selectedEntries;
      }
    >();
    for (const entry of selectedEntries) {
      const scLabel = entry.info.sc?.scNumber || entry.req.scNumber;
      const groupKey = `${entry.info.lockScKey}::${normIgnoreCaseSpaces(entry.req.operationName)}`;
      if (!map.has(groupKey)) {
        map.set(groupKey, {
          key: groupKey,
          scLabel,
          poNumber: entry.req.poNumber || entry.info.sc?.purchaseOrder?.poNumber || null,
          operationName: entry.req.operationName,
          entries: [],
        });
      }
      map.get(groupKey)!.entries.push(entry);
    }
    return Array.from(map.values());
  }, [selectedEntries]);

  const toggleSelectRequest = (req: PendingVendorDcRequest) => {
    setSelectedRequests((prev) => {
      if (prev[req.requestId]) {
        const next = { ...prev };
        delete next[req.requestId];
        return next;
      }
      if (doesConflictWithSelected(req)) {
        return prev;
      }
      return {
        ...prev,
        [req.requestId]: {
          selectedScId: req.rmScId || '',
          pickedRmChoice: '',
          batchNumber: '',
          description: '',
        },
      };
    });
  };

  const updateSelectedRequest = (
    requestId: string,
    patch: Partial<SelectedRequestState>,
  ) => {
    setSelectedRequests((prev) => {
      const existing = prev[requestId];
      if (!existing) return prev;
      return {
        ...prev,
        [requestId]: { ...existing, ...patch },
      };
    });
  };

  const createDcMutation = useMutation({
    mutationFn: (data: any) => deliveryChallanApi.create(data),
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ['delivery-challans'] });
      queryClient.invalidateQueries({ queryKey: ['vendor-dc-requests'] });
      queryClient.invalidateQueries({ queryKey: ['vendor-dc-requests-pending-count'] });
      setSelectedRequests({});
      setManualDupWarning(null);
      const dcNum = res.challanNumber || res.dcNumber || 'DC';
      toast.success(`Delivery Challan ${dcNum} locked successfully!`);
      setGeneratedDc(res);
    },
    onError: (error: any) => {
      const errorData = error.response?.data;
      const lockError =
        errorData?.error?.code === 'DC_PRODUCT_LOCKED'
          ? errorData.error
          : errorData?.code === 'DC_PRODUCT_LOCKED'
          ? errorData
          : null;

      if (lockError && Array.isArray(lockError.conflicts) && lockError.conflicts.length > 0) {
        setLockConflicts(lockError.conflicts);
        setShowLockModal(true);
        return;
      }

      const rawMsg =
        errorData?.message ||
        errorData?.error?.message ||
        error?.data?.message ||
        error?.message;
      const msgText = Array.isArray(rawMsg) ? rawMsg.join(', ') : rawMsg;

      const status = error.response?.status;
      if (status === 400) {
        toast.error(msgText || 'Insufficient stock or validation failure', { style: { background: '#FEF2F2', color: '#B91C1C' } });
      } else if (status === 409) {
        toast.error(msgText || 'Request conflict — refresh and retry', { style: { background: '#FEF2F2', color: '#B91C1C' } });
      } else if (status === 403) {
        toast.error('Unauthorized DC Generation Attempt', { style: { background: '#FEF2F2', color: '#B91C1C' } });
      } else {
        toast.error(msgText || 'Failed to generate DC', { style: { background: '#FEF2F2', color: '#B91C1C' } });
      }
    }
  });

  const onSubmit = (data: any) => {
    const manualBlocksToSubmit =
      selectedCount > 0
        ? (data.scBlocks || []).filter((b: any) => !isBlankManualBlock(b))
        : data.scBlocks || [];

    const linkedItems = selectedEntries.map((entry) => ({
      requestId: entry.req.requestId,
      scId: entry.info.effectiveScId,
      rmItemId: entry.info.resolvedRmItemId || undefined,
      productId: entry.info.resolvedProductId || undefined,
      useScAssembly: entry.info.useScAssembly ? true : undefined,
      partNumber: entry.info.sc?.scNumber || entry.req.scNumber,
      partName: entry.info.resolvedPartName,
      processName: entry.req.operationName,
      batchNumber: entry.sel.batchNumber?.trim() || undefined,
      description: entry.sel.description?.trim() || undefined,
      quantityDispatched: Number(entry.req.quantity),
    }));

    const manualItems = manualBlocksToSubmit.flatMap((block: any) => {
      const targetSc = (scList as any[])?.find((s: any) => s.id === block.scId);
      const scRmItems = (targetSc?.rmRequest?.items as any[]) || [];

      return (block.items || []).map((item: any) => {
        let resolvedPartNumber = item.partNumber?.trim() || undefined;
        let resolvedPartName = item.partName?.trim() || undefined;
        let resolvedProductId = item.productId || undefined;
        let resolvedRmItemId: string | undefined = undefined;

        if (item.scItemId === 'sc_assembly') {
          resolvedPartNumber = targetSc?.scNumber || resolvedPartNumber;
          resolvedPartName = targetSc?.productName || resolvedPartName;
          resolvedProductId = undefined;
          resolvedRmItemId = undefined;
        } else if (item.scItemId) {
          resolvedRmItemId = item.scItemId;
          const matchedRmItem = scRmItems.find((it: any) => it.id === item.scItemId);
          if (matchedRmItem) {
            resolvedPartNumber = targetSc?.scNumber ? String(targetSc.scNumber).trim() : (resolvedPartNumber || '');
            resolvedPartName = matchedRmItem.partName || matchedRmItem.part_name || matchedRmItem.material || resolvedPartName;
            resolvedProductId = matchedRmItem.mappedProductId || matchedRmItem.mapped_product_id || resolvedProductId;
          }
        }

        return {
          ...item,
          productId: resolvedProductId || undefined,
          rmItemId: resolvedRmItemId,
          binId: item.binId || undefined,
          scId: block.scId,
          processId: block.processId || undefined,
          processName: block.processName?.trim() || manualBlocksToSubmit?.[0]?.processName?.trim() || undefined,
          partNumber: resolvedPartNumber,
          partName: resolvedPartName,
          description: item.description?.trim() || undefined,
          batchNumber: item.batchNumber?.trim() || undefined,
          quantityDispatched: Number(item.quantity),
        };
      });
    });

    const mainProcessName =
      manualBlocksToSubmit?.[0]?.processName?.trim() ||
      selectedEntries[0]?.req.operationName ||
      undefined;

    const payload = {
      type: data.type,
      vendorId: data.vendorId,
      dispatchDate: new Date().toISOString(),
      expectedReturnDate: data.expectedReturnDate,
      notes: data.notes?.trim() || undefined,
      processName: mainProcessName,
      items: [...linkedItems, ...manualItems],
    };

    // D4: Suggest pending requests matching any manual line (same SC + fuzzy product, HM/LM excluded).
    // Never auto-select or auto-link; "Link & Submit DC" allowed only when vendor AND qty match.
    const suggestionPool = allPendingRequests.filter(
      (req) => !selectedRequests[req.requestId],
    );
    if (vendorRequestsEnabled && suggestionPool.length > 0 && manualItems.length > 0) {
      const extractGrade = (s?: string | null): 'HM' | 'LM' | null => {
        const up = (s || '').toUpperCase();
        const hasHm = /\bHM\b/.test(up);
        const hasLm = /\bLM\b/.test(up);
        if (hasHm && !hasLm) return 'HM';
        if (hasLm && !hasHm) return 'LM';
        return null;
      };
      const isFuzzyProdMatch = (a?: string | null, b?: string | null): boolean => {
        const na = normIgnoreCaseSpaces(a);
        const nb = normIgnoreCaseSpaces(b);
        if (!na || !nb) return false;
        const ga = extractGrade(na);
        const gb = extractGrade(nb);
        if ((ga === 'HM' && gb === 'LM') || (ga === 'LM' && gb === 'HM')) {
          return false;
        }
        if (na === nb) return true;
        if (na.includes(nb) || nb.includes(na)) return true;
        const tokA = na.split(/[^A-Z0-9.]+/).filter((t) => t.length >= 2);
        const tokB = nb.split(/[^A-Z0-9.]+/).filter((t) => t.length >= 2);
        if (tokA.length === 0 || tokB.length === 0) return false;
        const [shorter, longer] = tokA.length <= tokB.length ? [tokA, new Set(tokB)] : [tokB, new Set(tokA)];
        return shorter.every((t) => longer.has(t));
      };

      const groups: Array<{
        manualItemIdx: number;
        manualLabel: string;
        hasGradeTag: boolean;
        candidates: Array<{
          req: PendingVendorDcRequest;
          vendorMatch: boolean;
          qtyMatch: boolean;
          exactProductMatch: boolean;
          eligible: boolean;
        }>;
      }> = [];

      manualItems.forEach((mItem: any, manualItemIdx: number) => {
        const manualSc = (scList as any[])?.find((s: any) => s.id === mItem.scId);
        const manualRm = mItem.rmItemId
          ? ((manualSc?.rmRequest?.items as any[]) || []).find((r: any) => r.id === mItem.rmItemId)
          : null;
        const manualProdName = mItem.partName || '';
        const manualMatName = manualRm?.material || '';
        const hasGradeTag = Boolean(extractGrade(manualProdName) || extractGrade(manualMatName));

        const candidates: Array<{
          req: PendingVendorDcRequest;
          vendorMatch: boolean;
          qtyMatch: boolean;
          exactProductMatch: boolean;
          eligible: boolean;
        }> = [];

        for (const req of suggestionPool) {
          const sameSc =
            (req.rmScId && req.rmScId === mItem.scId) ||
            (!req.rmScId &&
              normIgnoreCaseSpaces(req.scNumber) === normIgnoreCaseSpaces(manualSc?.scNumber));
          if (!sameSc) continue;

          const prodMatched =
            isFuzzyProdMatch(manualProdName, req.productName) ||
            (manualMatName ? isFuzzyProdMatch(manualMatName, req.productName) : false);
          if (!prodMatched) continue;

          const vendorMatch = req.vendorId === data.vendorId;
          const qtyMatch = Math.abs(Number(req.quantity) - Number(mItem.quantityDispatched)) <= 0.0001;
          const exactProductMatch =
            normIgnoreCaseSpaces(manualProdName) === normIgnoreCaseSpaces(req.productName) ||
            (Boolean(manualMatName) &&
              normIgnoreCaseSpaces(manualMatName) === normIgnoreCaseSpaces(req.productName));

          candidates.push({
            req,
            vendorMatch,
            qtyMatch,
            exactProductMatch,
            eligible: vendorMatch && qtyMatch,
          });
        }

        if (candidates.length > 0) {
          candidates.sort((a, b) => Number(b.eligible) - Number(a.eligible));
          groups.push({
            manualItemIdx,
            manualLabel: `${manualSc?.scNumber || mItem.partNumber || 'SC'} — ${mItem.partName || 'Item'} (Qty ${mItem.quantityDispatched})`,
            hasGradeTag,
            candidates,
          });
        }
      });

      if (groups.length > 0) {
        setModalLinkChoices({});
        setManualDupWarning({ groups, payload });
        return;
      }
    }

    createDcMutation.mutate(payload);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    if (selectedCount === 0) {
      return handleSubmit(onSubmit)(e);
    }
    e.preventDefault();
    if (!canSubmit) {
      if (hasSelectedDuplicate) {
        toast.error('Same SC & product already selected; raise on a separate DC after inward.');
      } else if (!allSelectedValid) {
        toast.error('Please select the required SC / RM item for each ticked Production request.');
      } else if (!touchedManualBlocksValid) {
        toast.error('Please complete or clear the touched manual dispatch group.');
      }
      return;
    }
    onSubmit(methods.getValues());
  };

  return (
    <div className="w-full pb-12 space-y-6">
      {/* Post-Generation Success Card with Print Action */}
      {generatedDc && (
        <div className="mb-8 p-6 bg-blue-50 border border-blue-200 rounded-xl shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-6 h-6 text-blue-600 mt-0.5 shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-blue-950">
                  Delivery Challan Generated: <span className="font-mono text-blue-700">{generatedDc.challanNumber || generatedDc.dcNumber}</span>
                </h3>
                <p className="text-xs text-blue-800 mt-1">
                  External processing dispatch is authorized and tracked in the DC Movement WIP ledger (no warehouse stock deduction).
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setGeneratedDc(null)}
                className="px-4 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 rounded-lg border border-blue-200 bg-white transition-colors cursor-pointer"
              >
                Create Another DC
              </button>
              <button
                type="button"
                onClick={() => window.open(`/dispatch/delivery-challan/${generatedDc.id}/print`, '_blank')}
                className="inline-flex items-center gap-2 px-5 py-2 bg-blue-600 text-white text-xs font-bold rounded-lg hover:bg-blue-700 shadow-xs transition-colors cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Print Supplier DC
              </button>
            </div>
          </div>
        </div>
      )}

      <FormProvider {...methods}>
        <form id="dc-wizard-form" onSubmit={handleFormSubmit} className="space-y-6">
          
          {/* Stock Boundary Notice */}
          <div className="p-4 bg-amber-50/90 border border-amber-200 rounded-xl flex items-start gap-3 shadow-xs text-amber-900">
            <Info className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
            <div className="text-sm leading-relaxed">
              <span className="font-semibold text-amber-950">Stock Boundary Notice: </span>
              Type 1 dispatch tracks WIP externally. Raw stock balance is not reduced — material was already issued to production.
            </div>
          </div>

          {/* Section 1: Vendor & Date (Global DC Level) */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6">
            <h2 className="text-[15px] font-semibold text-slate-900 mb-6 uppercase tracking-wide border-b border-slate-100 pb-4">
              Vendor Authorization
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Authorized External Vendor</label>
                <Controller
                  name="vendorId"
                  control={methods.control}
                  rules={{ required: 'Vendor is required' }}
                  render={({ field }) => (
                    <SearchSelect
                      value={field.value}
                      onChange={(val) => {
                        field.onChange(val);
                        // If vendor has only one SLA process, auto-select it for convenience
                        const vendorSlas = slaList?.filter((s: any) => s.vendorId === val) || [];
                        if (vendorSlas.length === 1) {
                          setValue('scBlocks.0.processId', vendorSlas[0].processId, { shouldValidate: true });
                          if (vendorSlas[0].slaDays) {
                            const date = new Date();
                            date.setDate(date.getDate() + Number(vendorSlas[0].slaDays));
                            setValue('expectedReturnDate', date.toISOString().split('T')[0], { shouldValidate: true });
                          }
                        }
                      }}
                      placeholder="Select Vendor..."
                      options={
                        sortedVendorList.map((v: any) => ({
                          id: v.id,
                          primary: v.name,
                          secondary: v.code ? `[${v.code}] ${v.category || ''}`.trim() : (v.category || ''),
                        }))
                      }
                    />
                  )}
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-slate-700">Expected Return Date</label>
                  {vendorId && (
                    <VendorSlaSelector
                      vendorId={vendorId}
                      processId={firstProcessId}
                      slaList={slaList}
                      badgeMode={true}
                    />
                  )}
                </div>
                <input
                  type="date"
                  {...register('expectedReturnDate', { required: 'Expected Return Date is required' })}
                  className="w-full h-10 px-3.5 rounded-lg bg-white border border-slate-200 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent tabular-nums cursor-pointer"
                />
                <p className="mt-1 text-[11px] text-slate-500">Universal SLA date. Auto-calculated based on process SLA or system default (7 days).</p>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-slate-100">
              <label className="block text-sm font-medium text-slate-700 mb-1">Remarks</label>
              <input
                type="text"
                {...register('notes')}
                placeholder="Enter remarks (e.g. HT AND RETURN)..."
                className="w-full h-10 px-3.5 rounded-lg bg-white border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
              />
              <p className="mt-1 text-[11px] text-slate-500">Printed directly in the Remarks section on the physical Supplier DC.</p>
            </div>
          </div>

          {/* Section 1.5: Pending Vendor DC Requests from Production */}
          {vendorRequestsEnabled && vendorId && (
            <div className="bg-white border border-indigo-200 rounded-xl shadow-sm p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-indigo-600" />
                  <h2 className="text-[15px] font-semibold text-slate-900 uppercase tracking-wide">
                    Pending from Production ({pendingRequests.length})
                  </h2>
                </div>
                {selectedCount > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 text-indigo-800">
                    {selectedCount} selected
                  </span>
                )}
              </div>

              {pendingLoading ? (
                <div className="text-xs text-slate-500 flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Loading pending requests for selected vendor...
                </div>
              ) : pendingRequests.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No pending Production requests for this vendor.
                </p>
              ) : (
                <div className="space-y-2">
                  {pendingRequests.map((req) => {
                    const isChecked = Boolean(selectedRequests[req.requestId]);
                    const conflicts = !isChecked && doesConflictWithSelected(req);
                    return (
                      <label
                        key={req.requestId}
                        className={`flex flex-wrap items-start gap-3 p-3 rounded-lg border text-xs transition-colors ${
                          isChecked
                            ? 'bg-indigo-50 border-indigo-300 cursor-pointer'
                            : conflicts
                            ? 'bg-slate-50 border-amber-200 opacity-75 cursor-not-allowed'
                            : 'bg-white border-slate-200 hover:bg-slate-50 cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={conflicts}
                          onChange={() => toggleSelectRequest(req)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <div className="flex-1 min-w-[200px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-slate-900">{req.scNumber}</span>
                            {req.poNumber && (
                              <span className="font-mono text-[11px] text-slate-500">({req.poNumber})</span>
                            )}
                            <span className="font-semibold text-slate-800">{req.productName}</span>
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                              {req.operationName}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px] font-mono font-bold">
                              Qty: {Number(req.quantity)}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                              {req.qcMode || req.verificationMode}
                            </span>
                            {req.vendorName && (
                              <span className="text-[11px] text-slate-500">
                                {req.vendorName}
                              </span>
                            )}
                            <span
                              className="font-mono text-[10px] text-slate-400"
                              title={req.requestId}
                            >
                              {req.requestId.slice(0, 8)}...
                            </span>
                            {isProductionQcMode(req.qcMode) && (
                              <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-semibold">
                                {getQcModeLabel(req.qcMode, req.verificationMode)}
                              </span>
                            )}
                            {isBothQcMode(req.qcMode) && (
                              <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                {getQcModeLabel(req.qcMode, req.verificationMode)}
                              </span>
                            )}
                            {!req.rmScId && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">
                                Pick RM SC required
                              </span>
                            )}
                          </div>
                          {conflicts && (
                            <p className="mt-1 text-[11px] font-semibold text-amber-700 flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              Same SC &amp; product already selected; raise on a separate DC after inward.
                            </p>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              {/* Grouped Locked Lines */}
              {groupedSelectedEntries.length > 0 && (
                <div className="pt-4 border-t border-slate-100 space-y-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-800">
                    Selected Production Requests (Locked Lines)
                  </h3>
                  {groupedSelectedEntries.map((group) => (
                    <div
                      key={group.key}
                      className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-indigo-100">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-indigo-900">
                            SC: {group.scLabel}
                          </span>
                          {group.poNumber && (
                            <span className="font-mono text-indigo-700/80">({group.poNumber})</span>
                          )}
                          <span className="text-indigo-300">•</span>
                          <span className="font-semibold text-indigo-900">
                            Operation: {group.operationName}
                          </span>
                        </div>
                        <span className="text-[11px] font-medium text-indigo-700">
                          {group.entries.length} line{group.entries.length === 1 ? '' : 's'}
                        </span>
                      </div>

                      {group.entries.map(({ req, sel, info }) => {
                        const rowDupConflict = doesConflictWithSelected(req, sel, req.requestId);
                        const rmSelectValue =
                          sel.pickedRmChoice ||
                          (info.match.status === 'UNIQUE_RM' && info.match.matchedRm
                            ? info.match.matchedRm.id
                            : info.match.status === 'UNIQUE_SC'
                            ? 'sc_assembly'
                            : '');
                        return (
                          <div
                            key={req.requestId}
                            className="bg-white border border-indigo-200 rounded-lg p-3.5 space-y-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                                  <Lock className="w-3 h-3" />
                                  Locked Request
                                </span>
                                <span className="font-mono text-[11px] text-slate-500">
                                  {req.requestId.slice(0, 8)}...
                                </span>
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                                  {req.qcMode || req.verificationMode}
                                </span>
                                {isProductionQcMode(req.qcMode) && (
                                  <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-semibold">
                                    {getQcModeLabel(req.qcMode, req.verificationMode)}
                                  </span>
                                )}
                                {isBothQcMode(req.qcMode) && (
                                  <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                    {getQcModeLabel(req.qcMode, req.verificationMode)}
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => toggleSelectRequest(req)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Remove
                              </button>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
                              {/* SC Field */}
                              <div className="md:col-span-4">
                                <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                                  SC {req.rmScId ? '(Locked)' : '(Select RM SC) *'}
                                </label>
                                {req.rmScId ? (
                                  <input
                                    type="text"
                                    readOnly
                                    value={`${info.sc?.scNumber || req.scNumber}${req.poNumber ? ` (${req.poNumber})` : ''}`}
                                    className="w-full h-9 px-3 rounded-lg bg-slate-100 border border-slate-200 font-mono font-semibold text-slate-700"
                                  />
                                ) : (
                                  <SearchSelect
                                    value={sel.selectedScId}
                                    onChange={(val) =>
                                      updateSelectedRequest(req.requestId, {
                                        selectedScId: val,
                                        pickedRmChoice: '',
                                      })
                                    }
                                    placeholder="Select matching RM SC..."
                                    options={
                                      (scList as any[])?.map((sc: any) => ({
                                        id: sc.id,
                                        primary: sc.scNumber,
                                        secondary: sc.purchaseOrder?.poNumber || sc.productName || 'No PO',
                                      })) || []
                                    }
                                  />
                                )}
                              </div>

                              {/* Product / RM Item Field */}
                              <div className="md:col-span-5">
                                <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                                  {info.needsRmPick
                                    ? 'Pick Matching RM Item *'
                                    : 'Product (Locked)'}
                                </label>
                                {info.needsRmPick ? (
                                  <>
                                    <select
                                      value={rmSelectValue}
                                      onChange={(e) =>
                                        updateSelectedRequest(req.requestId, {
                                          pickedRmChoice: e.target.value,
                                        })
                                      }
                                      className="w-full h-9 px-3 rounded-lg bg-white border border-amber-400 text-slate-900 font-medium focus:outline-none focus:ring-1 focus:ring-amber-500"
                                    >
                                      <option value="">
                                        {info.match.status === 'AMBIGUOUS'
                                          ? `Multiple matches for "${req.productName}" — pick one...`
                                          : `No RM match for "${req.productName}" — pick RM item...`}
                                      </option>
                                      {info.match.scRmItems.map((it: any) => {
                                        const pName = it.partName || it.part_name || it.material || '';
                                        const mat = it.material && it.material !== pName ? ` — ${it.material}` : '';
                                        return (
                                          <option key={it.id} value={it.id}>
                                            {pName}{mat} (Qty: {Number(it.quantity)})
                                          </option>
                                        );
                                      })}
                                      {info.sc && info.match.scRmItems.length === 0 && (
                                        <option value="sc_assembly">
                                          ★ [Assembly] {info.sc.scNumber} - {info.sc.productName}
                                        </option>
                                      )}
                                    </select>
                                    <p className="mt-1 text-[10px] font-semibold text-amber-700">
                                      Production requested: &ldquo;{req.productName}&rdquo;
                                    </p>
                                  </>
                                ) : (
                                  <input
                                    type="text"
                                    readOnly
                                    value={
                                      info.resolvedPartName ||
                                      req.productName
                                    }
                                    className="w-full h-9 px-3 rounded-lg bg-slate-100 border border-slate-200 font-semibold text-slate-700"
                                  />
                                )}
                                {!info.needsRmPick &&
                                  info.resolvedPartName &&
                                  normIgnoreCaseSpaces(info.resolvedPartName) !==
                                    normIgnoreCaseSpaces(req.productName) && (
                                    <p className="mt-1 text-[10px] text-slate-500">
                                      Production name: {req.productName}
                                    </p>
                                  )}
                              </div>

                              {/* Quantity Field */}
                              <div className="md:col-span-3">
                                <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                                  Qty (Locked, Full)
                                </label>
                                <input
                                  type="text"
                                  readOnly
                                  value={Number(req.quantity)}
                                  className="w-full h-9 px-3 rounded-lg bg-slate-100 border border-slate-200 font-mono font-bold text-blue-700 text-right"
                                />
                              </div>
                            </div>

                            {rowDupConflict && (
                              <p className="text-[11px] font-semibold text-amber-700 flex items-center gap-1">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                Same SC &amp; product already selected; raise on a separate DC after inward.
                              </p>
                            )}

                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs pt-2 border-t border-slate-100">
                              <div className="md:col-span-4">
                                <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
                                  Batch / Heat No. (Optional)
                                </label>
                                <input
                                  type="text"
                                  value={sel.batchNumber}
                                  onChange={(e) =>
                                    updateSelectedRequest(req.requestId, {
                                      batchNumber: e.target.value,
                                    })
                                  }
                                  placeholder="e.g. HT-992"
                                  className="w-full h-9 px-3 rounded-lg bg-white border border-slate-200 text-slate-900"
                                />
                              </div>
                              <div className="md:col-span-8">
                                <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
                                  Description / Line Item Notes (Optional)
                                </label>
                                <input
                                  type="text"
                                  value={sel.description}
                                  onChange={(e) =>
                                    updateSelectedRequest(req.requestId, {
                                      description: e.target.value,
                                    })
                                  }
                                  placeholder="Printed below this line item on DC..."
                                  className="w-full h-9 px-3 rounded-lg bg-white border border-slate-200 text-slate-900"
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Section 2: SC Blocks */}
          <div className="space-y-6">
            {blockFields.map((block, index) => (
              <div key={block.id} className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 relative">
                {blockFields.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeBlock(index)}
                    className="absolute top-6 right-6 p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                
                <h3 className="text-[13px] font-semibold text-slate-900 mb-4 uppercase tracking-wide flex items-center gap-2">
                  Dispatch Group {index + 1}
                </h3>
                
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Sales Component (SC Code) *</label>
                    <Controller
                      name={`scBlocks.${index}.scId`}
                      control={methods.control}
                      rules={{ required: 'SC Code is required' }}
                      render={({ field }) => (
                        <SearchSelect
                          value={field.value}
                          onChange={(val) => {
                            field.onChange(val);
                            const chosenSc = scList?.find((sc: any) => sc.id === val);
                            if (chosenSc?.targetQuantity) {
                              const currentQty = methods.getValues(`scBlocks.${index}.items.0.quantity`);
                              if (!currentQty || currentQty === 0) {
                                setValue(`scBlocks.${index}.items.0.quantity`, Number(chosenSc.targetQuantity), { shouldValidate: true });
                              }
                            }
                          }}
                          placeholder="Select SC Code..."
                          options={scList?.map((sc: any) => ({
                            id: sc.id,
                            primary: sc.scNumber,
                            secondary: sc.purchaseOrder?.poNumber || 'No PO'
                          })) || []}
                        />
                      )}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Process Name (Printed on DC)</label>
                    <input
                      type="text"
                      {...register(`scBlocks.${index}.processName`)}
                      placeholder="e.g. HEAT TREATMENT..."
                      className="w-full h-10 px-3.5 rounded-lg bg-white border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">Printed directly under W. No. on physical DC.</p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Target Production Process (Optional)</label>
                    <Controller
                      name={`scBlocks.${index}.processId`}
                      control={methods.control}
                      rules={{ required: false }}
                      render={({ field }) => {
                        const scId = watch(`scBlocks.${index}.scId`);
                        const approvedProcessIds = new Set(
                          slaList?.filter((s: any) => s.vendorId === vendorId).map((s: any) => s.processId) || []
                        );
                        const options = (processList || []).map((p: any) => {
                          const isApproved = approvedProcessIds.has(p.id);
                          return {
                            id: p.id,
                            name: p.name,
                            primary: `${p.code} - ${p.name}${isApproved ? ' (Approved Vendor SLA)' : ''}`,
                            isApproved
                          };
                        }).sort((a: any, b: any) => (b.isApproved ? 1 : 0) - (a.isApproved ? 1 : 0));

                        return (
                          <SearchSelect
                            value={field.value}
                            onChange={(val) => {
                              field.onChange(val);
                              // Auto-fill Process Name if empty
                              const selectedProcess = options.find((o: any) => o.id === val);
                              const currentProcessName = methods.getValues(`scBlocks.${index}.processName`);
                              if (selectedProcess && !currentProcessName?.trim()) {
                                setValue(`scBlocks.${index}.processName`, selectedProcess.name, { shouldValidate: true });
                              }
                              if (index === 0 && vendorId && slaList && val) {
                                const sla = slaList.find((s: any) => s.vendorId === vendorId && s.processId === val);
                                if (sla?.slaDays) {
                                  const date = new Date();
                                  date.setDate(date.getDate() + Number(sla.slaDays));
                                  setValue('expectedReturnDate', date.toISOString().split('T')[0], { shouldValidate: true });
                                }
                              }
                            }}
                            placeholder="Select Process (Optional)..."
                            disabled={!scId || !vendorId}
                            options={options}
                          />
                        );
                      }}
                    />
                  </div>
                </div>

                <DispatchPayloadGrid blockIndex={index} />
              </div>
            ))}
          </div>

          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => appendBlock({ scId: '', processName: '', processId: '', items: [{ productId: '', binId: '', batchNumber: '', quantity: '' as any, description: '' }] })}
              className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-slate-100 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-200 transition-colors border border-slate-200 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add Another Dispatch Group (SC)
            </button>
          </div>

          {/* Footer Action: Sticky on mobile */}
          <div className="pt-4 sm:pt-6 mt-6 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-3 sm:gap-0 sticky bottom-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm -mx-4 -mb-4 px-4 py-3 sm:static sm:p-0 sm:bg-transparent sm:backdrop-blur-none sm:m-0 z-10 border-t border-slate-200 dark:border-slate-800 sm:border-0 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] sm:shadow-none pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-0">
            {!canSubmit && (
              <span className="text-xs text-amber-600 sm:mr-4 font-medium text-center sm:text-left">
                {selectedCount > 0 && hasSelectedDuplicate
                  ? 'Same SC & product already selected; raise on a separate DC after inward.'
                  : selectedCount > 0 && !allSelectedValid
                  ? 'Please select SC and matching RM item for every ticked Production request'
                  : 'Please select SC, Return Date, and enter Quantity > 0 to lock DC'}
              </span>
            )}
            <button
              type="submit"
              disabled={!canSubmit || createDcMutation.isPending}
              className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-8 h-12 bg-blue-600 text-white text-base sm:text-sm font-medium rounded-xl sm:rounded-lg hover:bg-blue-700 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm shadow-blue-500/20 cursor-pointer"
            >
              {createDcMutation.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Lock className="w-4 h-4" />
              )}
              {createDcMutation.isPending ? 'Generating DC...' : 'Lock & Generate Delivery Challan'}
            </button>
          </div>
        </form>
      </FormProvider>

      {/* Manual line matches pending Production request confirmation modal (D4) */}
      {manualDupWarning && (() => {
        const linkedOffset = manualDupWarning.payload.items.findIndex((it: any) => !it.requestId);
        const chosenIds = Object.values(modalLinkChoices).filter(Boolean);
        const hasDuplicateChoice = new Set(chosenIds).size !== chosenIds.length;
        const canLinkSubmit = chosenIds.length > 0 && !hasDuplicateChoice;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="bg-white border border-amber-200 rounded-xl shadow-2xl w-full max-w-2xl p-5 space-y-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Manual line matches pending Production request(s)
                  </h3>
                  <p className="text-xs text-slate-600 mt-1">
                    Select a matching request to link it (only allowed when <strong>vendor and quantity match</strong>), or keep the line manual (RM-only). Nothing is linked automatically.
                  </p>
                </div>
              </div>

              <div className="space-y-3 max-h-80 overflow-y-auto text-xs">
                {manualDupWarning.groups.map((grp) => {
                  const chosenId = modalLinkChoices[grp.manualItemIdx] || '';
                  const eligibleCount = grp.candidates.filter((c) => c.eligible).length;
                  return (
                    <div
                      key={grp.manualItemIdx}
                      className="p-3 rounded-lg bg-amber-50/70 border border-amber-200 space-y-2"
                    >
                      <div className="font-semibold text-amber-950">
                        Manual: {grp.manualLabel}
                      </div>
                      {!grp.hasGradeTag && grp.candidates.length > 1 && (
                        <p className="text-[11px] font-semibold text-amber-800">
                          This line has no HM/LM suffix and multiple requests match — choose explicitly if linking.
                        </p>
                      )}
                      <div className="space-y-1.5">
                        {grp.candidates.map(({ req, vendorMatch, qtyMatch, exactProductMatch, eligible }) => {
                          const isSelected = chosenId === req.requestId;
                          return (
                            <label
                              key={req.requestId}
                              className={`flex items-start gap-2.5 p-2.5 rounded border ${
                                eligible
                                  ? isSelected
                                    ? 'bg-indigo-50 border-indigo-400 cursor-pointer'
                                    : 'bg-white border-amber-200 hover:bg-slate-50 cursor-pointer'
                                  : 'bg-slate-50 border-slate-200 opacity-80 cursor-not-allowed'
                              }`}
                            >
                              {eligible ? (
                                <input
                                  type="radio"
                                  name={`manual-link-${grp.manualItemIdx}`}
                                  checked={isSelected}
                                  onChange={() =>
                                    setModalLinkChoices((prev) => ({
                                      ...prev,
                                      [grp.manualItemIdx]: req.requestId,
                                    }))
                                  }
                                  className="mt-0.5"
                                />
                              ) : (
                                <span className="mt-0.5 px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 text-[10px] font-semibold shrink-0">
                                  Info only
                                </span>
                              )}
                              <div className="flex-1 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono font-bold text-slate-900">{req.scNumber}</span>
                                  <span className="font-semibold text-slate-800">{req.productName}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px]">
                                    {req.operationName}
                                  </span>
                                  <span className="font-mono text-[10px] font-bold text-blue-700">
                                    Qty: {Number(req.quantity)}
                                  </span>
                                  <span className="text-[10px] text-slate-600">
                                    Vendor: {req.vendorName}
                                  </span>
                                  <span className="font-mono text-[10px] text-slate-400" title={req.requestId}>
                                    {req.requestId.slice(0, 8)}...
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-[10px]">
                                  {eligible && !exactProductMatch && (
                                    <span className="text-amber-800 font-semibold">
                                      Product name differs — verify before linking
                                    </span>
                                  )}
                                  {!vendorMatch && (
                                    <span className="text-rose-700 font-semibold">
                                      Different vendor (cannot link)
                                    </span>
                                  )}
                                  {!qtyMatch && (
                                    <span className="text-rose-700 font-semibold">
                                      Qty mismatch (cannot link)
                                    </span>
                                  )}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                      {eligibleCount > 0 && chosenId && (
                        <button
                          type="button"
                          onClick={() =>
                            setModalLinkChoices((prev) => {
                              const next = { ...prev };
                              delete next[grp.manualItemIdx];
                              return next;
                            })
                          }
                          className="text-[11px] text-slate-600 underline cursor-pointer"
                        >
                          Clear selection (keep this line manual)
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {hasDuplicateChoice && (
                <p className="text-xs font-semibold text-rose-700">
                  Each Production request can only be linked to one DC line.
                </p>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setManualDupWarning(null);
                    setModalLinkChoices({});
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const p = manualDupWarning.payload;
                    setManualDupWarning(null);
                    setModalLinkChoices({});
                    createDcMutation.mutate(p);
                  }}
                  className="px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 cursor-pointer"
                >
                  Keep Manual (RM-only)
                </button>
                <button
                  type="button"
                  disabled={!canLinkSubmit}
                  onClick={() => {
                    const base = manualDupWarning.payload;
                    const nextItems = base.items.map((it: any, idx: number) => {
                      if (linkedOffset < 0 || idx < linkedOffset) return it;
                      const manualIdx = idx - linkedOffset;
                      const pickedReqId = modalLinkChoices[manualIdx];
                      if (!pickedReqId) return it;
                      return { ...it, requestId: pickedReqId };
                    });
                    setManualDupWarning(null);
                    setModalLinkChoices({});
                    createDcMutation.mutate({ ...base, items: nextItems });
                  }}
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
                >
                  Link &amp; Submit DC
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Shared DC Product Lock Conflict Modal */}
      <DcLockModal
        isOpen={showLockModal}
        onClose={() => setShowLockModal(false)}
        conflicts={lockConflicts}
      />
    </div>
  );
}
