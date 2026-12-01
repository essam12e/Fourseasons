/**
 * Persistent state (IndexedDB). Every state transition that matters for
 * correctness (task status, file records, checkpoints) goes through a single
 * readwrite transaction so a crash can never leave half-applied state.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  ChatCheckpoint,
  ConflictRecord,
  FileRecord,
  ImageTask,
  LogEntry,
  TaskStatus,
} from '../../types';
import { ACTIVE_STATUSES, isSettled } from '../../types';
import type { CatalogEntry, InvAlert, InvImage, InvRow } from '../../inventory/types';

export const DB_NAME = 'whatsapp-inventory-saver';
export const DB_VERSION = 2;
const MAX_LOGS = 500;

interface WisSchema extends DBSchema {
  tasks: {
    key: string;
    value: ImageTask;
    indexes: { 'by-status': TaskStatus; 'by-chat-ts': [string, number]; 'by-sku': string };
  };
  files: { key: string; value: FileRecord; indexes: { 'by-sku': string; 'by-hash': string } };
  conflicts: { key: string; value: ConflictRecord; indexes: { 'by-sku': string } };
  checkpoints: { key: string; value: ChatCheckpoint };
  logs: { key: number; value: LogEntry; indexes: { 'by-ts': number } };
  kv: { key: string; value: unknown };
  invRows: { key: number; value: InvRow; indexes: { 'by-sku': string; 'by-excel-row': number } };
  invAlerts: { key: number; value: InvAlert; indexes: { 'by-status': string; 'by-msg': string } };
  invImages: { key: string; value: InvImage };
  catalog: { key: string; value: CatalogEntry };
}

export type WisDB = IDBPDatabase<WisSchema>;

export async function openDatabase(name = DB_NAME): Promise<WisDB> {
  return openDB<WisSchema>(name, DB_VERSION, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        const tasks = db.createObjectStore('tasks', { keyPath: 'msgId' });
        tasks.createIndex('by-status', 'status');
        tasks.createIndex('by-chat-ts', ['chatId', 'timestamp']);
        tasks.createIndex('by-sku', 'sku');
        const files = db.createObjectStore('files', { keyPath: 'filename' });
        files.createIndex('by-sku', 'sku');
        files.createIndex('by-hash', 'hash');
        const conflicts = db.createObjectStore('conflicts', { keyPath: 'msgId' });
        conflicts.createIndex('by-sku', 'sku');
        db.createObjectStore('checkpoints', { keyPath: 'chatId' });
        const logs = db.createObjectStore('logs', { keyPath: 'id', autoIncrement: true });
        logs.createIndex('by-ts', 'ts');
        db.createObjectStore('kv');
      }
      if (oldVersion < 2) {
        // v2: inventory ledger (Excel), alerts, thumbnails and the image-search catalog.
        const rows = db.createObjectStore('invRows', { keyPath: 'id', autoIncrement: true });
        rows.createIndex('by-sku', 'skuKey');
        rows.createIndex('by-excel-row', 'excelRow');
        const alerts = db.createObjectStore('invAlerts', { keyPath: 'id', autoIncrement: true });
        alerts.createIndex('by-status', 'status');
        alerts.createIndex('by-msg', 'msgId');
        db.createObjectStore('invImages', { keyPath: 'key' });
        db.createObjectStore('catalog', { keyPath: 'key' });
      }
    },
    blocking() {
      // Another context upgraded the schema – nothing to do for v1.
    },
  });
}

/** Thin repository over the DB with transactional helpers. */
export class Repository {
  constructor(readonly db: WisDB) {}

  // ---------- key/value ----------
  getKv<T>(key: string): Promise<T | undefined> {
    return this.db.get('kv', key) as Promise<T | undefined>;
  }
  async setKv(key: string, value: unknown): Promise<void> {
    await this.db.put('kv', value, key);
  }
  async deleteKv(key: string): Promise<void> {
    await this.db.delete('kv', key);
  }

  // ---------- tasks ----------
  getTask(msgId: string): Promise<ImageTask | undefined> {
    return this.db.get('tasks', msgId);
  }

  /**
   * Insert a task only if no task exists for that message id.
   * Returns false when the message was already recorded (permanent de-dup).
   */
  async insertTaskIfAbsent(task: ImageTask): Promise<boolean> {
    const tx = this.db.transaction('tasks', 'readwrite');
    const existing = await tx.store.get(task.msgId);
    if (existing) {
      await tx.done;
      return false;
    }
    await tx.store.add(task);
    await tx.done;
    return true;
  }

  /** Atomic read-modify-write of a task. */
  async updateTask(msgId: string, patch: Partial<ImageTask> | ((t: ImageTask) => Partial<ImageTask>)): Promise<ImageTask | undefined> {
    const tx = this.db.transaction('tasks', 'readwrite');
    const current = await tx.store.get(msgId);
    if (!current) {
      await tx.done;
      return undefined;
    }
    const delta = typeof patch === 'function' ? patch(current) : patch;
    const next: ImageTask = { ...current, ...delta, updatedAt: Date.now() };
    await tx.store.put(next);
    await tx.done;
    return next;
  }

  getTasksByStatus(status: TaskStatus): Promise<ImageTask[]> {
    return this.db.getAllFromIndex('tasks', 'by-status', status);
  }

