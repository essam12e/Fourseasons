/**
 * Engine – orchestrates detection → SKU → download → de-dup → write → verify.
 *
 * Runs in the extension's offscreen document (long-lived, has DOM + File
 * System Access), is independent of chrome.* APIs (they are injected through
 * `EngineEnv`) and therefore fully testable in Node with fake-indexeddb and an
 * in-memory directory.
 */
import type {
  ChatInfo,
  EngineState,
  ImageTask,
  LogEntry,
  LogLevel,
  MonitoringState,
  PauseReason,
  Settings,
  SkuFailureReason,
  Stats,
  TaskOrigin,
  WaMessage,
} from '../types';
import { DEFAULT_SETTINGS, EMPTY_SCAN_STATS } from '../types';
import type { Repository } from '../storage/database/db';
import { KV_DIR_HANDLE, KV_MONITORING, KV_SCAN_JOB } from '../storage/database/keys';
import {
  FolderError,
  checkFolder,
  verifyFolderWritable,
  writeVerified,
  tryGetFile,
  type DirectoryHandleLike,
} from '../storage/filesystem/folder';
import { TaskQueue } from '../storage/queue/task-queue';
import { extractSku, skuFilename } from '../engines/sku-parser';
import { extractQuantity } from '../inventory/caption';
import { DuplicateDetector } from '../engines/duplicate-detector';
import { MediaError, downloadOriginalImage, validateImage } from '../engines/media-downloader';
import { advanceCheckpoint, newCheckpoint, reconcileInterrupted, recordObserved } from '../engines/resume-engine';
import { AdaptivePacer } from '../engines/smart-scroll';
import type { ObserverConfig } from '../engines/message-observer';
import type { WhatsAppBridge } from '../whatsapp/bridge-client';
import type { PageEvent } from '../whatsapp/protocol';
import { KeyedMutex, SingleFlight } from '../utils/mutex';
import { InventoryManager, type Thumbnailer } from '../inventory/manager';
import { BackupService } from './backup-service';
import type { Embedder } from '../inventory/image-search';
import { readFileBytes } from '../storage/filesystem/folder';
import { backoffDelay } from '../utils/backoff';
import { createLogger, errorMessage } from '../utils/logger';

const log = createLogger('engine');

export { KV_DIR_HANDLE, KV_MONITORING, KV_SCAN_JOB };

export type EngineBroadcast = { kind: 'engine.state'; state: EngineState } | { kind: 'engine.log'; entry: LogEntry };

export interface EngineEnv {
  repo: Repository;
  loadDirectory(): Promise<DirectoryHandleLike | null>;
  emit(msg: EngineBroadcast): void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Base delay for in-call download retries (tests use tiny values). */
  downloadRetryBaseMs?: number;
  /** Base delay for task-level retry scheduling. */
  taskRetryBaseMs?: number;
  /** Page size of history fetches (WA-JS). */
  historyPageSize?: number;
  /** Local image search (MediaPipe in the offscreen document; fake in tests). */
  embedder?: Embedder | null;
  /** JPEG thumbnail maker for the Excel file (OffscreenCanvas in the browser). */
  thumbnail?: Thumbnailer;
  /** Debounce before the Excel file is rewritten after a change. */
  exportDelayMs?: number;
  /** Debounce of automatic backups (ms). */
  backupDelayMs?: number;
  appVersion?: string;
  /** false = basic edition: save pictures only (no inventory sheet / Excel). */
  inventoryEnabled?: boolean;
}

interface ScanJob {
  active: boolean;
  chatIds: string[];
}

export class Engine {
  readonly repo: Repository;
  readonly queue: TaskQueue;
  private readonly detector: DuplicateDetector;
  private readonly skuLocks = new KeyedMutex();
  private readonly jobs = new SingleFlight();
  private settings: Settings = DEFAULT_SETTINGS;
  private bridge: WhatsAppBridge | null = null;
  private dir: DirectoryHandleLike | null = null;
  private stateTimer: ReturnType<typeof setTimeout> | null = null;
  private scanControl = { stop: false, paused: false };
  private booted = false;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  readonly state: EngineState;
  readonly inventory: InventoryManager;
  readonly backup: BackupService;
  private auditStop = false;

  constructor(private readonly env: EngineEnv) {
    this.repo = env.repo;
    this.now = env.now ?? Date.now;
    this.sleep = env.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.detector = new DuplicateDetector(this.repo);
    this.queue = new TaskQueue((id) => this.processTask(id), {
      concurrency: DEFAULT_SETTINGS.concurrency,
      now: this.now,
      onChange: () => this.scheduleState(),
    });
    this.state = {
      bootedAt: this.now(),
      monitoring: 'stopped',
      pauseReasons: [],
      wa: { state: 'no-tab', adapter: 'none', activeChat: null },
      folder: { status: 'not-selected' },
      stats: { discovered: 0, saved: 0, duplicates: 0, failed: 0, missingSku: 0, conflicts: 0, pending: 0 },
      scan: { status: 'idle', stats: { ...EMPTY_SCAN_STATS } },
      settings: this.settings,
    };
    this.inventory = new InventoryManager({
      repo: this.repo,
      getDirectory: () => (this.state.folder.status === 'granted' ? this.dir : null),
      embedder: env.embedder ?? null,
      thumbnail: env.thumbnail ?? (async () => null),
      log: (level, code, params) => this.addLog(level, code, params),
      onChange: () => {
        this.scheduleState();
        this.backup?.schedule();
      },
      now: this.now,
      exportDelayMs: env.exportDelayMs,
    });
    this.backup = new BackupService({
      repo: this.repo,
      getDirectory: () => (this.state.folder.status === 'granted' ? this.dir : null),
      settings: () => this.settings,
      appVersion: env.appVersion ?? 'dev',
      now: this.now,
      onChange: () => this.scheduleState(),
      log: (level, code, params) => this.addLog(level, code, params),
      delayMs: env.backupDelayMs,
    });
  }

