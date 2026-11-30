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
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright } from './playwright.mjs';

const { chromium } = loadPlaywright();
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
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

async function launch() {
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: true,
    channel: 'chromium',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 1280, height: 900 },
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
    for await (const [name, h] of dir.entries()) out[name] = (await h.getFile()).size;
    return out;
  });
}

async function engineState(page) {
  return page.evaluate(async () => {
    await chrome.runtime.sendMessage({ kind: 'sw.ensureEngine' });
    const r = await chrome.runtime.sendMessage({ kind: 'ui.command', command: { type: 'getState' } });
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
  const dataset = ['رقم الصنف 179 العدد 26', 'رقم الصنف 180 العدد 12', 'SKU: 181', 'Item Number: 182'];
  for (const [i, caption] of dataset.entries()) await wa.evaluate(([c, s]) => window.addRow(c, s), [caption, 10 + i]);
  await wa.evaluate(() => window.addRow('العدد 26', 99)); // no SKU → review
  await wa.evaluate(() => window.addRow('مرحبا', null)); // text only

  const files = await waitUntil(async () => {
    const f = await opfsFiles(dash);
    return Object.keys(f).length >= 4 ? f : null;
  }, 30_000, 'files written');
  assert(JSON.stringify(Object.keys(files).sort()) === JSON.stringify(['179.jpg', '180.jpg', '181.jpg', '182.jpg']), `saved exactly ${Object.keys(files).sort().join(', ')}`);
  assert(Object.values(files).every((size) => size > 1000), 'saved files are full images (not empty)');
  st = await engineState(dash);
  assert(st.stats.saved === 4 && st.stats.missingSku === 1, `stats: saved=${st.stats.saved} missingSku=${st.stats.missingSku}`);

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
  assert(st.stats.saved === 5, `progress kept after restart (saved=${st.stats.saved})`);
  const wa2 = await ctx.newPage();
  await wa2.goto('https://web.whatsapp.com/');
  await wa2.waitForFunction(() => document.title === 'WhatsApp ready');
  await waitUntil(async () => (await engineState(dash2)).wa.state === 'connected', 90_000, 'reconnected');
  // The same dataset is rendered again by WhatsApp after reload – must not be re-saved.
  for (const [i, caption] of dataset.entries()) await wa2.evaluate(([c, s]) => window.addRow(c, s), [caption, 10 + i]);
  await wa2.evaluate(() => window.addRow('SKU 183', 77));
  await waitUntil(async () => (await opfsFiles(dash2))['183.jpg'], 30_000, '183 saved');
  await new Promise((r) => setTimeout(r, 2000));
  const final = await opfsFiles(dash2);
  st = await engineState(dash2);
  assert(
    JSON.stringify(Object.keys(final).sort()) === JSON.stringify(['150.jpg', '179.jpg', '180.jpg', '181.jpg', '182.jpg', '183.jpg']),
    `after restart: ${Object.keys(final).sort().join(', ')} (no "179 (1).jpg", no re-download)`,
  );
  log('final stats', JSON.stringify(st.stats));
  await ctx.close();
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  rmSync(profile, { recursive: true, force: true });
}
writeFileSync(join(shots, 'e2e-result.txt'), failed ? 'FAILED\n' : 'PASSED\n');
log(failed ? 'E2E FAILED' : 'E2E PASSED');
process.exit(failed ? 1 : 0);
