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

export function extractGradeTag(value?: string | null): 'HM' | 'LM' | null {
  const upper = String(value ?? '').toUpperCase();
  const hasHm = /\bHM\b/.test(upper);
  const hasLm = /\bLM\b/.test(upper);
  if (hasHm && !hasLm) return 'HM';
  if (hasLm && !hasHm) return 'LM';
  return null;
}

export function stripGradeTag(value?: string | null): string {
  const raw = String(value ?? '').trim();
  if (!raw || !extractGradeTag(raw)) return raw;
  return raw
    .replace(/(?:^|[\s\-_,/]+)\b(?:HM|LM)\b(?=[\s\-_,/]*$|\s)/gi, ' ')
    .replace(/[\s\-_,/]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function normMatchText(value?: string | null): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

/**
 * Compares base product names ignoring HM/LM tags, case, and extra spaces.
 * Mirrors backend vendor-dc-match.util.ts baseProductMatch().
 */
export function baseProductMatch(
  a?: string | null,
  b?: string | null,
): boolean {
  const na = normMatchText(stripGradeTag(a));
  const nb = normMatchText(stripGradeTag(b));
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.includes(nb) || nb.includes(na)) return true;
  const tokA = na.split(/[^A-Z0-9.]+/).filter((t) => t.length >= 2);
  const tokB = nb.split(/[^A-Z0-9.]+/).filter((t) => t.length >= 2);
  if (tokA.length === 0 || tokB.length === 0) return false;
  const [shorter, longer] =
    tokA.length <= tokB.length ? [tokA, new Set(tokB)] : [tokB, new Set(tokA)];
  return shorter.every((t) => longer.has(t));
}

/**
 * Collapses HM/LM items AND linked+unlinked overflow splits sharing the same
 * (SC, processName, base product name) for read-only DC view / custody board display only.
 * Never merges different operations, and never used for inward or RM QC screens.
 */
export function collapseSetItemsForDisplay(items: any[]): any[] {
  const result: any[] = [];
  const groupIdx = new Map<string, number>();

  for (const item of items || []) {
    const label = item.poPartLabel || item.partName || item.product?.name || '';
    const grade = extractGradeTag(label);
    const baseName = grade ? stripGradeTag(label) : String(label).trim();
    const scKey = String(item.scId || item.sc?.scNumber || '').trim().toUpperCase();
    const procKey = String(item.processName || '').trim().toUpperCase();
    const baseKey = baseName.replace(/\s+/g, ' ').toUpperCase();
    const key = `${scKey}|${procKey}|${baseKey}`;
    const existingPos = groupIdx.get(key);

    if (existingPos === undefined) {
      groupIdx.set(key, result.length);
      result.push(
        grade
          ? {
              ...item,
              partName: baseName,
              poPartLabel: item.poPartLabel ? stripGradeTag(item.poPartLabel) : item.poPartLabel,
              __displayUom: 'NOS',
            }
          : item,
      );
    } else {
      const target = result[existingPos];
      const nextDisp = Number(
        (Number(target.quantityDispatched ?? target.quantity ?? 0) +
          Number(item.quantityDispatched ?? item.quantity ?? 0)).toFixed(3),
      );
      const nextPassed = Number(
        (Number(target.qcPassedQty ?? 0) + Number(item.qcPassedQty ?? 0)).toFixed(3),
      );
      const nextRejected = Number(
        (Number(target.qcRejectedQty ?? 0) + Number(item.qcRejectedQty ?? 0)).toFixed(3),
      );
      const nextPending = Number(
        (Number(target.qcPendingQty ?? 0) + Number(item.qcPendingQty ?? 0)).toFixed(3),
      );
      const nextReturned = Number(
        (Number(target.quantityReturned ?? 0) + Number(item.quantityReturned ?? 0)).toFixed(3),
      );
      result[existingPos] = {
        ...target,
        ...(grade
          ? {
              partName: baseName,
              poPartLabel: item.poPartLabel ? stripGradeTag(item.poPartLabel) : target.poPartLabel,
              __displayUom: 'NOS',
            }
          : {}),
        quantityDispatched: nextDisp,
        quantity: nextDisp,
        qcPassedQty: nextPassed,
        qcRejectedQty: nextRejected,
        qcPendingQty: nextPending,
        quantityReturned: nextReturned,
      };
    }
  }

  return result;
}
