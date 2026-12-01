import { afterEach, describe, expect, it } from 'vitest';
import { WppAdapter } from '../../src/whatsapp/adapters/wpp-adapter';

/* eslint-disable @typescript-eslint/no-explicit-any */
const g = globalThis as any;
function setup(conn: Record<string, unknown>, opts: { chats?: number; paneSide?: boolean; qr?: boolean; activeChat?: boolean } = {}) {
  g.window = {
    WPP: {
      isReady: true,
      conn,
      whatsapp: { ChatStore: { getModelsArray: () => Array.from({ length: opts.chats ?? 0 }) } },
      chat: { getActiveChat: () => (opts.activeChat ? { id: { _serialized: '1@g.us' }, formattedTitle: 'جرد' } : null) },
    },
  };
  g.document = {
    querySelector: (sel: string) => (sel === '#pane-side' ? (opts.paneSide ? {} : null) : opts.qr ? {} : null),
  };
  return new WppAdapter(() => {}, () => {}, () => {});
}
afterEach(() => {
  delete g.window;
  delete g.document;
});

describe('WA-JS connection detection', () => {
  it('connected even when isMainReady() is stuck false (WA-JS injected after WhatsApp booted)', () => {
    const a = setup({ isMainReady: () => false, isAuthenticated: () => true, isOnline: () => true }, { chats: 25, paneSide: true });
    expect(a.connectionState()).toBe('connected');
  });
  it('connected from authentication + open chat alone', () => {
    const a = setup({ isMainReady: () => false, isAuthenticated: () => true }, { activeChat: true });
    expect(a.connectionState()).toBe('connected');
  });
  it('still connected when isOnline is missing or throws', () => {
    const a = setup({ isMainLoaded: () => true, isOnline: () => { throw new Error('x'); } });
    expect(a.connectionState()).toBe('connected');
  });
  it('disconnected only when WhatsApp explicitly reports offline', () => {
    const a = setup({ isMainReady: () => true, isOnline: () => false });
    expect(a.connectionState()).toBe('disconnected');
  });
  it('QR when not authenticated and a QR code is shown', () => {
    const a = setup({ isMainReady: () => false, isAuthenticated: () => false }, { qr: true });
    expect(a.connectionState()).toBe('qr');
  });
  it('loading while WhatsApp is still booting', () => {
    const a = setup({ isMainReady: () => false, isAuthenticated: () => false });
    expect(a.connectionState()).toBe('loading');
  });
});

describe('audit start point via WA-JS (no dependence on page markup)', () => {
  it('returns the oldest message WhatsApp has loaded for the open chat', () => {
    const msg = (id: string, t: number, caption = '') => ({ id: { _serialized: `false_1@g.us_${id}`, remote: { _serialized: '1@g.us' }, fromMe: false }, t, type: 'image', caption });
    g.window = {
      WPP: {
        isReady: true,
        conn: {},
        chat: { get: () => ({ msgs: { getModelsArray: () => [msg('B', 200), msg('A', 100, 'رقم الصنف 1 العدد 2'), msg('C', 300)] } }) },
      },
    };
    g.document = { querySelector: () => null };
    const a = new WppAdapter(() => {}, () => {}, () => {});
    expect(a.oldestLoadedMessage('1@g.us')).toMatchObject({ id: 'false_1@g.us_A', timestamp: 100, caption: 'رقم الصنف 1 العدد 2' });
  });
  it('returns null instead of throwing when WA-JS internals are missing', () => {
    g.window = { WPP: { isReady: true, conn: {}, chat: {} } };
    g.document = { querySelector: () => null };
    expect(new WppAdapter(() => {}, () => {}, () => {}).oldestLoadedMessage('1@g.us')).toBeNull();
  });
});
