/**
 * How long the diary's answer stays on the page before its ink sinks back into the parchment.
 *
 * Words in space-separated scripts are read at about 200 words a minute. Chinese and Japanese
 * have no spaces between words, so each character is counted instead, at about 300 a minute
 * (a comfortable pace for reading handwriting-like text). Mixed text adds the two together.
 */
export const WORDS_PER_MINUTE = 200;
export const CJK_CHARS_PER_MINUTE = 300;
/** The extra time given after the estimated reading time, before the ink begins to fade. */
export const AFTER_READING_MS = 5000;

// Han ideographs (incl. extensions and compatibility forms), Hiragana and Katakana.
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const WORD = /[\p{L}\p{N}]/u;

export function readingMs(text: string): number {
  const cjk = text.match(CJK)?.length ?? 0;
  const words = text
    .replace(CJK, ' ')
    .split(/\s+/)
    .filter((token) => WORD.test(token)).length;
  return Math.round((words / WORDS_PER_MINUTE + cjk / CJK_CHARS_PER_MINUTE) * 60_000);
}

/** Reading time plus exactly {@link AFTER_READING_MS}. */
export function lingerMs(text: string): number {
  return readingMs(text) + AFTER_READING_MS;
}
