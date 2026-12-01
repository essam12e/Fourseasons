/**
 * Inventory Manager – the Excel ledger.
 *
 * Rules (from the product owner):
 *  - one row per SKU: a new message for an existing SKU ADDS its count to that
 *    row instead of creating a new row (5 + 8 → 13);
 *  - a WhatsApp message is counted at most once, ever (message id);
 *  - nothing that was already recorded is changed automatically – if a recorded
 *    message now reads differently, or a decision is ambiguous, an alert is
 *    raised for the user instead;
 *  - product names are Arabic only; when no name can be found locally the cell
 *    stays empty, processing continues, and the user is alerted;
 *  - the user's Excel file is never rewritten blindly: only changed cells are
 *    edited, and if the file was modified outside the tool it is not
 *    overwritten without the user's decision.
 */
import type { Repository } from '../storage/database/db';
import { readFileHash, tryGetFile, writeVerified, findExistingSkuFiles, FolderError, type DirectoryHandleLike } from '../storage/filesystem/folder';
import { sniffImage } from '../utils/image';
import { imagePixelSize } from '../utils/image-size';
import { sha256Hex } from '../utils/bytes';
import { errorMessage } from '../utils/logger';
import { normalizeCaption } from '../utils/text';
import { sanitizeSku } from '../engines/sku-parser';
import { parseInventoryCaption } from './caption';
import { cleanName, isArabicName, skuFamily, skuKey } from './arabic';
import { bestMatch, DEFAULT_MATCH, type Embedder, type MatchOptions } from './image-search';
import { XlsxBook, createBlankInventoryWorkbook, XlsxError } from './xlsx';
import { detectLayout, isUsedRow, LayoutError } from './layout';
import type { AlertType, CatalogEntry, InvAlert, InvRow, InvSource, InventoryMeta, InventoryState, NameSource, SheetLayout } from './types';

export const KV_INV_META = 'inv.meta';
import { KV_INV_BASE, KV_INV_ORIGINAL } from '../storage/database/keys';
export { KV_INV_BASE };
export const DEFAULT_FILE_NAME = 'جرد المخزون.xlsx';

export interface Thumbnailer {
  (bytes: Uint8Array): Promise<{ bytes: Uint8Array; width: number; height: number; mime: string } | null>;
}

export interface InventoryDeps {
  repo: Repository;
  getDirectory(): DirectoryHandleLike | null;
  embedder: Embedder | null;
  thumbnail: Thumbnailer;
  log(level: 'info' | 'success' | 'warning' | 'error', code: string, params: Record<string, string | number>): Promise<void>;
  onChange(): void;
  now?: () => number;
  /** Debounce before writing the Excel file after a change (ms). */
  exportDelayMs?: number;
  match?: MatchOptions;
}

export interface MessageInput {
  msgId: string;
  chatId: string;
  caption: string;
  ts: number;
  seq?: number;
  /** SKU already validated by the image pipeline. */
  sku: string;
  hash?: string;
  /** Count typed by the user when the caption has none. */
  qtyOverride?: number;
  loadImage: () => Promise<Uint8Array | null>;
}

export type ApplyOutcome = 'added' | 'merged' | 'linked' | 'already' | 'alert';

export class InventoryError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const EMPTY_META: InventoryMeta = { configured: false, fileName: DEFAULT_FILE_NAME, layout: null, pendingClears: [] };

export class InventoryManager {
  private rows = new Map<number, InvRow>();
  private alerts = new Map<number, InvAlert>();
  private catalog = new Map<string, CatalogEntry>();
  private meta: InventoryMeta = { ...EMPTY_META };
  private exportTimer: ReturnType<typeof setTimeout> | null = null;
  private exporting: Promise<void> | null = null;
  private exportError: string | undefined;
  /** Changes not yet written to the Excel file. */
  private dirty = false;
  private version = 0;
  private catalogBuild: Promise<void> | null = null;
  private readonly now: () => number;
  imageSearch: InventoryState['imageSearch'];
  readonly audit: InventoryState['audit'] = { status: 'idle', checked: 0, images: 0, alreadyRecorded: 0, added: 0, alerts: 0 };

  constructor(private readonly deps: InventoryDeps) {
    this.now = deps.now ?? Date.now;
    this.imageSearch = deps.embedder ? 'loading' : 'off';
  }

  // ================================================================== state
  async init(): Promise<void> {
    const db = this.deps.repo.db;
    this.meta = { ...EMPTY_META, ...((await this.deps.repo.getKv<InventoryMeta>(KV_INV_META)) ?? {}) };
    this.rows = new Map((await db.getAll('invRows')).map((r) => [r.id!, r]));
    this.alerts = new Map((await db.getAll('invAlerts')).map((a) => [a.id!, a]));
    this.catalog = new Map((await db.getAll('catalog')).map((c) => [c.key, c]));
    await this.migrateOriginal();
    await this.remapImportedPictures();
    await this.relayout();
    void this.buildCatalog();
    // Make sure the Excel file reflects the table after an update/restart.
    if (this.meta.configured) this.scheduleExport(3000);
  }

  /**
   * Versions ≤ 1.2.0 kept only the last written workbook. Recover a clean
   * "original" from it: drop the rows and pictures this tool added after the
   * imported data, so every workbook can be regenerated from scratch.
   */
  private async migrateOriginal(): Promise<void> {
    if (!this.meta.configured || !this.meta.layout) return;
    if (await this.deps.repo.getKv<ArrayBuffer>(KV_INV_ORIGINAL)) return;
    const base = await this.deps.repo.getKv<ArrayBuffer>(KV_INV_BASE);
    if (!base) return;
    const imported = [...this.rows.values()].filter((r) => r.origin === 'imported');
    const last = Math.max(this.meta.layout.dataStart - 1, ...imported.map((r) => r.excelRow));
    const book = await XlsxBook.load(new Uint8Array(base));
    const { cols } = this.meta.layout;
    for (let r = last + 1; r <= book.maxRow; r++) {
      for (const k of ['barcode', 'sku', 'name', 'unit', 'qty', 'notes'] as const) if (cols[k]) book.setCell(r, cols[k]!, null);
    }
    await book.removeImagesWhere((img) => img.ownedByTool && img.row > last);
    const clean = await book.save();
    await this.deps.repo.db.put('kv', clean.slice().buffer, KV_INV_ORIGINAL);
    this.meta.lastImportedRow = last;
    await this.saveMeta();
  }

