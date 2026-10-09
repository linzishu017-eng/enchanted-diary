export interface InkPoint {
  x: number;
  y: number;
  /** Normalised pen pressure, 0–1. */
  p: number;
}

export type Stroke = InkPoint[];

export const INK_COLOR = 'rgba(31, 20, 11, 0.9)';
const BASE_WIDTH = 3.2;

/** Treat devices that report no pressure (mouse, most fingers) as a medium press. */
export function normalisePressure(event: { pressure: number; pointerType: string }): number {
  if (event.pointerType === 'pen' && event.pressure > 0) return event.pressure;
  return 0.5;
}

export function strokeWidth(p: number, scale = 1): number {
  return BASE_WIDTH * (0.45 + p * 1.1) * scale;
}

const mid = (a: InkPoint, b: InkPoint): InkPoint => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
  p: (a.p + b.p) / 2,
});

/**
 * Draws the segment of `stroke` that ends at point `i`, as a quadratic curve through the
 * midpoints of neighbouring points. Drawing segment by segment lets the width follow pressure
 * and lets live input be rendered incrementally.
 */
export function drawSegment(ctx: CanvasRenderingContext2D, stroke: Stroke, i: number, scale = 1) {
  const cur = stroke[i];
  ctx.beginPath();
  ctx.lineWidth = strokeWidth(cur.p, scale);
  if (i === 0) {
    ctx.arc(cur.x * scale, cur.y * scale, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const prev = stroke[i - 1];
  const start = i === 1 ? prev : mid(stroke[i - 2], prev);
  const end = mid(prev, cur);
  ctx.moveTo(start.x * scale, start.y * scale);
  ctx.quadraticCurveTo(prev.x * scale, prev.y * scale, end.x * scale, end.y * scale);
  ctx.stroke();
}

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, scale = 1) {
  for (let i = 0; i < stroke.length; i++) drawSegment(ctx, stroke, i, scale);
  // Finish the tail that the midpoint curves stop short of.
  if (stroke.length > 1) {
    const last = stroke[stroke.length - 1];
    const before = mid(stroke[stroke.length - 2], last);
    ctx.beginPath();
    ctx.lineWidth = strokeWidth(last.p, scale);
    ctx.moveTo(before.x * scale, before.y * scale);
    ctx.lineTo(last.x * scale, last.y * scale);
    ctx.stroke();
  }
}

export function prepareInk(ctx: CanvasRenderingContext2D, color = INK_COLOR) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function strokeBounds(strokes: Stroke[]): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    for (const { x, y } of stroke) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/**
 * Renders the strokes as crisp black ink on white, cropped to the writing, which is what
 * OCR engines read best. The long edge stays within 1568px, the size Claude reads images at
 * without downscaling. Returns a PNG data URL, or null if nothing has been written.
 */
export function exportForRecognition(strokes: Stroke[], maxSide = 1568): string | null {
  const bounds = strokeBounds(strokes);
  if (!bounds) return null;

  const padding = 24;
  const width = bounds.maxX - bounds.minX + padding * 2;
  const height = bounds.maxY - bounds.minY + padding * 2;
  const scale = Math.min(2, maxSide / Math.max(width, height));

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate((padding - bounds.minX) * scale, (padding - bounds.minY) * scale);
  prepareInk(ctx, '#000000');
  for (const stroke of strokes) drawStroke(ctx, stroke, scale);

  return canvas.toDataURL('image/png');
}
