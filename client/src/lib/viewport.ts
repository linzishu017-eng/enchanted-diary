/**
 * iOS Safari does not shrink the page when the on-screen keyboard opens: it slides the visible
 * part (the visual viewport) over the page instead, so anything near the bottom of the book ends
 * up hidden under the keyboard and the top can scroll out of sight. The diary therefore sizes its
 * desk to the visual viewport, exposed as CSS variables, and knows when a keyboard is covering it.
 */

/** Smaller differences are browser chrome (the Safari toolbar), not a keyboard. */
const KEYBOARD_MIN_PX = 120;

export interface ViewportSnapshot {
  /** Height of the layout viewport (window.innerHeight). */
  layoutHeight: number;
  height: number;
  offsetTop: number;
  scale: number;
}

export function keyboardOpen({ layoutHeight, height, scale }: ViewportSnapshot): boolean {
  // While pinch-zoomed the visual viewport is small for a different reason.
  if (scale > 1.05) return false;
  return layoutHeight - height > KEYBOARD_MIN_PX;
}

/** Writes the visible area onto <html> and returns a cleanup function. */
export function trackVisualViewport(root: HTMLElement = document.documentElement): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  let frame = 0;
  let scheduled = false;
  const apply = () => {
    scheduled = false;
    const snapshot = { layoutHeight: window.innerHeight, height: vv.height, offsetTop: vv.offsetTop, scale: vv.scale };
    const open = keyboardOpen(snapshot);
    root.style.setProperty('--app-height', `${Math.round(open ? vv.height : window.innerHeight)}px`);
    root.style.setProperty('--app-top', `${Math.round(open ? Math.max(0, vv.offsetTop) : 0)}px`);
    root.classList.toggle('keyboard-open', open);
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    frame = requestAnimationFrame(apply);
  };
  apply();
  vv.addEventListener('resize', schedule);
  vv.addEventListener('scroll', schedule);
  window.addEventListener('resize', schedule);
  return () => {
    cancelAnimationFrame(frame);
    vv.removeEventListener('resize', schedule);
    vv.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    root.style.removeProperty('--app-height');
    root.style.removeProperty('--app-top');
    root.classList.remove('keyboard-open');
  };
}