  /** Sort key that follows the order the messages were sent in WhatsApp. */
  private orderKey(r: InvRow): [number, number] {
    // Earliest message of the row: WhatsApp timestamp, then arrival order within that second.
    let best: InvSource | undefined;
    for (const s of r.sources) {
      if (!s.ts) continue;
      if (!best || s.ts < best.ts || (s.ts === best.ts && (s.seq ?? Infinity) < (best.seq ?? Infinity))) best = s;
    }
    return best ? [best.ts * 1000, best.seq ?? r.createdAt] : [r.createdAt, r.createdAt];
  }

  /**
   * Rows added by the tool (from WhatsApp or by hand) are kept, in WhatsApp
   * order, in the rows right after the imported data (skipping separator rows).
   * Imported rows never move.
   */
  private async relayout(): Promise<void> {
    const layout = this.meta.layout;
    const sep = new Set(layout?.separatorRows ?? []);
    const start = this.meta.lastImportedRow ?? Math.max((layout?.dataStart ?? 3) - 1, ...[...this.rows.values()].filter((r) => r.origin === 'imported').map((r) => r.excelRow));
    const ext = [...this.rows.values()]
      .filter((r) => r.origin !== 'imported')
      .sort((a, b) => {
        const [a1, a2] = this.orderKey(a);
        const [b1, b2] = this.orderKey(b);
        return a1 - b1 || a2 - b2 || (a.id ?? 0) - (b.id ?? 0);
      });
    let r = start;
    for (const row of ext) {
      do r++;
      while (sep.has(r));
      if (row.excelRow !== r) {
        row.excelRow = r;
        await this.putRow(row);
      }
    }
  }

  state(): InventoryState {
    let needName = 0;
    for (const r of this.rows.values()) if ((r.sku || r.qty !== null) && !r.name) needName++;
    return {
      configured: this.meta.configured,
      fileName: this.meta.fileName,
      rows: this.rows.size,
      needName,
      openAlerts: [...this.alerts.values()].filter((a) => a.status === 'open').length,
      version: this.version,
      lastExportAt: this.meta.lastExportAt,
      exportError: this.exportError,
      exporting: !!this.exporting,
      unsaved: this.meta.configured && this.dirty,
      catalogSize: [...this.catalog.values()].filter((c) => c.name).length,
      imageSearch: this.imageSearch,
      audit: { ...this.audit },
    };
  }

  private changed(): void {
    this.version++;
    this.deps.onChange();
  }

  listRows(): InvRow[] {
    return [...this.rows.values()].sort((a, b) => a.excelRow - b.excelRow);
  }
  listAlerts(): InvAlert[] {
    return [...this.alerts.values()].sort((a, b) => b.createdAt - a.createdAt);
  }
  hasMessage(msgId: string): boolean {
    for (const r of this.rows.values()) if (r.sources.some((s) => s.msgId === msgId)) return true;
    for (const a of this.alerts.values()) if (a.status === 'open' && a.pending?.msgId === msgId) return true;
    return false;
  }

  // ================================================================== persistence
  private async saveMeta(): Promise<void> {
    await this.deps.repo.setKv(KV_INV_META, this.meta);
  }
  private async putRow(row: InvRow): Promise<InvRow> {
    row.updatedAt = this.now();
    row.skuKey = skuKey(row.sku);
    const id = (await this.deps.repo.db.put('invRows', row)) as number;
    row.id = id;
    this.rows.set(id, row);
    return row;
  }
  private async putAlert(alert: InvAlert): Promise<InvAlert> {
    const id = (await this.deps.repo.db.put('invAlerts', alert)) as number;
    alert.id = id;
    this.alerts.set(id, alert);
    return alert;
  }
  private async raise(type: AlertType, fields: Partial<InvAlert> & { params: Record<string, string | number> }): Promise<InvAlert> {
    // Never duplicate the same open alert.
    for (const a of this.alerts.values()) {
      if (a.status !== 'open' || a.type !== type) continue;
      if (fields.msgId && a.msgId === fields.msgId) return a;
      if (!fields.msgId && fields.rowId !== undefined && a.rowId === fields.rowId && !a.msgId) return a;
      if (!fields.msgId && fields.rowId === undefined && type === a.type && (type === 'external-change' || type === 'export-failed')) return a;
    }
    const alert = await this.putAlert({ type, status: 'open', createdAt: this.now(), ...fields });
    await this.deps.log('warning', `inv.alert.${type}`, fields.params);
    return alert;
  }
  private async closeAlert(alert: InvAlert, resolution: string): Promise<void> {
    alert.status = 'resolved';
    alert.resolvedAt = this.now();
    alert.resolution = resolution;
    await this.putAlert(alert);
  }

  // ================================================================== rows helpers
  private rowsBySku(key: string): InvRow[] {
    return [...this.rows.values()].filter((r) => r.skuKey === key && key !== '');
  }
  private nextExcelRow(): number {
    const layout = this.meta.layout;
    const start = layout?.dataStart ?? 3;
    const sep = new Set(layout?.separatorRows ?? []);
    let r = Math.max(start - 1, ...[...this.rows.values()].map((x) => x.excelRow));
    do r++;
    while (sep.has(r));
    return r;
  }
  /**
   * v1.3.2: pictures of the imported file were assigned to rows by a rounding
   * rule that put a few pictures in the next row. Re-assign them from the
   * original file using the real picture position, and rebuild the image-search
   * catalogue for them.
   */
  private async remapImportedPictures(): Promise<void> {
    if (!this.meta.configured || (this.meta.imageMapVersion ?? 1) >= 2) return;
    const original = await this.originalBytes();
    if (!original) return;
    const book = await XlsxBook.load(original);
    const imageCol = this.meta.layout?.cols.image;
    const pics = (await book.images()).filter((i) => imageCol === undefined || i.col === imageCol);
    const byRow = new Map<number, (typeof pics)[number]>();
    for (const p of pics) if (!byRow.has(p.row)) byRow.set(p.row, p);
    for (const row of this.rows.values()) {
      if (row.origin !== 'imported' || row.customImage) continue;
      const pic = byRow.get(row.excelRow);
      const key = pic ? `x:${pic.row}:${pic.mediaPath}` : undefined;
      if (row.imageKey === key) continue;
      if (row.imageKey?.startsWith('x:')) {
        this.catalog.delete(row.imageKey);
        await this.deps.repo.db.delete('catalog', row.imageKey);
      }
      row.imageKey = pic ? await this.storeThumbnail(key!, await book.mediaBytes(pic.mediaPath)) : undefined;
      row.excelHasImage = !!pic;
      await this.putRow(row);
    }
    this.meta.imageMapVersion = 2;
    await this.saveMeta();
    this.catalogBuild = null;
  }

