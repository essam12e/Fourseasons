import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { jpeg } from '../fixtures/images';
import { MemoryDirectory } from '../fixtures/memory-fs';
import { FakeEmbedder, identityThumbnail, unit } from '../fixtures/fake-embedder';
import { XlsxBook } from '../../src/inventory/xlsx';
import { KV_INV_IMPORT } from '../../src/storage/database/keys';
import { FakeWhatsApp, bootEngine, connectWhatsApp, settle, shutdown, uniqueDb, waitFor, type Harness } from './harness';

const CHAT = '120363000000@g.us';
const FIXTURE = readFileSync(resolve(__dirname, '../fixtures/inventory-template.xlsx'));
const FILE = 'جرد الاختبار.xlsx';

async function setup(opts: { importFile?: boolean; beforeImport?: (e: FakeEmbedder) => Promise<void> } = {}) {
  const wa = new FakeWhatsApp();
  wa.addChat(CHAT, 'جرد محل جدة 2026');
  const dir = new MemoryDirectory();
  const embedder = new FakeEmbedder();
  const db = uniqueDb('inv');
  await opts.beforeImport?.(embedder);
  const h = await bootEngine(db, dir, {}, { embedder, thumbnail: identityThumbnail });
  if (opts.importFile !== false) {
    await h.repo.setKv(KV_INV_IMPORT, FIXTURE.buffer.slice(FIXTURE.byteOffset, FIXTURE.byteOffset + FIXTURE.byteLength));
    await h.engine.inventory.importWorkbook(new Uint8Array(FIXTURE), FILE);
  }
  await h.engine.start();
  const bridge = await connectWhatsApp(h.engine, wa, CHAT);
  return { wa, dir, embedder, db, h, bridge };
}

const rowsBySku = (h: Harness, sku: string) => h.engine.inventory.listRows().filter((r) => r.sku.trim() === sku);
const openAlerts = (h: Harness, type?: string) => h.engine.inventory.listAlerts().filter((a) => a.status === 'open' && (!type || a.type === type));
async function exported(h: Harness, dir: MemoryDirectory) {
  await h.engine.inventory.exportNow();
  const bytes = dir.files.get(FILE);
  if (!bytes) throw new Error('excel not written');
  return XlsxBook.load(bytes);
}

describe('import of the user workbook', () => {
  it('reads rows, pictures, separators and flags duplicated SKUs', async () => {
    const { h } = await setup();
    const rows = h.engine.inventory.listRows();
    expect(rows.map((r) => r.sku.trim())).toEqual(['8122', '8121', '8121', '186-1', '186-2', '7344']);
    expect(rows.every((r) => r.excelHasImage && r.imageKey)).toBe(true);
    expect(rows[1]).toMatchObject({ name: 'درع تكريم', qty: 11, notes: 'فضي', excelRow: 5 });
    expect(openAlerts(h, 'excel-duplicate-sku')).toHaveLength(1);
    expect(h.engine.getState().inventory).toMatchObject({ configured: true, fileName: FILE, rows: 6 });
  });
});

