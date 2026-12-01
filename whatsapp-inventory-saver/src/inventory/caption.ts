/**
 * Inventory caption parsing: SKU (via the SKU engine), counted quantity
 * ("العدد", "الجرد الفعلي", "الكمية", "Qty"…) and the remaining free text,
 * which becomes the row's note. Deterministic, no AI.
 */
import { extractSku, joinSpacedVariants, type SkuParserOptions } from '../engines/sku-parser';
import { normalizeCaption, normalizeDigits } from '../utils/text';
import type { SkuResult } from '../types';

const QTY_LABELS = [
  'الجرد\\s*الفعلي',
  'الجرد',
  'العدد',
  'عدد',
  'الكمي[هة]',
  'كمي[هة]',
  'qty',
  'quantity',
  'count',
  'pcs',
];
const NOT_WORD_BEFORE = '(?<![\\p{L}\\p{N}])';
const QTY_PATTERN = new RegExp(`${NOT_WORD_BEFORE}(${QTY_LABELS.join('|')})[\\s:#=\\-.]*(\\d{1,7}(?:\\.\\d{1,3})?)(?![\\d.])`, 'giu');

export type QtyResult = { ok: true; qty: number } | { ok: false; reason: 'missing' | 'ambiguous'; candidates: number[] };

export interface InventoryCaption {
  sku: SkuResult;
  qty: QtyResult;
  /** Caption text that is neither the SKU nor the quantity (e.g. "شنطه 5كوره"). */
  note: string;
}

export function extractQuantity(caption: string): QtyResult {
  const text = normalizeCaption(caption);
  const values = new Set<number>();
  for (const m of text.matchAll(QTY_PATTERN)) values.add(Number(m[2]));
  if (values.size === 1) return { ok: true, qty: [...values][0]! };
  if (values.size > 1) return { ok: false, reason: 'ambiguous', candidates: [...values] };
  return { ok: false, reason: 'missing', candidates: [] };
}

const SKU_SEGMENT = new RegExp(
  `${NOT_WORD_BEFORE}(?:رقم\\s*(?:ال)?صنف|رقم\\s*(?:ال)?(?:منتج|سلع[هة]|موديل)|(?:كود|رمز)\\s*(?:ال)?(?:صنف|منتج|سلع[هة])|(?:ال)?كود|(?:ال)?صنف|sku|item\\s*(?:number|num|no|nbr|code|#)|product\\s*(?:code|number|num|no|id|#)|part\\s*(?:number|no|#)|code)[\\s:#=\\-.]*(?:(?:no|number|رقم)\\.?[\\s:#=\\-.]*)?#?[A-Za-z0-9]+(?:[-._/][A-Za-z0-9]+)*`,
  'giu',
);

/** Digits → ASCII and invisible marks removed, but the user's spelling is kept (ة stays ة). */
function lightNormalize(s: string): string {
  return normalizeDigits(s)
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C\uFEFF]/g, '')
    .replace(/[：﹕]/g, ':')
    .replace(/[‐‑‒–—―−]/g, '-');
}

export function extractNote(caption: string): string {
  return joinSpacedVariants(lightNormalize(caption))
    .replace(SKU_SEGMENT, ' ')
    .replace(QTY_PATTERN, ' ')
    .replace(/[\s:#=\-.,،؛;|/]+/g, ' ')
    .trim();
}

export function parseInventoryCaption(caption: string, options: SkuParserOptions = {}): InventoryCaption {
  return { sku: extractSku(caption, options), qty: extractQuantity(caption), note: extractNote(caption) };
}