  private async storeThumbnail(key: string, bytes: Uint8Array | null): Promise<string | undefined> {
    if (!bytes) return undefined;
    const thumb = await this.deps.thumbnail(bytes).catch(() => null);
    if (!thumb) return undefined;
    await this.deps.repo.db.put('invImages', {
      key,
      bytes: thumb.bytes.slice().buffer,
      mime: thumb.mime,
      width: thumb.width,
      height: thumb.height,
    });
    return key;
  }

  // ================================================================== names
  /** Name for a NEW SKU: same SKU anywhere → SKU family → picture similarity. */
  async resolveName(sku: string, vector: Float32Array | null): Promise<{ name: string; source: NameSource; score?: number } | null> {
    const key = skuKey(sku);
    const sameSku = [...this.rows.values()].find((r) => r.skuKey === key && isArabicName(r.name));
    if (sameSku) return { name: cleanName(sameSku.name), source: 'sku' };
    const fromCatalog = [...this.catalog.values()].find((c) => skuKey(c.sku) === key && isArabicName(c.name));
    if (fromCatalog) return { name: cleanName(fromCatalog.name), source: 'sku' };

    const family = skuFamily(sku.trim());
    if (family) {
      const famKey = skuKey(family);
      const names = new Set(
        [...this.rows.values()]
          .filter((r) => (r.skuKey === famKey || (skuFamily(r.sku.trim()) !== null && skuKey(skuFamily(r.sku.trim())) === famKey)) && isArabicName(r.name))
          .map((r) => cleanName(r.name)),
      );
      if (names.size === 1) return { name: [...names][0]!, source: 'family' };
    }

    if (vector) {
      const m = bestMatch(vector, [...this.catalog.values()], this.deps.match ?? DEFAULT_MATCH);
      if (m?.accepted && isArabicName(m.name)) return { name: cleanName(m.name), source: 'image', score: Math.round(m.score * 100) / 100 };
    }
    return null;
  }

  private async embed(bytes: Uint8Array | null): Promise<Float32Array | null> {
    if (!bytes || !this.deps.embedder) return null;
    try {
      const v = await this.deps.embedder.embed(bytes);
      if (!this.catalogBuild) this.imageSearch = 'ready';
      return v;
    } catch {
      this.imageSearch = 'error';
      return null;
    }
  }

  private async learn(row: InvRow, vector?: Float32Array | null): Promise<void> {
    if (!row.imageKey) return;
    const existing = this.catalog.get(row.imageKey);
    const entry: CatalogEntry = {
      key: row.imageKey,
      sku: row.sku.trim(),
      name: isArabicName(row.name) ? cleanName(row.name) : '',
      vector: vector ? Array.from(vector) : existing?.vector ?? [],
    };
    if (!entry.vector.length) return; // built later by buildCatalog()
    this.catalog.set(entry.key, entry);
    await this.deps.repo.db.put('catalog', entry);
  }

  /** Background: embed every stored product picture that has no vector yet. */
  buildCatalog(): Promise<void> {
    if (!this.deps.embedder) return Promise.resolve();
    this.catalogBuild ??= (async () => {
      this.imageSearch = 'loading';
      this.changed();
      try {
        for (const row of this.listRows()) {
          if (!row.imageKey) continue;
          const cur = this.catalog.get(row.imageKey);
          if (cur?.vector.length) {
            const name = isArabicName(row.name) ? cleanName(row.name) : '';
            if (cur.name !== name || cur.sku !== row.sku.trim()) {
              cur.name = name;
              cur.sku = row.sku.trim();
              await this.deps.repo.db.put('catalog', cur);
            }
            continue;
          }
          const img = await this.deps.repo.db.get('invImages', row.imageKey);
          if (!img) continue;
          const v = await this.embed(new Uint8Array(img.bytes));
          if (v) await this.learn(row, v);
        }
        this.imageSearch = 'ready';
      } catch {
        this.imageSearch = 'error';
      } finally {
        this.catalogBuild = null;
        this.changed();
      }
    })();
    return this.catalogBuild;
  }

