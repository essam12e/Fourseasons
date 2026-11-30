// Resolve Playwright from the project or, if absent, from the global install
// (the pre-installed Chromium matches the global Playwright).
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';

export function loadPlaywright() {
  try {
    return createRequire(import.meta.url)('playwright');
  } catch {
    const globalRoot = execSync('npm root -g').toString().trim();
    return createRequire(resolve(globalRoot, 'noop.js'))('playwright');
  }
}
