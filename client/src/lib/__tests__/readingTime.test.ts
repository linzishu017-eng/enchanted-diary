import { describe, expect, it } from 'vitest';
import { AFTER_READING_MS, lingerMs, readingMs } from '../readingTime';

describe('reading time', () => {
  it('reads English at 200 words a minute', () => {
    expect(readingMs('one two three four five six seven eight nine ten')).toBe(3000);
    expect(readingMs(Array(200).fill('word').join(' '))).toBe(60_000);
  });

  it('ignores punctuation, extra spaces and line breaks when counting words', () => {
    expect(readingMs('  Hello…  you —\n\nthere!  ')).toBe(900);
  });

  it('reads Chinese and Japanese by character, at 300 a minute', () => {
    expect(readingMs('我记得你。')).toBe(800); // four characters; the full stop is not one
    expect(readingMs('あなたを覚えています')).toBe(2000);
  });

  it('adds the two together for mixed text', () => {
    // two English words (600 ms) + three Han characters (600 ms)
    expect(readingMs('Hello Lin, 你好吗')).toBe(1200);
  });

  it('reads other spaced scripts by word', () => {
    expect(readingMs('Привет, как дела')).toBe(900);
  });

  it('waits exactly five seconds after the reading time', () => {
    expect(AFTER_READING_MS).toBe(5000);
    for (const text of ['', 'Hi', 'I read "Hi". I remember 0 earlier pages.', '中人大']) {
      expect(lingerMs(text)).toBe(readingMs(text) + 5000);
    }
    expect(lingerMs('')).toBe(5000);
  });
});

describe('LIN’s examples', () => {
  const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
  it.each([
    [20, 6_000, 11_000],
    [50, 15_000, 20_000],
    [100, 30_000, 35_000],
  ])('%i English words: %i ms reading, fading starts at %i ms', (count, reading, linger) => {
    expect(readingMs(words(count))).toBe(reading);
    expect(lingerMs(words(count))).toBe(linger);
  });
});
