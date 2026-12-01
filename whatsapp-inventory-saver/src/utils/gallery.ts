/**
 * Saved-images gallery: joins the files that are really in the selected
 * folder with what the extension knows about them (SKU, caption, chat, time),
 * tracks which pictures are NEW (saved since the user last looked) and filters
 * by a search query. Pure helpers + a tiny chrome.storage wrapper.
 */
import type { FileRecord, ImageTask } from '../types';
import type { FolderEntry } from '../storage/filesystem/folder';
import { normalizeCaption } from './text';

export interface GalleryItem {
  filename: string;
  sku: string;
  caption: string;
  chatName?: string;
  /** ms – when the extension saved it (or the file's modification time). */
  savedAt: number;
  size: number;
  /** true when this extension wrote the file (not a picture that was already there). */
  ours: boolean;
  isNew: boolean;
}

export interface SeenState {
  /** Everything the extension saved up to this moment counts as seen. */
  seenAt: number;
  /** Pictures opened individually after `seenAt`. */
  seen: string[];
}

export const SEEN_KEY = 'gallery.seen';

export function isNewRecord(rec: Pick<FileRecord, 'filename' | 'savedAt' | 'source'>, seen: SeenState): boolean {
  return rec.source === 'written' && rec.savedAt > seen.seenAt && !seen.seen.includes(rec.filename);
}

export function countNew(records: FileRecord[], seen: SeenState): number {
  return records.filter((r) => isNewRecord(r, seen)).length;
}

export function buildGallery(entries: FolderEntry[], records: FileRecord[], tasks: ImageTask[], seen: SeenState): GalleryItem[] {
  const byName = new Map(records.map((r) => [r.filename, r]));
  const byMsg = new Map(tasks.map((t) => [t.msgId, t]));
  return entries
    .map((e): GalleryItem => {
      const rec = byName.get(e.name);
      const task = rec?.msgId ? byMsg.get(rec.msgId) : undefined;
      return {
        filename: e.name,
        sku: rec?.sku ?? e.name.replace(/\.[^.]+$/, ''),
        caption: task?.caption ?? '',
        chatName: task?.chatName,
        savedAt: rec?.savedAt ?? e.lastModified,
        size: e.size,
        ours: rec?.source === 'written',
        isNew: rec ? isNewRecord(rec, seen) : false,
      };
    })
    .sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.savedAt - a.savedAt || a.filename.localeCompare(b.filename, undefined, { numeric: true }));
}

/** Lower-case, unified digits/letters, and no spaces so "7095 -1" finds 7095-1. */
function compact(s: string): string {
  return normalizeCaption(s).toLowerCase().replace(/\//g, '-').replace(/\s+/g, '');
}

export function matchesQuery(item: GalleryItem, query: string): boolean {
  const q = compact(query);
  if (!q) return true;
  return compact(item.filename).includes(q) || compact(item.sku).includes(q) || compact(item.caption).includes(q) || compact(item.chatName ?? '').includes(q);
}

export function filterGallery(items: GalleryItem[], query: string, onlyNew: boolean): GalleryItem[] {
  return items.filter((i) => (!onlyNew || i.isNew) && matchesQuery(i, query));
}

// ---------- persistence (chrome.storage.local, shared by popup + dashboard) ----------
export async function loadSeen(): Promise<SeenState> {
  const got = (await chrome.storage.local.get(SEEN_KEY))[SEEN_KEY] as SeenState | undefined;
  if (got && typeof got.seenAt === 'number') return { seenAt: got.seenAt, seen: Array.isArray(got.seen) ? got.seen : [] };
  return { seenAt: 0, seen: [] };
}

/** Called on install / update: start counting "new" pictures from now (only once). */
export async function initSeen(now = Date.now()): Promise<void> {
  const got = (await chrome.storage.local.get(SEEN_KEY))[SEEN_KEY];
  if (!got) await chrome.storage.local.set({ [SEEN_KEY]: { seenAt: now, seen: [] } satisfies SeenState });
}

export async function markAllSeen(now = Date.now()): Promise<SeenState> {
  const next = { seenAt: now, seen: [] };
  await chrome.storage.local.set({ [SEEN_KEY]: next });
  return next;
}

export async function markSeen(filename: string): Promise<SeenState> {
  const cur = await loadSeen();
  if (cur.seen.includes(filename)) return cur;
  const next = { seenAt: cur.seenAt, seen: [...cur.seen, filename].slice(-2000) };
  await chrome.storage.local.set({ [SEEN_KEY]: next });
  return next;
}
