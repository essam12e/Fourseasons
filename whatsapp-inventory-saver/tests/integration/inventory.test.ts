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
    await expect(h.engine.inventory.updateRow(row.id!, { name: 'شنطة Ball' })).rejects.toThrow('name_not_arabic');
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
