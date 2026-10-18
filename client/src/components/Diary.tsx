import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { DiaryApiError, fetchHealth, recognizeHandwriting, streamReply, type DiaryTurn, type Recognition } from '../lib/api';
import { saveMemories } from '../lib/memory';
import { advance, loadStage, saveStage } from '../lib/pageXiii';
import { createPauseTimer } from '../lib/pauseTimer';
import { lingerMs } from '../lib/readingTime';
import { useSettings } from '../lib/settings';
import { HandwritingCanvas, type HandwritingCanvasHandle } from './HandwritingCanvas';
import { EraseIcon, KeysIcon, QuillIcon, UndoIcon } from './Icons';
import { InkReply } from './InkReply';
import { PageXiii } from './PageXiii';
import { ReadBack } from './ReadBack';
import { SettingsRibbon } from './SettingsRibbon';
import { VanishingText } from './VanishingText';

type Mode = 'handwriting' | 'typing';
/**
 * composing → vanishing → (reviewing →) listening → replying → replied → composing.
 * "reviewing" shows what the diary read from handwriting so it can be corrected. A reply goes
 * back to "composing" when new writing begins, or on its own once it has been read and its ink
 * has faded.
 *
 * While the diary is "vanishing" (the writer's ink sinks in, and the handwriting is read) and
 * "listening" (the answer is being found), the page shows no loading indicator of any kind: only
 * a faint dampness where the words sank in, and, if it takes unusually long, one faint line in the
 * diary's own hand. Screen readers hear the same states through a visually hidden live region.
 */
type Phase = 'composing' | 'vanishing' | 'reviewing' | 'listening' | 'replying' | 'replied';

interface Reply {
  id: number;
  text: string;
  complete: boolean;
  tone: 'diary' | 'faint';
}

const VANISH_MS = 2600;
/** How long a read reply takes to sink back into the page. */
const INK_FADE_MS = 2600;
/** How long the ink blot stirs before Page XIII surfaces. */
const PAGE_XIII_STIR_MS = 1100;
const MODE_KEY = 'enchanted-diary:mode';
/** After this long without an answer, the diary admits in faint ink that it is slow tonight. */
export const SLOW_ANSWER_MS = 12_000;

const WHISPERS = {
  unreadable: 'Your words blurred before I could read them. Write to me again, a little larger perhaps.',
  noHandwriting:
    'My eyes cannot make out handwriting here. Touch the little keys above and write to me that way.',
  lostInk: 'The ink would not reach me. Something stands between us — try again in a moment.',
  silent: 'I… cannot find the words just now. Write to me again.',
  password: 'I answer only to those who know the word. Write it on the slip behind my ribbon.',
  weary: 'The ink must rest. Return to me a little later.',
  refused: 'Some things I will not write. Ask me something else.',
  dried: 'The ink dried before my answer could reach you. Write to me once more.',
} as const;

/** Written faintly when an answer is slow to come, so the page never looks frozen. */
export const PATIENCE = 'The ink is slow to rise tonight… stay a moment.';

/** What a screen reader hears while the page itself stays still. */
const ANNOUNCE = {
  sinking: 'Your words sink into the page.',
  answering: 'The diary is writing back.',
  slow: 'The diary is slow tonight, and is still writing back.',
} as const;

