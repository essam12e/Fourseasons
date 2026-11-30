import { useCallback, useEffect, useState } from 'react';
import type { Settings } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { loadSettings, mergeSettings, saveSettings, SETTINGS_KEY } from '../utils/settings';
import { translate, type StringKey } from '../i18n/strings';

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void loadSettings().then((s) => {
      setSettings(s);
      setLoaded(true);
    });
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes[SETTINGS_KEY]) setSettings(mergeSettings(changes[SETTINGS_KEY].newValue as Partial<Settings>));
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);

  const update = useCallback(async (patch: Partial<Settings>) => {
    setSettings(await saveSettings(patch));
  }, []);

  useEffect(() => {
    document.documentElement.lang = settings.language;
    document.documentElement.dir = settings.language === 'ar' ? 'rtl' : 'ltr';
  }, [settings.language]);

  const t = useCallback(
    (key: StringKey | string, params?: Record<string, string | number>) => translate(settings.language, key, params),
    [settings.language],
  );

  return { settings, loaded, update, t };
}
