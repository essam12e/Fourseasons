/**
 * Controlled download/write queue.
 *  - bounded concurrency (do not overload WhatsApp Web);
 *  - oldest message first (keeps the resume checkpoint moving forward);
 *  - delayed retries (exponential backoff) via `notBefore`;
 *  - pause reasons (user / folder / whatsapp / stopped) – runs only when none apply;
 *  - an id is never queued or executed twice concurrently.
 * The queue is an in-memory index over durable tasks in IndexedDB: on restart it
 * is rebuilt from the database, so nothing is lost if the process dies.
 */
import type { PauseReason } from '../../types';

interface Entry {
  id: string;
  ts: number;
  order: number;
  notBefore: number;
}

export interface TaskQueueOptions {
  concurrency: number;
  now?: () => number;
  onChange?: () => void;
}

export class TaskQueue {
  private readonly waiting = new Map<string, Entry>();
  private readonly inFlight = new Set<string>();
  /** Re-enqueue requests made while the id was running (e.g. retry scheduling from inside the worker). */
  private readonly deferred = new Map<string, Entry>();
  private readonly reasons = new Set<PauseReason>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private idleWaiters: Array<() => void> = [];
  private concurrency: number;
  private readonly now: () => number;

  constructor(
    private readonly worker: (id: string) => Promise<void>,
    private readonly options: TaskQueueOptions,
  ) {
    this.concurrency = Math.max(1, options.concurrency);
    this.now = options.now ?? Date.now;
  }

  get pauseReasons(): PauseReason[] {
    return [...this.reasons];
  }
  get isPaused(): boolean {
    return this.reasons.size > 0;
  }
  get size(): number {
    return this.waiting.size;
  }
  get running(): number {
    return this.inFlight.size;
  }
  has(id: string): boolean {
    return this.waiting.has(id) || this.inFlight.has(id);
  }

  setConcurrency(n: number): void {
    this.concurrency = Math.max(1, Math.min(6, Math.floor(n)));
    this.pump();
  }

  enqueue(id: string, ts: number, order = 0, notBefore = 0): boolean {
    if (this.inFlight.has(id)) {
      this.deferred.set(id, { id, ts, order, notBefore });
      return false;
    }
    const existing = this.waiting.get(id);
    if (existing) {
      existing.notBefore = Math.min(existing.notBefore, notBefore);
      this.pump();
      return false;
    }
    this.waiting.set(id, { id, ts, order, notBefore });
    this.options.onChange?.();
    this.pump();
    return true;
  }

  remove(id: string): void {
    this.deferred.delete(id);
    if (this.waiting.delete(id)) this.options.onChange?.();
  }

  clear(): void {
    this.waiting.clear();
    this.options.onChange?.();
  }

  pause(reason: PauseReason): void {
    this.reasons.add(reason);
    this.options.onChange?.();
  }

  resume(reason: PauseReason): void {
    if (this.reasons.delete(reason)) this.options.onChange?.();
    this.pump();
  }

  /** Resolves when nothing is waiting-and-ready and nothing is running. */
  onIdle(): Promise<void> {
    if (this.inFlight.size === 0 && (this.isPaused || !this.hasReady())) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  private hasReady(): boolean {
    const now = this.now();
    for (const e of this.waiting.values()) if (e.notBefore <= now) return true;
    return false;
  }

  private pickNext(): Entry | null {
    const now = this.now();
    let best: Entry | null = null;
    for (const e of this.waiting.values()) {
      if (e.notBefore > now) continue;
      if (!best || e.ts < best.ts || (e.ts === best.ts && e.order < best.order)) best = e;
    }
    return best;
  }

  private scheduleWake(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.isPaused) return;
    let earliest = Infinity;
    for (const e of this.waiting.values()) earliest = Math.min(earliest, e.notBefore);
    if (earliest === Infinity) return;
    const delay = Math.max(0, earliest - this.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pump();
    }, Math.min(delay, 2_147_000_000));
  }

  private pump(): void {
    while (!this.isPaused && this.inFlight.size < this.concurrency) {
      const next = this.pickNext();
      if (!next) break;
      this.waiting.delete(next.id);
      this.inFlight.add(next.id);
      this.options.onChange?.();
      void this.worker(next.id)
        .catch(() => undefined)
        .finally(() => {
          this.inFlight.delete(next.id);
          const again = this.deferred.get(next.id);
          if (again) {
            this.deferred.delete(next.id);
            this.waiting.set(next.id, again);
          }
          this.options.onChange?.();
          this.pump();
        });
    }
    if (this.inFlight.size === 0 && (this.isPaused || !this.hasReady())) {
      const waiters = this.idleWaiters;
      this.idleWaiters = [];
      waiters.forEach((w) => w());
    }
    this.scheduleWake();
  }
}
