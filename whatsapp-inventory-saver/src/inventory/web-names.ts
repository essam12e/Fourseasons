/**
 * Turns the raw texts read from a Google Lens results page into product-name
 * candidates: removes Google UI labels, shop/site suffixes, prices and URLs,
 * keeps Arabic names first (product names must be Arabic), and offers an
 * Arabic-only version of mixed titles ("مطارة ماء Nike 750" → "مطارة ماء 750").
 */
import { cleanName, isArabicName } from './arabic';

const UI_WORDS = new Set(
  [
    'google', 'google lens', 'lens', 'عدسة', 'عدسة google', 'بحث', 'البحث', 'الكل', 'الصور', 'صور', 'فيديو', 'الأخبار', 'تسوق', 'التسوق',
    'المزيد', 'عرض المزيد', 'عرض الكل', 'تسجيل الدخول', 'ملاحظات', 'إرسال ملاحظات', 'مساعدة', 'الخصوصية', 'البنود', 'الشروط', 'الإعدادات',
    'مطابقات مرئية', 'المطابقات المرئية', 'مطابقات تامة', 'المطابقات التامة', 'نتائج مرئية', 'ترجمة', 'واجب منزلي', 'نص', 'اختيار نص',
    'about this image', 'all', 'images', 'shopping', 'videos', 'news', 'more', 'sign in', 'feedback', 'send feedback', 'help', 'privacy',
    'terms', 'settings', 'visual matches', 'exact matches', 'translate', 'homework', 'text', 'search', 'products', 'see more', 'see exact matches',
    'نتائج البحث', 'منتجات', 'مواقع', 'لمزيد من المعلومات', 'هل هذه النتائج مفيدة', 'نعم', 'لا',
    // shop / site names that appear next to product titles
    'نون', 'نون السعودية', 'امازون', 'أمازون', 'أمازون السعودية', 'امازون السعودية', 'جرير', 'مكتبة جرير', 'اكسترا', 'إكسترا', 'حراج', 'ساكو',
    'سنتربوينت', 'هوم سنتر', 'ايكيا', 'إيكيا', 'علي اكسبرس', 'شي ان', 'تيمو', 'نمشي', 'سوق', 'متجر', 'المتجر', 'السعودية', 'الرياض', 'جدة',
  ].map((s) => s.toLowerCase()),
);

const SITE_SUFFIX = /\s*[|\-–—•·:]\s*(amazon|amazon\.sa|noon|نون|أمازون|امازون|aliexpress|alibaba|ebay|temu|shein|jarir|جرير|extra|اكسترا|ikea|ايكيا|walmart|instagram|facebook|pinterest|youtube|tiktok|x|twitter|haraj|حراج|[a-z0-9.-]+\.(com|sa|net|org|ae|eg))\b.*$/i;
const PRICE = /(\d[\d.,]*\s*(ر\.?\s?س|ريال|sar|sr|usd|\$|aed|درهم))|((ر\.?\s?س|sar|\$)\s*\d[\d.,]*)/gi;
const URLISH = /(https?:\/\/|www\.)\S+/gi;

function strip(text: string): string {
  return text
    .replace(URLISH, ' ')
    .replace(PRICE, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(SITE_SUFFIX, '')
    .replace(/[«»"“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Keep only the Arabic words (and numbers) of a mixed title. */
export function arabicPart(text: string): string {
  return cleanName(
    text
      .split(/\s+/)
      .filter((w) => !/[A-Za-z]/.test(w))
      .join(' ')
      .replace(/^[\s\-–—|:,.]+|[\s\-–—|:,.]+$/g, ''),
  );
}

export interface WebNameCandidates {
  arabic: string[];
  other: string[];
}

export function rankWebNames(raw: string[], max = 8): WebNameCandidates {
  const score = new Map<string, number>();
  const others = new Map<string, number>();
  raw.forEach((text, i) => {
    const weight = 1 + Math.max(0, 30 - i) / 30; // earlier results weigh more
    for (const part of strip(text).split(/\s+[|•·]\s+|\s+[-–—]\s+/)) {
      const t = cleanName(part);
      if (t.length < 3 || t.length > 80 || UI_WORDS.has(t.toLowerCase()) || /^[\d\s.,-]+$/.test(t)) continue;
      // Web titles: keep only the Arabic words (English there is usually a translation, not a size).
      const ar = isArabicName(t) && !/[A-Za-z]/.test(t) ? t : /[\u0600-\u06FF]/.test(t) ? arabicPart(t) : '';
      if (ar && ar.length >= 3 && isArabicName(ar) && !/[A-Za-z]/.test(ar) && !UI_WORDS.has(ar.toLowerCase())) score.set(ar, (score.get(ar) ?? 0) + weight);
      else if (!ar) others.set(t, (others.get(t) ?? 0) + weight);
    }
  });
  const sort = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).map(([s]) => s);
  return { arabic: sort(score).slice(0, max), other: sort(others).slice(0, 4) };
}

/**
 * Runs INSIDE the Google results tab (chrome.scripting.executeScript): must be
 * self-contained. Collects titles of visual matches, link labels and headings.
 */
export function extractPageTexts(): string[] {
  const root = document.querySelector('[role="main"]') ?? document.body;
  const out: string[] = [];
  const push = (s: string | null | undefined) => {
    const t = (s ?? '').replace(/\s+/g, ' ').trim();
    if (t.length >= 3 && t.length <= 160) out.push(t);
  };
  root.querySelectorAll('[data-item-title]').forEach((e) => push(e.getAttribute('data-item-title')));
  root.querySelectorAll('a[href]').forEach((a) => {
    let host = '';
    try {
      host = new URL((a as HTMLAnchorElement).href, location.href).hostname;
    } catch {
      return;
    }
    if (/(^|\.)google\./.test(host) || /gstatic|googleusercontent/.test(host)) return;
    push(a.getAttribute('aria-label'));
    a.querySelectorAll('h3, [role="heading"], div[style*="-webkit-line-clamp"], span').forEach((e) => push(e.textContent));
    a.querySelectorAll('img[alt]').forEach((e) => push(e.getAttribute('alt')));
  });
  root.querySelectorAll('h1, h2, h3, [role="heading"]').forEach((e) => push(e.textContent));
  return [...new Set(out)].slice(0, 120);
}
