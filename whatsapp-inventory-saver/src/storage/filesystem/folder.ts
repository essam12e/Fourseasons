/**
 * Folder management on top of the File System Access API.
 *
 * Only a minimal structural subset of FileSystemDirectoryHandle is used so the
 * same code runs against the real browser API and against the in-memory
 * implementation used by the automated tests.
 *
 * Rules enforced here:
 *  - never overwrite an existing file unless `allowOverwrite` is explicitly set
 *    (only the manual conflict-resolution path does that);
 *  - never invent alternative names ("179 (1).jpg", timestamps, random chars);
 *  - a write only counts once the file has been read back and its size and
 *    SHA-256 match the bytes we intended to write;
 *  - never fall back to the Downloads folder.
 */
import { sha256Hex } from '../../utils/bytes';
import { IMAGE_EXTENSIONS } from '../../utils/image';
import type { FolderState } from '../../types';

export type PermissionStateLike = 'granted' | 'denied' | 'prompt';

export interface FileHandleLike {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<Blob & { name?: string; lastModified?: number }>;
  createWritable(options?: { keepExistingData?: boolean }): Promise<{
    write(data: BufferSource | Blob): Promise<void>;
    close(): Promise<void>;
    abort?(reason?: unknown): Promise<void>;
  }>;
}

export interface DirectoryHandleLike {
  readonly kind: 'directory';
  readonly name: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
  getDirectoryHandle?(name: string, options?: { create?: boolean }): Promise<DirectoryHandleLike>;
  removeEntry(name: string): Promise<void>;
  queryPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionStateLike>;
  requestPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionStateLike>;
  values(): AsyncIterable<{ kind: 'file' | 'directory'; name: string }>;
}

export class FolderError extends Error {
  constructor(
    readonly code: 'not-selected' | 'permission' | 'inaccessible' | 'exists' | 'verify-failed' | 'write-failed',
    message: string,
  ) {
    super(message);
    this.name = 'FolderError';
  }
}

function isNotFound(e: unknown): boolean {
  return e instanceof Error && (e.name === 'NotFoundError' || /not.?found/i.test(e.message));
}
function isPermissionError(e: unknown): boolean {
  return e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
}

export async function queryFolderPermission(dir: DirectoryHandleLike): Promise<PermissionStateLike> {
  if (!dir.queryPermission) return 'granted';
  try {
    return await dir.queryPermission({ mode: 'readwrite' });
  } catch {
    return 'prompt';
  }
}

/** Must be called from a user gesture in a visible extension page. */
export async function requestFolderPermission(dir: DirectoryHandleLike): Promise<PermissionStateLike> {
  if (!dir.requestPermission) return 'granted';
  return dir.requestPermission({ mode: 'readwrite' });
}