  // ================================================================== messages
  /** Count one WhatsApp image message into the ledger (idempotent per message). */
  async applyMessage(m: MessageInput): Promise<ApplyOutcome> {
    const parsed = parseInventoryCaption(m.caption);
    const sku = sanitizeSku(m.sku) ?? m.sku;
    const key = skuKey(sku);
    if (m.qtyOverride !== undefined && !parsed.qty.ok) parsed.qty = { ok: true, qty: m.qtyOverride };
    const qty = parsed.qty.ok ? parsed.qty.qty : null;

    // 1) Already counted? Then only check it has not changed – never modify.
    for (const row of this.rows.values()) {
      const src = row.sources.find((s) => s.msgId === m.msgId);
      if (!src) continue;
      if (skuKey(src.sku) !== key || src.qty !== qty) {
        await this.raise('changed', {
          msgId: m.msgId,
          rowId: row.id,
          sku: src.sku,
          params: { sku: src.sku, newSku: sku, oldQty: src.qty ?? '—', newQty: qty ?? '—' },
          pending: { ...src, sku, qty, caption: m.caption },
        });
        return 'alert';
      }
      return 'already';
    }
    for (const a of this.alerts.values()) if (a.status === 'open' && a.pending?.msgId === m.msgId) return 'already';

    const source: InvSource = { msgId: m.msgId, chatId: m.chatId, sku, qty, caption: m.caption, ts: m.ts, seq: m.seq, hash: m.hash };
    const candidates = this.rowsBySku(key);
    let outcome: ApplyOutcome;
    let row: InvRow | undefined;

    if (candidates.length === 0) {
      const bytes = await m.loadImage().catch(() => null);
      const vector = await this.embed(bytes);
      const name = await this.resolveName(sku, vector);
      const excelRow = this.nextExcelRow();
      row = await this.putRow({
        excelRow,
        barcode: '',
        sku,
        skuKey: key,
        name: name?.name ?? '',
        unit: '',
        qty,
        notes: parsed.note,
        nameSource: name?.source,
        nameScore: name?.score,
        excelHasImage: false,
        sources: [source],
        origin: 'message',
        createdAt: this.now(),
        updatedAt: this.now(),
      });
      row.imageKey = await this.storeThumbnail(`m:${m.msgId}`, bytes);
      await this.putRow(row);
      await this.relayout();
      await this.learn(row, vector);
      if (!name) {
        await this.raise('name-not-found', { rowId: row.id, sku, params: { sku, note: parsed.note } });
      } else {
        await this.deps.log('info', 'inv.nameFound', { sku, name: name.name, source: name.source });
        if (name.source === 'image') {
          await this.raise('name-suggested', { rowId: row.id, sku, params: { sku, name: name.name, score: Math.round((name.score ?? 0) * 100) } });
        }
      }
      await this.deps.log('success', 'inv.rowAdded', { sku, qty: qty ?? '—' });
      outcome = 'added';
    } else {
      const chosen = candidates.length > 1 ? this.pickVariant(candidates, parsed.note) : candidates[0]!;
      if (!chosen) {
        await this.raise('multiple-rows', {
          msgId: m.msgId,
          sku,
          pending: source,
          candidates: candidates.map((c) => c.id!),
          params: { sku, qty: qty ?? '—', count: candidates.length, note: parsed.note },
        });
        return 'alert';
      }
      row = chosen;
      outcome = await this.contribute(row, source, parsed.note);
      if (outcome === 'alert') return outcome;
    }

    if (!parsed.qty.ok) {
      await this.raise(parsed.qty.reason === 'ambiguous' ? 'qty-ambiguous' : 'qty-missing', {
        msgId: m.msgId,
        rowId: row.id,
        sku,
        params: { sku, values: parsed.qty.candidates.join(' / ') },
      });
    }
    this.scheduleExport();
    this.changed();
    return outcome;
  }

  /** Among several rows of one SKU, pick the variant whose note appears in the caption. */
  private pickVariant(rows: InvRow[], note: string): InvRow | null {
    const text = normalizeCaption(note);
    if (!text) return null;
    const hits = rows
      .map((r) => ({ r, n: normalizeCaption(r.notes) }))
      .filter(({ n }) => {
        if (!n) return false;
        const i = text.indexOf(n);
        return i >= 0 && !/\d/.test(text[i - 1] ?? '') && !/\d/.test(text[i + n.length] ?? '');
      })
      .sort((a, b) => b.n.length - a.n.length);
    if (!hits.length) return null;
    if (hits.length > 1 && hits[0]!.n.length === hits[1]!.n.length) return null;
    return hits[0]!.r;
  }

  /** Add one message's count to an existing row (with the safety checks). */
  private async contribute(row: InvRow, source: InvSource, note: string): Promise<ApplyOutcome> {
    if (row.origin === 'imported' && row.sources.length === 0) {
      if (source.qty !== null && row.qty === source.qty) {
        row.sources.push({ ...source, linkedOnly: true });
        await this.putRow(row);
        await this.deps.log('info', 'inv.linked', { sku: row.sku.trim(), qty: source.qty });
        return 'linked';
      }
      await this.raise('imported-mismatch', {
        msgId: source.msgId,
        rowId: row.id,
        sku: source.sku,
        pending: source,
        params: { sku: row.sku.trim(), sheetQty: row.qty ?? '—', msgQty: source.qty ?? '—' },
      });
      return 'alert';
    }
    if (source.hash && row.sources.some((s) => s.hash === source.hash && s.qty === source.qty)) {
      await this.raise('possible-duplicate', {
        msgId: source.msgId,
        rowId: row.id,
        sku: source.sku,
        pending: source,
        params: { sku: row.sku.trim(), qty: source.qty ?? '—' },
      });
      return 'alert';
    }
    const before = row.qty;
    if (source.qty !== null) row.qty = (row.qty ?? 0) + source.qty;
    row.sources.push(source);
    if (!row.notes && note) row.notes = note;
    await this.putRow(row);
    await this.deps.log('success', 'inv.merged', { sku: row.sku.trim(), before: before ?? 0, add: source.qty ?? 0, after: row.qty ?? '—' });
    return 'merged';
  }

  // ================================================================== user edits
  private validate(patch: Partial<InvRow>): void {
    if (patch.name !== undefined && patch.name !== '' && !isArabicName(patch.name)) throw new InventoryError('name_not_arabic');
    if (patch.qty !== undefined && patch.qty !== null && (!Number.isFinite(patch.qty) || patch.qty < 0)) throw new InventoryError('invalid_qty');
    if (patch.sku !== undefined && patch.sku.trim() !== '' && !sanitizeSku(patch.sku.trim())) throw new InventoryError('invalid_sku');
  }

  async updateRow(
    id: number,
    patch: Partial<Pick<InvRow, 'barcode' | 'sku' | 'name' | 'unit' | 'qty' | 'notes'>>,
    nameSource: 'manual' | 'web' = 'manual',
  ): Promise<InvRow> {
    const row = this.rows.get(id);
    if (!row) throw new InventoryError('row_not_found');
    const clean = { ...patch };
    if (clean.name !== undefined) clean.name = cleanName(clean.name);
    if (clean.sku !== undefined) clean.sku = clean.sku.trim();
    this.validate(clean);
    Object.assign(row, clean);
    if (clean.name !== undefined) {
      row.nameSource = nameSource;
      row.nameScore = undefined;
    }
    await this.putRow(row);
    // Close alerts that this edit answers.
    for (const a of this.alerts.values()) {
      if (a.status !== 'open' || a.rowId !== id) continue;
      if ((a.type === 'name-not-found' || a.type === 'name-suggested') && clean.name !== undefined && isArabicName(row.name)) await this.closeAlert(a, 'name-entered');
      if ((a.type === 'qty-missing' || a.type === 'qty-ambiguous') && clean.qty !== undefined && row.qty !== null) await this.closeAlert(a, 'qty-entered');
    }
    if (clean.name !== undefined || clean.sku !== undefined) await this.learn(row);
    this.scheduleExport();
    this.changed();
    return row;
  }

