import { describe, expect, it } from 'vitest';
import { delayAfter } from '../../hooks/useInkReveal';
import { normalisePressure, strokeBounds, strokeWidth } from '../strokes';

describe('strokeBounds', () => {
  it('returns null for an empty page', () => {
    expect(strokeBounds([])).toBeNull();
    expect(strokeBounds([[]])).toBeNull();
  });

  it('spans every point of every stroke', () => {
    expect(
      strokeBounds([
        [{ x: 10, y: 20, p: 0.5 }, { x: 30, y: 5, p: 0.5 }],
        [{ x: -4, y: 50, p: 0.5 }],
      ]),
    ).toEqual({ minX: -4, minY: 5, maxX: 30, maxY: 50 });
  });
});

describe('pressure', () => {
  it('uses real pen pressure but a medium press for fingers and mice', () => {
    expect(normalisePressure({ pointerType: 'pen', pressure: 0.9 })).toBe(0.9);
    expect(normalisePressure({ pointerType: 'touch', pressure: 1 })).toBe(0.5);
    expect(normalisePressure({ pointerType: 'mouse', pressure: 0 })).toBe(0.5);
  });

  it('draws harder presses with thicker ink', () => {
    expect(strokeWidth(1)).toBeGreaterThan(strokeWidth(0.2));
  });
});

describe('delayAfter', () => {
  it('lingers longer after sentence endings than commas or letters', () => {
    expect(delayAfter('.')).toBeGreaterThan(delayAfter(','));
    expect(delayAfter(',')).toBeGreaterThan(delayAfter('a'));
  });
});
