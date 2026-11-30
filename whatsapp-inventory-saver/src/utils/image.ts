/**
 * Image validation by magic bytes. We never trust a MIME type or URL alone:
 * the bytes must actually be an image, and the file extension is derived from
 * the real format so the saved file opens correctly.
 */

export interface ImageFormat {
  mime: string;
  ext: string;
}

const FORMATS: Record<string, ImageFormat> = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg' },
  png: { mime: 'image/png', ext: 'png' },
  webp: { mime: 'image/webp', ext: 'webp' },
  gif: { mime: 'image/gif', ext: 'gif' },
  bmp: { mime: 'image/bmp', ext: 'bmp' },
  heic: { mime: 'image/heic', ext: 'heic' },
  heif: { mime: 'image/heif', ext: 'heif' },
  avif: { mime: 'image/avif', ext: 'avif' },
  tiff: { mime: 'image/tiff', ext: 'tiff' },
};

/** All extensions this app may write – used to detect an existing file for a SKU. */
export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'heic', 'heif', 'avif', 'tiff', 'tif'];

function ascii(bytes: Uint8Array, start: number, len: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + len));
}

export function sniffImage(bytes: Uint8Array): ImageFormat | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return FORMATS.jpeg!;
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG' && bytes[4] === 0x0d && bytes[5] === 0x0a) return FORMATS.png!;
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return FORMATS.webp!;
  if (ascii(bytes, 0, 4) === 'GIF8') return FORMATS.gif!;
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return FORMATS.bmp!;
  if ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0) ||
      (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && bytes[3] === 0x2a)) return FORMATS.tiff!;
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4);
    if (brand === 'avif' || brand === 'avis') return FORMATS.avif!;
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'].includes(brand)) return FORMATS.heic!;
    if (brand === 'mif1' || brand === 'msf1') return FORMATS.heif!;
  }
  return null;
}

export function extFromMime(mime?: string): string | undefined {
  if (!mime) return undefined;
  const m = mime.toLowerCase().split(';')[0]!.trim();
  return Object.values(FORMATS).find((f) => f.mime === m)?.ext ?? (m === 'image/jpg' ? 'jpg' : undefined);
}

/** Truncation check for the common formats: JPEG must end with EOI, PNG with IEND. */
export function looksComplete(bytes: Uint8Array, format: ImageFormat): boolean {
  if (format.ext === 'jpg') {
    // Allow trailing padding after EOI (some encoders append zeros).
    for (let i = bytes.length - 1; i >= Math.max(1, bytes.length - 4096); i--) {
      if (bytes[i - 1] === 0xff && bytes[i] === 0xd9) return true;
    }
    return false;
  }
  if (format.ext === 'png') {
    return ascii(bytes, bytes.length - 8, 4) === 'IEND';
  }
  if (format.ext === 'webp') {
    const declared = (bytes[4]! | (bytes[5]! << 8) | (bytes[6]! << 16) | (bytes[7]! << 24)) >>> 0;
    return declared + 8 <= bytes.length;
  }
  return true;
}