  async addRow(patch: Partial<Pick<InvRow, 'barcode' | 'sku' | 'name' | 'unit' | 'qty' | 'notes'>>): Promise<InvRow> {
    const clean = { barcode: '', sku: '', name: '', unit: '', qty: null as number | null, notes: '', ...patch };
    clean.name = cleanName(clean.name);
    clean.sku = clean.sku.trim();
    this.validate(clean);
    const row = await this.putRow({
      ...clean,
      excelRow: this.nextExcelRow(),
      skuKey: skuKey(clean.sku),
      nameSource: clean.name ? 'manual' : undefined,
      excelHasImage: false,
      sources: [],
      origin: 'manual',
      createdAt: this.now(),
      updatedAt: this.now(),
    });
    await this.relayout();
    this.scheduleExport();
    this.changed();
    return this.rows.get(row.id!) ?? row;
  }

  async deleteRow(id: number): Promise<void> {
    const row = this.rows.get(id);
    if (!row) return;
    await this.deps.repo.db.delete('invRows', id);
    this.rows.delete(id);
    if (row.origin === 'imported' && !this.meta.pendingClears.includes(row.excelRow)) {
      this.meta.pendingClears.push(row.excelRow);
      await this.saveMeta();
    }
    await this.relayout();
    for (const a of this.alerts.values()) if (a.status === 'open' && a.rowId === id) await this.closeAlert(a, 'row-deleted');
    if (row.imageKey) {
      this.catalog.delete(row.imageKey);
      await this.deps.repo.db.delete('catalog', row.imageKey);
    }
    // Messages counted in this row become "not recorded" again (the audit can re-add them).
    this.scheduleExport();
    this.changed();
  }

  /**
   * The user adds / replaces a row's picture from inside the tool. The picture
   * is kept in full quality, used in Excel (centred, replacing the row's old
   * picture), saved in the folder as <SKU>.<ext> when no file has that name yet
   * (never overwritten), learned by the image search, and used to suggest a
   * name when the row has none.
   */
  async setRowImage(id: number, bytes: Uint8Array): Promise<{ savedFile?: string; suggestedName?: string }> {
    const row = this.rows.get(id);
    if (!row) throw new InventoryError('row_not_found');
    const format = sniffImage(bytes);
    if (!format) throw new InventoryError('not_an_image');
    const stamp = this.now();
    const fullKey = `u:${id}:${stamp}:full`;
    const size = imagePixelSize(bytes) ?? { width: 800, height: 800 };
    await this.deps.repo.db.put('invImages', { key: fullKey, bytes: bytes.slice().buffer, mime: format.mime, width: size.width, height: size.height });
    const thumbKey = (await this.storeThumbnail(`u:${id}:${stamp}`, bytes)) ?? fullKey;
    const oldKeys = [row.imageKey, row.fullImageKey].filter((k): k is string => !!k && k.startsWith('u:'));
    if (row.imageKey) {
      this.catalog.delete(row.imageKey);
      await this.deps.repo.db.delete('catalog', row.imageKey);
    }
    row.imageKey = thumbKey;
    row.fullImageKey = fullKey;
    row.customImage = true;
    await this.putRow(row);
    for (const k of oldKeys) await this.deps.repo.db.delete('invImages', k);

    // Copy into the folder under the SKU name – only if no picture of that SKU exists yet.
    let savedFile: string | undefined;
    const dir = this.deps.getDirectory();
    const sku = sanitizeSku(row.sku.trim());
    if (dir && sku) {
      try {
        if (!(await findExistingSkuFiles(dir, sku)).length) {
          const name = `${sku}.${format.ext}`;
          await writeVerified(dir, name, bytes, await sha256Hex(bytes));
          savedFile = name;
        }
      } catch {
        /* folder not writable – the picture is still kept in the tool and in Excel */
      }
    }
    const vector = await this.embed(bytes);
    let suggestedName: string | undefined;
    if (!row.name) {
      const name = await this.resolveName(row.sku, vector);
      if (name) {
        row.name = name.name;
        row.nameSource = name.source;
        row.nameScore = name.score;
        await this.putRow(row);
        suggestedName = name.name;
        if (name.source === 'image') await this.raise('name-suggested', { rowId: row.id, sku: row.sku, params: { sku: row.sku, name: name.name, score: Math.round((name.score ?? 0) * 100) } });
        for (const a of this.alerts.values()) if (a.status === 'open' && a.rowId === id && a.type === 'name-not-found') await this.closeAlert(a, 'name-from-picture');
      }
    }
    await this.learn(row, vector);
    await this.deps.log('success', 'inv.imageSet', { sku: row.sku.trim() || String(row.excelRow) });
    this.scheduleExport();
    this.changed();
    return { savedFile, suggestedName };
  }

  /** Resolve the "file edited outside the tool" situation from the banner. */
  async resolveExternal(action: 'reimport' | 'overwrite'): Promise<void> {
    const alert = [...this.alerts.values()].find((a) => a.status === 'open' && a.type === 'external-change');
    if (alert) await this.resolveAlert(alert.id!, action);
    else if (action === 'overwrite') {
      this.meta.lastHash = '__force__';
      await this.saveMeta();
    }
    this.exportError = undefined;
    await this.exportNow();
  }

