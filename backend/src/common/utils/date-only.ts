/**
 * Normalizes a calendar date input (YYYY-MM-DD, ISO timestamp, Date, empty string, or null)
 * into a timezone-safe 'YYYY-MM-DD' string suitable for PostgreSQL `date` columns.
 *
 * Returns:
 * - `undefined` when input is `undefined` (field omitted; leave existing value untouched)
 * - `null` when input is `null` or empty/whitespace string (explicitly clear the value)
 * - `'YYYY-MM-DD'` when input is a valid date string or Date object
 */
export function normalizeDateOnly(value?: string | Date | null): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  const trimmed = String(value).trim();
  if (!trimmed) return null;

  const isoDateMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoDateMatch) {
    return isoDateMatch[1];
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

/**
 * Formats a stored `date` column value as an optional 'YYYY-MM-DD' string
 * (returns `undefined` if null/undefined/empty).
 */
export function formatDateOnly(value?: string | Date | null): string | undefined {
  const normalized = normalizeDateOnly(value);
  return normalized || undefined;
}
