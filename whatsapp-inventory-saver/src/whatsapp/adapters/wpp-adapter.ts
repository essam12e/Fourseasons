/**
 * Primary adapter: WA-JS (WPPConnect). Uses WhatsApp Web's own internal
 * modules through WA-JS – message events, message history queries and the
 * native media download (full-quality decrypted original, with WhatsApp's own
 * re-upload request for expired media).
 */
import type { ChatInfo, WaConnectionState, WaMessage } from '../../types';
import { normalizeChat, normalizeWppMessage } from './normalize';

/* eslint-disable @typescript-eslint/no-explicit-any */
type WPPGlobal = any;

function wpp(): WPPGlobal | undefined {
  return (window as any).WPP;
}

export class WppAdapter {
  private subscribed = false;

  constructor(
    private readonly onMessage: (m: WaMessage) => void,
    private readonly onActiveChat: (c: ChatInfo | null) => void,
    private readonly onStatusHint: () => void,
  ) {}

  static isLoaded(): boolean {
    return !!wpp();
  }

  isReady(): boolean {
    const W = wpp();
    return !!W && W.isReady === true;
  }

  version(): string | undefined {
    return wpp()?.version;
  }

  /** Subscribe to WA-JS events exactly once (safe to call repeatedly). */
  init(): void {
    const W = wpp();
    if (!W || this.subscribed || !this.isReady()) return;
    this.subscribed = true;
    W.on('chat.new_message', (msg: unknown) => {
      try {
        const m = normalizeWppMessage(msg);
        if (m) this.onMessage(m);
      } catch {
        /* never break WhatsApp's own event loop */
      }
    });
    W.on('chat.active_chat', (chat: unknown) => this.onActiveChat(normalizeChat(chat)));
    for (const ev of ['conn.main_ready', 'conn.authenticated', 'conn.logout', 'conn.online', 'conn.main_loaded']) {
      try {
        W.on(ev, () => this.onStatusHint());
      } catch {
        /* event may not exist in this WA-JS version */
      }
    }
  }

  connectionState(): WaConnectionState {
    const W = wpp();
    if (!W || !this.isReady()) return 'loading';
    const safe = <T,>(fn: () => T): T | undefined => {
      try {
        return fn();
      } catch {
        return undefined;
      }
    };
    // NOTE: WA-JS's isMainReady() is a flag set only by the 'conn.main_ready'
    // event. When WA-JS is injected after WhatsApp finished booting (our case),
    // that event never fires and the flag stays false forever. So we combine
    // several independent signals instead of trusting that flag alone.
    const mainReady = safe(() => W.conn.isMainReady?.()) === true;
    const mainLoaded = safe(() => W.conn.isMainLoaded?.()) === true;
    const authenticated = safe(() => W.conn.isAuthenticated?.()) === true;
    const chatsLoaded = (safe(() => W.whatsapp?.ChatStore?.getModelsArray?.().length) ?? 0) > 0;
    const uiReady = !!document.querySelector('#pane-side');
    const up = mainReady || mainLoaded || chatsLoaded || uiReady || (authenticated && !!this.activeChat());
    if (!up) {
      const qrVisible = !!document.querySelector('canvas[aria-label], div[data-ref] canvas, [data-ref]');
      return qrVisible && !authenticated ? 'qr' : 'loading';
    }
    // Only an explicit "offline" from WhatsApp counts as disconnected.
    const online = safe(() => W.conn.isOnline?.());
    return online === false ? 'disconnected' : 'connected';
  }

  activeChat(): ChatInfo | null {
    try {
      return normalizeChat(wpp()?.chat.getActiveChat());
    } catch {
      return null;
    }
  }

  async listChats(): Promise<ChatInfo[]> {
    const chats: unknown[] = await wpp().chat.list({ count: 1000 });
    return chats.map(normalizeChat).filter((c): c is ChatInfo => !!c);
  }

  async fetchMessages(chatId: string, before: string | undefined, count: number, direction: 'before' | 'after' = 'before'): Promise<WaMessage[]> {
    const raw: unknown[] = await wpp().chat.getMessages(chatId, { count, direction, ...(before ? { id: before } : {}) });
    return raw.map(normalizeWppMessage).filter((m): m is WaMessage => !!m && m.chatId === chatId);
  }

  /**
   * Oldest message WhatsApp has loaded for a chat. After the user scrolls up to
   * the start point, WhatsApp has loaded the chat from there, so this is the
   * top of what the user sees (independent of WhatsApp's page markup).
   */
  oldestLoadedMessage(chatId: string): WaMessage | null {
    try {
      const W = wpp();
      const chat = W.chat.get?.(chatId) ?? W.whatsapp?.ChatStore?.get?.(chatId);
      const msgs: any[] = chat?.msgs?.getModelsArray?.() ?? chat?.msgs?.models ?? [];
      const normalized = msgs.map(normalizeWppMessage).filter((m): m is WaMessage => !!m && m.chatId === chatId);
      normalized.sort((a, b) => a.timestamp - b.timestamp);
      return normalized[0] ?? null;
    } catch {
      return null;
    }
  }

  async getMessage(msgId: string): Promise<WaMessage | null> {
    try {
      return normalizeWppMessage(await wpp().chat.getMessageById(msgId));
    } catch {
      return null;
    }
  }

  async downloadMedia(msgId: string): Promise<ArrayBuffer> {
    const blob: Blob = await wpp().chat.downloadMedia(msgId);
    if (!blob || typeof (blob as Blob).arrayBuffer !== 'function') throw new Error('original unavailable: no media blob');
    return blob.arrayBuffer();
  }
}
