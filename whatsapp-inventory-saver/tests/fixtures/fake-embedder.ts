import type { Embedder } from '../../src/inventory/image-search';
import { sha256Hex } from '../../src/utils/bytes';

/** Deterministic embedder for tests: vectors are registered per image. */
export class FakeEmbedder implements Embedder {
  ready = true;
  private readonly vectors = new Map<string, number[]>();
  calls = 0;
  async register(bytes: Uint8Array, vector: number[]): Promise<void> {
    this.vectors.set(await sha256Hex(bytes), vector);
  }
  async embed(bytes: Uint8Array): Promise<Float32Array | null> {
    this.calls++;
    const v = this.vectors.get(await sha256Hex(bytes));
    return v ? Float32Array.from(v) : Float32Array.from([0, 0, 0, 0, 0, 0, 0, 1]);
  }
}

/** Identity "thumbnail" – keeps bytes so registered vectors still match. */
export const identityThumbnail = async (bytes: Uint8Array) => ({ bytes, width: 120, height: 90, mime: 'image/jpeg' });

export function unit(i: number, dims = 8, noise = 0): number[] {
  const v = Array.from({ length: dims }, (_, k) => (k === i ? 1 : noise));
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
}
