/**
 * Media Download Engine
 * ---------------------
 * Fetches the ORIGINAL media bytes of a message through the WhatsApp
 * compatibility layer (WA-JS `chat.downloadMedia`, which decrypts the full
 * file and asks the phone to re-upload expired media; DOM fallback reads the
 * full-resolution blob of the bubble, never the blurred thumbnail).
 *
 * Every result is validated: non-empty, real image signature, not truncated,
 * SHA-256 computed. Short in-call retries with exponential backoff handle
 * transient network errors; longer task-level retries are scheduled by the
 * engine's queue.
 */
import { backoffDelay, sleep as defaultSleep } from '../../utils/backoff';
import { sha256Hex } from '../../utils/bytes';
import { looksComplete, sniffImage, type ImageFormat } from '../../utils/image';
import { errorMessage } from '../../utils/logger';

export interface MediaSource {
  downloadMedia(msgId: string): Promise<Uint8Array>;
}

export type MediaErrorCode =
  | 'empty'
  | 'invalid-image'
  | 'truncated'
  | 'unavailable' // expired / deleted on server / thumbnail only
  | 'disconnected' // WhatsApp tab not connected – not the task's fault
  | 'network';

export class MediaError extends Error {
  constructor(
    readonly code: MediaErrorCode,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'MediaError';
  }
}

export interface DownloadedImage {
  bytes: Uint8Array;
  format: ImageFormat;
  hash: string;
  /** False when WhatsApp's own media hash is known and does not match. */
  matchesWhatsAppHash: boolean | null;
}

export interface DownloadOptions {
  tries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  expectedHash?: string;
}

export function classifyDownloadError(e: unknown): MediaError {
  if (e instanceof MediaError) return e;
  const msg = errorMessage(e);
  if (/disconnect|no whatsapp|not connected|port closed|bridge/i.test(msg)) return new MediaError('disconnected', msg, true);
  if (/thumbnail|original.?unavailable|not.?found|404|410|expired|gone|media_not_found|no media/i.test(msg))
    return new MediaError('unavailable', msg, true);
  return new MediaError('network', msg, true);
}

export async function validateImage(bytes: Uint8Array): Promise<{ format: ImageFormat; hash: string }> {
  if (!bytes || bytes.length === 0) throw new MediaError('empty', 'Downloaded file is empty', true);
  const format = sniffImage(bytes);
  if (!format) throw new MediaError('invalid-image', 'Downloaded content is not a supported image', false);
  if (!looksComplete(bytes, format)) throw new MediaError('truncated', 'Image data is truncated', true);
  return { format, hash: await sha256Hex(bytes) };
}

export async function downloadOriginalImage(source: MediaSource, msgId: string, options: DownloadOptions = {}): Promise<DownloadedImage> {
  const tries = options.tries ?? 3;
  const sleep = options.sleep ?? defaultSleep;
  let lastError: MediaError | null = null;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const bytes = await source.downloadMedia(msgId);
      const { format, hash } = await validateImage(bytes);
      return {
        bytes,
        format,
        hash,
        matchesWhatsAppHash: options.expectedHash ? options.expectedHash === hash : null,
      };
    } catch (e) {
      lastError = classifyDownloadError(e);
      // Do not hammer a disconnected tab, and never retry a definitely-invalid file.
      if (lastError.code === 'disconnected' || !lastError.retryable) throw lastError;
      if (attempt < tries) await sleep(backoffDelay(attempt, options.baseDelayMs ?? 1500, 20_000));
    }
  }
  throw lastError ?? new MediaError('network', 'download failed', true);
}
