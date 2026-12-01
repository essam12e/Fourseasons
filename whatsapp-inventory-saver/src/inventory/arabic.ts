/** Helpers for SKU keys and Arabic-only product names. */

/** Comparison key for SKUs: trims spaces (the sheet has " Q6007"), case-insensitive. */
export function skuKey(sku: string | number | null | undefined): string {
  if (sku === null || sku === undefined) return '';
  return String(sku).replace(/\s+/g, '').toUpperCase();
}

/** "186-2" → "186", "7392-205-2" → "7392-205"; null when there is no family part. */
export function skuFamily(sku: string): string | null {
  const m = /^(.+?)[-_.][A-Za-z0-9]+$/.exec(sku.trim());
  return m && /\d/.test(m[1]!) ? m[1]! : null;
}

const ARABIC_LETTER = /[\u0621-\u064A\u0671-\u06D3\u06FA-\u06FF]/;
const LATIN_LETTER = /[A-Za-z]/;

/** Product names must be Arabic: at least one Arabic letter and no Latin letters. */
export function isArabicName(name: string | null | undefined): boolean {
  if (!name) return false;
  const s = name.trim();
  return s.length > 0 && s.length <= 120 && ARABIC_LETTER.test(s) && !LATIN_LETTER.test(s);
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim();
}
