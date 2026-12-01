/**
 * Minimal-change XLSX editor.
 *
 * The workbook is edited at the OOXML level: only the worksheet cells we set,
 * the drawing anchors we add/remove and the media we add are touched. Every
 * other part of the file (styles, merged cells, shapes, print settings, other
 * sheets, existing images…) is carried over byte-for-byte. New text is written
 * as inline strings so sharedStrings.xml is never rewritten.
 *
 * Works in the browser (offscreen document) and in Node (tests) – it only
 * uses JSZip and @xmldom/xmldom.
 */
import JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { imagePixelSize } from '../utils/image-size';

type XDocument = ReturnType<DOMParser['parseFromString']>;
type XElement = NonNullable<XDocument['documentElement']>;

const NS = {
  main: 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  pkgRel: 'http://schemas.openxmlformats.org/package/2006/relationships',
  ct: 'http://schemas.openxmlformats.org/package/2006/content-types',
  xdr: 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
};
const REL = {
  officeDocument: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
  sharedStrings: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings',
  drawing: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing',
  image: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
  calcChain: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain',
};
const EMU_PER_PX = 9525;
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

/** Elements that must come AFTER <drawing> in a worksheet (schema order). */
const AFTER_DRAWING = ['legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst'];

export type CellValue = string | number | null;

export class XlsxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XlsxError';
  }
}

export function colToIndex(col: string): number {
  let n = 0;
  for (const ch of col.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
export function indexToCol(index: number): string {
  let s = '';
  let n = index;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
function parseRef(ref: string): { row: number; col: number } | null {
  const m = /^([A-Z]+)(\d+)$/i.exec(ref);
  return m ? { col: colToIndex(m[1]!), row: Number(m[2]) } : null;
}

function children(el: XElement, ns: string, local: string): XElement[] {
  const out: XElement[] = [];
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (n as XElement).localName === local && (n as XElement).namespaceURI === ns) out.push(n as XElement);
  }
  return out;
}
function child(el: XElement, ns: string, local: string): XElement | null {
  return children(el, ns, local)[0] ?? null;
}
function descendants(el: XElement, ns: string, local: string): XElement[] {
  return Array.from(el.getElementsByTagNameNS(ns, local)) as XElement[];
}
function textOf(el: XElement | null): string {
  return el?.textContent ?? '';
}

/** Resolve a relationship target relative to the part that owns the .rels file. */
function resolveTarget(sourcePart: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const base = sourcePart.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') base.pop();
    else if (seg !== '.') base.push(seg);
  }
  return base.join('/');
}
function relsPathFor(part: string): string {
  const parts = part.split('/');
  const file = parts.pop()!;
  return [...parts, '_rels', `${file}.rels`].join('/');
}
/** Relative target from one part to another (both zip paths). */
function relativeTarget(fromPart: string, toPart: string): string {
  const from = fromPart.split('/').slice(0, -1);
  const to = toPart.split('/');
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  return [...Array(from.length - i).fill('..'), ...to.slice(i)].join('/');
}

interface Rel {
  id: string;
  type: string;
  target: string; // resolved zip path
  external: boolean;
}

export interface SheetImage {
  /** 1-based row the picture belongs to (by its vertical centre). */
  row: number;
  /** 1-based column of the picture's top-left anchor. */
  col: number;
  mediaPath: string;
  anchor: XElement;
  /** Picture inserted by this tool (cNvPr descr="wis"). */
  ownedByTool: boolean;
}

export class XlsxBook {
  private readonly docs = new Map<string, XDocument>();
  private readonly dirty = new Set<string>();
  private sharedStrings: string[] = [];
  private sheetPath = '';
  private drawingPath: string | null = null;
  private rowIndex = new Map<number, XElement>();
  private touchedFormula = false;
  sheetName = '';

  private constructor(private readonly zip: JSZip) {}

