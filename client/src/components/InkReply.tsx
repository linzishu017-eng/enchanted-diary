import { motion } from 'framer-motion';
import { useEffect, useMemo, useRef } from 'react';
import { useInkReveal } from '../hooks/useInkReveal';

interface Props {
  text: string;
  /** True once the whole reply has arrived. */
  complete: boolean;
  tone?: 'diary' | 'faint';
  reducedMotion: boolean;
  /** The reply has been read: its ink sinks back into the parchment over `fadeMs`. */
  fading?: boolean;
  fadeMs?: number;
  onRevealed?(): void;
}

/** The diary's own handwriting, materialising letter by letter out of the parchment. */
export function InkReply({ text, complete, tone = 'diary', reducedMotion, fading = false, fadeMs = 2600, onRevealed }: Props) {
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

  // The fade lives on a wrapper: the paragraph's own filter is the ink-roughening SVG filter,
  // which cannot be blended with a blur.
  return (
    <motion.div
      className="w-full"
      data-fading={fading || undefined}
      initial={false}
      animate={
        fading
          ? { opacity: 0, filter: 'blur(4px) sepia(0.8) brightness(1.3)' }
          : { opacity: 1, filter: 'blur(0px) sepia(0) brightness(1)' }
      }
      transition={fading ? { duration: fadeMs / 1000, ease: [0.45, 0, 0.7, 0.6] } : { duration: 0 }}
      exit={{ opacity: 0, filter: 'blur(6px) sepia(0) brightness(1)', transition: { duration: 1.2, ease: 'easeIn' } }}
    >
      <p
        className={`ink-reply ${tone === 'faint' ? 'ink-reply--faint' : ''}`}
        aria-live="polite"
        aria-label={finished ? text : undefined}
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
      </p>
    </motion.div>
  );
}