  // ===================================================================
  // Boot & restart recovery
  // ===================================================================
  async boot(settings: Settings): Promise<void> {
    this.applySettings(settings);
    this.state.monitoring = (await this.repo.getKv<MonitoringState>(KV_MONITORING)) ?? 'stopped';
    // Until WhatsApp is connected and the folder verified, nothing runs.
    this.queue.pause('whatsapp');
    if (this.state.monitoring !== 'running') this.queue.pause(this.state.monitoring === 'paused' ? 'user' : 'stopped');
    await this.refreshFolder(false);
    const report = await reconcileInterrupted(this.repo, this.state.folder.status === 'granted' ? this.dir : null);
    if (report.resetToPending || report.confirmedWritten) {
      await this.addLog('info', 'log.reconciled', { reset: report.resetToPending, confirmed: report.confirmedWritten });
    }
    for (const t of await this.repo.getTasksByStatus('pending')) {
      this.queue.enqueue(t.msgId, t.timestamp, t.order ?? 0, t.nextAttemptAt ?? 0);
    }
    if (this.env.inventoryEnabled !== false) await this.inventory.init();
    await this.backup.detect();
    await this.reparseReviewQueue();
    const lastJob = await this.repo.getKv<ScanJob>(KV_SCAN_JOB);
    if (lastJob?.active) this.state.scan.status = 'paused';
    this.booted = true;
    await this.addLog('info', 'log.engineStarted', {});
    await this.refreshStats();
  }

  /**
   * After an update of the SKU rules, captions that were sent to manual review
   * may now be recognised: move those back to the download queue.
   */
  async reparseReviewQueue(): Promise<number> {
    let n = 0;
    let ignored = 0;
    for (const t of await this.repo.getTasksByStatus('review')) {
      if (t.manualSku) continue;
      const d = this.classifyCaption(t.caption);
      if (d.status === 'ignored') {
        await this.repo.updateTask(t.msgId, (cur) => (cur.status === 'review' ? { status: 'ignored' } : {}));
        ignored++;
        continue;
      }
      if (d.status === 'review') {
        if (d.failure !== t.skuFailure) await this.repo.updateTask(t.msgId, { skuFailure: d.failure, sku: d.parsed.ok ? d.parsed.sku : undefined });
        continue;
      }
      const sku = d.parsed.ok ? d.parsed.sku : undefined;
      const updated = await this.repo.updateTask(t.msgId, (cur) => (cur.status === 'review' ? { status: 'pending', sku, skuFailure: undefined } : {}));
      if (updated?.status === 'pending') {
        this.queue.enqueue(t.msgId, t.timestamp, t.order ?? 0);
        n++;
      }
    }
    if (n) await this.addLog('info', 'log.reparsed', { count: n });
    if (ignored) await this.addLog('info', 'log.randomIgnored', { count: ignored });
    return n;
  }

  applySettings(settings: Settings): void {
    this.settings = { ...DEFAULT_SETTINGS, ...settings, scroll: { ...DEFAULT_SETTINGS.scroll, ...settings.scroll } };
    this.state.settings = this.settings;
    this.queue.setConcurrency(this.settings.concurrency);
    void this.pushObserverConfig();
    this.scheduleState();
  }

  async onSettingsChanged(settings: Settings): Promise<void> {
    const before = this.settings;
    this.applySettings(settings);
    // Newly selected chats start being monitored from now on.
    if (this.state.monitoring !== 'stopped') {
      const added = this.settings.selectedChats.filter((c) => !before.selectedChats.some((b) => b.id === c.id));
      for (const chat of added) await this.ensureCheckpoint(chat);
    }
  }

  // ===================================================================
  // Folder
  // ===================================================================
  async refreshFolder(probeWrite: boolean): Promise<void> {
    try {
      this.dir = await this.env.loadDirectory();
    } catch (e) {
      this.dir = null;
      log.error('load directory failed', { error: errorMessage(e) });
    }
    const prev = this.state.folder.status;
    this.state.folder = probeWrite && this.dir ? await verifyFolderWritable(this.dir) : await checkFolder(this.dir);
    if (this.state.folder.status === 'granted') {
      this.queue.resume('folder');
      if (prev !== 'granted') await this.addLog('success', 'log.folderOk', { name: this.state.folder.name ?? '' });
    } else {
      this.queue.pause('folder');
      if (prev !== this.state.folder.status && this.booted) {
        if (this.state.folder.status === 'permission-required') await this.addLog('warning', 'log.folderPermission', {});
        else if (this.state.folder.status === 'inaccessible')
          await this.addLog('error', 'log.folderInaccessible', { error: this.state.folder.error ?? '' });
        else await this.addLog('warning', 'log.folderMissing', {});
      }
    }
    this.scheduleState();
  }

  private async folderFailure(e: FolderError): Promise<void> {
    this.queue.pause('folder');
    this.state.folder = {
      status: e.code === 'permission' ? 'permission-required' : 'inaccessible',
      name: this.dir?.name,
      error: e.message,
    };
    await this.addLog(e.code === 'permission' ? 'warning' : 'error', e.code === 'permission' ? 'log.folderPermission' : 'log.folderInaccessible', {
      error: e.message,
    });
  }

  // ===================================================================
  // WhatsApp bridge lifecycle
  // ===================================================================
  /** Only one WhatsApp tab may drive the engine at a time. */
  attachBridge(bridge: WhatsAppBridge): boolean {
    if (this.bridge && this.bridge.isAlive() && this.bridge.id !== bridge.id) {
      this.state.wa.duplicateTab = true;
      void this.addLog('warning', 'log.duplicateTab', {});
      this.scheduleState();
      return false;
    }
    this.bridge = bridge;
    this.state.wa = { state: 'loading', adapter: 'none', activeChat: null };
    this.scheduleState();
    return true;
  }

  detachBridge(bridge: WhatsAppBridge): void {
    if (this.bridge?.id !== bridge.id) return;
    this.bridge = null;
    this.state.wa = { state: 'no-tab', adapter: 'none', activeChat: null };
    this.queue.pause('whatsapp');
    void this.addLog('warning', 'log.waDisconnected', {});
    this.scheduleState();
  }

  async onBridgeEvent(bridge: WhatsAppBridge, event: PageEvent): Promise<void> {
    if (this.bridge?.id !== bridge.id) return;
    try {
      if (event.ev === 'status') await this.onWaStatus(event.status.state, event.status.adapter, event.status.version);
      else if (event.ev === 'activeChat') await this.onActiveChat(event.chat);
      else if (event.ev === 'messages') await this.ingest(event.messages, 'live');
    } catch (e) {
      log.error('bridge event failed', { error: errorMessage(e) });
      await this.addLog('error', 'log.dbError', { error: errorMessage(e) });
    }
  }

