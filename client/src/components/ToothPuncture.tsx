/**
 * The ragged hole left by a fang driven through the book, with ink bled out around it.
 * `surface` controls how the torn rim and stain read on leather versus paper.
 */
export function ToothPuncture({ surface, className = '' }: { surface: 'leather' | 'paper'; className?: string }) {
  const paper = surface === 'paper';
  return (
    <svg className={`tooth-puncture ${className}`} viewBox="0 0 120 160" aria-hidden="true">
      <defs>
        <radialGradient id={`stain-${surface}`} cx="0.5" cy="0.4" r="0.55">
          <stop offset="0" stopColor={paper ? '#1a0f07' : '#000'} stopOpacity={paper ? 0.75 : 0.85} />
          <stop offset="0.45" stopColor={paper ? '#2b1a0c' : '#050302'} stopOpacity={paper ? 0.35 : 0.6} />
          <stop offset="1" stopColor={paper ? '#3b2410' : '#000'} stopOpacity="0" />
        </radialGradient>
        <filter id={`bleed-${surface}`} x="-20%" y="-20%" width="140%" height="140%">
          <feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="3" seed="11" />
          <feDisplacementMap in="SourceGraphic" scale="9" />
          <feGaussianBlur stdDeviation={paper ? 0.9 : 0.6} />
        </filter>
      </defs>
      <g filter={`url(#bleed-${surface})`}>
        <ellipse cx="60" cy="58" rx="40" ry="36" fill={`url(#stain-${surface})`} />
        {/* Ink that ran down from the wound */}
        <path
          d="M52 70 C 50 90, 54 104, 51 128 C 50 136, 56 136, 55 128 C 57 108, 58 92, 60 74 Z
             M66 72 C 68 86, 66 96, 69 110 C 70 116, 74 115, 73 109 C 71 96, 72 84, 70 72 Z
             M44 66 C 40 76, 41 84, 39 92 C 38 97, 42 97, 43 92 C 45 84, 46 76, 48 68 Z"
          fill={paper ? '#24150a' : '#020100'}
          fillOpacity={paper ? 0.55 : 0.75}
        />
      </g>
      {/* Torn rim, then the hole itself */}
      <path
        d="M51 46 L58 41 L66 44 L71 51 L70 61 L64 69 L56 70 L49 64 L47 55 Z"
        fill={paper ? '#7a5a34' : '#22180f'}
        fillOpacity={paper ? 0.45 : 0.8}
      />
      <path d="M53 49 L59 45 L65 47 L68 53 L67 60 L62 66 L56 66 L51 61 L50 54 Z" fill="#050302" />
      <path d="M55 51 L59 48 L63 50" fill="none" stroke={paper ? '#c9a46a' : '#5a4634'} strokeOpacity="0.25" strokeWidth="0.8" />
    </svg>
  );
}
