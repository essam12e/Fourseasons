/**
 * Text normalisation helpers used by the SKU parser.
 * Pure functions – no DOM, no network.
 */

const ARABIC_INDIC_ZERO = 0x0660; // ٠..٩
const EXTENDED_ARABIC_INDIC_ZERO = 0x06f0; // ۰..۹ (Persian / Urdu)
const FULLWIDTH_ZERO = 0xff10; // ０..９

/** Convert Arabic-Indic, Eastern Arabic (Persian) and full-width digits to ASCII 0-9. */
export function normalizeDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0)!;
    if (code >= ARABIC_INDIC_ZERO && code <= ARABIC_INDIC_ZERO + 9) {
      out += String.fromCharCode(48 + code - ARABIC_INDIC_ZERO);
    } else if (code >= EXTENDED_ARABIC_INDIC_ZERO && code <= EXTENDED_ARABIC_INDIC_ZERO + 9) {
      out += String.fromCharCode(48 + code - EXTENDED_ARABIC_INDIC_ZERO);
    } else if (code >= FULLWIDTH_ZERO && code <= FULLWIDTH_ZERO + 9) {
      out += String.fromCharCode(48 + code - FULLWIDTH_ZERO);
    } else {
      out += ch;
    }
  }
  return out;
}

/** Bidi controls, zero-width chars and the Arabic tatweel that WhatsApp captions often contain. */
const INVISIBLE = /[​-‏‪-‮⁦-⁩؜﻿ـ]/g;
/** Arabic diacritics (harakat). */
const DIACRITICS = /[ً-ٰٟ]/g;

/**
 * Normalise a caption for matching: digits → ASCII, invisible marks removed,
 * Arabic letter variants unified, punctuation variants unified, whitespace collapsed.
 */
export function normalizeCaption(input: string): string {
  return normalizeDigits(input)
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .replace(DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[：﹕]/g, ':')
    .replace(/[‐‑‒–—―−]/g, '-')
    .replace(/[٫]/g, '.')
    .replace(/[،]/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}
