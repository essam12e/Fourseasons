import { describe, expect, it } from 'vitest';
import { DATASET } from '../fixtures/dataset';
import { jpeg, png } from '../fixtures/images';
import { MemoryDirectory } from '../fixtures/memory-fs';
import { sha256Hex } from '../../src/utils/bytes';
import { FakeWhatsApp, bootEngine, connectWhatsApp, settle, shutdown, uniqueDb, waitFor } from './harness';

const CHAT = '966500000000@c.us';
const OTHER = '966511111111@c.us';

function setup() {
  const wa = new FakeWhatsApp();
  wa.addChat(CHAT, 'المستودع');
  wa.addChat(OTHER, 'Family');
  return { wa, dir: new MemoryDirectory(), db: uniqueDb() };
}

describe('end-to-end pipeline with the realistic dataset', () => {
  it('saves exactly 179.jpg 180.jpg 181.jpg 182.jpg with original bytes', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const msgs = DATASET.map((d, i) => wa.addMessage(CHAT, { caption: d.caption, image: jpeg(i + 1) }));
    for (const m of msgs) await bridge.deliver(m);
    await settle(h);

    expect(dir.names()).toEqual(['179.jpg', '180.jpg', '181.jpg', '182.jpg']);
    for (const [i, d] of DATASET.entries()) expect(dir.files.get(`${d.sku}.jpg`)).toEqual(jpeg(i + 1));
    expect(h.engine.state.stats).toMatchObject({ saved: 4, duplicates: 0, failed: 0, missingSku: 0, conflicts: 0 });
    expect(h.logCodes()).toEqual(expect.arrayContaining(['log.detected', 'log.skuExtracted', 'log.downloaded', 'log.saved']));
  });

  it('browser restart does not download the dataset again and resumes from the checkpoint (10)', async () => {
    const { wa, dir, db } = setup();
    let h = await bootEngine(db, dir);
    await h.engine.start();
    let bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const msgs = DATASET.map((d, i) => wa.addMessage(CHAT, { caption: d.caption, image: jpeg(i + 1) }));
    for (const m of msgs) await bridge.deliver(m);
    await settle(h);
    expect(wa.totalDownloads()).toBe(4);
    const cp = await h.repo.getCheckpoint(CHAT);
    expect(cp?.lastProcessedMsgId).toBe(msgs[3]!.id);
    await shutdown(h, bridge);

    // While Chrome was closed, two more product photos arrived.
    const late1 = wa.addMessage(CHAT, { caption: 'رقم الصنف ١٨٣ العدد ٥', image: jpeg(50) });
    wa.addMessage(CHAT, { text: 'thanks' });
    const late2 = wa.addMessage(CHAT, { caption: 'SKU 184 العدد 1', image: png(51) });

    h = await bootEngine(db, dir); // Chrome restarted
    expect(h.engine.state.monitoring).toBe('running'); // configuration restored
    bridge = await connectWhatsApp(h.engine, wa, CHAT);
    await settle(h);
    // WhatsApp re-emits recent messages after reconnecting – must be ignored.
    for (const m of msgs) await bridge.deliver(m);
    await settle(h);

    expect(dir.names()).toEqual(['179.jpg', '180.jpg', '181.jpg', '182.jpg', '183.jpg', '184.png']);
    for (const m of msgs) expect(wa.downloads.get(m.id)).toBe(1);
    expect(wa.downloads.get(late1.id)).toBe(1);
    expect(wa.downloads.get(late2.id)).toBe(1);
    expect(dir.writes).toBe(6);
    expect((await h.repo.getCheckpoint(CHAT))?.lastProcessedMsgId).toBe(late2.id);
  });

  it('duplicate message ids are processed once (6)', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const m = wa.addMessage(CHAT, { caption: 'SKU 500 العدد 1', image: jpeg(1) });
    await bridge.deliver(m);
    await bridge.deliver(m);
    await h.engine.ingest([m, m], 'live');
    await settle(h);
    expect(wa.downloads.get(m.id)).toBe(1);
    expect(dir.names()).toEqual(['500.jpg']);
    expect(h.engine.state.stats.discovered).toBe(1);
  });

  it('identical image for the same SKU is skipped – with and without WhatsApp media hash (7)', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const a = wa.addMessage(CHAT, { caption: 'SKU 179 العدد 1', image: jpeg(7) });
    await bridge.deliver(a);
    await settle(h);
    const b = wa.addMessage(CHAT, { caption: 'رقم الصنف 179 العدد 1', image: jpeg(7) }); // forwarded again, no hash
    await bridge.deliver(b);
    await settle(h);
    const c = wa.addMessage(CHAT, { caption: 'Item No: 179 العدد 1', image: jpeg(7), mediaHash: await sha256Hex(jpeg(7)) });
    await bridge.deliver(c);
    await settle(h);

    expect(dir.names()).toEqual(['179.jpg']);
    expect(dir.writes).toBe(1);
    expect((await h.repo.getTask(b.id))?.status).toBe('duplicate');
    expect((await h.repo.getTask(c.id))?.status).toBe('duplicate');
    expect(wa.downloads.get(c.id)).toBeUndefined(); // skipped before downloading
    expect(h.engine.state.stats.duplicates).toBe(2);
  });

  it('same SKU with a different image creates a conflict and never overwrites (8)', async () => {
    const { wa, dir, db } = setup();
    dir.files.set('179.jpg', jpeg(1)); // pre-existing file from earlier work
    const h = await bootEngine(db, dir);
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const m = wa.addMessage(CHAT, { caption: 'رقم الصنف 179 العدد 26', image: jpeg(2) });
    await bridge.deliver(m);
    await settle(h);

    expect(dir.names()).toEqual(['179.jpg']);
    expect(dir.files.get('179.jpg')).toEqual(jpeg(1));
    expect([...dir.files.keys()].some((k) => /\(\d\)|_\d{6,}/.test(k))).toBe(false);
    expect((await h.repo.getTask(m.id))?.status).toBe('conflict');
    expect(h.engine.state.stats.conflicts).toBe(1);

    // 'keep' leaves the file alone
    const m2 = wa.addMessage(CHAT, { caption: 'SKU 179 العدد 1', image: png(3) });
    await bridge.deliver(m2);
    await settle(h);
    await h.engine.resolveConflict(m2.id, 'keep');
    expect(dir.files.get('179.jpg')).toEqual(jpeg(1));

    // explicit 'replace' by the user overwrites
    await h.engine.resolveConflict(m.id, 'replace');
    expect(dir.names()).toEqual(['179.jpg']);
    expect(dir.files.get('179.jpg')).toEqual(jpeg(2));
    expect((await h.repo.getTask(m.id))?.status).toBe('completed');
    expect(await h.repo.listConflicts()).toHaveLength(0);
  });

  it('missing and ambiguous SKUs go to manual review; manual SKU assignment saves the image', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const noSku = wa.addMessage(CHAT, { caption: 'العدد 26', image: jpeg(1) });
    const ambiguous = wa.addMessage(CHAT, { caption: 'SKU 179 / 180', image: jpeg(2) });
    const empty = wa.addMessage(CHAT, { caption: '', image: jpeg(3) });
    await bridge.deliverBatch([noSku, ambiguous, empty]);
    await settle(h);
    expect(dir.names()).toEqual([]);
    expect(h.engine.state.stats.missingSku).toBe(2); // the empty caption is a random picture → ignored
    expect((await h.repo.getTask(empty.id))?.status).toBe('ignored');
    expect((await h.repo.getTask(ambiguous.id))?.skuFailure).toBe('ambiguous');
    expect(wa.totalDownloads()).toBe(0); // nothing downloaded without a SKU

    await h.engine.assignSku(noSku.id, '٢٠٠');
    await settle(h);
    expect(dir.names()).toEqual(['200.jpg']);
    await h.engine.dismiss(empty.id);
    expect(h.engine.state.stats.missingSku).toBe(1);
  });

  it('saves SKUs with symbols as written and re-queues old review items after an update', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const a = wa.addMessage(CHAT, { caption: 'رقم الصنف 7392-205-2 العدد 6', image: jpeg(1) });
    await bridge.deliver(a);
    await settle(h);
    expect(dir.names()).toEqual(['7392-205-2.jpg']);

    // A task recorded by the previous version as "invalid" is recovered on restart.
    const b = wa.addMessage(CHAT, { caption: 'رقم الصنف 7394-120 العدد10', image: jpeg(2) });
    await h.engine.ingest([b], 'live');
    await settle(h);
    await h.repo.updateTask(b.id, { status: 'review', sku: undefined, skuFailure: 'invalid' });
    await shutdown(h, bridge);
    const h2 = await bootEngine(db, dir);
    expect(h2.logCodes()).toContain('log.reparsed');
    await connectWhatsApp(h2.engine, wa, CHAT);
    await settle(h2);
    expect(dir.names()).toEqual(['7392-205-2.jpg', '7394-120.jpg']);
  });

  it('only monitored chats are read (privacy, Mode A and Mode B)', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    await bridge.deliver(wa.addMessage(OTHER, { caption: 'SKU 1 العدد 1', image: jpeg(1) }));
    await settle(h);
    expect(dir.names()).toEqual([]);

    await h.engine.onSettingsChanged({ ...h.engine.state.settings, mode: 'selected', selectedChats: [{ id: OTHER, name: 'Family', isGroup: false }] });
    await bridge.deliver(wa.addMessage(OTHER, { caption: 'SKU 2 العدد 1', image: jpeg(2) }));
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'SKU 3 العدد 1', image: jpeg(3) }));
    await settle(h);
    expect(dir.names()).toEqual(['2.jpg']);
  });
});

