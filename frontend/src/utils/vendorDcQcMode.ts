export type VendorDcQcMode = 'RM' | 'BOTH' | 'PRODUCTION' | null | undefined;

export function isProductionQcMode(qcMode?: string | null): boolean {
  return qcMode === 'PRODUCTION';
}

export function isBothQcMode(qcMode?: string | null): boolean {
  return qcMode === 'BOTH';
}

export function getQcModeLabel(
  qcMode?: string | null,
  verificationMode?: string | null,
): string {
  if (qcMode === 'PRODUCTION') return 'Do QC in Production';
  if (qcMode === 'BOTH') return 'Do QC in Production (RM record-only)';
  if (qcMode === 'RM') return 'RM QC';
  return verificationMode || '';
}

export function getDcQcActionState(
  items?: Array<{ qcPendingQty?: number | string | null; qcMode?: string | null }>,
): 'NONE' | 'DO_QC_IN_PRODUCTION' | 'INSPECT_QC' {
  const pendingItems = (items || []).filter((item) => Number(item.qcPendingQty || 0) > 0);
  if (pendingItems.length === 0) return 'NONE';
  const allProduction = pendingItems.every((item) => isProductionQcMode(item.qcMode));
  return allProduction ? 'DO_QC_IN_PRODUCTION' : 'INSPECT_QC';
}
