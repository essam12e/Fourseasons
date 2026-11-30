// Renders public/icons/icon-*.png from the SVG logo using the local Chromium.
import { loadPlaywright } from './playwright.mjs';
const { chromium } = loadPlaywright();
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect width="64" height="64" rx="16" fill="#0f7a5c"/>
<path d="M16 24 32 16l16 8v18L32 50 16 42z" fill="none" stroke="#fff" stroke-width="3.5" stroke-linejoin="round"/>
<path d="M16 24l16 8 16-8M32 32v18" fill="none" stroke="#fff" stroke-width="3.5" stroke-linejoin="round"/>
<circle cx="47" cy="47" r="10" fill="#25d366" stroke="#fff" stroke-width="3"/>
<path d="m42.5 47 3 3 6-6" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
mkdirSync(resolve(root, 'public/icons'), { recursive: true });
const browser = await chromium.launch();
for (const size of [16, 32, 48, 128]) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: resolve(root, `public/icons/icon-${size}.png`), omitBackground: true });
  await page.close();
}
await browser.close();
console.log('icons written');