describe('reliability', () => {
  it('interrupted downloads are retried with backoff and never duplicated (9)', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const m = wa.addMessage(CHAT, { caption: 'SKU 179 العدد 1', image: jpeg(1) });
    wa.failures.set(m.id, { count: 4, error: 'net::ERR_CONNECTION_RESET' });
    await bridge.deliver(m);
    await settle(h);
    expect(dir.names()).toEqual(['179.jpg']);
    expect(wa.downloads.get(m.id)).toBe(5);
    expect(h.logCodes()).toContain('log.retryScheduled');

    // write failure mid-way → retried, still exactly one file
    const m2 = wa.addMessage(CHAT, { caption: 'SKU 180 العدد 1', image: jpeg(2) });
    dir.failNextWrite = new Error('disk I/O error');
    await bridge.deliver(m2);
    await settle(h);
    expect(dir.names()).toEqual(['179.jpg', '180.jpg']);
  });

  it('expired / corrupted media fails without being marked completed, and can be retried', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir, { maxAttempts: 2 });
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const m = wa.addMessage(CHAT, { caption: 'SKU 77 العدد 1', image: jpeg(1) });
    wa.media.set(m.id, new TextEncoder().encode('<html>media expired</html>'));
    await bridge.deliver(m);
    await settle(h);
    expect((await h.repo.getTask(m.id))?.status).toBe('failed');
    expect(dir.names()).toEqual([]);

    wa.media.set(m.id, jpeg(1)); // WhatsApp re-uploaded the media
    expect(await h.engine.retry()).toBe(1);
    await settle(h);
    expect(dir.names()).toEqual(['77.jpg']);
    expect(await h.engine.retry()).toBe(0);
  });

  it('reconciles tasks interrupted by browser termination mid-download and mid-write (9, 10)', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    const a = wa.addMessage(CHAT, { caption: 'SKU 1 العدد 1', image: jpeg(1) });
    const b = wa.addMessage(CHAT, { caption: 'SKU 2 العدد 1', image: jpeg(2) });
    await h.engine.ingest([a, b], 'live'); // monitoring stopped → recorded, not processed
    // Simulate the crash states.
    await h.repo.updateTask(a.id, { status: 'downloading', attempts: 1 });
    dir.files.set('2.jpg', jpeg(2)); // write had completed right before the crash
    await h.repo.updateTask(b.id, { status: 'writing', filename: '2.jpg', hash: await sha256Hex(jpeg(2)), sku: '2' });
    await shutdown(h);

    const h2 = await bootEngine(db, dir);
    expect((await h2.repo.getTask(b.id))?.status).toBe('completed');
    expect((await h2.repo.getTask(a.id))?.status).toBe('pending');
    expect(h2.logCodes()).toContain('log.reconciled');
    await h2.engine.start();
    await connectWhatsApp(h2.engine, wa, CHAT);
    await settle(h2);
    expect(dir.names()).toEqual(['1.jpg', '2.jpg']);
    expect(wa.downloads.get(b.id)).toBeUndefined();
    expect(wa.downloads.get(a.id)).toBe(1);
  });

  it('folder permission revoked → queue paused, no fallback location, resumes after re-grant (11)', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    dir.permission = 'prompt'; // Chrome dropped the permission (e.g. after restart)
    const m = wa.addMessage(CHAT, { caption: 'SKU 179 العدد 1', image: jpeg(1) });
    await bridge.deliver(m);
    await waitFor(() => h.engine.state.folder.status === 'permission-required', 5000, 'permission state');
    await new Promise((r) => setTimeout(r, 30));
    expect(h.engine.queue.pauseReasons).toContain('folder');
    expect((await h.repo.getTask(m.id))?.status).toBe('pending');
    expect(dir.names()).toEqual([]);

    await dir.requestPermission(); // user clicks "Reconnect folder permission"
    await h.engine.folderChanged();
    await settle(h);
    expect(h.engine.state.folder.status).toBe('granted');
    expect(dir.names()).toEqual(['179.jpg']);
  });

  it('boot with a revoked folder permission does not ask to choose the folder again', async () => {
    const { wa, dir, db } = setup();
    dir.permission = 'prompt';
    const h = await bootEngine(db, dir);
    expect(h.engine.state.folder).toMatchObject({ status: 'permission-required', name: 'Inventory' });
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'SKU 9 العدد 1', image: jpeg(9) }));
    await new Promise((r) => setTimeout(r, 50));
    expect(dir.names()).toEqual([]);
    dir.permission = 'granted';
    await h.engine.folderChanged();
    await settle(h);
    expect(dir.names()).toEqual(['9.jpg']);
  });

  it('WhatsApp disconnection pauses work and reconnection resumes it (14)', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir, { concurrency: 1 });
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const msgs = [1, 2, 3].map((i) => wa.addMessage(CHAT, { caption: `SKU ${i} العدد 1`, image: jpeg(i) }));
    wa.failures.set(msgs[0]!.id, { count: 1, error: 'WhatsApp bridge disconnected' });
    h.engine.queue.pause('user');
    await bridge.deliverBatch(msgs);
    bridge.alive = false;
    h.engine.detachBridge(bridge);
    h.engine.queue.resume('user');
    await new Promise((r) => setTimeout(r, 50));
    expect(h.engine.state.wa.state).toBe('no-tab');
    expect(dir.names()).toEqual([]);
    expect((await h.repo.getActiveTasks()).length).toBe(3);

    await connectWhatsApp(h.engine, wa, CHAT); // WhatsApp Web reopened / reloaded
    await settle(h);
    expect(dir.names()).toEqual(['1.jpg', '2.jpg', '3.jpg']);
    expect(h.logCodes()).toEqual(expect.arrayContaining(['log.waDisconnected', 'log.waConnected']));
  });

  it('only one WhatsApp tab drives the engine', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    await connectWhatsApp(h.engine, wa, CHAT);
    await expect(connectWhatsApp(h.engine, wa, CHAT)).rejects.toThrow('bridge rejected');
    expect(h.engine.state.wa.duplicateTab).toBe(true);
  });

  it('many messages arriving at once: one file per SKU, duplicates skipped, conflicts flagged (15)', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir, { concurrency: 3 });
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const msgs = [];
    for (let i = 0; i < 10; i++) msgs.push(wa.addMessage(CHAT, { caption: `رقم الصنف ${300 + i} العدد ${i + 1}`, image: jpeg(i) }));
    for (let i = 0; i < 5; i++) msgs.push(wa.addMessage(CHAT, { caption: `SKU ${300 + i} العدد 1`, image: jpeg(i) })); // exact duplicates
    msgs.push(wa.addMessage(CHAT, { caption: 'SKU 309 العدد 1', image: png(99) })); // same SKU, different image
    for (let i = 0; i < 4; i++) msgs.push(wa.addMessage(CHAT, { caption: 'صورة بدون رقم', image: jpeg(200 + i) }));
    await bridge.deliverBatch(msgs);
    await settle(h);

    expect(dir.names()).toEqual(Array.from({ length: 10 }, (_, i) => `${300 + i}.jpg`));
    expect(dir.writes).toBe(10);
    expect(h.engine.state.stats).toMatchObject({ discovered: 16, saved: 10, duplicates: 5, conflicts: 1, missingSku: 0, failed: 0, pending: 0 }); // 4 random pictures ignored
  });
});

