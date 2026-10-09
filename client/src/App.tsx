import { AnimatePresence } from 'framer-motion';
import { useState } from 'react';
import { Cover } from './components/Cover';
import { Diary } from './components/Diary';
import { forgetMemories, loadMemories } from './lib/memory';

function todayInInk() {
  return new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
}

export default function App() {
  const [open, setOpen] = useState(false);
  const [memories, setMemories] = useState(loadMemories);

  return (
    <main className="desk">
      <div className="book" aria-hidden={!open}>
        <section className="page page--left" aria-hidden="true">
          <div className="page-inner flex h-full flex-col items-center justify-center gap-6 px-10 text-center">
            <p className="flyleaf-date">{todayInInk()}</p>
            <p className="flyleaf-ornament">❦</p>
            <p className="flyleaf-motto">
              Whatever is written upon these pages
              <br />
              is read, and remembered.
            </p>
          </div>
        </section>
        <section className="page page--right" aria-label="Diary page">
          <div className="page-inner h-full">
            {open && <Diary memories={memories} onMemoriesChange={setMemories} />}
          </div>
        </section>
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
