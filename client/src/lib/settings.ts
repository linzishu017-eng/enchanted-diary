import { useCallback, useState } from 'react';

export type ReviewPolicy = 'unsure' | 'always' | 'never';

export interface DiarySettings {
  /** Hand handwriting to the diary after a pause. On by default. */
  autoSubmit: boolean;
  /** How long the pen must rest before the diary takes the page. */
  pauseMs: number;
  /** When to show what the diary read before it answers. */
  review: ReviewPolicy;
  /** Passphrase for servers that set DIARY_ACCESS_CODE. Kept only on this device. */
  accessCode: string;
}

// v2: the defaults changed to pause-to-submit and no read-back, so earlier saved choices start fresh.
const KEY = 'enchanted-diary:settings:v2';
export const PAUSE_CHOICES_MS = [2000, 3000, 5000] as const;
export const DEFAULT_SETTINGS: DiarySettings = { autoSubmit: true, pauseMs: 3000, review: 'never', accessCode: '' };

export function loadSettings(): DiarySettings {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<DiarySettings>;
    return {
      autoSubmit: stored.autoSubmit !== false,
      pauseMs: (PAUSE_CHOICES_MS as readonly number[]).includes(stored.pauseMs as number)
        ? (stored.pauseMs as number)
        : DEFAULT_SETTINGS.pauseMs,
      review: stored.review === 'always' || stored.review === 'unsure' ? stored.review : 'never',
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