  async getActiveTasks(): Promise<ImageTask[]> {
    const lists = await Promise.all(ACTIVE_STATUSES.map((s) => this.getTasksByStatus(s)));
    return lists.flat();
  }

  getTasksForChat(chatId: string): Promise<ImageTask[]> {
    return this.db.getAllFromIndex('tasks', 'by-chat-ts', IDBKeyRange.bound([chatId, -Infinity], [chatId, Infinity]));
  }

  async countByStatus(): Promise<Record<TaskStatus, number>> {
    const statuses: TaskStatus[] = ['pending', 'downloading', 'writing', 'completed', 'duplicate', 'conflict', 'review', 'failed', 'dismissed', 'ignored'];
    const counts = await Promise.all(statuses.map((s) => this.db.countFromIndex('tasks', 'by-status', s)));
    return Object.fromEntries(statuses.map((s, i) => [s, counts[i]!])) as Record<TaskStatus, number>;
  }

  async listTasks(statuses: TaskStatus[], limit = 200): Promise<ImageTask[]> {
    const lists = await Promise.all(statuses.map((s) => this.getTasksByStatus(s)));
    return lists
      .flat()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }

  // ---------- files ----------
  getFile(filename: string): Promise<FileRecord | undefined> {
    return this.db.get('files', filename);
  }
  getFilesForSku(sku: string): Promise<FileRecord[]> {
    return this.db.getAllFromIndex('files', 'by-sku', sku);
  }
  async putFile(record: FileRecord): Promise<void> {
    await this.db.put('files', record);
  }
  async deleteFile(filename: string): Promise<void> {
    await this.db.delete('files', filename);
  }
  countFiles(): Promise<number> {
    return this.db.count('files');
  }

  /**
   * Commit a successfully written + verified file: file record and task
   * completion happen in ONE transaction.
   */
  async commitWrite(msgId: string, file: FileRecord, taskPatch: Partial<ImageTask>): Promise<void> {
    const tx = this.db.transaction(['tasks', 'files', 'conflicts'], 'readwrite');
    const task = await tx.objectStore('tasks').get(msgId);
    if (task) await tx.objectStore('tasks').put({ ...task, ...taskPatch, updatedAt: Date.now() });
    await tx.objectStore('files').put(file);
    await tx.objectStore('conflicts').delete(msgId);
    await tx.done;
  }

  // ---------- conflicts ----------
  async recordConflict(conflict: ConflictRecord, taskPatch: Partial<ImageTask>): Promise<void> {
    const tx = this.db.transaction(['tasks', 'conflicts'], 'readwrite');
    const task = await tx.objectStore('tasks').get(conflict.msgId);
    if (task) await tx.objectStore('tasks').put({ ...task, ...taskPatch, status: 'conflict', updatedAt: Date.now() });
    await tx.objectStore('conflicts').put(conflict);
    await tx.done;
  }
  getConflict(msgId: string): Promise<ConflictRecord | undefined> {
    return this.db.get('conflicts', msgId);
  }
  listConflicts(): Promise<ConflictRecord[]> {
    return this.db.getAll('conflicts');
  }
  async resolveConflictDiscard(msgId: string): Promise<void> {
    const tx = this.db.transaction(['tasks', 'conflicts'], 'readwrite');
    const task = await tx.objectStore('tasks').get(msgId);
    if (task) await tx.objectStore('tasks').put({ ...task, status: 'dismissed', updatedAt: Date.now() });
    await tx.objectStore('conflicts').delete(msgId);
    await tx.done;
  }

  // ---------- checkpoints ----------
  getCheckpoint(chatId: string): Promise<ChatCheckpoint | undefined> {
    return this.db.get('checkpoints', chatId);
  }
  listCheckpoints(): Promise<ChatCheckpoint[]> {
    return this.db.getAll('checkpoints');
  }
  async updateCheckpoint(chatId: string, init: () => ChatCheckpoint, patch: (c: ChatCheckpoint) => Partial<ChatCheckpoint>): Promise<ChatCheckpoint> {
    const tx = this.db.transaction('checkpoints', 'readwrite');
    const current = (await tx.store.get(chatId)) ?? init();
    const next: ChatCheckpoint = { ...current, ...patch(current), updatedAt: Date.now() };
    await tx.store.put(next);
    await tx.done;
    return next;
  }

  // ---------- logs ----------
  async addLog(entry: LogEntry): Promise<LogEntry> {
    const tx = this.db.transaction('logs', 'readwrite');
    const id = await tx.store.add(entry);
    const count = await tx.store.count();
    if (count > MAX_LOGS) {
      let cursor = await tx.store.openCursor();
      let toDelete = count - MAX_LOGS;
      while (cursor && toDelete > 0) {
        await cursor.delete();
        toDelete--;
        cursor = await cursor.continue();
      }
    }
    await tx.done;
    return { ...entry, id };
  }
  async recentLogs(limit = 200): Promise<LogEntry[]> {
    const out: LogEntry[] = [];
    let cursor = await this.db.transaction('logs').store.openCursor(null, 'prev');
    while (cursor && out.length < limit) {
      out.push(cursor.value);
      cursor = await cursor.continue();
    }
    return out;
  }
  async clearLogs(): Promise<void> {
    await this.db.clear('logs');
  }
}

export { isSettled };
