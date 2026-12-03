import { describe, expect, it } from 'vitest';
import { jpeg } from '../fixtures/images';
import { MemoryDirectory } from '../fixtures/memory-fs';
import { FakeWhatsApp, bootEngine, connectWhatsApp, settle, shutdown, uniqueDb, waitFor } from './harness';
import { KV_MONITORING } from '../../src/storage/database/keys';
import { parsePrePlainTime } from '../../src/whatsapp/adapters/dom-adapter';

const CHAT = '120363000000@g.us';
const nowSec = () => Math.floor(Date.now() / 1000);

function setup() {
  const wa = new FakeWhatsApp();
  wa.addChat(CHAT, 'جرد المستودع');
  return { wa, dir: new MemoryDirectory(), db: uniqueDb('live') };
}

describe('pictures are saved as soon as they are sent – no button, no scan', () => {
  it('a fresh install monitors by itself and saves a new picture from the open chat', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir); // nobody presses «بدء»
    expect(h.engine.state.monitoring).toBe('running');
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 7095 -1 العدد 5', image: jpeg(1), ts: nowSec() + 1 }));
    await settle(h);
    expect(dir.names()).toEqual(['7095-1.jpg']);
    await shutdown(h, bridge);
  });

  it('saves a picture even when WhatsApp never fired the "new message" event', async () => {
    const { wa, dir, db } = setup();
    // An old picture sent before monitoring started must NOT be saved by the live check.
    wa.addMessage(CHAT, { caption: 'رقم الصنف 1111 العدد 3', image: jpeg(9), ts: nowSec() - 3600 });
    const h = await bootEngine(db, dir);
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    // Arrives in WhatsApp, but the event is lost (e.g. reported before the image was rendered).
    wa.addMessage(CHAT, { caption: 'رقم الصنف 7392-205-2 العدد 6', image: jpeg(2), ts: nowSec() + 2 });
    wa.addMessage(CHAT, { caption: 'صباح الخير', ts: nowSec() + 3 });
    expect(await h.engine.livePoll()).toBe(1);
    await settle(h);
    expect(dir.names()).toEqual(['7392-205-2.jpg']);
    // Polling again does not download or save anything twice.
    const downloads = wa.totalDownloads();
    expect(await h.engine.livePoll()).toBe(0);
    await bridge.deliver(wa.chats.get(CHAT)!.messages[1]!); // the late event finally arrives
    await settle(h);
    expect(wa.totalDownloads()).toBe(downloads);
    expect(dir.names()).toEqual(['7392-205-2.jpg']);
    await shutdown(h, bridge);
  });

  it('the timer runs the live check automatically', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir, {}, { livePollMs: 20 });
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    wa.addMessage(CHAT, { caption: 'SKU 4040 qty 2', image: jpeg(3), ts: nowSec() + 1 });
    await waitFor(() => dir.names().includes('4040.jpg'), 5000, 'auto save');
    await shutdown(h, bridge);
  });

  it('respects the user pressing «إيقاف» after the automatic start', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    await h.engine.stop();
    await shutdown(h);
    const h2 = await bootEngine(db, dir);
    expect(h2.engine.state.monitoring).toBe('stopped');
    expect(await h2.repo.getKv(KV_MONITORING)).toBe('stopped');
    const bridge = await connectWhatsApp(h2.engine, wa, CHAT);
    wa.addMessage(CHAT, { caption: 'رقم الصنف 5 العدد 1', image: jpeg(4), ts: nowSec() + 1 });
    expect(await h2.engine.livePoll()).toBe(0);
    await shutdown(h2, bridge);
  });

  it('reads WhatsApp time stamps in Arabic and English formats (DOM fallback)', () => {
    const local = (y: number, mo: number, d: number, h: number, mi: number) => Math.floor(new Date(y, mo - 1, d, h, mi).getTime() / 1000);
    expect(parsePrePlainTime('[٨:٠٣ م، ١‏/١٢‏/٢٠٢٦] أحمد: ')).toBe(local(2026, 12, 1, 20, 3));
    expect(parsePrePlainTime('[٩:١٥ ص، ٢٥‏/١١‏/٢٠٢٦] أحمد: ')).toBe(local(2026, 11, 25, 9, 15));
    expect(parsePrePlainTime('[19:30, 30/11/2026] Ali: ')).toBe(local(2026, 11, 30, 19, 30));
    expect(parsePrePlainTime('[7:30 PM, 11/30/2026] Ali: ')).toBe(local(2026, 11, 30, 19, 30));
    expect(parsePrePlainTime('no time here')).toBeNull();
  });
});

describe('the sender forgot the count or the words «رقم الصنف»', () => {
  it('saves a picture that has only the SKU (like «رقم الصنف 7368-70»)', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 7368-70', image: jpeg(1), ts: nowSec() + 1 }));
    await settle(h);
    expect(dir.names()).toEqual(['7368-70.jpg']);
    await shutdown(h, bridge);
  });

  it('a caption that is only a number goes to manual review with the number suggested', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir);
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const m = wa.addMessage(CHAT, { caption: '7368-70', image: jpeg(2), ts: nowSec() + 1 });
    await bridge.deliver(m);
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'صورة للعرض', image: jpeg(3), ts: nowSec() + 2 })); // random → ignored
    await settle(h);
    expect(dir.names()).toEqual([]);
    expect((await h.repo.getTask(m.id))!.status).toBe('review');
    await h.engine.assignSku(m.id, '7368-70'); // one click, no count needed
    await settle(h);
    expect(dir.names()).toEqual(['7368-70.jpg']);
    await shutdown(h, bridge);
  });

  it('with «اشتراط العدد» on, SKU-only pictures wait for review and are released when it is turned off', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir, { requireQty: true });
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    const m = wa.addMessage(CHAT, { caption: 'رقم الصنف 7368-70', image: jpeg(4), ts: nowSec() + 1 });
    await bridge.deliver(m);
    await settle(h);
    expect((await h.repo.getTask(m.id))!.status).toBe('review');
    await expect(h.engine.assignSku(m.id, '7368-70')).rejects.toThrow('qty_required');
    await h.engine.onSettingsChanged({ ...h.engine.state.settings, requireQty: false });
    await settle(h);
    expect(dir.names()).toEqual(['7368-70.jpg']);
    await shutdown(h, bridge);
  });

  it('pictures stuck in review from older versions are saved after the update', async () => {
    const { wa, dir, db } = setup();
    const h = await bootEngine(db, dir, { requireQty: true }); // behaves like 2.1
    const bridge = await connectWhatsApp(h.engine, wa, CHAT);
    await bridge.deliver(wa.addMessage(CHAT, { caption: 'رقم الصنف 7368-70', image: jpeg(5), ts: nowSec() + 1 }));
    await settle(h);
    await shutdown(h, bridge);
    const h2 = await bootEngine(db, dir); // new default: count optional
    const b2 = await connectWhatsApp(h2.engine, wa, CHAT);
    await settle(h2);
    expect(dir.names()).toEqual(['7368-70.jpg']);
    await shutdown(h2, b2);
  });
});
