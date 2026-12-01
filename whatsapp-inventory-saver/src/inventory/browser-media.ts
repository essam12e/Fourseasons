/**
 * Browser-only helpers used by the offscreen engine:
 *  - MediaPipe Image Embedder (Google, Apache-2.0) running on WebAssembly with
 *    the MobileNetV3 embedder model bundled inside the extension;
 *  - JPEG thumbnails for the Excel file and the dashboard.
 */
import { FilesetResolver, ImageEmbedder } from '@mediapipe/tasks-vision';
import type { Embedder } from './image-search';

export class MediaPipeEmbedder implements Embedder {
  private embedder: ImageEmbedder | null = null;
  private loading: Promise<void> | null = null;
  ready = false;
  error: string | null = null;

  constructor(
    private readonly wasmBase: string,
    private readonly modelUrl: string,
  ) {}

  init(): Promise<void> {
    this.loading ??= (async () => {
      try {
        const fileset = await FilesetResolver.forVisionTasks(this.wasmBase);
        this.embedder = await ImageEmbedder.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: this.modelUrl, delegate: 'CPU' },
          l2Normalize: true,
          quantize: false,
          runningMode: 'IMAGE',
        });
        this.ready = true;
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e);
        throw e;
      }
    })();
    return this.loading;
  }

  async embed(bytes: Uint8Array): Promise<Float32Array | null> {
    await this.init();
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]));
    } catch {
      return null; // undecodable (e.g. HEIC)
    }
    try {
      const res = this.embedder!.embed(bitmap);
      const v = res.embeddings[0]?.floatEmbedding;
      return v ? Float32Array.from(v) : null;
    } finally {
      bitmap.close();
    }
  }
}

export interface Thumbnail {
  bytes: Uint8Array;
  width: number;
  height: number;
  mime: 'image/jpeg';
}

/** Downscale to fit `max` px (keeps aspect ratio), JPEG ~80%. */
export async function makeThumbnail(bytes: Uint8Array, max = 320): Promise<Thumbnail | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  } catch {
    return null;
  }
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: h, mime: 'image/jpeg' };
}
