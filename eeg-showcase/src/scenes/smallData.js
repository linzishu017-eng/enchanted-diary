import * as THREE from 'three';
import { makeDust, glowSprite, roundedPlane } from '../gfx.js';
import { eegSignal, PAL } from '../eeg.js';
import { smoothstep, lerp, easeInOut, easeOut, mulberry32, wobble, clamp, noise3 } from '../util.js';

export const CLS_BLUE = new THREE.Color(0.18, 0.55, 1.0);
export const CLS_AMBER = new THREE.Color(1.0, 0.62, 0.18);

// training samples in decision-plane coordinates (x, z) with class +1 (blue) / -1 (amber)
const TRAIN = [
  [-2.3, -0.9, 1], [-1.8, 0.4, 1], [-2.5, 1.1, 1], [-1.0, -1.2, 1], [-0.9, 0.9, 1], [0.5, 0.15, 1],
  [2.2, -0.7, -1], [1.6, 0.6, -1], [2.6, 1.0, -1], [1.0, -1.1, -1], [0.8, 1.3, -1], [-0.45, -0.45, -1],
];
// held-out samples: [x, z, trueClass]. The first two sit beside an outlier, so an over-fitted model gets them wrong.
const TEST = [
  [0.78, 0.45, -1], [-0.8, -0.1, 1], [-1.6, -0.3, 1],
];