describe('counting messages into the sheet', () => {
  it('new SKU → new row with count; the same SKU again → counts are merged (5 + 8 = 13)', async () => {
    const { wa, h, bridge } = await setup();
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 7392-205-2 العدد 5', image: jpeg(1) }));
    await settle(h);
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 7392-205-2 العدد 8', image: jpeg(2) }));
    await settle(h);
    const rows = rowsBySku(h, '7392-205-2');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.qty).toBe(13);
    expect(rows[0]!.sources).toHaveLength(2);
    expect(rows[0]!.excelRow).toBe(10); // first free row after the imported data
  });

  it('a message is never counted twice (live re-delivery, restart, audit)', async () => {
    const { wa, h, bridge, db, dir } = await setup();
    const m = wa.addMessage(CHAT, { caption: 'SKU 555 العدد 4', image: jpeg(3) });
    await bridge.deliver(m);
    await bridge.deliver(m);
    await settle(h);
    expect(rowsBySku(h, '555')[0]!.qty).toBe(4);
    await shutdown(h, bridge);
    const h2 = await bootEngine(db, dir, {}, { embedder: new FakeEmbedder(), thumbnail: identityThumbnail });
    const b2 = await connectWhatsApp(h2.engine, wa, CHAT);
    await b2.deliver(m);
    await h2.engine.startAudit();
    await waitFor(() => h2.engine.inventory.audit.status !== 'running');
    expect(h2.engine.inventory.listRows().find((r) => r.sku === '555')!.qty).toBe(4);
  });

  it('an imported row with the same count is linked, not doubled; a different count raises an alert', async () => {
    const { wa, h, bridge } = await setup();
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 186-1 العدد 8', image: jpeg(4) }));
    await settle(h);
    expect(rowsBySku(h, '186-1')[0]!.qty).toBe(8);
    expect(rowsBySku(h, '186-1')[0]!.sources[0]!.linkedOnly).toBe(true);
    // after linking, further messages add up
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 186-1 العدد 2', image: jpeg(5) }));
    await settle(h);
    expect(rowsBySku(h, '186-1')[0]!.qty).toBe(10);

    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 8122 العدد 4', image: jpeg(6) }));
    await settle(h);
    expect(rowsBySku(h, '8122')[0]!.qty).toBe(6); // unchanged
    const alert = openAlerts(h, 'imported-mismatch')[0]!;
    expect(alert.params).toMatchObject({ sheetQty: 6, msgQty: 4 });
    await h.engine.inventory.resolveAlert(alert.id!, 'add');
    expect(rowsBySku(h, '8122')[0]!.qty).toBe(10);
  });

  it('SKU on several rows: the variant named in the caption is chosen, otherwise the user decides', async () => {
    const { wa, h, bridge } = await setup();
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 8121 العدد 4 ذهبي', image: jpeg(7) }));
    await settle(h);
    const [silver, gold] = rowsBySku(h, '8121');
    expect(gold!.qty).toBe(4); // linked (same count as the sheet)
    expect(silver!.qty).toBe(11);
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 8121 العدد 3', image: jpeg(8) }));
    await settle(h);
    const alert = openAlerts(h, 'multiple-rows')[0]!;
    expect(alert.candidates).toHaveLength(2);
    expect(rowsBySku(h, '8121').map((r) => r.qty)).toEqual([11, 4]);
    await h.engine.inventory.resolveAlert(alert.id!, `row:${silver!.id}`);
    expect(rowsBySku(h, '8121').map((r) => r.qty)).toEqual([14, 4]);
  });

  it('same picture and same count from a different message → possible duplicate alert, not added', async () => {
    const { wa, h, bridge } = await setup();
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'SKU 900 العدد 6', image: jpeg(9) }));
    await settle(h);
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'SKU 900 العدد 6', image: jpeg(9) })); // forwarded twice
    await settle(h);
    expect(rowsBySku(h, '900')[0]!.qty).toBe(6);
    const alert = openAlerts(h, 'possible-duplicate')[0]!;
    await h.engine.inventory.resolveAlert(alert.id!, 'ignore');
    expect(rowsBySku(h, '900')[0]!.qty).toBe(6);
  });

  it('SKU without a count is not saved: manual review, then the typed count is used', async () => {
    const { wa, h, bridge, dir } = await setup();
    const m = wa.addMessage(CHAT, { caption: 'رقم الصنف 4040', image: jpeg(10) });
    await bridge.deliver(m);
    await settle(h);
    expect(rowsBySku(h, '4040')).toHaveLength(0);
    expect(dir.names().filter((n) => n.endsWith('.jpg'))).toEqual([]);
    expect((await h.repo.getTask(m.id))).toMatchObject({ status: 'review', skuFailure: 'no_qty' });
    await expect(h.engine.assignSku(m.id, '4040')).rejects.toThrow('qty_required');
    await h.engine.assignSku(m.id, '4040', 7);
    await settle(h);
    expect(rowsBySku(h, '4040')[0]!.qty).toBe(7);
    expect(dir.names()).toContain('4040.jpg');
  });

  it('random pictures (no SKU and no count) are ignored: not saved, not counted, not in review', async () => {
    const { wa, h, bridge, dir } = await setup();
    const random = [
      wa.addMessage(CHAT, { caption: '', image: jpeg(40) }),
      wa.addMessage(CHAT, { caption: 'شوف هذي الصورة', image: jpeg(41) }),
    ];
    for (const r of random) await bridge.deliver(r);
    await settle(h);
    for (const r of random) expect((await h.repo.getTask(r.id))?.status).toBe('ignored');
    expect(dir.names().filter((n) => n.endsWith('.jpg'))).toEqual([]);
    expect(h.engine.state.stats).toMatchObject({ missingSku: 0, discovered: 0 });
  });

  it('notes keep the free text of the caption', async () => {
    const { wa, h, bridge } = await setup();
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 7350 العدد13 شنطة 5كورة', image: jpeg(11) }));
    await settle(h);
    expect(rowsBySku(h, '7350')[0]).toMatchObject({ qty: 13, notes: 'شنطة 5كورة' });
  });
});

