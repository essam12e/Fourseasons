import { describe, expect, it } from 'vitest';
import { arabicPart, rankWebNames } from '../../src/inventory/web-names';

describe('web search name candidates', () => {
  it('keeps Arabic product names first and drops UI labels, shops and prices', () => {
    const raw = [
      'المطابقات المرئية',
      'مطارة ماء رياضية 750 مل - نون',
      'مطارة ماء رياضية 750 مل | Amazon.sa',
      'Sport Water Bottle 750ml - Amazon.com',
      'تسجيل الدخول',
      'مطارة ماء رياضية بسعر 25 ريال',
      'https://www.noon.com/saudi-ar/bottle',
    ];
    const r = rankWebNames(raw);
    expect(r.arabic[0]).toBe('مطارة ماء رياضية 750 مل');
    expect(r.arabic).not.toContain('المطابقات المرئية');
    expect(r.arabic).not.toContain('تسجيل الدخول');
    expect(r.arabic).not.toContain('نون'); // shop name, not a product name
    expect(r.arabic.some((n) => n.includes('ريال'))).toBe(false);
    expect(r.other[0]).toBe('Sport Water Bottle 750ml');
  });
  it('turns mixed titles into Arabic-only names', () => {
    expect(arabicPart('شنطة كرات Nike كبيرة')).toBe('شنطة كرات كبيرة');
    expect(rankWebNames(['ميدالية ذهبية Gold Medal']).arabic).toEqual(['ميدالية ذهبية']);
  });
  it('returns nothing useful for empty pages', () => {
    expect(rankWebNames([])).toEqual({ arabic: [], other: [] });
    expect(rankWebNames(['Google', 'الكل', '123']).arabic).toEqual([]);
  });
});
