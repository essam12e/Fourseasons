/**
 * Full backup / restore of everything the extension knows.
 *
 * Chrome deletes an extension's storage when the extension is REMOVED. The
 * backup therefore lives outside Chrome, in the folder the user selected
 * (sub-folder "نسخ احتياطية - حافظ المخزون"), refreshed automatically after
 * every change. After reinstalling, the user selects the same folder and
 * everything is restored from the last operation: processed messages (so
 * nothing is downloaded or counted twice), the inventory table with pictures,
 * alerts, checkpoints, the imported Excel original, settings and the log.
 *
 * Format: a zip with data.json + binary parts (thumbnails, workbook, vectors).
 */
import JSZip from 'jszip';
import type { Repository } from './database/db';
import { KV_BACKUP_DOWNLOAD, KV_BACKUP_UPLOAD, KV_DIR_HANDLE, KV_INV_UPLOAD_IMAGE, KV_INV_DOWNLOAD, KV_INV_IMPORT, KV_WEB_SEARCH_IMAGE } from './database/keys';
import type { Settings } from '../types';

export const BACKUP_FORMAT = 'whatsapp-inventory-saver-backup';
export const BACKUP_VERSION = 1;
export const BACKUP_DIR = 'نسخ احتياطية - حافظ المخزون';
export const BACKUP_LATEST = 'آخر نسخة احتياطية.wisbackup';
const DAILY_KEEP = 7;

/** Stores copied as-is (key path stores). */
const STORES = ['tasks', 'files', 'conflicts', 'checkpoints', 'logs', 'invRows', 'invAlerts', 'invImages', 'catalog'] as const;
/** kv entries that are temporary or cannot be serialised (the folder handle itself). */
const KV_SKIP = new Set<string>([KV_DIR_HANDLE, KV_INV_IMPORT, KV_INV_DOWNLOAD, KV_WEB_SEARCH_IMAGE, KV_BACKUP_UPLOAD, KV_BACKUP_DOWNLOAD, KV_INV_UPLOAD_IMAGE]);

export interface BackupInfo {
  createdAt: number;
  appVersion: string;
  counts: { tasks: number; saved: number; inventoryRows: number; alerts: number; pictures: number };
}

interface BackupData extends BackupInfo {
  format: typeof BACKUP_FORMAT;
  version: number;
  settings: Settings | null;
  stores: Record<string, unknown[]>;
  kv: [string, unknown][];
}

// ---------- binary-aware JSON encoding ----------
function encode(value: unknown, bins: Uint8Array[]): unknown {
  if (value instanceof ArrayBuffer) {
    bins.push(new Uint8Array(value.slice(0)));
    return { $bin: bins.length - 1 };
  }
  if (ArrayBuffer.isView(value)) {
    const v = value as ArrayBufferView;
    bins.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice());
    return { $bin: bins.length - 1, $view: v.constructor.name };
  }
  if (Array.isArray(value)) {
    if (value.length >= 64 && value.every((n) => typeof n === 'number')) {
      const f = Float32Array.from(value as number[]);
      bins.push(new Uint8Array(f.buffer));
      return { $f32: bins.length - 1 };
    }
    return value.map((v) => encode(v, bins));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = encode(v, bins);
    return out;
  }
  return value;
}

function decode(value: unknown, bins: Uint8Array[]): unknown {
  if (Array.isArray(value)) return value.map((v) => decode(v, bins));
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (typeof o.$bin === 'number') {
      const b = bins[o.$bin]!;
      const buf = b.slice().buffer;
      return o.$view === 'Uint8Array' ? new Uint8Array(buf) : buf;
    }
    if (typeof o.$f32 === 'number') {
      const b = bins[o.$f32]!.slice();
      return Array.from(new Float32Array(b.buffer, 0, b.byteLength / 4));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) out[k] = decode(v, bins);
    return out;
  }
  return value;
}