  static async load(bytes: Uint8Array | ArrayBuffer): Promise<XlsxBook> {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(bytes);
    } catch {
      throw new XlsxError('not_xlsx');
    }
    const book = new XlsxBook(zip);
    await book.init();
    return book;
  }

  // ------------------------------------------------------------------ parts
  private async xml(path: string): Promise<XDocument | null> {
    const cached = this.docs.get(path);
    if (cached) return cached;
    const file = this.zip.file(path);
    if (!file) return null;
    const text = await file.async('string');
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    this.docs.set(path, doc);
    return doc;
  }
  private markDirty(path: string): void {
    this.dirty.add(path);
  }
  private async rels(part: string): Promise<Rel[]> {
    const doc = await this.xml(relsPathFor(part));
    if (!doc?.documentElement) return [];
    return children(doc.documentElement, NS.pkgRel, 'Relationship').map((r) => ({
      id: r.getAttribute('Id') ?? '',
      type: r.getAttribute('Type') ?? '',
      external: r.getAttribute('TargetMode') === 'External',
      target: resolveTarget(part, r.getAttribute('Target') ?? ''),
    }));
  }
  private async addRel(part: string, type: string, targetPart: string): Promise<string> {
    const path = relsPathFor(part);
    let doc = await this.xml(path);
    if (!doc) {
      doc = new DOMParser().parseFromString(`<Relationships xmlns="${NS.pkgRel}"></Relationships>`, 'text/xml');
      this.docs.set(path, doc);
    }
    const root = doc.documentElement!;
    const ids = new Set(children(root, NS.pkgRel, 'Relationship').map((r) => r.getAttribute('Id')));
    let n = ids.size + 1;
    while (ids.has(`rId${n}`)) n++;
    const id = `rId${n}`;
    const el = doc.createElementNS(NS.pkgRel, 'Relationship');
    el.setAttribute('Id', id);
    el.setAttribute('Type', type);
    el.setAttribute('Target', relativeTarget(part, targetPart));
    root.appendChild(el);
    this.markDirty(path);
    return id;
  }
  private async ensureContentType(opts: { extension?: string; partName?: string; contentType: string }): Promise<void> {
    const doc = await this.xml('[Content_Types].xml');
    if (!doc?.documentElement) throw new XlsxError('content_types_missing');
    const root = doc.documentElement;
    if (opts.extension) {
      const has = children(root, NS.ct, 'Default').some((d) => (d.getAttribute('Extension') ?? '').toLowerCase() === opts.extension);
      if (has) return;
      const el = doc.createElementNS(NS.ct, 'Default');
      el.setAttribute('Extension', opts.extension);
      el.setAttribute('ContentType', opts.contentType);
      const firstOverride = child(root, NS.ct, 'Override');
      if (firstOverride) root.insertBefore(el, firstOverride);
      else root.appendChild(el);
    } else if (opts.partName) {
      const has = children(root, NS.ct, 'Override').some((d) => d.getAttribute('PartName') === opts.partName);
      if (has) return;
      const el = doc.createElementNS(NS.ct, 'Override');
      el.setAttribute('PartName', opts.partName);
      el.setAttribute('ContentType', opts.contentType);
      root.appendChild(el);
    }
    this.markDirty('[Content_Types].xml');
  }

  private async init(): Promise<void> {
    const rootRels = await this.rels('');
    const wbPath = rootRels.find((r) => r.type === REL.officeDocument)?.target ?? 'xl/workbook.xml';
    const wb = await this.xml(wbPath);
    if (!wb?.documentElement) throw new XlsxError('workbook_missing');
    const sheets = descendants(wb.documentElement, NS.main, 'sheet');
    const first = sheets[0];
    if (!first) throw new XlsxError('no_sheets');
    this.sheetName = first.getAttribute('name') ?? '';
    const rid = first.getAttributeNS(NS.r, 'id') ?? first.getAttribute('r:id');
    const wbRels = await this.rels(wbPath);
    const sheetRel = wbRels.find((r) => r.id === rid);
    if (!sheetRel) throw new XlsxError('sheet_rel_missing');
    this.sheetPath = sheetRel.target;

    const ssRel = wbRels.find((r) => r.type === REL.sharedStrings);
    if (ssRel) {
      const ss = await this.xml(ssRel.target);
      if (ss?.documentElement) {
        this.sharedStrings = children(ss.documentElement, NS.main, 'si').map((si) =>
          descendants(si, NS.main, 't')
            .filter((t) => !(t.parentNode && (t.parentNode as XElement).localName === 'rPh'))
            .map((t) => t.textContent ?? '')
            .join(''),
        );
      }
    }
    const sheet = await this.xml(this.sheetPath);
    if (!sheet?.documentElement) throw new XlsxError('sheet_missing');
    const sheetData = child(sheet.documentElement, NS.main, 'sheetData');
    if (!sheetData) throw new XlsxError('sheetdata_missing');
    let implicitRow = 0;
    for (const row of children(sheetData, NS.main, 'row')) {
      const r = Number(row.getAttribute('r')) || implicitRow + 1;
      implicitRow = r;
      if (!row.getAttribute('r')) row.setAttribute('r', String(r));
      this.rowIndex.set(r, row);
      let implicitCol = 0;
      for (const c of children(row, NS.main, 'c')) {
        const ref = c.getAttribute('r');
        const parsed = ref ? parseRef(ref) : null;
        implicitCol = parsed ? parsed.col : implicitCol + 1;
        if (!ref) c.setAttribute('r', `${indexToCol(implicitCol)}${r}`);
      }
    }
    const sheetRels = await this.rels(this.sheetPath);
    this.drawingPath = sheetRels.find((r) => r.type === REL.drawing)?.target ?? null;
  }

  private sheetDoc(): XDocument {
    return this.docs.get(this.sheetPath)!;
  }

  // ------------------------------------------------------------------ cells
  get maxRow(): number {
    return this.rowIndex.size ? Math.max(...this.rowIndex.keys()) : 0;
  }

  private findCell(row: number, col: number): XElement | null {
    const rowEl = this.rowIndex.get(row);
    if (!rowEl) return null;
    const ref = `${indexToCol(col)}${row}`;
    return children(rowEl, NS.main, 'c').find((c) => c.getAttribute('r') === ref) ?? null;
  }

  getCell(row: number, col: number): CellValue {
    const c = this.findCell(row, col);
    if (!c) return null;
    const t = c.getAttribute('t');
    if (t === 'inlineStr') {
      const is = child(c, NS.main, 'is');
      return is ? descendants(is, NS.main, 't').map((x) => x.textContent ?? '').join('') : null;
    }
    const v = child(c, NS.main, 'v');
    if (!v) return null;
    const raw = textOf(v);
    if (t === 's') return this.sharedStrings[Number(raw)] ?? null;
    if (t === 'str' || t === 'e') return raw;
    if (t === 'b') return raw === '1' ? 1 : 0;
    const num = Number(raw);
    return raw !== '' && Number.isFinite(num) ? num : raw || null;
  }

  /** Text form used for comparisons ("8122" for both 8122 and "8122"). */
  getText(row: number, col: number): string {
    const v = this.getCell(row, col);
    return v === null ? '' : String(v).trim();
  }

  cellStyle(row: number, col: number): string | null {
    return this.findCell(row, col)?.getAttribute('s') ?? null;
  }

  private ensureRow(row: number): XElement {
    const existing = this.rowIndex.get(row);
    if (existing) return existing;
    const doc = this.sheetDoc();
    const sheetData = child(doc.documentElement!, NS.main, 'sheetData')!;
    const el = doc.createElementNS(NS.main, 'row');
    el.setAttribute('r', String(row));
    // Copy height/style from the nearest row above so new rows look like the template.
    const above = [...this.rowIndex.keys()].filter((r) => r < row).sort((a, b) => b - a)[0];
    const tpl = above !== undefined ? this.rowIndex.get(above) : undefined;
    for (const attr of ['ht', 'customHeight', 's', 'customFormat']) {
      const v = tpl?.getAttribute(attr);
      if (v) el.setAttribute(attr, v);
    }
    const next = [...this.rowIndex.keys()].filter((r) => r > row).sort((a, b) => a - b)[0];
    if (next !== undefined) sheetData.insertBefore(el, this.rowIndex.get(next)!);
    else sheetData.appendChild(el);
    this.rowIndex.set(row, el);
    this.rowTops = null;
    return el;
  }

  private ensureCell(row: number, col: number): XElement {
    const found = this.findCell(row, col);
    if (found) return found;
    const rowEl = this.ensureRow(row);
    const doc = this.sheetDoc();
    const c = doc.createElementNS(NS.main, 'c');
    c.setAttribute('r', `${indexToCol(col)}${row}`);
    // Inherit the column style from the cell above (borders/alignment of the template).
    for (let r = row - 1; r >= Math.max(1, row - 50); r--) {
      const s = this.cellStyle(r, col);
      if (s) {
        c.setAttribute('s', s);
        break;
      }
    }
    const after = children(rowEl, NS.main, 'c').find((x) => (parseRef(x.getAttribute('r') ?? '')?.col ?? 0) > col);
    if (after) rowEl.insertBefore(c, after);
    else rowEl.appendChild(c);
    return c;
  }

  setCell(row: number, col: number, value: CellValue): void {
    const current = this.getCell(row, col);
    if (current === value || (current !== null && value !== null && String(current) === String(value) && typeof current === typeof value)) return;
    if (value === null && !this.findCell(row, col)) return;
    const c = this.ensureCell(row, col);
    if (child(c, NS.main, 'f')) this.touchedFormula = true;
    while (c.firstChild) c.removeChild(c.firstChild);
    c.removeAttribute('t');
    const doc = this.sheetDoc();
    if (typeof value === 'number' && Number.isFinite(value)) {
      const v = doc.createElementNS(NS.main, 'v');
      v.appendChild(doc.createTextNode(String(value)));
      c.appendChild(v);
    } else if (typeof value === 'string' && value !== '') {
      c.setAttribute('t', 'inlineStr');
      const is = doc.createElementNS(NS.main, 'is');
      const t = doc.createElementNS(NS.main, 't');
      if (/^\s|\s$/.test(value)) t.setAttribute('xml:space', 'preserve');
      t.appendChild(doc.createTextNode(value));
      is.appendChild(t);
      c.appendChild(is);
    }
    this.markDirty(this.sheetPath);
  }

  /** Rows whose merge spans at least `minCols` columns (section/title rows). */
  mergedRows(minCols = 3): Set<number> {
    const out = new Set<number>();
    const mc = child(this.sheetDoc().documentElement!, NS.main, 'mergeCells');
    if (!mc) return out;
    for (const m of children(mc, NS.main, 'mergeCell')) {
      const [a, b] = (m.getAttribute('ref') ?? '').split(':');
      const pa = a ? parseRef(a) : null;
      const pb = b ? parseRef(b) : null;
      if (pa && pb && pb.col - pa.col + 1 >= minCols) for (let r = pa.row; r <= pb.row; r++) out.add(r);
    }
    return out;
  }

  private rowTops: number[] | null = null;
  /** Height of a (0-based) row in EMU, honouring custom heights, hidden rows and the sheet default. */
  private rowHeightEmu(row0: number): number {
    const el = this.rowIndex.get(row0 + 1);
    if (el?.getAttribute('hidden') === '1') return 0;
    const ht = Number(el?.getAttribute('ht'));
    if (ht > 0) return Math.round(ht * 12700);
    const fmt = child(this.sheetDoc().documentElement!, NS.main, 'sheetFormatPr');
    const dflt = Number(fmt?.getAttribute('defaultRowHeight')) || 15;
    return Math.round(dflt * 12700);
  }
  /** Top of a (0-based) row in EMU from the top of the sheet. */
  private rowTopEmu(row0: number): number {
    if (!this.rowTops || this.rowTops.length <= row0 + 1) {
      const n = Math.max(row0 + 2, this.maxRow + 50);
      const tops = [0];
      for (let r = 0; r < n; r++) tops.push(tops[r]! + this.rowHeightEmu(r));
      this.rowTops = tops;
    }
    return this.rowTops[row0]!;
  }
  /** 0-based row containing a vertical position (EMU). */
  private rowAtEmu(y: number): number {
    this.rowTopEmu(0);
    let lo = 0;
    let hi = this.rowTops!.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.rowTops![mid]! <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Column width in pixels (approximation of Excel's rendering). */
  columnWidthPx(col: number): number {
    const cols = child(this.sheetDoc().documentElement!, NS.main, 'cols');
    for (const c of cols ? children(cols, NS.main, 'col') : []) {
      if (Number(c.getAttribute('min')) <= col && col <= Number(c.getAttribute('max'))) {
        const w = Number(c.getAttribute('width'));
        if (w > 0) return Math.round(w * 7 + 5);
      }
    }
    return 64;
  }
  rowHeightPx(row: number): number {
    const ht = Number(this.rowIndex.get(row)?.getAttribute('ht'));
    return ht > 0 ? Math.round((ht * 96) / 72) : 20;
  }

  // ------------------------------------------------------------------ images
  private async drawingDoc(create: boolean): Promise<XDocument | null> {
    if (this.drawingPath) return this.xml(this.drawingPath);
    if (!create) return null;
    let n = 1;
    while (this.zip.file(`xl/drawings/drawing${n}.xml`) || this.docs.has(`xl/drawings/drawing${n}.xml`)) n++;
    const path = `xl/drawings/drawing${n}.xml`;
    const doc = new DOMParser().parseFromString(`<xdr:wsDr xmlns:xdr="${NS.xdr}" xmlns:a="${NS.a}"></xdr:wsDr>`, 'text/xml');
    this.docs.set(path, doc);
    this.markDirty(path);
    await this.ensureContentType({ partName: `/${path}`, contentType: 'application/vnd.openxmlformats-officedocument.drawing+xml' });
    const rid = await this.addRel(this.sheetPath, REL.drawing, path);
    const sheet = this.sheetDoc();
    const ws = sheet.documentElement!;
    if (!ws.getAttribute('xmlns:r')) ws.setAttribute('xmlns:r', NS.r);
    const drawing = sheet.createElementNS(NS.main, 'drawing');
    drawing.setAttributeNS(NS.r, 'r:id', rid);
    let before: XElement | null = null;
    for (let node = ws.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 1 && AFTER_DRAWING.includes((node as XElement).localName ?? '')) {
        before = node as XElement;
        break;
      }
    }
    if (before) ws.insertBefore(drawing, before);
    else ws.appendChild(drawing);
    this.markDirty(this.sheetPath);
    this.drawingPath = path;
    return doc;
  }

  async images(): Promise<SheetImage[]> {
    const doc = await this.drawingDoc(false);
    if (!doc?.documentElement || !this.drawingPath) return [];
    const rels = await this.rels(this.drawingPath);
    const out: SheetImage[] = [];
    for (let n = doc.documentElement.firstChild; n; n = n.nextSibling) {
      if (n.nodeType !== 1) continue;
      const anchor = n as XElement;
      if (!['twoCellAnchor', 'oneCellAnchor'].includes(anchor.localName ?? '')) continue;
      const pic = child(anchor, NS.xdr, 'pic');
      if (!pic) continue;
      const blip = descendants(pic, NS.a, 'blip')[0];
      const embed = blip?.getAttributeNS(NS.r, 'embed') || blip?.getAttribute('r:embed');
      const media = rels.find((r) => r.id === embed && !r.external)?.target;
      if (!media) continue;
      const from = child(anchor, NS.xdr, 'from');
      const to = child(anchor, NS.xdr, 'to');
      const fromRow = Number(textOf(from && child(from, NS.xdr, 'row')));
      const fromCol = Number(textOf(from && child(from, NS.xdr, 'col')));
      // The row a picture belongs to = the row that contains its vertical centre,
      // computed from the real row heights (a picture that starts in one row and
      // only slightly overlaps the next one belongs to the first row).
      const fromOff = Number(textOf(from && child(from, NS.xdr, 'rowOff'))) || 0;
      const top = this.rowTopEmu(fromRow) + fromOff;
      let bottom = top;
      if (to) {
        const toRow = Number(textOf(child(to, NS.xdr, 'row')));
        const toOff = Number(textOf(child(to, NS.xdr, 'rowOff'))) || 0;
        bottom = this.rowTopEmu(toRow) + toOff;
      } else {
        const ext = child(anchor, NS.xdr, 'ext');
        bottom = top + (Number(ext?.getAttribute('cy')) || 0);
      }
      const rowZero = this.rowAtEmu((top + Math.max(top, bottom)) / 2);
      const descr = descendants(pic, NS.xdr, 'cNvPr')[0]?.getAttribute('descr');
      out.push({ row: rowZero + 1, col: fromCol + 1, mediaPath: media, anchor, ownedByTool: descr === 'wis' });
    }
    return out;
  }

  async mediaBytes(path: string): Promise<Uint8Array | null> {
    const f = this.zip.file(path);
    return f ? f.async('uint8array') : null;
  }

  /** Embed a picture inside a cell (one-cell anchor, sized to fit the cell). */
  async addImage(row: number, col: number, bytes: Uint8Array, ext: 'jpeg' | 'png', size: { width: number; height: number }): Promise<void> {
    const doc = (await this.drawingDoc(true))!;
    const root = doc.documentElement!;
    let n = 1;
    while (this.zip.file(`xl/media/wis${n}.${ext}`)) n++;
    const mediaPath = `xl/media/wis${n}.${ext}`;
    this.zip.file(mediaPath, bytes, { createFolders: false });
    await this.ensureContentType({ extension: ext, contentType: ext === 'png' ? 'image/png' : 'image/jpeg' });
    const rid = await this.addRel(this.drawingPath!, REL.image, mediaPath);

    const maxW = Math.max(24, this.columnWidthPx(col) - 8);
    const maxH = Math.max(24, this.rowHeightPx(row) - 8);
    // Fit inside the cell (enlarging small thumbnails too) and centre it.
    const scale = Math.min(maxW / size.width, maxH / size.height);
    const w = Math.max(1, Math.round(size.width * scale));
    const h = Math.max(1, Math.round(size.height * scale));
    const offX = Math.max(0, Math.round((this.columnWidthPx(col) - w) / 2));
    const offY = Math.max(0, Math.round((this.rowHeightPx(row) - h) / 2));
    const ids = descendants(root, NS.xdr, 'cNvPr').map((e) => Number(e.getAttribute('id')) || 0);
    const id = Math.max(0, ...ids) + 1;
    const p = root.prefix ? `${root.prefix}:` : '';
    const ap = 'a:';
    const xml =
      `<${p}oneCellAnchor xmlns${root.prefix ? ':' + root.prefix : ''}="${NS.xdr}" xmlns:a="${NS.a}" xmlns:r="${NS.r}">` +
      `<${p}from><${p}col>${col - 1}</${p}col><${p}colOff>${offX * EMU_PER_PX}</${p}colOff><${p}row>${row - 1}</${p}row><${p}rowOff>${offY * EMU_PER_PX}</${p}rowOff></${p}from>` +
      `<${p}ext cx="${w * EMU_PER_PX}" cy="${h * EMU_PER_PX}"/>` +
      `<${p}pic><${p}nvPicPr><${p}cNvPr id="${id}" name="WIS Picture ${id}" descr="wis"/><${p}cNvPicPr><${ap}picLocks noChangeAspect="1"/></${p}cNvPicPr></${p}nvPicPr>` +
      `<${p}blipFill><${ap}blip r:embed="${rid}"/><${ap}stretch><${ap}fillRect/></${ap}stretch></${p}blipFill>` +
      `<${p}spPr><${ap}xfrm><${ap}off x="0" y="0"/><${ap}ext cx="${w * EMU_PER_PX}" cy="${h * EMU_PER_PX}"/></${ap}xfrm><${ap}prstGeom prst="rect"><${ap}avLst/></${ap}prstGeom></${p}spPr></${p}pic>` +
      `<${p}clientData/></${p}oneCellAnchor>`;
    const frag = new DOMParser().parseFromString(xml, 'text/xml').documentElement!;
    root.appendChild(doc.importNode(frag, true));
    this.markDirty(this.drawingPath!);
  }

  /**
   * Re-anchor existing pictures so they sit centred inside their cell (fitted
   * to it; several pictures of one row are placed side by side). The picture
   * data itself is untouched – only its position/size in the sheet changes.
   */
  async centerImages(col: number, rows?: Set<number>): Promise<number> {
    const doc = await this.drawingDoc(false);
    if (!doc?.documentElement || !this.drawingPath) return 0;
    const root = doc.documentElement;
    const groups = new Map<number, SheetImage[]>();
    for (const img of await this.images()) {
      if (img.col !== col || (rows && !rows.has(img.row))) continue;
      groups.set(img.row, [...(groups.get(img.row) ?? []), img]);
    }
    const p = root.prefix ? `${root.prefix}:` : '';
    let n = 0;
    for (const [row, imgs] of groups) {
      const cellW = this.columnWidthPx(col);
      const cellH = this.rowHeightPx(row);
      const slotW = Math.max(16, (cellW - 8) / imgs.length);
      for (const [k, img] of imgs.entries()) {
        const pic = child(img.anchor, NS.xdr, 'pic');
        if (!pic) continue;
        const media = await this.mediaBytes(img.mediaPath);
        let size = media ? imagePixelSize(media) : null;
        if (!size) {
          const ext = descendants(pic, NS.a, 'ext')[0];
          const cx = Number(ext?.getAttribute('cx'));
          const cy = Number(ext?.getAttribute('cy'));
          size = cx > 0 && cy > 0 ? { width: cx / EMU_PER_PX, height: cy / EMU_PER_PX } : null;
        }
        if (!size || size.width <= 0 || size.height <= 0) continue;
        const scale = Math.min((slotW - 4) / size.width, (cellH - 8) / size.height);
        const w = Math.max(1, Math.round(size.width * scale));
        const h = Math.max(1, Math.round(size.height * scale));
        const offX = Math.max(0, Math.round(4 + k * slotW + (slotW - w) / 2));
        const offY = Math.max(0, Math.round((cellH - h) / 2));
        const frag = new DOMParser().parseFromString(
          `<${p}oneCellAnchor xmlns${root.prefix ? ':' + root.prefix : ''}="${NS.xdr}"><${p}from><${p}col>${col - 1}</${p}col><${p}colOff>${offX * EMU_PER_PX}</${p}colOff><${p}row>${row - 1}</${p}row><${p}rowOff>${offY * EMU_PER_PX}</${p}rowOff></${p}from><${p}ext cx="${w * EMU_PER_PX}" cy="${h * EMU_PER_PX}"/><${p}clientData/></${p}oneCellAnchor>`,
          'text/xml',
        ).documentElement!;
        const anchor = doc.importNode(frag, true) as XElement;
        const clientData = child(anchor, NS.xdr, 'clientData')!;
        const picCopy = pic.cloneNode(true) as XElement;
        const xfrmExt = descendants(picCopy, NS.a, 'xfrm')[0];
        const e = xfrmExt ? child(xfrmExt, NS.a, 'ext') : null;
        if (e) {
          e.setAttribute('cx', String(w * EMU_PER_PX));
          e.setAttribute('cy', String(h * EMU_PER_PX));
        }
        anchor.insertBefore(picCopy, clientData);
        img.anchor.parentNode?.replaceChild(anchor, img.anchor);
        n++;
      }
    }
    if (n) this.markDirty(this.drawingPath);
    return n;
  }

  /** Remove every picture matching a predicate. */
  async removeImagesWhere(pred: (img: SheetImage) => boolean): Promise<number> {
    const imgs = (await this.images()).filter(pred);
    for (const img of imgs) img.anchor.parentNode?.removeChild(img.anchor);
    if (imgs.length) this.markDirty(this.drawingPath!);
    return imgs.length;
  }

  /** Remove pictures that belong to a row (used when a row is deleted in the editor). */
  async removeImagesAt(row: number, col?: number): Promise<number> {
    const imgs = (await this.images()).filter((i) => i.row === row && (col === undefined || i.col === col));
    for (const img of imgs) img.anchor.parentNode?.removeChild(img.anchor);
    if (imgs.length) this.markDirty(this.drawingPath!);
    return imgs.length;
  }

  // ------------------------------------------------------------------ save
  private async dropCalcChain(): Promise<void> {
    const rootRels = await this.rels('');
    const wbPath = rootRels.find((r) => r.type === REL.officeDocument)?.target ?? 'xl/workbook.xml';
    const relsPath = relsPathFor(wbPath);
    const relsDoc = await this.xml(relsPath);
    if (!relsDoc?.documentElement) return;
    for (const r of children(relsDoc.documentElement, NS.pkgRel, 'Relationship')) {
      if (r.getAttribute('Type') === REL.calcChain) {
        const target = resolveTarget(wbPath, r.getAttribute('Target') ?? '');
        this.zip.remove(target);
        relsDoc.documentElement.removeChild(r);
        this.markDirty(relsPath);
        const ct = await this.xml('[Content_Types].xml');
        for (const o of children(ct!.documentElement!, NS.ct, 'Override')) {
          if (o.getAttribute('PartName') === `/${target}`) ct!.documentElement!.removeChild(o);
        }
        this.markDirty('[Content_Types].xml');
      }
    }
  }

  private updateDimension(): void {
    const ws = this.sheetDoc().documentElement!;
    const dim = child(ws, NS.main, 'dimension');
    if (!dim) return;
    const [a, b] = (dim.getAttribute('ref') ?? 'A1').split(':');
    const end = parseRef(b ?? a ?? 'A1');
    const maxRow = Math.max(end?.row ?? 1, this.maxRow);
    let maxCol = end?.col ?? 1;
    for (const rowEl of this.rowIndex.values()) {
      for (const c of children(rowEl, NS.main, 'c')) maxCol = Math.max(maxCol, parseRef(c.getAttribute('r') ?? '')?.col ?? 0);
    }
    const ref = `${a ?? 'A1'}:${indexToCol(maxCol)}${maxRow}`;
    if (dim.getAttribute('ref') !== ref) {
      dim.setAttribute('ref', ref);
    }
  }

  get changed(): boolean {
    return this.dirty.size > 0;
  }

  async save(): Promise<Uint8Array> {
    if (this.dirty.has(this.sheetPath)) this.updateDimension();
    if (this.touchedFormula) await this.dropCalcChain();
    const ser = new XMLSerializer();
    for (const path of this.dirty) {
      const doc = this.docs.get(path);
      if (!doc) continue;
      let text = ser.serializeToString(doc as never);
      if (!text.startsWith('<?xml')) text = XML_DECL + text;
      this.zip.file(path, text, { createFolders: false });
    }
    this.dirty.clear();
    return this.zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  }
}

