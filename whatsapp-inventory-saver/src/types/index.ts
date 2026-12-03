/**
 * Shared, strictly-typed domain model for WhatsApp Inventory Saver.
 * Everything here is serialisable (structured-clone safe) so it can travel
 * over chrome.runtime ports and be stored in IndexedDB.
 */

export type Language = 'ar' | 'en';
export type MonitoringMode = 'active' | 'selected';
export type MonitoringState = 'running' | 'paused' | 'stopped';
export type AdapterKind = 'wajs' | 'dom' | 'none';

/** Connection state reported by the WhatsApp compatibility layer. */
export type WaConnectionState =
  | 'no-tab' // no WhatsApp Web tab is connected to the extension
  | 'loading' // page is loading / WhatsApp is initialising
  | 'qr' // not authenticated (QR code shown)
  | 'connected' // authenticated and the main UI is ready
  | 'disconnected'; // logged out / phone offline / socket lost

export interface ChatInfo {
  id: string;
  name: string;
  isGroup: boolean;
}

/** A WhatsApp message normalised by the compatibility layer. */
export interface WaMessage {
  /** Serialised WhatsApp message key, e.g. `false_123@c.us_3EB0…`. Unique per chat+message. */
  id: string;
  chatId: string;
  fromMe: boolean;
  /** Unix timestamp in seconds as reported by WhatsApp (0 if unknown). */
  timestamp: number;
  /** Raw WhatsApp message type (chat, image, document, sticker, …). */
  type: string;
  /** True for an image message or a document whose MIME type is an image. */
  isImage: boolean;
  mimetype?: string;
  /** The image's own caption. Never borrowed from neighbouring messages. */
  caption: string;
  /** SHA-256 of the decrypted media as hex, when WhatsApp exposes it (msg.filehash). */
  mediaHash?: string;
  /** Media size in bytes when known. */
  size?: number;
  /** Original file name (document messages only). */
  filename?: string;
  /** Monotonic ordering hint inside the chat when timestamps tie (DOM fallback). */
  order?: number;
}

export type SkuFailureReason = 'empty' | 'not_found' | 'ambiguous' | 'invalid' | 'no_qty' | 'qty_ambiguous';
export type SkuResult =
  | { ok: true; sku: string; label: string }
  | { ok: false; reason: SkuFailureReason; candidates: string[] };

/** Lifecycle of an image task. */
export type TaskStatus =
  | 'pending' // recorded, waiting for the queue
  | 'downloading'
  | 'writing' // bytes verified, file write in progress
  | 'completed' // file written AND verified on disk
  | 'duplicate' // identical image already saved for this SKU
  | 'conflict' // same SKU, different image – waiting for the user
  | 'review' // no / ambiguous SKU – waiting for the user
  | 'failed' // recoverable failure – can be retried
  | 'dismissed' // user decided to ignore it
  | 'ignored'; // random picture: caption has neither a SKU nor a count – never saved

export const SETTLED_STATUSES: readonly TaskStatus[] = [
  'completed',
  'duplicate',
  'conflict',
  'review',
  'failed',
  'dismissed',
  'ignored',
];
export const ACTIVE_STATUSES: readonly TaskStatus[] = ['pending', 'downloading', 'writing'];

export function isSettled(status: TaskStatus): boolean {
  return SETTLED_STATUSES.includes(status);
}

export type TaskOrigin = 'live' | 'catch-up' | 'history';

export interface ImageTask {
  /** WhatsApp message id – primary key (permanent de-duplication). */
  msgId: string;
  chatId: string;
  chatName?: string;
  timestamp: number;
  order?: number;
  caption: string;
  mimetype?: string;
  mediaHash?: string;
  mediaSize?: number;
  origin: TaskOrigin;
  status: TaskStatus;
  sku?: string;
  /** Set when the user typed the SKU by hand from the review queue. */
  manualSku?: boolean;
  /** Count typed by the user in the review queue (caption had none). */
  manualQty?: number;
  /** Monotonic ingestion sequence: keeps WhatsApp order for messages sent in the same second. */
  ingestSeq?: number;
  skuFailure?: SkuFailureReason;
  /** SHA-256 hex of the downloaded bytes. */
  hash?: string;
  filename?: string;
  size?: number;
  attempts: number;
  lastError?: string;
  errorCode?: string;
  createdAt: number;
  updatedAt: number;
  nextAttemptAt?: number;
}

