/**
 * MV3 service worker. Deliberately thin: Chrome may terminate it at any time,
 * so it holds no state. It keeps the offscreen engine alive, serves settings
 * (chrome.storage is not available in offscreen documents) and opens pages.
 */
import { loadSettings, SETTINGS_KEY, mergeSettings } from '../utils/settings';
import type { RuntimeMessage } from './messages';
import { initSeen } from '../utils/gallery';
import type { Settings } from '../types';

const OFFSCREEN_PATH = 'src/background/offscreen.html';
let creating: Promise<void> | null = null;

async function hasOffscreen(): Promise<boolean> {
  const url = chrome.runtime.getURL(OFFSCREEN_PATH);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  });
  return contexts.length > 0;
}

async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  if (!creating) {
    creating = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_PATH,
        reasons: [chrome.offscreen.Reason.BLOBS],
        justification: 'Runs the local engine: hashes images and writes them to the folder the user selected.',
      })
      .catch((e: unknown) => {
        if (!String(e).includes('single offscreen')) throw e;
      })
      .finally(() => {
        creating = null;
      });
  }
  await creating;
}

async function openDashboard(hash = ''): Promise<void> {
  const url = chrome.runtime.getURL('src/dashboard/index.html');
  const tabs = await chrome.tabs.query({ url: `${url}*` });
  const existing = tabs[0];
  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true, ...(hash ? { url: `${url}#${hash}` } : {}) });
    if (existing.windowId !== undefined) await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: hash ? `${url}#${hash}` : url });
  }
}

chrome.runtime.onInstalled.addListener((details) => {
  void ensureOffscreen();
  // Pictures saved before this install/update are not marked "new" in the gallery.
  void initSeen();
  if (details.reason === 'install') void openDashboard();
});
chrome.runtime.onStartup.addListener(() => void ensureOffscreen());

chrome.alarms.create('wis-keepalive', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'wis-keepalive') void ensureOffscreen();
});

chrome.runtime.onMessage.addListener((msg: RuntimeMessage, _sender, sendResponse) => {
  switch (msg?.kind) {
    case 'sw.ensureEngine':
      ensureOffscreen().then(
        () => sendResponse({ ok: true }),
        (e: unknown) => sendResponse({ ok: false, error: String(e) }),
      );
      return true;
    case 'sw.getSettings':
      loadSettings().then((s) => sendResponse({ ok: true, data: s }));
      return true;
    case 'sw.openDashboard':
      void openDashboard(msg.hash);
      sendResponse({ ok: true });
      return false;
    default:
      return false; // ui.command is answered by the offscreen engine
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[SETTINGS_KEY]) return;
  const settings: Settings = mergeSettings(changes[SETTINGS_KEY].newValue as Partial<Settings>);
  void ensureOffscreen().then(() => chrome.runtime.sendMessage({ kind: 'settings.changed', settings } satisfies RuntimeMessage).catch(() => undefined));
});

void ensureOffscreen();
