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
const PATTERN = new RegExp(`${NOT_WORD_BEFORE}${LABEL}${SEPARATOR}(\\d{1,20})`, 'giu');

/** What may legally follow the SKU digits. */
const BAD_SUFFIX = /^[\p{L}\p{N}]/u; // 179abc, 179ب
const DATE_OR_DECIMAL_SUFFIX = /^[/.\-:]\d/; // 179/2024, 17.9, 1-79, 12:30
const LIST_SUFFIX = /^\s*(?:[/,&+|]|-|و|او|or|and)\s*\d/iu; // 179 / 180, 179 و 180

export interface SkuParserOptions {
  /** Accept a caption that is nothing but a number (e.g. "179"). Off by default. */
  acceptBareNumber?: boolean;
}

export function extractSku(caption: string | null | undefined, options: SkuParserOptions = {}): SkuResult {
  const text = normalizeCaption(caption ?? '');
  if (!text) return { ok: false, reason: 'empty', candidates: [] };

  const valid = new Map<string, string>(); // sku -> label
  const invalid: string[] = [];
  let listDetected = false;

  for (const match of text.matchAll(PATTERN)) {
    const label = match[1]!;
    const digits = match[2]!;
    const end = (match.index ?? 0) + match[0].length;
    const rest = text.slice(end);

    if (BAD_SUFFIX.test(rest) || DATE_OR_DECIMAL_SUFFIX.test(rest) || /^0+$/.test(digits)) {
      invalid.push(digits);
      continue;
    }
    if (LIST_SUFFIX.test(rest)) listDetected = true;
    if (!valid.has(digits)) valid.set(digits, label.trim());
  }

  if (valid.size === 1 && !listDetected) {
    const [[sku, label]] = [...valid.entries()] as [[string, string]];
    return { ok: true, sku, label };
  }
  if (valid.size > 1 || listDetected) {
    return { ok: false, reason: 'ambiguous', candidates: [...valid.keys()] };
  }
  if (invalid.length > 0) return { ok: false, reason: 'invalid', candidates: invalid };

  if (options.acceptBareNumber) {
    const bare = /^#?\s*(\d{1,20})$/.exec(text);
    if (bare && !/^0+$/.test(bare[1]!)) return { ok: true, sku: bare[1]!, label: 'bare-number' };
  }
  return { ok: false, reason: 'not_found', candidates: [] };
}

/** File name for a SKU: digits only + the real image extension. */
export function skuFilename(sku: string, ext: string): string {
  if (!/^\d{1,20}$/.test(sku)) throw new Error(`Invalid SKU for filename: ${sku}`);
  if (!/^[a-z0-9]{2,5}$/.test(ext)) throw new Error(`Invalid extension: ${ext}`);
  return `${sku}.${ext}`;
}
