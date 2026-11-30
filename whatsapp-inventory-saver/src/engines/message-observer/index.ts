/**
 * Message Observer
 * ----------------
 * Adapter-agnostic logic that sits between the WhatsApp compatibility layer
 * and the engine:
 *  - privacy filter: only chats the user is monitoring are forwarded
 *    (active chat in Mode A, the selected chats in Mode B);
 *  - in-memory de-duplication (WA-JS and the DOM fallback may both report the
 *    same message, and WhatsApp re-emits messages on reconnect);
 *  - burst handling: messages arriving close together are flushed in order.
 * Permanent de-duplication happens in the engine (IndexedDB).
 */
import type { MonitoringMode, WaMessage } from '../../types';

export interface ObserverConfig {
  enabled: boolean;
  mode: MonitoringMode;
  selectedChatIds: string[];
  activeChatId: string | null;
  includeOwnMessages: boolean;
}

export const DISABLED_OBSERVER: ObserverConfig = {
  enabled: false,
  mode: 'active',
  selectedChatIds: [],
  activeChatId: null,
  includeOwnMessages: true,
};

export function isChatMonitored(chatId: string, cfg: ObserverConfig): boolean {
  if (!cfg.enabled) return false;
  if (cfg.mode === 'active') return !!cfg.activeChatId && cfg.activeChatId === chatId;
  return cfg.selectedChatIds.includes(chatId);
}

export function shouldForward(msg: WaMessage, cfg: ObserverConfig): boolean {
  if (!isChatMonitored(msg.chatId, cfg)) return false;
  if (msg.fromMe && !cfg.includeOwnMessages) return false;
  return true;
}

/** Bounded LRU set of message ids. */
export class RecentIds {
  private readonly ids = new Map<string, true>();
  constructor(private readonly capacity = 5000) {}
  /** Returns true the first time an id is seen. */
  add(id: string): boolean {
    if (this.ids.has(id)) {
      this.ids.delete(id);
      this.ids.set(id, true);
      return false;
    }
    this.ids.set(id, true);
    if (this.ids.size > this.capacity) {
      const oldest = this.ids.keys().next().value as string;
      this.ids.delete(oldest);
    }
    return true;
  }
  has(id: string): boolean {
    return this.ids.has(id);
  }
}

export class MessageObserver {
  private cfg: ObserverConfig = DISABLED_OBSERVER;
  private readonly recent = new RecentIds();
  private buffer: WaMessage[] = [];
  private scheduled = false;

  constructor(private readonly emit: (batch: WaMessage[]) => void) {}

  setConfig(cfg: ObserverConfig): void {
    this.cfg = cfg;
  }
  get config(): ObserverConfig {
    return this.cfg;
  }

  /** Feed a raw (already normalised) message from any adapter. */
  push(msg: WaMessage | null): void {
    if (!msg || !msg.id || !msg.chatId) return;
    if (!shouldForward(msg, this.cfg)) return;
    // Media messages can be reported before the caption/hash is complete; only
    // de-duplicate once we forward.
    if (!this.recent.add(msg.id)) return;
    this.buffer.push(msg);
    if (!this.scheduled) {
      this.scheduled = true;
      queueMicrotask(() => this.flush());
    }
  }

  private flush(): void {
    this.scheduled = false;
    const batch = this.buffer.sort((a, b) => a.timestamp - b.timestamp || (a.order ?? 0) - (b.order ?? 0));
    this.buffer = [];
    if (batch.length) this.emit(batch);
  }
}
