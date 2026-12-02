/**
 * Simulated WhatsApp Web behind the `WhatsAppBridge` interface used by the
 * engine. Holds chats with ordered messages and media bytes, supports
 * history paging (WA-JS semantics: newest `count` messages before an id),
 * disconnection, media failures and download counting.
 */
import type { WhatsAppBridge } from '../../src/whatsapp/bridge-client';
import type { ChatInfo, ScrollSettings, WaMessage } from '../../src/types';
import type { FetchResult, PageEvent, ScrollResult } from '../../src/whatsapp/protocol';
import type { ObserverConfig } from '../../src/engines/message-observer';
import { shouldForward } from '../../src/engines/message-observer';

let bridgeSeq = 0;

export class FakeWhatsApp {
  readonly chats = new Map<string, { info: ChatInfo; messages: WaMessage[] }>();
  readonly media = new Map<string, Uint8Array>();
  downloads = new Map<string, number>();
  /** Fail downloads of these message ids this many times. */
  failures = new Map<string, { count: number; error: string }>();
  /** Messages older than this index are only "on the phone" (not available). */
  historyLimit = Infinity;
  private seq = 0;
  private clock = 1_700_000_000;

  addChat(id: string, name: string): ChatInfo {
    const info = { id, name, isGroup: id.endsWith('@g.us') };
    this.chats.set(id, { info, messages: [] });
    return info;
  }

  addMessage(chatId: string, opts: { caption?: string; image?: Uint8Array; fromMe?: boolean; text?: string; mediaHash?: string; ts?: number }): WaMessage {
    const chat = this.chats.get(chatId)!;
    const n = ++this.seq;
    const msg: WaMessage = {
      id: `${opts.fromMe ? 'true' : 'false'}_${chatId}_MSG${String(n).padStart(6, '0')}`,
      chatId,
      fromMe: !!opts.fromMe,
      timestamp: opts.ts ?? (this.clock += 7),
      type: opts.image ? 'image' : 'chat',
      isImage: !!opts.image,
      mimetype: opts.image ? 'image/jpeg' : undefined,
      caption: opts.image ? opts.caption ?? '' : '',
      mediaHash: opts.mediaHash,
      size: opts.image?.length,
    };
    chat.messages.push(msg);
    if (opts.image) this.media.set(msg.id, opts.image);
    return msg;
  }

  totalDownloads(): number {
    return [...this.downloads.values()].reduce((a, b) => a + b, 0);
  }
}

export class FakeBridge implements WhatsAppBridge {
  readonly id = `fake-${++bridgeSeq}`;
  alive = true;
  observer: ObserverConfig | null = null;
  activeChatId: string | null = null;
  supportsHistory = true;
  scrollCalls = 0;

  constructor(readonly wa: FakeWhatsApp, private readonly emit: (bridge: FakeBridge, e: PageEvent) => Promise<void> | void) {}

  isAlive(): boolean {
    return this.alive;
  }

  async connect(activeChatId: string | null): Promise<void> {
    this.activeChatId = activeChatId;
    await this.emit(this, { ev: 'status', status: { state: 'connected', adapter: 'wajs', version: 'test' } });
    const chat = activeChatId ? this.wa.chats.get(activeChatId)?.info ?? null : null;
    await this.emit(this, { ev: 'activeChat', chat });
  }

  /** Deliver a new live message the way the page observer would. */
  async deliver(msg: WaMessage): Promise<void> {
    if (!this.observer || !shouldForward(msg, { ...this.observer, activeChatId: this.activeChatId })) return;
    await this.emit(this, { ev: 'messages', messages: [msg] });
  }

  async deliverBatch(msgs: WaMessage[]): Promise<void> {
    const cfg = this.observer ? { ...this.observer, activeChatId: this.activeChatId } : null;
    const forwarded = msgs.filter((m) => cfg && shouldForward(m, cfg));
    if (forwarded.length) await this.emit(this, { ev: 'messages', messages: forwarded });
  }

  private ensureAlive(): void {
    if (!this.alive) throw new Error('WhatsApp bridge disconnected');
  }

  async listChats(): Promise<ChatInfo[]> {
    this.ensureAlive();
    return [...this.wa.chats.values()].map((c) => c.info);
  }
  async getActiveChat(): Promise<ChatInfo | null> {
    return this.activeChatId ? this.wa.chats.get(this.activeChatId)!.info : null;
  }
  /** Index of the message shown at the top of the open chat (audit start). */
  topIndex = 0;
  async topVisibleMessage(chatId: string): Promise<WaMessage | null> {
    if (chatId !== this.activeChatId) return null;
    const m = this.wa.chats.get(chatId)?.messages[this.topIndex];
    return m ? { ...m } : null;
  }
  async fetchMessages(chatId: string, opts: { before?: string; count: number; direction?: 'before' | 'after' }): Promise<FetchResult> {
    this.ensureAlive();
    if (!this.supportsHistory) return { messages: [], adapter: 'dom', supported: false };
    const all = this.wa.chats.get(chatId)?.messages ?? [];
    if (opts.direction === 'after') {
      const i = opts.before ? all.findIndex((m) => m.id === opts.before) : -1;
      return { messages: all.slice(i + 1, i + 1 + opts.count).map((m) => ({ ...m })), adapter: 'wajs', supported: true };
    }
    const available = all.filter((_, i) => i >= all.length - this.wa.historyLimit);
    const end = opts.before ? available.findIndex((m) => m.id === opts.before) : available.length;
    if (end < 0) return { messages: [], adapter: 'wajs', supported: true };
    const start = Math.max(0, end - opts.count);
    return { messages: available.slice(start, end).map((m) => ({ ...m })), adapter: 'wajs', supported: true };
  }
  /** When false, `recentMessages` behaves like a tab that cannot answer (live events only). */
  recentWorks = true;
  async recentMessages(chatId: string, count: number): Promise<WaMessage[]> {
    this.ensureAlive();
    if (!this.recentWorks) throw new Error('busy');
    const all = this.wa.chats.get(chatId)?.messages ?? [];
    return all.slice(-count).map((m) => ({ ...m }));
  }
  async scrollOlder(chatId: string, _reset: boolean, _s: ScrollSettings): Promise<ScrollResult> {
    this.scrollCalls++;
    return { messages: [], done: true, reason: 'start-reached', batch: 1, chatOpen: chatId === this.activeChatId };
  }
  async scrollFinish(): Promise<void> {}
  async setObserver(config: ObserverConfig): Promise<void> {
    this.observer = config;
  }
  async downloadMedia(msgId: string): Promise<Uint8Array> {
    this.ensureAlive();
    this.wa.downloads.set(msgId, (this.wa.downloads.get(msgId) ?? 0) + 1);
    const f = this.wa.failures.get(msgId);
    if (f && f.count > 0) {
      f.count--;
      throw new Error(f.error);
    }
    const bytes = this.wa.media.get(msgId);
    if (!bytes) throw new Error('media_not_found');
    return bytes.slice();
  }
}
