// Real-Chromium smoke test of the BASIC edition (build with WIS_EDITION=basic first).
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
const profile = mkdtempSync(join(tmpdir(), 'wis-basic-'));
const CHAT = '966500000000@c.us';
const page = `<!doctype html><html><head><meta charset="utf-8"><title>WhatsApp</title>
<style>#main{height:400px;display:flex;flex-direction:column}#scroller{overflow-y:auto;flex:1}.row{min-height:120px}</style></head>
<body><div id="pane-side">chats</div><div id="main"><header><span dir="auto" title="جرد">جرد</span></header><div id="scroller"></div></div>
<script>
async function jpeg(seed){const c=document.createElement('canvas');c.width=320;c.height=200;const g=c.getContext('2d');g.fillStyle='hsl('+(seed*47%360)+',70%,50%)';g.fillRect(0,0,320,200);return new Promise(r=>c.toBlob(r,'image/jpeg',0.9));}
window.addRow=async(caption,seed)=>{const m=document.createElement('div');m.setAttribute('data-id','false_${CHAT}_IMG'+seed);const i=document.createElement('img');i.src=URL.createObjectURL(await jpeg(seed));m.appendChild(i);const s=document.createElement('span');s.className='selectable-text';s.textContent=caption;m.appendChild(s);const r=document.createElement('div');r.className='row';r.appendChild(m);document.getElementById('scroller').appendChild(r);};
window.addEventListener('load',()=>{const m=document.createElement('div');m.setAttribute('data-id','false_${CHAT}_TXT0');m.textContent='صباح الخير';document.getElementById('scroller').appendChild(m);document.title='WhatsApp ready';});
</script></body></html>`;
let failed = false;
const ok = (c, m) => (c ? console.log('[basic] ✓', m) : ((failed = true), console.error('[basic] ✗', m)));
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
  await cmd({ type: 'start' });
  const tabs = await dash.$$eval('nav.tabs .tab', (b) => b.map((x) => x.textContent));
  ok(!tabs.some((t) => t.includes('Excel') || t.includes('الجرد')), `no Excel / inventory tabs (${tabs.join(' | ')})`);
  const wa = await ctx.newPage();
  await wa.goto('https://web.whatsapp.com/');
  await wa.waitForFunction(() => document.title === 'WhatsApp ready');
  console.log('[basic] waiting for WhatsApp connection (~45 s)…');
  for (let i = 0; i < 120; i++) {
    const s = (await cmd({ type: 'getState' })).data;
    if (s.wa.state === 'connected' && s.wa.activeChat) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  await wa.evaluate(() => window.addRow('رقم الصنف 7392-205-2 العدد 6', 1));
  await wa.evaluate(() => window.addRow('رقم الصنف 7095 -1 العدد 5', 2));
  await wa.evaluate(() => window.addRow('رقم الصنف 4040', 3));
  await wa.evaluate(() => window.addRow('صورة عشوائية', 4));
  const list = async () => dash.evaluate(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('inventory'); const n = []; for await (const [k, h] of d.entries()) if (h.kind === 'file') n.push(k); return n.sort(); });
  let files = [];
  for (let i = 0; i < 40 && files.length < 2; i++) { files = await list(); await new Promise((r) => setTimeout(r, 500)); }
  await new Promise((r) => setTimeout(r, 2000));
  files = await list();
  ok(JSON.stringify(files) === JSON.stringify(['7095-1.jpg', '7392-205-2.jpg']), `saved only pictures with SKU + count, no Excel file (${files.join(', ')})`);
  const st = (await cmd({ type: 'getState' })).data;
  ok(st.stats.saved === 2 && st.stats.missingSku === 1, `stats saved=${st.stats.saved} review=${st.stats.missingSku}`);
  await dash.reload();
  await dash.waitForSelector('text=تم الحفظ بنجاح');
  await dash.screenshot({ path: join(shots, 'basic-dashboard.png'), fullPage: true });
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await ctx.close();
  rmSync(profile, { recursive: true, force: true });
}
console.log(failed ? '[basic] FAILED' : '[basic] PASSED');
process.exit(failed ? 1 : 0);