  private async onWaStatus(waState: EngineState['wa']['state'], adapter: EngineState['wa']['adapter'], version?: string): Promise<void> {
    const prev = this.state.wa.state;
    const prevAdapter = this.state.wa.adapter;
    this.state.wa = { ...this.state.wa, state: waState, adapter, version };
    if (adapter !== prevAdapter && adapter !== 'none') await this.addLog(adapter === 'wajs' ? 'info' : 'warning', 'log.adapter', { adapter: adapter === 'wajs' ? 'WA-JS' : 'DOM' });
    if (waState === 'connected') {
      this.queue.resume('whatsapp');
      if (prev !== 'connected') {
        await this.addLog('success', 'log.waConnected', {});
        await this.pushObserverConfig();
        if (this.state.monitoring !== 'stopped') await this.catchUpAll();
        const job = await this.repo.getKv<ScanJob>(KV_SCAN_JOB);
        if (job?.active && this.state.monitoring === 'running') void this.startHistoricalScan(true);
      }
    } else {
      this.queue.pause('whatsapp');
      if (prev === 'connected') await this.addLog('warning', 'log.waDisconnected', {});
    }
    this.scheduleState();
  }

  private async onActiveChat(chat: ChatInfo | null): Promise<void> {
    const changed = this.state.wa.activeChat?.id !== chat?.id;
    this.state.wa.activeChat = chat;
    this.scheduleState();
    if (!changed) return;
    await this.pushObserverConfig();
    if (chat && this.settings.mode === 'active' && this.state.monitoring !== 'stopped' && this.state.wa.state === 'connected') {
      const existed = await this.repo.getCheckpoint(chat.id);
      await this.ensureCheckpoint(chat);
      if (existed) await this.catchUp(chat);
    }
  }

  private observerConfig(): ObserverConfig {
    return {
      enabled: this.state.monitoring !== 'stopped',
      mode: this.settings.mode,
      selectedChatIds: this.settings.selectedChats.map((c) => c.id),
      activeChatId: this.state.wa.activeChat?.id ?? null,
      includeOwnMessages: this.settings.includeOwnMessages,
    };
  }

  private async pushObserverConfig(): Promise<void> {
    if (!this.bridge?.isAlive()) return;
    try {
      await this.bridge.setObserver(this.observerConfig());
    } catch (e) {
      log.warn('setObserver failed', { error: errorMessage(e) });
    }
  }

  private monitoredChats(): ChatInfo[] {
    if (this.settings.mode === 'selected') return this.settings.selectedChats;
    return this.state.wa.activeChat ? [this.state.wa.activeChat] : [];
  }

  private async ensureCheckpoint(chat: ChatInfo): Promise<void> {
    await this.repo.updateCheckpoint(
      chat.id,
      () => newCheckpoint(chat.id, Math.floor(this.now() / 1000), chat.name),
      (c) => ({ chatName: chat.name || c.chatName }),
    );
  }

  // ===================================================================
  // Monitoring controls
  // ===================================================================
  async start(): Promise<void> {
    await this.setMonitoring('running');
    for (const chat of this.monitoredChats()) await this.ensureCheckpoint(chat);
    await this.addLog('success', 'log.monitoringStarted', {});
    if (this.state.wa.state === 'connected') await this.catchUpAll();
  }
  async pause(): Promise<void> {
    await this.setMonitoring('paused');
    this.scanControl.paused = true;
    await this.addLog('warning', 'log.monitoringPaused', {});
  }
  async resume(): Promise<void> {
    await this.setMonitoring('running');
    this.scanControl.paused = false;
    await this.addLog('success', 'log.monitoringResumed', {});
    if (this.state.wa.state === 'connected') await this.catchUpAll();
  }
  async stop(): Promise<void> {
    await this.setMonitoring('stopped');
    this.scanControl.stop = true;
    await this.addLog('info', 'log.monitoringStopped', {});
  }

  private async setMonitoring(m: MonitoringState): Promise<void> {
    this.state.monitoring = m;
    await this.repo.setKv(KV_MONITORING, m);
    this.queue.resume('user');
    this.queue.resume('stopped');
    if (m === 'paused') this.queue.pause('user');
    if (m === 'stopped') this.queue.pause('stopped');
    await this.pushObserverConfig();
    this.scheduleState();
  }

  // ===================================================================
  // Ingestion: message → durable task
  // ===================================================================
  async ingest(messages: WaMessage[], origin: TaskOrigin): Promise<{ images: number; skipped: number; review: number; queued: number }> {
    const result = { images: 0, skipped: 0, review: 0, queued: 0 };
    const sorted = [...messages].sort((a, b) => a.timestamp - b.timestamp || (a.order ?? 0) - (b.order ?? 0));
    const touched = new Set<string>();
    for (const msg of sorted) {
      if (origin === 'live' && msg.fromMe && !this.settings.includeOwnMessages) continue;
      touched.add(msg.chatId);
      if (msg.isImage) {
        result.images++;
        const created = await this.createTask(msg, origin);
        if (created === 'exists') result.skipped++;
        else if (created === 'review') result.review++;
        else if (created === 'ignored') result.images--; // random picture: not counted as a product image
        else result.queued++;
      }
      if (origin !== 'history') {
        const chatName = this.chatName(msg.chatId);
        await recordObserved(this.repo, msg.chatId, chatName, msg);
      }
    }
    for (const chatId of touched) if (origin !== 'history') await advanceCheckpoint(this.repo, chatId);
    if (sorted.length) await this.refreshStats();
    return result;
  }

  private chatName(chatId: string): string | undefined {
    if (this.state.wa.activeChat?.id === chatId) return this.state.wa.activeChat.name;
    return this.settings.selectedChats.find((c) => c.id === chatId)?.name;
  }

