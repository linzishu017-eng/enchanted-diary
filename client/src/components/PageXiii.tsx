import { motion } from 'framer-motion';
import { useEffect, useRef } from 'react';

/** The letter on the hidden page, exactly as the keeper wrote it. */
export const LETTER = [
  "So, you've found it. Most people only read what's written on the surface. But you chose to look deeper.",
  'Perhaps you and my keeper have something in common — curiosity.',
  'This diary was created not merely to tell a story, but to invite someone to discover it.',
  'The diary may close, but curiosity should never end.',
];

interface Props {
  reducedMotion: boolean;
  onClose(): void;
}

/**
 * Page XIII: an older, darker leaf that surfaces through the diary page. Its ink bleeds in
 * line by line, then keeps slowly fading and returning, as if the page were still deciding
 * whether to be read.
 */
export function PageXiii({ reducedMotion, onClose }: Props) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const firstLineAt = reducedMotion ? 0 : 1.6;
  const lineGap = reducedMotion ? 0 : 1.5;
  const closeAt = firstLineAt + lineGap * LETTER.length;

  useEffect(() => {
    closeButton.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <motion.div
      className="page-xiii absolute inset-0 z-40"
      role="dialog"
      aria-modal="true"
      aria-labelledby="page-xiii-title"
      initial={
        reducedMotion
          ? { opacity: 0 }
          : { opacity: 0, clipPath: 'circle(0% at 50% 42%)', filter: 'blur(8px) sepia(1) brightness(1.5)' }
      }
      animate={
        reducedMotion
          ? { opacity: 1 }
          : { opacity: 1, clipPath: 'circle(150% at 50% 42%)', filter: 'blur(0px) sepia(0) brightness(1)' }
      }
      exit={
        reducedMotion
          ? { opacity: 0, transition: { duration: 0.3 } }
          : { opacity: 0, filter: 'blur(6px) sepia(0.8) brightness(1.3)', transition: { duration: 1.2, ease: 'easeIn' } }
      }
      transition={{ duration: reducedMotion ? 0.3 : 2.2, ease: [0.22, 0.8, 0.3, 1] }}
    >
      {!reducedMotion && (
        <motion.div
          className="page-xiii__glow pointer-events-none absolute inset-0"
          aria-hidden="true"
          initial={{ opacity: 0.9, scale: 0.2 }}
          animate={{ opacity: 0, scale: 1.6 }}
          transition={{ duration: 2.6, ease: 'easeOut' }}
        />
      )}

      <div className="page-xiii__leaf absolute inset-0 overflow-y-auto overscroll-contain px-6 pt-10 pb-6 sm:px-10">
        <h2 id="page-xiii-title" className="page-xiii__numeral">
          <span aria-hidden="true">XIII</span>
          <span className="sr-only">Page thirteen</span>
        </h2>

        <div className="page-xiii__letter">
          {LETTER.map((line, i) => (
            <p
              key={i}
              className="page-xiii__line"
              style={{
                animationDelay: reducedMotion ? undefined : `${firstLineAt + i * lineGap}s, ${closeAt + 2 + i * 0.7}s`,
              }}
            >
              {line}
            </p>
          ))}
        </div>

        <motion.div
          className="page-xiii__actions"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: closeAt, duration: 1.2 }}
        >
          <button ref={closeButton} type="button" onClick={onClose}>
            close the page
          </button>
        </motion.div>
      </div>
    </motion.div>
  );
}