// ---------- create / read / restore ----------
export async function createBackup(repo: Repository, settings: Settings | null, appVersion: string, now = Date.now()): Promise<{ bytes: Uint8Array; info: BackupInfo }> {
  const db = repo.db;
  const stores: Record<string, unknown[]> = {};
  for (const s of STORES) stores[s] = await db.getAll(s);
  const keys = (await db.getAllKeys('kv')) as string[];
  const kv: [string, unknown][] = [];
  for (const k of keys) if (!KV_SKIP.has(k)) kv.push([k, await db.get('kv', k)]);

  const tasks = stores.tasks as { status?: string }[];
  const info: BackupInfo = {
    createdAt: now,
    appVersion,
    counts: {
      tasks: tasks.length,
      saved: tasks.filter((t) => t.status === 'completed').length,
      inventoryRows: stores.invRows!.length,
      alerts: (stores.invAlerts as { status?: string }[]).filter((a) => a.status === 'open').length,
      pictures: stores.invImages!.length,
    },
  };
  const bins: Uint8Array[] = [];
  const data: BackupData = { format: BACKUP_FORMAT, version: BACKUP_VERSION, ...info, settings, stores, kv };
  const encoded = encode(data, bins);
  const zip = new JSZip();
  zip.file('data.json', JSON.stringify(encoded), { createFolders: false });
  bins.forEach((b, i) => zip.file(`bin/${i}`, b, { createFolders: false, binary: true }));
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 4 } });
  return { bytes, info };
}

async function readData(bytes: Uint8Array | ArrayBuffer): Promise<BackupData> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('backup_invalid');
  }
  const json = await zip.file('data.json')?.async('string');
  if (!json) throw new Error('backup_invalid');
  const raw = JSON.parse(json) as Record<string, unknown>;
  if (raw.format !== BACKUP_FORMAT) throw new Error('backup_invalid');
  if (Number(raw.version) > BACKUP_VERSION) throw new Error('backup_newer_version');
  const binNames = Object.keys(zip.files).filter((n) => n.startsWith('bin/'));
  const bins: Uint8Array[] = [];
  for (const n of binNames) bins[Number(n.slice(4))] = await zip.file(n)!.async('uint8array');
  return decode(raw, bins) as BackupData;
}

export async function readBackupInfo(bytes: Uint8Array | ArrayBuffer): Promise<BackupInfo> {
  const d = await readData(bytes);
  return { createdAt: d.createdAt, appVersion: d.appVersion, counts: d.counts };
}

/** Replace the extension's data with the backup (the selected folder handle is kept). */
export async function restoreBackup(repo: Repository, bytes: Uint8Array | ArrayBuffer): Promise<{ settings: Settings | null; info: BackupInfo }> {
  const d = await readData(bytes);
  const db = repo.db;
  const dirHandle = await db.get('kv', KV_DIR_HANDLE);
  const names = [...STORES, 'kv'] as const;
  const tx = db.transaction(names as unknown as (typeof STORES[number] | 'kv')[], 'readwrite');
  for (const s of names) await tx.objectStore(s).clear();
  for (const s of STORES) {
    const store = tx.objectStore(s);
    for (const v of d.stores[s] ?? []) await store.put(v as never);
  }
  const kvStore = tx.objectStore('kv');
  for (const [k, v] of d.kv) await kvStore.put(v, k);
  if (dirHandle !== undefined) await kvStore.put(dirHandle, KV_DIR_HANDLE);
  await tx.done;
  return { settings: d.settings, info: { createdAt: d.createdAt, appVersion: d.appVersion, counts: d.counts } };
}

export function isEmptyInstall(counts: { tasks: number; rows: number }): boolean {
  return counts.tasks === 0 && counts.rows === 0;
}

export function dailyBackupName(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `نسخة ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.wisbackup`;
}

export function dailyNamesToDelete(names: string[]): string[] {
  const daily = names.filter((n) => /^نسخة \d{4}-\d{2}-\d{2}\.wisbackup$/.test(n)).sort();
  return daily.slice(0, Math.max(0, daily.length - DAILY_KEEP));
}
