import * as THREE from 'three';
import { makeDust, glowSprite, roundedPlane, roundedRectShape, makeStudioEnv } from '../gfx.js';
import { eegSignal } from '../eeg.js';
import { smoothstep, lerp, easeInOut, easeOut, mulberry32, wobble, clamp, noise3 } from '../util.js';

const VIOLET = new THREE.Color(0.62, 0.45, 1.0);
const TEAL = new THREE.Color(0.2, 0.95, 0.8);
const BLUE = new THREE.Color(0.18, 0.55, 1.0);
const AMBER = new THREE.Color(1.0, 0.62, 0.18);

// One continuous recording split into segment textures so abutting tiles read as a single strip.
function makeSegmentTexture(index, count, hex, seed) {
  const c = document.createElement('canvas');
  c.width = 384; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#0a0716'; g.fillRect(0, 0, 384, 256);
  g.strokeStyle = hex; g.lineWidth = 3;
  for (let r = 0; r < 5; r++) {
    g.beginPath();
    for (let x = 0; x <= 384; x += 2) {
      const sec = (index * 384 + x) * 0.03 + seed * 11;
      const y = 32 + r * 48 + eegSignal(r + seed * 2, sec) * 13;
      if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function outlinePoints(w, h, r, n = 8) {
  const pts = roundedRectShape(w, h, r).getPoints(n);
  return pts.map((p) => new THREE.Vector3(p.x, p.y, 0));
}

const BARRIER_FS = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uCrack; uniform float uBreak; uniform float uTime; uniform vec3 uColor; uniform float uShow;
vec2 h2(vec2 p){ p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
float cracks(vec2 uv){
  vec2 p = uv * vec2(7.0, 4.0); vec2 ip = floor(p), fp = fract(p);
  float d1 = 8.0, d2 = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 o = h2(ip + g);
    vec2 r = g + o - fp; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return sqrt(d2) - sqrt(d1);
}
void main(){
  vec2 uv = vUv;
  float edge = smoothstep(0.03, 0.0, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
  float cr = cracks(uv);
  float reach = distance(uv, vec2(0.5, 0.45)) / 0.75;
  float live = smoothstep(uCrack, uCrack - 0.15, reach);
  float line = (1.0 - smoothstep(0.0, 0.05, cr)) * live * smoothstep(0.0, 0.1, uCrack);
  float flick = 0.7 + 0.3 * sin(uTime * 40.0 + uv.y * 20.0);
  vec3 col = uColor * (0.06 + 0.55 * edge) + vec3(1.0, 0.25, 0.3) * line * 1.6 * flick;
  float a = (0.10 + 0.5 * edge + line) * (1.0 - uBreak) * uShow;
  gl_FragColor = vec4(col, a);
}`;

export const RING_FS = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uFill; uniform float uGlitch; uniform float uTime; uniform float uFail; uniform float uAlpha;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  float ang = atan(p.x, p.y); // 0 at top, clockwise
  float t = (ang / 6.28318 + 0.5);
  float ringMask = smoothstep(0.80, 0.83, r) * (1.0 - smoothstep(0.92, 0.95, r));
  float filled = step(t, uFill);
  float track = ringMask * 0.22;
  float tick = step(0.5, fract(t * 40.0)) * smoothstep(0.96, 0.98, r) * (1.0 - smoothstep(1.0, 1.02, r)) * 0.5;
  vec3 good = vec3(0.35, 0.85, 1.0);
  vec3 bad = vec3(1.0, 0.25, 0.32);
  vec3 col = mix(good, bad, uFail);
  float jitter = (hash(vec2(floor(t * 60.0), floor(uTime * 30.0))) - 0.5) * uGlitch * 0.06;
  float m = ringMask * smoothstep(0.0, 0.01, uFill - t + jitter) * 0.9;
  float inner = (1.0 - smoothstep(0.0, 0.7, r)) * 0.06 * uFill;
  float tip = exp(-pow((t - uFill) * 90.0, 2.0)) * ringMask * 1.1;
  vec3 c = col * 0.8 * (m + tip + inner) + vec3(0.3, 0.45, 0.8) * track + vec3(0.5, 0.7, 1.0) * tick * 0.6;
  gl_FragColor = vec4(c, clamp(m + track + inner + tick + tip, 0.0, 1.0) * uAlpha);
}`;

export function createLeakage(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x03030a);
  scene.fog = new THREE.FogExp2(0x03030a, 0.04);
  const camera = new THREE.PerspectiveCamera(32, ctx.aspect, 0.1, 80);
  scene.environment = ctx.envDark;
  scene.environmentIntensity = 0.22;
  scene.add(new THREE.AmbientLight(0x4a5a9a, 0.5));
  const key = new THREE.SpotLight(0xc8c0ff, 80, 0, 0.8, 0.8, 1.6); key.position.set(0, 9, 4); key.target.position.set(0, 0, 0.5); scene.add(key, key.target);
  const warm = new THREE.PointLight(0xff8a3a, 0, 0, 1.8); warm.position.set(3.2, 3.2, 1.8); scene.add(warm);
  const cool = new THREE.PointLight(0x3a86ff, 0, 0, 1.8); cool.position.set(-3.0, 3.2, 1.8); scene.add(cool);

  // reflective table
  const table = new THREE.Mesh(new THREE.PlaneGeometry(40, 30), new THREE.MeshStandardMaterial({ color: 0x0b0d1c, roughness: 0.4, metalness: 0.8 }));
  table.rotation.x = -Math.PI / 2; scene.add(table);
  const gridTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
    g.strokeStyle = 'rgba(110,130,255,0.35)'; g.lineWidth = 2; g.strokeRect(1, 1, 510, 510);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(24, 18); return t;
  })();
  const gridPlane = new THREE.Mesh(new THREE.PlaneGeometry(24, 18), new THREE.MeshBasicMaterial({ map: gridTex, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false }));
  gridPlane.rotation.x = -Math.PI / 2; gridPlane.position.y = 0.002; scene.add(gridPlane);

  // ---- zones ----
  const mkZone = (cx, w, color) => {
    const g = new THREE.Group(); g.position.set(cx, 0.01, 1.5);
    const fill = new THREE.Mesh(roundedPlane(w, 3.3, 0.18), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false }));
    fill.rotation.x = -Math.PI / 2; g.add(fill);
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(outlinePoints(w, 3.3, 0.18)), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending }));
    line.rotation.x = -Math.PI / 2; g.add(line);
    scene.add(g);
    return { g, fill, line };
  };
  const trainZone = mkZone(-3.0, 4.9, BLUE), testZone = mkZone(3.2, 3.5, AMBER);

  // ---- the source strip, split into tiles ----
  const N = 10, TW = 1.2, TH = 0.8, STRIP_Z = -2.6;
  const trainIdx = [0, 1, 2, 4, 5, 7, 8], testIdx = [3, 6, 9];
  const trainSlot = [[-4.6, 0.85], [-3.5, 0.85], [-2.4, 0.85], [-1.3, 0.85], [-4.0, 2.15], [-2.9, 2.15], [-1.8, 2.15]];
  const testSlot = [[2.3, 0.85], [3.4, 0.85], [4.5, 0.85]];
  const stripTiles = [];
  for (let i = 0; i < N; i++) {
    const tex = makeSegmentTexture(i, N, '#a68cff', 1);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true });
    mat.color.setScalar(1.25);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(TW, TH), mat);
    mesh.rotation.x = -Math.PI / 2;
    const frame = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(outlinePoints(TW, TH, 0.07)), new THREE.LineBasicMaterial({ color: VIOLET.clone().multiplyScalar(2.0), transparent: true, opacity: 0, blending: THREE.AdditiveBlending }));
    mesh.add(frame);
    const halo = glowSprite(0x8a6cff, 2.2, 0.0); halo.position.z = -0.02; mesh.add(halo);
    scene.add(mesh);
    const isTest = testIdx.includes(i);
    const slot = isTest ? testSlot[testIdx.indexOf(i)] : trainSlot[trainIdx.indexOf(i)];
    stripTiles.push({ mesh, mat, frame, halo, isTest, slot, x0: (i - (N - 1) / 2) * TW, i });
  }
  // second patient (different colour) for the failure beat
  const newTiles = [0, 1].map((k) => {
    const tex = makeSegmentTexture(20 + k, N, '#3deccd', 7 + k);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0 });
    mat.color.setScalar(1.3);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(TW, TH), mat);
    mesh.rotation.x = -Math.PI / 2; mesh.visible = false;
    const frame = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(outlinePoints(TW, TH, 0.07)), new THREE.LineBasicMaterial({ color: TEAL.clone().multiplyScalar(2.0), transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending }));
    mesh.add(frame); scene.add(mesh);
    return { mesh, mat, frame, slot: [2.8 + k * 1.2, 2.15] };
  });

  // laser slicer
  const laser = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 2.2), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.95, 1).multiplyScalar(3), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  laser.position.set(0, 1.1, STRIP_Z); scene.add(laser);
  const laserGlow = glowSprite(0xc8a8ff, 2.6, 0.0); laserGlow.position.set(0, 0.1, STRIP_Z); scene.add(laserGlow);

  // barrier between train and test
  const barrierMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uCrack: { value: 0 }, uBreak: { value: 0 }, uTime: { value: 0 }, uShow: { value: 0 }, uColor: { value: new THREE.Color(0.3, 0.55, 1.0) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: BARRIER_FS,
  });
  const barrier = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.0), barrierMat);
  barrier.rotation.y = Math.PI / 2; barrier.position.set(0.4, 1.0, 1.5); scene.add(barrier);

  // leak threads (tubes with travelling pulses)
  const threadDefs = [[2, 3], [4, 3], [5, 6], [7, 6], [8, 9]];
  const posOf = (idx) => {
    const t = stripTiles[idx];
    return new THREE.Vector3(t.slot[0], 0.06, t.slot[1]);
  };
  const threadMats = [];
  const threads = threadDefs.map(([a, b], k) => {
    const A = posOf(a), B = posOf(b);
    const mid = A.clone().lerp(B, 0.5); mid.y = 1.6 + (k % 2) * 0.25;
    const curve = new THREE.QuadraticBezierCurve3(A.clone().setY(0.15), mid, B.clone().setY(0.15));
    const geo = new THREE.TubeGeometry(curve, 48, 0.014, 6, false);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uAmt: { value: 0 }, uRed: { value: 0 }, uOff: { value: k * 0.21 } },
      vertexShader: 'varying float vU; void main(){ vU = uv.x; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `precision highp float; varying float vU; uniform float uTime; uniform float uAmt; uniform float uRed; uniform float uOff;
        void main(){
          float p = fract(uTime * 0.55 + uOff); float d = abs(vU - p); d = min(d, 1.0 - d);
          float pulse = exp(-d * d * 260.0);
          vec3 col = mix(vec3(0.62, 0.45, 1.0), vec3(1.0, 0.25, 0.35), uRed);
          float grow = smoothstep(uAmt, uAmt - 0.1, vU);
          gl_FragColor = vec4(col * (0.55 + 2.4 * pulse), (0.5 + 0.5 * pulse) * grow);
        }`,
    });
    threadMats.push(m);
    const mesh = new THREE.Mesh(geo, m); scene.add(mesh);
    return mesh;
  });
  // failed searches from the new patient: short beams that die out
  const searchBeams = newTiles.map((nt, k) => {
    const A = new THREE.Vector3(nt.slot[0], 0.2, nt.slot[1]);
    const B = new THREE.Vector3(-2.0 - k * 1.2, 0.2, 1.4 + k * 0.4);
    const mid = A.clone().lerp(B, 0.5); mid.y = 1.4;
    const curve = new THREE.QuadraticBezierCurve3(A, mid, B);
    const geo = new THREE.TubeGeometry(curve, 48, 0.012, 6, false);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uReach: { value: 0 }, uFade: { value: 0 } },
      vertexShader: 'varying float vU; void main(){ vU = uv.x; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `precision highp float; varying float vU; uniform float uReach; uniform float uFade;
        void main(){ float a = smoothstep(uReach, uReach - 0.08, vU) * (1.0 - smoothstep(uReach - 0.5, uReach, vU) * 0.6) * (1.0 - uFade);
          gl_FragColor = vec4(vec3(0.3, 1.0, 0.85) * 1.5, a * 0.9); }`,
    });
    const mesh = new THREE.Mesh(geo, m); scene.add(mesh);
    return { mesh, m };
  });

  // accuracy ring above the barrier
  const ringMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uFill: { value: 0 }, uGlitch: { value: 0 }, uTime: { value: 0 }, uFail: { value: 0 }, uAlpha: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: RING_FS,
  });
  const ring = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), ringMat);
  ring.position.set(0.4, 2.35, -1.5); ring.rotation.set(-0.5, 0.35, 0); ring.scale.setScalar(0.85); scene.add(ring);

  // shards for the breaking barrier
  const SH = 80;
  const shardPos = new Float32Array(SH * 3);
  const shardGeo = new THREE.BufferGeometry(); shardGeo.setAttribute('position', new THREE.BufferAttribute(shardPos, 3));
  const shards = new THREE.Points(shardGeo, new THREE.PointsMaterial({ color: 0xff6a7c, size: 0.06, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
  shards.frustumCulled = false; scene.add(shards);
  const sr = mulberry32(17);
  const shardSeed = Array.from({ length: SH }, () => ({ p: new THREE.Vector3(0.4, 0.2 + sr() * 1.6, 1.5 + (sr() - 0.5) * 3.4), v: new THREE.Vector3((sr() - 0.5) * 2.5, sr() * 1.8 + 0.3, (sr() - 0.5) * 2.8) }));

  const dust = makeDust({ count: 450, radius: [1, 10], seed: 77, color: 0x9a8cff, size: 0.026, opacity: 0.35, drift: 0.12, center: [0, 2, 0], flat: 0.6 });
  scene.add(dust);

  // timeline
  const T = { slice0: 1.2, sliceDur: 1.5, route0: 3.0, routeDur: 1.6, stagger: 0.16, leak0: 5.6, crack0: 6.6, newP0: 8.0, fail0: 9.6, break0: 10.2 };

  const shot = {
    id: 'leak', scene, camera, clearColor: 0x03030a,
    update(lt) {
      dust.userData.update(lt, ctx.h);
      ringMat.uniforms.uTime.value = lt; barrierMat.uniforms.uTime.value = lt;

      // slice
      const sl = clamp((lt - T.slice0) / T.sliceDur);
      const laserX = lerp(-6.8, 6.8, sl);
      laser.position.x = laserX;
      laser.material.opacity = sl > 0 && sl < 1 ? 0.9 : 0;
      laserGlow.position.x = laserX; laserGlow.material.opacity = sl > 0 && sl < 1 ? 0.6 : 0;
      const stripIn = smoothstep(0.0, 1.0, lt);

      stripTiles.forEach((t, i) => {
        const slicedAt = (t.x0 + TW / 2 - (-6.8)) / 13.6; // fraction of laser sweep at which this tile's right edge is cut
        const cut = smoothstep(slicedAt * 1.0, slicedAt + 0.08, sl);
        const rt = clamp((lt - (T.route0 + i * T.stagger)) / T.routeDur);
        const e = easeInOut(rt);
        const A = new THREE.Vector3(t.x0 + cut * 0.07 * (i - 4.5), 0.05 + cut * 0.03, STRIP_Z);
        const B = new THREE.Vector3(t.slot[0], 0.06, t.slot[1]);
        const C = A.clone().lerp(B, 0.5); C.y += 1.6;
        const p = A.clone().multiplyScalar((1 - e) * (1 - e)).add(C.multiplyScalar(2 * (1 - e) * e)).add(B.multiplyScalar(e * e));
        t.mesh.position.copy(p);
        const s = lerp(1, 0.86, e);
        t.mesh.scale.setScalar(s);
        t.mesh.rotation.set(-Math.PI / 2 + Math.sin(Math.PI * e) * 0.35, 0, 0);
        t.mat.opacity = stripIn;
        t.frame.material.opacity = smoothstep(0.0, 1.0, cut) * 0.85;
        // after landing, the halo takes the zone colour tint pulse
        t.halo.material.opacity = 0.22 * smoothstep(0.7, 1.0, rt) * (0.7 + 0.3 * Math.sin(lt * 3 + i));
      });

      // zones light up as tiles arrive
      const arrive = smoothstep(T.route0 + 0.8, T.route0 + 3.2, lt);
      trainZone.fill.material.opacity = 0.07 * arrive; trainZone.line.material.opacity = 0.7 * arrive;
      testZone.fill.material.opacity = 0.07 * arrive; testZone.line.material.opacity = 0.7 * arrive;
      cool.intensity = 3 * arrive; warm.intensity = 3 * arrive;

      // leak: violet threads cross the barrier, the barrier cracks, gauge suspiciously hits full
      const leak = smoothstep(T.leak0, T.leak0 + 1.3, lt);
      const failK = smoothstep(T.fail0, T.fail0 + 0.5, lt);
      threadMats.forEach((m, k) => {
        m.uniforms.uTime.value = lt; m.uniforms.uAmt.value = clamp((leak * 1.15) - k * 0.05) * 1.1;
        m.uniforms.uRed.value = smoothstep(T.crack0, T.crack0 + 1.0, lt) * 0.55;
      });
      threads.forEach((th) => { th.visible = leak > 0.01; });
      barrierMat.uniforms.uCrack.value = smoothstep(T.crack0, T.crack0 + 1.8, lt) * 1.1;
      const brk = smoothstep(T.break0, T.break0 + 0.6, lt);
      barrierMat.uniforms.uBreak.value = brk;
      barrierMat.uniforms.uShow.value = smoothstep(T.route0 + 1.5, T.route0 + 3.0, lt);
      barrier.visible = brk < 0.99;
      ringMat.uniforms.uAlpha.value = smoothstep(T.leak0 - 0.4, T.leak0 + 0.6, lt) * (1 - smoothstep(T.break0 + 1.8, T.break0 + 2.6, lt));
      const fillUp = smoothstep(T.leak0, T.crack0 + 0.6, lt);
      const fall = easeInOut(smoothstep(T.fail0, T.fail0 + 0.9, lt));
      ringMat.uniforms.uFill.value = lerp(0.04, 0.995, easeInOut(fillUp)) * (1 - fall) + 0.42 * fall;
      ringMat.uniforms.uFail.value = Math.max(smoothstep(T.crack0, T.crack0 + 1.0, lt) * 0.35, fall);
      ringMat.uniforms.uGlitch.value = smoothstep(T.crack0, T.crack0 + 1, lt) * 0.8 + failK;

      // second patient arrives in the test zone, but nothing matches it
      newTiles.forEach((nt, k) => {
        const t0 = T.newP0 + k * 0.5;
        const u = clamp((lt - t0) / 1.0);
        nt.mesh.visible = lt > t0;
        const e2 = easeOut(u);
        nt.mesh.position.set(nt.slot[0], lerp(3.0, 0.07, e2), nt.slot[1]);
        nt.mat.opacity = smoothstep(0, 0.4, u);
        nt.frame.material.opacity = 0.9 * smoothstep(0.3, 1, u);
        nt.mesh.rotation.set(-Math.PI / 2 + (1 - e2) * 0.6, 0, 0);
      });
      searchBeams.forEach((sb, k) => {
        const t0 = T.newP0 + 1.4 + k * 0.4;
        sb.m.uniforms.uReach.value = clamp((lt - t0) / 1.0) * 0.85;
        sb.m.uniforms.uFade.value = smoothstep(t0 + 1.0, t0 + 1.5, lt);
        sb.mesh.visible = lt > t0 && lt < t0 + 1.6;
      });
      // fail flash on the leaked threads: they go out one by one
      threads.forEach((th, k) => { th.visible = leak > 0.01 && lt < T.break0 + 0.1 + k * 0.08; });

      // shards
      const sT = lt - T.break0;
      shards.visible = sT > 0 && sT < 2.0;
      if (shards.visible) {
        for (let k = 0; k < SH; k++) {
          const s = shardSeed[k];
          shardPos[k * 3] = s.p.x + s.v.x * sT; shardPos[k * 3 + 1] = Math.max(0.02, s.p.y + s.v.y * sT - 2.2 * sT * sT); shardPos[k * 3 + 2] = s.p.z + s.v.z * sT;
        }
        shardGeo.attributes.position.needsUpdate = true;
        shards.material.opacity = 0.9 * (1 - sT / 2.0);
      }

      // camera: low and close on the strip for the slice, then rise and angle across both zones
      const a1 = easeInOut(smoothstep(0.8, 3.6, lt));
      const a2 = easeInOut(smoothstep(3.0, 7.0, lt));
      const drift = smoothstep(7, 13, lt);
      const pos = new THREE.Vector3(lerp(-2.0, -4.6, a2) + drift * 1.2, lerp(2.5, 7.4, a2), lerp(4.6, 10.4, a2));
      pos.x += wobble(lt * 0.25, 3) * 0.04;
      const look = new THREE.Vector3(lerp(0.0, 0.5, a2), lerp(0.2, 0.4, a2), lerp(-2.4, 0.9, a2));
      camera.position.copy(pos);
      camera.lookAt(look);
      camera.fov = lerp(30, 36, a2);
      camera.updateProjectionMatrix();
    },
    fx: (lt) => {
      const g1 = smoothstep(T.crack0, T.crack0 + 1.2, lt) * 0.22;
      const spike = smoothstep(T.fail0 - 0.05, T.fail0 + 0.1, lt) * (1 - smoothstep(T.fail0 + 0.1, T.fail0 + 1.2, lt)) * 0.9;
      const brk = smoothstep(T.break0 - 0.05, T.break0 + 0.05, lt) * (1 - smoothstep(T.break0 + 0.1, T.break0 + 0.9, lt));
      return { bloom: 0.75, bloomRadius: 0.65, bloomThreshold: 0.55, vignette: 0.52, glitch: Math.min(1, g1 + spike + brk * 0.8), ca: 0.003 + 0.004 * spike, flash: 0.0 };
    },
  };
  return shot;
}