/** One record per file this extension wrote (or adopted) in the folder. */
export interface FileRecord {
  /** File name, e.g. `179.jpg` – primary key. */
  filename: string;
  sku: string;
  hash: string;
  size: number;
  mime: string;
  msgId?: string;
  chatId?: string;
  savedAt: number;
  /** `written` – written by us; `adopted` – pre-existing file we hashed. */
  source: 'written' | 'adopted';
}

export interface ConflictRecord {
  msgId: string;
  sku: string;
  existingFilename: string;
  existingHash: string;
  newHash: string;
  newMime: string;
  newExt: string;
  newSize: number;
  /** The new image bytes are kept locally (IndexedDB) until the user resolves the conflict. */
  bytes: ArrayBuffer;
  createdAt: number;
}

export type ScanStatus = 'idle' | 'running' | 'paused' | 'done' | 'stopped' | 'error';

export interface ScanStats {
  messagesScanned: number;
  imagesDiscovered: number;
  imagesQueued: number;
  messagesSkipped: number;
  needsReview: number;
}

/** Durable per-chat checkpoint (resume engine). */
export interface ChatCheckpoint {
  chatId: string;
  chatName?: string;
  /** When monitoring of this chat started (seconds). Catch-up never goes earlier. */
  monitorSince: number;
  lastProcessedMsgId?: string;
  lastProcessedTs?: number;
  /** Newest message recorded for this chat (may be ahead of the checkpoint). */
  highWaterMsgId?: string;
  highWaterTs?: number;
  oldestScannedMsgId?: string;
  oldestScannedTs?: number;
  scanDirection: 'backward' | 'forward';
  scanStatus: ScanStatus;
  scanStats: ScanStats;
  updatedAt: number;
}

export type LogLevel = 'info' | 'success' | 'warning' | 'error';

export interface LogEntry {
  id?: number;
  ts: number;
  level: LogLevel;
  /** i18n key, e.g. `log.saved`. */
  code: string;
  params?: Record<string, string | number>;
}

export interface ScrollSettings {
  minBatch: number;
  maxBatch: number;
  delayMs: number;
  maxRetries: number;
}

export interface Settings {
  language: Language;
  mode: MonitoringMode;
  selectedChats: ChatInfo[];
  includeOwnMessages: boolean;
  acceptBareNumberCaption: boolean;
  /** Only save when the caption also has a count (العدد). Off: the SKU alone is enough. */
  requireQty: boolean;
  concurrency: number;
  maxAttempts: number;
  scroll: ScrollSettings;
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'ar',
  mode: 'active',
  selectedChats: [],
  includeOwnMessages: true,
  acceptBareNumberCaption: false,
  requireQty: false,
  concurrency: 2,
  maxAttempts: 5,
  scroll: { minBatch: 1, maxBatch: 6, delayMs: 900, maxRetries: 6 },
};

export type FolderStatus =
  | 'not-selected'
  | 'granted'
  | 'permission-required' // handle stored, needs a click to re-grant
  | 'inaccessible'; // folder deleted/moved or another error

export interface FolderState {
  status: FolderStatus;
  name?: string;
  error?: string;
}

export type PauseReason = 'user' | 'folder' | 'whatsapp' | 'stopped';

export interface Stats {
  discovered: number;
  saved: number;
  duplicates: number;
  failed: number;
  missingSku: number;
  conflicts: number;
  pending: number;
}

export interface EngineState {
  bootedAt: number;
  backup?: import('../background/backup-service').BackupState;
  monitoring: MonitoringState;
  pauseReasons: PauseReason[];
  wa: {
    state: WaConnectionState;
    adapter: AdapterKind;
    version?: string;
    activeChat?: ChatInfo | null;
    duplicateTab?: boolean;
  };
  folder: FolderState;
  stats: Stats;
  lastProcessed?: { msgId: string; filename?: string; sku?: string; ts: number; chatName?: string };
  scan: {
    status: ScanStatus;
    chatId?: string;
    chatName?: string;
    stats: ScanStats;
    position?: { msgId?: string; ts?: number };
    adapter?: AdapterKind;
    batch?: number;
  };
  settings: Settings;
}

export const EMPTY_SCAN_STATS: ScanStats = {
  messagesScanned: 0,
  imagesDiscovered: 0,
  imagesQueued: 0,
  messagesSkipped: 0,
  needsReview: 0,
};
