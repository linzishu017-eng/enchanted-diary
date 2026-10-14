import { noise3, clamp, smoothstep, lerp, mulberry32, easeInOut } from './util.js';

// Synthetic but physiologically-flavoured EEG: delta drift, alpha bursts, beta/gamma
// texture, frontal blinks and the odd sharp transient. Pure function of (channel, seconds).
export const N_CH = 19;
export function eegSignal(ch, x, o = {}) {
  const s = ch * 7.31 + (o.seed ?? 0) * 13.7;
  const calm = o.calm ?? 0;           // 0 = chaotic, 1 = clean / regular
  const dens = o.density ?? 1;
  let v = 0;
  v += (0.95 - 0.5 * calm) * noise3(x * 0.33, s, 0.1);
  const alphaF = 9.3 + 0.35 * ((ch * 5) % 4);
  const env = 0.5 + 0.5 * noise3(x * 0.35, s, 1.7);
  v += (0.65 + 0.35 * calm) * Math.sin(2 * Math.PI * alphaF * x + ch * 1.3) * env;
  v += (0.55 - 0.35 * calm) * dens * noise3(x * 17, s, 2.3);
  v += (0.32 - 0.25 * calm) * dens * noise3(x * 43, s, 3.1);
  // frontal blinks
  if (ch < 3 && !calm) {
    const b = noise3(x * 0.22, 5.5, 8.8);
    v += 2.3 * Math.exp(-Math.pow((b - 0.62) / 0.05, 2));
  }
  // sharp transient
  const sp = noise3(x * 0.4 + ch * 0.05, 11.1, 4.4);
  v += (calm ? 0 : 1.7) * Math.exp(-Math.pow((sp - 0.7) / 0.03, 2)) * Math.sin(x * 60);
  return v;
}

export const PAL = {
  bg: '#070d18', panel: '#0d1626', panel2: '#111d33', grid: '#18253d', grid2: '#22345a',
  trace: '#7fe3ff', trace2: '#4fb4ff', white: '#e8f4ff', amber: '#ffb347', red: '#ff5470',
  teal: '#35e0c2', violet: '#a08cff', blue: '#4f8dff', grey: '#40526f',
};