  /** Apply the user's decision on an alert. */
  async resolveAlert(id: number, action: string): Promise<void> {
    const a = this.alerts.get(id);
    if (!a || a.status !== 'open') return;
    const row = a.rowId !== undefined ? this.rows.get(a.rowId) : undefined;
    switch (a.type) {
      case 'possible-duplicate':
      case 'imported-mismatch':
        if (action === 'add' && row && a.pending) {
          if (a.pending.qty !== null) row.qty = (row.qty ?? 0) + a.pending.qty;
          row.sources.push(a.pending);
          await this.putRow(row);
        } else if (action === 'link' && row && a.pending) {
          row.sources.push({ ...a.pending, linkedOnly: true });
          await this.putRow(row);
        } else if (action !== 'ignore') return;
        break;
      case 'multiple-rows':
        if (action.startsWith('row:') && a.pending) {
          const target = this.rows.get(Number(action.slice(4)));
          if (!target) return;
          if (a.pending.qty !== null) target.qty = (target.qty ?? 0) + a.pending.qty;
          target.sources.push(a.pending);
          await this.putRow(target);
        } else if (action === 'new' && a.pending) {
          const template = a.candidates?.map((c) => this.rows.get(c)).find(Boolean);
          await this.putRow({
            excelRow: this.nextExcelRow(),
            barcode: '',
            sku: a.pending.sku,
            skuKey: skuKey(a.pending.sku),
            name: template?.name ?? '',
            nameSource: template?.name ? 'sku' : undefined,
            unit: template?.unit ?? '',
            qty: a.pending.qty,
            notes: String(a.params.note ?? ''),
            excelHasImage: false,
            sources: [a.pending],
            origin: 'message',
            createdAt: this.now(),
            updatedAt: this.now(),
          });
          await this.relayout();
        } else if (action !== 'ignore') return;
        break;
      case 'changed':
        if (action === 'apply' && row && a.pending && skuKey(a.pending.sku) === row.skuKey) {
          const src = row.sources.find((s) => s.msgId === a.msgId);
          if (src) {
            const delta = (a.pending.qty ?? 0) - (src.qty ?? 0);
            if (!src.linkedOnly) row.qty = (row.qty ?? 0) + delta;
            src.qty = a.pending.qty;
            src.caption = a.pending.caption;
            await this.putRow(row);
          }
        } else if (action !== 'ignore') return;
        break;
      case 'external-change':
        if (action === 'overwrite') {
          this.meta.lastHash = '__force__';
          await this.saveMeta();
        } else if (action === 'reimport') {
          await this.reimportFromFolder();
        } else if (action !== 'ignore') return;
        break;
      case 'name-suggested':
        if (action === 'confirm' && row) {
          row.nameSource = 'manual';
          await this.putRow(row);
        } else if (action !== 'ignore') return;
        break;
      default:
        if (action !== 'ignore') return;
    }
    await this.closeAlert(a, action);
    this.scheduleExport();
    this.changed();
  }

