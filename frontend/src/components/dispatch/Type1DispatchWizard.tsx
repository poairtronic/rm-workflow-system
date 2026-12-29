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
  if (block?.scId?.trim?.()) {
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

  // Ambiguous auto-link operation picker (shown only when backend returns OPERATION_SELECTION_REQUIRED)
  const [opPickerState, setOpPickerState] = useState<{
    message: string;
    manualItemIndex: number;
    scNumber: string;
    productName: string | null;
    quantity: number;
    candidates: Array<{
      requestId: string;
      scNumber: string;
      productName: string;
      operationName: string;
      vendorId: string;
      vendorName: string;
      quantity: number;
      pendingQty: number;
      qcMode: string | null;
    }>;
    payload: any;
  } | null>(null);
  const [opPickerChoice, setOpPickerChoice] = useState('');
  const [setSplitState, setSetSplitState] = useState<{
    reason: 'ODD_QTY' | 'UNEQUAL_PENDING';
    message: string;
    manualItemIndex: number;
    scNumber: string;
    productName: string;
    totalQty: number;
    equalHalf: number;
    remainder: number;
    suggestedHmQty: number;
    suggestedLmQty: number;
    hmPendingQty: number | null;
    lmPendingQty: number | null;
    payload: any;
  } | null>(null);
  const [splitHmInput, setSplitHmInput] = useState('');
  const [splitLmInput, setSplitLmInput] = useState('');
  const [lastSubmittedPayload, setLastSubmittedPayload] = useState<any | null>(null);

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
    const candOp = normIgnoreCaseSpaces(candidateReq.operationName);
    const candReqProd = normIgnoreCaseSpaces(candidateReq.productName);
    return selectedEntries.some((entry) => {
      if (excludeRequestId && entry.req.requestId === excludeRequestId) return false;
      if (candInfo.lockScKey !== entry.info.lockScKey) return false;
      // Allow same SC + product at DIFFERENT operations on one DC (e.g. JIG FEET turning/milling/CG)
      if (candOp !== normIgnoreCaseSpaces(entry.req.operationName)) return false;
      // Allow HM + LM set pair (different product names) on one DC even when sharing mapped_product_id
      if (candReqProd !== normIgnoreCaseSpaces(entry.req.productName)) return false;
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
          description: req.operationName || '',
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
      setOpPickerState(null);
      setOpPickerChoice('');
      setSetSplitState(null);
      setLastSubmittedPayload(null);
      const dcNum = res.challanNumber || res.dcNumber || 'DC';
      toast.success(`Delivery Challan ${dcNum} locked successfully!`);
      setGeneratedDc(res);
    },
    onError: (error: any) => {
      const errorData = error.response?.data;
      const errObj = errorData?.error?.code ? errorData.error : errorData;

      if (
        errObj?.code === 'SET_SPLIT_REQUIRED' &&
        lastSubmittedPayload
      ) {
        const sHm = Number(errObj.suggestedHmQty ?? errObj.equalHalf ?? 0);
        const sLm = Number(errObj.suggestedLmQty ?? errObj.equalHalf ?? 0);
        setSplitHmInput(String(sHm));
        setSplitLmInput(String(sLm));
        setSetSplitState({
          reason: errObj.reason === 'UNEQUAL_PENDING' ? 'UNEQUAL_PENDING' : 'ODD_QTY',
          message: errObj.message || 'Please choose HM and LM quantities for this set item.',
          manualItemIndex: Number(errObj.manualItemIndex ?? 0),
          scNumber: errObj.scNumber || '',
          productName: errObj.productName || '',
          totalQty: Number(errObj.totalQty ?? 0),
          equalHalf: Number(errObj.equalHalf ?? 0),
          remainder: Number(errObj.remainder ?? 0),
          suggestedHmQty: sHm,
          suggestedLmQty: sLm,
          hmPendingQty: errObj.hmPendingQty ?? null,
          lmPendingQty: errObj.lmPendingQty ?? null,
          payload: lastSubmittedPayload,
        });
        return;
      }

      if (
        errObj?.code === 'OPERATION_SELECTION_REQUIRED' &&
        Array.isArray(errObj.candidates) &&
        errObj.candidates.length > 0 &&
        lastSubmittedPayload
      ) {
        setOpPickerChoice('');
        setOpPickerState({
          message: errObj.message || 'Multiple matching requests found. Please select which operation this line belongs to.',
          manualItemIndex: Number(errObj.manualItemIndex ?? 0),
          scNumber: errObj.scNumber || '',
          productName: errObj.productName ?? null,
          quantity: Number(errObj.quantity ?? 0),
          candidates: errObj.candidates,
          payload: lastSubmittedPayload,
        });
        return;
      }

      const lockError = errObj?.code === 'DC_PRODUCT_LOCKED' ? errObj : null;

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

    setLastSubmittedPayload(payload);
    createDcMutation.mutate(payload);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    if (selectedCount === 0) {
      return handleSubmit(onSubmit)(e);
    }
    e.preventDefault();
    if (!canSubmit) {
      if (hasSelectedDuplicate) {
        toast.error('Same SC, product & operation already selected; raise on a separate DC after inward.');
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
                        // If vendor has only one SLA process, auto-select it for convenience (manual flow only)
                        const vendorSlas = slaList?.filter((s: any) => s.vendorId === val) || [];
                        if (vendorSlas.length === 1) {
                          if (selectedCount === 0) {
                            setValue('scBlocks.0.processId', vendorSlas[0].processId, { shouldValidate: true });
                          }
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
                              Same SC, product &amp; operation already selected; raise on a separate DC after inward.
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

      {/* Set split modal (ODD_QTY or UNEQUAL_PENDING — never printed) */}
      {setSplitState && (() => {
        const hmNum = Number(splitHmInput);
        const lmNum = Number(splitLmInput);
        const customValid =
          Number.isInteger(hmNum) &&
          Number.isInteger(lmNum) &&
          hmNum >= 0 &&
          lmNum >= 0 &&
          hmNum + lmNum === setSplitState.totalQty;

        const submitSplit = (hmQty: number, lmQty: number) => {
          const base = setSplitState.payload;
          const nextItems = base.items.map((it: any, idx: number) =>
            idx === setSplitState.manualItemIndex ? { ...it, hmQty, lmQty } : it,
          );
          const nextPayload = { ...base, items: nextItems };
          setSetSplitState(null);
          setLastSubmittedPayload(nextPayload);
          createDcMutation.mutate(nextPayload);
        };

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="bg-white border border-indigo-200 rounded-xl shadow-2xl w-full max-w-lg p-5 space-y-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {setSplitState.reason === 'ODD_QTY'
                      ? 'Choose HM or LM for Remaining Piece'
                      : 'Enter HM and LM Quantities'}
                  </h3>
                  <p className="text-xs text-slate-600 mt-1">{setSplitState.message}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    This choice is used only for internal linking &amp; QC — it is never printed on the DC.
                  </p>
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
                <div>
                  Set: <strong className="font-mono">{setSplitState.scNumber}</strong> — <strong>{setSplitState.productName}</strong> (Total: <strong>{setSplitState.totalQty} NOS</strong>)
                </div>
                {(setSplitState.hmPendingQty !== null || setSplitState.lmPendingQty !== null) && (
                  <div className="text-[11px] text-slate-600">
                    Pending Requests — HM: <strong>{setSplitState.hmPendingQty ?? 'None'}</strong> | LM: <strong>{setSplitState.lmPendingQty ?? 'None'}</strong>
                  </div>
                )}
              </div>

              {setSplitState.reason === 'ODD_QTY' ? (
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={createDcMutation.isPending}
                    onClick={() => submitSplit(setSplitState.equalHalf + 1, setSplitState.equalHalf)}
                    className="p-3 rounded-lg border-2 border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-sm font-semibold cursor-pointer"
                  >
                    HM
                    <div className="text-[11px] font-normal text-indigo-700 mt-0.5">
                      {setSplitState.equalHalf + 1} HM + {setSplitState.equalHalf} LM
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={createDcMutation.isPending}
                    onClick={() => submitSplit(setSplitState.equalHalf, setSplitState.equalHalf + 1)}
                    className="p-3 rounded-lg border-2 border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-sm font-semibold cursor-pointer"
                  >
                    LM
                    <div className="text-[11px] font-normal text-indigo-700 mt-0.5">
                      {setSplitState.equalHalf} HM + {setSplitState.equalHalf + 1} LM
                    </div>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        HM Qty
                      </label>
                      <input
                        type="number"
                        step="1"
                        min="0"
                        max={setSplitState.totalQty}
                        value={splitHmInput}
                        onChange={(e) => setSplitHmInput(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        LM Qty
                      </label>
                      <input
                        type="number"
                        step="1"
                        min="0"
                        max={setSplitState.totalQty}
                        value={splitLmInput}
                        onChange={(e) => setSplitLmInput(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                      />
                    </div>
                  </div>
                  {!customValid && (
                    <p className="text-xs font-semibold text-rose-600">
                      HM + LM must be whole numbers summing to {setSplitState.totalQty}.
                    </p>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setSetSplitState(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                {setSplitState.reason === 'UNEQUAL_PENDING' && (
                  <button
                    type="button"
                    disabled={!customValid || createDcMutation.isPending}
                    onClick={() => submitSplit(hmNum, lmNum)}
                    className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
                  >
                    Confirm Split &amp; Submit DC
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Operation picker modal (when auto-link finds multiple matching Production requests) */}
      {opPickerState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white border border-indigo-200 rounded-xl shadow-2xl w-full max-w-xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Select Production Operation
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  {opPickerState.message}
                </p>
              </div>
            </div>

            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
              Line: <strong className="font-mono">{opPickerState.scNumber}</strong> — <strong>{opPickerState.productName || 'Item'}</strong> (Qty <strong>{opPickerState.quantity}</strong>)
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
              {opPickerState.candidates.map((c) => {
                const selected = opPickerChoice === c.requestId;
                return (
                  <label
                    key={c.requestId}
                    className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer ${
                      selected ? 'bg-indigo-50 border-indigo-400' : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="auto-link-op-choice"
                      checked={selected}
                      onChange={() => setOpPickerChoice(c.requestId)}
                      className="mt-0.5"
                    />
                    <div className="flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{c.operationName}</span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                          {c.qcMode === 'PRODUCTION' ? 'QC in Production' : c.qcMode === 'RM' ? 'QC in RM' : c.qcMode || 'Legacy'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        Vendor: <strong>{c.vendorName}</strong> | Pending Qty: <strong className="font-mono">{c.pendingQty}</strong> / {c.quantity}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setOpPickerState(null);
                  setOpPickerChoice('');
                }}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!opPickerChoice || createDcMutation.isPending}
                onClick={() => {
                  const base = opPickerState.payload;
                  const nextItems = base.items.map((it: any, idx: number) =>
                    idx === opPickerState.manualItemIndex
                      ? { ...it, requestId: opPickerChoice }
                      : it,
                  );
                  const nextPayload = { ...base, items: nextItems };
                  setOpPickerState(null);
                  setOpPickerChoice('');
                  setLastSubmittedPayload(nextPayload);
                  createDcMutation.mutate(nextPayload);
                }}
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
              >
                Link Operation &amp; Submit DC
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Shared DC Product Lock Conflict Modal */}
      <DcLockModal
        isOpen={showLockModal}
        onClose={() => setShowLockModal(false)}
        conflicts={lockConflicts}
      />
    </div>
  );
}
