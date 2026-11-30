import { describe, expect, it } from 'vitest';
import { SmartScroller, type ScrollTarget } from '../../src/engines/smart-scroll';

/**
 * Simulated WhatsApp virtualised, reverse-infinite list: only a window of
 * ~30 rows is rendered; reaching the top triggers an async load of an older
 * page (with a configurable latency) until history runs out.
 */
class VirtualList implements ScrollTarget {
  loaded: string[];
  windowStart: number;
  loading = false;
  private listeners: Array<() => void> = [];
  loadsRequested = 0;
  savedPos: number | null = null;
  restored = false;

  constructor(
    private remaining: number,
    private readonly pageSize = 20,
    private readonly latencyMs = 5,
    private readonly windowSize = 30,
    private readonly stallLoads = 0,
  ) {
    this.loaded = Array.from({ length: 40 }, (_, i) => `m${remaining + i}`);
    this.windowStart = this.loaded.length - windowSize;
  }
  visibleMessageIds(): string[] {
    return this.loaded.slice(Math.max(0, this.windowStart), this.windowStart + this.windowSize);
  }
  scrollUpOnePage(): boolean {
    if (this.windowStart > 0) {
      this.windowStart = Math.max(0, this.windowStart - 10);
      this.notify();
      return true;
    }
    if (!this.loading && this.remaining > 0) {
      this.loading = true;
      this.loadsRequested++;
      setTimeout(() => {
        if (this.loadsRequested <= this.stallLoads) {
          this.loading = false; // network hiccup: nothing loaded
          return;
        }
        const n = Math.min(this.pageSize, this.remaining);
        const older = Array.from({ length: n }, (_, i) => `m${this.remaining - n + i}`);
        this.remaining -= n;
        this.loaded = [...older, ...this.loaded];
        this.windowStart += n - 10; // WhatsApp keeps the anchor row in place
        this.loading = false;
        this.notify();
      }, this.latencyMs);
    }
    return false;
  }
  isLoading(): boolean {
    return this.loading;
  }
  reachedStart(): boolean {
    return this.remaining === 0 && this.windowStart === 0;
  }
  waitForChange(timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), timeoutMs);
      this.listeners.push(() => {
        clearTimeout(t);
        resolve(true);
      });
    });
  }
  private notify() {
    const l = this.listeners;
    this.listeners = [];
    l.forEach((f) => f());
  }
  saveUserPosition() {
    this.savedPos = this.windowStart;
  }
  restoreUserPosition() {
    if (this.savedPos !== null) this.windowStart = this.savedPos;
    this.restored = true;
  }
}

const fast = { minBatch: 1, maxBatch: 4, delayMs: 2, maxRetries: 4 };

async function scanAll(list: VirtualList, settings = fast, maxSteps = 500) {
  const s = new SmartScroller(list, settings);
  const seen = new Set(s.initialIds());
  let steps = 0;
  let last;
  do {
    last = await s.step();
    last.newIds.forEach((id) => {
      expect(seen.has(id)).toBe(false); // never reported twice
      seen.add(id);
    });
    steps++;
  } while (!last.done && steps < maxSteps);
  return { seen, steps, last, scroller: s };
}

describe('smart scroll (12, 13)', () => {
  it('scrolls a virtualised list to the start without skipping messages', async () => {
    const list = new VirtualList(200);
    const { seen, last, steps } = await scanAll(list);
    expect(last.done).toBe(true);
    expect(last.reason).toBe('start-reached');
    expect(seen.size).toBe(240);
    for (let i = 0; i < 240; i++) expect(seen.has(`m${i}`)).toBe(true);
    expect(steps).toBeLessThan(500);
  });

  it('stops (no infinite loop) when loading stops producing messages', async () => {
    const list = new VirtualList(1_000_000, 20, 1, 30, Infinity); // every load stalls
    const { last, steps } = await scanAll(list);
    expect(last.done).toBe(true);
    expect(last.reason).toBe('no-progress');
    expect(steps).toBeLessThanOrEqual(fast.maxRetries + 6);
  });

  it('recovers from temporary stalls (slow network) and adapts batch size', async () => {
    const list = new VirtualList(100, 20, 3, 30, 2);
    const { seen, last } = await scanAll(list, { ...fast, maxRetries: 6 });
    expect(last.reason).toBe('start-reached');
    expect(seen.size).toBe(140);
  });

  it('grows the batch while loading is fast and resets it after a stall', async () => {
    const s = new SmartScroller(new VirtualList(500), fast);
    await s.step();
    await s.step();
    expect(s.pacer.batch).toBeGreaterThan(1);
    s.pacer.onStall(1);
    expect(s.pacer.batch).toBe(1);
    expect(s.pacer.delayMs).toBeGreaterThan(fast.delayMs);
  });

  it('can be stopped and preserves the user position', async () => {
    const list = new VirtualList(100);
    list.saveUserPosition();
    const s = new SmartScroller(list, fast);
    await s.step();
    s.stop();
    expect((await s.step()).reason).toBe('stopped');
    list.restoreUserPosition();
    expect(list.windowStart).toBe(10);
  });
});
