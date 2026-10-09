import { useMemo, type ReactNode } from 'react';
import { wornEdge } from '../lib/wornEdge';

type Corner = 'tl' | 'tr' | 'bl' | 'br';

/** A tarnished, pressed-metal corner protector. Dull pewter, never gold. */
export function MetalCorner({ corner }: { corner: Corner }) {
  return (
    <svg className={`metal-corner metal-corner--${corner}`} viewBox="0 0 40 40" aria-hidden="true">
      <defs>
        <linearGradient id="tarnish" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4d4536" />
          <stop offset="0.35" stopColor="#352e23" />
          <stop offset="0.7" stopColor="#27211a" />
          <stop offset="1" stopColor="#191612" />
        </linearGradient>
        <radialGradient id="patina" cx="0.3" cy="0.35" r="0.6">
          <stop offset="0" stopColor="#56604a" stopOpacity="0.35" />
          <stop offset="1" stopColor="#56604a" stopOpacity="0" />
        </radialGradient>
        <filter id="metal-wear">
          <feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="2" seed="3" />
          <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.55 -0.1" />
          <feComposite in2="SourceGraphic" operator="in" />
          <feBlend in="SourceGraphic" mode="multiply" />
        </filter>
      </defs>
      <path d="M0 0H38C30 4 22 9 16 16C9 22 4 30 0 38Z" fill="url(#tarnish)" filter="url(#metal-wear)" />
      <path d="M0 0H38C30 4 22 9 16 16C9 22 4 30 0 38Z" fill="url(#patina)" />
      <path d="M1 37C5 29 10 21 16.5 15.5C22 10 30 5 37 1" fill="none" stroke="#a89c80" strokeOpacity="0.18" strokeWidth="0.8" />
      <circle cx="9" cy="9" r="1.7" fill="#2a251d" />
      <circle cx="8.6" cy="8.6" r="0.7" fill="#8a806a" fillOpacity="0.35" />
    </svg>
  );
}

interface LeatherProps {
  seed: number;
  className?: string;
  corners?: Corner[];
  creases?: boolean;
  children?: ReactNode;
}

/** Worn, near-black leather board with rubbed edges, faint creases and metal corners. */
export function Leather({ seed, className = '', corners = ['tl', 'tr', 'bl', 'br'], creases = true, children }: LeatherProps) {
  const clipPath = useMemo(() => wornEdge(seed, 1.6), [seed]);
  return (
    <div className={`leather ${className}`}>
      <div className="leather__hide" style={{ clipPath }}>
        {creases && (
          <svg className="leather__creases" viewBox="0 0 100 140" preserveAspectRatio="none" aria-hidden="true">
            <g fill="none" strokeLinecap="round">
              <path d="M4 38 C 30 34, 60 44, 96 36" stroke="#000" strokeOpacity="0.35" strokeWidth="0.7" />
              <path d="M4 38.8 C 30 34.8, 60 44.8, 96 36.8" stroke="#8a6a4e" strokeOpacity="0.12" strokeWidth="0.5" />
              <path d="M10 104 C 40 98, 55 112, 92 100" stroke="#000" strokeOpacity="0.18" strokeWidth="0.6" />
              <path d="M10 104.8 C 40 98.8, 55 112.8, 92 100.8" stroke="#8a6a4e" strokeOpacity="0.1" strokeWidth="0.4" />
              <path d="M70 2 C 66 30, 76 70, 68 138" stroke="#000" strokeOpacity="0.18" strokeWidth="0.5" />
            </g>
          </svg>
        )}
        {children}
      </div>
      {corners.map((corner) => (
        <MetalCorner key={corner} corner={corner} />
      ))}
    </div>
  );
}
