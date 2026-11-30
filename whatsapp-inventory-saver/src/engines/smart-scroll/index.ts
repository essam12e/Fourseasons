/**
 * Smart Scroll Engine
 * -------------------
 * Drives WhatsApp Web's virtualised, reverse-infinite message list upward in
 * controlled batches to make WhatsApp load older history (DOM fallback path,
 * and the trigger for "load older messages from phone").
 *
 * The engine is independent of the DOM: it talks to a `ScrollTarget`. The real
 * target (whatsapp/adapters/dom-scroll-target.ts) wraps the message panel; the
 * tests use a simulated virtualised list.
 *
 * Adaptive pacing: batch size grows while loading is fast/stable and shrinks
 * when the page is slow; stalls are retried with backoff up to `maxRetries`,
 * after which the top of the available history is assumed. Progress is judged
 * by *new message ids*, never by pixel offsets, so nothing is jumped over and
 * a list that stops growing can never cause an infinite loop.
 */
import type { ScrollSettings } from '../../types';

export interface ScrollTarget {
  /** Ids of message rows currently rendered (any order). */
  visibleMessageIds(): string[];
  /** Scroll the message panel up by roughly one viewport. Returns false if already at the top. */
  scrollUpOnePage(): boolean;
  /** True while WhatsApp shows a loading spinner for older messages. */
  isLoading(): boolean;
  /** True if WhatsApp shows the "start of conversation"/encryption notice. */
  reachedStart(): boolean;
  /** Wait until the list mutates or the timeout elapses. Resolves true on mutation. */
  waitForChange(timeoutMs: number): Promise<boolean>;
  saveUserPosition(): void;
  restoreUserPosition(): void;
}

export interface ScrollProgress {
  newIds: string[];
  batch: number;
  stalls: number;
  done: boolean;
  reason?: 'start-reached' | 'no-progress' | 'stopped';
}

export class AdaptivePacer {
  batch: number;
  delayMs: number;
  constructor(private readonly s: ScrollSettings) {
    this.batch = s.minBatch;
    this.delayMs = s.delayMs;
  }
  /** `workMs` = how long WhatsApp took to render/load the batch (excluding our fixed delay). */
  onSuccess(workMs: number): void {
    const budget = Math.max(250, this.s.delayMs);
    if (workMs <= budget) {
      this.batch = Math.min(this.s.maxBatch, this.batch + 1); // stable & fast → bigger batches
      this.delayMs = this.s.delayMs;
    } else if (workMs > budget * 4) {
      this.batch = Math.max(this.s.minBatch, this.batch - 1); // slow page → smaller batches, longer pauses
      this.delayMs = Math.min(15_000, Math.round(this.s.delayMs * 1.5));
    }
  }
  onStall(stalls: number): void {
    this.batch = this.s.minBatch;
    this.delayMs = Math.min(8_000, Math.round(this.s.delayMs * 2 ** Math.min(stalls, 4)));
  }
}

export class SmartScroller {
  private readonly seen = new Set<string>();
  private stalls = 0;
  private stopped = false;
  readonly pacer: AdaptivePacer;

  constructor(
    private readonly target: ScrollTarget,
    private readonly settings: ScrollSettings,
    private readonly clock: { now(): number; sleep(ms: number): Promise<void> } = {
      now: () => Date.now(),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    },
  ) {
    this.pacer = new AdaptivePacer(settings);
    for (const id of target.visibleMessageIds()) this.seen.add(id);
  }

  stop(): void {
    this.stopped = true;
  }

  /** Ids already visible when scanning started (to be processed too). */
  initialIds(): string[] {
    return [...this.seen];
  }

  /**
   * Perform ONE adaptive step: scroll up `batch` pages, wait for WhatsApp to
   * render/load, and report message ids that were not seen before.
   */
  async step(): Promise<ScrollProgress> {
    if (this.stopped) return { newIds: [], batch: 0, stalls: this.stalls, done: true, reason: 'stopped' };
    const started = this.clock.now();
    const batch = this.pacer.batch;
    for (let i = 0; i < batch; i++) {
      this.target.scrollUpOnePage();
      await this.target.waitForChange(Math.min(1200, this.pacer.delayMs));
    }
    // Let WhatsApp finish fetching older messages (spinner) – bounded wait.
    const deadline = this.clock.now() + Math.max(this.pacer.delayMs * 4, 4000);
    while (this.target.isLoading() && this.clock.now() < deadline) {
      await this.target.waitForChange(500);
    }
    const workMs = this.clock.now() - started;
    await this.clock.sleep(this.pacer.delayMs);

    const newIds = this.target.visibleMessageIds().filter((id) => !this.seen.has(id));
    newIds.forEach((id) => this.seen.add(id));

    if (newIds.length > 0) {
      this.stalls = 0;
      this.pacer.onSuccess(workMs);
      return { newIds, batch, stalls: 0, done: false };
    }
    if (this.target.reachedStart() && !this.target.isLoading()) {
      return { newIds, batch, stalls: this.stalls, done: true, reason: 'start-reached' };
    }
    this.stalls++;
    this.pacer.onStall(this.stalls);
    // At the top of the list `moved` is false while WhatsApp fetches older
    // pages, so only the retry budget decides when history is exhausted.
    if (this.stalls >= this.settings.maxRetries) {
      return { newIds, batch, stalls: this.stalls, done: true, reason: 'no-progress' };
    }
    return { newIds, batch, stalls: this.stalls, done: false };
  }
}
