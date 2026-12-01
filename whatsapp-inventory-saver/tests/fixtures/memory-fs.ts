/**
 * In-memory implementation of the File System Access API subset used by the
 * extension (FileSystemDirectoryHandle / FileSystemFileHandle / writable),
 * including permission states and Chrome's swap-file semantics: data only
 * becomes visible on close(); abort() leaves the previous content intact.
 */
import type { DirectoryHandleLike, FileHandleLike, PermissionStateLike } from '../../src/storage/filesystem/folder';

function domError(name: string, message: string): Error {
  const e = new Error(message);
  e.name = name;
  return e;
}

export class MemoryDirectory implements DirectoryHandleLike {
  readonly kind = 'directory' as const;
  readonly files = new Map<string, Uint8Array>();
  readonly dirs = new Map<string, MemoryDirectory>();
  permission: PermissionStateLike = 'granted';
  /** Grant returned by requestPermission (simulates the user clicking "Allow"). */
  grantOnRequest: PermissionStateLike = 'granted';
  deleted = false;
  writes = 0;
  /** When set, the next write() throws (simulates a crash/IO error mid-write). */
  failNextWrite: Error | null = null;
  /** Files that cannot be written (e.g. open and locked in Excel). */
  readonly lockedFiles = new Map<string, Error>();

  constructor(readonly name = 'Inventory') {}

  private assertAccess(): void {
    if (this.deleted) throw domError('NotFoundError', 'directory was removed');
    if (this.permission !== 'granted') throw domError('NotAllowedError', 'permission denied');
  }

  async queryPermission(): Promise<PermissionStateLike> {
    return this.permission;
  }
  async requestPermission(): Promise<PermissionStateLike> {
    this.permission = this.grantOnRequest;
    return this.permission;
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike> {
    this.assertAccess();
    if (!this.files.has(name)) {
      if (!options?.create) throw domError('NotFoundError', `${name} not found`);
      this.files.set(name, new Uint8Array(0));
    }
    const dir = this;
    return {
      kind: 'file',
      name,
      async getFile() {
        dir.assertAccess();
        const data = dir.files.get(name);
        if (!data) throw domError('NotFoundError', `${name} not found`);
        return new Blob([data.slice()]);
      },
      async createWritable() {
        dir.assertAccess();
        let buffer: Uint8Array | null = null;
        return {
          async write(data: BufferSource | Blob) {
            dir.assertAccess();
            const lock = dir.lockedFiles.get(name);
            if (lock) throw lock;
            if (dir.failNextWrite) {
              const e = dir.failNextWrite;
              dir.failNextWrite = null;
              throw e;
            }
            const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : new Uint8Array(data as ArrayBuffer);
            buffer = bytes.slice();
          },
          async close() {
            dir.assertAccess();
            if (buffer) dir.files.set(name, buffer);
            dir.writes++;
          },
          async abort() {
            buffer = null;
          },
        };
      },
    };
  }

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<MemoryDirectory> {
    this.assertAccess();
    let d = this.dirs.get(name);
    if (!d) {
      if (!options?.create) throw domError('NotFoundError', `${name} not found`);
      d = new MemoryDirectory(name);
      this.dirs.set(name, d);
    }
    d.permission = this.permission;
    return d;
  }

  async removeEntry(name: string): Promise<void> {
    this.assertAccess();
    if (!this.files.delete(name)) throw domError('NotFoundError', `${name} not found`);
  }

  async *values(): AsyncIterable<{ kind: 'file'; name: string }> {
    this.assertAccess();
    for (const name of [...this.files.keys()]) yield { kind: 'file', name };
  }

  /** Files with real content (ignores 0-byte placeholders). */
  names(): string[] {
    return [...this.files.entries()].filter(([, v]) => v.length > 0).map(([k]) => k).sort();
  }
}
