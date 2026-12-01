import { describe, expect, it } from 'vitest';
import { buildGallery, countNew, filterGallery, isNewRecord } from '../../src/utils/gallery';
import type { FileRecord, ImageTask } from '../../src/types';

const rec = (filename: string, savedAt: number, extra: Partial<FileRecord> = {}): FileRecord => ({
  filename,
  sku: filename.replace(/\.[^.]+$/, ''),
  hash: 'h' + filename,
  size: 10,
  mime: 'image/jpeg',
  msgId: 'm-' + filename,
  savedAt,
  source: 'written',
  ...extra,
});
const task = (msgId: string, caption: string): ImageTask =>
  ({ msgId, chatId: 'c', chatName: 'جرد جدة', timestamp: 1, caption, origin: 'live', status: 'completed', attempts: 1, createdAt: 1, updatedAt: 1 }) as ImageTask;
const entry = (name: string, lastModified = 1) => ({ name, size: 2048, lastModified });

describe('saved-images gallery', () => {
  const seen = { seenAt: 1000, seen: ['7390.jpg'] };
  const records = [rec('7386-M.jpg', 500), rec('7095-1.jpg', 2000), rec('7392-205-2.jpg', 3000), rec('7390.jpg', 4000), rec('old.jpg', 5000, { source: 'adopted' })];
  const tasks = [task('m-7095-1.jpg', 'رقم الصنف ٧٠٩٥ -١ العدد ٥'), task('m-7392-205-2.jpg', 'رقم الصنف 7392-205-2 العدد 6 كاسات زجاج')];
  const entries = [entry('7386-M.jpg'), entry('7095-1.jpg'), entry('7392-205-2.jpg'), entry('7390.jpg'), entry('old.jpg'), entry('user-photo.png', 9000)];

  it('marks only pictures this extension saved after the last visit as new', () => {
    expect(isNewRecord(records[0]!, seen)).toBe(false); // before seenAt
    expect(isNewRecord(records[1]!, seen)).toBe(true);
    expect(isNewRecord(records[3]!, seen)).toBe(false); // opened individually
    expect(isNewRecord(records[4]!, seen)).toBe(false); // already in the folder
    expect(countNew(records, seen)).toBe(2);
  });

  it('lists every picture in the folder, new ones first then newest first, with caption details', () => {
    const items = buildGallery(entries, records, tasks, seen);
    expect(items.map((i) => [i.filename, i.isNew])).toEqual([
      ['7392-205-2.jpg', true],
      ['7095-1.jpg', true],
      ['user-photo.png', false],
      ['old.jpg', false],
      ['7390.jpg', false],
      ['7386-M.jpg', false],
    ]);
    expect(items.find((i) => i.filename === '7095-1.jpg')).toMatchObject({ sku: '7095-1', chatName: 'جرد جدة', ours: true });
    expect(items.find((i) => i.filename === 'user-photo.png')).toMatchObject({ sku: 'user-photo', ours: false, caption: '' });
  });

  it('searches by SKU, file name and caption (Arabic digits and spaces tolerated)', () => {
    const items = buildGallery(entries, records, tasks, seen);
    const names = (q: string, onlyNew = false) => filterGallery(items, q, onlyNew).map((i) => i.filename);
    expect(names('7095-1')).toEqual(['7095-1.jpg']);
    expect(names('٧٠٩٥ -١')).toEqual(['7095-1.jpg']);
    expect(names('7095 - 1')).toEqual(['7095-1.jpg']);
    expect(names('7386-m')).toEqual(['7386-M.jpg']);
    expect(names('كاسات')).toEqual(['7392-205-2.jpg']);
    expect(names('739')).toEqual(['7392-205-2.jpg', '7390.jpg']);
    expect(names('')).toHaveLength(6);
    expect(names('', true)).toEqual(['7392-205-2.jpg', '7095-1.jpg']);
    expect(names('7390', true)).toEqual([]);
    expect(names('لا يوجد')).toEqual([]);
  });
});
