/**
 * Duplicate Prevention
 * --------------------
 * Layered, permanent de-duplication:
 *  1. Message id  – a WhatsApp message is recorded once, forever (tasks store key).
 *  2. Media hash  – WhatsApp's own SHA-256 of the media (msg.filehash) lets us skip
 *                   a download when that exact image is already saved for the SKU.
 *  3. Content     – after download, SHA-256 of the bytes is compared with every
 *                   file already saved for the SKU (any extension), on disk.
 *  4. Same SKU, different content → conflict for the user. Never overwrite,
 *     never create "179 (1).jpg".
 */
import type { Repository } from '../../storage/database/db';
import {
  findExistingSkuFiles,
  tryGetFile,
  type DirectoryHandleLike,
  type ExistingSkuFile,
} from '../../storage/filesystem/folder';
import { skuFilename } from '../sku-parser';

export type DuplicateDecision =
  | { kind: 'duplicate'; filename: string }
  | { kind: 'conflict'; existing: ExistingSkuFile }
  | { kind: 'write'; filename: string };

/** Pure decision rule – unit tested directly. */
export function decide(sku: string, hash: string, ext: string, existing: ExistingSkuFile[]): DuplicateDecision {
  const same = existing.find((f) => f.hash === hash);
  if (same) return { kind: 'duplicate', filename: same.filename };
  const first = existing[0];
  if (first) return { kind: 'conflict', existing: first };
  return { kind: 'write', filename: skuFilename(sku, ext) };
}

export class DuplicateDetector {
  constructor(private readonly repo: Repository) {}

  /**
   * Cheap check before downloading: is this exact media (by WhatsApp's own
   * hash) already saved under this SKU and still present on disk?
   */
  async alreadySavedByMediaHash(dir: DirectoryHandleLike, sku: string, mediaHash?: string): Promise<string | null> {
    if (!mediaHash) return null;
    const records = await this.repo.getFilesForSku(sku);
    for (const rec of records) {
      if (rec.hash !== mediaHash) continue;
      if (await tryGetFile(dir, rec.filename)) return rec.filename;
    }
    return null;
  }

  /** Full check after download, against the folder (source of truth). */
  async check(dir: DirectoryHandleLike, sku: string, hash: string, ext: string, mime: string): Promise<DuplicateDecision> {
    const existing = await findExistingSkuFiles(dir, sku);
    // Keep the DB in sync with what is really on disk.
    const records = await this.repo.getFilesForSku(sku);
    for (const rec of records) {
      if (!existing.some((e) => e.filename.toLowerCase() === rec.filename.toLowerCase())) {
        await this.repo.deleteFile(rec.filename); // file was removed by the user
      }
    }
    for (const e of existing) {
      const rec = records.find((r) => r.filename.toLowerCase() === e.filename.toLowerCase());
      if (!rec || rec.hash !== e.hash) {
        await this.repo.putFile({
          filename: e.filename,
          sku,
          hash: e.hash,
          size: e.size,
          mime: rec?.mime ?? mime,
          savedAt: Date.now(),
          source: 'adopted',
        });
      }
    }
    return decide(sku, hash, ext, existing);
  }
}
