import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import {
  drawSegment,
  drawStroke,
  exportForRecognition,
  normalisePressure,
  prepareInk,
  type Stroke,
} from '../lib/strokes';

export interface HandwritingCanvasHandle {
  clear(): void;
  undo(): void;
  isEmpty(): boolean;
  /** True while a pen, finger or mouse button is down on the page. */
  isWriting(): boolean;
  /** PNG data URL of the ink, cropped and high-contrast for OCR. */
  exportImage(): string | null;
}

interface Props {
  disabled?: boolean;
  /** Fires when the first stroke of a new page begins. */
  onBeginWriting?(): void;
  onInkChange?(hasInk: boolean): void;
  onStrokeStart?(): void;
  onStrokeEnd?(): void;
}

export const HandwritingCanvas = forwardRef<HandwritingCanvasHandle, Props>(function HandwritingCanvas(
  { disabled = false, onBeginWriting, onInkChange, onStrokeStart, onStrokeEnd },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Stroke[]>([]);
  const active = useRef<{ id: number; stroke: Stroke } | null>(null);
  // Once a stylus has touched the page, finger/palm contacts are ignored.
  const penSeen = useRef(false);

  const context = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return null;
    const dpr = canvas.width / Math.max(1, canvas.clientWidth);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    prepareInk(ctx);
    return ctx;
  }, []);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = context();
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const stroke of strokes.current) drawStroke(ctx, stroke);
  }, [context]);

  // Keep the backing store matched to the element size and pixel density.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const width = Math.round(canvas.clientWidth * dpr);
      const height = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        redraw();
      }
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [redraw]);

  // iOS Safari runs its own long-press, text-selection, magnifier and scroll gestures from touch
  // events, and preventDefault on a pointer event does not stop them. React listens to touches
  // passively, so the page needs its own non-passive listeners to keep a resting or slow finger
  // from turning into a selection (Bug: blue selection handles over the page mid-word).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const block = (event: Event) => {
      if (event.cancelable) event.preventDefault();
    };
    const types = ['touchstart', 'touchmove', 'touchend', 'gesturestart', 'selectstart', 'dblclick'];
    for (const type of types) canvas.addEventListener(type, block, { passive: false });
    return () => {
      for (const type of types) canvas.removeEventListener(type, block);
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      clear() {
        strokes.current = [];
        active.current = null;
        redraw();
        onInkChange?.(false);
      },
      undo() {
        strokes.current.pop();
        redraw();
        onInkChange?.(strokes.current.length > 0);
      },
      isEmpty: () => strokes.current.length === 0,
      isWriting: () => active.current !== null,
      exportImage: () => exportForRecognition(strokes.current),
    }),
    [redraw, onInkChange],
  );

  const pointFrom = (event: { clientX: number; clientY: number; pressure: number; pointerType: string }) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top, p: normalisePressure(event) };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || active.current) return;
    if (event.pointerType === 'pen') penSeen.current = true;
    else if (event.pointerType === 'touch' && penSeen.current) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (strokes.current.length === 0) onBeginWriting?.();
    onStrokeStart?.();

    const stroke: Stroke = [pointFrom(event)];
    strokes.current.push(stroke);
    active.current = { id: event.pointerId, stroke };
    const ctx = context();
    if (ctx) drawSegment(ctx, stroke, 0);
    onInkChange?.(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const current = active.current;
    if (!current || current.id !== event.pointerId) return;
    const ctx = context();
    if (!ctx) return;
    const native = event.nativeEvent;
    const samples = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [];
    for (const sample of samples.length > 0 ? samples : [native]) {
      const point = pointFrom(sample);
      const last = current.stroke[current.stroke.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) < 0.75) continue;
      current.stroke.push(point);
      drawSegment(ctx, current.stroke, current.stroke.length - 1);
    }
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const current = active.current;
    if (!current || current.id !== event.pointerId) return;
    active.current = null;
    // Redraw so the stroke gets its finished tail.
    redraw();
    onStrokeEnd?.();
  };

  return (
    <canvas
      ref={canvasRef}
      className="handwriting-canvas absolute inset-0 h-full w-full"
      aria-label="Writing area. Write your message with a stylus, finger or mouse."
      role="img"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onLostPointerCapture={handlePointerUp}
      onContextMenu={(event) => event.preventDefault()}
    />
  );
});
