/**
 * Small but structurally valid images for tests. Each call with a different
 * `seed` produces different bytes (→ different SHA-256).
 */
export function jpeg(seed = 0, size = 2048): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
  for (let i = 11; i < size - 2; i++) b[i] = (i * 31 + seed * 17) & 0xff;
  b[size - 2] = 0xff;
  b[size - 1] = 0xd9;
  return b;
}

export function png(seed = 0, size = 1024): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (let i = 8; i < size - 12; i++) b[i] = (i * 7 + seed) & 0xff;
  b.set([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82], size - 12);
  return b;
}

export function webp(seed = 0, size = 1024): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0x52, 0x49, 0x46, 0x46]);
  const len = size - 8;
  b.set([len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff, (len >> 24) & 0xff], 4);
  b.set([0x57, 0x45, 0x42, 0x50], 8);
  for (let i = 12; i < size; i++) b[i] = (i * 13 + seed) & 0xff;
  return b;
}
