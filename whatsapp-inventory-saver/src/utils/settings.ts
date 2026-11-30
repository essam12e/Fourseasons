/** Preferences live in chrome.storage.local (Chrome Storage API). */
import { DEFAULT_SETTINGS, type Settings } from '../types';

const KEY = 'settings';

export function mergeSettings(stored: Partial<Settings> | undefined): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...(stored ?? {}),
    scroll: { ...DEFAULT_SETTINGS.scroll, ...(stored?.scroll ?? {}) },
    selectedChats: Array.isArray(stored?.selectedChats) ? stored!.selectedChats : [],
  };
}

export async function loadSettings(): Promise<Settings> {
  const res = await chrome.storage.local.get(KEY);
  return mergeSettings(res[KEY] as Partial<Settings> | undefined);
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await loadSettings();
  const next = mergeSettings({ ...current, ...patch });
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}

export const SETTINGS_KEY = KEY;
