import { describe, expect, it } from 'vitest';
import { openDB } from 'idb';
import { openDatabase } from '../../src/storage/database/db';
import { uniqueDb } from './harness';

describe('upgrade from a version that had the Excel feature', () => {
  it('drops the Excel stores and keys but keeps saved pictures and processed messages', async () => {
    const name = uniqueDb('upg');
    const old = await openDB(name, 2, {
      upgrade(db) {
        db.createObjectStore('tasks', { keyPath: 'msgId' }).createIndex('by-status', 'status');
        db.createObjectStore('files', { keyPath: 'filename' });
        db.createObjectStore('conflicts', { keyPath: 'msgId' });
        db.createObjectStore('checkpoints', { keyPath: 'chatId' });
        db.createObjectStore('logs', { keyPath: 'id', autoIncrement: true });
        db.createObjectStore('kv');
        db.createObjectStore('invRows', { keyPath: 'id', autoIncrement: true });
        db.createObjectStore('catalog', { keyPath: 'id' });
      },
    });
    await old.put('tasks', { msgId: 'm1', status: 'completed' });
    await old.put('files', { filename: '7095-1.jpg', sku: '7095-1' });
    await old.put('invRows', { sku: '7095-1', qty: 5 });
    await old.put('kv', { fileName: 'جرد.xlsx' }, 'inv.meta');
    await old.put('kv', true, 'monitoring');
    old.close();

    const db = await openDatabase(name);
    expect([...db.objectStoreNames].sort()).toEqual(['checkpoints', 'conflicts', 'files', 'kv', 'logs', 'tasks']);
    expect(await db.get('kv', 'inv.meta')).toBeUndefined();
    expect(await db.get('kv', 'monitoring')).toBe(true);
    expect(await db.get('files', '7095-1.jpg')).toMatchObject({ sku: '7095-1' });
    expect(await db.get('tasks', 'm1')).toMatchObject({ status: 'completed' });
    db.close();
  });
});
