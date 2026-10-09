import { motion } from 'framer-motion';
import { Leather } from './Leather';
import { ToothPuncture } from './ToothPuncture';

interface Props {
  hasMemories: boolean;
  onOpen(): void;
  onForget(): void;
}

/** A small, plain, battered diary lying closed on the desk. Touch it to open. */
export function Cover({ hasMemories, onOpen, onForget }: Props) {
  return (
    <motion.div
      className="cover-scene fixed inset-0 z-30 flex flex-col items-center justify-center gap-8"
      exit={{ opacity: 0, transition: { delay: 0.8, duration: 0.6 } }}
    >
      <motion.button
        type="button"
        className="closed-diary"
        onClick={onOpen}
        aria-label="Open the diary"
        style={{ transformOrigin: 'left center' }}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0, transition: { duration: 1.4, ease: 'easeOut' } }}
        exit={{ rotateY: -105, opacity: 0, transition: { duration: 1.1, ease: [0.6, 0, 0.3, 1] } }}
      >
        <Leather seed={7} className="closed-diary__cover" corners={['tr', 'br']}>
          <span className="closed-diary__spine" aria-hidden="true" />
          <ToothPuncture surface="leather" className="closed-diary__puncture" />
        </Leather>
        <span className="closed-diary__pages" aria-hidden="true" />
      </motion.button>

      <motion.div
        className="flex flex-col items-center gap-3"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, transition: { delay: 1.6, duration: 1.6 } }}
      >
        <p className="cover-hint">touch the diary to open it</p>
        {hasMemories && (
          <button type="button" className="cover-forget" onClick={onForget}>
            make it forget me
          </button>
        )}
      </motion.div>
    </motion.div>
  );
}
