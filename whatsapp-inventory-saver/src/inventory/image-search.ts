/**
 * Local visual product search.
 *
 * Every named product picture (pictures already inside the user's Excel file
 * and every product the user names later) is turned into an embedding vector
 * on the device. A new photo is embedded the same way and compared with the
 * catalogue by cosine similarity. No network, no API.
 *
 * Honest limitation: this can only recognise products that look like a
 * product already present in the catalogue. A brand-new product has no
 * reference picture, so its name is left empty and the user is alerted.
 */
import type { CatalogEntry } from './types';

export interface Embedder {
  /** Returns an L2-normalised embedding, or null if the image cannot be decoded. */
  embed(bytes: Uint8Array): Promise<Float32Array | null>;
  readonly ready: boolean;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export interface MatchOptions {
  /** Minimum similarity to accept a name automatically. */
  threshold: number;
  /** Required lead of the best name over the best *different* name. */
  margin: number;
}

/**
 * Calibrated on a real inventory catalogue (133 product pictures, MobileNetV3
 * embedder): at 0.75 / 0.03 about 88% of accepted names were correct, so names
 * found this way are always flagged for confirmation.
 */
export const DEFAULT_MATCH: MatchOptions = { threshold: 0.75, margin: 0.03 };

export interface Match {
  name: string;
  sku: string;
  score: number;
  runnerUp?: { name: string; score: number };
  accepted: boolean;
}

/** Best catalogue match for a vector, grouped by product name. */
export function bestMatch(vector: ArrayLike<number>, catalog: CatalogEntry[], opts: MatchOptions = DEFAULT_MATCH, excludeKey?: string): Match | null {
  const byName = new Map<string, { score: number; sku: string }>();
  for (const entry of catalog) {
    if (entry.key === excludeKey || !entry.name) continue;
    const score = cosine(vector, entry.vector);
    const cur = byName.get(entry.name);
    if (!cur || score > cur.score) byName.set(entry.name, { score, sku: entry.sku });
  }
  const ranked = [...byName.entries()].sort((a, b) => b[1].score - a[1].score);
  const top = ranked[0];
  if (!top) return null;
  const second = ranked[1];
  const accepted = top[1].score >= opts.threshold && (!second || top[1].score - second[1].score >= opts.margin);
  return {
    name: top[0],
    sku: top[1].sku,
    score: top[1].score,
    runnerUp: second ? { name: second[0], score: second[1].score } : undefined,
    accepted,
  };
}