  /**
   * Only pictures whose caption has BOTH a SKU and a count are saved.
   *  - SKU + count          → pending (download, save, count into Excel)
   *  - neither SKU nor count → ignored (random picture, never saved)
   *  - only one of them / ambiguous → manual review (nothing saved until fixed)
   */
  classifyCaption(caption: string): { status: 'pending' | 'review' | 'ignored'; parsed: ReturnType<typeof extractSku>; failure?: SkuFailureReason } {
    const parsed = extractSku(caption, { acceptBareNumber: this.settings.acceptBareNumberCaption });
    const qty = extractQuantity(caption);
    if (parsed.ok && qty.ok) return { status: 'pending', parsed };
    const noSku = !parsed.ok && (parsed.reason === 'empty' || parsed.reason === 'not_found');
    if (noSku && !qty.ok && qty.reason === 'missing') return { status: 'ignored', parsed, failure: parsed.reason };
    if (!parsed.ok) return { status: 'review', parsed, failure: parsed.reason };
    return { status: 'review', parsed, failure: qty.ok ? undefined : qty.reason === 'ambiguous' ? 'qty_ambiguous' : 'no_qty' };
  }

  private ingestCounter = 0;
  /** Strictly increasing across restarts: ms clock × 1000 + counter. */
  private nextIngestSeq(): number {
    return this.now() * 1000 + (this.ingestCounter++ % 1000);
  }

  private async createTask(msg: WaMessage, origin: TaskOrigin): Promise<'exists' | 'review' | 'queued' | 'ignored'> {
    const existing = await this.repo.getTask(msg.id);
    if (existing) {
      if (origin === 'live') await this.addLog('info', 'log.duplicateMessage', {});
      return 'exists';
    }
    const decision = this.classifyCaption(msg.caption);
    const parsed = decision.parsed;
    const now = this.now();
    const task: ImageTask = {
      msgId: msg.id,
      chatId: msg.chatId,
      chatName: this.chatName(msg.chatId),
      timestamp: msg.timestamp,
      order: msg.order,
      caption: msg.caption,
      mimetype: msg.mimetype,
      mediaHash: msg.mediaHash,
      mediaSize: msg.size,
      origin,
      status: decision.status,
      sku: parsed.ok ? parsed.sku : undefined,
      skuFailure: decision.failure,
      attempts: 0,
      createdAt: now,
      ingestSeq: this.nextIngestSeq(),
      updatedAt: now,
    };
    const inserted = await this.repo.insertTaskIfAbsent(task);
    if (!inserted) return 'exists';
    if (decision.status === 'ignored') return 'ignored';
    await this.addLog('info', 'log.detected', { chat: task.chatName ?? msg.chatId });
    if (!parsed.ok || decision.status === 'review') {
      await this.addLog('warning', decision.failure === 'no_qty' || decision.failure === 'qty_ambiguous' ? 'log.missingQty' : 'log.missingSku', {
        reason: decision.failure ?? '',
        sku: parsed.ok ? parsed.sku : '',
      });
      return 'review';
    }
    await this.addLog('info', 'log.skuExtracted', { sku: parsed.sku });
    this.queue.enqueue(task.msgId, task.timestamp, task.order ?? 0);
    return 'queued';
  }

  // ===================================================================
  // Worker: download → validate → de-dup → write → verify → commit
  // ===================================================================
  private async processTask(msgId: string): Promise<void> {
    let task: ImageTask | undefined;
    try {
      task = await this.repo.getTask(msgId);
      if (!task || task.status !== 'pending' || !task.sku) return;
      const bridge = this.bridge;
      if (!bridge?.isAlive() || this.state.wa.state !== 'connected') {
        this.queue.enqueue(msgId, task.timestamp, task.order ?? 0);
        return;
      }
      const dir = this.dir;
      if (!dir || this.state.folder.status !== 'granted') {
        this.queue.pause('folder');
        this.queue.enqueue(msgId, task.timestamp, task.order ?? 0);
        return;
      }
      const sku = task.sku;
      await this.skuLocks.run(sku, () => this.saveImage(task!, sku, bridge, dir));
    } catch (e) {
      if (task) await this.handleTaskError(task, e);
    } finally {
      if (task) {
        await this.countIntoInventory(msgId);
        await advanceCheckpoint(this.repo, task.chatId).catch(() => undefined);
        await this.refreshStats();
      }
    }
  }

  /** Count a settled image message (saved / duplicate / conflict) into the Excel ledger. */
  private async countIntoInventory(msgId: string, captionOverride?: string): Promise<string | null> {
    if (this.env.inventoryEnabled === false) return null;
    try {
      const t = await this.repo.getTask(msgId);
      if (!t?.sku || !['completed', 'duplicate', 'conflict'].includes(t.status)) return null;
      const dir = this.dir;
      return await this.inventory.applyMessage({
        msgId: t.msgId,
        chatId: t.chatId,
        caption: captionOverride ?? t.caption,
        ts: t.timestamp,
        seq: t.ingestSeq,
        sku: t.sku,
        hash: t.hash ?? t.mediaHash,
        qtyOverride: t.manualQty,
        loadImage: async () => {
          if (t.status === 'conflict') {
            const c = await this.repo.getConflict(t.msgId);
            return c ? new Uint8Array(c.bytes) : null;
          }
          return dir && t.filename ? readFileBytes(dir, t.filename) : null;
        },
      });
    } catch (e) {
      await this.addLog('error', 'inv.error', { error: errorMessage(e) });
      return null;
    }
  }

