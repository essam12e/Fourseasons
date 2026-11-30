/** Real `ScrollTarget` over WhatsApp Web's message panel (see smart-scroll engine). */
import type { ScrollTarget } from '../../engines/smart-scroll';
import { SEL } from './dom-selectors';

export class DomScrollTarget implements ScrollTarget {
  private container: HTMLElement | null = null;
  private saved: { id: string | null; offset: number; atBottom: boolean } | null = null;

  /** The actual scrolling element of the message list (not the document). */
  findContainer(): HTMLElement | null {
    if (this.container?.isConnected) return this.container;
    const main = document.querySelector(SEL.mainPanel);
    if (!main) return null;
    let best: HTMLElement | null = null;
    for (const el of main.querySelectorAll<HTMLElement>('div')) {
      if (el.scrollHeight <= el.clientHeight + 20) continue;
      const oy = getComputedStyle(el).overflowY;
      if (oy !== 'auto' && oy !== 'scroll') continue;
      if (!el.querySelector(SEL.messageRow)) continue;
      if (!best || el.scrollHeight > best.scrollHeight) best = el;
    }
    this.container = best;
    return best;
  }

  visibleMessageIds(): string[] {
    const c = this.findContainer();
    if (!c) return [];
    return [...c.querySelectorAll(SEL.messageRow)].map((r) => r.getAttribute('data-id') ?? '').filter(Boolean);
  }

  scrollUpOnePage(): boolean {
    const c = this.findContainer();
    if (!c) return false;
    const before = c.scrollTop;
    c.scrollTop = Math.max(0, before - Math.round(c.clientHeight * 0.85));
    if (c.scrollTop === before && before === 0) {
      // At the very top: nudge so WhatsApp's "load older" sentinel fires again.
      c.scrollTop = 1;
      c.scrollTop = 0;
      c.dispatchEvent(new Event('scroll'));
      return false;
    }
    return true;
  }

  isLoading(): boolean {
    const c = this.findContainer();
    return !!c?.querySelector(SEL.loading);
  }

  reachedStart(): boolean {
    const c = this.findContainer();
    return !!c && c.scrollTop <= 2 && !!c.querySelector(SEL.startOfChat);
  }

  waitForChange(timeoutMs: number): Promise<boolean> {
    const c = this.findContainer();
    if (!c) return new Promise((r) => setTimeout(() => r(false), timeoutMs));
    return new Promise((resolve) => {
      const obs = new MutationObserver(() => {
        obs.disconnect();
        clearTimeout(t);
        resolve(true);
      });
      const t = setTimeout(() => {
        obs.disconnect();
        resolve(false);
      }, timeoutMs);
      obs.observe(c, { childList: true, subtree: true });
    });
  }

  saveUserPosition(): void {
    const c = this.findContainer();
    if (!c) return;
    const atBottom = c.scrollHeight - c.scrollTop - c.clientHeight < 40;
    const top = c.getBoundingClientRect().top;
    const anchor = [...c.querySelectorAll(SEL.messageRow)].find((r) => r.getBoundingClientRect().top >= top);
    this.saved = { id: anchor?.getAttribute('data-id') ?? null, offset: anchor ? anchor.getBoundingClientRect().top - top : 0, atBottom };
  }

  restoreUserPosition(): void {
    const c = this.findContainer();
    const s = this.saved;
    this.saved = null;
    if (!c || !s) return;
    if (s.atBottom) {
      c.scrollTop = c.scrollHeight;
      return;
    }
    const row = s.id ? c.querySelector(`[data-id="${CSS.escape(s.id)}"]`) : null;
    if (row) {
      const top = c.getBoundingClientRect().top;
      c.scrollTop += row.getBoundingClientRect().top - top - s.offset;
    } else {
      c.scrollTop = c.scrollHeight;
    }
  }
}