describe('product names (Arabic only)', () => {
  it('uses the SKU family (186-3 → مطارة ماء)', async () => {
    const { wa, h, bridge } = await setup();
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 186-3 العدد 6', image: jpeg(12) }));
    await settle(h);
    expect(rowsBySku(h, '186-3')[0]).toMatchObject({ name: 'مطارة ماء', nameSource: 'family' });
  });

  it('finds the name by picture similarity against pictures already in the sheet', async () => {
    // Vectors for the sheet pictures, as the real model would compute them.
    const { wa, h, bridge, embedder } = await setup({
      beforeImport: async (e) => {
        const book = await XlsxBook.load(new Uint8Array(FIXTURE));
        for (const img of await book.images()) await e.register((await book.mediaBytes(img.mediaPath))!, unit(img.row - 4, 8, 0.05));
      },
    });
    await h.engine.inventory.buildCatalog();
    expect(h.engine.getState().inventory!.catalogSize).toBe(6);
    // A new photo that looks like the "شنطة كورة" picture (row 9 → index 5).
    const photo = jpeg(13);
    await embedder.register(photo, unit(5, 8, 0.12));
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 9911 العدد 2', image: photo }));
    await settle(h);
    expect(rowsBySku(h, '9911')[0]).toMatchObject({ name: 'شنطة كورة', nameSource: 'image' });
    expect(openAlerts(h, 'name-not-found')).toHaveLength(0);
    // Picture-based names are flagged for confirmation.
    const suggestion = openAlerts(h, 'name-suggested')[0]!;
    expect(suggestion.params).toMatchObject({ sku: '9911', name: 'شنطة كورة' });
    await h.engine.inventory.resolveAlert(suggestion.id!, 'confirm');
    expect(rowsBySku(h, '9911')[0]!.nameSource).toBe('manual');

    // A photo that looks like nothing in the catalogue → no name, alert.
    const other = jpeg(31);
    await embedder.register(other, [0.35, 0.35, 0.35, 0.35, 0.35, 0.35, 0.35, 0.35]);
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 9912 العدد 1', image: other }));
    await settle(h);
    expect(rowsBySku(h, '9912')[0]!.name).toBe('');
    expect(openAlerts(h, 'name-not-found')).toHaveLength(1);
  });

  it('unknown product → empty name, processing continues, user is alerted; only Arabic names are accepted', async () => {
    const { wa, h, bridge } = await setup();
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'SKU 123456789 العدد 1', image: jpeg(14) }));
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'SKU 123456790 العدد 2', image: jpeg(15) }));
    await settle(h);
    const row = rowsBySku(h, '123456789')[0]!;
    expect(row.name).toBe('');
    expect(rowsBySku(h, '123456790')[0]!.qty).toBe(2); // did not stop
    expect(openAlerts(h, 'name-not-found')).toHaveLength(2);
    await expect(h.engine.inventory.updateRow(row.id!, { name: 'Ball bag' })).rejects.toThrow('name_not_arabic');
    await expect(h.engine.inventory.updateRow(row.id!, { name: 'Ball شنطة' })).rejects.toThrow('name_not_arabic');
    await h.engine.inventory.updateRow(row.id!, { name: 'شنطة كرات كبيرة' });
    expect(openAlerts(h, 'name-not-found')).toHaveLength(1);
    expect(rowsBySku(h, '123456789')[0]).toMatchObject({ name: 'شنطة كرات كبيرة', nameSource: 'manual' });
  });
});

