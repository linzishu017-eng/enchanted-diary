import { motion } from 'framer-motion';
import { useEffect, useMemo, useRef } from 'react';
import { useInkReveal } from '../hooks/useInkReveal';

interface Props {
  text: string;
  /** True once the whole reply has arrived. */
  complete: boolean;
  tone?: 'diary' | 'faint';
  reducedMotion: boolean;
  onRevealed?(): void;
}

/** The diary's own handwriting, materialising letter by letter out of the parchment. */
export function InkReply({ text, complete, tone = 'diary', reducedMotion, onRevealed }: Props) {
  const revealed = useInkReveal(text, reducedMotion);
  const finished = complete && revealed >= text.length;

  const onRevealedRef = useRef(onRevealed);
  onRevealedRef.current = onRevealed;
  useEffect(() => {
    if (finished) onRevealedRef.current?.();
  }, [finished]);

  // Split into words (kept whole so they never wrap mid-word) of individual letters.
  const words = useMemo(() => {
    const result: Array<{ start: number; chars: string[] }> = [];
    let index = 0;
    for (const token of text.match(/\s+|\S+/g) ?? []) {
      result.push({ start: index, chars: [...token] });
      index += token.length;
    }
    return result;
  }, [text]);

  return (
    <motion.p
      className={`ink-reply ${tone === 'faint' ? 'ink-reply--faint' : ''}`}
      aria-live="polite"
      aria-label={finished ? text : undefined}
      exit={{ opacity: 0, filter: 'blur(6px)', transition: { duration: 1.2, ease: 'easeIn' } }}
    >
      {words.map(({ start, chars }) =>
        /^\s+$/.test(chars.join('')) ? (
          chars.includes('\n') ? <br key={start} /> : ' '
        ) : (
          <span key={start} className="whitespace-nowrap" aria-hidden={finished}>
            {chars.map((char, i) =>
              start + i < revealed ? (
                <span key={i} className="ink-letter" style={{ animationDelay: `${((start + i) * 37) % 140}ms` }}>
                  {char}
                </span>
              ) : null,
            )}
          </span>
        ),
      )}
    </motion.p>
  );
}
