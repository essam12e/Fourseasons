/** Detects where the inventory columns are in a user's workbook. */
import { normalizeCaption } from '../utils/text';
import type { XlsxBook } from './xlsx';
import type { ColumnKey, SheetLayout } from './types';

const HEADER_PATTERNS: Record<ColumnKey, RegExp> = {
  seq: /^(التسلسل|تسلسل|م|#|الرقم التسلسلي|no)$/i,
  barcode: /^(الباركود|باركود|barcode)$/i,
  sku: /^(رقم الصنف|رقم صنف|كود الصنف|الكود|رمز الصنف|sku|item ?(no|number|code))$/i,
  name: /^(اسم الصنف|اسم المنتج|الصنف|الوصف|البيان|item ?name|name)$/i,
  unit: /^(الوحده|وحده|unit)$/i,
  qty: /^(الجرد الفعلي|الجرد|العدد|الكميه|الكميه الفعليه|qty|quantity|count)$/i,
  notes: /^(ملاحظات|ملاحظه|notes?)$/i,
  image: /^(الصور|الصوره|صوره|صور|image|images|photo)$/i,
};

export class LayoutError extends Error {
  constructor(readonly code: 'header_not_found' | 'missing_columns', readonly missing: ColumnKey[] = []) {
    super(code);
  }
}

export function detectLayout(book: XlsxBook): SheetLayout {
  let best: { row: number; cols: Partial<Record<ColumnKey, number>> } | null = null;
  for (let r = 1; r <= Math.min(30, book.maxRow); r++) {
    const cols: Partial<Record<ColumnKey, number>> = {};
    for (let c = 1; c <= 40; c++) {
      const text = normalizeCaption(book.getText(r, c));
      if (!text) continue;
      for (const [key, re] of Object.entries(HEADER_PATTERNS) as [ColumnKey, RegExp][]) {
        if (cols[key] === undefined && re.test(text)) {
          cols[key] = c;
          break;
        }
      }
    }
    if (cols.sku !== undefined && (!best || Object.keys(cols).length > Object.keys(best.cols).length)) best = { row: r, cols };
  }
  if (!best) throw new LayoutError('header_not_found');
  const missing = (['sku', 'name', 'qty'] as ColumnKey[]).filter((k) => best!.cols[k] === undefined);
  if (missing.length) throw new LayoutError('missing_columns', missing);

  const cols = { ...best.cols };
  if (cols.image === undefined) {
    // No picture column: use the first column right of the used ones.
    cols.image = Math.max(...(Object.values(cols) as number[])) + 1;
  }
  const merged = book.mergedRows(3);
  const separatorRows: number[] = [];
  for (let r = best.row + 1; r <= book.maxRow; r++) {
    if (isSeparator(book, r, cols, merged)) separatorRows.push(r);
  }
  return { headerRow: best.row, cols, dataStart: best.row + 1, separatorRows, sheetName: book.sheetName };
}

function isSeparator(book: XlsxBook, row: number, cols: Partial<Record<ColumnKey, number>>, merged: Set<number>): boolean {
  const skuEmpty = !book.getText(row, cols.sku!);
  const qtyEmpty = !book.getText(row, cols.qty!);
  if (merged.has(row) && skuEmpty && qtyEmpty) return true;
  const first = book.getText(row, cols.seq ?? 1);
  return skuEmpty && qtyEmpty && !!first && !/^\d+$/.test(first) && /[؀-ۿA-Za-z]/.test(first);
}

/** A data row is "used" when any of the business columns has content. */
export function isUsedRow(book: XlsxBook, row: number, layout: SheetLayout): boolean {
  const { cols } = layout;
  return (['barcode', 'sku', 'name', 'qty', 'notes', 'unit'] as ColumnKey[]).some((k) => cols[k] !== undefined && !!book.getText(row, cols[k]!));
}
