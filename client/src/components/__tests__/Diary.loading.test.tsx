// While the diary finds its answer the page must look like a diary, not a chatbot: no spinner,
// no pulsing blot, no "Thinking…", nothing technical. Only a still dampness, a faint line if it
// is slow, and screen-reader announcements in the diary's own words.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MotionGlobalConfig } from 'framer-motion';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  recognizeHandwriting: vi.fn(),
  streamReply: vi.fn(),
}));

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    fetchHealth: vi.fn(async () => null),
    recognizeHandwriting: api.recognizeHandwriting,
    streamReply: api.streamReply,
  };
});

vi.mock('../../lib/strokes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/strokes')>();
  return { ...actual, exportForRecognition: (strokes: unknown[]) => (strokes.length ? 'data:image/png;base64,AAAA' : null) };
});

import { DiaryApiError } from '../../lib/api';
import { lingerMs } from '../../lib/readingTime';
import { Diary, PATIENCE, SLOW_ANSWER_MS } from '../Diary';

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true;
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver;
});

/** A reply the test releases by hand, so the waiting page can be inspected. */
let release: (text: string) => void;
let fail: (error: unknown) => void;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  api.recognizeHandwriting.mockReset().mockImplementation(async () => ({ text: 'Hi', unclear: false }));
  api.streamReply.mockReset().mockImplementation(
    (_m: string, _h: unknown, onFragment: (f: string) => void) =>
      new Promise<string>((resolve, reject) => {
        release = (text) => {
          onFragment(text);
          resolve(text);
        };
        fail = reject;
      }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function renderDiary() {
  render(<Diary memories={[]} onMemoriesChange={() => {}} />);
}

async function typeAndSend(text: string) {
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Switch to typing' })));
  const field = screen.getByLabelText('Your message to the diary');
  await act(async () => fireEvent.change(field, { target: { value: text } }));
  await act(async () => fireEvent.keyDown(field, { key: 'Enter' }));
}

const status = () => screen.getByRole('status').textContent;
const absorbing = () => document.querySelector('.ink-absorb') !== null;
const patience = () => document.querySelector('.ink-patience') !== null;

/** Everything a sighted visitor can see on the page, minus the visually hidden live region. */
function visibleText() {
  const clone = document.body.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('.sr-only').forEach((el) => el.remove());
  return clone.textContent ?? '';
}

/** Nothing that reads as a chatbot or a loading screen may be on the page. */
function expectNoChatbotUi() {
  expect(document.querySelector('[role="progressbar"], progress, .spinner, .ink-blot, .typing-indicator, .chat-bubble')).toBeNull();
  expect(visibleText()).not.toMatch(/thinking|generating|loading|processing|please wait|\bOCR\b|claude|\bAPI\b|token|model/i);
  for (const el of document.querySelectorAll<HTMLElement>('[class]')) {
    expect(el.className.toString()).not.toMatch(/spin|pulse|bounce|skeleton|progress|loader/);
  }
}

async function untilReplyWritten() {
  let waited = 0;
  while (!document.querySelector('.ink-reply[aria-label]')) {
    await advance(50);
    waited += 50;
    if (waited > 120_000) throw new Error('reply never finished');
  }
}

/** The faded reply leaves the page (its exit animation may need a few frames). */
async function untilPageReturned() {
  await advance(2600); // the ink fade
  for (let waited = 0; document.querySelector('.ink-reply'); waited += 50) {
    if (waited > 2000) throw new Error('the faded reply never left the page');
    await advance(50);
  }
}

describe('waiting for the diary, without chatbot loading UI', () => {
  it('lets typed words sink in, keeps the page still, then writes the answer and gives the page back', async () => {
    renderDiary();
    await typeAndSend('why did lin make this diary');

    // The words sink into the page; screen readers are told so, sighted visitors see only ink.
    expect(status()).toBe('Your words sink into the page.');
    expect(absorbing()).toBe(true);
    expectNoChatbotUi();

    await advance(3000); // the vanish is over; the answer is being found
    expect(api.streamReply).toHaveBeenCalledTimes(1);
    expect(status()).toBe('The diary is writing back.');
    expect(absorbing()).toBe(true);
    expect(patience()).toBe(false);
    expect(document.querySelector('.ink-reply')).toBeNull();
    // The page does not invite new writing while it is still answering.
    expect(screen.getByLabelText('Your message to the diary').getAttribute('placeholder')).toBe('');
    expectNoChatbotUi();

    const answer = 'My keeper was inspired by the magical diary in Harry Potter.';
    await act(async () => release(answer));
    expect(absorbing()).toBe(false);
    expect(status()).toBe('');
    await untilReplyWritten();
    expect(screen.getByLabelText(answer)).toBeTruthy();
    expectNoChatbotUi();

    // Reading time + 5 s, then the ink fades and the page is ready to write again.
    await advance(lingerMs(answer) - 1);
    expect(document.querySelector('[data-fading]')).toBeNull();
    await advance(1);
    expect(document.querySelector('[data-fading]')).not.toBeNull();
    await untilPageReturned();
    expect((screen.getByLabelText('Your message to the diary') as HTMLTextAreaElement).disabled).toBe(false);
  });

  it('stays still while handwriting is read, with no technical state on the page', async () => {
    let read!: (value: { text: string; unclear: boolean }) => void;
    api.recognizeHandwriting.mockImplementation(() => new Promise((resolve) => (read = resolve)));
    renderDiary();
    const canvas = document.querySelector('canvas')!;
    await act(async () => {
      for (const [type, x] of [['pointerdown', 20], ['pointermove', 40], ['pointerup', 40]] as const) {
        canvas.dispatchEvent(
          Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
            pointerId: 1,
            pointerType: 'touch',
            clientX: x,
            clientY: x,
            pressure: 0.5,
            button: 0,
          }),
        );
      }
    });
    await advance(3000); // pause-to-submit
    expect(api.recognizeHandwriting).toHaveBeenCalledTimes(1);

    await advance(5000); // reading the handwriting is slow, but the page shows no reading state
    expect(status()).toBe('Your words sink into the page.');
    expect(absorbing()).toBe(true);
    expectNoChatbotUi();

    await act(async () => read({ text: 'Hi', unclear: false }));
    expect(status()).toBe('The diary is writing back.');
    await act(async () => release('Hello again.'));
    await untilReplyWritten();
    expect(absorbing()).toBe(false);
  });

  it('writes one faint line in its own hand when an answer is slow, and lets the answer replace it', async () => {
    renderDiary();
    await typeAndSend('Where is Lin from?');

    await advance(SLOW_ANSWER_MS - 1);
    expect(patience()).toBe(false);
    await advance(1);
    expect(patience()).toBe(true);
    expect(visibleText()).toContain(PATIENCE);
    expect(status()).toBe('The diary is slow tonight, and is still writing back.');
    expectNoChatbotUi();

    await act(async () => release('Zibo, in Shandong.'));
    await advance(2000);
    expect(patience()).toBe(false);
    await untilReplyWritten();
    expect(screen.getByLabelText('Zibo, in Shandong.')).toBeTruthy();
  });

  it('answers a timeout in the diary voice, then fades it and returns the page', async () => {
    renderDiary();
    await typeAndSend('Are you there?');
    await advance(3000);
    await act(async () => fail(new DiaryApiError('timeout', 'The request timed out')));

    const whisper = 'The ink dried before my answer could reach you. Write to me once more.';
    await untilReplyWritten();
    expect(screen.getByLabelText(whisper)).toBeTruthy();
    expect(absorbing()).toBe(false);
    expectNoChatbotUi();

    await advance(lingerMs(whisper));
    expect(document.querySelector('[data-fading]')).not.toBeNull();
    await untilPageReturned();
    expect((screen.getByLabelText('Your message to the diary') as HTMLTextAreaElement).disabled).toBe(false);
  });
});