function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// ---------------------------------------------------------------------------
// Manual-review workstation: dense multi-channel EEG, scrollbars, caliper tools...
// ---------------------------------------------------------------------------
export function paintReviewScreen(g, w, h, t, o = {}) {
  const page = o.pageSeconds ?? 12;       // seconds of EEG per screen
  const flip = o.flipEvery ?? 6;          // seconds of real time per page
  const pageIdx = Math.floor(t / flip);
  const within = (t / flip) % 1;
  const x0 = pageIdx * page + within * 1.2; // slow drift inside a page
  g.fillStyle = PAL.bg; g.fillRect(0, 0, w, h);
  // top bar
  g.fillStyle = PAL.panel; g.fillRect(0, 0, w, h * 0.07);
  [PAL.red, PAL.amber, PAL.teal].forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.arc(w * 0.02 + i * w * 0.014, h * 0.035, h * 0.009, 0, 7); g.fill(); });
  for (let i = 0; i < 9; i++) { g.fillStyle = i === 3 ? PAL.blue : PAL.panel2; rr(g, w * (0.17 + i * 0.045), h * 0.018, w * 0.036, h * 0.034, 5); g.fill(); }
  // left channel tabs
  const left = w * 0.075, top = h * 0.09, bot = h * 0.865, right = w * 0.975;
  const rowH = (bot - top) / N_CH;
  g.fillStyle = PAL.panel; g.fillRect(0, h * 0.07, left, h * 0.8);
  for (let c = 0; c < N_CH; c++) {
    const y = top + c * rowH + rowH * 0.5;
    g.fillStyle = c % 5 === 0 ? PAL.blue : PAL.grey;
    rr(g, w * 0.012, y - rowH * 0.28, w * 0.05, rowH * 0.56, 4); g.fill();
  }
  // grid
  g.strokeStyle = PAL.grid; g.lineWidth = 1;
  g.beginPath();
  for (let s = 0; s <= page; s++) { const x = left + (right - left) * (s / page); g.moveTo(x, top); g.lineTo(x, bot); }
  g.stroke();
  g.strokeStyle = PAL.grid2;
  g.beginPath();
  for (let s = 0; s <= page; s += 5) { const x = left + (right - left) * (s / page); g.moveTo(x, top); g.lineTo(x, bot); }
  g.stroke();
  // highlighted "suspicious" segments the reviewer is marking
  const marks = o.marks ?? [[2.2, 3.4], [6.5, 7.9]];
  for (const [a, b] of marks) {
    const xa = left + (right - left) * (a / page), xb = left + (right - left) * (b / page);
    const pulse = 0.5 + 0.5 * Math.sin(t * 3 + a);
    g.fillStyle = `rgba(255,179,71,${0.07 + 0.05 * pulse})`; g.fillRect(xa, top, xb - xa, bot - top);
    g.strokeStyle = PAL.amber; g.lineWidth = 2; g.strokeRect(xa, top, xb - xa, bot - top);
  }
  // traces
  const amp = rowH * 0.62;
  const step = Math.max(2, Math.round((right - left) / 1100));
  g.lineWidth = 1.7;
  g.lineJoin = 'round';
  for (let c = 0; c < N_CH; c++) {
    const y0 = top + c * rowH + rowH * 0.5;
    g.strokeStyle = c % 2 ? PAL.trace : PAL.trace2;
    g.beginPath();
    for (let px = left; px <= right; px += step) {
      const sec = x0 + ((px - left) / (right - left)) * page;
      const y = y0 - eegSignal(c, sec) * amp * 0.5;
      if (px === left) g.moveTo(px, y); else g.lineTo(px, y);
    }
    g.stroke();
  }
  // caliper / cursor
  const cx = left + (right - left) * (0.2 + 0.6 * (0.5 + 0.5 * Math.sin(t * 0.7)));
  g.strokeStyle = 'rgba(255,255,255,0.65)'; g.lineWidth = 1.5; g.setLineDash([8, 6]);
  g.beginPath(); g.moveTo(cx, top); g.lineTo(cx, bot); g.stroke(); g.setLineDash([]);
  g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.arc(cx, top + (bot - top) * (0.3 + 0.4 * Math.sin(t * 0.5) ** 2), 6, 0, 7); g.fill();
  // overview strip with a moving window and event flags
  const oy = h * 0.89, oh = h * 0.07;
  g.fillStyle = PAL.panel; g.fillRect(left, oy, right - left, oh);
  g.strokeStyle = 'rgba(127,227,255,0.55)'; g.lineWidth = 1; g.beginPath();
  for (let px = left; px < right; px += 2) {
    const sec = ((px - left) / (right - left)) * 600;
    const y = oy + oh * 0.5 - eegSignal(3, sec * 0.5) * oh * 0.18;
    if (px === left) g.moveTo(px, y); else g.lineTo(px, y);
  }
  g.stroke();
  for (let k = 0; k < 14; k++) {
    const fx = left + (right - left) * ((k * 0.0713 + 0.03) % 1);
    g.fillStyle = k % 3 === 0 ? PAL.red : PAL.amber; g.fillRect(fx, oy, 3, oh * 0.35);
  }
  const prog = clamp((x0 / 600) % 1);
  g.fillStyle = 'rgba(79,141,255,0.28)'; g.fillRect(left + (right - left) * prog, oy, (right - left) * (page / 600) * 3, oh);
  g.strokeStyle = PAL.blue; g.lineWidth = 2; g.strokeRect(left + (right - left) * prog, oy, (right - left) * (page / 600) * 3, oh);
  // right edge scrollbar
  g.fillStyle = PAL.panel2; g.fillRect(w * 0.982, top, w * 0.008, bot - top);
  g.fillStyle = PAL.blue; g.fillRect(w * 0.982, top + (bot - top) * prog * 0.85, w * 0.008, (bot - top) * 0.12);
}

// ---------------------------------------------------------------------------
// Structured classifier dashboard (finale): calm aligned EEG, scalp map, confident output
// ---------------------------------------------------------------------------
const ELECTRODES = [
  [-0.22, 0.78], [0.22, 0.78], [-0.55, 0.55], [-0.2, 0.52], [0.2, 0.52], [0.55, 0.55],
  [-0.75, 0.0], [-0.38, 0.0], [0.0, 0.0], [0.38, 0.0], [0.75, 0.0],
  [-0.55, -0.55], [-0.2, -0.52], [0.2, -0.52], [0.55, -0.55], [-0.22, -0.8], [0.22, -0.8], [0.0, 0.3], [0.0, -0.3],
];