  private async saveImage(task: ImageTask, sku: string, bridge: WhatsAppBridge, dir: DirectoryHandleLike): Promise<void> {
    // 1) Already saved (WhatsApp's own media hash) → no download at all.
    const pre = await this.detector.alreadySavedByMediaHash(dir, sku, task.mediaHash);
    if (pre) {
      await this.repo.updateTask(task.msgId, { status: 'duplicate', filename: pre, hash: task.mediaHash });
      await this.addLog('info', 'log.duplicate', { filename: pre });
      return;
    }
    // 2) Download original.
    await this.repo.updateTask(task.msgId, (t) => ({ status: 'downloading', attempts: t.attempts + 1, lastError: undefined, errorCode: undefined }));
    const img = await downloadOriginalImage(bridge, task.msgId, {
      expectedHash: task.mediaHash,
      baseDelayMs: this.env.downloadRetryBaseMs,
      sleep: this.sleep,
    });
    await this.addLog('info', 'log.downloaded', { sku, size: Math.round(img.bytes.length / 1024) });
    if (img.matchesWhatsAppHash === false) await this.addLog('warning', 'log.hashMismatch', { sku });

    // 3) Content de-dup against the folder.
    const decision = await this.detector.check(dir, sku, img.hash, img.format.ext, img.format.mime);
    if (decision.kind === 'duplicate') {
      await this.repo.updateTask(task.msgId, { status: 'duplicate', filename: decision.filename, hash: img.hash, size: img.bytes.length });
      await this.addLog('info', 'log.duplicate', { filename: decision.filename });
      return;
    }
    if (decision.kind === 'conflict') {
      await this.repo.recordConflict(
        {
          msgId: task.msgId,
          sku,
          existingFilename: decision.existing.filename,
          existingHash: decision.existing.hash,
          newHash: img.hash,
          newMime: img.format.mime,
          newExt: img.format.ext,
          newSize: img.bytes.length,
          bytes: img.bytes.slice().buffer,
          createdAt: this.now(),
        },
        { hash: img.hash, size: img.bytes.length, mimetype: img.format.mime },
      );
      await this.addLog('warning', 'log.conflict', { sku, filename: decision.existing.filename });
      return;
    }

    // 4) Persist intent, write, verify, commit (one transaction).
    await this.repo.updateTask(task.msgId, {
      status: 'writing',
      filename: decision.filename,
      hash: img.hash,
      size: img.bytes.length,
      mimetype: img.format.mime,
    });
    await writeVerified(dir, decision.filename, img.bytes, img.hash);
    await this.repo.commitWrite(
      task.msgId,
      {
        filename: decision.filename,
        sku,
        hash: img.hash,
        size: img.bytes.length,
        mime: img.format.mime,
        msgId: task.msgId,
        chatId: task.chatId,
        savedAt: this.now(),
        source: 'written',
      },
      { status: 'completed' },
    );
    this.state.lastProcessed = { msgId: task.msgId, filename: decision.filename, sku, ts: this.now(), chatName: task.chatName };
    await this.addLog('success', 'log.saved', { filename: decision.filename });
  }

  private async handleTaskError(task: ImageTask, e: unknown): Promise<void> {
    const current = (await this.repo.getTask(task.msgId).catch(() => undefined)) ?? task;
    const message = errorMessage(e);
    const requeueNow = async (patch: Partial<ImageTask>) => {
      await this.repo.updateTask(task.msgId, { status: 'pending', ...patch });
      this.queue.enqueue(task.msgId, task.timestamp, task.order ?? 0);
    };

    if (e instanceof FolderError) {
      if (e.code === 'permission' || e.code === 'inaccessible') {
        await this.folderFailure(e);
        await requeueNow({ attempts: Math.max(0, current.attempts - 1), lastError: message, errorCode: `folder-${e.code}` });
        return;
      }
      if (e.code === 'exists') {
        // Someone created the file between the check and the write: decide again.
        await requeueNow({ lastError: message, errorCode: 'exists' });
        return;
      }
    }
    const waUp = !!this.bridge?.isAlive() && this.state.wa.state === 'connected';
    if (e instanceof MediaError && e.code === 'disconnected' && !waUp) {
      this.queue.pause('whatsapp');
      await requeueNow({ attempts: Math.max(0, current.attempts - 1), lastError: message, errorCode: 'disconnected' });
      return;
    }
    const permanent = e instanceof MediaError && !e.retryable;
    const code = e instanceof MediaError ? e.code : e instanceof FolderError ? e.code : 'error';
    if (!permanent && current.attempts < this.settings.maxAttempts) {
      const delay = backoffDelay(current.attempts, this.env.taskRetryBaseMs ?? 5000, 10 * 60_000);
      const nextAttemptAt = this.now() + delay;
      await this.repo.updateTask(task.msgId, { status: 'pending', lastError: message, errorCode: code, nextAttemptAt });
      this.queue.enqueue(task.msgId, task.timestamp, task.order ?? 0, nextAttemptAt);
      await this.addLog('warning', 'log.retryScheduled', { attempt: current.attempts, seconds: Math.round(delay / 1000), error: message });
      return;
    }
    await this.repo.updateTask(task.msgId, { status: 'failed', lastError: message, errorCode: code });
    await this.addLog('error', 'log.failed', { error: message, sku: current.sku ?? '' });
  }

  // ===================================================================
  // User actions on tasks
  // ===================================================================
  async retry(msgId?: string): Promise<number> {
    const targets = msgId ? [await this.repo.getTask(msgId)].filter(Boolean) : await this.repo.getTasksByStatus('failed');
    let n = 0;
    for (const t of targets as ImageTask[]) {
      if (t.status !== 'failed') continue;
      await this.repo.updateTask(t.msgId, { status: 'pending', attempts: 0, nextAttemptAt: undefined });
      this.queue.enqueue(t.msgId, t.timestamp, t.order ?? 0);
      n++;
    }
    await this.refreshStats();
    return n;
  }

  /** Assign a SKU by hand to a message in the review queue. */
  /** Manual review: SKU (and the count when the caption has none) typed by the user. */
  async assignSku(msgId: string, rawSku: string, rawQty?: number | null): Promise<void> {
    const parsed = extractSku(`SKU ${rawSku}`);
    if (!parsed.ok) throw new Error('invalid_sku');
    const current = await this.repo.getTask(msgId);
    if (!current) throw new Error('task_not_found');
    const captionQty = extractQuantity(current.caption);
    const qty = rawQty === null || rawQty === undefined || Number.isNaN(rawQty) ? undefined : rawQty;
    if (qty !== undefined && qty < 0) throw new Error('invalid_qty');
    if (!captionQty.ok && qty === undefined) throw new Error('qty_required');
    const t = await this.repo.updateTask(msgId, (cur) =>
      cur.status === 'review' || cur.status === 'failed' || cur.status === 'dismissed' || cur.status === 'ignored'
        ? { status: 'pending', sku: parsed.sku, manualSku: true, manualQty: qty, skuFailure: undefined, attempts: 0 }
        : {},
    );
    if (t?.status === 'pending') this.queue.enqueue(t.msgId, t.timestamp, t.order ?? 0);
    await this.addLog('info', 'log.skuAssigned', { sku: parsed.sku });
    await this.refreshStats();
  }

