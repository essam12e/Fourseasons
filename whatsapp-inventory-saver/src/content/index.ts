/**
 * Content script (ISOLATED world) on web.whatsapp.com.
 * A thin, stateless relay between the page bridge (MAIN world) and the engine
 * (offscreen document). Reconnects automatically when the engine restarts.
 */
import { CHUNK_SIZE, PAGE_CHANNEL, PORT_NAME, type PageCommand, type PageEnvelope, type PortToContent, type PortToEngine } from '../whatsapp/protocol';
import { bytesToBase64 } from '../utils/bytes';
import { sleep } from '../utils/backoff';

let port: chrome.runtime.Port | null = null;
let rejected = false;
let reconnectAttempt = 0;
const pagePending = new Map<string, (env: Extract<PageEnvelope, { ok: boolean }>) => void>();
let counter = 0;

function contextValid(): boolean {
  try {
    return !!chrome.runtime?.id;
  } catch {
    return false;
  }
}

function sendToEngine(msg: PortToEngine): void {
  try {
    port?.postMessage(msg);
  } catch {
    /* port closed – reconnect logic handles it */
  }
}

function callPage(command: PageCommand): Promise<Extract<PageEnvelope, { ok: boolean }>> {
  const id = `c${Date.now()}-${++counter}`;
  return new Promise((resolve) => {
    pagePending.set(id, resolve);
    const env: PageEnvelope = { channel: PAGE_CHANNEL, dir: 'to-page', id, command };
    window.postMessage(env, window.location.origin);
  });
}

window.addEventListener('message', (e: MessageEvent) => {
  if (e.source !== window) return;
  const data = e.data as PageEnvelope | undefined;
  if (!data || data.channel !== PAGE_CHANNEL || data.dir !== 'to-content') return;
  if ('event' in data) {
    sendToEngine({ t: 'event', event: data.event });
    return;
  }
  const resolve = pagePending.get(data.id);
  if (resolve) {
    pagePending.delete(data.id);
    resolve(data);
  }
});

async function relayCommand(id: string, command: PageCommand): Promise<void> {
  const res = await callPage(command);
  if (!res.ok) {
    sendToEngine({ t: 'result', id, ok: false, error: res.error });
    return;
  }
  if (res.result instanceof ArrayBuffer) {
    // Binary media: send in base64 chunks (runtime messaging is JSON-only).
    const bytes = new Uint8Array(res.result);
    let seq = 0;
    for (let off = 0; off < bytes.length; off += CHUNK_SIZE) {
      sendToEngine({ t: 'chunk', id, seq: seq++, data: bytesToBase64(bytes.subarray(off, off + CHUNK_SIZE)) });
    }
    sendToEngine({ t: 'result', id, ok: true, chunks: seq, size: bytes.length });
    return;
  }
  sendToEngine({ t: 'result', id, ok: true, result: res.result });
}

async function announceState(): Promise<void> {
  const status = await callPage({ cmd: 'getStatus' });
  if (status.ok) sendToEngine({ t: 'event', event: { ev: 'status', status: status.result as never } });
  const chat = await callPage({ cmd: 'getActiveChat' });
  if (chat.ok) sendToEngine({ t: 'event', event: { ev: 'activeChat', chat: (chat.result ?? null) as never } });
}

async function connect(): Promise<void> {
  while (contextValid()) {
    try {
      // Make sure the engine (offscreen document) exists before connecting.
      await chrome.runtime.sendMessage({ kind: 'sw.ensureEngine' });
      const p = chrome.runtime.connect({ name: PORT_NAME });
      port = p;
      const closed = new Promise<void>((resolve) => p.onDisconnect.addListener(() => resolve()));
      p.onMessage.addListener((msg: PortToContent) => {
        if (msg.t === 'cmd') void relayCommand(msg.id, msg.command);
        else if (msg.t === 'reject') {
          rejected = true;
          console.warn('[WIS] Another WhatsApp tab is already connected to WhatsApp Inventory Saver.');
        } else if (msg.t === 'accepted') {
          reconnectAttempt = 0;
          void announceState();
        }
      });
      sendToEngine({ t: 'hello', url: location.href, visible: document.visibilityState === 'visible' });
      await closed;
      port = null;
    } catch {
      port = null;
    }
    if (!contextValid()) break;
    if (rejected) {
      // Another tab owns the engine; try again later in case it is closed.
      await sleep(15_000);
      rejected = false;
      continue;
    }
    reconnectAttempt++;
    await sleep(Math.min(30_000, 1000 * 2 ** Math.min(reconnectAttempt, 5)));
  }
}

void connect();