describe('historical scan', () => {
  async function seedHistory(wa: FakeWhatsApp, n: number) {
    const images = [];
    for (let i = 0; i < n; i++) {
      if (i % 3 === 0) images.push(wa.addMessage(CHAT, { caption: `SKU ${1000 + i} العدد 1`, image: jpeg(i) }));
      else wa.addMessage(CHAT, { text: `message ${i}` });
    }
    return images;
  }

  it('pages through the whole available history (13)', async () => {
    const { wa, dir, db } = setup();
    const images = await seedHistory(wa, 120);
    const h = await bootEngine(db, dir);
    await h.engine.start();
    await connectWhatsApp(h.engine, wa, CHAT);
    expect(await h.engine.startHistoricalScan(false)).toBe(true);
    expect(await h.engine.startHistoricalScan(false)).toBe(false); // single instance
    await waitFor(() => h.engine.state.scan.status === 'done', 10_000, 'scan done');
    await settle(h);
    expect(h.engine.state.scan.stats.messagesScanned).toBe(120);
    expect(h.engine.state.scan.stats.imagesDiscovered).toBe(40);
    expect(dir.names()).toHaveLength(40);
    for (const m of images) expect(wa.downloads.get(m.id)).toBe(1);
    const cp = await h.repo.getCheckpoint(CHAT);
    expect(cp?.scanStatus).toBe('done');
    expect(cp?.oldestScannedMsgId).toBe(wa.chats.get(CHAT)!.messages[0]!.id);
  });

  it('stops and continues from the last position without rescanning or re-downloading', async () => {
    const { wa, dir, db } = setup();
    await seedHistory(wa, 150);
    const h = await bootEngine(db, dir, { scroll: { minBatch: 1, maxBatch: 1, delayMs: 15, maxRetries: 3 } });
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    await h.engine.startHistoricalScan(false);
    await waitFor(() => h.engine.state.scan.stats.messagesScanned >= 40, 10_000, 'partial scan');
    await h.engine.stopScan();
    await waitFor(() => h.engine.state.scan.status === 'stopped', 5000);
    await settle(h);
    const partial = (await h.repo.getCheckpoint(CHAT))!;
    expect(partial.oldestScannedMsgId).toBeDefined();
    expect(partial.scanStats.messagesScanned).toBeLessThan(150);
    await shutdown(h, bridge); // and the browser restarts in between

    const h2 = await bootEngine(db, dir, { scroll: { minBatch: 1, maxBatch: 3, delayMs: 2, maxRetries: 3 } });
    await connectWhatsApp(h2.engine, wa, CHAT);
    await h2.engine.startHistoricalScan(true); // "Continue From Last Position"
    await waitFor(() => h2.engine.state.scan.status === 'done', 10_000, 'scan done');
    await settle(h2);
    expect(h2.engine.state.scan.stats.messagesScanned).toBe(150);
    expect(dir.names()).toHaveLength(50);
    expect(Math.max(...wa.downloads.values())).toBe(1);
  });

  it('reports when older history is not available locally', async () => {
    const { wa, dir, db } = setup();
    await seedHistory(wa, 90);
    wa.historyLimit = 30; // the rest is only on the phone
    const h = await bootEngine(db, dir);
    await h.engine.start();
    await connectWhatsApp(h.engine, wa, CHAT);
    await h.engine.startHistoricalScan(false);
    await waitFor(() => h.engine.state.scan.status === 'done', 10_000, 'scan done');
    expect(h.engine.state.scan.stats.messagesScanned).toBe(30);
    // The status flips to "done" just before the log entry is persisted – wait for it.
    await waitFor(() => h.logCodes().includes('log.scanDone'), 2000, 'scanDone log');
  });
});

