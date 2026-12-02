/**
 * Engine-side client of the compatibility layer (runs in the offscreen
 * document). Wraps a chrome.runtime.Port with request/response, timeouts and
 * chunked binary transfer.
 */
import type { ChatInfo, ScrollSettings, WaMessage } from '../types';
import type { ObserverConfig } from '../engines/message-observer';
import type { MediaSource } from '../engines/media-downloader';
import { base64ToBytes } from '../utils/bytes';
import type { FetchResult, PageCommand, PageEvent, PortToContent, PortToEngine, ScrollResult } from './protocol';

export interface WhatsAppBridge extends MediaSource {
  readonly id: string;
  listChats(): Promise<ChatInfo[]>;
  getActiveChat(): Promise<ChatInfo | null>;
  /** `before` is the anchor id; with direction 'after' messages NEWER than the anchor are returned. */
  fetchMessages(chatId: string, opts: { before?: string; count: number; direction?: 'before' | 'after' }): Promise<FetchResult>;
  /** First message visible at the top of the open chat (start point of the audit). */
  topVisibleMessage(chatId: string): Promise<WaMessage | null>;
  /** Newest messages of a chat: WA-JS – the last `count`; DOM – rows that appeared after the chat was opened. */
  recentMessages(chatId: string, count: number): Promise<WaMessage[]>;
  scrollOlder(chatId: string, reset: boolean, settings: ScrollSettings): Promise<ScrollResult>;
  scrollFinish(): Promise<void>;
  setObserver(config: ObserverConfig): Promise<void>;
  isAlive(): boolean;
}

export class BridgeDisconnectedError extends Error {
  constructor() {
    super('WhatsApp bridge disconnected');
    this.name = 'BridgeDisconnectedError';
  }
}

interface Pending {
  resolve(v: unknown): void;
  reject(e: Error): void;
  timer: ReturnType<typeof setTimeout>;
  chunks: string[];
}

let seq = 0;

export class PortBridge implements WhatsAppBridge {
  readonly id = `bridge-${Date.now()}-${++seq}`;
  private alive = true;
  private readonly pending = new Map<string, Pending>();
  private counter = 0;

  constructor(
    private readonly port: chrome.runtime.Port,
    private readonly onEvent: (event: PageEvent) => void,
    private readonly onClose: () => void,
  ) {
    port.onMessage.addListener((m: PortToEngine) => this.handle(m));
    port.onDisconnect.addListener(() => this.close());
  }

  isAlive(): boolean {
    return this.alive;
  }

  send(msg: PortToContent): void {
    if (!this.alive) return;
    try {
      this.port.postMessage(msg);
    } catch {
      this.close();
    }
  }

  private close(): void {
    if (!this.alive) return;
    this.alive = false;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new BridgeDisconnectedError());
    }
    this.pending.clear();
    this.onClose();
  }

  disconnect(): void {
    try {
      this.port.disconnect();
    } catch {
      /* ignore */
    }
    this.close();
  }

  private handle(m: PortToEngine): void {
    if (m.t === 'event') {
      this.onEvent(m.event);
      return;
    }
    if (m.t === 'chunk') {
      const p = this.pending.get(m.id);
      if (p) p.chunks[m.seq] = m.data;
      return;
    }
    if (m.t === 'result') {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (!m.ok) return p.reject(new Error(m.error ?? 'bridge error'));
      if (m.chunks !== undefined) {
        const parts = p.chunks.slice(0, m.chunks);
        if (parts.length !== m.chunks || parts.some((c) => c === undefined)) return p.reject(new Error('incomplete media transfer'));
        const decoded = parts.map(base64ToBytes);
        const total = decoded.reduce((n, b) => n + b.length, 0);
        if (m.size !== undefined && total !== m.size) return p.reject(new Error('media transfer size mismatch'));
        const out = new Uint8Array(total);
        let off = 0;
        for (const b of decoded) {
          out.set(b, off);
          off += b.length;
        }
        return p.resolve(out);
      }
      p.resolve(m.result);
    }
  }

  private request<T>(command: PageCommand, timeoutMs = 30_000): Promise<T> {
    if (!this.alive) return Promise.reject(new BridgeDisconnectedError());
    const id = `${this.id}-${++this.counter}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`bridge timeout: ${command.cmd}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer, chunks: [] });
      this.send({ t: 'cmd', id, command });
    });
  }

  listChats(): Promise<ChatInfo[]> {
    return this.request({ cmd: 'listChats' });
  }
  getActiveChat(): Promise<ChatInfo | null> {
    return this.request({ cmd: 'getActiveChat' });
  }
  fetchMessages(chatId: string, opts: { before?: string; count: number; direction?: 'before' | 'after' }): Promise<FetchResult> {
    return this.request({ cmd: 'fetchMessages', chatId, before: opts.before, count: opts.count, direction: opts.direction }, 60_000);
  }
  topVisibleMessage(chatId: string): Promise<WaMessage | null> {
    return this.request({ cmd: 'topVisibleMessage', chatId });
  }
  recentMessages(chatId: string, count: number): Promise<WaMessage[]> {
    return this.request({ cmd: 'recentMessages', chatId, count }, 20_000);
  }
  scrollOlder(chatId: string, reset: boolean, settings: ScrollSettings): Promise<ScrollResult> {
    return this.request({ cmd: 'scrollOlder', chatId, reset, settings }, 120_000);
  }
  async scrollFinish(): Promise<void> {
    await this.request({ cmd: 'scrollFinish' });
  }
  async setObserver(config: ObserverConfig): Promise<void> {
    await this.request({ cmd: 'setObserver', config });
  }
  downloadMedia(msgId: string): Promise<Uint8Array> {
    return this.request({ cmd: 'downloadMedia', msgId }, 180_000);
  }
}
