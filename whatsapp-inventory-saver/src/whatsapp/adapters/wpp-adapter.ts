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
    try {
      const authenticated = W.conn.isAuthenticated?.() ?? false;
      if (!authenticated) return document.querySelector('canvas') ? 'qr' : 'loading';
      const mainReady = W.conn.isMainReady?.() ?? true;
      if (!mainReady) return 'loading';
      const online = typeof W.conn.isOnline === 'function' ? W.conn.isOnline() : true;
      return online === false ? 'disconnected' : 'connected';
    } catch {
      return 'loading';
    }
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

  async fetchMessages(chatId: string, before: string | undefined, count: number): Promise<WaMessage[]> {
    const raw: unknown[] = await wpp().chat.getMessages(chatId, { count, direction: 'before', ...(before ? { id: before } : {}) });
    return raw.map(normalizeWppMessage).filter((m): m is WaMessage => !!m && m.chatId === chatId);
  }

  async downloadMedia(msgId: string): Promise<ArrayBuffer> {
    const blob: Blob = await wpp().chat.downloadMedia(msgId);
    if (!blob || typeof (blob as Blob).arrayBuffer !== 'function') throw new Error('original unavailable: no media blob');
    return blob.arrayBuffer();
  }
}