  async dismiss(msgId: string): Promise<void> {
    const conflict = await this.repo.getConflict(msgId);
    if (conflict) await this.repo.resolveConflictDiscard(msgId);
    else await this.repo.updateTask(msgId, { status: 'dismissed' });
    this.queue.remove(msgId);
    await this.refreshStats();
  }

  /**
   * Manual conflict resolution. 'keep' keeps the existing file; 'replace'
   * overwrites it with the new image – only ever on an explicit user action.
   */
  async resolveConflict(msgId: string, action: 'keep' | 'replace'): Promise<void> {
    const conflict = await this.repo.getConflict(msgId);
    if (!conflict) return;
    if (action === 'keep') {
      await this.repo.resolveConflictDiscard(msgId);
      await this.addLog('info', 'log.conflictKept', { filename: conflict.existingFilename });
      await this.refreshStats();
      return;
    }
    const dir = this.dir;
    if (!dir || this.state.folder.status !== 'granted') throw new Error('folder_unavailable');
    const bytes = new Uint8Array(conflict.bytes);
    const { hash } = await validateImage(bytes);
    if (hash !== conflict.newHash) throw new Error('conflict_data_corrupted');
    const task = await this.repo.getTask(msgId);
    await this.skuLocks.run(conflict.sku, async () => {
      const target = skuFilename(conflict.sku, conflict.newExt);
      await this.repo.updateTask(msgId, { status: 'writing', filename: target, hash, size: bytes.length, mimetype: conflict.newMime });
      await writeVerified(dir, target, bytes, hash, { allowOverwrite: true });
      // If the old file had a different extension (179.png vs 179.jpg), remove it so one SKU = one image.
      if (conflict.existingFilename.toLowerCase() !== target.toLowerCase() && (await tryGetFile(dir, conflict.existingFilename))) {
        await dir.removeEntry(conflict.existingFilename);
        await this.repo.deleteFile(conflict.existingFilename);
      }
      await this.repo.commitWrite(
        msgId,
        {
          filename: target,
          sku: conflict.sku,
          hash,
          size: bytes.length,
          mime: conflict.newMime,
          msgId,
          chatId: task?.chatId,
          savedAt: this.now(),
          source: 'written',
        },
        { status: 'completed' },
      );
    });
    await this.addLog('success', 'log.conflictReplaced', { filename: skuFilename(conflict.sku, conflict.newExt) });
    await this.refreshStats();
  }

  // ===================================================================
  // Catch-up after restart / reconnection
  // ===================================================================
  private async catchUpAll(): Promise<void> {
    await this.jobs.run('catch-up', async () => {
      for (const chat of this.monitoredChats()) {
        await this.ensureCheckpoint(chat);
        await this.catchUp(chat);
      }
    });
  }

  /** Fetch messages newer than the chat's checkpoint and process them in order. */
  async catchUp(chat: ChatInfo): Promise<number> {
    const bridge = this.bridge;
    if (!bridge?.isAlive()) return 0;
    const cp = await this.repo.getCheckpoint(chat.id);
    const since = cp?.lastProcessedTs ?? cp?.monitorSince;
    if (since === undefined) return 0;
    const collected: WaMessage[] = [];
    let before: string | undefined;
    const pageSize = this.env.historyPageSize ?? 50;
    try {
      for (let page = 0; page < 40; page++) {
        const res = await bridge.fetchMessages(chat.id, { before, count: pageSize });
        if (!res.supported) {
          await this.addLog('warning', 'log.catchupUnavailable', {});
          return 0;
        }
        if (res.messages.length === 0) break;
        const sorted = [...res.messages].sort((a, b) => a.timestamp - b.timestamp);
        collected.push(...sorted.filter((m) => m.timestamp >= since));
        const oldest = sorted[0]!;
        if (oldest.timestamp < since || oldest.id === before) break;
        before = oldest.id;
      }
    } catch (e) {
      await this.addLog('warning', 'log.catchupFailed', { error: errorMessage(e) });
    }
    const relevant = collected.filter((m) => !(m.fromMe && !this.settings.includeOwnMessages));
    const res = await this.ingest(relevant, 'catch-up');
    if (res.queued || res.review) await this.addLog('info', 'log.catchup', { count: res.images - res.skipped, chat: chat.name });
    return res.queued;
  }

  // ===================================================================
  // Historical scan
  // ===================================================================
  async startHistoricalScan(continueFromLast: boolean): Promise<boolean> {
    if (this.jobs.isRunning('scan')) return false;
    const chats = this.monitoredChats();
    if (!chats.length) {
      await this.addLog('warning', 'log.scanNoChat', {});
      return false;
    }
    await this.repo.setKv(KV_SCAN_JOB, { active: true, chatIds: chats.map((c) => c.id) } satisfies ScanJob);
    this.scanControl = { stop: false, paused: false };
    void this.jobs.run('scan', async () => {
      try {
        for (const chat of chats) {
          if (this.scanControl.stop) break;
          const finished = await this.scanChat(chat, continueFromLast);
          if (!finished) break;
        }
        if (!this.scanControl.stop && !this.scanControl.paused) await this.repo.setKv(KV_SCAN_JOB, { active: false, chatIds: [] });
      } catch (e) {
        this.state.scan.status = 'error';
        await this.addLog('error', 'log.scanError', { error: errorMessage(e) });
      } finally {
        await this.bridge?.scrollFinish().catch(() => undefined);
        this.scheduleState();
      }
    });
    return true;
  }