describe('Excel file', () => {
  it('writes the ledger into the user file: minimal edits, new rows after the data, pictures, sequence', async () => {
    const { wa, h, bridge, dir } = await setup();
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 186-3 العدد 6', image: jpeg(16) }));
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 186-1 العدد 8', image: jpeg(17) }));
    await settle(h);
    const book = await exported(h, dir);
    expect(book.getCell(10, 3)).toBe('186-3');
    expect(book.getCell(10, 4)).toBe('مطارة ماء');
    expect(book.getCell(10, 6)).toBe(6);
    expect(book.getCell(10, 1)).toBe(7); // pre-numbered sequence kept
    expect(book.getCell(7, 6)).toBe(8); // linked row unchanged
    expect(book.getCell(4, 3)).toBe(8122); // numbers stay numbers
    const pics = await book.images();
    expect(pics).toHaveLength(7);
    expect(pics.find((p) => p.row === 10)?.col).toBe(8);
    expect([...book.mergedRows()]).toEqual(expect.arrayContaining([1, 3, 34]));
  });

  it('never overwrites a file edited outside the tool without asking', async () => {
    const { wa, h, bridge, dir } = await setup();
    await exported(h, dir);
    const edited = await XlsxBook.load(dir.files.get(FILE)!);
    edited.setCell(4, 7, 'تعديل يدوي');
    dir.files.set(FILE, await edited.save());
    const before = dir.files.get(FILE)!;
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'SKU 3131 العدد 1', image: jpeg(18) }));
    await settle(h);
    await h.engine.inventory.exportNow();
    expect(dir.files.get(FILE)).toBe(before);
    const alert = openAlerts(h, 'external-change')[0]!;
    expect(alert).toBeDefined();
    // "Re-import the edited file": the manual edit is kept and the message row survives.
    await h.engine.inventory.resolveAlert(alert.id!, 'reimport');
    await h.engine.inventory.exportNow();
    const book = await XlsxBook.load(dir.files.get(FILE)!);
    expect(book.getCell(4, 7)).toBe('تعديل يدوي');
    expect(rowsBySku(h, '3131')).toHaveLength(1);
    expect(book.getCell(rowsBySku(h, '3131')[0]!.excelRow, 3)).toBe(3131);
  });

  it('"download a copy" always contains every addition and edit, even when saving to the folder is blocked', async () => {
    const { wa, h, bridge, dir } = await setup();
    await exported(h, dir);
    // Block folder saves: the file was edited outside the tool.
    const edited = await XlsxBook.load(dir.files.get(FILE)!);
    edited.setCell(4, 7, 'تعديل خارجي');
    dir.files.set(FILE, await edited.save());
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 7084-3 العدد 1013', image: jpeg(60) }));
    await settle(h);
    const row = rowsBySku(h, '7084-3')[0]!;
    await h.engine.inventory.updateRow(row.id!, { name: 'ميداليات كرة يد برونزي' });
    await h.engine.inventory.updateRow(rowsBySku(h, '8122')[0]!.id!, { qty: 99 });
    await h.engine.inventory.exportNow();
    expect(openAlerts(h, 'external-change')).toHaveLength(1);

    const { bytes } = await h.engine.inventory.buildWorkbook();
    const book = await XlsxBook.load(bytes);
    expect(book.getCell(row.excelRow, 3)).toBe('7084-3');
    expect(book.getCell(row.excelRow, 4)).toBe('ميداليات كرة يد برونزي');
    expect(book.getCell(row.excelRow, 6)).toBe(1013);
    expect(book.getCell(4, 6)).toBe(99);
    expect((await book.images()).some((i) => i.row === row.excelRow)).toBe(true);
  });

  it('editor: add, edit and delete rows', async () => {
    const { h, dir } = await setup();
    const added = await h.engine.inventory.addRow({ sku: 'Y035', name: 'مثلث بلياردو', qty: 8 });
    const row = rowsBySku(h, '8122')[0]!;
    await h.engine.inventory.updateRow(row.id!, { qty: 9, notes: 'تم التصحيح' });
    let book = await exported(h, dir);
    expect(book.getCell(added.excelRow, 3)).toBe('Y035');
    expect(book.getCell(4, 6)).toBe(9);
    await h.engine.inventory.deleteRow(added.id!);
    book = await exported(h, dir);
    expect(book.getCell(added.excelRow, 3)).toBeNull();
    expect(book.getCell(added.excelRow, 1)).toBe(added.seq ?? book.getCell(added.excelRow, 1)); // sequence column untouched
  });

  it('works before any Excel file is imported and keeps those rows when one is', async () => {
    const { wa, h, bridge, dir } = await setup({ importFile: false });
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'SKU 777 العدد 3', image: jpeg(19) }));
    await settle(h);
    expect(h.engine.getState().inventory!.configured).toBe(false);
    await h.engine.inventory.importWorkbook(new Uint8Array(FIXTURE), FILE);
    expect(rowsBySku(h, '777')[0]!.excelRow).toBe(10);
    // Alerts raised before the import still point at the (re-numbered) row.
    const alert = openAlerts(h, 'name-not-found').find((a) => a.sku === '777')!;
    expect(alert.rowId).toBe(rowsBySku(h, '777')[0]!.id);
    const book = await exported(h, dir);
    expect(book.getCell(10, 3)).toBe(777);
  });
});