/** The diary's own way of explaining what went wrong. */
function whisperFor(error: unknown, stage: 'reading' | 'answering'): string {
  const code = error instanceof DiaryApiError ? error.code : '';
  if (code === 'handwriting_unavailable') return WHISPERS.noHandwriting;
  if (code === 'access_code_required') return WHISPERS.password;
  if (code === 'rate_limited' || code === 'daily_limit' || code === 'busy') return WHISPERS.weary;
  if (code === 'reply_refused') return WHISPERS.refused;
  if (code === 'timeout') return WHISPERS.dried;
  if (code === 'recognition_failed' || (stage === 'reading' && code === 'invalid_image')) return WHISPERS.unreadable;
  return WHISPERS.lostInk;
}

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
  const inkFadeMs = reducedMotion ? 500 : INK_FADE_MS;

  const [mode, setMode] = useState<Mode>(initialMode);
  const [phase, setPhase] = useState<Phase>('composing');
  const [hasInk, setHasInk] = useState(false);
  const [draft, setDraft] = useState('');
  const [vanishingText, setVanishingText] = useState<string | null>(null);
  const [canvasVanishing, setCanvasVanishing] = useState(false);
  const [reply, setReply] = useState<Reply | null>(null);
  const [fadingReplyId, setFadingReplyId] = useState<number | null>(null);
  const [pausePending, setPausePending] = useState(false);
  const [readBack, setReadBack] = useState<Recognition | null>(null);
  const [settings, updateSettings] = useSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [needsAccessCode, setNeedsAccessCode] = useState(false);
  const [pageXiiiOpen, setPageXiiiOpen] = useState(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const canvas = useRef<HandwritingCanvasHandle>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const memoriesRef = useRef(memories);
  memoriesRef.current = memories;
  const replyId = useRef(0);
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => () => inFlight.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchHealth(controller.signal).then((health) => setNeedsAccessCode(Boolean(health?.accessCode)));
    return () => controller.abort();
  }, []);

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

  // Set the moment a message is taken and released only once the diary is ready for writing
  // again, so a double tap, Enter + tap, or the pause timer racing the quill sends it once.
  const submitting = useRef(false);
  useEffect(() => {
    if (canWrite) submitting.current = false;
  }, [canWrite]);

  const submitRef = useRef<() => void>(() => {});
  const pauseTimer = useMemo(
    () =>
      createPauseTimer({
        delayMs: () => settingsRef.current.pauseMs,
        enabled: () => settingsRef.current.autoSubmit,
        // Never take the page while the pen is still on it.
        isWriting: () => canvas.current?.isWriting() ?? false,
        onFire: () => submitRef.current(),
        onPendingChange: setPausePending,
      }),
    [],
  );
  const cancelPause = pauseTimer.cancel;
  const armPause = pauseTimer.arm;
  useEffect(() => {
    if (!settings.autoSubmit) pauseTimer.cancel();
  }, [settings.autoSubmit, pauseTimer]);
  useEffect(() => pauseTimer.cancel, [pauseTimer]);

  /** The diary's previous answer sinks back into the page when new writing begins. */
  const beginWriting = useCallback(() => {
    setReply(null);
    setPhase('composing');
  }, []);

  // Once a reply is fully written, leave it long enough to read (plus five seconds), then let
  // the ink fade and give the page back. Each timer belongs to one reply: a newer reply, new
  // writing, a mode switch or unmounting cancels it, and it can only ever clear its own reply.
  const settled = phase === 'replied' && reply?.complete;
  const settledId = settled ? reply.id : null;
  const settledText = settled ? reply.text : '';
  useEffect(() => {
    if (settledId === null) return;
    const timer = window.setTimeout(() => setFadingReplyId(settledId), lingerMs(settledText));
    return () => window.clearTimeout(timer);
  }, [settledId, settledText]);

  // Between giving the words away and the first letter of the answer, the page stays still.
  const awaiting = phase === 'vanishing' || phase === 'listening';
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!awaiting) {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), SLOW_ANSWER_MS);
    return () => window.clearTimeout(timer);
  }, [awaiting]);
  const announcement = !awaiting ? '' : slow ? ANNOUNCE.slow : phase === 'vanishing' ? ANNOUNCE.sinking : ANNOUNCE.answering;

  const fading = fadingReplyId !== null && reply?.id === fadingReplyId;
  useEffect(() => {
    if (!fading || fadingReplyId === null) return;
    const id = fadingReplyId;
    const timer = window.setTimeout(() => {
      setFadingReplyId(null);
      setReply((r) => (r?.id === id ? null : r));
      setPhase((p) => (p === 'replied' ? 'composing' : p));
    }, inkFadeMs);
    return () => window.clearTimeout(timer);
  }, [fading, fadingReplyId, inkFadeMs]);

  const whisper = (text: string) => {
    setReply({ id: ++replyId.current, text, complete: true, tone: 'faint' });
    setPhase('replying');
  };

  const whisperError = (error: unknown, stage: 'reading' | 'answering') => {
    if (error instanceof DiaryApiError && error.code === 'access_code_required') {
      setNeedsAccessCode(true);
      setSettingsOpen(true);
    }
    whisper(whisperFor(error, stage));
  };

  /**
   * Page XIII is fixed lore decided on this device: its clue, wrong-key lines, and the hidden
   * page itself never reach the server, Claude, or the diary's memories.
   */
  const answerPuzzle = async (message: string, controller: AbortController): Promise<boolean> => {
    const outcome = advance(loadStage(), message);
    if (outcome.kind === 'none') return false;
    saveStage(outcome.stage);
    if (outcome.kind === 'reply') {
      setReply({ id: ++replyId.current, text: outcome.text, complete: true, tone: 'diary' });
      setPhase('replying');
      return true;
    }
    await wait(reducedMotion ? 150 : PAGE_XIII_STIR_MS);
    if (controller.signal.aborted) return true;
    setPhase('composing');
    setPageXiiiOpen(true);
    return true;
  };

  const closePageXiii = () => {
    setPageXiiiOpen(false);
    setReply(null);
    setPhase('composing');
  };

  /** Streams the diary's answer onto the page and remembers the exchange. */
  const answer = async (message: string, controller: AbortController) => {
    setPhase('listening');
    if (await answerPuzzle(message, controller)) return;
    const id = ++replyId.current;
    let written = '';
    const remember = (text: string) =>
      onMemoriesChange(saveMemories([...memoriesRef.current, { role: 'writer', text: message }, { role: 'diary', text }]));

    try {
      const full = await streamReply(
        message,
        memoriesRef.current,
        (fragment) => {
          if (!written) {
            setPhase('replying');
            setReply({ id, text: '', complete: false, tone: 'diary' });
          }
          written += fragment;
          setReply((r) => (r?.id === id ? { ...r, text: r.text + fragment } : r));
        },
        controller.signal,
      );
      if (!full.trim()) {
        whisper(WHISPERS.silent);
        return;
      }
      setReply((r) => (r?.id === id ? { ...r, complete: true } : r));
      remember(full.trim());
    } catch (error) {
      if (controller.signal.aborted) return;
      if (written.trim()) {
        // Keep (and remember) whatever the diary managed to write before it was interrupted.
        setReply((r) => (r?.id === id ? { ...r, text: `${r.text.trimEnd()}…`, complete: true } : r));
        remember(`${written.trim()}…`);
      } else {
        whisperError(error, 'answering');
      }
    }
  };

  const submit = async () => {
    cancelPause();
    if (!canSubmit || pageXiiiOpen || submitting.current || canvas.current?.isWriting()) return;
    if (mode === 'handwriting' && canvas.current?.isEmpty()) return;
    submitting.current = true;

    let image: string | null = null;
    let typed: string | null = null;
    if (mode === 'handwriting') {
      image = canvas.current?.exportImage() ?? null;
      if (!image) {
        submitting.current = false;
        return;
      }
      setCanvasVanishing(true);
    } else {
      typed = draft.trim();
      setVanishingText(draft);
      setDraft('');
    }

    setReply(null);
    setSettingsOpen(false);
    setPhase('vanishing');
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;

    const vanished = wait(vanishMs).then(() => {
      canvas.current?.clear();
      setCanvasVanishing(false);
      setVanishingText(null);
    });

    if (typed !== null) {
      await vanished;
      if (!controller.signal.aborted) await answer(typed, controller);
      return;
    }

    let recognition: Recognition;
    try {
      recognition = await recognizeHandwriting(image!, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      await vanished;
      whisperError(error, 'reading');
      return;
    }

    await vanished;
    if (controller.signal.aborted) return;
    if (!recognition.text) {
      whisper(WHISPERS.unreadable);
      return;
    }

    const { review } = settingsRef.current;
    if (review === 'always' || (review === 'unsure' && recognition.unclear)) {
      setReadBack(recognition);
      setPhase('reviewing');
      return;
    }
    await answer(recognition.text, controller);
  };

  const confirmReadBack = (text: string) => {
    setReadBack(null);
    const controller = new AbortController();
    inFlight.current = controller;
    void answer(text, controller);
  };

  const rewrite = () => {
    setReadBack(null);
    setPhase('composing');
  };

  submitRef.current = () => void submit();

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // keyCode 229: Safari reports the Enter that confirms a Chinese/Japanese IME candidate this
    // way, after the composition has already ended. That Enter picks the words; it must not send.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    void submit();
  };

  // Some iOS keyboards (and dictation) never send a usable Enter keydown; their Return/Send key
  // only arrives as a line break being inserted. Treat that as sending too.
  useEffect(() => {
    const field = textarea.current;
    if (!field) return;
    const onBeforeInput = (event: InputEvent) => {
      if (event.isComposing) return;
      if (event.inputType !== 'insertLineBreak' && event.inputType !== 'insertParagraph') return;
      event.preventDefault();
      submitRef.current();
    };
    field.addEventListener('beforeinput', onBeforeInput);
    return () => field.removeEventListener('beforeinput', onBeforeInput);
  }, [mode, vanishingText]);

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
    if (mode === 'typing') {
      // Close the iOS keyboard first so the page returns to full size before the canvas shows.
      textarea.current?.blur();
      setMode('handwriting');
      return;
    }
    // Render the textarea now and focus it inside this tap: iOS only opens the keyboard for a
    // focus that happens during a user gesture, not in a later effect.
    flushSync(() => setMode('typing'));
    if (canWrite) textarea.current?.focus({ preventScroll: true });
  };

  /**
   * Tapping a control must not blur the textarea first: on iOS that starts closing the keyboard
   * and resizing the page under the finger, and the tap then lands on nothing.
   */
  const keepFocus = (event: React.MouseEvent) => event.preventDefault();

  /** Long-presses anywhere on the page (outside the text field) must not start a text selection. */
  const blockSelection = (event: React.SyntheticEvent) => {
    const target = event.target as HTMLElement;
    if (!target.closest('textarea, input')) event.preventDefault();
  };
  const showHint = phase === 'composing' && !reply && !hasInk && mode === 'handwriting';

  return (
    <div className="writing-surface relative h-full w-full" data-mode={mode} onContextMenu={blockSelection}>
      <SettingsRibbon
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        onChange={updateSettings}
        needsAccessCode={needsAccessCode}
      />

      <button
        type="button"
        className="page-control page-control--corner absolute top-2 right-2 z-20"
        onClick={toggleMode}
        onMouseDown={keepFocus}
        disabled={phase === 'reviewing'}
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
              placeholder={reply || awaiting ? '' : 'Write to me…'}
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

      {/* Where the words sank in, the parchment stays faintly damp until the answer surfaces. */}
      <AnimatePresence>
        {awaiting && (
          <motion.div
            key="absorbing"
            className="ink-absorb pointer-events-none absolute inset-0"
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: reducedMotion ? 0 : 4, ease: 'easeOut' } }}
            exit={{ opacity: 0, transition: { duration: reducedMotion ? 0 : 1.6, ease: 'easeIn' } }}
          />
        )}
      </AnimatePresence>

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      {/* The diary's reply, written over the page */}
      <div className="pointer-events-none absolute inset-x-0 top-0 bottom-14 flex items-start px-6 pt-11 sm:px-9">
        <AnimatePresence>
          {awaiting && slow && (
            <motion.p
              key="patience"
              className="ink-patience"
              aria-hidden="true"
              initial={{ opacity: 0, filter: 'blur(4px)' }}
              animate={{ opacity: 0.55, filter: 'blur(0px)', transition: { duration: reducedMotion ? 0 : 3 } }}
              exit={{ opacity: 0, filter: 'blur(5px)', transition: { duration: reducedMotion ? 0 : 1.2 } }}
            >
              {PATIENCE}
            </motion.p>
          )}
          {readBack && (
            <ReadBack
              key="read-back"
              text={readBack.text}
              unclear={readBack.unclear}
              onConfirm={confirmReadBack}
              onRewrite={rewrite}
            />
          )}
          {reply && !pageXiiiOpen && (
            <InkReply
              key={reply.id}
              text={reply.text}
              complete={reply.complete}
              tone={reply.tone}
              reducedMotion={reducedMotion}
              fading={fading}
              fadeMs={inkFadeMs}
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

      <AnimatePresence>
        {pageXiiiOpen && <PageXiii key="page-xiii" reducedMotion={reducedMotion} onClose={closePageXiii} />}
      </AnimatePresence>

      <div className="absolute inset-x-0 bottom-0 z-20 flex items-end justify-between px-2 pb-2">
        <div className="flex gap-2">
          {mode === 'handwriting' && hasInk && canWrite && (
            <>
              <button
                type="button"
                className="page-control"
                onClick={() => {
                  canvas.current?.undo();
                  if (canvas.current?.isEmpty()) cancelPause();
                  else armPause();
                }}
                aria-label="Undo last stroke"
                title="Undo"
              >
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
          className={`page-control page-control--seal ${pausePending && canSubmit ? 'page-control--awaiting' : ''}`}
          style={{ '--pause-ms': `${settings.pauseMs}ms` } as React.CSSProperties}
          onClick={() => void submit()}
          onMouseDown={keepFocus}
          disabled={!canSubmit}
          aria-label="Give your words to the diary"
          title={settings.autoSubmit ? 'Give your words to the diary (or simply pause)' : 'Give your words to the diary'}
        >
          <QuillIcon width={20} height={20} />
        </button>
      </div>
    </div>
  );
}
