import { describe, expect, it } from 'vitest';
import { extractSku, skuFilename } from '../../src/engines/sku-parser';
import { DATASET } from '../fixtures/dataset';

const sku = (caption: string, opts = {}) => {
  const r = extractSku(caption, opts);
  return r.ok ? r.sku : `ERR:${r.reason}`;
};

describe('SKU parser – Arabic captions (1)', () => {
  it.each([
    ['رقم الصنف 179', '179'],
    ['رقم الصنف: 179', '179'],
    ['رقم الصنف - 179', '179'],
    ['رقم الصنف 179 العدد 26', '179'],
    ['رقم الصنف: 179 ، العدد: 26 حبة', '179'],
    ['العدد 26 رقم الصنف 179', '179'],
    ['رقم صنف 179', '179'],
    ['الصنف: 179', '179'],
    ['كود الصنف 179', '179'],
    ['كود المنتج: 179', '179'],
    ['رقم المنتج 179', '179'],
    ['ر قم'.replace(' ', '') + ' الصنف 179', '179'],
    ['رقم  الصـــنف   179', '179'], // tatweel + extra spaces
    ['‏رقم الصنف‎ 179', '179'], // bidi marks
    ['منتج جديد\nرقم الصنف 179\nالعدد 26\nلون أحمر', '179'],
    ['رقم الصنف #179', '179'],
  ])('%s → %s', (caption, expected) => expect(sku(caption)).toBe(expected));
});

describe('SKU parser – English captions (2)', () => {
  it.each([
    ['SKU: 179', '179'],
    ['SKU 179', '179'],
    ['sku:179', '179'],
    ['SKU #179', '179'],
    ['SKU No. 179', '179'],
    ['Item Number: 179', '179'],
    ['Item No: 179', '179'],
    ['Item No. 179', '179'],
    ['item number 179 qty 26', '179'],
    ['Product Code: 179', '179'],
    ['Product code - 179 Quantity: 4', '179'],
    ['Qty 26, SKU: 179', '179'],
  ])('%s → %s', (caption, expected) => expect(sku(caption)).toBe(expected));
});

describe('SKU parser – Arabic-Indic / Eastern Arabic digits (3)', () => {
  it.each([
    ['رقم الصنف ١٧٩', '179'],
    ['رقم الصنف ۱۷۹', '179'],
    ['رقم الصنف: ١٧٩ العدد ٢٦', '179'],
    ['SKU: ١٨١', '181'],
    ['رقم الصنف ١٧9', '179'], // mixed digit systems
  ])('%s → %s', (caption, expected) => expect(sku(caption)).toBe(expected));
});

describe('SKU parser – ambiguous captions are rejected (4)', () => {
  it.each([
    'رقم الصنف 179 رقم الصنف 180',
    'SKU 179 / 180',
    'SKU: 179, 180',
    'رقم الصنف 179 و 180',
    'SKU 179 Item Number 182',
  ])('%s', (caption) => expect(extractSku(caption)).toMatchObject({ ok: false, reason: 'ambiguous' }));

  it('accepts the same SKU repeated', () => expect(sku('SKU 179 — رقم الصنف ١٧٩')).toBe('179'));
});

describe('SKU parser – missing SKU (5)', () => {
  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['العدد 26', 'not_found'],
    ['منتج جديد وصل اليوم', 'not_found'],
    ['179', 'not_found'], // bare number is not a clearly identified SKU by default
    ['Qty: 26', 'not_found'],
    ['تاريخ 2024/05/01 العدد 3', 'not_found'],
    ['الساعة 19:30', 'not_found'],
  ])('%j → %s', (caption, reason) => expect(extractSku(caption)).toMatchObject({ ok: false, reason }));

  it.each(['SKU 17/2024', 'SKU 179abc', 'رقم الصنف 0', 'SKU 1.79'])('rejects malformed number %s', (caption) =>
    expect(extractSku(caption)).toMatchObject({ ok: false }),
  );

  it('never guesses from quantity, date or timestamp', () => {
    expect(extractSku('العدد 26 بتاريخ 30/11/2026').ok).toBe(false);
    expect(extractSku(null).ok).toBe(false);
    expect(extractSku(undefined).ok).toBe(false);
  });

  it('bare-number captions only when explicitly enabled', () => {
    expect(sku('179', { acceptBareNumber: true })).toBe('179');
    expect(sku('١٧٩', { acceptBareNumber: true })).toBe('179');
    expect(sku('179 قطعة', { acceptBareNumber: true })).toBe('ERR:not_found');
  });
});

describe('dataset and filenames', () => {
  it.each(DATASET)('$caption → $sku', ({ caption, sku: expected }) => expect(sku(caption)).toBe(expected));

  it('builds SKU-only filenames', () => {
    expect(skuFilename('179', 'jpg')).toBe('179.jpg');
    expect(skuFilename('0179', 'png')).toBe('0179.png');
    expect(() => skuFilename('SKU179', 'jpg')).toThrow();
    expect(() => skuFilename('179', 'j/pg')).toThrow();
  });
});
