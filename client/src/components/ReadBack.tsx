import { motion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';

interface Props {
  text: string;
  unclear: boolean;
  onConfirm(text: string): void;
  onRewrite(): void;
}

/**
 * The diary shows, in faint ink, what it believes was written, so a misread word can be
 * corrected before it answers.
 */
export function ReadBack({ text, unclear, onConfirm, onRewrite }: Props) {
  const [value, setValue] = useState(text);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  const confirm = () => value.trim() && onConfirm(value.trim());

  return (
    <motion.div
      className="read-back pointer-events-auto w-full"
      initial={{ opacity: 0, filter: 'blur(4px)' }}
      animate={{ opacity: 1, filter: 'blur(0px)', transition: { duration: 1.2 } }}
      exit={{ opacity: 0, filter: 'blur(5px)', transition: { duration: 0.8 } }}
    >
      <p className="read-back__prompt">{unclear ? 'Your hand is hard to read. Did you write…' : 'Did you write…'}</p>
      <textarea
        ref={field}
        className="read-back__text typed-ink"
        value={value}
        rows={1}
        aria-label="What the diary read. Correct it if needed."
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            confirm();
          }
        }}
      />
      <div className="read-back__actions">
        <button type="button" onClick={confirm} disabled={!value.trim()}>
          yes, that is it
        </button>
        <button type="button" onClick={onRewrite}>
          let me write it again
        </button>
      </div>
    </motion.div>
  );
}