  // ===================================================================
  // Audit ("مراجعة"): walk the open chat from the first visible message to
  // the newest one and make sure every image message is in the Excel ledger.
  // ===================================================================
  async startAudit(): Promise<boolean> {
    if (this.jobs.isRunning('audit')) return false;
    const bridge = this.bridge;
    const chat = this.state.wa.activeChat;
    const audit = this.inventory.audit;
    const problem = !bridge?.isAlive() || this.state.wa.state !== 'connected' ? 'whatsapp_not_connected' : !chat ? 'no_open_chat' : this.state.monitoring !== 'running' ? 'monitoring_not_running' : null;
    if (problem || !bridge || !chat) {
      Object.assign(audit, { status: 'error', error: problem ?? 'whatsapp_not_connected' });
      this.scheduleState();
      return false;
    }
    Object.assign(audit, { status: 'running', chatName: chat.name, checked: 0, images: 0, alreadyRecorded: 0, added: 0, alerts: 0, error: undefined });
    this.auditStop = false;
    this.scheduleState();
    void this.jobs.run('audit', async () => {
      try {
        const first = await bridge.topVisibleMessage(chat.id);
        if (!first) throw new Error('no_visible_message');
        await this.addLog('info', 'inv.auditStarted', { chat: chat.name });
        await this.auditMessages([first]);
        let anchor = first.id;
        const pageSize = this.env.historyPageSize ?? 50;
        for (let guard = 0; guard < 100_000 && !this.auditStop; guard++) {
          const res = await bridge.fetchMessages(chat.id, { before: anchor, count: pageSize, direction: 'after' });
          if (!res.supported) throw new Error('audit_needs_wajs');
          const page = res.messages.filter((m) => m.id !== anchor);
          if (!page.length) break;
          await this.auditMessages(page);
          anchor = [...page].sort((a, b) => a.timestamp - b.timestamp || (a.order ?? 0) - (b.order ?? 0)).at(-1)!.id;
          this.scheduleState();
          await this.sleep(this.settings.scroll.delayMs / 3);
        }
        audit.status = this.auditStop ? 'stopped' : 'done';
        await this.addLog('success', 'inv.auditDone', { checked: audit.checked, added: audit.added, ok: audit.alreadyRecorded, alerts: audit.alerts });
      } catch (e) {
        Object.assign(audit, { status: 'error', error: errorMessage(e) });
        await this.addLog('error', 'inv.auditError', { error: errorMessage(e) });
      } finally {
        this.scheduleState();
      }
    });
    return true;
  }

  stopAudit(): void {
    this.auditStop = true;
  }

  private async auditMessages(messages: WaMessage[]): Promise<void> {
    const audit = this.inventory.audit;
    const sorted = [...messages].sort((a, b) => a.timestamp - b.timestamp || (a.order ?? 0) - (b.order ?? 0));
    for (const m of sorted) {
      if (this.auditStop) return;
      audit.checked++;
      if (!m.isImage) continue;
      audit.images++;
      const task = await this.repo.getTask(m.id);
      if (!task) {
        // Never seen: record it like any new message (download → save → Excel).
        const r = await this.createTask(m, 'history');
        if (r === 'ignored') audit.images--; // random picture without SKU and count
        else if (r === 'review') audit.alerts++;
        else audit.added++;
        continue;
      }
      if (task.status === 'failed') {
        await this.retry(task.msgId);
        audit.added++;
        continue;
      }
      if (task.status === 'ignored') {
        audit.images--;
        continue;
      }
      if (task.status === 'review' || task.status === 'dismissed') {
        if (task.status === 'review') audit.alerts++;
        continue;
      }
      if (!['completed', 'duplicate', 'conflict'].includes(task.status)) {
        audit.added++; // still in the queue – will be counted when saved
        continue;
      }
      // Check against the CURRENT caption so edited messages are detected.
      const outcome = await this.countIntoInventory(m.id, m.caption || task.caption);
      if (outcome === 'already') audit.alreadyRecorded++;
      else if (outcome === 'alert' || outcome === null) audit.alerts++;
      else audit.added++;
    }
    await this.refreshStats();
  }

  pauseScan(): void {
    this.scanControl.paused = true;
    this.state.scan.status = 'paused';
    void this.addLog('info', 'log.scanPaused', {});
    this.scheduleState();
  }
  resumeScan(): void {
    if (!this.jobs.isRunning('scan')) {
      void this.startHistoricalScan(true);
      return;
    }
    this.scanControl.paused = false;
    this.state.scan.status = 'running';
    this.scheduleState();
  }
  async stopScan(): Promise<void> {
    this.scanControl.stop = true;
    this.scanControl.paused = false;
    await this.repo.setKv(KV_SCAN_JOB, { active: false, chatIds: [] });
    this.state.scan.status = 'stopped';
    await this.addLog('info', 'log.scanStopped', {});
    this.scheduleState();
  }