  // ================================================================== import / export
  async importWorkbook(bytes: Uint8Array, fileName: string, opts: { base?: Uint8Array } = {}): Promise<{ rows: number; images: number; duplicates: number }> {
    let book: XlsxBook;
    let layout: SheetLayout;
    try {
      book = await XlsxBook.load(bytes);
      layout = detectLayout(book);
    } catch (e) {
      if (e instanceof LayoutError) throw new InventoryError(e.code === 'missing_columns' ? `missing_columns:${e.missing.join(',')}` : e.code);
      if (e instanceof XlsxError) throw new InventoryError(e.message);
      throw e;
    }
    const { cols } = layout;
    const sep = new Set(layout.separatorRows);
    const old = this.listRows();
    const imported: InvRow[] = [];
    for (let r = layout.dataStart; r <= book.maxRow; r++) {
      if (sep.has(r) || !isUsedRow(book, r, layout)) continue;
      const qtyRaw = book.getCell(r, cols.qty!);
      const qtyNum = typeof qtyRaw === 'number' ? qtyRaw : qtyRaw !== null && qtyRaw !== '' && Number.isFinite(Number(qtyRaw)) ? Number(qtyRaw) : null;
      const sku = cols.sku ? book.getText(r, cols.sku) : '';
      imported.push({
        excelRow: r,
        seq: cols.seq ? book.getCell(r, cols.seq) : null,
        barcode: cols.barcode ? rawText(book.getCell(r, cols.barcode)) : '',
        sku: rawText(book.getCell(r, cols.sku!)),
        skuKey: skuKey(sku),
        name: cols.name ? rawText(book.getCell(r, cols.name)) : '',
        unit: cols.unit ? rawText(book.getCell(r, cols.unit)) : '',
        qty: qtyNum,
        notes: cols.notes ? rawText(book.getCell(r, cols.notes)) : '',
        nameSource: 'excel',
        excelHasImage: false,
        sources: [],
        origin: 'imported',
        createdAt: this.now(),
        updatedAt: this.now(),
      });
    }
    // Merge with the previous table so nothing done in the tool is lost:
    //  - same Excel row + SKU → field-by-field 3-way merge against the last file the
    //    tool wrote (`base`): a value the user changed in Excel wins, otherwise the
    //    tool's (newer) value is kept; without a base, empty cells are filled from the tool;
    //  - message counts, pictures added in the tool and name sources are carried over;
    //  - rows added in the tool (WhatsApp / by hand) that are not in the file are kept.
    const baseBook = opts.base ? await XlsxBook.load(opts.base).catch(() => null) : null;
    const fields = ['barcode', 'name', 'unit', 'qty', 'notes'] as const;
    const norm = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
    const leftovers: InvRow[] = [];
    for (const o of old) {
      const match = imported.find((n) => n.excelRow === o.excelRow && n.skuKey === o.skuKey && (o.skuKey !== '' || norm(n.name) === norm(o.name)));
      if (!match) {
        if (o.origin !== 'imported') leftovers.push(o);
        continue;
      }
      for (const f of fields) {
        const col = cols[f];
        const fileVal = match[f];
        const toolVal = o[f];
        let useTool: boolean;
        if (baseBook && col) useTool = norm(baseBook.getCell(o.excelRow, col)) === norm(fileVal);
        else useTool = norm(fileVal) === '' && norm(toolVal) !== '';
        if (useTool) (match as unknown as Record<string, unknown>)[f] = toolVal;
      }
      if (norm(match.name) === norm(o.name)) {
        match.nameSource = o.nameSource;
        match.nameScore = o.nameScore;
      }
      match.sources = o.sources;
      if (o.customImage || o.origin !== 'imported') {
        match.imageKey = o.imageKey;
        match.fullImageKey = o.fullImageKey;
        match.customImage = o.customImage;
      }
    }

    // Replace the ledger (remember old→new row ids so open alerts keep pointing at their rows).
    const idMap = new Map<number, number>();
    const matchedOld = new Map<InvRow, number>();
    for (const o of old) {
      const match = imported.find((n) => n.excelRow === o.excelRow && n.skuKey === o.skuKey);
      if (match && o.id !== undefined) matchedOld.set(match, o.id);
    }
    const db = this.deps.repo.db;
    await db.clear('invRows');
    this.rows.clear();
    for (const r of imported) {
      await this.putRow(r);
      const oldId = matchedOld.get(r);
      if (oldId !== undefined) idMap.set(oldId, r.id!);
    }
    leftovers.sort((a, b) => (a.sources[0]?.ts ?? a.createdAt) - (b.sources[0]?.ts ?? b.createdAt) || a.createdAt - b.createdAt);
    for (const o of leftovers) {
      const oldId = o.id;
      delete o.id;
      o.excelHasImage = false;
      o.excelRow = this.nextExcelRow();
      await this.putRow(o);
      if (oldId !== undefined) idMap.set(oldId, o.id!);
    }
    for (const a of [...this.alerts.values()]) {
      if (a.status !== 'open') continue;
      if (a.type === 'excel-duplicate-sku' || a.type === 'external-change') {
        await this.closeAlert(a, 'reimported');
        continue;
      }
      const remapped = a.rowId !== undefined ? idMap.get(a.rowId) : undefined;
      if (a.rowId !== undefined && remapped === undefined) {
        await this.closeAlert(a, 'row-removed-by-import');
        continue;
      }
      if (remapped !== undefined) a.rowId = remapped;
      if (a.candidates) a.candidates = a.candidates.map((c) => idMap.get(c)).filter((c): c is number => c !== undefined);
      await this.putAlert(a);
    }

    // Pictures already in the file → thumbnails + image-search catalogue.
    let images = 0;
    const byRow = new Map([...this.rows.values()].map((r) => [r.excelRow, r]));
    for (const img of await book.images()) {
      const row = byRow.get(img.row);
      if (!row) continue;
      row.excelHasImage = true;
      if (row.imageKey) continue;
      const media = await book.mediaBytes(img.mediaPath);
      const key = await this.storeThumbnail(`x:${img.row}:${img.mediaPath}`, media);
      if (key) {
        row.imageKey = key;
        images++;
      }
      await this.putRow(row);
    }

    // SKUs that appear on several rows in the user's file (informational).
    const seen = new Map<string, InvRow[]>();
    for (const r of this.rows.values()) if (r.skuKey) seen.set(r.skuKey, [...(seen.get(r.skuKey) ?? []), r]);
    let duplicates = 0;
    for (const [, list] of seen) {
      if (list.length < 2) continue;
      duplicates++;
      await this.raise('excel-duplicate-sku', {
        rowId: list[0]!.id,
        sku: list[0]!.sku.trim(),
        params: { sku: list[0]!.sku.trim(), rows: list.map((x) => x.excelRow).join('، ') },
      });
    }

    await db.put('kv', bytes.slice().buffer, KV_INV_BASE);
    await db.put('kv', bytes.slice().buffer, KV_INV_ORIGINAL);
    this.meta = {
      configured: true,
      fileName: safeFileName(fileName),
      layout,
      lastHash: await sha256Hex(bytes),
      pendingClears: [],
      lastImportedRow: Math.max(layout.dataStart - 1, ...imported.map((r) => r.excelRow)),
      imageMapVersion: 2,
      importedAt: this.now(),
      lastExportAt: this.meta.lastExportAt,
    };
    await this.saveMeta();
    await this.relayout();
    this.catalogBuild = null;
    void this.buildCatalog();
    await this.deps.log('success', 'inv.imported', { rows: imported.length, images, file: this.meta.fileName });
    this.scheduleExport(0);
    this.changed();
    return { rows: imported.length, images, duplicates };
  }

  async createNewWorkbook(fileName = DEFAULT_FILE_NAME): Promise<void> {
    const bytes = await createBlankInventoryWorkbook();
    const messageRows = this.listRows();
    await this.importWorkbook(bytes, fileName);
    // importWorkbook keeps message rows; nothing else to do.
    void messageRows;
  }

  private async reimportFromFolder(): Promise<void> {
    const dir = this.deps.getDirectory();
    if (!dir) throw new InventoryError('folder_unavailable');
    const fh = await tryGetFile(dir, this.meta.fileName);
    if (!fh) throw new InventoryError('file_missing');
    const bytes = new Uint8Array(await (await fh.getFile()).arrayBuffer());
    // Base = the last file the tool wrote → lets the merge tell the user's Excel edits from stale values.
    const base = await this.deps.repo.getKv<ArrayBuffer>(KV_INV_BASE);
    await this.importWorkbook(bytes, this.meta.fileName, { base: base ? new Uint8Array(base) : undefined });
  }

  scheduleExport(delay = this.deps.exportDelayMs ?? 2500): void {
    if (!this.meta.configured) return;
    this.dirty = true;
    if (this.exportTimer) clearTimeout(this.exportTimer);
    this.exportTimer = setTimeout(() => {
      this.exportTimer = null;
      void this.exportNow();
    }, delay);
  }

  /** Write the ledger into the Excel file in the selected folder. */
  async exportNow(): Promise<void> {
    if (this.exporting) {
      await this.exporting;
      return this.exportNow();
    }
    if (!this.meta.configured || !this.meta.layout) return;
    this.exporting = this.doExport().finally(() => {
      this.exporting = null;
      this.changed();
    });
    return this.exporting;
  }

