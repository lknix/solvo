/** "009-2026": per-year sequence, three digits, assigned only at approval. */
export function formatInvoiceNumber(seq: number, year: number): string {
  if (!Number.isInteger(seq) || seq < 1 || seq > 999) throw new RangeError(`Invoice sequence out of range: ${seq}`);
  return `${String(seq).padStart(3, '0')}-${year}`;
}

/** Document date format: "2026/09/30". */
export function formatDocDate(iso: string): string {
  return iso.replaceAll('-', '/');
}
