import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DiaryApiError, recognizeHandwriting, streamReply, type DiaryTurn } from '../lib/api';
import { saveMemories } from '../lib/memory';
import { HandwritingCanvas, type HandwritingCanvasHandle } from './HandwritingCanvas';
import { EraseIcon, KeysIcon, QuillIcon, UndoIcon } from './Icons';
import { InkReply } from './InkReply';
import { VanishingText } from './VanishingText';

type Mode = 'handwriting' | 'typing';
/** composing → vanishing → listening → replying → replied (→ composing on the next stroke) */
type Phase = 'composing' | 'vanishing' | 'listening' | 'replying' | 'replied';

interface Reply {
  id: number;
  text: string;
  complete: boolean;
  tone: 'diary' | 'faint';
}

const VANISH_MS = 2600;
/** Like the diary in the films, a pause in the writing is taken as the end of the message. */
const PAUSE_TO_SUBMIT_MS = 3500;
const MODE_KEY = 'enchanted-diary:mode';

const WHISPERS = {
  unreadable: 'Your words blurred before I could read them. Write to me again, a little larger perhaps.',
  noHandwriting:
    'My eyes cannot make out handwriting here. Touch the little keys above and write to me that way.',
  lostInk: 'The ink would not reach me. Something stands between us — try again in a moment.',
  silent: 'I… cannot find the words just now. Write to me again.',
} as const;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function initialMode(): Mode {
  try {
    if (localStorage.getItem(MODE_KEY) === 'typing') return 'typing';
  } catch {
    // ignore
  }
  return 'handwriting';
}

interface Props {
  memories: DiaryTurn[];
  onMemoriesChange(memories: DiaryTurn[]): void;
}