export function paintDashboard(g, w, h, t, o = {}) {
  const reveal = o.reveal ?? 1;   // 0..1 animation of results settling
  g.fillStyle = '#060b16'; g.fillRect(0, 0, w, h);
  // faint grid background
  g.strokeStyle = 'rgba(40,80,140,0.18)'; g.lineWidth = 1; g.beginPath();
  for (let x = 0; x < w; x += w / 32) { g.moveTo(x, 0); g.lineTo(x, h); }
  for (let y = 0; y < h; y += h / 18) { g.moveTo(0, y); g.lineTo(w, y); }
  g.stroke();

  // ---- left card: clean aligned EEG ----
  const L = { x: w * 0.03, y: h * 0.07, w: w * 0.43, h: h * 0.86 };
  g.fillStyle = 'rgba(14,26,46,0.92)'; rr(g, L.x, L.y, L.w, L.h, 22); g.fill();
  g.strokeStyle = 'rgba(79,141,255,0.35)'; g.lineWidth = 2; rr(g, L.x, L.y, L.w, L.h, 22); g.stroke();
  const rows = 8;
  const rh = (L.h - 80) / rows;
  for (let c = 0; c < rows; c++) {
    const y0 = L.y + 40 + c * rh + rh / 2;
    g.fillStyle = c === 2 ? PAL.teal : PAL.blue; rr(g, L.x + 22, y0 - 7, 14, 14, 4); g.fill();
    g.strokeStyle = c === 2 ? PAL.teal : PAL.trace; g.lineWidth = 2.2; g.beginPath();
    for (let px = 0; px <= L.w - 90; px += 3) {
      const sec = t * 0.9 + px / (L.w - 90) * 5;
      const y = y0 - eegSignal(c * 2, sec, { calm: 0.85, density: 0.3 }) * rh * 0.26;
      if (px === 0) g.moveTo(L.x + 60 + px, y); else g.lineTo(L.x + 60 + px, y);
    }
    g.stroke();
  }
  // segment brackets: neat equal windows with the current one highlighted
  const nseg = 5;
  for (let k = 0; k < nseg; k++) {
    const sx = L.x + 60 + (L.w - 90) * (k / nseg), sw = (L.w - 90) / nseg - 6;
    const active = (Math.floor(t * 0.7) % nseg) === k;
    g.strokeStyle = active ? PAL.teal : 'rgba(127,170,255,0.35)'; g.lineWidth = active ? 3 : 1.5;
    rr(g, sx, L.y + 28, sw, L.h - 56, 10); g.stroke();
    if (active) { g.fillStyle = 'rgba(53,224,194,0.07)'; rr(g, sx, L.y + 28, sw, L.h - 56, 10); g.fill(); }
  }

  // ---- centre: scalp topomap ----
  const cx = w * 0.60, cy = h * 0.33, R = h * 0.2;
  g.fillStyle = 'rgba(14,26,46,0.92)'; rr(g, w * 0.49, h * 0.07, w * 0.235, h * 0.5, 22); g.fill();
  g.strokeStyle = 'rgba(79,141,255,0.35)'; g.lineWidth = 2; rr(g, w * 0.49, h * 0.07, w * 0.235, h * 0.5, 22); g.stroke();
  // interpolated scalp colours via radial gaussians
  const img = g.createImageData(Math.ceil(R * 2), Math.ceil(R * 2));
  const vals = ELECTRODES.map((e, i) => Math.sin(i * 1.7 + t * 0.6) * 0.5 + 0.5);
  for (let j = 0; j < img.height; j++) for (let i = 0; i < img.width; i++) {
    const u = (i / img.width - 0.5) * 2, v = -(j / img.height - 0.5) * 2;
    const rad = Math.hypot(u, v);
    let a = 0, sw = 0;
    for (let k = 0; k < ELECTRODES.length; k++) {
      const d2 = (u - ELECTRODES[k][0]) ** 2 + (v - ELECTRODES[k][1]) ** 2;
      const wgt = Math.exp(-d2 * 5.2); a += wgt * vals[k]; sw += wgt;
    }
    const val = sw > 0 ? a / sw : 0.5;
    const o2 = (j * img.width + i) * 4;
    const m = smoothstep(1.0, 0.97, rad);
    const r = lerp(30, 255, smoothstep(0.55, 1.0, val)) * 0.9;
    const gg = lerp(110, 200, smoothstep(0.0, 0.5, val)) * (val > 0.7 ? 0.9 : 1);
    const b = lerp(255, 150, smoothstep(0.4, 1.0, val));
    img.data[o2] = lerp(20, r, 0.8); img.data[o2 + 1] = lerp(60, gg, 0.9); img.data[o2 + 2] = b; img.data[o2 + 3] = 255 * m;
  }
  g.putImageData(img, cx - R, cy - R);
  g.strokeStyle = 'rgba(232,244,255,0.9)'; g.lineWidth = 3;
  g.beginPath(); g.arc(cx, cy, R, 0, 7); g.stroke();
  g.beginPath(); g.moveTo(cx - R * 0.14, cy - R * 0.99); g.lineTo(cx, cy - R * 1.17); g.lineTo(cx + R * 0.14, cy - R * 0.99); g.stroke();
  g.beginPath(); g.ellipse(cx - R * 1.02, cy, R * 0.05, R * 0.15, 0, 0, 7); g.stroke();
  g.beginPath(); g.ellipse(cx + R * 1.02, cy, R * 0.05, R * 0.15, 0, 0, 7); g.stroke();
  ELECTRODES.forEach((e, k) => { g.fillStyle = '#eaf6ff'; g.beginPath(); g.arc(cx + e[0] * R, cy - e[1] * R, 4.5, 0, 7); g.fill(); });

  // ---- right: class confidence bars + ring ----
  const px0 = w * 0.745;
  g.fillStyle = 'rgba(14,26,46,0.92)'; rr(g, px0, h * 0.07, w * 0.225, h * 0.5, 22); g.fill();
  g.strokeStyle = 'rgba(79,141,255,0.35)'; g.lineWidth = 2; rr(g, px0, h * 0.07, w * 0.225, h * 0.5, 22); g.stroke();
  const target = [0.08, 0.89, 0.03];
  const colors = [PAL.blue, PAL.teal, PAL.violet];
  for (let i = 0; i < 3; i++) {
    const by = h * 0.14 + i * h * 0.13, bw = w * 0.185, bx = px0 + w * 0.02;
    g.fillStyle = 'rgba(80,110,160,0.25)'; rr(g, bx, by, bw, h * 0.05, 12); g.fill();
    const settle = easeInOut(clamp(reveal * 1.2 - i * 0.1));
    const val = lerp(0.33, target[i], settle) + 0.01 * Math.sin(t * 2 + i) * (1 - settle);
    g.fillStyle = colors[i]; rr(g, bx, by, Math.max(h * 0.05, bw * val), h * 0.05, 12); g.fill();
  }
  // confidence ring
  const rx = px0 + w * 0.1125, ry = h * 0.52 - h * 0.0, rrad = h * 0.0;
  // ---- bottom strip: cross-validation fold blocks, all resolved ----
  const by0 = h * 0.60;
  g.fillStyle = 'rgba(14,26,46,0.92)'; rr(g, w * 0.49, by0, w * 0.48, h * 0.33, 22); g.fill();
  g.strokeStyle = 'rgba(79,141,255,0.35)'; g.lineWidth = 2; rr(g, w * 0.49, by0, w * 0.48, h * 0.33, 22); g.stroke();
  const folds = 5, pts = 10;
  for (let f = 0; f < folds; f++) {
    for (let p = 0; p < pts; p++) {
      const x = w * 0.51 + p * (w * 0.043), y = by0 + h * 0.035 + f * (h * 0.054);
      const isTest = (p >> 1) === f;
      const on = easeInOut(clamp(reveal * 2.2 - f * 0.18 - p * 0.012));
      g.fillStyle = isTest ? PAL.amber : 'rgba(79,141,255,0.65)';
      g.globalAlpha = 0.25 + 0.75 * on;
      rr(g, x, y, w * 0.036, h * 0.04, 6); g.fill();
      g.globalAlpha = 1;
    }
  }
}
