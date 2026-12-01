import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { jpeg } from '../fixtures/images';
import { MemoryDirectory } from '../fixtures/memory-fs';
import { BACKUP_DIR, BACKUP_LATEST, dailyNamesToDelete } from '../../src/storage/backup';
import { openDatabase, Repository } from '../../src/storage/database/db';
import { bootEngine, connectWhatsApp, settle, shutdown, uniqueDb, waitFor } from './harness';
import { FakeWhatsApp } from '../fixtures/fake-whatsapp';

const CHAT = '120363000000@g.us';

describe('backup & restore after removing and reinstalling the extension', () => {
  it('restores the processed messages so nothing is downloaded or saved twice', async () => {
    const wa = new FakeWhatsApp();
    wa.addChat(CHAT, 'جرد محل جدة 2026');
    const dir = new MemoryDirectory();
    // ---- normal work ----
    const h = await bootEngine(uniqueDb('bk'), dir, { mode: 'active', includeOwnMessages: true });
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const msgs = [
      wa.addMessage(CHAT, { caption: 'رقم الصنف 7386-M العدد 66', image: jpeg(1) }),
      wa.addMessage(CHAT, { caption: 'رقم الصنف 7387-L العدد 4', image: jpeg(2) }),
      wa.addMessage(CHAT, { caption: 'رقم الصنف 7389-S العدد 40', image: jpeg(3) }),
    ];
    await bridge.deliverBatch(msgs);
    await settle(h);
    const backupDir = () => dir.dirs.get(BACKUP_DIR)!;
    await waitFor(() => !!dir.dirs.get(BACKUP_DIR)?.files.get(BACKUP_LATEST) && !h.engine.backup.state.writing, 5000, 'auto backup');
    await new Promise((r) => setTimeout(r, 100));
    await h.engine.backup.writeNow(true);
    const backupBytes = backupDir().files.get(BACKUP_LATEST)!;
    expect([...backupDir().files.keys()].some((n) => n.startsWith('نسخة '))).toBe(true); // daily copy
    await shutdown(h, bridge);

    // ---- removed and installed again: empty database, same folder ----
    const db2 = uniqueDb('bk-reinstall');
    const h2 = await bootEngine(db2, dir);
    expect(h2.engine.backup.state.available?.counts).toMatchObject({ tasks: 3, saved: 3, files: 3 });
    // An empty install never overwrites the backup.
    await h2.engine.backup.writeNow(false);
    expect(backupDir().files.get(BACKUP_LATEST)).toEqual(backupBytes);
    const res = await h2.engine.backup.restore();
    expect(res.settings).toMatchObject({ mode: 'active', includeOwnMessages: true });
    await shutdown(h2);

    // ---- engine restarts on the restored data ----
    const h3 = await bootEngine(db2, dir, res.settings ?? {});
    expect(h3.engine.state.monitoring).toBe('running');
    expect((await h3.repo.listFiles()).map((f) => f.filename).sort()).toEqual(['7386-M.jpg', '7387-L.jpg', '7389-S.jpg']);
    const downloadsBefore = wa.totalDownloads();
    const b3 = await connectWhatsApp(h3.engine, wa, CHAT);
    await b3.deliverBatch(msgs); // WhatsApp shows the same messages again
    await settle(h3);
    expect(wa.totalDownloads()).toBe(downloadsBefore);
    // Work continues normally after the restore.
    await b3.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 7390 العدد 2', image: jpeg(9) }));
    await settle(h3);
    expect(dir.names()).toEqual(['7386-M.jpg', '7387-L.jpg', '7389-S.jpg', '7390.jpg']);
  });

  it('restores a backup made by an older version that still had Excel data', async () => {
    const h = await bootEngine(uniqueDb('bk-old'), new MemoryDirectory());
    const { bytes } = await h.engine.backup.build();
    await shutdown(h);
    // Inject the removed inventory stores / keys into the backup like 1.x versions wrote them.
    const zip = await JSZip.loadAsync(bytes);
    const data = JSON.parse(await zip.file('data.json')!.async('string'));
    data.stores.invRows = [{ id: 1, sku: 'Y035', qty: 8 }];
    data.stores.catalog = [{ id: 1 }];
    data.kv.push(['inv.meta', { fileName: 'جرد.xlsx' }], ['custom', 1]);
    zip.file('data.json', JSON.stringify(data));
    const old = await zip.generateAsync({ type: 'uint8array' });

    const db2 = uniqueDb('bk-old2');
    const h2 = await bootEngine(db2, new MemoryDirectory());
    await h2.engine.backup.restore(old);
    await shutdown(h2);
    const repo = new Repository(await openDatabase(db2));
    expect([...repo.db.objectStoreNames]).not.toContain('invRows');
    expect(await repo.getKv('inv.meta')).toBeUndefined();
    expect(await repo.getKv('custom')).toBe(1);
    repo.db.close();
  });

  it('rejects files that are not backups', async () => {
    const h = await bootEngine(uniqueDb('bk3'), new MemoryDirectory());
    await expect(h.engine.backup.restore(new TextEncoder().encode('nope'))).rejects.toThrow('backup_invalid');
  });

  it('keeps the last 7 daily copies', () => {
    const names = Array.from({ length: 10 }, (_, i) => `نسخة 2026-12-${String(i + 1).padStart(2, '0')}.wisbackup`);
    expect(dailyNamesToDelete([...names, 'آخر نسخة احتياطية.wisbackup'])).toEqual(names.slice(0, 3));
  });
});
