import * as THREE from 'three';
import { Post } from './post.js';
import { makeStudioEnv } from './gfx.js';
import { smoothstep, clamp } from './util.js';
import { createBrainShot } from './scenes/brainShot.js';
import { createOffice } from './scenes/office.js';
import { createEegWall } from './scenes/eegWall.js';
import { createSmallData } from './scenes/smallData.js';
import { createLeakage } from './scenes/leakage.js';
import { createSolution } from './scenes/solution.js';
import { radialTexture } from './gfx.js';

const params = new URLSearchParams(location.search);
const W = +(params.get('w') || 1920);
const H = +(params.get('h') || 1080);
const FPS = +(params.get('fps') || 30);
const ONLY = params.get('only');
if (params.get('dbg')) window.__dbg = Object.fromEntries(params.get('dbg').split(',').map((kv) => kv.split(':')).map(([k, v]) => [k, +v]));

const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const post = new Post(renderer, W, H);

const envDark = makeStudioEnv(renderer, {
  top: 0x0b2142, bottom: 0x01040a,
  boxes: [
    { pos: [6, 7, 5], w: 6, h: 4, color: 0xfff1e6, intensity: 6 },
    { pos: [-7, 3, -6], w: 5, h: 8, color: 0x3a9bff, intensity: 5 },
    { pos: [7, 2, -6], w: 4, h: 8, color: 0x6fe3ff, intensity: 4 },
  ],
});
const envOffice = makeStudioEnv(renderer, {
  top: 0x8aa4c4, bottom: 0x2a313c,
  boxes: [
    { pos: [-6, 5, -4], w: 6, h: 3, color: 0xfff6ee, intensity: 3 },
    { pos: [5, 6, 3], w: 5, h: 3, color: 0xdceaff, intensity: 2 },
  ],
});
const envBright = makeStudioEnv(renderer, {
  top: 0xe9f1ff, bottom: 0xb9c9e0,
  boxes: [
    { pos: [-6, 7, 5], w: 8, h: 4, color: 0xffffff, intensity: 3 },
    { pos: [6, 5, -2], w: 6, h: 5, color: 0xdfeaff, intensity: 2.2 },
  ],
});
const blobTex = radialTexture(128, '', '', 1.6);
const ctx = { renderer, w: W, h: H, aspect: W / H, envDark, envOffice, envBright, blobTex, fps: FPS };

// ---- timeline -------------------------------------------------------------
// start/end are in seconds; the overlap between consecutive shots is the transition.
// `speed` time-warps a shot (authored length / speed = on-screen length).
const TOTAL = 68.0;
const defs = [
  { id: 'brain',    start: 0.0,  end: 8.6,  mode: 0, speed: 1.0,  make: createBrainShot },
  { id: 'office',   start: 7.6,  end: 19.0, mode: 1, speed: 1.14, make: (c) => createOffice(c, 'review') },
  { id: 'wall',     start: 18.0, end: 27.6, mode: 0, speed: 1.15, make: createEegWall },
  { id: 'small',    start: 26.6, end: 38.0, mode: 0, speed: 1.14, make: createSmallData },
  { id: 'leak',     start: 37.0, end: 48.5, mode: 3, speed: 1.14, make: createLeakage },
  { id: 'solution', start: 47.5, end: 60.0, mode: 1, speed: 1.2,  make: createSolution },
  { id: 'finale',   start: 59.0, end: 68.0, mode: 1, speed: 1.0,  make: (c) => createOffice(c, 'finale') },
];

const shots = defs.filter((d) => !ONLY || d.id === ONLY).map((d) => ({ ...d, shot: d.make(ctx) }));

const FX_DEFAULT = { bloom: 0.5, bloomRadius: 0.6, bloomThreshold: 0.8, vignette: 0.45, grain: 0.035, ca: 0.0025, glitch: 0, flash: 0, fade: 1, lift: 0 };

function renderFrame(frame) {
  const t = frame / FPS + (ONLY && shots[0] ? shots[0].start : 0);
  const active = shots.filter((s) => t >= s.start - 1e-6 && t <= s.end + 1e-6);
  const a = active[0];
  const b = active[1];
  let mix = 0;
  if (b) mix = clamp((t - b.start) / (a.end - b.start));
  for (const s of active) s.shot.update((t - s.start) * (s.speed || 1), t);
  const fa = { ...FX_DEFAULT, ...(a.shot.fx ? a.shot.fx((t - a.start) * (a.speed || 1)) : {}) };
  let fx = fa;
  if (b) {
    const fb = { ...FX_DEFAULT, ...(b.shot.fx ? b.shot.fx((t - b.start) * (b.speed || 1)) : {}) };
    fx = {};
    for (const k of Object.keys(FX_DEFAULT)) fx[k] = fa[k] + (fb[k] - fa[k]) * mix;
  }
  // global fade in / out
  fx.fade = ONLY ? 1 : Math.min(smoothstep(0, 1.2, t), 1 - smoothstep(TOTAL - 1.6, TOTAL, t));
  post.render({ a: a.shot, b: b ? b.shot : null, mix, mode: b ? b.mode : 0, seed: Math.floor(t * 24), fx, time: t });
}

window.renderFrame = renderFrame;
window.grab = () => renderer.domElement.toDataURL('image/png');
window.__info = { W, H, FPS, TOTAL };
window.__ready = true;