  /** Returns true when the chat was scanned to the end of available history. */
  private async scanChat(chat: ChatInfo, continueFromLast: boolean): Promise<boolean> {
    await this.ensureCheckpoint(chat);
    let cp = (await this.repo.getCheckpoint(chat.id))!;
    let anchor = continueFromLast ? cp.oldestScannedMsgId : undefined;
    const stats = continueFromLast && cp.scanStats ? { ...cp.scanStats } : { ...EMPTY_SCAN_STATS };
    cp = await this.repo.updateCheckpoint(chat.id, () => cp, () => ({ scanStatus: 'running', scanDirection: 'backward', scanStats: stats }));
    this.state.scan = { status: 'running', chatId: chat.id, chatName: chat.name, stats, position: { msgId: anchor, ts: cp.oldestScannedTs } };
    await this.addLog('info', 'log.scanStarted', { chat: chat.name });

    const pacer = new AdaptivePacer(this.settings.scroll);
    let emptyRetries = 0;
    let domMode = false;
    let scrollReset = true;
    let waitingLogged = false;
    const pageBase = this.env.historyPageSize ?? 25;

    while (true) {
      if (this.scanControl.stop) {
        await this.repo.updateCheckpoint(chat.id, () => cp, () => ({ scanStatus: 'stopped' }));
        return false;
      }
      while (this.scanControl.paused && !this.scanControl.stop) {
        this.state.scan.status = 'paused';
        await this.repo.updateCheckpoint(chat.id, () => cp, () => ({ scanStatus: 'paused' }));
        this.scheduleState();
        await this.sleep(500);
      }
      if (this.scanControl.stop) continue;
      this.state.scan.status = 'running';
      const bridge = this.bridge;
      if (!bridge?.isAlive() || this.state.wa.state !== 'connected') {
        // Wait for WhatsApp to come back; the scan continues automatically.
        if (!waitingLogged) await this.addLog('warning', 'log.scanWaitingWhatsapp', {});
        waitingLogged = true;
        this.state.scan.status = 'paused';
        this.scheduleState();
        await this.sleep(1000);
        continue;
      }
      waitingLogged = false;

      const started = this.now();
      let page: WaMessage[] = [];
      let exhausted = false;

      if (!domMode) {
        const res = await bridge.fetchMessages(chat.id, { before: anchor, count: pageBase * pacer.batch });
        if (!res.supported) domMode = true;
        else page = res.messages;
      }
      if (domMode || page.length === 0) {
        // Ask WhatsApp to load older history by scrolling the open chat (smart scroll).
        const scroll = await bridge.scrollOlder(chat.id, scrollReset, this.settings.scroll);
        scrollReset = false;
        if (!scroll.chatOpen) {
          if (domMode) {
            await this.addLog('warning', 'log.scanOpenChat', { chat: chat.name });
            this.scanControl.paused = true;
            continue;
          }
          exhausted = true; // WA-JS has nothing older and the chat is not open to load more
        } else if (domMode) {
          page = scroll.messages;
          exhausted = scroll.done && scroll.messages.length === 0;
        } else if (scroll.done && scroll.messages.length === 0) {
          // Scrolling produced nothing new: re-check WA-JS once more, then stop.
          emptyRetries++;
          exhausted = emptyRetries > 1;
        }
        this.state.scan.batch = scroll.batch;
      }

      if (page.length > 0) {
        emptyRetries = 0;
        const res = await this.ingest(page, 'history');
        const sorted = [...page].sort((a, b) => a.timestamp - b.timestamp || (a.order ?? 0) - (b.order ?? 0));
        const oldest = sorted[0]!;
        stats.messagesScanned += page.length;
        stats.imagesDiscovered += res.images;
        stats.imagesQueued += res.queued;
        stats.messagesSkipped += res.skipped;
        stats.needsReview += res.review;
        if (!domMode) anchor = oldest.id;
        // Tasks of this page are durably recorded → safe to move the scan position.
        cp = await this.repo.updateCheckpoint(chat.id, () => cp, (c) => ({
          oldestScannedMsgId: domMode ? c.oldestScannedMsgId ?? oldest.id : oldest.id,
          oldestScannedTs: oldest.timestamp || c.oldestScannedTs,
          scanStats: { ...stats },
        }));
        this.state.scan.stats = { ...stats };
        this.state.scan.position = { msgId: oldest.id, ts: oldest.timestamp };
        this.state.scan.adapter = domMode ? 'dom' : 'wajs';
        pacer.onSuccess(this.now() - started);
        this.scheduleState();
        await this.sleep(pacer.delayMs);
      } else if (exhausted) {
        cp = await this.repo.updateCheckpoint(chat.id, () => cp, () => ({ scanStatus: 'done', scanStats: { ...stats } }));
        this.state.scan.status = 'done';
        await this.addLog('success', 'log.scanDone', { chat: chat.name, count: stats.messagesScanned });
        this.scheduleState();
        return true;
      } else if (domMode) {
        // The smart scroller paces itself and decides when history is exhausted.
        continue;
      } else {
        emptyRetries++;
        pacer.onStall(emptyRetries);
        if (emptyRetries > this.settings.scroll.maxRetries) {
          cp = await this.repo.updateCheckpoint(chat.id, () => cp, () => ({ scanStatus: 'done', scanStats: { ...stats } }));
          this.state.scan.status = 'done';
          await this.addLog('warning', 'log.historyUnavailable', { chat: chat.name });
          return true;
        }
        await this.sleep(pacer.delayMs);
      }
    }
  }

  // ===================================================================
  // State, stats, logs
  // ===================================================================
  async refreshStats(): Promise<Stats> {
    try {
      const c = await this.repo.countByStatus();
      this.state.stats = {
        discovered: Object.values(c).reduce((a, b) => a + b, 0) - c.ignored,
        saved: c.completed,
        duplicates: c.duplicate,
        failed: c.failed,
        missingSku: c.review,
        conflicts: c.conflict,
        pending: c.pending + c.downloading + c.writing,
      };
      this.backup?.schedule();
    } catch (e) {
      log.error('stats failed', { error: errorMessage(e) });
    }
    this.scheduleState();
    return this.state.stats;
  }

  async addLog(level: LogLevel, code: string, params: Record<string, string | number>): Promise<void> {
    const entry: LogEntry = { ts: this.now(), level, code, params };
    log.info(code, params);
    try {
      const saved = await this.repo.addLog(entry);
      this.env.emit({ kind: 'engine.log', entry: saved });
    } catch {
      this.env.emit({ kind: 'engine.log', entry });
    }
  }

  getState(): EngineState {
    this.state.pauseReasons = this.queue.pauseReasons;
    this.state.inventory = this.inventory.state();
    this.state.backup = { ...this.backup.state };
    return structuredClone(this.state);
  }

  private scheduleState(): void {
    if (this.stateTimer) return;
    this.stateTimer = setTimeout(() => {
      this.stateTimer = null;
      this.env.emit({ kind: 'engine.state', state: this.getState() });
    }, 150);
  }

  hasBridge(): boolean {
    return !!this.bridge?.isAlive();
  }

  async listChats(): Promise<ChatInfo[]> {
    if (!this.bridge?.isAlive()) throw new Error('whatsapp_not_connected');
    return this.bridge.listChats();
  }

  async verifyFolder(): Promise<void> {
    await this.refreshFolder(true);
    if (this.state.folder.status === 'granted') await this.addLog('success', 'log.folderVerified', { name: this.state.folder.name ?? '' });
  }

  /** Called after the user picked a folder or re-granted permission. */
  async folderChanged(): Promise<void> {
    await this.refreshFolder(false);
    if (this.state.folder.status === 'granted') await this.backup.detect();
    // Re-check tasks that were interrupted while the folder was unavailable.
    if (this.state.folder.status === 'granted') {
      await reconcileInterrupted(this.repo, this.dir);
      for (const t of await this.repo.getTasksByStatus('pending')) this.queue.enqueue(t.msgId, t.timestamp, t.order ?? 0, t.nextAttemptAt ?? 0);
    }
    await this.refreshStats();
  }
}

export { type PauseReason };
