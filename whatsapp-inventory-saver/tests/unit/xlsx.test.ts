import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { XlsxBook, createBlankInventoryWorkbook, colToIndex, indexToCol } from '../../src/inventory/xlsx';
import { jpeg } from '../fixtures/images';

const FIXTURE = resolve(__dirname, '../fixtures/inventory-template.xlsx');
const load = () => XlsxBook.load(readFileSync(FIXTURE));

describe('XlsxBook – minimal-change editing', () => {
  it('column helpers', () => {
    expect(colToIndex('A')).toBe(1);
    expect(colToIndex('AA')).toBe(27);
    expect(indexToCol(8)).toBe('H');
    expect(indexToCol(28)).toBe('AB');
  });

  it('reads values, merged section rows and images', async () => {
    const b = await load();
    expect(b.getCell(2, 3)).toBe('رقم الصنف ');
    expect(b.getCell(4, 3)).toBe(8122);
    expect(b.getCell(9, 4)).toBe('شنطة كورة');
    expect(b.getCell(9, 7)).toBe('5كور');
    expect([...b.mergedRows()]).toEqual(expect.arrayContaining([1, 3, 34]));
    const imgs = await b.images();
    expect(imgs.map((i) => i.row).sort((a, c) => a - c)).toEqual([4, 5, 6, 7, 8, 9]);
    expect(imgs.every((i) => i.col === 8)).toBe(true);
    expect((await b.mediaBytes(imgs[0]!.mediaPath))!.length).toBeGreaterThan(100);
  });

  it('writes cells and pictures while preserving every untouched part', async () => {
    const original = readFileSync(FIXTURE);
    const b = await XlsxBook.load(original);
    b.setCell(10, 3, '7392-205-2');
    b.setCell(10, 4, 'دمية حائط صد');
    b.setCell(10, 6, 6);
    b.setCell(10, 7, 'ملاحظة  ');
    await b.addImage(10, 8, jpeg(1, 4000), 'jpeg', { width: 320, height: 240 });
    const out = await b.save();

    const re = await XlsxBook.load(out);
    expect(re.getCell(10, 3)).toBe('7392-205-2');
    expect(re.getCell(10, 4)).toBe('دمية حائط صد');
    expect(re.getCell(10, 6)).toBe(6);
    expect(re.getCell(10, 7)).toBe('ملاحظة  ');
    expect(re.getCell(10, 1)).toBe(7); // sequence number untouched
    expect(re.cellStyle(10, 3)).toBe(b.cellStyle(10, 3));
    const imgs = await re.images();
    expect(imgs).toHaveLength(7);
    expect(imgs.find((i) => i.row === 10)?.col).toBe(8);

    // Every zip entry except the sheet, drawing and their rels/content types is byte-identical.
    const a = await JSZip.loadAsync(original);
    const z = await JSZip.loadAsync(out);
    const changed: string[] = [];
    for (const name of Object.keys(a.files)) {
      if (a.files[name]!.dir) continue;
      const x = await a.file(name)!.async('uint8array');
      const y = await z.file(name)?.async('uint8array');
      if (!y || Buffer.compare(Buffer.from(x), Buffer.from(y)) !== 0) changed.push(name);
    }
    expect(changed.sort()).toEqual(['xl/drawings/_rels/drawing1.xml.rels', 'xl/drawings/drawing1.xml', 'xl/worksheets/sheet1.xml']);
    expect(Object.keys(z.files).filter((n) => !a.files[n])).toEqual(['xl/media/wis1.jpeg']);
  });

  it('no-op edits do not change the file', async () => {
    const b = await load();
    b.setCell(4, 3, 8122);
    b.setCell(4, 4, 'درع تكريم كرة قدم');
    expect(b.changed).toBe(false);
  });

  it('removes pictures of a deleted row and clears cells', async () => {
    const b = await load();
    expect(await b.removeImagesAt(9)).toBe(1);
    b.setCell(9, 3, null);
    const re = await XlsxBook.load(await b.save());
    expect(re.getCell(9, 3)).toBeNull();
    expect((await re.images()).map((i) => i.row)).not.toContain(9);
  });

  it('creates rows beyond the template with the template row style', async () => {
    const b = await load();
    b.setCell(70, 3, 'X1');
    const re = await XlsxBook.load(await b.save());
    expect(re.getCell(70, 3)).toBe('X1');
    expect(re.cellStyle(70, 3)).toBe(re.cellStyle(63, 3));
  });

  it('blank workbook can be created, edited and gets a drawing part on first picture', async () => {
    const b = await XlsxBook.load(await createBlankInventoryWorkbook());
    expect(b.getCell(2, 3)).toBe('رقم الصنف');
    b.setCell(3, 3, 179);
    await b.addImage(3, 8, jpeg(2), 'jpeg', { width: 100, height: 100 });
    const re = await XlsxBook.load(await b.save());
    expect(re.getCell(3, 3)).toBe(179);
    expect(await re.images()).toHaveLength(1);
  });

  it('rejects files that are not xlsx', async () => {
    await expect(XlsxBook.load(new TextEncoder().encode('hello'))).rejects.toThrow('not_xlsx');
  });

  // Optional check against a real workbook supplied locally (never committed).
  it.skipIf(!process.env.REAL_XLSX || !existsSync(process.env.REAL_XLSX ?? ''))('real workbook round trip', async () => {
    const bytes = readFileSync(process.env.REAL_XLSX!);
    const b = await XlsxBook.load(bytes);
    const imgs = await b.images();
    console.log('real: sheet', b.sheetName, 'maxRow', b.maxRow, 'images', imgs.length, 'C4', b.getCell(4, 3), 'D4', b.getCell(4, 4));
    b.setCell(143, 3, '7393-999');
    b.setCell(143, 4, 'اختبار');
    b.setCell(143, 6, 5);
    await b.addImage(143, 8, jpeg(3, 5000), 'jpeg', { width: 300, height: 300 });
    const out = await b.save();
    if (process.env.REAL_XLSX_OUT) writeFileSync(process.env.REAL_XLSX_OUT, out);
    const re = await XlsxBook.load(out);
    expect((await re.images()).length).toBe(imgs.length + 1);
    expect(re.getCell(143, 4)).toBe('اختبار');
  });
});

describe('picture → row assignment uses the real picture position', () => {
  it('a picture that starts in a row and slightly overlaps the next one belongs to the first row', async () => {
    const zip = await JSZip.loadAsync(readFileSync(FIXTURE));
    const path = 'xl/drawings/drawing1.xml';
    let xml = await zip.file(path)!.async('string');
    // Replace the first one-cell anchor (row index 3 = Excel row 4) by a two-cell anchor
    // from row 3 to 100000 EMU into row 4 – exactly the layout that used to shift pictures.
    xml = xml.replace(/<oneCellAnchor>([\s\S]*?)<ext cx="\d+" cy="\d+"\/>/, (_m, from) => `<twoCellAnchor editAs="oneCell">${from}<to><col>7</col><colOff>500000</colOff><row>4</row><rowOff>100000</rowOff></to>`);
    xml = xml.replace('</oneCellAnchor>', '</twoCellAnchor>');
    zip.file(path, xml);
    const b = await XlsxBook.load(await zip.generateAsync({ type: 'uint8array' }));
    const rows = (await b.images()).map((i) => i.row).sort((x, y) => x - y);
    expect(rows).toEqual([4, 5, 6, 7, 8, 9]); // no row gets two pictures
  });
});
