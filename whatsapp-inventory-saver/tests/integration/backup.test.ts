import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { jpeg } from '../fixtures/images';
import { MemoryDirectory } from '../fixtures/memory-fs';
import { FakeEmbedder, identityThumbnail } from '../fixtures/fake-embedder';
import { XlsxBook } from '../../src/inventory/xlsx';
import { BACKUP_DIR, BACKUP_LATEST, dailyNamesToDelete } from '../../src/storage/backup';
import { FakeWhatsApp, bootEngine, connectWhatsApp, settle, shutdown, uniqueDb, waitFor } from './harness';

const CHAT = '120363000000@g.us';
const FIXTURE = readFileSync(resolve(__dirname, '../fixtures/inventory-template.xlsx'));
const extra = () => ({ embedder: new FakeEmbedder(), thumbnail: identityThumbnail });
const snapshot = (rows: { sku: string; name: string; qty: number | null; excelRow: number; sources: unknown[] }[]) =>
  rows.map((r) => [r.excelRow, r.sku.trim(), r.name, r.qty, r.sources.length]);

describe('backup & restore after removing and reinstalling the extension', () => {
  it('restores everything from the last operation and never re-downloads or re-counts', async () => {
    const wa = new FakeWhatsApp();
    wa.addChat(CHAT, 'جرد محل جدة 2026');
    const dir = new MemoryDirectory();
    // ---- normal work ----
    const h = await bootEngine(uniqueDb('bk'), dir, { mode: 'active', includeOwnMessages: true }, extra());
    await h.engine.inventory.importWorkbook(new Uint8Array(FIXTURE), 'جرد.xlsx');
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const msgs = [
      wa.addMessage(CHAT, { caption: 'رقم الصنف 7386-M العدد 66', image: jpeg(1) }),
      wa.addMessage(CHAT, { caption: 'رقم الصنف 7386-M العدد 4', image: jpeg(2) }),
      wa.addMessage(CHAT, { caption: 'رقم الصنف 7389-S العدد 40', image: jpeg(3) }),
    ];
    await bridge.deliverBatch(msgs);
    await settle(h);
    const row = h.engine.inventory.listRows().find((r) => r.sku === '7386-M')!;
    await h.engine.inventory.updateRow(row.id!, { name: 'كسارات مقاس M' });
    await h.engine.inventory.exportNow();
    const backupDir = () => dir.dirs.get(BACKUP_DIR)!;
    await waitFor(() => !!dir.dirs.get(BACKUP_DIR)?.files.get(BACKUP_LATEST) && !h.engine.backup.state.writing, 5000, 'auto backup');
    await new Promise((r) => setTimeout(r, 100));
    await h.engine.backup.writeNow(true);
    const before = snapshot(h.engine.inventory.listRows());
    const backupBytes = backupDir().files.get(BACKUP_LATEST)!;
    expect(backupBytes.length).toBeGreaterThan(1000);
    expect([...backupDir().files.keys()].some((n) => n.startsWith('نسخة '))).toBe(true); // daily copy
    await shutdown(h, bridge);

    // ---- the extension is removed and installed again: empty database, same folder ----
    const db2 = uniqueDb('bk-reinstall');
    const h2 = await bootEngine(db2, dir, {}, extra());
    expect(h2.engine.backup.state.available?.counts).toMatchObject({ inventoryRows: 8, tasks: 3 });
    expect(h2.engine.getState().inventory!.rows).toBe(0);
    // An empty install never overwrites the backup.
    await h2.engine.backup.writeNow(false);
    expect(backupDir().files.get(BACKUP_LATEST)).toEqual(backupBytes);

    const res = await h2.engine.backup.restore();
    expect(res.settings).toMatchObject({ mode: 'active', includeOwnMessages: true });
    await shutdown(h2);

    // ---- engine restarts on the restored data ----
    const h3 = await bootEngine(db2, dir, res.settings ?? {}, extra());
    expect(snapshot(h3.engine.inventory.listRows())).toEqual(before);
    expect(h3.engine.state.monitoring).toBe('running');
    expect(h3.engine.getState().inventory).toMatchObject({ configured: true, fileName: 'جرد.xlsx' });
    expect(h3.engine.inventory.listRows().find((r) => r.sku === '7386-M')).toMatchObject({ name: 'كسارات مقاس M', qty: 70 });
    const downloadsBefore = wa.totalDownloads();
    const b3 = await connectWhatsApp(h3.engine, wa, CHAT);
    await b3.deliverBatch(msgs); // WhatsApp shows the same messages again
    await settle(h3);
    expect(wa.totalDownloads()).toBe(downloadsBefore);
    expect(h3.engine.inventory.listRows().find((r) => r.sku === '7386-M')!.qty).toBe(70);
    // The Excel file is regenerated identically from the restored original + table.
    const { bytes } = await h3.engine.inventory.buildWorkbook();
    const book = await XlsxBook.load(bytes);
    for (const r of h3.engine.inventory.listRows()) expect(book.getText(r.excelRow, 3)).toBe(r.sku.trim());
    // Work continues normally after the restore.
    await b3.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 7389-S العدد 2', image: jpeg(9) }));
    await settle(h3);
    expect(h3.engine.inventory.listRows().find((r) => r.sku === '7389-S')!.qty).toBe(42);
  });

  it('a downloaded backup file can be restored into a fresh install', async () => {
    const wa = new FakeWhatsApp();
    wa.addChat(CHAT, 'x');
    const dir = new MemoryDirectory();
    const h = await bootEngine(uniqueDb('bk2'), dir, {}, extra());
    await h.engine.inventory.addRow({ sku: 'Y035', name: 'مثلث بلياردو', qty: 8 });
    const { bytes } = await h.engine.backup.build();
    await shutdown(h);
    const db2 = uniqueDb('bk2b');
    const h2 = await bootEngine(db2, new MemoryDirectory(), {}, extra());
    await h2.engine.backup.restore(bytes);
    await shutdown(h2);
    const h3 = await bootEngine(db2, new MemoryDirectory(), {}, extra());
    expect(h3.engine.inventory.listRows().map((r) => [r.sku, r.name, r.qty])).toEqual([['Y035', 'مثلث بلياردو', 8]]);
  });

  it('rejects files that are not backups', async () => {
    const h = await bootEngine(uniqueDb('bk3'), new MemoryDirectory(), {}, extra());
    await expect(h.engine.backup.restore(new TextEncoder().encode('nope'))).rejects.toThrow('backup_invalid');
  });

  it('keeps the last 7 daily copies', () => {
    const names = Array.from({ length: 10 }, (_, i) => `نسخة 2026-12-${String(i + 1).padStart(2, '0')}.wisbackup`);
    expect(dailyNamesToDelete([...names, 'آخر نسخة احتياطية.wisbackup'])).toEqual(names.slice(0, 3));
  });
});
