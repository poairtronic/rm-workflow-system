import { useState, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  X,
  Send,
  Lock,
  Loader2,
  ShieldCheck,
  AlertTriangle,
  ArrowLeft,
} from 'lucide-react';
import { deliveryChallanApi } from '../../services/api';
import { extractErrorMessage } from '../../utils/extractErrorMessage';
import type { DcReworkItemDto } from '../../types/delivery-challan.dto';

export type ReworkActionModalMode = 'CHOICE' | 'CLOSE_REASON';

interface ReworkActionModalProps {
  isOpen: boolean;
  reworkItem: DcReworkItemDto | null;
  initialMode: ReworkActionModalMode;
  onClose: () => void;
  onProceedToCreateDc: (updatedItem: DcReworkItemDto) => void;
}

export function ReworkActionModal({
  isOpen,
  reworkItem,
  initialMode,
  onClose,
  onProceedToCreateDc,
}: ReworkActionModalProps) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<ReworkActionModalMode>(initialMode);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setReason('');
    }
  }, [isOpen, initialMode, reworkItem?.id]);

  const markOkayMutation = useMutation({
    mutationFn: (id: string) => deliveryChallanApi.markReworkItemOkay(id),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['rework-items'] });
      const updated = (res as any)?.data ?? res ?? reworkItem;
      toast.success('Rework item acknowledged. Opening Rework DC form...');
      onClose();
      if (reworkItem) {
        onProceedToCreateDc({
          ...reworkItem,
          ...(typeof updated === 'object' ? updated : {}),
          reworkStatus: 'MARKED_OKAY',
        });
      }
    },
    onError: (err: any) => {
      toast.error(extractErrorMessage(err, 'Failed to acknowledge rework item'));
    },
  });

  const closeReworkMutation = useMutation({
    mutationFn: ({ id, closureReason }: { id: string; closureReason: string }) =>
      deliveryChallanApi.closeReworkItem(id, closureReason),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['rework-items'] });
      queryClient.invalidateQueries({ queryKey: ['delivery-challans'] });
      const payload = (res as any)?.data ?? res;
      const sourceClosed = payload?.sourceDc?.status === 'CLOSED';
      toast.success(
        sourceClosed
          ? 'Rework item closed and moved to Closed DC (source DC also closed).'
          : 'Rework item closed with reason and moved to Closed Rework.',
      );
      onClose();
    },
    onError: (err: any) => {
      toast.error(extractErrorMessage(err, 'Failed to close rework item'));
    },
  });

  if (!isOpen || !reworkItem) return null;

  const isBusy = markOkayMutation.isPending || closeReworkMutation.isPending;

  const handleChooseCreateDc = () => {
    if (isBusy) return;
    if (reworkItem.reworkStatus === 'PENDING_ACK') {
      markOkayMutation.mutate(reworkItem.id);
    } else {
      onClose();
      onProceedToCreateDc(reworkItem);
    }
  };

  const handleCloseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (!trimmed) {
      toast.error('Please enter a reason for closing this rework item.');
      return;
    }
    if (isBusy) return;
    closeReworkMutation.mutate({ id: reworkItem.id, closureReason: trimmed });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                mode === 'CLOSE_REASON'
                  ? 'bg-slate-200 text-slate-700'
                  : 'bg-amber-100 text-amber-700'
              }`}
            >
              {mode === 'CLOSE_REASON' ? (
                <Lock className="w-5 h-5" />
              ) : (
                <ShieldCheck className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {mode === 'CLOSE_REASON'
                  ? 'Close Rework Item'
                  : 'Select Rework Action'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {reworkItem.sourceDcNumber} • {reworkItem.rejectedQty} {reworkItem.uom}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary Card */}
        <div className="px-6 pt-5">
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <span className="font-bold text-slate-900">{reworkItem.productName}</span>
              <span className="font-mono font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200 shrink-0">
                {reworkItem.rejectedQty} {reworkItem.uom}
              </span>
            </div>
            <div className="text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
              <span>Vendor: <strong className="text-slate-800">{reworkItem.originalVendorName}</strong></span>
              {reworkItem.scNumber && (
                <span className="font-mono text-blue-700 font-semibold">{reworkItem.scNumber}</span>
              )}
              {reworkItem.poNumber && (
                <span className="font-mono text-purple-700 font-semibold">{reworkItem.poNumber}</span>
              )}
            </div>
            {reworkItem.qcRemarks && (
              <div className="pt-1.5 border-t border-slate-200 flex items-start gap-1.5 text-amber-800">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span><strong>QC Remarks:</strong> {reworkItem.qcRemarks}</span>
              </div>
            )}
          </div>
        </div>

        {mode === 'CHOICE' ? (
          <div className="p-6 space-y-3">
            <p className="text-xs text-slate-600 font-medium">
              Choose how you would like to proceed with this rejected item:
            </p>

            <button
              type="button"
              onClick={handleChooseCreateDc}
              disabled={isBusy}
              className="w-full p-4 rounded-xl border-2 border-primary/20 bg-primary/5 hover:bg-primary/10 hover:border-primary/50 text-left transition-all flex items-start gap-3 cursor-pointer disabled:opacity-60"
            >
              <div className="w-9 h-9 rounded-lg bg-primary text-white flex items-center justify-center shrink-0 mt-0.5">
                {markOkayMutation.isPending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900">Create Rework DC</div>
                <p className="text-xs text-slate-600 mt-0.5">
                  Mark this item ready and raise a rework Delivery Challan to send it back to the same or an alternative vendor.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setMode('CLOSE_REASON')}
              disabled={isBusy}
              className="w-full p-4 rounded-xl border-2 border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-400 text-left transition-all flex items-start gap-3 cursor-pointer disabled:opacity-60"
            >
              <div className="w-9 h-9 rounded-lg bg-slate-800 text-white flex items-center justify-center shrink-0 mt-0.5">
                <Lock className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900">Close Rework</div>
                <p className="text-xs text-slate-600 mt-0.5">
                  Close this item without raising a rework DC. A closing reason is required and will be saved to Closed Rework.
                </p>
              </div>
            </button>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                disabled={isBusy}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCloseSubmit} className="p-6 space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-800">
                Reason for Closing <span className="text-rose-600">*</span>
              </label>
              <textarea
                rows={4}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                autoFocus
                maxLength={2000}
                placeholder="Enter the reason for closing this rework item (e.g., accepted with deviation, scrapped internally, vendor credit settled)..."
                className="w-full p-3 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-700 resize-none shadow-sm"
              />
              <p className="text-[11px] text-slate-500">
                This reason is automatically saved when closing and displayed in Closed Rework and the source DC print view.
              </p>
            </div>

            <div className="pt-2 flex items-center justify-between gap-2 border-t border-slate-100">
              {initialMode === 'CHOICE' ? (
                <button
                  type="button"
                  onClick={() => setMode('CHOICE')}
                  disabled={isBusy}
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isBusy}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!reason.trim() || isBusy}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {closeReworkMutation.isPending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Lock className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {closeReworkMutation.isPending ? 'Closing...' : 'Confirm & Close Rework'}
                  </span>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