function makeTileTexture(cls, seed) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 160;
  const g = c.getContext('2d');
  const col = cls > 0 ? '#58b8ff' : '#ffb25a';
  const bg = cls > 0 ? '#06101f' : '#1a0f06';
  g.fillStyle = bg; g.fillRect(0, 0, 256, 160);
  const grd = g.createLinearGradient(0, 0, 0, 160);
  grd.addColorStop(0, cls > 0 ? 'rgba(60,140,255,0.18)' : 'rgba(255,150,60,0.18)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 256, 160);
  g.strokeStyle = col; g.lineWidth = 2.4;
  for (let r = 0; r < 4; r++) {
    g.beginPath();
    for (let x = 0; x <= 256; x += 2) {
      const y = 28 + r * 34 + eegSignal(r + seed * 3, x * 0.045 + seed * 5.1) * 9;
      if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
  g.lineWidth = 5; g.strokeStyle = col;
  g.beginPath(); g.roundRect(3, 3, 250, 154, 18); g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function makeHaloTexture(hex) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 192;
  const g = c.getContext('2d');
  g.filter = 'blur(22px)';
  g.fillStyle = hex;
  g.beginPath(); g.roundRect(70, 56, 116, 80, 20); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const HALO_BLUE = () => makeHaloTexture('#2f7dff');
const HALO_AMBER = () => makeHaloTexture('#ff962e');

const PLANE_FS = /* glsl */ `
precision highp float;
varying vec2 vP;
uniform vec3 uPts[12]; uniform float uAppear[12];
uniform float uSigma; uniform float uWarp; uniform float uTime; uniform float uReveal; uniform float uFlicker;
uniform vec3 uBlue; uniform vec3 uAmber;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
void main(){
  vec2 q = vP;
  vec2 w = vec2(vnoise(q * 2.3 + uTime * 0.2), vnoise(q * 2.3 + 17.0 - uTime * 0.2)) - 0.5;
  vec2 qq = q + w * uWarp;
  float ks = 0.0, fs = 0.0;
  for (int i = 0; i < 12; i++) {
    vec2 d = qq - uPts[i].xy;
    float k = exp(-dot(d, d) / (2.0 * uSigma * uSigma)) * uAppear[i];
    ks += k; fs += k * uPts[i].z;
  }
  float f = fs / (ks + 1e-4);
  float conf = 1.0 - exp(-ks * 2.2);
  vec3 col = mix(uAmber, uBlue, smoothstep(-0.1, 0.1, f));
  float region = conf * 0.17;
  float aa = max(fwidth(f), 1e-4);
  float line = (1.0 - smoothstep(0.0, 2.0 * aa, abs(f))) * smoothstep(0.10, 0.35, conf);
  float halo = exp(-abs(f) / (aa * 9.0)) * smoothstep(0.10, 0.35, conf) * 0.18;
  float edge = line + halo;
  float grid = max(smoothstep(0.03, 0.0, abs(fract(q.x * 1.0) - 0.5) - 0.47), smoothstep(0.03, 0.0, abs(fract(q.y * 1.0) - 0.5) - 0.47));
  vec3 base = vec3(0.012, 0.03, 0.07) + vec3(0.03, 0.08, 0.16) * grid * 0.8;
  vec3 c = base + col * region + vec3(0.8, 0.93, 1.0) * edge;
  float fall = smoothstep(4.6, 2.4, length(q * vec2(0.8, 1.15)));
  float flick = 1.0 + uFlicker * (vnoise(q * 1.8 + uTime * 6.0) - 0.5) * 0.9;
  gl_FragColor = vec4(c * fall * uReveal * flick, 1.0);
}`;

export function createSmallData(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x01040a);
  scene.fog = new THREE.FogExp2(0x01040a, 0.035);
  const camera = new THREE.PerspectiveCamera(32, ctx.aspect, 0.1, 80);
  scene.add(new THREE.AmbientLight(0x4a6fa8, 0.6));

  // ---- the dataset board: a huge grid of empty slots, only a few filled ----
  const COLS = 12, ROWS = 6, SX = 0.78, SY = 0.52;
  const board = new THREE.Group(); board.position.set(0, 1.7, -3.6); scene.add(board);
  const ghostMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uAmt: { value: 1 }, uCell: { value: new THREE.Vector2(SX, SY) }, uSize: { value: new THREE.Vector2(0.62, 0.40) } },
    vertexShader: 'varying vec2 vW; void main(){ vW = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `precision highp float; varying vec2 vW; uniform float uTime; uniform float uAmt; uniform vec2 uCell; uniform vec2 uSize;
      float sdRR(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        vec2 id = floor(vW / uCell + 0.5);
        vec2 p = vW - id * uCell;
        float d = sdRR(p, uSize * 0.5, 0.06);
        float line = smoothstep(0.012, 0.0, abs(d));
        float shimmer = 0.5 + 0.5 * sin(uTime * 1.2 + h(id) * 30.0);
        float fade = smoothstep(7.0, 2.5, length(vW * vec2(0.55, 1.1)));
        vec3 col = vec3(0.25, 0.5, 0.95) * (line * (0.35 + 0.35 * shimmer) + smoothstep(0.0, -0.1, d) * 0.018);
        gl_FragColor = vec4(col * fade * uAmt, 1.0);
      }`,
  });
  const ghost = new THREE.Mesh(new THREE.PlaneGeometry(16, 7), ghostMat);
  board.add(ghost);

  // pick filled slots for the 12 training samples (deliberately few, scattered)
  const slotPick = [[2, 3], [4, 2], [5, 4], [6, 1], [7, 3], [3, 0], [8, 2], [9, 4], [5, 0], [10, 1], [1, 4], [6, 5]];
  const haloBlue = HALO_BLUE(), haloAmber = HALO_AMBER();
  const tiles = TRAIN.map((t, i) => {
    const slot = slotPick[i];
    const col = new THREE.Vector3((slot[0] - (COLS - 1) / 2) * SX, (slot[1] - (ROWS - 1) / 2) * SY, 0.02);
    const tex = makeTileTexture(t[2], i);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: true });
    mat.color.setScalar(1.2);
    const mesh = new THREE.Mesh(roundedPlane(0.62, 0.40, 0.05), mat);
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 0.93), new THREE.MeshBasicMaterial({ map: t[2] > 0 ? haloBlue : haloAmber, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.position.z = -0.01; mesh.add(glow);
    scene.add(mesh);
    return { mesh, glow, mat, home: board.localToWorld(col.clone()), cls: t[2], target: new THREE.Vector3(t[0], 0.02, t[1]), i };
  });

  // ---- decision plane ----
  const planeMat = new THREE.ShaderMaterial({
    uniforms: {
      uPts: { value: TRAIN.map((t) => new THREE.Vector3(t[0], t[1], t[2])) },
      uAppear: { value: new Array(12).fill(0) },
      uSigma: { value: 1.6 }, uWarp: { value: 0 }, uTime: { value: 0 }, uReveal: { value: 0 }, uFlicker: { value: 0 },
      uBlue: { value: CLS_BLUE }, uAmber: { value: CLS_AMBER },
    },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: PLANE_FS,
    extensions: { derivatives: true },
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(14, 10), planeMat);
  plane.rotation.x = -Math.PI / 2; scene.add(plane);
  // rim light around the plane edge
  const rim = new THREE.Mesh(new THREE.RingGeometry(4.2, 4.24, 96), new THREE.MeshBasicMaterial({ color: 0x3c88ff, transparent: true, opacity: 0.0, side: THREE.DoubleSide }));
  rim.rotation.x = -Math.PI / 2; rim.position.y = 0.005; rim.scale.set(1.0, 0.7, 1); scene.add(rim);

  // markers on the plane
  const dots = TRAIN.map((t, i) => {
    const col = t[2] > 0 ? CLS_BLUE : CLS_AMBER;
    const g = new THREE.Group();
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 14), new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(2.2) }));
    s.position.y = 0.1; g.add(s);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.2, 8, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false }));
    beam.position.y = 0.6; g.add(beam);
    const halo = glowSprite(col.getHex(), 0.9, 0.5); halo.position.y = 0.12; g.add(halo);
    g.position.set(t[0], 0, t[1]); g.visible = false;
    scene.add(g);
    return { g, s, beam, halo };
  });
  // test samples
  const tests = TEST.map((t, i) => {
    const col = t[2] > 0 ? CLS_BLUE : CLS_AMBER;
    const g = new THREE.Group();
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.12, 24, 16), new THREE.MeshBasicMaterial({ color: 0xeaf6ff }));
    g.add(s);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.014, 8, 40), new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(2) }));
    ring.rotation.x = Math.PI / 2; g.add(ring);
    const pulse = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.27, 48), new THREE.MeshBasicMaterial({ color: 0xff2440, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    pulse.rotation.x = -Math.PI / 2; pulse.position.y = 0.012; g.add(pulse);
    const halo = glowSprite(0xff3b55, 1.8, 0.0); g.add(halo);
    g.visible = false; scene.add(g);
    return { g, s, ring, pulse, halo, t };
  });
  // shards for misclassified samples (analytic particles)
  const shardGeo = new THREE.BufferGeometry();
  const SH = 40;
  const shardPos = new Float32Array(SH * 3);
  shardGeo.setAttribute('position', new THREE.BufferAttribute(shardPos, 3));
  const shards = new THREE.Points(shardGeo, new THREE.PointsMaterial({ color: 0xff506a, size: 0.05, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
  shards.frustumCulled = false; scene.add(shards);
  const srnd = mulberry32(5);
  const shardDir = Array.from({ length: SH }, () => new THREE.Vector3(srnd() - 0.5, srnd() * 1.1 + 0.3, srnd() - 0.5).normalize().multiplyScalar(0.6 + srnd() * 1.1));

  // accuracy bars: train (blue) climbs to full, test (amber) collapses
  const barGroup = new THREE.Group(); barGroup.position.set(3.7, 0, -2.6); scene.add(barGroup);
  const mkBar = (x, color) => {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.4, 0.22), new THREE.MeshBasicMaterial({ color: 0x1a2c4a, transparent: true, opacity: 0.35 }));
    frame.position.set(x, 1.2, 0);
    const fill = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1, 0.15), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.8) }));
    barGroup.add(frame, fill);
    return fill;
  };
  const barTrain = mkBar(-0.3, 0x3a96ff), barTest = mkBar(0.3, 0xffa23a);
  const barCrack = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.03, 0.3), new THREE.MeshBasicMaterial({ color: 0xff3b55, transparent: true, opacity: 0 }));
  barGroup.add(barCrack);

  const dust = makeDust({ count: 500, radius: [1, 11], seed: 61, color: 0x7fc4ff, size: 0.026, opacity: 0.4, drift: 0.12, center: [0, 2, 0], flat: 0.55 });
  scene.add(dust);

  const T = {
    fly0: 3.5, flyDur: 1.8, flyStagger: 0.14,
    smooth: 6.2, over0: 6.8, over1: 9.2, test0: 9.6,
  };

  const shot = {
    id: 'small', scene, camera, clearColor: 0x01040a,
    update(lt) {
      dust.userData.update(lt, ctx.h);
      if (window.__dbg && window.__dbg.notiles) tiles.forEach((tl) => { tl.mesh.visible = false; });
      ghostMat.uniforms.uTime.value = lt;
      ghostMat.uniforms.uAmt.value = 1.0 * smoothstep(0.0, 1.0, lt) * (1 - smoothstep(T.fly0 + 1.0, T.fly0 + 2.8, lt) * 0.85);

      // tiles: hover on the board, then arc down onto the plane and become points
      tiles.forEach((tl, i) => {
        const hover = Math.sin(lt * 1.3 + i * 1.7) * 0.012;
        const u = clamp((lt - (T.fly0 + i * T.flyStagger)) / T.flyDur);
        const e = easeInOut(u);
        const A = tl.home.clone(); A.y += hover; A.z += 0.012;
        const B = tl.target.clone();
        const C = A.clone().lerp(B, 0.5); C.y += 2.6; C.z += 1.6;
        const p = A.clone().multiplyScalar((1 - e) * (1 - e)).add(C.clone().multiplyScalar(2 * (1 - e) * e)).add(B.clone().multiplyScalar(e * e));
        tl.mesh.position.copy(p);
        // face camera-ish while on the board, lie flat when landing
        tl.mesh.rotation.set(-Math.PI / 2 * smoothstep(0.55, 1.0, u), 0, 0);
        const sc = lerp(1, 0.18, smoothstep(0.62, 1.0, u));
        tl.mesh.scale.setScalar(sc);
        tl.mat.opacity = (1 - smoothstep(0.92, 1.0, u)) * smoothstep(0.0, 0.9, lt);
        tl.glow.material.opacity = 0.55 * (1 - smoothstep(0.7, 1.0, u));
        tl.mesh.visible = tl.mat.opacity > 0.01 && !(window.__dbg && window.__dbg.notiles);
        // point marker on the plane
        const d = dots[i];
        const land = smoothstep(0.86, 1.0, u);
        d.g.visible = land > 0.01;
        d.s.scale.setScalar(land);
        d.beam.material.opacity = 0.5 * land * (0.6 + 0.4 * Math.sin(lt * 3 + i));
        d.halo.material.opacity = 0.5 * land;
        planeMat.uniforms.uAppear.value[i] = land;
      });
      planeMat.uniforms.uReveal.value = smoothstep(T.fly0 + 0.4, T.fly0 + 2.2, lt);
      planeMat.uniforms.uTime.value = lt;
      rim.material.opacity = 0.45 * planeMat.uniforms.uReveal.value;

      // model learns: smooth boundary first, then it contorts to memorise every sample
      const overK = easeInOut(smoothstep(T.over0, T.over1, lt));
      planeMat.uniforms.uSigma.value = lerp(1.55, 0.34, overK);
      planeMat.uniforms.uWarp.value = lerp(0.0, 1.3, overK) * (0.85 + 0.15 * Math.sin(lt * 2));
      planeMat.uniforms.uFlicker.value = smoothstep(T.over0 + 0.8, T.over1, lt) * 0.35;

      // test samples fall in, one after another
      let correct = 0, wrongK = 0;
      tests.forEach((tt, i) => {
        const t0 = T.test0 + i * 0.55;
        const u = clamp((lt - t0) / 0.9);
        const fall = easeOut(u);
        tt.g.visible = lt > t0;
        tt.g.position.set(tt.t[0], lerp(3.4, 0.14, fall), tt.t[1]);
        const wrong = i < 2;
        const landed = smoothstep(0.92, 1.0, u);
        tt.pulse.material.opacity = wrong ? landed * Math.max(0, 1.0 - 0.7 * smoothstep(0, 1.6, lt - t0 - 0.9)) : 0;
        tt.pulse.scale.setScalar(1 + Math.max(0, lt - t0 - 0.9) * 5.0 * landed);
        tt.halo.material.opacity = wrong ? landed * 0.9 : 0;
        tt.s.material.color.set(wrong && landed > 0.5 ? 0xff5870 : 0xeaf6ff);
        tt.ring.rotation.z = lt * 2;
        if (wrong) wrongK = Math.max(wrongK, landed);
      });
      // shards burst from the first miss
      const sT = lt - (T.test0 + 0.9);
      shards.visible = sT > 0 && sT < 1.6;
      if (shards.visible) {
        const o = new THREE.Vector3(TEST[0][0], 0.15, TEST[0][1]);
        for (let k = 0; k < SH; k++) {
          const d = shardDir[k];
          shardPos[k * 3] = o.x + d.x * sT; shardPos[k * 3 + 1] = o.y + d.y * sT - 1.6 * sT * sT; shardPos[k * 3 + 2] = o.z + d.z * sT;
        }
        shardGeo.attributes.position.needsUpdate = true;
        shards.material.opacity = 0.9 * (1 - sT / 1.6);
      }

      // accuracy bars
      const barVis = smoothstep(T.smooth, T.smooth + 0.8, lt);
      barGroup.visible = false;
      const trainH = lerp(0.35, 1.0, smoothstep(T.smooth, T.over1, lt));
      const testBase = lerp(0.35, 0.78, smoothstep(T.smooth, T.over0 + 0.4, lt));
      const testH = lerp(testBase, 0.24, easeInOut(smoothstep(T.test0 + 0.9, T.test0 + 2.2, lt)));
      barTrain.scale.y = trainH * 2.35; barTrain.position.y = trainH * 1.175;
      barTest.scale.y = testH * 2.35; barTest.position.y = testH * 1.175;
      barCrack.position.set(0.3, testH * 2.35 + 0.06, 0);
      barCrack.material.opacity = smoothstep(T.test0 + 1.0, T.test0 + 1.4, lt) * 0.9;
      barGroup.scale.setScalar(barVis);

      // camera: pull back from the board, then tilt down to watch the plane
      const a = easeInOut(smoothstep(0.0, 3.8, lt));
      const b = easeInOut(smoothstep(T.fly0 + 0.3, T.fly0 + 3.2, lt));
      const c = easeInOut(smoothstep(8.2, 12.5, lt));
      const posA = new THREE.Vector3(lerp(0.0, 0.3, a), lerp(1.5, 2.3, a), lerp(3.4, 8.2, a));
      const posB = new THREE.Vector3(lerp(1.7, -2.0, smoothstep(5, 11.5, lt)), lerp(5.4, 4.4, c), lerp(6.5, 5.8, c));
      const pos = posA.clone().lerp(posB, b);
      const lookA = new THREE.Vector3(0, lerp(1.5, 1.7, a), -3.6);
      const lookB = new THREE.Vector3(lerp(0.0, 0.9, smoothstep(8, 12, lt)), 0.2, 0.0);
      camera.position.copy(pos).add(new THREE.Vector3(wobble(lt * 0.3, 1) * 0.02, wobble(lt * 0.3, 2) * 0.015, 0));
      camera.lookAt(lookA.clone().lerp(lookB, b));
      camera.fov = lerp(30, 36, b);
      camera.updateProjectionMatrix();
    },
    fx: (lt) => ({ bloom: 0.7, bloomRadius: 0.65, bloomThreshold: 0.55, vignette: 0.5, glitch: 0.55 * (smoothstep(T.test0 + 0.85, T.test0 + 1.0, lt) * (1 - smoothstep(T.test0 + 1.0, T.test0 + 1.5, lt))) + 0.0 }),
  };
  return shot;
}
