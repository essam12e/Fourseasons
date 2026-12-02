/**
 * Wire protocol of the WhatsApp compatibility layer.
 *
 *  page-bridge (MAIN world, WA-JS + DOM adapters)
 *      ⇅ window.postMessage  (channel PAGE_CHANNEL)
 *  content script (ISOLATED world)
 *      ⇅ chrome.runtime.Port "wis-bridge"
 *  engine (offscreen document)
 *
 * Only this file and whatsapp/adapters/* know anything about WhatsApp Web
 * internals; when WhatsApp changes, only the adapters need updating.
 */
import type { AdapterKind, ChatInfo, ScrollSettings, WaConnectionState, WaMessage } from '../types';
import type { ObserverConfig } from '../engines/message-observer';

export const PAGE_CHANNEL = 'wis-bridge-v1';
export const PORT_NAME = 'wis-bridge';
export const CHUNK_SIZE = 512 * 1024;

export type PageCommand =
  | { cmd: 'getStatus' }
  | { cmd: 'listChats' }
  | { cmd: 'getActiveChat' }
  | { cmd: 'fetchMessages'; chatId: string; before?: string; count: number; direction?: 'before' | 'after' }
  | { cmd: 'topVisibleMessage'; chatId: string }
  /** Newest messages of a chat (live safety net, polled every few seconds). */
  | { cmd: 'recentMessages'; chatId: string; count: number }
  | { cmd: 'downloadMedia'; msgId: string }
  | { cmd: 'scrollOlder'; chatId: string; reset: boolean; settings: ScrollSettings }
  | { cmd: 'scrollFinish' }
  | { cmd: 'setObserver'; config: ObserverConfig };

export interface StatusPayload {
  state: WaConnectionState;
  adapter: AdapterKind;
  version?: string;
}

export interface FetchResult {
  messages: WaMessage[];
  adapter: AdapterKind;
  /** False when the adapter cannot page history by id (DOM fallback). */
  supported: boolean;
}

export interface ScrollResult {
  messages: WaMessage[];
  done: boolean;
  reason?: string;
  batch: number;
  /** False when the requested chat is not the chat open in the UI. */
  chatOpen: boolean;
}

export type PageEvent =
  | { ev: 'status'; status: StatusPayload }
  | { ev: 'messages'; messages: WaMessage[] }
  | { ev: 'activeChat'; chat: ChatInfo | null };

/** Envelopes on window.postMessage. */
export type PageEnvelope =
  | { channel: typeof PAGE_CHANNEL; dir: 'to-page'; id: string; command: PageCommand }
  | { channel: typeof PAGE_CHANNEL; dir: 'to-content'; id: string; ok: boolean; result?: unknown; error?: string }
  | { channel: typeof PAGE_CHANNEL; dir: 'to-content'; event: PageEvent };

/** Messages on the runtime port. */
export type PortToEngine =
  | { t: 'hello'; url: string; visible: boolean }
  | { t: 'event'; event: PageEvent }
  | { t: 'result'; id: string; ok: boolean; result?: unknown; error?: string; chunks?: number; size?: number }
  | { t: 'chunk'; id: string; seq: number; data: string };

export type PortToContent =
  | { t: 'cmd'; id: string; command: PageCommand }
  | { t: 'reject'; reason: 'duplicate-tab' }
  | { t: 'accepted' };

/** Parse a serialised WhatsApp message key `fromMe_remote_id[_participant]`. */
export function parseMsgKey(key: string): { fromMe: boolean; remote: string; id: string } | null {
  const parts = key.split('_');
  if (parts.length < 3) return null;
  const [fromMe, remote, id] = parts as [string, string, string];
  if (fromMe !== 'true' && fromMe !== 'false') return null;
  if (!remote.includes('@')) return null;
  return { fromMe: fromMe === 'true', remote, id };
}
