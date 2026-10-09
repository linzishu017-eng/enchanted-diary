import { motion } from 'framer-motion';

interface Props {
  text: string;
  duration: number;
}

/** Typed words sinking into the parchment, a little out of step with one another. */
export function VanishingText({ text, duration }: Props) {
  const words = text.split(/(\s+)/);
  const seconds = duration / 1000;
  return (
    <p className="typed-ink pointer-events-none whitespace-pre-wrap" aria-hidden="true">
      {words.map((word, i) =>
        /^\s+$/.test(word) ? (
          word
        ) : (
          <motion.span
            key={i}
            className="inline-block"
            initial={{ opacity: 1, filter: 'blur(0px)', y: 0 }}
            animate={{ opacity: 0, filter: 'blur(5px)', y: 2 }}
            transition={{
              duration: seconds * 0.7,
              delay: ((i * 7919) % 13) / 13 * seconds * 0.3,
              ease: [0.55, 0, 0.75, 0.4],
            }}
          >
            {word}
          </motion.span>
        ),
      )}
    </p>
  );
}
