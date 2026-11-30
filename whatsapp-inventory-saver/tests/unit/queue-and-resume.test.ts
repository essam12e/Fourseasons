import { describe, expect, it } from 'vitest';
import { TaskQueue } from '../../src/storage/queue/task-queue';
import { computeCheckpoint } from '../../src/engines/resume-engine';
import { MessageObserver, RecentIds, shouldForward } from '../../src/engines/message-observer';
import type { WaMessage } from '../../src/types';

describe('TaskQueue', () => {
  it('limits concurrency and processes oldest first', async () => {
    const order: string[] = [];
    let running = 0;
    let peak = 0;
    const q = new TaskQueue(
      async (id) => {
        running++;
        peak = Math.max(peak, running);
        order.push(id);
        await new Promise((r) => setTimeout(r, 5));
        running--;
      },
      { concurrency: 2 },
    );
    q.pause('user');
    ['c', 'a', 'd', 'b'].forEach((id, i) => q.enqueue(id, { a: 1, b: 2, c: 3, d: 4 }[id]!, i));
    q.resume('user');
    await q.onIdle();
    expect(peak).toBe(2);
    expect(order).toEqual(['a', 'b', 'c', 'd']);
  });
  it('never runs the same id twice concurrently and honours pause reasons', async () => {
    const seen: string[] = [];
    const q = new TaskQueue(async (id) => void seen.push(id), { concurrency: 3 });
    q.pause('folder');
    q.pause('whatsapp');
    q.enqueue('x', 1);
    q.enqueue('x', 1);
    q.resume('folder');
    await new Promise((r) => setTimeout(r, 10));
    expect(seen).toEqual([]);
    q.resume('whatsapp');
    await q.onIdle();
    expect(seen).toEqual(['x']);
  });
  it('delays retries until notBefore', async () => {
    const seen: number[] = [];
    const q = new TaskQueue(async () => void seen.push(Date.now()), { concurrency: 1 });
    const start = Date.now();
    q.enqueue('r', 1, 0, start + 60);
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 80));
    expect(seen).toHaveLength(1);
  });
});

describe('checkpoint rule (resume engine)', () => {
  const t = (msgId: string, timestamp: number, status: 'pending' | 'completed' | 'review' | 'failed' | 'downloading') => ({ msgId, timestamp, status });
  it('never moves past an unsettled task', () => {
    const r = computeCheckpoint([t('a', 1, 'completed'), t('b', 2, 'pending'), t('c', 3, 'completed')], {}, { msgId: 'z', ts: 9 });
    expect(r).toEqual({ msgId: 'a', ts: 1 });
  });
  it('moves to the high-water mark when everything is settled (review counts as recorded)', () => {
    const r = computeCheckpoint([t('a', 1, 'completed'), t('b', 2, 'review'), t('c', 3, 'failed')], { msgId: 'a', ts: 1 }, { msgId: 'z', ts: 9 });
    expect(r).toEqual({ msgId: 'z', ts: 9 });
  });
  it('does not move when the first task is still downloading', () => {
    expect(computeCheckpoint([t('a', 5, 'downloading')], { msgId: 'x', ts: 4 }, { msgId: 'z', ts: 9 })).toBeNull();
  });
  it('never moves backwards', () => {
    expect(computeCheckpoint([], { msgId: 'x', ts: 10 }, { msgId: 'z', ts: 9 })).toBeNull();
  });
});

describe('message observer', () => {
  const msg = (id: string, chatId: string, ts: number, fromMe = false): WaMessage => ({ id, chatId, ts, timestamp: ts, fromMe, type: 'image', isImage: true, caption: '' }) as WaMessage;
  it('forwards only monitored chats (privacy)', () => {
    const base = { enabled: true, selectedChatIds: ['a@c.us'], activeChatId: 'b@c.us', includeOwnMessages: false };
    expect(shouldForward(msg('1', 'a@c.us', 1), { ...base, mode: 'selected' })).toBe(true);
    expect(shouldForward(msg('1', 'c@c.us', 1), { ...base, mode: 'selected' })).toBe(false);
    expect(shouldForward(msg('1', 'b@c.us', 1), { ...base, mode: 'active' })).toBe(true);
    expect(shouldForward(msg('1', 'a@c.us', 1), { ...base, mode: 'active' })).toBe(false);
    expect(shouldForward(msg('1', 'b@c.us', 1, true), { ...base, mode: 'active' })).toBe(false);
    expect(shouldForward(msg('1', 'b@c.us', 1), { ...base, enabled: false, mode: 'active' })).toBe(false);
  });
  it('batches bursts in order and drops repeats (15)', async () => {
    const batches: WaMessage[][] = [];
    const o = new MessageObserver((b) => batches.push(b));
    o.setConfig({ enabled: true, mode: 'selected', selectedChatIds: ['a@c.us'], activeChatId: null, includeOwnMessages: true });
    for (const ts of [5, 3, 4, 3]) o.push(msg(`m${ts}`, 'a@c.us', ts));
    await Promise.resolve();
    expect(batches).toHaveLength(1);
    expect(batches[0]!.map((m) => m.id)).toEqual(['m3', 'm4', 'm5']);
  });
  it('LRU id set is bounded', () => {
    const r = new RecentIds(2);
    expect(r.add('a')).toBe(true);
    expect(r.add('a')).toBe(false);
    r.add('b');
    r.add('c');
    expect(r.has('a')).toBe(false);
  });
});
