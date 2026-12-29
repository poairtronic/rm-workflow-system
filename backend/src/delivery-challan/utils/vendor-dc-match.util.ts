export function normMatchText(value?: string | null): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

export function extractGradeTag(value?: string | null): 'HM' | 'LM' | null {
  const upper = String(value ?? '').toUpperCase();
  const hasHm = /\bHM\b/.test(upper);
  const hasLm = /\bLM\b/.test(upper);
  if (hasHm && !hasLm) return 'HM';
  if (hasLm && !hasHm) return 'LM';
  return null;
}

/**
 * HM/LM grade tags must match EXACTLY (HM===HM, LM===LM, null===null).
 */
export function gradesMatchExact(a?: string | null, b?: string | null): boolean {
  return extractGradeTag(a) === extractGradeTag(b);
}

/**
 * Product name match for auto-linking a manual Type 1 DC line to a pending request.
 * HM/LM grade tags must match exactly.
 */
export function productsMatchForAutoLink(
  itemName?: string | null,
  requestName?: string | null,
): boolean {
  const na = normMatchText(itemName);
  const nb = normMatchText(requestName);
  if (!na || !nb) return false;
  if (!gradesMatchExact(na, nb)) return false;
  if (na === nb) return true;
  if (na.includes(nb) || nb.includes(na)) return true;
  const tokA = na.split(/[^A-Z0-9.]+/).filter((t) => t.length >= 2);
  const tokB = nb.split(/[^A-Z0-9.]+/).filter((t) => t.length >= 2);
  if (tokA.length === 0 || tokB.length === 0) return false;
  const [shorter, longer] =
    tokA.length <= tokB.length ? [tokA, new Set(tokB)] : [tokB, new Set(tokA)];
  return shorter.every((t) => longer.has(t));
}

export function roundDcQty(n: number): number {
  return Number(Number(n || 0).toFixed(3));
}

/**
 * Strips standalone HM / LM grade tag (and dangling separators) for DC print / view display.
 * Non-set names without HM/LM are returned unchanged (trimmed).
 */
export function stripGradeTag(value?: string | null): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (!extractGradeTag(raw)) return raw;
  return raw
    .replace(/(?:^|[\s\-_,/]+)\b(?:HM|LM)\b(?=[\s\-_,/]*$|\s)/gi, ' ')
    .replace(/[\s\-_,/]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Compares base product names ignoring HM/LM tags, case, and extra spaces.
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
 * Collapses HM/LM set line items AND linked+unlinked overflow splits sharing the same
 * (SC, processName, base product name) into one display line (name without HM/LM, summed qty).
 * Different operations (processName) are never merged.
 */
export function collapseSetDisplayLines<
  T extends {
    partName?: string | null;
    productName?: string | null;
    scNumber?: string | null;
    processName?: string | null;
    quantityDispatched: number;
    quantityReturned?: number;
    quantityOutstanding?: number;
    uom?: string | null;
  },
>(items: T[]): T[] {
  const result: T[] = [];
  const groupIdx = new Map<string, number>();

  for (const item of items) {
    const label = item.partName || item.productName || '';
    const grade = extractGradeTag(label);
    const baseName = grade ? stripGradeTag(label) : String(label).trim();
    const key = `${normMatchText(item.scNumber)}|${normMatchText(item.processName)}|${normMatchText(baseName)}`;
    const existingPos = groupIdx.get(key);

    if (existingPos === undefined) {
      groupIdx.set(key, result.length);
      result.push(
        grade
          ? {
              ...item,
              productName: baseName,
              partName: baseName,
              uom: 'NOS',
            }
          : item,
      );
    } else {
      const target = result[existingPos];
      const nextDispatched = roundDcQty(
        Number(target.quantityDispatched ?? 0) + Number(item.quantityDispatched ?? 0),
      );
      const nextReturned =
        target.quantityReturned !== undefined || item.quantityReturned !== undefined
          ? roundDcQty(Number(target.quantityReturned ?? 0) + Number(item.quantityReturned ?? 0))
          : undefined;
      result[existingPos] = {
        ...target,
        ...(grade ? { productName: baseName, partName: baseName, uom: 'NOS' } : {}),
        quantityDispatched: nextDispatched,
        ...(nextReturned !== undefined ? { quantityReturned: nextReturned } : {}),
        ...(target.quantityOutstanding !== undefined || item.quantityOutstanding !== undefined
          ? {
              quantityOutstanding: roundDcQty(
                Math.max(0, nextDispatched - Number(nextReturned ?? 0)),
              ),
            }
          : {}),
      };
    }
  }

  return result;
}

