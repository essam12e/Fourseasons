/**
 * Page bridge – runs in WhatsApp Web's MAIN world (after WA-JS).
 * Chooses the adapter (WA-JS first, DOM fallback), runs the message observer
 * (privacy filter + burst handling) and answers engine commands that arrive
 * through the content script.
 */
import type { AdapterKind, ChatInfo, WaConnectionState, WaMessage } from '../../types';
import { MessageObserver } from '../../engines/message-observer';
import { SmartScroller } from '../../engines/smart-scroll';
import { errorMessage } from '../../utils/logger';
import { DomAdapter } from '../adapters/dom-adapter';
import { DomScrollTarget } from '../adapters/dom-scroll-target';
import { WppAdapter } from '../adapters/wpp-adapter';
import { PAGE_CHANNEL, type FetchResult, type PageCommand, type PageEnvelope, type PageEvent, type ScrollResult, type StatusPayload } from '../protocol';

const WPP_TIMEOUT_MS = 45_000;
const TICK_MS = 2_000;

declare global {
  interface Window {
    __wisBridgeLoaded?: boolean;
  }
}

if (!window.__wisBridgeLoaded) {
  window.__wisBridgeLoaded = true;
  startBridge();
}

function startBridge(): void {
  const startedAt = Date.now();
  let adapter: AdapterKind = 'none';
  let lastStatus = '';
  let activeChat: ChatInfo | null = null;
  let scroller: SmartScroller | null = null;
  let scrollTarget: DomScrollTarget | null = null;

  const post = (event: PageEvent) => {
    const env: PageEnvelope = { channel: PAGE_CHANNEL, dir: 'to-content', event };
    window.postMessage(env, window.location.origin);
  };

  const observer = new MessageObserver((messages) => post({ ev: 'messages', messages }));

  const setActiveChat = (chat: ChatInfo | null) => {
    if (chat?.id === activeChat?.id && chat?.name === activeChat?.name) return;
    activeChat = chat;
    observer.setConfig({ ...observer.config, activeChatId: chat?.id ?? null });
    post({ ev: 'activeChat', chat });
  };

  const wpp = new WppAdapter(
    (m) => {
      if (adapter === 'wajs') observer.push(m);
    },
    (c) => {
      if (adapter === 'wajs') setActiveChat(c);
    },
    () => tick(),
  );
  const dom = new DomAdapter(
    (m) => {
      if (adapter === 'dom') observer.push(m);
    },
    (c) => {
      if (adapter === 'dom') setActiveChat(c);
    },
  );

  function status(): StatusPayload {
    let state: WaConnectionState = 'loading';
    if (adapter === 'wajs') state = wpp.connectionState();
    else if (adapter === 'dom') state = dom.connectionState();
    return { state, adapter, version: adapter === 'wajs' ? wpp.version() : undefined };
  }

  function tick(): void {
    // (Re)select the adapter. WA-JS wins whenever it is ready; if it is not
    // ready after WPP_TIMEOUT_MS while WhatsApp itself is up, use the DOM.
    if (wpp.isReady()) {
      if (adapter !== 'wajs') {
        wpp.init();
        dom.stop();
        adapter = 'wajs';
        setActiveChat(wpp.activeChat());
      }
    } else if (adapter !== 'dom' && Date.now() - startedAt > WPP_TIMEOUT_MS && dom.connectionState() !== 'loading') {
      adapter = 'dom';
      dom.start();
    }
    if (adapter === 'wajs') {
      const c = wpp.activeChat();
      if (c?.id !== activeChat?.id) setActiveChat(c);
    }
    const s = status();
    const key = JSON.stringify(s);
    if (key !== lastStatus) {
      lastStatus = key;
      post({ ev: 'status', status: s });
    }
  }

  async function domMessagesFor(ids: string[]): Promise<WaMessage[]> {
    const out: WaMessage[] = [];
    for (const id of ids) {
      const row = document.querySelector(`[data-id="${CSS.escape(id)}"]`);
      const m = row ? dom.parseRow(row, 0) : null;
      if (m) out.push(m);
    }
    return out;
  }

  async function handle(command: PageCommand): Promise<unknown> {
    switch (command.cmd) {
      case 'getStatus':
        return status();
      case 'getActiveChat':
        return activeChat;
      case 'listChats':
        if (adapter === 'wajs') return wpp.listChats();
        return activeChat ? [activeChat] : [];
      case 'setObserver':
        observer.setConfig({ ...command.config, activeChatId: activeChat?.id ?? null });
        return true;
      case 'fetchMessages': {
        if (adapter !== 'wajs') return { messages: [], adapter, supported: false } satisfies FetchResult;
        const messages = await wpp.fetchMessages(command.chatId, command.before, command.count, command.direction ?? 'before');
        return { messages, adapter, supported: true } satisfies FetchResult;
      }
      case 'topVisibleMessage': {
        if (!activeChat || activeChat.id !== command.chatId) return null;
        const target = new DomScrollTarget();
        const container = target.findContainer();
        if (!container) return null;
        const top = container.getBoundingClientRect().top;
        const row = [...container.querySelectorAll('[data-id]')].find((r) => r.getBoundingClientRect().bottom > top + 4);
        const id = row?.getAttribute('data-id');
        if (!id) return null;
        if (adapter === 'wajs') return (await wpp.getMessage(id)) ?? dom.parseRow(row!, 0);
        return dom.parseRow(row!, 0);
      }
      case 'downloadMedia': {
        if (adapter === 'wajs') {
          try {
            return await wpp.downloadMedia(command.msgId);
          } catch (e) {
            // Fall back to the rendered full-resolution blob if WA-JS failed.
            try {
              return await dom.downloadMedia(command.msgId);
            } catch {
              throw e;
            }
          }
        }
        return dom.downloadMedia(command.msgId);
      }
      case 'scrollOlder': {
        if (!activeChat || activeChat.id !== command.chatId) {
          return { messages: [], done: false, batch: 0, chatOpen: false } satisfies ScrollResult;
        }
        let initial: string[] = [];
        if (command.reset || !scroller || !scrollTarget) {
          scrollTarget = new DomScrollTarget();
          scrollTarget.saveUserPosition();
          scroller = new SmartScroller(scrollTarget, command.settings);
          initial = scroller.initialIds();
        }
        const step = await scroller.step();
        const ids = [...initial, ...step.newIds];
        const messages = adapter === 'dom' ? await domMessagesFor(ids) : [];
        return {
          messages,
          done: step.done && step.newIds.length === 0,
          reason: step.reason,
          batch: step.batch,
          chatOpen: true,
        } satisfies ScrollResult;
      }
      case 'scrollFinish':
        scrollTarget?.restoreUserPosition();
        scroller?.stop();
        scroller = null;
        scrollTarget = null;
        return true;
    }
  }

  window.addEventListener('message', (e: MessageEvent) => {
    if (e.source !== window) return;
    const data = e.data as PageEnvelope | undefined;
    if (!data || data.channel !== PAGE_CHANNEL || data.dir !== 'to-page') return;
    const { id, command } = data;
    handle(command).then(
      (result) => {
        const env: PageEnvelope = { channel: PAGE_CHANNEL, dir: 'to-content', id, ok: true, result };
        if (result instanceof ArrayBuffer) window.postMessage(env, window.location.origin, [result]);
        else window.postMessage(env, window.location.origin);
      },
      (err: unknown) => {
        const env: PageEnvelope = { channel: PAGE_CHANNEL, dir: 'to-content', id, ok: false, error: errorMessage(err) };
        window.postMessage(env, window.location.origin);
      },
    );
  });

  setInterval(tick, TICK_MS);
  tick();
}