describe('audit ("مراجعة")', () => {
  it('walks from the first visible message to the end and adds only what is missing', async () => {
    const { wa, h, bridge } = await setup();
    await h.engine.pause(); // messages arrive while nothing is processed
    const msgs = [
      wa.addMessage(CHAT, { text: 'صباح الخير' }),
      wa.addMessage(CHAT, { caption: 'رقم الصنف 6001 العدد 5', image: jpeg(20) }),
      wa.addMessage(CHAT, { caption: 'رقم الصنف 6001 العدد 8', image: jpeg(21) }),
      wa.addMessage(CHAT, { caption: 'رقم الصنف 6002 العدد 1', image: jpeg(22) }),
      wa.addMessage(CHAT, { caption: 'صورة بدون رقم', image: jpeg(23) }),
    ];
    bridge.topIndex = 0;
    await h.engine.resume();
    await h.engine.startAudit();
    await waitFor(() => h.engine.inventory.audit.status !== 'running');
    await settle(h);
    expect(h.engine.inventory.audit).toMatchObject({ status: 'done', checked: 5, images: 3, added: 3, alerts: 0 });
    expect(rowsBySku(h, '6001')[0]!.qty).toBe(13);
    expect(rowsBySku(h, '6002')[0]!.qty).toBe(1);

    // Second pass: everything is already recorded – nothing changes.
    await h.engine.startAudit();
    await waitFor(() => h.engine.inventory.audit.status !== 'running');
    expect(h.engine.inventory.audit).toMatchObject({ alreadyRecorded: 3, added: 0 });
    expect(rowsBySku(h, '6001')[0]!.qty).toBe(13);
    void msgs;
  });

  it('an edited message is reported, never silently changed', async () => {
    const { wa, h, bridge } = await setup();
    const m = wa.addMessage(CHAT, { caption: 'رقم الصنف 6100 العدد 5', image: jpeg(24) });
    await bridge.deliver(m);
    await settle(h);
    m.caption = 'رقم الصنف 6100 العدد 7'; // edited in WhatsApp
    bridge.topIndex = 0;
    await h.engine.startAudit();
    await waitFor(() => h.engine.inventory.audit.status !== 'running');
    expect(rowsBySku(h, '6100')[0]!.qty).toBe(5);
    const alert = openAlerts(h, 'changed')[0]!;
    expect(alert.params).toMatchObject({ oldQty: 5, newQty: 7 });
    await h.engine.inventory.resolveAlert(alert.id!, 'apply');
    expect(rowsBySku(h, '6100')[0]!.qty).toBe(7);
  });
});

