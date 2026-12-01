// Full production build: pages + service worker, then classic-script bundles
// for the content scripts, then manifest / WA-JS vendor file.
import { build } from 'vite';
import { copyFile, mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');

await build({ root, configFile: resolve(root, 'vite.config.ts'), logLevel: 'warn' });

const scripts = {
  content: 'src/content/index.ts',
  'page-bridge': 'src/whatsapp/page/page-bridge.ts',
  'wpp-config': 'src/whatsapp/page/wpp-config.ts',
};
for (const [name, entry] of Object.entries(scripts)) {
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    build: {
      outDir: resolve(dist, 'scripts'),
      emptyOutDir: false,
      target: 'chrome116',
      minify: true,
      lib: { entry: resolve(root, entry), formats: ['iife'], name: `wis_${name.replace('-', '_')}`, fileName: () => `${name}.js` },
    },
  });
}

await mkdir(resolve(dist, 'vendor'), { recursive: true });
const waJs = resolve(root, 'node_modules/@wppconnect/wa-js/dist/wppconnect-wa.js');
await copyFile(waJs, resolve(dist, 'vendor/wppconnect-wa.js'));
await copyFile(resolve(root, 'node_modules/@wppconnect/wa-js/LICENSE'), resolve(dist, 'vendor/WA-JS-LICENSE.txt')).catch(() => undefined);

const basic = process.env.WIS_EDITION === 'basic';
// Local image search: MediaPipe Tasks Vision WebAssembly runtime + MobileNetV3 embedder model (full edition only).
if (!basic) {
await mkdir(resolve(dist, 'vendor/mediapipe/wasm'), { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  await copyFile(resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm', f), resolve(dist, 'vendor/mediapipe/wasm', f));
}
await mkdir(resolve(dist, 'models'), { recursive: true });
await copyFile(resolve(root, 'models/mobilenet_v3_large_embedder.tflite'), resolve(dist, 'models/mobilenet_v3_large_embedder.tflite'));
}

const manifest = JSON.parse(await readFile(resolve(root, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
manifest.version = pkg.version;
if (basic) {
  // Images only: no Google Lens permissions, no scripting.
  delete manifest.optional_host_permissions;
  manifest.permissions = manifest.permissions.filter((p) => p !== 'scripting');
  manifest.description = 'Saves WhatsApp Web product images under their SKU (e.g. 179.jpg) into a local folder. 100% local.';
}
await writeFile(resolve(dist, 'manifest.json'), JSON.stringify(manifest, null, 2));

// Sanity: every file referenced by the manifest must exist.
const refs = [
  manifest.background.service_worker,
  manifest.action.default_popup,
  ...Object.values(manifest.icons),
  ...manifest.content_scripts.flatMap((c) => c.js),
  'src/background/offscreen.html',
  'src/dashboard/index.html',
  ...(basic ? [] : ['vendor/mediapipe/wasm/vision_wasm_internal.wasm', 'models/mobilenet_v3_large_embedder.tflite']),
];
for (const ref of refs) await stat(resolve(dist, ref));
console.log(`✓ Extension built in ${dist}${basic ? ' (basic edition: images only)' : ''}`);
