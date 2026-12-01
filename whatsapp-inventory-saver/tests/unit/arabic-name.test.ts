import { describe, expect, it } from 'vitest';
import { isArabicName } from '../../src/inventory/arabic';

describe('Arabic product names', () => {
  it.each(['كسارات مقاس M', 'كسارات مقاس S', 'كسارات مقاس L', 'تيشيرت مقاس XXL', 'مطارة ماء 750ml', 'شنطة Nike كبيرة', 'عصا جمباز 10 كيلو', 'كرة قدم رقم 5', 'درع تكريم'])(
    'accepts %s',
    (n) => expect(isArabicName(n)).toBe(true),
  );
  it.each(['Ball bag', 'Nike شنطة', 'M كسارات', 'Sport Water Bottle مطارة', '', '   ', '12345'])('rejects %j', (n) => expect(isArabicName(n)).toBe(false));
});
