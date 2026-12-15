import type { ExportColumn } from './exportUtils';

export interface RmIssueLineItem {
  id: string;
  material: string;
  grade?: string;
  size?: string;
  quantity: number;
  partNumber?: string;
  partName?: string;
  description?: string;
  originalMaterial?: string;
  originalGrade?: string;
  originalQuantity?: number;
  mappedProductId?: string;
}

export interface RmIssuedLineItem {
  rmItemId: string;
  issuedProductId?: string;
  issuedProductName: string;
  requestedMaterial?: string;
  originalMaterial?: string;
  originalGrade?: string;
  originalQuantity?: number;
  quantityIssued: number;
  issueNumber?: string;
  issuedAt?: string;
}

export interface RmIssueSc {
  rmId?: string;
  scId: string;
  scNumber: string;
  productName: string;
  status: string; // RmRequestStatus
  scStatus: string; // ScStatus
  itemCount: number;
  totalRequired?: number;
  totalIssued?: number;
  remainingQuantity?: number;
  isFullyIssued?: boolean;
  isPartiallyIssued?: boolean;
  items?: RmIssueLineItem[];
  issuedItems?: RmIssuedLineItem[];
}

export interface DraftItem {
  poId: string;
  poNumber: string;
  scs: RmIssueSc[];
  updatedAt: string;
}

export type RmIssueStatusFilter = 'ALL' | 'PENDING' | 'PARTIAL' | 'ISSUED';
export type PoIssueStatus = Exclude<RmIssueStatusFilter, 'ALL'>;

export const PO_STATUS_LABELS: Record<RmIssueStatusFilter, string> = {
  ALL: 'All',
  PENDING: 'Stores Pending',
  PARTIAL: 'Stores Issued Partially',
  ISSUED: 'Stores Issued',
};

export interface RmIssueExportRow {
  poNumber: string;
  poStatus: string;
  poDate: string;
  scNumber: string;
  scProduct: string;
  scStatus: string;
  requestedProduct: string;
  partNumber: string;
  specGrade: string;
  description: string;
  requiredQty: number;
  actualIssuedProduct: string;
  substituted: string;
  issuedQty: number;
  remainingQty: number;
  issueNumbers: string;
  issuedDates: string;
}

function roundQty(val: number): number {
  return Math.round(val * 1000) / 1000;
}

function formatDate(dateStr?: string): string {
  if (!dateStr) return '—';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-IN');
}

export function checkIsScFullyIssued(sc: RmIssueSc): boolean {
  if (sc.isFullyIssued !== undefined) return sc.isFullyIssued;
  if (sc.totalRequired !== undefined && sc.totalIssued !== undefined) {
    return sc.totalRequired > 0 && sc.totalIssued >= sc.totalRequired;
  }
  return sc.scStatus === 'ISSUED' || sc.scStatus === 'COMPLETED';
}

export function checkIsScPartiallyIssued(sc: RmIssueSc): boolean {
  if (sc.isPartiallyIssued !== undefined) return sc.isPartiallyIssued;
  if (sc.totalRequired !== undefined && sc.totalIssued !== undefined) {
    return sc.totalIssued > 0 && sc.totalIssued < sc.totalRequired;
  }
  return sc.scStatus === 'PARTIALLY_ISSUED';
}

export function getPoIssueStatus(po: DraftItem): PoIssueStatus {
  if (po.scs.length > 0 && po.scs.every((s) => checkIsScFullyIssued(s))) {
    return 'ISSUED';
  }
  if (po.scs.some((s) => checkIsScPartiallyIssued(s) || (s.totalIssued || 0) > 0)) {
    return 'PARTIAL';
  }
  return 'PENDING';
}

export function getScIssueStatusLabel(sc: RmIssueSc): string {
  if (sc.status === 'REJECTED') return 'Rejected';
  if (checkIsScFullyIssued(sc)) return 'Stores Issued';
  if (checkIsScPartiallyIssued(sc) || (sc.totalIssued || 0) > 0) return 'Stores Issued Partially';
  return 'Stores Pending';
}

export function scMatchesSearchQuery(sc: RmIssueSc, queryLower: string): boolean {
  if (!queryLower) return true;
  if (sc.scNumber.toLowerCase().includes(queryLower)) return true;
  if (sc.productName && sc.productName.toLowerCase().includes(queryLower)) return true;
  return Boolean(
    sc.items?.some(
      (it) =>
        (it.material && it.material.toLowerCase().includes(queryLower)) ||
        (it.originalMaterial && it.originalMaterial.toLowerCase().includes(queryLower)) ||
        (it.partNumber && it.partNumber.toLowerCase().includes(queryLower)) ||
        (it.description && it.description.toLowerCase().includes(queryLower))
    )
  );
}

export function poMatchesSearchQuery(po: DraftItem, queryLower: string): boolean {
  if (!queryLower) return true;
  if (po.poNumber.toLowerCase().includes(queryLower)) return true;
  return po.scs.some((sc) => scMatchesSearchQuery(sc, queryLower));
}

