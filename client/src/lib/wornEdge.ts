/** Small deterministic PRNG so the same object is worn the same way on every render. */
export function seeded(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/**
 * A `clip-path` polygon whose edges wobble inward by up to `depth` pixels, with a few
 * deeper nicks, so leather boards and page edges look rubbed and slightly damaged.
 */
export function wornEdge(seed: number, depth = 2.2, pointsPerSide = 18): string {
  const rand = seeded(seed);
  const nick = () => (rand() < 0.06 ? depth * (1.3 + rand() * 0.9) : depth * rand());
  const pts: string[] = [];
  const px = (n: number) => `${n.toFixed(2)}px`;
  const at = (i: number) => `${((i / pointsPerSide) * 100).toFixed(2)}%`;

  for (let i = 0; i < pointsPerSide; i++) pts.push(`${at(i)} ${px(nick())}`);
  for (let i = 0; i < pointsPerSide; i++) pts.push(`calc(100% - ${px(nick())}) ${at(i)}`);
  for (let i = pointsPerSide; i > 0; i--) pts.push(`${at(i)} calc(100% - ${px(nick())})`);
  for (let i = pointsPerSide; i > 0; i--) pts.push(`${px(nick())} ${at(i)}`);

  return `polygon(${pts.join(', ')})`;
}
