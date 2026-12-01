// End-to-end test in real Chromium with the BUILT extension (dist/).
//
// What is real here: Manifest V3 loading, service worker, offscreen engine,
// content scripts in ISOLATED + MAIN worlds, runtime ports + chunked media
// transfer, IndexedDB, Web Crypto, File System Access writes (to the Origin
// Private File System, because a native folder picker cannot be driven
// headlessly), dashboard UI, restart persistence.
//
// What is simulated: web.whatsapp.com is served from a local fixture page that
// reproduces WhatsApp Web's DOM contract (data-id rows, blob images, captions).
// WA-JS cannot hook this fake page, so this exercises the documented DOM
// fallback adapter. The WA-JS path can only be verified against a real,
// logged-in WhatsApp Web session.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright } from './playwright.mjs';

const { chromium } = loadPlaywright();
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// The test loads a copy of dist/ whose manifest pre-grants the optional Google
// origins (a permission prompt cannot be clicked in headless Chrome).
const dist = mkdtempSync(join(tmpdir(), 'wis-ext-'));
cpSync(resolve(root, 'dist'), dist, { recursive: true });
{
  const m = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
  m.host_permissions = m.optional_host_permissions;
  writeFileSync(join(dist, 'manifest.json'), JSON.stringify(m));
}
const shots = resolve(root, 'test-results');
const profile = mkdtempSync(join(tmpdir(), 'wis-e2e-'));
const CHAT = '966500000000@c.us';
mkdirSync(shots, { recursive: true });

const fakeWhatsApp = `<!doctype html><html><head><meta charset="utf-8"><title>WhatsApp</title>
<style>#main{height:400px;display:flex;flex-direction:column}#scroller{overflow-y:auto;flex:1}
.row{min-height:120px;border-bottom:1px solid #ddd}img{width:200px;height:100px}</style></head>
<body><div id="app"><div id="pane-side">chats</div>
<div id="main"><header><span dir="auto" title="المستودع">المستودع</span></header><div id="scroller"></div></div></div>
<script>
let n = 0;
async function jpegBlob(seed) {
  const c = document.createElement('canvas'); c.width = 320; c.height = 200;
  const g = c.getContext('2d'); g.fillStyle = 'hsl(' + (seed * 47 % 360) + ',70%,50%)'; g.fillRect(0, 0, 320, 200);
  g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText('#' + seed, 20, 110);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
}
window.addRow = async (caption, seed, opts = {}) => {
  ++n;
  const id = 'false_${CHAT}_' + (seed !== null ? 'IMG' + seed : 'TXT' + n);
  const row = document.createElement('div'); row.className = 'row';
  const msg = document.createElement('div'); msg.setAttribute('data-id', id);
  if (seed !== null) {
    const img = document.createElement('img'); img.src = URL.createObjectURL(await jpegBlob(seed)); msg.appendChild(img);
  }
  const cap = document.createElement('div'); cap.className = 'copyable-text';
  const span = document.createElement('span'); span.className = 'selectable-text'; span.textContent = caption; cap.appendChild(span); msg.appendChild(cap);
  row.appendChild(msg);
  const s = document.getElementById('scroller');
  if (opts.top) s.prepend(row); else s.appendChild(row);
  s.scrollTop = opts.top ? s.scrollTop : s.scrollHeight;
  return id;
};
window.addEventListener('load', async () => {
  const start = document.createElement('div'); start.innerHTML = '<span data-icon="lock-small"></span> Messages are end-to-end encrypted';
  document.getElementById('scroller').appendChild(start); // WhatsApp's start-of-chat notice
  for (let i = 0; i < 6; i++) await addRow('رسالة قديمة ' + i, null);
  await addRow('رقم الصنف 150 العدد 3', 150); // history image (present before monitoring)
  document.title = 'WhatsApp ready';
});
</script></body></html>`;

function log(...a) {
  console.log('[e2e]', ...a);
}

