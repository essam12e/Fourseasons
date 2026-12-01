/**
 * "Search the internet" for a product name (user-initiated only).
 * 1. ask Chrome for permission to Google Lens (first time only);
 * 2. open a background tab that uploads the picture to Google Lens;
 * 3. read result titles from the results page (chrome.scripting);
 * 4. return ranked Arabic name candidates. If nothing can be read (Google
 *    changed its page, consent screen, captcha…), the results tab is brought
 *    to the front so the user can read the name there.
 */
import { getRepo } from '../hooks/useFolder';
import { KV_WEB_SEARCH_IMAGE } from '../storage/database/keys';
import { extractPageTexts, rankWebNames, type WebNameCandidates } from '../inventory/web-names';

export const GOOGLE_ORIGINS = ['https://lens.google.com/*', 'https://www.google.com/*', 'https://www.google.com.sa/*', 'https://consent.google.com/*'];
const RESULT_HOSTS = /(^|\.)google\.(com|com\.sa)$/;

export async function ensureGooglePermission(): Promise<boolean> {
  if (await chrome.permissions.contains({ origins: GOOGLE_ORIGINS })) return true;
  return chrome.permissions.request({ origins: GOOGLE_ORIGINS }); // needs a user click
}

export interface WebSearchResult extends WebNameCandidates {
  tabId: number;
  /** true when the results tab was shown to the user because nothing could be read. */
  shownToUser: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function searchProductOnWeb(image: Blob, onStatus: (s: 'uploading' | 'reading') => void): Promise<WebSearchResult> {
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const repo = await getRepo();
  await repo.setKv(KV_WEB_SEARCH_IMAGE, { bytes: await image.arrayBuffer(), mime: image.type || 'image/jpeg', requestId });
  onStatus('uploading');
  const tab = await chrome.tabs.create({ url: chrome.runtime.getURL(`src/search/index.html#${requestId}`), active: false });
  const tabId = tab.id!;
  const deadline = Date.now() + 35_000;
  let best: WebNameCandidates = { arabic: [], other: [] };
  let stableRounds = 0;
  while (Date.now() < deadline) {
    await sleep(1500);
    let t: chrome.tabs.Tab;
    try {
      t = await chrome.tabs.get(tabId);
    } catch {
      throw new Error('search_tab_closed');
    }
    let host = '';
    try {
      host = new URL(t.url ?? '').hostname;
    } catch {
      /* not navigated yet */
    }
    if (!RESULT_HOSTS.test(host) || host === 'consent.google.com') continue;
    onStatus('reading');
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: extractPageTexts });
      const ranked = rankWebNames((res?.result as string[]) ?? []);
      if (ranked.arabic.length + ranked.other.length > best.arabic.length + best.other.length) {
        best = ranked;
        stableRounds = 0;
      } else if (best.arabic.length || best.other.length) {
        stableRounds++;
      }
      // Results render progressively: stop once they stop growing.
      if (best.arabic.length >= 3 || (stableRounds >= 2 && (best.arabic.length || best.other.length))) break;
    } catch {
      /* page still loading / not scriptable yet (e.g. Google consent page) */
    }
  }
  const nothing = !best.arabic.length && !best.other.length;
  if (nothing) await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
  await repo.deleteKv(KV_WEB_SEARCH_IMAGE).catch(() => undefined);
  return { ...best, tabId, shownToUser: nothing };
}

export async function showResultsTab(tabId: number): Promise<void> {
  try {
    const t = await chrome.tabs.update(tabId, { active: true });
    if (t?.windowId !== undefined) await chrome.windows.update(t.windowId, { focused: true });
  } catch {
    /* tab was closed */
  }
}
