/**
 * Counted quantity in a caption ("العدد 13", "الكمية: 5", "Qty 4"…).
 * Used for the rule "save only pictures whose message has BOTH a SKU and a count".
 */
import { normalizeCaption } from '../../utils/text';

const QTY_LABELS = ['الجرد\\s*الفعلي', 'الجرد', 'العدد', 'عدد', 'الكمي[هة]', 'كمي[هة]', 'qty', 'quantity', 'count', 'pcs'];
const NOT_WORD_BEFORE = '(?<![\\p{L}\\p{N}])';
const QTY_PATTERN = new RegExp(`${NOT_WORD_BEFORE}(${QTY_LABELS.join('|')})[\\s:#=\\-.]*(\\d{1,7}(?:\\.\\d{1,3})?)(?![\\d.])`, 'giu');

export type QtyResult = { ok: true; qty: number } | { ok: false; reason: 'missing' | 'ambiguous'; candidates: number[] };

export function extractQuantity(caption: string): QtyResult {
  const text = normalizeCaption(caption);
  const values = new Set<number>();
  for (const m of text.matchAll(QTY_PATTERN)) values.add(Number(m[2]));
  if (values.size === 1) return { ok: true, qty: [...values][0]! };
  if (values.size > 1) return { ok: false, reason: 'ambiguous', candidates: [...values] };
  return { ok: false, reason: 'missing', candidates: [] };
}
