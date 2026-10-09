import type { DiaryTurn } from './api';

const KEY = 'enchanted-diary:memories';
const MAX_TURNS = 20;

export function loadMemories(): DiaryTurn[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter(
          (t): t is DiaryTurn =>
            (t?.role === 'writer' || t?.role === 'diary') && typeof t?.text === 'string',
        )
      : [];
  } catch {
    return [];
  }
}

export function saveMemories(turns: DiaryTurn[]): DiaryTurn[] {
  const kept = turns.slice(-MAX_TURNS);
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Private mode or full storage: the diary simply forgets.
  }
  return kept;
}

export function forgetMemories() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
