import { useEffect, useState } from 'react';

const CHAR_DELAY_MS = 42;

/** Extra pause after punctuation so the reply reads as if it is being thought through. */
export function delayAfter(char: string): number {
  if (/[.!?…]/.test(char)) return CHAR_DELAY_MS * 9;
  if (/[,;:—–]/.test(char)) return CHAR_DELAY_MS * 4;
  if (char === '\n') return CHAR_DELAY_MS * 6;
  return CHAR_DELAY_MS;
}

/**
 * Reveals `target` one character at a time, at a handwriting pace. `target` may keep
 * growing while text streams in; the reveal simply catches up.
 */
export function useInkReveal(target: string, reducedMotion: boolean): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (target.length < count) setCount(0);
  }, [target, count]);

  useEffect(() => {
    if (reducedMotion) {
      setCount(target.length);
      return;
    }
    if (count >= target.length) return;
    const timer = window.setTimeout(
      () => setCount((c) => Math.min(c + 1, target.length)),
      count === 0 ? 0 : delayAfter(target[count - 1]),
    );
    return () => window.clearTimeout(timer);
  }, [target, count, reducedMotion]);

  return Math.min(count, target.length);
}