describe('Excel = exactly the table, in WhatsApp order (v1.2.1)', () => {
  const sha = async (b: Uint8Array) => Buffer.from(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>)).toString('hex');

  /** Every ledger row must appear in the workbook with the same values and, for tool rows, its own picture. */
  async function expectWorkbookMatchesTable(h: Harness, book: XlsxBook) {
    const imgs = await book.images();
    for (const row of h.engine.inventory.listRows()) {
      expect(book.getText(row.excelRow, 3)).toBe(row.sku.trim());
      expect(book.getText(row.excelRow, 4)).toBe(row.name.trim());
      expect(book.getCell(row.excelRow, 6)).toBe(row.qty);
      if (row.origin !== 'imported' && row.imageKey) {
        const atRow = imgs.filter((i) => i.row === row.excelRow && i.col === 8);
        expect(atRow).toHaveLength(1);
        const thumb = await h.repo.db.get('invImages', row.imageKey);
        expect(await sha((await book.mediaBytes(atRow[0]!.mediaPath))!)).toBe(await sha(new Uint8Array(thumb!.bytes)));
      }
    }
  }

  it('rows follow the order the messages were sent, even when downloads finish out of order', async () => {
    const { wa, h, bridge } = await setup();
    const a = wa.addMessage(CHAT, { caption: 'رقم الصنف 7095-1 العدد 5', image: jpeg(70) });
    const b = wa.addMessage(CHAT, { caption: 'رقم الصنف 7095-2 العدد 6', image: jpeg(71) });
    const c = wa.addMessage(CHAT, { caption: 'رقم الصنف 7095-3 العدد 7', image: jpeg(72) });
    wa.failures.set(a.id, { count: 3, error: 'net::ERR_CONNECTION_RESET' }); // first one finishes last
    await bridge.deliverBatch([a, b, c]);
    await settle(h);
    const order = h.engine.inventory.listRows().filter((r) => r.origin !== 'imported').map((r) => r.sku);
    expect(order).toEqual(['7095-1', '7095-2', '7095-3']);
  });

  it('photos sent in the same second keep their WhatsApp order', async () => {
    const { wa, h, bridge } = await setup();
    const ts = 1_800_000_000;
    const album = ['7201', '7202', '7203', '7204'].map((sku, i) => wa.addMessage(CHAT, { caption: `رقم الصنف ${sku} العدد ${i + 1}`, image: jpeg(120 + i), ts }));
    wa.failures.set(album[0]!.id, { count: 2, error: 'net::ERR_CONNECTION_RESET' });
    wa.failures.set(album[1]!.id, { count: 1, error: 'net::ERR_CONNECTION_RESET' });
    await bridge.deliverBatch(album);
    await settle(h);
    expect(h.engine.inventory.listRows().filter((r) => r.origin !== 'imported').map((r) => r.sku)).toEqual(['7201', '7202', '7203', '7204']);
  });

  it('an older message found later moves into place – and the Excel file (and the download) stay identical to the table', async () => {
    const { wa, h, bridge, dir } = await setup();
    const older = wa.addMessage(CHAT, { caption: 'رقم الصنف 7101-1 العدد 4', image: jpeg(80) });
    const silver = wa.addMessage(CHAT, { caption: 'رقم الصنف 7101-2 العدد 9 ميداليات سادة فضي', image: jpeg(81) });
    const bronze = wa.addMessage(CHAT, { caption: 'رقم الصنف 7101-3 العدد 3 ميداليات سادة برونزي', image: jpeg(82) });
    await bridge.deliverBatch([silver, bronze]);
    await settle(h);
    let book = await exported(h, dir);
    await expectWorkbookMatchesTable(h, book);
    // Now the older message arrives (historical scan) – everything after it shifts down by one row.
    await h.engine.ingest([older], 'history');
    await settle(h);
    const rows = h.engine.inventory.listRows().filter((r) => r.origin !== 'imported');
    expect(rows.map((r) => r.sku)).toEqual(['7101-1', '7101-2', '7101-3']);
    book = await exported(h, dir);
    await expectWorkbookMatchesTable(h, book);
    // Exactly one picture per tool row – no stale picture left at the old positions.
    const toolPics = (await book.images()).filter((i) => i.ownedByTool);
    expect(toolPics.map((i) => i.row).sort((x, y) => x - y)).toEqual(rows.map((r) => r.excelRow));
    // The downloaded copy is the same workbook as the table.
    const { bytes } = await h.engine.inventory.buildWorkbook();
    await expectWorkbookMatchesTable(h, await XlsxBook.load(bytes));
  });

  it('edits and deletions in the table are reproduced exactly (no stale values or pictures)', async () => {
    const { wa, h, bridge, dir } = await setup();
    const msgs = [1, 2, 3, 4].map((i) => wa.addMessage(CHAT, { caption: `رقم الصنف 72${i} العدد ${i}`, image: jpeg(90 + i) }));
    await bridge.deliverBatch(msgs);
    await settle(h);
    await exported(h, dir);
    const second = rowsBySku(h, '722')[0]!;
    await h.engine.inventory.updateRow(second.id!, { name: 'ميداليات سادة فضي', qty: 11 });
    await h.engine.inventory.deleteRow(rowsBySku(h, '721')[0]!.id!);
    const book = await exported(h, dir);
    await expectWorkbookMatchesTable(h, book);
    const lastToolRow = Math.max(...h.engine.inventory.listRows().map((r) => r.excelRow));
    expect(book.getCell(lastToolRow + 1, 3)).toBeNull(); // the freed row is empty
    expect((await book.images()).filter((i) => i.ownedByTool)).toHaveLength(3);
  });

  it('pictures are centred in the picture cell', async () => {
    const { wa, h, bridge, dir } = await setup();
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 7300 العدد 1', image: jpeg(95) }));
    await settle(h);
    const book = await exported(h, dir);
    const pic = (await book.images()).find((i) => i.ownedByTool)!;
    const from = pic.anchor.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing', 'from')[0]!;
    const colOff = Number(from.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing', 'colOff')[0]!.textContent);
    const ext = pic.anchor.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing', 'ext')[0]!;
    const width = Number(ext.getAttribute('cx'));
    const cellWidth = book.columnWidthPx(8) * 9525;
    expect(Math.abs(colOff * 2 + width - cellWidth)).toBeLessThan(2 * 9525); // equal margins left and right
  });

  it('the user\'s own pictures are centred too, without changing the picture data', async () => {
    const { h, dir } = await setup();
    const book = await exported(h, dir);
    const XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
    const original = await XlsxBook.load(new Uint8Array(FIXTURE));
    const before = await original.images();
    const after = await book.images();
    expect(after.filter((i) => !i.ownedByTool)).toHaveLength(before.length);
    for (const img of after.filter((i) => !i.ownedByTool)) {
      const colOff = Number(img.anchor.getElementsByTagNameNS(XDR, 'colOff')[0]!.textContent);
      const cx = Number(img.anchor.getElementsByTagNameNS(XDR, 'ext')[0]!.getAttribute('cx'));
      expect(Math.abs(colOff * 2 + cx - book.columnWidthPx(8) * 9525)).toBeLessThan(2 * 9525);
      const same = before.find((b) => b.row === img.row)!;
      expect(await sha((await book.mediaBytes(img.mediaPath))!)).toBe(await sha((await original.mediaBytes(same.mediaPath))!));
    }
  });

  it('upgrading from an older version rebuilds a clean original (stale rows and pictures removed)', async () => {
    const { wa, h, bridge, dir, db } = await setup();
    await bridge.deliverBatch([1, 2].map((i) => wa.addMessage(CHAT, { caption: `رقم الصنف 74${i} العدد ${i}`, image: jpeg(100 + i) })));
    await settle(h);
    await exported(h, dir);
    // Simulate the old version: base polluted with a stale row + picture, no original stored.
    const stale = await XlsxBook.load(new Uint8Array((await h.repo.getKv<ArrayBuffer>('inv.base'))!));
    stale.setCell(20, 3, 'STALE-1');
    stale.setCell(20, 6, 999);
    await stale.addImage(20, 8, jpeg(200), 'jpeg', { width: 50, height: 50 });
    await h.repo.setKv('inv.base', (await stale.save()).slice().buffer);
    await h.repo.deleteKv('inv.original');
    await shutdown(h, bridge);
    const h2 = await bootEngine(db, dir, {}, { embedder: new FakeEmbedder(), thumbnail: identityThumbnail });
    const { bytes } = await h2.engine.inventory.buildWorkbook();
    const book = await XlsxBook.load(bytes);
    expect(book.getCell(20, 3)).toBeNull();
    expect((await book.images()).filter((i) => i.row === 20)).toHaveLength(0);
    await expectWorkbookMatchesTable(h2, book);
  });

  it('SKU variants typed with spaces are recorded as written and not merged with each other', async () => {
    const { wa, h, bridge } = await setup();
    const caps = ['رقم الصنف 7095 -1 العدد 5', 'رقم الصنف 7095 - 2 العدد 6', 'رقم الصنف 7095- 3 العدد 7', 'رقم الصنف 7095-4 العدد 8'];
    await bridge.deliverBatch(caps.map((c, i) => wa.addMessage(CHAT, { caption: c, image: jpeg(110 + i) })));
    await settle(h);
    const rows = h.engine.inventory.listRows().filter((r) => r.origin !== 'imported');
    expect(rows.map((r) => [r.sku, r.qty])).toEqual([
      ['7095-1', 5],
      ['7095-2', 6],
      ['7095-3', 7],
      ['7095-4', 8],
    ]);
  });
});

