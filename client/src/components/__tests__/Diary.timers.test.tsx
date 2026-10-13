// The whole Diary with fake timers: touch-end → pause timer → submit, and reply finished →
// reading time + 5 s → ink fade → ready to write. The API and the PNG export are stubbed; every
// timer, effect and state update is the real component's.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MotionGlobalConfig } from 'framer-motion';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  replyText: '',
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
  // jsdom has no 2D canvas; anything with ink exports as a (fake) PNG.
  return { ...actual, exportForRecognition: (strokes: unknown[]) => (strokes.length ? 'data:image/png;base64,AAAA' : null) };
});

import { Diary } from '../Diary';

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i + 1}`).join(' ');

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true;
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  api.replyText = 'I hear you.';
  api.recognizeHandwriting.mockReset().mockImplementation(async () => ({ text: 'Hi', unclear: false }));
  api.streamReply.mockReset().mockImplementation(async (_m: string, _h: unknown, onFragment: (f: string) => void) => {
    onFragment(api.replyText);
    return api.replyText;
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function renderDiary() {
  render(<Diary memories={[]} onMemoriesChange={() => {}} />);
  return document.querySelector('canvas')!;
}

let pointerId = 0; // unique per stroke
function pointer(type: string, id: number, x = 20, y = 20) {
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    pointerId: id,
    pointerType: 'touch',
    clientX: x,
    clientY: y,
    pressure: 0.5,
    button: 0,
  });
}

/** One finger stroke, as iOS Safari delivers it: pointerdown, moves, pointerup. */
async function stroke(canvas: HTMLCanvasElement) {
  const id = ++pointerId;
  await act(async () => {
    canvas.dispatchEvent(pointer('pointerdown', id));
    canvas.dispatchEvent(pointer('pointermove', id, 40, 40));
    canvas.dispatchEvent(pointer('pointerup', id, 40, 40));
  });
}

/** Advances until the reply is fully written (aria-label appears), returning the time taken. */
async function untilReplyWritten() {
  let waited = 0;
  while (!document.querySelector('.ink-reply[aria-label]')) {
    await advance(50);
    waited += 50;
    if (waited > 120_000) throw new Error('reply never finished');
  }
}

const fading = () => document.querySelector('[data-fading]') !== null;
const replyShown = () => document.querySelector('.ink-reply') !== null;

describe('pause-to-submit, through the real component', () => {
  it('sends handwriting exactly 3 s after the last finger lifts, once', async () => {
    const canvas = renderDiary();
    await stroke(canvas);
    await advance(2999);
    expect(api.recognizeHandwriting).not.toHaveBeenCalled();
    await advance(1);
    expect(api.recognizeHandwriting).toHaveBeenCalledTimes(1);
    await advance(20_000);
    expect(api.recognizeHandwriting).toHaveBeenCalledTimes(1);
  });

  it('restarts the 3 s whenever writing resumes', async () => {
    const canvas = renderDiary();
    await stroke(canvas);
    await advance(2000);
    await stroke(canvas);
    await advance(2000);
    await stroke(canvas);
    await advance(2999);
    expect(api.recognizeHandwriting).not.toHaveBeenCalled();
    await advance(1);
    expect(api.recognizeHandwriting).toHaveBeenCalledTimes(1);
  });

  it('never fires while a finger is still down', async () => {
    const canvas = renderDiary();
    await stroke(canvas);
    await act(async () => void canvas.dispatchEvent(pointer('pointerdown', 99)));
    await advance(10_000);
    expect(api.recognizeHandwriting).not.toHaveBeenCalled();
    await act(async () => void canvas.dispatchEvent(pointer('pointerup', 99)));
    await advance(3000);
    expect(api.recognizeHandwriting).toHaveBeenCalledTimes(1);
  });

  it('never sends a cleared page', async () => {
    const canvas = renderDiary();
    await stroke(canvas);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Clear the page' })));
    await advance(10_000);
    expect(api.recognizeHandwriting).not.toHaveBeenCalled();
  });

  it('works for visitors who saved "off" under the old default (pre-v2 settings)', async () => {
    localStorage.setItem('enchanted-diary:settings', '{"autoSubmit":false,"review":"unsure","accessCode":""}');
    const canvas = renderDiary();
    await stroke(canvas);
    await advance(3000);
    expect(api.recognizeHandwriting).toHaveBeenCalledTimes(1);
  });

  it('respects a visitor who turned it off on the current settings slip', async () => {
    localStorage.setItem('enchanted-diary:settings:v2', '{"autoSubmit":false,"pauseMs":3000,"review":"never","accessCode":""}');
    const canvas = renderDiary();
    await stroke(canvas);
    await advance(10_000);
    expect(api.recognizeHandwriting).not.toHaveBeenCalled();
  });

  it('the handwriting vanishes once it is sent, and the reply follows', async () => {
    const canvas = renderDiary();
    await stroke(canvas);
    await advance(3000);
    expect(screen.queryByRole('button', { name: 'Undo last stroke' })).toBeNull(); // page taken
    await untilReplyWritten();
    expect(api.streamReply).toHaveBeenCalledWith('Hi', [], expect.any(Function), expect.anything());
  });
});

// Writing a 100-word reply letter by letter is thousands of fake-timer steps; on a slow machine
// that takes longer than Vitest's default 5 s of real time.
describe('a reply fades after its reading time + 5 s, through the real component', { timeout: 30_000 }, () => {
  for (const [count, expectedMs] of [
    [20, 11_000],
    [50, 20_000],
    [100, 35_000],
  ] as const) {
    it(`${count} words: fading starts ${expectedMs / 1000} s after the reply is fully written`, async () => {
      api.replyText = words(count);
      const canvas = renderDiary();
      await stroke(canvas);
      await advance(3000);
      await untilReplyWritten();

      await advance(expectedMs - 1);
      expect(fading()).toBe(false);
      expect(replyShown()).toBe(true);
      await advance(1);
      expect(fading()).toBe(true);

      await advance(2599);
      expect(replyShown()).toBe(true); // a gradual fade, not an abrupt removal
      await advance(1);
      expect(replyShown()).toBe(false);
      // Ready to write: the prompt is back and the page takes ink again.
      expect(screen.getByText('Write to me…')).toBeTruthy();
      await stroke(canvas);
      expect(screen.getByRole('button', { name: 'Undo last stroke' })).toBeTruthy();
    });
  }

  it('does not start the clock while the reply is still being written', async () => {
    api.replyText = words(100);
    const canvas = renderDiary();
    await stroke(canvas);
    await advance(3000);
    // Writing 100 words letter by letter takes far longer than 5 s; no fade meanwhile.
    for (let t = 0; t < 20_000 && !document.querySelector('.ink-reply[aria-label]'); t += 500) {
      expect(fading()).toBe(false);
      await advance(500);
    }
  });

  it('re-renders while the reply is shown do not restart or cancel its timer', async () => {
    api.replyText = words(20);
    const canvas = renderDiary();
    await stroke(canvas);
    await advance(3000);
    await untilReplyWritten();
    // Opening and closing the settings slip re-renders the whole diary.
    for (let i = 0; i < 5; i++) {
      await act(async () => fireEvent.click(screen.getAllByRole('button', { name: 'Diary settings' })[0]));
      await advance(1000);
    }
    await advance(11_000 - 5000 - 1);
    expect(fading()).toBe(false);
    await advance(1);
    expect(fading()).toBe(true);
  });

  it('new writing during the wait replaces the reply, and the old timer never touches the next one', async () => {
    api.replyText = words(20); // 11 s
    const canvas = renderDiary();
    await stroke(canvas);
    await advance(3000);
    await untilReplyWritten();
    await advance(5000);
    api.replyText = words(100); // 35 s
    await stroke(canvas); // new writing clears the first reply at once
    expect(replyShown()).toBe(false);
    await advance(3000);
    await untilReplyWritten();
    // Well past when the first reply's timer would have fired: the second one is untouched.
    await advance(15_000);
    expect(replyShown()).toBe(true);
    expect(fading()).toBe(false);
  });

  it('typed messages fade the same way, without any further interaction', async () => {
    api.replyText = words(20);
    renderDiary();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Switch to typing' })));
    const field = screen.getByLabelText('Your message to the diary');
    await act(async () => fireEvent.change(field, { target: { value: 'hello' } }));
    await act(async () => fireEvent.keyDown(field, { key: 'Enter' }));
    await advance(2600);
    await untilReplyWritten();
    await advance(11_000);
    expect(fading()).toBe(true);
    await advance(2600);
    expect(replyShown()).toBe(false);
    expect((screen.getByLabelText('Your message to the diary') as HTMLTextAreaElement).placeholder).toBe('Write to me…');
  });
});
