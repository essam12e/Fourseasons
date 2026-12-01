/**
 * Automatic backups into the selected folder, refreshed after every change
 * (debounced), plus a daily copy (last 7 kept). Detects a backup after a
 * reinstall and restores it on request.
 */
import type { Repository } from '../storage/database/db';
import { writeVerified, readFileBytes, type DirectoryHandleLike } from '../storage/filesystem/folder';
import {
  BACKUP_DIR,
  BACKUP_LATEST,
  createBackup,
  dailyBackupName,
  dailyNamesToDelete,
  readBackupInfo,
  restoreBackup,
  type BackupInfo,
} from '../storage/backup';
import type { Settings } from '../types';
import { sha256Hex } from '../utils/bytes';
import { errorMessage } from '../utils/logger';

export interface BackupState {
  lastAt?: number;
  lastSize?: number;
  writing?: boolean;
  error?: string;
  /** A backup found in the folder while this install is empty (after a reinstall). */
  available?: BackupInfo;
}

export interface BackupDeps {
  repo: Repository;
  getDirectory(): DirectoryHandleLike | null;
  settings(): Settings;
  appVersion: string;
  now(): number;
  onChange(): void;
  log(level: 'info' | 'success' | 'warning' | 'error', code: string, params: Record<string, string | number>): Promise<void>;
  delayMs?: number;
}

export class BackupService {
  readonly state: BackupState = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private firstPendingAt = 0;
  private running: Promise<unknown> | null = null;
  private lastDailyAt = 0;

  constructor(private readonly deps: BackupDeps) {}

  private async backupDir(create: boolean): Promise<DirectoryHandleLike | null> {
    const dir = this.deps.getDirectory();
    if (!dir?.getDirectoryHandle) return null;
    try {
      return await dir.getDirectoryHandle(BACKUP_DIR, { create });
    } catch {
      return null;
    }
  }

  private async isEmptyInstall(): Promise<boolean> {
    const db = this.deps.repo.db;
    return (await db.count('tasks')) === 0 && (await db.count('invRows')) === 0;
  }

  /** Call after any data change: writes ~15 s after the last change (at most 60 s late). */
  schedule(): void {
    const delay = this.deps.delayMs ?? 15_000;
    const now = this.deps.now();
    if (!this.firstPendingAt) this.firstPendingAt = now;
    if (this.timer) clearTimeout(this.timer);
    const wait = Math.max(0, Math.min(delay, this.firstPendingAt + delay * 4 - now));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.firstPendingAt = 0;
      void this.writeNow(false);
    }, wait);
  }

  /** Write the backup now. Never overwrites a found backup with an empty install. */
  async writeNow(manual: boolean): Promise<BackupInfo | null> {
    if (this.running) await this.running.catch(() => undefined);
    const job = (async () => {
      if (this.state.available) return null; // waiting for the user's restore decision
      if (await this.isEmptyInstall()) return null;
      const sub = await this.backupDir(true);
      if (!sub) {
        if (manual) throw new Error('folder_unavailable');
        return null;
      }
      this.state.writing = true;
      this.deps.onChange();
      try {
        const { bytes, info } = await createBackup(this.deps.repo, this.deps.settings(), this.deps.appVersion, this.deps.now());
        const hash = await sha256Hex(bytes);
        await writeVerified(sub, BACKUP_LATEST, bytes, hash, { allowOverwrite: true });
        // One copy per day, refreshed at most hourly; keep the last 7 days.
        if (this.deps.now() - this.lastDailyAt > 3_600_000 || manual) {
          await writeVerified(sub, dailyBackupName(this.deps.now()), bytes, hash, { allowOverwrite: true });
          this.lastDailyAt = this.deps.now();
          const names: string[] = [];
          for await (const e of sub.values()) if (e.kind === 'file') names.push(e.name);
          for (const n of dailyNamesToDelete(names)) await sub.removeEntry(n).catch(() => undefined);
        }
        this.state.lastAt = info.createdAt;
        this.state.lastSize = bytes.length;
        this.state.error = undefined;
        if (manual) await this.deps.log('success', 'backup.saved', { size: Math.round(bytes.length / 1024) });
        return info;
      } catch (e) {
        this.state.error = errorMessage(e);
        await this.deps.log('error', 'backup.failed', { error: this.state.error });
        if (manual) throw e;
        return null;
      } finally {
        this.state.writing = false;
        this.deps.onChange();
      }
    })();
    this.running = job;
    return job;
  }

  /** After a (re)install: if this install is empty and the folder has a backup, offer it. */
  async detect(): Promise<void> {
    if (!(await this.isEmptyInstall())) {
      this.state.available = undefined;
      return;
    }
    const sub = await this.backupDir(false);
    const bytes = sub ? await readFileBytes(sub, BACKUP_LATEST).catch(() => null) : null;
    if (!bytes) return;
    try {
      this.state.available = await readBackupInfo(bytes);
      await this.deps.log('info', 'backup.found.log', { date: new Date(this.state.available.createdAt).toLocaleString() });
    } catch {
      this.state.available = undefined;
    }
    this.deps.onChange();
  }

  dismiss(): void {
    this.state.available = undefined;
    this.deps.onChange();
  }

  async build(): Promise<{ bytes: Uint8Array; info: BackupInfo }> {
    return createBackup(this.deps.repo, this.deps.settings(), this.deps.appVersion, this.deps.now());
  }

  /** Restore from the folder backup (no bytes) or from an uploaded backup file. */
  async restore(bytes?: Uint8Array | ArrayBuffer): Promise<{ settings: Settings | null; info: BackupInfo }> {
    let data = bytes;
    if (!data) {
      const sub = await this.backupDir(false);
      data = (sub ? await readFileBytes(sub, BACKUP_LATEST) : null) ?? undefined;
      if (!data) throw new Error('backup_not_found');
    }
    const res = await restoreBackup(this.deps.repo, data);
    this.state.available = undefined;
    this.state.lastAt = res.info.createdAt;
    return res;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
