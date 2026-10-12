import { afterEach, describe, expect, it, vi } from 'vitest';
import { keyboardOpen, trackVisualViewport } from '../viewport';

describe('iOS keyboard detection', () => {
  it('treats a large drop in the visible height as the keyboard', () => {
    // iPhone 13 portrait: 664 px tall layout viewport, ~336 px of keyboard.
    expect(keyboardOpen({ layoutHeight: 664, height: 328, offsetTop: 0, scale: 1 })).toBe(true);
    // iPhone SE with the keyboard: very little room left.
    expect(keyboardOpen({ layoutHeight: 548, height: 260, offsetTop: 120, scale: 1 })).toBe(true);
  });

  it('ignores Safari toolbars showing and hiding', () => {
    expect(keyboardOpen({ layoutHeight: 664, height: 664, offsetTop: 0, scale: 1 })).toBe(false);
    expect(keyboardOpen({ layoutHeight: 664, height: 590, offsetTop: 0, scale: 1 })).toBe(false);
  });

  it('ignores pinch-zoom', () => {
    expect(keyboardOpen({ layoutHeight: 664, height: 300, offsetTop: 100, scale: 2 })).toBe(false);
  });
});

describe('trackVisualViewport', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sizes the desk to the area above the keyboard and restores it afterwards', () => {
    const vv = Object.assign(new EventTarget(), { height: 664, offsetTop: 0, scale: 1 });
    vi.stubGlobal('visualViewport', vv);
    vi.stubGlobal('innerHeight', 664);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => (cb(0), 1));
    const root = document.createElement('html');
    const stop = trackVisualViewport(root);
    expect(root.classList.contains('keyboard-open')).toBe(false);
    expect(root.style.getPropertyValue('--app-height')).toBe('664px');

    Object.assign(vv, { height: 328, offsetTop: 40 });
    vv.dispatchEvent(new Event('resize'));
    expect(root.classList.contains('keyboard-open')).toBe(true);
    expect(root.style.getPropertyValue('--app-height')).toBe('328px');
    expect(root.style.getPropertyValue('--app-top')).toBe('40px');

    Object.assign(vv, { height: 664, offsetTop: 0 });
    vv.dispatchEvent(new Event('resize'));
    expect(root.classList.contains('keyboard-open')).toBe(false);
    expect(root.style.getPropertyValue('--app-top')).toBe('0px');

    stop();
    expect(root.style.getPropertyValue('--app-height')).toBe('');
  });
});