describe('adding / changing a picture from inside the tool', () => {
  const sha = async (b: Uint8Array) => Buffer.from(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>)).toString('hex');

  it('a row added by hand gets its picture in Excel and in the folder', async () => {
    const { h, dir } = await setup();
    const row = await h.engine.inventory.addRow({ sku: 'Y035', name: 'مثلث بلياردو', qty: 8 });
    const pic = jpeg(150, 5000);
    const res = await h.engine.inventory.setRowImage(row.id!, pic);
    expect(res.savedFile).toBe('Y035.jpg');
    expect(dir.files.get('Y035.jpg')).toEqual(pic);
    const book = await exported(h, dir);
    const atRow = (await book.images()).filter((i) => i.row === row.excelRow);
    expect(atRow).toHaveLength(1);
    expect(await sha((await book.mediaBytes(atRow[0]!.mediaPath))!)).toBe(await sha(pic)); // identity thumbnail in tests
    const stored = h.engine.inventory.listRows().find((r) => r.id === row.id)!;
    expect((await h.repo.db.get('invImages', stored.fullImageKey!))!.bytes.byteLength).toBe(pic.length);
  });

  it('changing the picture of a row from the user file replaces it in Excel (exactly one picture in the cell)', async () => {
    const { h, dir } = await setup();
    const row = h.engine.inventory.listRows().find((r) => r.sku.trim() === '7344')!;
    const pic = jpeg(151, 5000);
    await h.engine.inventory.setRowImage(row.id!, pic);
    const book = await exported(h, dir);
    const atRow = (await book.images()).filter((i) => i.row === row.excelRow);
    expect(atRow).toHaveLength(1);
    expect(await sha((await book.mediaBytes(atRow[0]!.mediaPath))!)).toBe(await sha(pic));
    // other rows keep their original pictures
    expect((await book.images()).filter((i) => !i.ownedByTool)).toHaveLength(5);
  });

  it('never overwrites a picture file that already exists for the SKU', async () => {
    const { h, dir } = await setup();
    dir.files.set('8122.jpg', jpeg(1));
    const row = h.engine.inventory.listRows().find((r) => r.sku.trim() === '8122')!;
    const res = await h.engine.inventory.setRowImage(row.id!, jpeg(152, 5000));
    expect(res.savedFile).toBeUndefined();
    expect(dir.files.get('8122.jpg')).toEqual(jpeg(1));
  });

  it('a row without a name gets a name suggestion from its new picture', async () => {
    const { h, embedder } = await setup({
      beforeImport: async (e) => {
        const book = await XlsxBook.load(new Uint8Array(FIXTURE));
        for (const img of await book.images()) await e.register((await book.mediaBytes(img.mediaPath))!, unit(img.row - 4, 8, 0.05));
      },
    });
    await h.engine.inventory.buildCatalog();
    const row = await h.engine.inventory.addRow({ sku: 'NEW-1', qty: 3 });
    const pic = jpeg(153, 5000);
    await embedder.register(pic, unit(5, 8, 0.1)); // looks like "شنطة كورة"
    const res = await h.engine.inventory.setRowImage(row.id!, pic);
    expect(res.suggestedName).toBe('شنطة كورة');
    expect(openAlerts(h, 'name-suggested').some((a) => a.params.name === 'شنطة كورة')).toBe(true);
  });

  it('rejects files that are not pictures', async () => {
    const { h } = await setup();
    const row = await h.engine.inventory.addRow({ sku: 'Z1', name: 'صنف' });
    await expect(h.engine.inventory.setRowImage(row.id!, new TextEncoder().encode('<html>'))).rejects.toThrow('not_an_image');
  });
});

