import { AnimatePresence } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { Cover } from './components/Cover';
import { Diary } from './components/Diary';
import { Leather } from './components/Leather';
import { ToothPuncture } from './components/ToothPuncture';
import { forgetMemories, loadMemories } from './lib/memory';
import { setDiaryBusy } from './lib/pwa';
import { trackVisualViewport } from './lib/viewport';
import { wornEdge } from './lib/wornEdge';

export default function App() {
  const [open, setOpen] = useState(false);
  const [memories, setMemories] = useState(loadMemories);
  const leftEdge = useMemo(() => wornEdge(21, 1.6, 24), []);
  const rightEdge = useMemo(() => wornEdge(42, 1.6, 24), []);

  useEffect(() => trackVisualViewport(), []);

  // App updates wait while the diary is open, so a reload never wipes unsent ink.
  useEffect(() => setDiaryBusy(open), [open]);

  return (
    <main className="desk">
      {/* Roughens ink edges so text reads as ink sunk into fibrous paper, not as a screen font. */}
      <svg width="0" height="0" className="absolute" aria-hidden="true">
        <filter id="ink-rough" x="-5%" y="-20%" width="110%" height="140%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="5" result="grain" />
          <feDisplacementMap in="SourceGraphic" in2="grain" scale="1.6" />
        </filter>
      </svg>
      <div className="book" aria-hidden={!open}>
        <Leather seed={3} className="book__boards" creases={false} />
        <div className="book__block">
          <section className="page page--left" style={{ clipPath: leftEdge }} aria-hidden="true">
            <ToothPuncture surface="paper" className="page__puncture" />
          </section>
          <section className="page page--right" style={{ clipPath: rightEdge }} aria-label="Diary page">
            {open && <Diary memories={memories} onMemoriesChange={setMemories} />}
          </section>
        </div>
      </div>

      <AnimatePresence>
        {!open && (
          <Cover
            hasMemories={memories.length > 0}
            onOpen={() => setOpen(true)}
            onForget={() => {
              forgetMemories();
              setMemories([]);
            }}
          />
        )}
      </AnimatePresence>
    </main>
  );
}
