// Real-Chromium smoke test: loads dist/ (npm run build first), fakes WhatsApp Web,
// checks pictures are saved straight into the folder and shown in the gallery.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright } from './playwright.mjs';

const { chromium } = loadPlaywright();
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const shots = resolve(root, 'test-results');
mkdirSync(shots, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'wis-e2e-'));
const CHAT = '966500000000@c.us';
const page = `<!doctype html><html><head><meta charset="utf-8"><title>WhatsApp</title>
<style>#main{height:400px;display:flex;flex-direction:column}#scroller{overflow-y:auto;flex:1}.row{min-height:120px}</style></head>
<body><div id="pane-side">chats</div><div id="main"><header><span dir="auto" title="جرد">جرد</span></header><div id="scroller"></div></div>
<script>
async function jpeg(seed){const c=document.createElement('canvas');c.width=320;c.height=200;const g=c.getContext('2d');g.fillStyle='hsl('+(seed*47%360)+',70%,50%)';g.fillRect(0,0,320,200);return new Promise(r=>c.toBlob(r,'image/jpeg',0.9));}
window.addRow=async(caption,seed)=>{const m=document.createElement('div');m.setAttribute('data-id','false_${CHAT}_IMG'+seed);const i=document.createElement('img');i.src=URL.createObjectURL(await jpeg(seed));m.appendChild(i);const s=document.createElement('span');s.className='selectable-text';s.textContent=caption;m.appendChild(s);const r=document.createElement('div');r.className='row';r.appendChild(m);document.getElementById('scroller').appendChild(r);};
window.addRowLate=async(caption,seed)=>{const m=document.createElement('div');m.setAttribute('data-id','false_${CHAT}_IMG'+seed);const s=document.createElement('span');s.className='selectable-text';s.textContent=caption;m.appendChild(s);const r=document.createElement('div');r.className='row';r.appendChild(m);document.getElementById('scroller').appendChild(r);const blob=await jpeg(seed);setTimeout(()=>{const i=document.createElement('img');i.src=URL.createObjectURL(blob);m.insertBefore(i,s);},1500);};
window.addEventListener('load',()=>{const m=document.createElement('div');m.setAttribute('data-id','false_${CHAT}_TXT0');m.textContent='صباح الخير';document.getElementById('scroller').appendChild(m);document.title='WhatsApp ready';});
</script></body></html>`;
let failed = false;
const ok = (c, m) => (c ? console.log('[e2e] ✓', m) : ((failed = true), console.error('[e2e] ✗', m)));
const ctx = await chromium.launchPersistentContext(profile, { headless: true, channel: 'chromium', args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`] });
try {
  await ctx.route('https://web.whatsapp.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: page }));
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  const dash = await ctx.newPage();
  await dash.goto(`chrome-extension://${id}/src/dashboard/index.html`);
  await dash.waitForSelector('text=حافظ صور المخزون من واتساب');
  const cmd = (command) => dash.evaluate(async (c) => { await chrome.runtime.sendMessage({ kind: 'sw.ensureEngine' }); return chrome.runtime.sendMessage({ kind: 'ui.command', command: c }); }, command);
  await dash.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('inventory', { create: true });
    const db = await new Promise((r) => { const q = indexedDB.open('whatsapp-inventory-saver'); q.onsuccess = () => r(q.result); });
    await new Promise((r) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(dir, 'dirHandle'); tx.oncomplete = r; });
  });
  await cmd({ type: 'folderChanged' });
  // No «بدء» press: monitoring must already be on.
  ok((await cmd({ type: 'getState' })).data.monitoring === 'running', 'monitoring is on without pressing start');
  const tabs = await dash.$$eval('nav.tabs .tab', (b) => b.map((x) => x.textContent));
  ok(!tabs.some((t) => t.includes('Excel') || t.includes('الجرد')), `no Excel / inventory tabs (${tabs.join(' | ')})`);
  const wa = await ctx.newPage();
  await wa.goto('https://web.whatsapp.com/');
  await wa.waitForFunction(() => document.title === 'WhatsApp ready');
  console.log('[e2e] waiting for WhatsApp connection (~45 s)…');
  for (let i = 0; i < 120; i++) {
    const s = (await cmd({ type: 'getState' })).data;
    if (s.wa.state === 'connected' && s.wa.activeChat) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  await wa.evaluate(() => window.addRow('رقم الصنف 7392-205-2 العدد 6', 1));
  await wa.evaluate(() => window.addRow('رقم الصنف 7095 -1 العدد 5', 2));
  await wa.evaluate(() => window.addRow('رقم الصنف 4040', 3)); // no count → saved anyway
  await wa.evaluate(() => window.addRow('7368-70', 6)); // only a number → manual review
  await wa.evaluate(() => window.addRow('صورة عشوائية', 4));
  // WhatsApp shows the row first and the picture a moment later (the new-message moment has no image yet).
  await wa.evaluate(() => window.addRowLate('رقم الصنف 8080 العدد 2', 5));
  const list = async () => dash.evaluate(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('inventory'); const n = []; for await (const [k, h] of d.entries()) if (h.kind === 'file') n.push(k); return n.sort(); });
  let files = [];
  for (let i = 0; i < 40 && files.length < 4; i++) { files = await list(); await new Promise((r) => setTimeout(r, 500)); }
  await new Promise((r) => setTimeout(r, 2000));
  files = await list();
  ok(JSON.stringify(files) === JSON.stringify(['4040.jpg', '7095-1.jpg', '7392-205-2.jpg', '8080.jpg']), `saved pictures with a SKU (count optional), no Excel file (${files.join(', ')})`);
  const st = (await cmd({ type: 'getState' })).data;
  ok(st.stats.saved === 4 && st.stats.missingSku === 1, `stats saved=${st.stats.saved} review=${st.stats.missingSku}`);
  // Review shows the number from the caption ready to save with one click.
  await dash.reload();
  await dash.click('nav.tabs .tab:has-text("مراجعة يدوية")');
  await dash.waitForSelector('.list .item input.sku');
  ok((await dash.inputValue('.list .item input.sku')) === '7368-70', 'review suggests the number from the caption');
  ok((await dash.$$('.list .item input.sku')).length === 1, 'no count field needed');
  await dash.click('.list .item button.primary');
  for (let i = 0; i < 20 && !(await list()).includes('7368-70.jpg'); i++) await new Promise((r) => setTimeout(r, 500));
  ok((await list()).includes('7368-70.jpg'), 'one click saves 7368-70.jpg');

  const manifest = await dash.evaluate(() => chrome.runtime.getManifest());
  ok(!manifest.permissions.includes('scripting') && !manifest.optional_host_permissions, `no extra permissions (${manifest.permissions.join(', ')})`);

  // ---- gallery: saved pictures with a "new" marker + search ----
  await dash.setViewportSize({ width: 1100, height: 900 });
  await dash.reload();
  await dash.waitForSelector('.gallery figure');
  const tabsNow = await dash.$$eval('nav.tabs .tab', (b) => b.map((x) => x.textContent));
  ok(tabsNow[0].startsWith('الصور المحفوظة') && tabsNow[0].includes('5'), `gallery is the first tab with 5 new (${tabsNow[0]})`);
  const cards = () => dash.$$eval('.gallery figure', (f) => f.map((x) => [x.dataset.file, x.classList.contains('is-new'), !!x.querySelector('.new-badge')]));
  ok(JSON.stringify((await cards()).sort()) === JSON.stringify([['4040.jpg', true, true], ['7095-1.jpg', true, true], ['7368-70.jpg', true, true], ['7392-205-2.jpg', true, true], ['8080.jpg', true, true]]), `all saved pictures shown with «جديد» (${JSON.stringify(await cards())})`);
  await dash.waitForFunction(() => [...document.querySelectorAll('.gallery img')].every((i) => i.complete && i.naturalWidth > 0));
  await dash.screenshot({ path: join(shots, 'gallery.png') });
  await dash.fill('.gallery-tools input[type=search]', '٧٠٩٥ -١');
  ok(JSON.stringify((await cards()).map((c) => c[0])) === '["7095-1.jpg"]', 'search with Arabic digits finds 7095-1');
  await dash.fill('.gallery-tools input[type=search]', 'xyz');
  ok((await cards()).length === 0 && (await dash.isVisible('text=لا توجد صور مطابقة للبحث.')), 'search with no match');
  await dash.fill('.gallery-tools input[type=search]', '');
  await dash.click('.gallery figure[data-file="7392-205-2.jpg"] .thumb');
  await dash.waitForSelector('.viewer img');
  const viewerText = await dash.textContent('.viewer');
  ok(viewerText.includes('7392-205-2') && viewerText.includes('العدد 6'), 'viewer shows the picture with SKU and message text');
  await dash.screenshot({ path: join(shots, 'viewer.png') });
  await dash.keyboard.press('Escape');
  await dash.waitForFunction(() => !document.querySelector('.gallery figure[data-file="7392-205-2.jpg"].is-new'));
  ok(true, 'opened picture is no longer marked new');
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${id}/src/popup/index.html`);
  await popup.waitForSelector('.banner.new-images');
  const popupText = (await popup.textContent('.banner.new-images')).replace(/[\u2066-\u2069]/g, '');
  ok(popupText.includes('صور جديدة محفوظة: 4'), `popup new count (${popupText})`);
  await popup.screenshot({ path: join(shots, 'popup.png') });
  await popup.close();
  await dash.click('text=تعليم الكل كمُشاهَد');
  await dash.waitForFunction(() => document.querySelectorAll('.gallery figure.is-new').length === 0);
  ok(true, 'mark all as seen clears the markers');
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await ctx.close();
  rmSync(profile, { recursive: true, force: true });
}
console.log(failed ? '[e2e] FAILED' : '[e2e] PASSED');
process.exit(failed ? 1 : 0);
