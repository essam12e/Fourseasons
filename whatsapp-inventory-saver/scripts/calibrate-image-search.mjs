// Loads the built extension in Chromium, imports a real inventory workbook
// (REAL_XLSX) through the engine, lets MediaPipe embed every picture in the
// offscreen engine, then measures leave-one-out name accuracy of the image
// search on the user's own catalogue for several thresholds.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright } from './playwright.mjs';

const { chromium } = loadPlaywright();
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = process.env.REAL_XLSX;
if (!file) throw new Error('set REAL_XLSX');
const profile = mkdtempSync(join(tmpdir(), 'wis-cal-'));
const ctx = await chromium.launchPersistentContext(profile, {
  headless: true,
  channel: 'chromium',
  args: [`--disable-extensions-except=${resolve(root, 'dist')}`, `--load-extension=${resolve(root, 'dist')}`],
});
try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text()));
  await page.goto(`chrome-extension://${id}/src/dashboard/index.html`);
  const b64 = readFileSync(file).toString('base64');
  const t0 = Date.now();
  const res = await page.evaluate(
    async ([b64, name]) => {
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
      await chrome.runtime.sendMessage({ kind: 'sw.ensureEngine' });
      return chrome.runtime.sendMessage({ kind: 'ui.command', command: { type: 'invImport', fileName: name } });
    },
    [b64, basename(file)],
  );
  console.log('import:', JSON.stringify(res), `${Date.now() - t0} ms`);
  let st;
  for (let i = 0; i < 240; i++) {
    st = await page.evaluate(async () => (await chrome.runtime.sendMessage({ kind: 'ui.command', command: { type: 'getState' } })).data.inventory);
    if (st.imageSearch !== 'loading' && st.catalogSize > 0) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log('image search:', st.imageSearch, 'catalog:', st.catalogSize, `${Date.now() - t0} ms`);
  const stats = await page.evaluate(async () => {
    const db = await new Promise((r) => {
      const q = indexedDB.open('whatsapp-inventory-saver');
      q.onsuccess = () => r(q.result);
    });
    const all = await new Promise((r) => {
      const q = db.transaction('catalog').objectStore('catalog').getAll();
      q.onsuccess = () => r(q.result);
    });
    const items = all.filter((c) => c.name && c.vector.length);
    const cos = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
    const norm = (s) => s.replace(/[ةه]/g, 'ه').replace(/[أإآ]/g, 'ا').replace(/\s+/g, ' ').trim();
    const rows = [];
    for (const q of items) {
      const byName = new Map();
      for (const c of items) {
        if (c === q) continue;
        const s = cos(q.vector, c.vector);
        const n = norm(c.name);
        if (!byName.has(n) || s > byName.get(n)) byName.set(n, s);
      }
      const ranked = [...byName.entries()].sort((a, b) => b[1] - a[1]);
      const hasSame = byName.has(norm(q.name));
      rows.push({ correct: ranked[0]?.[0] === norm(q.name), score: ranked[0]?.[1] ?? 0, margin: (ranked[0]?.[1] ?? 0) - (ranked[1]?.[1] ?? 0), hasSame });
    }
    const out = {};
    for (const T of [0.6, 0.65, 0.7, 0.75, 0.78, 0.8, 0.85, 0.9]) {
      for (const M of [0, 0.03, 0.05]) {
        const acc = rows.filter((r) => r.score >= T && r.margin >= M);
        out[`T${T}_M${M}`] = { accepted: acc.length, correct: acc.filter((r) => r.correct).length, wrongWhenNoTwin: acc.filter((r) => !r.correct && !r.hasSame).length };
      }
    }
    return { items: items.length, withTwin: rows.filter((r) => r.hasSame).length, top1: rows.filter((r) => r.correct).length, out, dims: items[0]?.vector.length };
  });
  console.log(JSON.stringify(stats, null, 1));
} finally {
  await ctx.close();
  rmSync(profile, { recursive: true, force: true });
}
