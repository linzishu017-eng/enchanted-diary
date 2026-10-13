import { act, cleanup, createEvent, fireEvent, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { HandwritingCanvas, type HandwritingCanvasHandle } from '../HandwritingCanvas';

beforeAll(() => {
  // jsdom has no 2D canvas or layout; the drawing itself is covered by the browser tests.
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

function pointer(type: string, init: { pointerId?: number; pointerType?: string; clientX?: number; clientY?: number }) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  return Object.assign(event, { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10, pressure: 0.5, button: 0, ...init });
}

function setup(props: Partial<Parameters<typeof HandwritingCanvas>[0]> = {}) {
  const ref = createRef<HandwritingCanvasHandle>();
  const handlers = { onStrokeStart: vi.fn(), onStrokeEnd: vi.fn(), onInkChange: vi.fn(), onBeginWriting: vi.fn() };
  const { container } = render(<HandwritingCanvas ref={ref} {...handlers} {...props} />);
  return { canvas: container.querySelector('canvas')!, ref, ...handlers };
}

describe('HandwritingCanvas on touch screens', () => {
  it('cancels the touch events iOS would turn into text selection, the magnifier or scrolling', () => {
    const { canvas } = setup();
    for (const type of ['touchstart', 'touchmove', 'touchend', 'selectstart', 'gesturestart', 'dblclick']) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      canvas.dispatchEvent(event);
      expect(event.defaultPrevented, type).toBe(true);
    }
  });

  it('cancels the long-press context menu', () => {
    const { canvas } = setup();
    const event = createEvent.contextMenu(canvas);
    fireEvent(canvas, event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('a finger stroke starts, draws and ends, and the pointer-down is cancelled', () => {
    const { canvas, ref, onStrokeStart, onStrokeEnd, onBeginWriting } = setup();
    const down = pointer('pointerdown', {});
    act(() => void canvas.dispatchEvent(down));
    expect(down.defaultPrevented).toBe(true);
    expect(onBeginWriting).toHaveBeenCalledTimes(1);
    expect(onStrokeStart).toHaveBeenCalledTimes(1);
    expect(ref.current!.isWriting()).toBe(true);
    act(() => void canvas.dispatchEvent(pointer('pointermove', { clientX: 30, clientY: 30 })));
    act(() => void canvas.dispatchEvent(pointer('pointerup', {})));
    expect(ref.current!.isWriting()).toBe(false);
    expect(ref.current!.isEmpty()).toBe(false);
    expect(onStrokeEnd).toHaveBeenCalledTimes(1);
  });

  it('ends the stroke if iOS takes the touch away (pointercancel or lost capture)', () => {
    const { canvas, ref, onStrokeEnd } = setup();
    act(() => void canvas.dispatchEvent(pointer('pointerdown', {})));
    act(() => void canvas.dispatchEvent(pointer('lostpointercapture', {})));
    expect(ref.current!.isWriting()).toBe(false);
    expect(onStrokeEnd).toHaveBeenCalledTimes(1);

    act(() => void canvas.dispatchEvent(pointer('pointerdown', { pointerId: 2 })));
    act(() => void canvas.dispatchEvent(pointer('pointercancel', { pointerId: 2 })));
    expect(ref.current!.isWriting()).toBe(false);
    expect(onStrokeEnd).toHaveBeenCalledTimes(2);
  });

  it('ignores a resting palm once an Apple Pencil has touched the page', () => {
    const { canvas, onStrokeStart } = setup();
    act(() => void canvas.dispatchEvent(pointer('pointerdown', { pointerType: 'pen' })));
    act(() => void canvas.dispatchEvent(pointer('pointerup', { pointerType: 'pen' })));
    act(() => void canvas.dispatchEvent(pointer('pointerdown', { pointerType: 'touch', pointerId: 5 })));
    expect(onStrokeStart).toHaveBeenCalledTimes(1);
  });

  it('does not draw while disabled, but still keeps iOS from selecting', () => {
    const { canvas, onStrokeStart } = setup({ disabled: true });
    act(() => void canvas.dispatchEvent(pointer('pointerdown', {})));
    expect(onStrokeStart).not.toHaveBeenCalled();
    const touch = new Event('touchstart', { bubbles: true, cancelable: true });
    canvas.dispatchEvent(touch);
    expect(touch.defaultPrevented).toBe(true);
  });
});