describe('nothing done in the tool is lost (v1.3.2)', () => {
  it('re-importing a file edited in Excel keeps both the Excel edits and the newer tool edits', async () => {
    const { wa, h, bridge, dir } = await setup();
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 7184-1 العدد 650', image: jpeg(160) }));
    await settle(h);
    await h.engine.inventory.exportNow();
    // The user edits the file in Excel (note on row 4, qty of row 5) …
    const edited = await XlsxBook.load(dir.files.get(FILE)!);
    edited.setCell(4, 7, 'ملاحظة من Excel');
    edited.setCell(5, 6, 12);
    dir.files.set(FILE, await edited.save());
    // … while in the tool a name is typed and a row is added by hand (cannot reach the file: it was edited outside).
    const msgRow = rowsBySku(h, '7184-1')[0]!;
    await h.engine.inventory.updateRow(msgRow.id!, { name: 'ميداليات سادة ذهبي' });
    const manual = await h.engine.inventory.addRow({ sku: 'Y035', name: 'مثلث بلياردو', qty: 8 });
    await h.engine.inventory.exportNow();
    expect(h.engine.getState().inventory!.exportError).toBe('external');
    await h.engine.inventory.resolveExternal('reimport');
    const rows = h.engine.inventory.listRows();
    expect(rows.find((r) => r.excelRow === 4)!.notes).toBe('ملاحظة من Excel'); // Excel edit kept
    expect(rows.find((r) => r.excelRow === 5)!.qty).toBe(12); // Excel edit kept
    expect(rows.find((r) => r.sku === '7184-1')).toMatchObject({ name: 'ميداليات سادة ذهبي', qty: 650 }); // tool edit kept
    expect(rows.find((r) => r.sku === 'Y035')).toMatchObject({ name: 'مثلث بلياردو', qty: 8 }); // hand-added row kept
    void manual;
    // And the file in the folder now contains all of it.
    const book = await XlsxBook.load(dir.files.get(FILE)!);
    const msg = rows.find((r) => r.sku === '7184-1')!;
    expect(book.getText(msg.excelRow, 4)).toBe('ميداليات سادة ذهبي');
    expect(book.getText(4, 7)).toBe('ملاحظة من Excel');
    expect(h.engine.getState().inventory!.exportError).toBeUndefined();
  });

  it('when the file is open in Excel (locked) the tool says so and writes it as soon as it is closed', async () => {
    const { wa, h, bridge, dir } = await setup();
    await h.engine.inventory.exportNow();
    dir.lockedFiles.set(FILE, new Error('The file is in use by another process')); // opened in Excel
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 7077-1 العدد 1', image: jpeg(161) }));
    await settle(h);
    await waitFor(() => h.engine.getState().inventory!.exportError === 'locked', 5000, 'locked state');
    expect(h.engine.getState().inventory).toMatchObject({ exportError: 'locked', unsaved: true });
    dir.lockedFiles.delete(FILE); // Excel closed
    await h.engine.inventory.exportNow();
    expect(h.engine.getState().inventory).toMatchObject({ exportError: undefined, unsaved: false });
    const book = await XlsxBook.load(dir.files.get(FILE)!);
    expect(book.getText(rowsBySku(h, '7077-1')[0]!.excelRow, 3)).toBe('7077-1');
  });

  it('upgrading re-assigns the pictures of imported rows by their real position', async () => {
    const { h, db, dir, bridge } = await setup();
    await h.engine.inventory.exportNow();
    await h.engine.inventory.dispose();
    // Simulate data from the old version: wrong picture keys and no map version.
    const rows = h.engine.inventory.listRows();
    const a = rows[0]!;
    const b = rows[1]!;
    const keyA = a.imageKey;
    await h.repo.db.put('invRows', { ...a, imageKey: b.imageKey });
    await h.repo.db.put('invRows', { ...b, imageKey: keyA });
    const meta = (await h.repo.getKv<Record<string, unknown>>('inv.meta'))!;
    delete meta.imageMapVersion;
    await h.repo.setKv('inv.meta', meta);
    await shutdown(h, bridge);
    const h2 = await bootEngine(db, dir, {}, { embedder: new FakeEmbedder(), thumbnail: identityThumbnail });
    const fixed = h2.engine.inventory.listRows();
    expect(fixed[0]!.imageKey).toContain(`x:${fixed[0]!.excelRow}:`);
    expect(fixed[1]!.imageKey).toContain(`x:${fixed[1]!.excelRow}:`);
  });
});