/** Read-only health check (permission + the folder still exists). */
export async function checkFolder(dir: DirectoryHandleLike | null | undefined): Promise<FolderState> {
  if (!dir) return { status: 'not-selected' };
  const permission = await queryFolderPermission(dir);
  if (permission !== 'granted') return { status: 'permission-required', name: dir.name };
  try {
    // Touch the directory: throws NotFoundError if it was deleted or moved.
    const it = dir.values()[Symbol.asyncIterator]();
    await it.next();
    await it.return?.();
    return { status: 'granted', name: dir.name };
  } catch (e) {
    if (isPermissionError(e)) return { status: 'permission-required', name: dir.name };
    return { status: 'inaccessible', name: dir.name, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Full verification incl. a real write probe (used by the "Verify folder access" button). */
export async function verifyFolderWritable(dir: DirectoryHandleLike): Promise<FolderState> {
  const state = await checkFolder(dir);
  if (state.status !== 'granted') return state;
  const probe = `.wis-write-test-${Date.now()}.tmp`;
  try {
    const fh = await dir.getFileHandle(probe, { create: true });
    const w = await fh.createWritable();
    await w.write(new Uint8Array([1, 2, 3]));
    await w.close();
    const f = await fh.getFile();
    if (f.size !== 3) throw new Error('probe size mismatch');
    await dir.removeEntry(probe);
    return state;
  } catch (e) {
    try {
      await dir.removeEntry(probe);
    } catch {
      /* ignore */
    }
    if (isPermissionError(e)) return { status: 'permission-required', name: dir.name };
    return { status: 'inaccessible', name: dir.name, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function tryGetFile(dir: DirectoryHandleLike, name: string): Promise<FileHandleLike | null> {
  try {
    return await dir.getFileHandle(name, { create: false });
  } catch (e) {
    if (isNotFound(e) || (e instanceof Error && e.name === 'TypeMismatchError')) return null;
    if (isPermissionError(e)) throw new FolderError('permission', e instanceof Error ? e.message : 'permission');
    throw new FolderError('inaccessible', e instanceof Error ? e.message : String(e));
  }
}

export async function readFileBytes(dir: DirectoryHandleLike, name: string): Promise<Uint8Array | null> {
  const fh = await tryGetFile(dir, name);
  return fh ? new Uint8Array(await (await fh.getFile()).arrayBuffer()) : null;
}

export interface ExistingSkuFile {
  filename: string;
  size: number;
  hash: string;
}

/**
 * Look for an image already saved for this SKU under any image extension
 * (e.g. 179.jpg, 179.png). The file on disk is the source of truth.
 */
export async function findExistingSkuFiles(dir: DirectoryHandleLike, sku: string): Promise<ExistingSkuFile[]> {
  const found: ExistingSkuFile[] = [];
  for (const ext of IMAGE_EXTENSIONS) {
    for (const name of new Set([`${sku}.${ext}`, `${sku}.${ext.toUpperCase()}`])) {
      // On case-insensitive file systems 179.jpg and 179.JPG are the same file.
      if (found.some((f) => f.filename.toLowerCase() === name.toLowerCase())) continue;
      const fh = await tryGetFile(dir, name);
      if (!fh) continue;
      const file = await fh.getFile();
      // A 0-byte file is a leftover of an interrupted write (getFileHandle with
      // create:true creates it immediately) – not an image, so not a conflict.
      if (file.size === 0) continue;
      const bytes = new Uint8Array(await file.arrayBuffer());
      found.push({ filename: fh.name || name, size: file.size, hash: await sha256Hex(bytes) });
    }
  }
  return found;
}

export async function readFileHash(dir: DirectoryHandleLike, name: string): Promise<{ size: number; hash: string } | null> {
  const fh = await tryGetFile(dir, name);
  if (!fh) return null;
  const file = await fh.getFile();
  return { size: file.size, hash: await sha256Hex(new Uint8Array(await file.arrayBuffer())) };
}

/**
 * Write bytes under an exact file name, then read back and verify.
 * Chrome's createWritable() writes to a swap file and atomically replaces the
 * target on close(), so an interrupted write never leaves a partial file.
 */
export async function writeVerified(
  dir: DirectoryHandleLike,
  name: string,
  bytes: Uint8Array,
  expectedHash: string,
  options: { allowOverwrite?: boolean } = {},
): Promise<{ size: number }> {
  const existing = await tryGetFile(dir, name);
  const existedWithData = existing ? (await existing.getFile()).size > 0 : false;
  if (!options.allowOverwrite && existedWithData) {
    throw new FolderError('exists', `${name} already exists`);
  }
  const cleanup = async () => {
    // Remove the empty placeholder we created so a retry starts clean.
    if (existedWithData) return;
    try {
      const fh2 = await tryGetFile(dir, name);
      if (fh2 && (await fh2.getFile()).size === 0) await dir.removeEntry(name);
    } catch {
      /* best effort */
    }
  };
  let fh: FileHandleLike;
  try {
    fh = await dir.getFileHandle(name, { create: true });
  } catch (e) {
    if (isPermissionError(e)) throw new FolderError('permission', e instanceof Error ? e.message : 'permission');
    throw new FolderError('inaccessible', e instanceof Error ? e.message : String(e));
  }
  const writable = await fh.createWritable({ keepExistingData: false }).catch(async (e: unknown) => {
    await cleanup();
    if (isPermissionError(e)) throw new FolderError('permission', e instanceof Error ? e.message : 'permission');
    throw new FolderError('write-failed', e instanceof Error ? e.message : String(e));
  });
  try {
    await writable.write(bytes as Uint8Array<ArrayBuffer>);
    await writable.close();
  } catch (e) {
    await writable.abort?.(e).catch(() => undefined);
    await cleanup();
    if (isPermissionError(e)) throw new FolderError('permission', e instanceof Error ? e.message : 'permission');
    throw new FolderError('write-failed', e instanceof Error ? e.message : String(e));
  }
  const check = await readFileHash(dir, name);
  if (!check || check.size !== bytes.length || check.hash !== expectedHash) {
    if (!existedWithData && check && check.hash !== expectedHash) {
      await dir.removeEntry(name).catch(() => undefined); // never leave a corrupt file behind
    }
    throw new FolderError('verify-failed', `Verification failed for ${name}`);
  }
  return { size: check.size };
}

export interface FolderEntry {
  name: string;
  size: number;
  lastModified: number;
}

export async function listImageFiles(dir: DirectoryHandleLike, limit = 2000): Promise<FolderEntry[]> {
  const out: FolderEntry[] = [];
  for await (const entry of dir.values()) {
    if (entry.kind !== 'file') continue;
    const ext = entry.name.split('.').pop()?.toLowerCase() ?? '';
    if (!IMAGE_EXTENSIONS.includes(ext)) continue;
    const fh = await dir.getFileHandle(entry.name);
    const f = await fh.getFile();
    out.push({ name: entry.name, size: f.size, lastModified: f.lastModified ?? 0 });
    if (out.length >= limit) break;
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}
