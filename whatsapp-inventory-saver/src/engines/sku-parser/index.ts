/**
 * SKU Extraction Engine
 * ---------------------
 * Deterministic, rule-based extraction of a numeric SKU from an image caption.
 * No AI, no network. A SKU is accepted ONLY when it follows an explicit label
 * ("رقم الصنف", "SKU", "Item Number", …). Quantities, dates and stray numbers
 * are never used. Captions that name more than one distinct SKU are rejected.
 */
import type { SkuResult } from '../../types';
import { normalizeCaption } from '../../utils/text';

/** Label patterns, written against the *normalised* caption (see normalizeCaption). */
const ARABIC_LABELS = [
  'رقم\\s*(?:ال)?صنف',
  'رقم\\s*(?:ال)?(?:منتج|سلعه|موديل)',
  '(?:كود|رمز)\\s*(?:ال)?(?:صنف|منتج|سلعه)',
  '(?:ال)?كود',
  '(?:ال)?صنف',
];

const ENGLISH_LABELS = [
  'sku',
  'item\\s*(?:number|num|no|nbr|code|#)',
  'product\\s*(?:code|number|num|no|id|#)',
  'part\\s*(?:number|no|#)',
  'article\\s*(?:number|no)',
  'art\\s*no',
  'code',
];

const LABEL = `(${[...ARABIC_LABELS, ...ENGLISH_LABELS].join('|')})`;
/** Separators allowed between the label and the number: spaces : # = - . and an optional "No."/"رقم". */
const SEPARATOR = `[\\s:#=\\-.]*(?:(?:no|number|رقم)\\.?[\\s:#=\\-.]*)?`;
const NOT_WORD_BEFORE = '(?<![\\p{L}\\p{N}])';
/**
 * A SKU token is kept exactly as written: digits and Latin letters, optionally
 * joined by - . _ / (e.g. 7392-205-2, 12.5, A-179, 179/2). It ends at a space,
 * an Arabic letter or any other character. It must contain at least one digit.
 */
const TOKEN = '([A-Za-z0-9]+(?:[-._/][A-Za-z0-9]+)*)';
const PATTERN = new RegExp(`${NOT_WORD_BEFORE}${LABEL}${SEPARATOR}${TOKEN}`, 'giu');

/** Another value right after the SKU, separated by spaces: "179 / 180", "179 و 180", "179, 180". */
const LIST_SUFFIX = /^\s*(?:[/,&+|]|-|و|او|or|and)\s*\d/iu;
/** Names Windows refuses as file names. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
const MAX_SKU_LENGTH = 40;

/** Make a written SKU safe as a file name while keeping it as written ("/" → "-"). */
export function sanitizeSku(raw: string): string | null {
  const sku = raw.replace(/\//g, '-').replace(/^[-._]+|[-._]+$/g, '');
  if (!sku || sku.length > MAX_SKU_LENGTH) return null;
  if (!/\d/.test(sku) || /^[0._-]+$/.test(sku) || RESERVED.test(sku)) return null;
  if (!/^[A-Za-z0-9]+(?:[-._][A-Za-z0-9]+)*$/.test(sku)) return null;
  return sku;
}

/**
 * Senders often type a variant with spaces around the dash: "7095 -1",
 * "7095 - 1", "7095- 1". Join them into "7095-1" when the part after the dash
 * is a short variant number (shorter than the base). "179 - 180" stays two
 * numbers (→ ambiguous, manual review).
 */
export function joinSpacedVariants(text: string): string {
  return text.replace(/(\d{2,})(\s*)([-_])(\s*)(\d{1,3})(?![\d.])/g, (m, base: string, s1: string, sep: string, s2: string, suffix: string) =>
    (s1 || s2) && suffix.length < base.length ? `${base}${sep}${suffix}` : m,
  );
}

export interface SkuParserOptions {
  /** Accept a caption that is nothing but a number (e.g. "179"). Off by default. */
  acceptBareNumber?: boolean;
}

export function extractSku(caption: string | null | undefined, options: SkuParserOptions = {}): SkuResult {
  const text = joinSpacedVariants(normalizeCaption(caption ?? ''));
  if (!text) return { ok: false, reason: 'empty', candidates: [] };

  const valid = new Map<string, string>(); // sku -> label
  const invalid: string[] = [];
  let listDetected = false;

  for (const match of text.matchAll(PATTERN)) {
    const label = match[1]!;
    const sku = sanitizeSku(match[2]!);
    const end = (match.index ?? 0) + match[0].length;
    const rest = text.slice(end);
    if (!sku) {
      invalid.push(match[2]!);
      continue;
    }
    if (LIST_SUFFIX.test(rest)) listDetected = true;
    if (!valid.has(sku)) valid.set(sku, label.trim());
  }

  if (valid.size === 1 && !listDetected) {
    const [[sku, label]] = [...valid.entries()] as [[string, string]];
    return { ok: true, sku, label };
  }
  if (valid.size > 1 || listDetected) {
    return { ok: false, reason: 'ambiguous', candidates: [...valid.keys()] };
  }
  if (invalid.length > 0) return { ok: false, reason: 'invalid', candidates: invalid };

  const bare = /^#?\s*([A-Za-z0-9]*\d[A-Za-z0-9]*(?:[-._/][A-Za-z0-9]+)*)$/.exec(text);
  const bareSku = bare ? sanitizeSku(bare[1]!) : null;
  if (bareSku) {
    if (options.acceptBareNumber) return { ok: true, sku: bareSku, label: 'bare-number' };
    // The sender forgot to write "رقم الصنف": suggest the number for manual review.
    return { ok: false, reason: 'not_found', candidates: [bareSku] };
  }
  return { ok: false, reason: 'not_found', candidates: [] };
}

/** File name for a SKU: the SKU exactly as written + the real image extension. */
export function skuFilename(sku: string, ext: string): string {
  if (sanitizeSku(sku) !== sku) throw new Error(`Invalid SKU for filename: ${sku}`);
  if (!/^[a-z0-9]{2,5}$/.test(ext)) throw new Error(`Invalid extension: ${ext}`);
  return `${sku}.${ext}`;
}