const lensUploads = [];
async function launch(profileDir = profile) {
  const ctx = await chromium.launchPersistentContext(profileDir, {
    headless: true,
    channel: 'chromium',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 900 },
  });
  // Simulated Google Lens: the upload (multipart POST) redirects to a results page with product titles.
  // Simulated Google Lens: the multipart upload answers with a results page containing product titles.
  // (Google itself redirects to a results URL; the extension handles both, but redirects cannot be
  // intercepted reliably for background tabs in this sandbox, which has no access to Google.)
  await ctx.route('https://lens.google.com/**', (route) => {
    const body = route.request().postDataBuffer();
    if (route.request().method() === 'POST') lensUploads.push(body ? body.length : 0);
    return route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="ar" dir="rtl"><body><div role="main">
        <h2>المطابقات المرئية</h2>
        <a href="https://www.noon.com/saudi-ar/x"><img alt="مطارة ماء رياضية 750 مل - نون"><span>مطارة ماء رياضية 750 مل - نون</span></a>
        <a href="https://www.amazon.sa/dp/1"><span>مطارة ماء رياضية 750 مل | Amazon.sa</span></a>
        <a href="https://www.amazon.com/dp/2"><span>Sport Water Bottle 750ml - Amazon.com</span></a>
        <a href="https://www.google.com/search?q=x"><span>تسجيل الدخول</span></a>
      </div></body></html>`,
    });
  });
  await ctx.route('https://web.whatsapp.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: fakeWhatsApp }));
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 20_000 });
  const extId = new URL(sw.url()).host;
  return { ctx, sw, extId };
}

async function opfsFiles(page) {
  return page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('inventory', { create: true });
    const out = {};
    for await (const [name, h] of dir.entries()) if (h.kind === 'file') out[name] = (await h.getFile()).size;
    return out;
  });
}

async function engineState(page) {
  return page.evaluate(async () => {
    await chrome.runtime.sendMessage({ kind: 'sw.ensureEngine' });
    const r = await chrome.runtime.sendMessage({ kind: 'ui.command', command: { type: 'getState' } });
    if (!r?.ok) throw new Error('engine error: ' + JSON.stringify(r));
    return r.data;
  });
}

async function waitUntil(fn, timeout, label) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error('timeout: ' + label);
    await new Promise((r) => setTimeout(r, 500));
  }
}

let failed = false;
const assert = (cond, msg) => {
  if (!cond) {
    failed = true;
    console.error('✗', msg);
  } else log('✓', msg);
};

try {
  // ---------- first browser session ----------
  let { ctx, sw, extId } = await launch();
  log('extension id', extId);
  const contexts = await sw.evaluate(async () => {
    await new Promise((r) => setTimeout(r, 1000));
    return (await chrome.runtime.getContexts({})).map((c) => c.contextType);
  });
  assert(contexts.includes('OFFSCREEN_DOCUMENT'), 'offscreen engine document is running');

  const dash = await ctx.newPage();
  dash.on('console', (m) => m.text().includes('web-search') && log('dash:', m.text()));
  const errors = [];
  dash.on('pageerror', (e) => errors.push(e.message));
  await dash.goto(`chrome-extension://${extId}/src/dashboard/index.html`);
  await dash.waitForSelector('text=حافظ صور المخزون من واتساب', { timeout: 15_000 });
  assert(true, 'dashboard renders in Arabic (RTL)');

  // Use an OPFS directory as the "selected folder" (real FileSystemDirectoryHandle).
  await dash.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('inventory', { create: true });
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('whatsapp-inventory-saver');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise((res, rej) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(dir, 'dirHandle');
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
    await chrome.runtime.sendMessage({ kind: 'ui.command', command: { type: 'folderChanged' } });
    await chrome.runtime.sendMessage({ kind: 'ui.command', command: { type: 'verifyFolder' } });
  });
  let st = await waitUntil(async () => {
    const s = await engineState(dash);
    return s.folder.status === 'granted' ? s : null;
  }, 10_000, 'folder granted');
  assert(st.folder.name === 'inventory', 'folder handle restored from IndexedDB and verified writable in the offscreen engine');

  await dash.evaluate(() => chrome.runtime.sendMessage({ kind: 'ui.command', command: { type: 'start' } }));

  const wa = await ctx.newPage();
  wa.on('console', (m) => m.text().includes('[WIS') && log('page:', m.text()));
  await wa.goto('https://web.whatsapp.com/');
  await wa.waitForFunction(() => document.title === 'WhatsApp ready');
  log('waiting for WA-JS timeout → DOM fallback adapter (~45 s)…');
  st = await waitUntil(async () => {
    const s = await engineState(dash);
    return s.wa.state === 'connected' && s.wa.activeChat ? s : null;
  }, 90_000, 'whatsapp connected');
  assert(st.wa.adapter === 'dom', `connected via ${st.wa.adapter} adapter, active chat "${st.wa.activeChat.name}"`);

  // New incoming messages (dataset) arrive.
  const dataset = ['رقم الصنف 179 العدد 26', 'رقم الصنف 180 العدد 12', 'SKU: 181 العدد 4', 'Item Number: 182 Qty: 3'];
  for (const [i, caption] of dataset.entries()) await wa.evaluate(([c, s]) => window.addRow(c, s), [caption, 10 + i]);
  await wa.evaluate(() => window.addRow('العدد 26', 99)); // no SKU → review
  await wa.evaluate(() => window.addRow('صورة عشوائية', 98)); // random picture → ignored, never saved
  await wa.evaluate(() => window.addRow('مرحبا', null)); // text only

  const files = await waitUntil(async () => {
    const f = await opfsFiles(dash);
    return Object.keys(f).length >= 4 ? f : null;
  }, 30_000, 'files written');
  assert(JSON.stringify(Object.keys(files).sort()) === JSON.stringify(['179.jpg', '180.jpg', '181.jpg', '182.jpg']), `saved exactly ${Object.keys(files).sort().join(', ')}`);
  assert(Object.values(files).every((size) => size > 1000), 'saved files are full images (not empty)');
  await new Promise((r) => setTimeout(r, 1500));
  assert(Object.keys(await opfsFiles(dash)).length === 4, 'random picture and picture without SKU were NOT saved');
  st = await engineState(dash);
  assert(st.stats.saved === 4 && st.stats.missingSku === 1, `stats: saved=${st.stats.saved} missingSku=${st.stats.missingSku}`);

  // ---------- Inventory (Excel) ----------
  const fixture = readFileSync(resolve(root, 'tests/fixtures/inventory-template.xlsx')).toString('base64');
  const imp = await dash.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const db = await new Promise((r) => {
      const q = indexedDB.open('whatsapp-inventory-saver');
      q.onsuccess = () => r(q.result);
    });
    await new Promise((r) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(bytes.buffer, 'inv.importBytes');
      tx.oncomplete = r;
    });
    return chrome.runtime.sendMessage({ kind: 'ui.command', command: { type: 'invImport', fileName: 'جرد الاختبار.xlsx' } });
  }, fixture);
  assert(imp.ok && imp.data.rows === 6, `Excel imported (${JSON.stringify(imp.data ?? imp.error)})`);
  st = await waitUntil(async () => {
    const s = await engineState(dash);
    return s.inventory.imageSearch === 'ready' ? s : null;
  }, 60_000, 'image search ready');
  assert(st.inventory.catalogSize === 6, `MediaPipe image search ready in the extension (catalogue ${st.inventory.catalogSize})`);
  assert(st.inventory.rows === 10, `ledger keeps the 4 earlier WhatsApp rows next to the 6 imported rows (${st.inventory.rows})`);
  await wa.evaluate(() => window.addRow('رقم الصنف 186-3 العدد 6', 40));
  await wa.evaluate(() => window.addRow('رقم الصنف 7392-205-2 العدد 5', 41));
  await wa.evaluate(() => window.addRow('رقم الصنف 7392-205-2 العدد 8', 42));
  const xlsx = await waitUntil(async () => {
    const s = await engineState(dash);
    if (s.inventory.rows < 12 || s.stats.pending > 0 || s.inventory.exporting) return null;
    await dash.evaluate(() => chrome.runtime.sendMessage({ kind: 'ui.command', command: { type: 'invExport' } }));
    return dash.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('inventory');
      try {
        const f = await (await dir.getFileHandle('جرد الاختبار.xlsx')).getFile();
        const b = new Uint8Array(await f.arrayBuffer());
        let s = '';
        for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
        return btoa(s);
      } catch {
        return null;
      }
    });
  }, 60_000, 'excel written');
  const xlsxPath = join(shots, 'inventory-e2e.xlsx');
  writeFileSync(xlsxPath, Buffer.from(xlsx, 'base64'));
  const check = JSON.parse(
    execFileSync('python3', ['-I', '-c', `
import json, sys, openpyxl, zipfile, re
wb = openpyxl.load_workbook(sys.argv[1]); ws = wb.active
rows = {str(ws.cell(r,3).value).strip(): [ws.cell(r,4).value, ws.cell(r,6).value, r] for r in range(4, ws.max_row+1) if ws.cell(r,3).value is not None}
z = zipfile.ZipFile(sys.argv[1]); d = [n for n in z.namelist() if n.startswith('xl/drawings/drawing') and n.endswith('.xml')][0]
pics = len(re.findall(r'<(?:xdr:)?pic>', z.read(d).decode()))
print(json.dumps({'rows': rows, 'pics': pics, 'rtl': ws.sheet_view.rightToLeft, 'merged': len(ws.merged_cells.ranges)}))
`, xlsxPath]).toString(),
  );
  log('excel rows', JSON.stringify(check.rows));
  assert(check.rows['186-3']?.[0] === 'مطارة ماء' && check.rows['186-3']?.[1] === 6, 'new SKU 186-3 written with the name found from its SKU family');
  assert(check.rows['7392-205-2']?.[1] === 13, 'same SKU in two messages merged into one row: 5 + 8 = 13');
  assert(check.rows['8122']?.[0] === 'درع تكريم كرة قدم' && check.rows['8122']?.[1] === 6, 'existing rows untouched');
  assert(check.pics >= 6 + 4 && check.rtl && check.merged === 3, `file valid in openpyxl: ${check.pics} pictures, RTL, merges kept`);
  execFileSync('timeout', ['120', 'soffice', '--headless', '--convert-to', 'csv', '--outdir', shots, xlsxPath], { stdio: 'ignore' });
  assert(readFileSync(join(shots, 'inventory-e2e.csv'), 'utf8').includes('7392-205-2'), 'file opens in LibreOffice');

  // Historical scan of the open chat (DOM smart scroll fallback) finds the older image.
  await dash.evaluate(() => chrome.runtime.sendMessage({ kind: 'ui.command', command: { type: 'scanStart', continue: false } }));
  st = await waitUntil(async () => {
    const s = await engineState(dash);
    return s.scan.status === 'done' ? s : null;
  }, 60_000, 'scan done');
  const afterScan = await waitUntil(async () => {
    const f = await opfsFiles(dash);
    return f['150.jpg'] ? f : null;
  }, 20_000, 'history image saved');
  assert(!!afterScan['150.jpg'], `historical scan saved 150.jpg (scanned ${st.scan.stats.messagesScanned} messages, skipped ${st.scan.stats.messagesSkipped})`);

  await dash.reload();
  await dash.waitForSelector('text=تم الحفظ بنجاح', { timeout: 10_000 });
  await dash.screenshot({ path: join(shots, 'dashboard-ar.png'), fullPage: true });
  await dash.click('text=جدول الجرد (Excel)');
  await dash.waitForSelector('table.inv-table');
  await dash.waitForTimeout(800);
  await dash.screenshot({ path: join(shots, 'inventory-ar.png'), fullPage: true });
  // "Download a copy" from the UI must contain the WhatsApp additions.
  const [download] = await Promise.all([dash.waitForEvent('download'), dash.click('text=تنزيل نسخة')]);
  const dlPath = join(shots, 'downloaded-copy.xlsx');
  await download.saveAs(dlPath);
  const dl = execFileSync('python3', ['-I', '-c', `
import sys, openpyxl
ws = openpyxl.load_workbook(sys.argv[1]).active
print(';'.join(f"{ws.cell(r,3).value}={ws.cell(r,6).value}" for r in range(4, ws.max_row+1) if ws.cell(r,3).value is not None))
`, dlPath]).toString();
  // Every picture in the downloaded file belongs to its own row (no image/row mix-up).
  const thumbs = await dash.evaluate(async () => {
    const db = await new Promise((res) => {
      const q = indexedDB.open('whatsapp-inventory-saver');
      q.onsuccess = () => res(q.result);
    });
    const all = (store) =>
      new Promise((res) => {
        const q = db.transaction(store).objectStore(store).getAll();
        q.onsuccess = () => res(q.result);
      });
    const rows = await all('invRows');
    const imgs = new Map((await all('invImages')).map((i) => [i.key, i]));
    const toB64 = (buf) => {
      const b = new Uint8Array(buf);
      let s = '';
      for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
      return btoa(s);
    };
    return rows.filter((r) => r.origin !== 'imported' && r.imageKey && imgs.get(r.imageKey)).map((r) => ({ row: r.excelRow, sku: r.sku, b64: toB64(imgs.get(r.imageKey).bytes) }));
  });
  writeFileSync(join(shots, 'thumbs.json'), JSON.stringify(thumbs));
  const match = execFileSync('python3', ['-I', '-c', `
import sys, json, zipfile, re, base64, hashlib, posixpath
z = zipfile.ZipFile(sys.argv[1]); rows = json.load(open(sys.argv[2]))
d = [n for n in z.namelist() if re.match(r'xl/drawings/drawing\\d+\\.xml$', n)][0]
rels = z.read(posixpath.join('xl/drawings/_rels', posixpath.basename(d) + '.rels')).decode()
rid = dict(re.findall(r'Id="([^"]+)"[^>]*Target="([^"]+)"', rels)) | {a: b for b, a in re.findall(r'Target="([^"]+)"[^>]*Id="([^"]+)"', rels)}
xml = z.read(d).decode(); bad = []
for a in re.findall(r'<(?:xdr:)?oneCellAnchor.*?</(?:xdr:)?oneCellAnchor>', xml, re.S):
    if 'descr="wis"' not in a: continue
    row = int(re.search(r'<(?:xdr:)?row>(\\d+)<', a).group(1)) + 1
    emb = re.search(r'r:embed="([^"]+)"', a).group(1)
    media = posixpath.normpath(posixpath.join('xl/drawings', rid[emb]))
    h = hashlib.sha256(z.read(media)).hexdigest()
    exp = [r for r in rows if r['row'] == row]
    if not exp or hashlib.sha256(base64.b64decode(exp[0]['b64'])).hexdigest() != h: bad.append(row)
print('OK' if not bad and len(rows) else 'BAD ' + str(bad) + ' of ' + str(len(rows)))
`, dlPath, join(shots, 'thumbs.json')]).toString().trim();
  assert(match === 'OK', `every picture in the downloaded file is the picture of its own row (${match}, ${thumbs.length} rows)`);
  assert(dl.includes('7392-205-2=13') && dl.includes('186-3=6') && dl.includes('179=26'), `downloaded copy contains the additions (${dl.trim().slice(0, 120)}…)`);
  await dash.emulateMedia({ colorScheme: 'dark' });
  await dash.waitForTimeout(1200); // let the 150 ms colour transitions finish
  await dash.screenshot({ path: join(shots, 'inventory-dark.png'), fullPage: true });
  await dash.emulateMedia({ colorScheme: 'light' });
  await dash.waitForTimeout(500);

  // ---- enlarge a picture ----
  const rowSel = 'tr:has(input[value="179"])';
  await dash.click(`${rowSel} .thumb-btn`);
  await dash.waitForSelector('.modal.viewer .viewer-img img');
  const natural = await dash.$eval('.modal.viewer .viewer-img img', (img) => img.naturalWidth);
  assert(natural >= 320, `clicking a picture opens the full-size image (${natural}px wide)`);
  await dash.screenshot({ path: join(shots, 'image-viewer.png') });

  // ---- internet search for the name (simulated Google Lens) ----
  await dash.click('.modal.viewer button:has-text("بحث بالإنترنت")');
  try {
    await dash.waitForSelector('.modal.search .btn.candidate', { timeout: 60_000 });
  } catch (e) {
    log('DEBUG modal:', await dash.$eval('.modal.search', (m) => m.innerText).catch(() => 'no modal'));
    log('DEBUG tabs:', ctx.pages().map((p) => p.url()).join(' , '));
    log('DEBUG uploads:', JSON.stringify(lensUploads));
    log('DEBUG exec:', await dash.evaluate(async () => {
      const tabs = await chrome.tabs.query({});
      const t = tabs.find((x) => (x.url ?? '').includes('lens.google.com'));
      if (!t) return 'no lens tab visible to extension: ' + tabs.map((x) => x.url).join(',');
      try {
        const r = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => document.body.innerText.slice(0, 80) });
        return 'ok: ' + JSON.stringify(r[0]?.result);
      } catch (e) { return 'error: ' + e.message; }
    }));
    await dash.screenshot({ path: join(shots, 'web-search-debug.png') });
    throw e;
  }
  const cands = await dash.$$eval('.modal.search .btn.candidate', (b) => b.map((x) => x.textContent.trim()));
  assert(lensUploads.length === 1 && lensUploads[0] > 1000, `picture uploaded to Google Lens like a manual upload (${lensUploads[0]} bytes)`);
  assert(cands[0] === 'مطارة ماء رياضية 750 مل' && !cands.includes('تسجيل الدخول') && !cands.includes('المطابقات المرئية') && !cands.includes('نون'), `Arabic name candidates read from the results: ${cands.join(' | ')}`);
  await dash.screenshot({ path: join(shots, 'web-search.png') });
  await dash.click('.modal.search .btn.candidate >> nth=0');
  await dash.waitForSelector('.modal.search', { state: 'detached' });
  const savedName = await waitUntil(async () => {
    const r = await dash.evaluate(async () => {
      const db = await new Promise((res) => {
        const q = indexedDB.open('whatsapp-inventory-saver');
        q.onsuccess = () => res(q.result);
      });
      const rows = await new Promise((res) => {
        const q = db.transaction('invRows').objectStore('invRows').getAll();
        q.onsuccess = () => res(q.result);
      });
      return rows.find((x) => x.sku === '179');
    });
    return r?.name ? r : null;
  }, 15_000, 'name saved');
  assert(savedName.name === 'مطارة ماء رياضية 750 مل' && savedName.nameSource === 'web', `chosen name saved in اسم الصنف (${savedName.name}, source ${savedName.nameSource})`);
  // ---- add a picture from the computer to a row added by hand ----
  await dash.click('button:has-text("إضافة صف")');
  await dash.waitForSelector('.inv-table .add-image');
  const [chooser] = await Promise.all([dash.waitForEvent('filechooser'), dash.click('.inv-table .add-image >> nth=0')]);
  await chooser.setFiles(resolve(root, 'tests/fixtures/upload-product.png'));
  const manual = await waitUntil(async () => {
    const r = await dash.evaluate(async () => {
      const db = await new Promise((res) => {
        const q = indexedDB.open('whatsapp-inventory-saver');
        q.onsuccess = () => res(q.result);
      });
      const rows = await new Promise((res) => {
        const q = db.transaction('invRows').objectStore('invRows').getAll();
        q.onsuccess = () => res(q.result);
      });
      return rows.find((x) => x.origin === 'manual');
    });
    return r?.customImage ? r : null;
  }, 20_000, 'picture added');
  assert(!!manual.fullImageKey && !!manual.imageKey, `picture added from the computer to a row (Excel row ${manual.excelRow})`);
  await dash.waitForSelector(`.inv-table tr:has(td:text-is("${manual.excelRow}")) img.thumb`, { timeout: 10_000 });
  await dash.screenshot({ path: join(shots, 'image-added.png'), fullPage: true });

  await dash.click('text=تنبيهات الجرد');
  await dash.waitForTimeout(500);
  await dash.screenshot({ path: join(shots, 'inventory-alerts-ar.png'), fullPage: true });
  const popup = await ctx.newPage();
  await popup.setViewportSize({ width: 390, height: 620 });
  await popup.goto(`chrome-extension://${extId}/src/popup/index.html`);
  await popup.waitForSelector('text=فتح لوحة التحكم');
  await popup.screenshot({ path: join(shots, 'popup-ar.png') });
  assert(errors.length === 0, `no page errors in dashboard ${errors.join('; ')}`);
  await ctx.close();

  // ---------- browser restart ----------
  ({ ctx, sw, extId } = await launch());
  const dash2 = await ctx.newPage();
  await dash2.goto(`chrome-extension://${extId}/src/dashboard/index.html`);
  st = await waitUntil(async () => {
    const s = await engineState(dash2);
    return s.folder.status === 'granted' ? s : null;
  }, 15_000, 'folder after restart');
  assert(st.monitoring === 'running', 'monitoring state restored after restart');
  assert(st.stats.saved === 7 && st.inventory.rows === 14, `progress kept after restart (saved=${st.stats.saved}, inventory rows=${st.inventory.rows})`);
  const wa2 = await ctx.newPage();
  await wa2.goto('https://web.whatsapp.com/');
  await wa2.waitForFunction(() => document.title === 'WhatsApp ready');
  await waitUntil(async () => (await engineState(dash2)).wa.state === 'connected', 90_000, 'reconnected');
  // The same dataset is rendered again by WhatsApp after reload – must not be re-saved.
  for (const [i, caption] of dataset.entries()) await wa2.evaluate(([c, s]) => window.addRow(c, s), [caption, 10 + i]);
  await wa2.evaluate(() => window.addRow('SKU 183 العدد 2', 77));
  await waitUntil(async () => (await opfsFiles(dash2))['183.jpg'], 30_000, '183 saved');
  await new Promise((r) => setTimeout(r, 2000));
  const final = await opfsFiles(dash2);
  st = await engineState(dash2);
  assert(
    JSON.stringify(Object.keys(final).sort()) === JSON.stringify(['150.jpg', '179.jpg', '180.jpg', '181.jpg', '182.jpg', '183.jpg', '186-3.jpg', '7392-205-2.jpg', 'جرد الاختبار.xlsx']),
    `after restart: ${Object.keys(final).sort().join(', ')} (no "179 (1).jpg", no re-download)`,
  );
  log('final stats', JSON.stringify(st.stats));

  // ---------- backup: automatic copy in the folder + downloaded backup file ----------
  const invBefore = await dash2.evaluate(async () => {
    const db = await new Promise((res) => {
      const q = indexedDB.open('whatsapp-inventory-saver');
      q.onsuccess = () => res(q.result);
    });
    const rows = await new Promise((res) => {
      const q = db.transaction('invRows').objectStore('invRows').getAll();
      q.onsuccess = () => res(q.result);
    });
    return rows.map((r) => `${r.excelRow}|${r.sku}|${r.name}|${r.qty}`).sort().join(';');
  });
  await dash2.evaluate(() => chrome.runtime.sendMessage({ kind: 'ui.command', command: { type: 'backupNow' } }));
  const inFolder = await dash2.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await root.getDirectoryHandle('inventory')).getDirectoryHandle('نسخ احتياطية - حافظ المخزون');
    const names = [];
    for await (const [n] of dir.entries()) names.push(n);
    return names;
  });
  assert(inFolder.includes('آخر نسخة احتياطية.wisbackup') && inFolder.some((n) => n.startsWith('نسخة ')), `automatic backup written in the folder (${inFolder.join(', ')})`);
  await dash2.click('text=الإعدادات');
  const [bk] = await Promise.all([dash2.waitForEvent('download'), dash2.click('text=تنزيل نسخة احتياطية')]);
  const bkPath = join(shots, 'backup.wisbackup');
  await bk.saveAs(bkPath);
  await ctx.close();

  // ---------- fresh install (new, empty Chrome profile) → restore from the backup file ----------
  const profile2 = mkdtempSync(join(tmpdir(), 'wis-e2e-fresh-'));
  ({ ctx, sw, extId } = await launch(profile2));
  const dash3 = await ctx.newPage();
  dash3.on('dialog', (d) => d.accept());
  await dash3.goto(`chrome-extension://${extId}/src/dashboard/index.html`);
  await dash3.waitForSelector('text=حافظ صور المخزون من واتساب');
  st = await engineState(dash3);
  assert(st.inventory.rows === 0 && st.stats.discovered === 0, 'fresh install starts empty');
  await dash3.click('text=الإعدادات');
  await dash3.setInputFiles('input[type=file][accept=".wisbackup,.zip"]', bkPath);
  await dash3.waitForEvent('load', { timeout: 30_000 }); // page reloads after the restore
  await dash3.waitForSelector('text=حافظ صور المخزون من واتساب');
  st = await waitUntil(async () => {
    const s = await engineState(dash3).catch(() => null);
    return s && s.inventory.rows > 0 ? s : null;
  }, 30_000, 'restored state');
  const invAfter = await dash3.evaluate(async () => {
    const db = await new Promise((res) => {
      const q = indexedDB.open('whatsapp-inventory-saver');
      q.onsuccess = () => res(q.result);
    });
    const rows = await new Promise((res) => {
      const q = db.transaction('invRows').objectStore('invRows').getAll();
      q.onsuccess = () => res(q.result);
    });
    return rows.map((r) => `${r.excelRow}|${r.sku}|${r.name}|${r.qty}`).sort().join(';');
  });
  assert(invAfter === invBefore, `inventory table restored identically (${st.inventory.rows} rows)`);
  assert(st.stats.saved === 8 && st.monitoring === 'running' && st.inventory.configured, `processed messages, monitoring and Excel setup restored (saved=${st.stats.saved})`);
  await ctx.close();
  rmSync(profile2, { recursive: true, force: true });
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  rmSync(profile, { recursive: true, force: true });
  rmSync(dist, { recursive: true, force: true });
}
writeFileSync(join(shots, 'e2e-result.txt'), failed ? 'FAILED\n' : 'PASSED\n');
log(failed ? 'E2E FAILED' : 'E2E PASSED');
process.exit(failed ? 1 : 0);
