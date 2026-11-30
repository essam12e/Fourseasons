import { beforeEach, describe, expect, it } from 'vitest';
import { decide, DuplicateDetector } from '../../src/engines/duplicate-detector';
import { openDatabase, Repository } from '../../src/storage/database/db';
import { sha256Hex } from '../../src/utils/bytes';
import { MemoryDirectory } from '../fixtures/memory-fs';
import { jpeg, png } from '../fixtures/images';

let n = 0;
let repo: Repository;
beforeEach(async () => {
  repo = new Repository(await openDatabase(`dup-${++n}`));
});

describe('duplicate decision rule', () => {
  it('writes when nothing exists', () => expect(decide('179', 'h1', 'jpg', [])).toEqual({ kind: 'write', filename: '179.jpg' }));
  it('duplicate on identical hash (7)', () =>
    expect(decide('179', 'h1', 'jpg', [{ filename: '179.jpg', hash: 'h1', size: 1 }])).toEqual({ kind: 'duplicate', filename: '179.jpg' }));
  it('conflict on same SKU with different content (8)', () =>
    expect(decide('179', 'h2', 'jpg', [{ filename: '179.jpg', hash: 'h1', size: 1 }]).kind).toBe('conflict'));
  it('conflict also across extensions (179.png vs new jpg)', () =>
    expect(decide('179', 'h2', 'jpg', [{ filename: '179.png', hash: 'h1', size: 1 }]).kind).toBe('conflict'));
});

describe('DuplicateDetector against the folder', () => {
  it('adopts pre-existing files and detects identical content', async () => {
    const dir = new MemoryDirectory();
    dir.files.set('179.jpg', jpeg(1));
    const det = new DuplicateDetector(repo);
    const d = await det.check(dir, '179', await sha256Hex(jpeg(1)), 'jpg', 'image/jpeg');
    expect(d).toEqual({ kind: 'duplicate', filename: '179.jpg' });
    expect((await repo.getFilesForSku('179'))[0]?.source).toBe('adopted');
  });
  it('flags a conflict for a different image under the same SKU', async () => {
    const dir = new MemoryDirectory();
    dir.files.set('179.png', png(1));
    const d = await new DuplicateDetector(repo).check(dir, '179', await sha256Hex(jpeg(2)), 'jpg', 'image/jpeg');
    expect(d.kind).toBe('conflict');
  });
  it('forgets DB records whose file was deleted by the user', async () => {
    const dir = new MemoryDirectory();
    await repo.putFile({ filename: '179.jpg', sku: '179', hash: 'x', size: 1, mime: 'image/jpeg', savedAt: 0, source: 'written' });
    const d = await new DuplicateDetector(repo).check(dir, '179', 'y', 'jpg', 'image/jpeg');
    expect(d.kind).toBe('write');
    expect(await repo.getFilesForSku('179')).toHaveLength(0);
  });
  it('pre-download check uses WhatsApp media hash only when the file still exists', async () => {
    const dir = new MemoryDirectory();
    const hash = await sha256Hex(jpeg(5));
    await repo.putFile({ filename: '179.jpg', sku: '179', hash, size: 1, mime: 'image/jpeg', savedAt: 0, source: 'written' });
    const det = new DuplicateDetector(repo);
    expect(await det.alreadySavedByMediaHash(dir, '179', hash)).toBeNull();
    dir.files.set('179.jpg', jpeg(5));
    expect(await det.alreadySavedByMediaHash(dir, '179', hash)).toBe('179.jpg');
  });
});

describe('message-id de-duplication (6)', () => {
  it('a message id is recorded exactly once', async () => {
    const task = {
      msgId: 'false_1@c.us_A',
      chatId: '1@c.us',
      timestamp: 1,
      caption: 'SKU 1',
      origin: 'live' as const,
      status: 'pending' as const,
      attempts: 0,
      createdAt: 0,
      updatedAt: 0,
    };
    expect(await repo.insertTaskIfAbsent(task)).toBe(true);
    expect(await repo.insertTaskIfAbsent({ ...task, caption: 'changed' })).toBe(false);
    expect((await repo.getTask(task.msgId))?.caption).toBe('SKU 1');
  });
});
