/** Optional: runs only with REAL_XLSX=<path to a real inventory workbook> (never committed). */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { jpeg } from '../fixtures/images';
import { MemoryDirectory } from '../fixtures/memory-fs';
import { FakeEmbedder, identityThumbnail } from '../fixtures/fake-embedder';
import { XlsxBook } from '../../src/inventory/xlsx';
import { FakeWhatsApp, bootEngine, connectWhatsApp, settle, uniqueDb } from './harness';

const REAL = process.env.REAL_XLSX;
describe.skipIf(!REAL || !existsSync(REAL ?? ''))('real workbook end-to-end', () => {
  it('imports, appends WhatsApp rows in order and regenerates an identical-to-table workbook', async () => {
    const bytes = new Uint8Array(readFileSync(REAL!));
    const wa = new FakeWhatsApp();
    const CHAT = '1@g.us';
    wa.addChat(CHAT, 'جرد');
    const dir = new MemoryDirectory();
    const h = await bootEngine(uniqueDb('real'), dir, {}, { embedder: new FakeEmbedder(), thumbnail: identityThumbnail });
    const res = await h.engine.inventory.importWorkbook(bytes, 'real.xlsx');
    await h.engine.start();
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const later = [
      wa.addMessage(CHAT, { caption: 'رقم الصنف 7101-2 العدد 9 ميداليات سادة فضي', image: jpeg(1, 6000) }),
      wa.addMessage(CHAT, { caption: 'رقم الصنف 7101-3 العدد 3 ميداليات سادة برونزي', image: jpeg(2, 6000) }),
    ];
    await bridge.deliverBatch(later);
    await settle(h);
    const older = { ...later[0]!, id: 'false_1@g.us_OLDER', timestamp: later[0]!.timestamp - 100, caption: 'رقم الصنف 7101-1 العدد 4 ميداليات سادة ذهبي' };
    wa.media.set(older.id, jpeg(3, 6000));
    await h.engine.ingest([older], 'history');
    await settle(h);
    // Names typed in the tool must reach the Excel file.
    for (const r of h.engine.inventory.listRows().filter((x) => x.origin !== 'imported')) {
      await h.engine.inventory.updateRow(r.id!, { name: `ميداليات سادة ${r.sku}` });
    }
    const { bytes: out } = await h.engine.inventory.buildWorkbook();
    if (process.env.REAL_XLSX_OUT) writeFileSync(process.env.REAL_XLSX_OUT, out);
    const book = await XlsxBook.load(out);
    const original = await XlsxBook.load(bytes);
    const tool = h.engine.inventory.listRows().filter((r) => r.origin !== 'imported');
    expect(tool.map((r) => r.sku)).toEqual(['7101-1', '7101-2', '7101-3']);
    for (const r of tool) {
      expect(book.getText(r.excelRow, 3)).toBe(r.sku);
      expect(book.getText(r.excelRow, 4)).toBe(`ميداليات سادة ${r.sku}`);
      expect(book.getCell(r.excelRow, 6)).toBe(r.qty);
    }
    // Every picture stays in its own row: no cell ends up with two pictures.
    const perRow = new Map<number, number>();
    for (const img of await book.images()) perRow.set(img.row, (perRow.get(img.row) ?? 0) + 1);
    expect([...perRow.entries()].filter(([, n]) => n > 1)).toEqual([]);
    // Every imported row with a picture in the original keeps a picture.
    const originalRows = new Set((await original.images()).map((i) => i.row));
    for (const r of originalRows) expect(perRow.get(r)).toBe(1);
    expect((await book.images()).length).toBe((await original.images()).length + 3);
    console.log('real:', res, 'tool rows at', tool.map((r) => r.excelRow));
  });
});