/** A fresh workbook with the standard inventory columns (used when no file was imported). */
export async function createBlankInventoryWorkbook(title = 'جرد المخزون'): Promise<Uint8Array> {
  const zip = new JSZip();
  const headers = ['التسلسل', 'الباركود', 'رقم الصنف', 'اسم الصنف', 'الوحدة', 'الجرد الفعلي', 'ملاحظات', 'الصور'];
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const cell = (ref: string, text: string, s: number) => `<c r="${ref}" s="${s}" t="inlineStr"><is><t>${esc(text)}</t></is></c>`;
  const rows = [
    `<row r="1" ht="36" customHeight="1">${cell('A1', title, 1)}</row>`,
    `<row r="2" ht="30" customHeight="1">${headers.map((h, i) => cell(`${indexToCol(i + 1)}2`, h, 1)).join('')}</row>`,
  ];
  for (let r = 3; r <= 502; r++) {
    rows.push(`<row r="${r}" ht="90" customHeight="1"><c r="A${r}" s="2"><v>${r - 2}</v></c>${[2, 3, 4, 5, 6, 7, 8].map((c) => `<c r="${indexToCol(c)}${r}" s="2"/>`).join('')}</row>`);
  }
  zip.file(
    '[Content_Types].xml',
    `${XML_DECL}<Types xmlns="${NS.ct}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
  );
  zip.file('_rels/.rels', `${XML_DECL}<Relationships xmlns="${NS.pkgRel}"><Relationship Id="rId1" Type="${REL.officeDocument}" Target="xl/workbook.xml"/></Relationships>`);
  zip.file(
    'xl/workbook.xml',
    `${XML_DECL}<workbook xmlns="${NS.main}" xmlns:r="${NS.r}"><bookViews><workbookView/></bookViews><sheets><sheet name="الجرد" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `${XML_DECL}<Relationships xmlns="${NS.pkgRel}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  );
  zip.file(
    'xl/styles.xml',
    `${XML_DECL}<styleSheet xmlns="${NS.main}"><fonts count="2"><font><sz val="12"/><name val="Arial"/></font><font><b/><sz val="13"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellXfs></styleSheet>`,
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `${XML_DECL}<worksheet xmlns="${NS.main}" xmlns:r="${NS.r}"><dimension ref="A1:H502"/><sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="8" customWidth="1"/><col min="2" max="2" width="14" customWidth="1"/><col min="3" max="3" width="14" customWidth="1"/><col min="4" max="4" width="32" customWidth="1"/><col min="5" max="6" width="11" customWidth="1"/><col min="7" max="7" width="16" customWidth="1"/><col min="8" max="8" width="24" customWidth="1"/></cols><sheetData>${rows.join('')}</sheetData><mergeCells count="1"><mergeCell ref="A1:H1"/></mergeCells><pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/></worksheet>`,
  );
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