describe('images only', () => {
  it('saves pictures straight into the folder and writes no Excel file at all', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    await bridge.deliverBatch([
      wa.addMessage(CHAT, { caption: 'رقم الصنف 7392-205-2 العدد 6', image: jpeg(1) }),
      wa.addMessage(CHAT, { caption: 'رقم الصنف 7095 -1 العدد 5', image: jpeg(2) }),
      wa.addMessage(CHAT, { caption: 'رقم الصنف 4040', image: jpeg(3) }), // no count → still saved (count is optional)
      wa.addMessage(CHAT, { caption: '7368-70', image: jpeg(5) }), // only a number → manual review
      wa.addMessage(CHAT, { caption: 'صورة عشوائية', image: jpeg(4) }), // random → ignored
    ]);
    await settle(h);
    expect(dir.names()).toEqual(['4040.jpg', '7095-1.jpg', '7392-205-2.jpg']);
    expect(dir.names().some((n) => n.endsWith('.xlsx'))).toBe(false);
    expect((await h.repo.listFiles()).map((f) => [f.filename, f.source]).sort()).toEqual([
      ['4040.jpg', 'written'],
      ['7095-1.jpg', 'written'],
      ['7392-205-2.jpg', 'written'],
    ]);
    expect(h.engine.state.stats).toMatchObject({ saved: 3, missingSku: 1 });
  });
});