export function Diary({ memories, onMemoriesChange }: Props) {
  const reducedMotion = useReducedMotion() ?? false;
  const vanishMs = reducedMotion ? 500 : VANISH_MS;

  const [mode, setMode] = useState<Mode>(initialMode);
  const [phase, setPhase] = useState<Phase>('composing');
  const [hasInk, setHasInk] = useState(false);
  const [draft, setDraft] = useState('');
  const [vanishingText, setVanishingText] = useState<string | null>(null);
  const [canvasVanishing, setCanvasVanishing] = useState(false);
  const [reply, setReply] = useState<Reply | null>(null);

  const canvas = useRef<HandwritingCanvasHandle>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const memoriesRef = useRef(memories);
  memoriesRef.current = memories;
  const replyId = useRef(0);
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => () => inFlight.current?.abort(), []);

  useEffect(() => {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      // ignore
    }
  }, [mode]);

  const canWrite = phase === 'composing' || phase === 'replied';

  useEffect(() => {
    if (mode === 'typing' && canWrite) textarea.current?.focus({ preventScroll: true });
  }, [mode, canWrite]);
  const canSubmit = canWrite && (mode === 'handwriting' ? hasInk : draft.trim().length > 0);

  const pauseTimer = useRef<number | undefined>(undefined);
  const submitRef = useRef<() => void>(() => {});
  const cancelPause = useCallback(() => window.clearTimeout(pauseTimer.current), []);
  const armPause = useCallback(() => {
    window.clearTimeout(pauseTimer.current);
    pauseTimer.current = window.setTimeout(() => submitRef.current(), PAUSE_TO_SUBMIT_MS);
  }, []);
  useEffect(() => cancelPause, [cancelPause]);

  /** The diary's previous answer sinks back into the page when new writing begins. */
  const beginWriting = useCallback(() => {
    setReply(null);
    setPhase('composing');
  }, []);

  const whisper = (text: string) => {
    setReply({ id: ++replyId.current, text, complete: true, tone: 'faint' });
    setPhase('replying');
  };

  const submit = async () => {
    cancelPause();
    if (!canSubmit) return;

    let image: string | null = null;
    let typed: string | null = null;
    if (mode === 'handwriting') {
      image = canvas.current?.exportImage() ?? null;
      if (!image) return;
      setCanvasVanishing(true);
    } else {
      typed = draft.trim();
      setVanishingText(draft);
      setDraft('');
    }

    setReply(null);
    setPhase('vanishing');
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;

    const vanished = wait(vanishMs).then(() => {
      canvas.current?.clear();
      setCanvasVanishing(false);
      setVanishingText(null);
    });

    let message = typed;
    if (image) {
      try {
        message = await recognizeHandwriting(image, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) return;
        await vanished;
        whisper(
          error instanceof DiaryApiError && error.code === 'handwriting_unavailable'
            ? WHISPERS.noHandwriting
            : WHISPERS.lostInk,
        );
        return;
      }
    }

    await vanished;
    if (controller.signal.aborted) return;
    if (!message) {
      whisper(WHISPERS.unreadable);
      return;
    }

    setPhase('listening');
    const id = ++replyId.current;
    let started = false;
    try {
      const full = await streamReply(
        message,
        memoriesRef.current,
        (fragment) => {
          if (!started) {
            started = true;
            setPhase('replying');
            setReply({ id, text: '', complete: false, tone: 'diary' });
          }
          setReply((r) => (r?.id === id ? { ...r, text: r.text + fragment } : r));
        },
        controller.signal,
      );
      if (!full.trim()) {
        whisper(WHISPERS.silent);
        return;
      }
      setReply((r) => (r?.id === id ? { ...r, complete: true } : r));
      onMemoriesChange(
        saveMemories([...memoriesRef.current, { role: 'writer', text: message }, { role: 'diary', text: full.trim() }]),
      );
    } catch {
      if (controller.signal.aborted) return;
      if (started) {
        // Keep whatever the diary managed to write before it was interrupted.
        setReply((r) => (r?.id === id ? { ...r, complete: true } : r));
      } else {
        whisper(WHISPERS.lostInk);
      }
    }
  };

  submitRef.current = () => void submit();

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  // Ctrl/⌘ + Enter submits from anywhere, including handwriting mode.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        void submit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const toggleMode = () => {
    if (phase === 'replied') beginWriting();
    cancelPause();
    setMode((m) => (m === 'handwriting' ? 'typing' : 'handwriting'));
  };
  const showHint = phase === 'composing' && !reply && !hasInk && mode === 'handwriting';

  return (
    <div className="writing-surface relative h-full w-full">
      <button
        type="button"
        className="page-control page-control--corner absolute top-2 right-2 z-20"
        onClick={toggleMode}
        aria-label={mode === 'handwriting' ? 'Switch to typing' : 'Switch to handwriting'}
        title={mode === 'handwriting' ? 'Type instead' : 'Write by hand'}
      >
        {mode === 'handwriting' ? <KeysIcon width={16} height={16} /> : <QuillIcon width={16} height={16} />}
      </button>

      {/* Handwriting layer (kept mounted so ink survives a mode switch). */}
      <motion.div
        className="absolute inset-0"
        hidden={mode !== 'handwriting'}
        initial={false}
        animate={
          canvasVanishing
            ? { opacity: 0, filter: 'blur(4px) sepia(0.8) brightness(1.4)', scale: 1.004 }
            : { opacity: 1, filter: 'blur(0px) sepia(0) brightness(1)', scale: 1 }
        }
        transition={canvasVanishing ? { duration: vanishMs / 1000, ease: [0.45, 0, 0.7, 0.6] } : { duration: 0 }}
      >
        <HandwritingCanvas
          ref={canvas}
          disabled={!canWrite || mode !== 'handwriting'}
          onBeginWriting={beginWriting}
          onInkChange={(ink) => {
            setHasInk(ink);
            if (!ink) cancelPause();
          }}
          onStrokeStart={cancelPause}
          onStrokeEnd={armPause}
        />
      </motion.div>

      {/* Typing layer */}
      {mode === 'typing' && (
        <div className="absolute inset-0 overflow-y-auto px-6 pt-11 pb-16 sm:px-9">
          {vanishingText !== null ? (
            <VanishingText text={vanishingText} duration={vanishMs} />
          ) : (
            <textarea
              ref={textarea}
              className="typed-ink block h-full w-full resize-none bg-transparent outline-none"
              value={draft}
              disabled={!canWrite}
              placeholder={reply ? '' : 'Write to me…'}
              aria-label="Your message to the diary"
              enterKeyHint="send"
              autoCapitalize="sentences"
              spellCheck={false}
              onChange={(event) => {
                if (!draft && event.target.value && reply) beginWriting();
                setDraft(event.target.value);
              }}
              onKeyDown={handleKeyDown}
            />
          )}
        </div>
      )}

      {/* The diary's reply, written over the page */}
      <div className="pointer-events-none absolute inset-x-0 top-0 bottom-14 flex items-start px-6 pt-11 sm:px-9">
        <AnimatePresence>
          {phase === 'listening' && (
            <motion.div
              key="listening"
              className="ink-blot"
              initial={{ opacity: 0, scale: 0.4 }}
              animate={{ opacity: 0.7, scale: 1 }}
              exit={{ opacity: 0, scale: 1.4, transition: { duration: 0.6 } }}
              aria-label="The diary is reading your words"
              role="status"
            />
          )}
          {reply && (
            <InkReply
              key={reply.id}
              text={reply.text}
              complete={reply.complete}
              tone={reply.tone}
              reducedMotion={reducedMotion}
              onRevealed={() => setPhase((p) => (p === 'replying' ? 'replied' : p))}
            />
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {showHint && (
          <motion.p
            className="writing-hint pointer-events-none absolute inset-x-0 top-1/3 text-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { delay: 0.6, duration: 1.2 } }}
            exit={{ opacity: 0, transition: { duration: 0.4 } }}
          >
            Write to me…
          </motion.p>
        )}
      </AnimatePresence>

      <div className="absolute inset-x-0 bottom-0 z-20 flex items-end justify-between px-2 pb-2">
        <div className="flex gap-2">
          {mode === 'handwriting' && hasInk && canWrite && (
            <>
              <button type="button" className="page-control" onClick={() => canvas.current?.undo()} aria-label="Undo last stroke" title="Undo">
                <UndoIcon width={18} height={18} />
              </button>
              <button type="button" className="page-control" onClick={() => canvas.current?.clear()} aria-label="Clear the page" title="Clear">
                <EraseIcon width={18} height={18} />
              </button>
            </>
          )}
        </div>
        <button
          type="button"
          className="page-control page-control--seal"
          onClick={() => void submit()}
          disabled={!canSubmit}
          aria-label="Give your words to the diary"
          title="Give your words to the diary (or simply pause)"
        >
          <QuillIcon width={20} height={20} />
        </button>
      </div>
    </div>
  );
}