  /**
   * Write every ledger row (values, sequence numbers, new pictures) and pending
   * row deletions into a workbook. Used both for the file in the folder and for
   * "download a copy", so both always contain all additions and edits.
   */
  private async applyLedger(book: XlsxBook): Promise<InvRow[]> {
    const { cols } = this.meta.layout!;
    // Rows of the original file the user deleted in the tool.
    for (const r of this.meta.pendingClears) {
      if ([...this.rows.values()].some((x) => x.excelRow === r)) continue;
      for (const k of ['barcode', 'sku', 'name', 'unit', 'qty', 'notes'] as const) if (cols[k]) book.setCell(r, cols[k]!, null);
      if (cols.image) await book.removeImagesAt(r, cols.image);
    }
    const rows = this.listRows();
    const withImage: InvRow[] = [];
    let lastSeq = 0;
    for (const row of rows) {
      const r = row.excelRow;
      if (cols.sku) book.setCell(r, cols.sku, cellValue(row.sku, book.getCell(r, cols.sku)));
      if (cols.barcode) book.setCell(r, cols.barcode, cellValue(row.barcode, book.getCell(r, cols.barcode)));
      if (cols.name) book.setCell(r, cols.name, row.name === '' ? null : row.name);
      if (cols.unit) book.setCell(r, cols.unit, row.unit === '' ? null : row.unit);
      if (cols.notes) book.setCell(r, cols.notes, row.notes === '' ? null : row.notes);
      if (cols.qty) book.setCell(r, cols.qty, row.qty);
      if (cols.seq) {
        const current = book.getText(r, cols.seq);
        if (/^\d+$/.test(current)) lastSeq = Number(current);
        else if (current === '') {
          lastSeq += 1;
          book.setCell(r, cols.seq, lastSeq);
          row.seq = lastSeq;
        }
      }
      // Rows added by the tool – and rows whose picture the user set in the tool – get their own picture.
      if (row.customImage && cols.image) await book.removeImagesAt(r, cols.image);
      if ((row.origin !== 'imported' || row.customImage) && row.imageKey && cols.image) {
        const img = await this.deps.repo.db.get('invImages', row.imageKey);
        if (img) {
          await book.addImage(r, cols.image, new Uint8Array(img.bytes), img.mime === 'image/png' ? 'png' : 'jpeg', { width: img.width, height: img.height });
          withImage.push(row);
        }
      }
    }
    // Every picture centred in its cell (the user's own pictures too).
    if (cols.image) await book.centerImages(cols.image, new Set(rows.map((r) => r.excelRow)));
    return withImage;
  }

  /** The user's original workbook – every generated workbook starts from it. */
  private async originalBytes(): Promise<Uint8Array | null> {
    const original = (await this.deps.repo.getKv<ArrayBuffer>(KV_INV_ORIGINAL)) ?? (await this.deps.repo.getKv<ArrayBuffer>(KV_INV_BASE));
    return original ? new Uint8Array(original) : null;
  }

  /**
   * Generate the workbook = original file + the inventory table, exactly as
   * shown in the dashboard. Used for the file in the folder AND for "download a
   * copy", so both are always identical to the table.
   */
  private async generate(): Promise<Uint8Array> {
    const original = await this.originalBytes();
    if (!original) throw new InventoryError('no_base');
    await this.relayout();
    const book = await XlsxBook.load(original);
    await this.applyLedger(book);
    return book.save();
  }

  /** Fresh workbook with everything in the ledger, independent of the folder (for "download a copy"). */
  async buildWorkbook(): Promise<{ bytes: Uint8Array; fileName: string }> {
    if (!this.meta.configured || !this.meta.layout) throw new InventoryError('not_configured');
    return { bytes: await this.generate(), fileName: this.meta.fileName };
  }

  private async doExport(): Promise<void> {
    const dir = this.deps.getDirectory();
    if (!dir) {
      this.exportError = 'folder';
      return;
    }
    try {
      // Never overwrite edits made to the file outside the tool.
      const onDisk = await readFileHash(dir, this.meta.fileName);
      if (onDisk && this.meta.lastHash !== '__force__' && onDisk.hash !== this.meta.lastHash) {
        this.exportError = 'external';
        await this.raise('external-change', { params: { file: this.meta.fileName } });
        return;
      }
      const out = await this.generate();
      const hash = await sha256Hex(out);
      if (!onDisk || onDisk.hash !== hash) {
        await writeVerified(dir, this.meta.fileName, out, hash, { allowOverwrite: true });
      }
      await this.deps.repo.db.put('kv', out.slice().buffer, KV_INV_BASE);
      this.meta.lastHash = hash;
      this.meta.lastExportAt = this.now();
      this.dirty = false;
      await this.saveMeta();
      this.exportError = undefined;
      for (const a of this.alerts.values()) if (a.status === 'open' && a.type === 'export-failed') await this.closeAlert(a, 'exported');
    } catch (e) {
      // On Windows a workbook that is open in Excel is locked: it cannot be replaced until Excel closes it.
      const msg = e instanceof FolderError && (e.code === 'write-failed' || e.code === 'verify-failed') ? 'locked' : e instanceof FolderError ? e.code : errorMessage(e);
      this.exportError = msg;
      await this.raise('export-failed', { params: { file: this.meta.fileName, error: msg } });
      this.scheduleExport(15_000);
    }
  }

  /** Current Excel bytes (for "download a copy"). */
  async currentWorkbook(): Promise<{ bytes: ArrayBuffer; fileName: string } | null> {
    const base = await this.deps.repo.getKv<ArrayBuffer>(KV_INV_BASE);
    return base ? { bytes: base, fileName: this.meta.fileName } : null;
  }

  /** Stop timers and wait for background work (engine shutdown / tests). */
  async dispose(): Promise<void> {
    if (this.exportTimer) clearTimeout(this.exportTimer);
    this.exportTimer = null;
    await this.catalogBuild?.catch(() => undefined);
    await this.exporting?.catch(() => undefined);
  }

  get isConfigured(): boolean {
    return this.meta.configured;
  }
  get fileName(): string {
    return this.meta.fileName;
  }
}

function rawText(v: string | number | null): string {
  return v === null ? '' : String(v);
}

/** Keep numbers as numbers in Excel (8122), everything else as written text. */
function cellValue(text: string, current: string | number | null): string | number | null {
  if (text === '') return null;
  if (typeof current === 'number' && String(current) === text.trim()) return current;
  if (/^[1-9]\d{0,14}$/.test(text)) return Number(text);
  return text;
}

function safeFileName(name: string): string {
  const base = name.replace(/[\\/:*?"<>|]/g, '_').trim() || DEFAULT_FILE_NAME;
  return /\.xlsx$/i.test(base) ? base : `${base}.xlsx`;
}