export function getMatchingScsForPo(po: DraftItem, queryLower: string): RmIssueSc[] {
  if (!queryLower) return po.scs;
  const anyScMatches = po.scs.some((sc) => scMatchesSearchQuery(sc, queryLower));
  if (anyScMatches) {
    return po.scs.filter((sc) => scMatchesSearchQuery(sc, queryLower));
  }
  return po.poNumber.toLowerCase().includes(queryLower) ? po.scs : [];
}

/**
 * Flattens all filtered POs -> SCs -> line items into exportable rows
 * (one row per requested line item, summarizing partial/substituted issues).
 */
export function buildRmIssueExportRows(filteredPos: DraftItem[], queryLower: string): RmIssueExportRow[] {
  const rows: RmIssueExportRow[] = [];

  for (const po of filteredPos) {
    const poStatusLabel = PO_STATUS_LABELS[getPoIssueStatus(po)];
    const poDate = formatDate(po.updatedAt);
    const matchingScs = getMatchingScsForPo(po, queryLower);

    for (const sc of matchingScs) {
      const scStatusLabel = getScIssueStatusLabel(sc);
      const items = sc.items || [];

      if (items.length === 0) {
        const totalRequired = Number(sc.totalRequired) || 0;
        const totalIssued = Number(sc.totalIssued) || 0;
        const remaining = sc.remainingQuantity ?? Math.max(0, roundQty(totalRequired - totalIssued));
        rows.push({
          poNumber: po.poNumber,
          poStatus: poStatusLabel,
          poDate,
          scNumber: sc.scNumber,
          scProduct: sc.productName || '—',
          scStatus: scStatusLabel,
          requestedProduct: 'No line items',
          partNumber: '—',
          specGrade: '—',
          description: '—',
          requiredQty: totalRequired,
          actualIssuedProduct: totalIssued > 0 ? 'Issued' : 'Not issued yet',
          substituted: 'No',
          issuedQty: totalIssued,
          remainingQty: remaining,
          issueNumbers: '—',
          issuedDates: '—',
        });
        continue;
      }

      for (const it of items) {
        const itemIssues = (sc.issuedItems || []).filter((iss) => iss.rmItemId === it.id);
        const totalItemIssued = roundQty(
          itemIssues.reduce((sum, iss) => sum + Number(iss.quantityIssued || 0), 0)
        );
        const requiredQty = Number(it.quantity) || 0;
        const itemRemaining = Math.max(0, roundQty(requiredQty - totalItemIssued));
        const requestedProduct = it.originalMaterial || it.material;

        const actualIssuedProduct =
          itemIssues.length === 0
            ? 'Not issued yet'
            : itemIssues.length === 1
            ? itemIssues[0].issuedProductName
            : itemIssues
                .map((iss) => `${iss.issuedProductName} (${iss.quantityIssued})`)
                .join('; ');

        const isSubstituted = itemIssues.some(
          (iss) => iss.issuedProductName && iss.issuedProductName !== requestedProduct
        );

        const uniqueIssueNumbers = Array.from(
          new Set(itemIssues.map((iss) => iss.issueNumber?.trim()).filter((v): v is string => Boolean(v)))
        );
        const uniqueIssuedDates = Array.from(
          new Set(
            itemIssues
              .map((iss) => formatDate(iss.issuedAt))
              .filter((d) => d !== '—')
          )
        );

        rows.push({
          poNumber: po.poNumber,
          poStatus: poStatusLabel,
          poDate,
          scNumber: sc.scNumber,
          scProduct: sc.productName || '—',
          scStatus: scStatusLabel,
          requestedProduct,
          partNumber: it.partNumber || '—',
          specGrade: it.originalGrade || it.grade || '—',
          description: it.description || '—',
          requiredQty,
          actualIssuedProduct,
          substituted: isSubstituted ? 'Yes' : 'No',
          issuedQty: totalItemIssued,
          remainingQty: itemRemaining,
          issueNumbers: uniqueIssueNumbers.length > 0 ? uniqueIssueNumbers.join(', ') : '—',
          issuedDates: uniqueIssuedDates.length > 0 ? uniqueIssuedDates.join(', ') : '—',
        });
      }
    }
  }

  return rows;
}

export const RM_ISSUE_EXPORT_COLUMNS: ExportColumn<RmIssueExportRow>[] = [
  { header: 'PO #', key: 'poNumber' },
  { header: 'PO Status', key: 'poStatus' },
  { header: 'PO Date', key: 'poDate' },
  { header: 'SC #', key: 'scNumber' },
  { header: 'SC Product', key: 'scProduct' },
  { header: 'SC Status', key: 'scStatus' },
  { header: 'Original Requested Product', key: 'requestedProduct' },
  { header: 'Part #', key: 'partNumber' },
  { header: 'Spec / Grade', key: 'specGrade' },
  { header: 'Description', key: 'description' },
  { header: 'Required Qty', key: 'requiredQty', isNumeric: true },
  { header: 'Actual Issued Product', key: 'actualIssuedProduct' },
  { header: 'Substituted', key: 'substituted' },
  { header: 'Issued Qty', key: 'issuedQty', isNumeric: true },
  { header: 'Remaining Qty', key: 'remainingQty', isNumeric: true },
  { header: 'Issue #(s)', key: 'issueNumbers' },
  { header: 'Issued Date(s)', key: 'issuedDates' },
];
