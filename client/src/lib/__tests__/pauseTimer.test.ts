import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPauseTimer } from '../pauseTimer';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(overrides: { delayMs?: number; enabled?: boolean } = {}) {
  const state = { writing: false, enabled: overrides.enabled ?? true, delayMs: overrides.delayMs ?? 3000 };
  const onFire = vi.fn();
  const pending: boolean[] = [];
  const timer = createPauseTimer({
    delayMs: () => state.delayMs,
    enabled: () => state.enabled,
    isWriting: () => state.writing,
    onFire,
    onPendingChange: (p) => pending.push(p),
  });
  return { timer, state, onFire, pending };
}

describe('pause-to-submit timer', () => {
  it('fires once, about 3 seconds after the last stroke', () => {
    const { timer, onFire, pending } = setup();
    timer.arm();
    expect(timer.pending).toBe(true);
    vi.advanceTimersByTime(2999);
    expect(onFire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onFire).toHaveBeenCalledTimes(1);
    expect(timer.pending).toBe(false);
    expect(pending).toEqual([true, false]);
    vi.advanceTimersByTime(10_000);
    expect(onFire).toHaveBeenCalledTimes(1);
  });

  it('starts the wait again whenever writing resumes', () => {
    const { timer, onFire } = setup();
    timer.arm(); // stroke ends
    vi.advanceTimersByTime(2500);
    timer.cancel(); // next stroke starts
    vi.advanceTimersByTime(2000);
    timer.arm(); // and ends
    vi.advanceTimersByTime(2999);
    expect(onFire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onFire).toHaveBeenCalledTimes(1);
  });

  it('re-arming replaces the earlier countdown instead of adding a second one', () => {
    const { timer, onFire } = setup();
    timer.arm();
    vi.advanceTimersByTime(1000);
    timer.arm();
    vi.advanceTimersByTime(2500); // the first countdown would have fired here
    expect(onFire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(onFire).toHaveBeenCalledTimes(1);
  });

  it('never fires while a stroke is in progress', () => {
    const { timer, state, onFire } = setup();
    timer.arm();
    state.writing = true;
    vi.advanceTimersByTime(5000);
    expect(onFire).not.toHaveBeenCalled();
  });

  it('does nothing when pause-to-submit is turned off', () => {
    const { timer, onFire, pending } = setup({ enabled: false });
    timer.arm();
    vi.advanceTimersByTime(10_000);
    expect(onFire).not.toHaveBeenCalled();
    expect(pending).toEqual([]);
  });

  it('uses the configured pause length', () => {
    const { timer, state, onFire } = setup({ delayMs: 5000 });
    timer.arm();
    vi.advanceTimersByTime(4999);
    expect(onFire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onFire).toHaveBeenCalledTimes(1);
    state.delayMs = 2000;
    timer.arm();
    vi.advanceTimersByTime(2000);
    expect(onFire).toHaveBeenCalledTimes(2);
  });

  it('cancel clears the indicator and stops the countdown', () => {
    const { timer, onFire, pending } = setup();
    timer.arm();
    timer.cancel();
    timer.cancel();
    vi.advanceTimersByTime(10_000);
    expect(onFire).not.toHaveBeenCalled();
    expect(pending).toEqual([true, false]);
  });
});
