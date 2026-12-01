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
const ARABIC_LETTERS_G = /[\u0621-\u064A\u0671-\u06D3\u06FA-\u06FF]/g;
const LATIN_LETTERS_G = /[A-Za-z]/g;

/**
 * Product names are Arabic: the name must START with an Arabic word and be
 * mostly Arabic. Sizes, units, models and brands in Latin letters are allowed
 * inside it ("كسارات مقاس M", "مطارة ماء 750ml", "شنطة Nike كبيرة"), but a
 * name written in English ("Ball bag") is rejected.
 */
export function isArabicName(name: string | null | undefined): boolean {
  if (!name) return false;
  const s = name.trim();
  if (s.length === 0 || s.length > 120) return false;
  const firstWord = s.split(/\s+/)[0] ?? '';
  if (!ARABIC_LETTER.test(firstWord)) return false;
  const arabic = (s.match(ARABIC_LETTERS_G) ?? []).length;
  const latin = (s.match(LATIN_LETTERS_G) ?? []).length;
  return latin <= arabic;
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim();
}
