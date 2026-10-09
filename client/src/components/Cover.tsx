import { motion } from 'framer-motion';

interface Props {
  hasMemories: boolean;
  onOpen(): void;
  onForget(): void;
}

export function Cover({ hasMemories, onOpen, onForget }: Props) {
  return (
    <motion.div
      className="cover-scene fixed inset-0 z-30 flex items-center justify-center"
      exit={{ opacity: 0, transition: { delay: 0.9, duration: 0.5 } }}
    >
      <motion.div
        className="cover"
        style={{ transformOrigin: 'left center' }}
        exit={{ rotateY: -110, opacity: 0.2, transition: { duration: 1.2, ease: [0.6, 0, 0.3, 1] } }}
      >
        <div className="cover__frame">
          <p className="cover__ornament" aria-hidden="true">
            ❦
          </p>
          <h1 className="cover__title">Enchanted Diary</h1>
          <p className="cover__subtitle">Write, and it shall answer</p>
          <button type="button" className="cover__open" onClick={onOpen} autoFocus>
            Open the diary
          </button>
          {hasMemories && (
            <button type="button" className="cover__forget" onClick={onForget}>
              Make it forget me
            </button>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
