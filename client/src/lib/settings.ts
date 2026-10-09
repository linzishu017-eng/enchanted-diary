import { useCallback, useState } from 'react';

export type ReviewPolicy = 'unsure' | 'always' | 'never';

export interface DiarySettings {
  /** Hand handwriting to the diary after a pause. Off by default. */
  autoSubmit: boolean;
  /** When to show what the diary read before it answers. */
  review: ReviewPolicy;
  /** Passphrase for servers that set DIARY_ACCESS_CODE. Kept only on this device. */
  accessCode: string;
}

const KEY = 'enchanted-diary:settings';
export const DEFAULT_SETTINGS: DiarySettings = { autoSubmit: false, review: 'unsure', accessCode: '' };

export function loadSettings(): DiarySettings {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<DiarySettings>;
    return {
      autoSubmit: stored.autoSubmit === true,
      review: stored.review === 'always' || stored.review === 'never' ? stored.review : 'unsure',
      accessCode: typeof stored.accessCode === 'string' ? stored.accessCode : '',
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: DiarySettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Private mode: settings last for this visit only.
  }
}

export function useSettings() {
  const [settings, setSettings] = useState(loadSettings);
  const update = useCallback((patch: Partial<DiarySettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);
  return [settings, update] as const;
}
