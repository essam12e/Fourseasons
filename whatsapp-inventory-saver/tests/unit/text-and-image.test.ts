import { describe, expect, it } from 'vitest';
import { normalizeCaption, normalizeDigits } from '../../src/utils/text';
import { looksComplete, sniffImage } from '../../src/utils/image';
import { base64HashToHex, bytesToBase64, base64ToBytes, sha256Hex } from '../../src/utils/bytes';
import { validateImage, MediaError } from '../../src/engines/media-downloader';
import { jpeg, png, webp } from '../fixtures/images';

describe('digit normalisation (3)', () => {
  it('converts Arabic-Indic digits', () => expect(normalizeDigits('١٧٩')).toBe('179'));
  it('converts Eastern Arabic (Persian) digits', () => expect(normalizeDigits('۱۷۹')).toBe('179'));
  it('converts every digit', () => expect(normalizeDigits('٠١٢٣٤٥٦٧٨٩ ۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789 0123456789'));
  it('converts full-width digits', () => expect(normalizeDigits('１７９')).toBe('179'));
  it('normalises letters, marks and spaces', () => {
    expect(normalizeCaption('  رقم   الصـنف‏：١٧٩ ')).toBe('رقم الصنف:179');
    expect(normalizeCaption('إأآ')).toBe('ااا');
  });
});

describe('image validation', () => {
  it('detects formats by magic bytes', () => {
    expect(sniffImage(jpeg())?.ext).toBe('jpg');
    expect(sniffImage(png())?.ext).toBe('png');
    expect(sniffImage(webp())?.ext).toBe('webp');
    expect(sniffImage(new TextEncoder().encode('<html>not an image</html>'))).toBeNull();
  });
  it('detects truncated images', () => {
    expect(looksComplete(jpeg(), sniffImage(jpeg())!)).toBe(true);
    expect(looksComplete(jpeg().slice(0, 1000), sniffImage(jpeg())!)).toBe(false);
    expect(looksComplete(png().slice(0, 500), sniffImage(png())!)).toBe(false);
  });
  it('rejects empty, corrupted and truncated content', async () => {
    await expect(validateImage(new Uint8Array())).rejects.toMatchObject({ code: 'empty' });
    await expect(validateImage(new TextEncoder().encode('<html>expired</html>'))).rejects.toBeInstanceOf(MediaError);
    await expect(validateImage(jpeg().slice(0, 900))).rejects.toMatchObject({ code: 'truncated' });
    const ok = await validateImage(jpeg(3));
    expect(ok.hash).toBe(await sha256Hex(jpeg(3)));
  });
  it('base64 and WhatsApp filehash conversion', async () => {
    const bytes = jpeg(9);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
    expect(base64HashToHex(bytesToBase64(digest))).toBe(await sha256Hex(bytes));
    expect(base64HashToHex('nope')).toBeUndefined();
  });
});
