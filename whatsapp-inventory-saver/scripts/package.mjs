// Zip dist/ into release/whatsapp-inventory-saver-<version>.zip (load-unpacked ready).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
mkdirSync(resolve(root, 'release'), { recursive: true });
const edition = process.env.WIS_EDITION === 'basic' ? '-basic' : '';
const out = resolve(root, 'release', `whatsapp-inventory-saver${edition}-v${version}.zip`);
rmSync(out, { force: true });
execFileSync('zip', ['-r', '-X', '-q', out, '.'], { cwd: resolve(root, 'dist'), stdio: 'inherit' });
console.log(`✓ ${out}`);
