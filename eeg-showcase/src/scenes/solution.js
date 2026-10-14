import * as THREE from 'three';
import { makeDust, glowSprite, roundedPlane, roundedRectShape, roundedBox } from '../gfx.js';
import { eegSignal } from '../eeg.js';
import { RING_FS } from './leakage.js';
import { smoothstep, lerp, easeInOut, easeOut, mulberry32, wobble, clamp, pulse } from '../util.js';

const HUES = ['#3d8bff', '#22c7b8', '#6c7bff', '#9a6bff', '#2bb6ff', '#2fd18a', '#ff6f9b', '#f2b43a', '#ff8a4c', '#8ad04a'];
const P = 10, SEG = 6;

function segTexture(hex, seed, k) {
  const c = document.createElement('canvas');
  c.width = 320; c.height = 200;
  const g = c.getContext('2d');
  g.fillStyle = '#071226'; g.fillRect(0, 0, 320, 200);
  g.strokeStyle = hex; g.lineWidth = 3.2;
  for (let r = 0; r < 4; r++) {
    g.beginPath();
    for (let x = 0; x <= 320; x += 2) {
      const y = 28 + r * 46 + eegSignal(r + seed * 3, x * 0.04 + k * 3.7 + seed * 5) * 11;
      if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
  g.strokeStyle = hex; g.lineWidth = 8; g.strokeRect(4, 4, 312, 192);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function outline(w, h, r) {
  return roundedRectShape(w, h, r).getPoints(8).map((p) => new THREE.Vector3(p.x, p.y, 0));
}

export function createSolution(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8fa6c4);
  scene.fog = new THREE.Fog(0x8fa6c4, 26, 60);
  scene.environment = ctx.envBright;
  scene.environmentIntensity = 0.35;
  const camera = new THREE.PerspectiveCamera(32, ctx.aspect, 0.1, 80);

  scene.add(new THREE.HemisphereLight(0xe8f0ff, 0x8aa0c0, 0.55));
  const sun = new THREE.DirectionalLight(0xffffff, 1.0);
  sun.position.set(-5, 9, 6); scene.add(sun);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 40), new THREE.MeshStandardMaterial({ color: 0xcfdbea, roughness: 0.55, metalness: 0.0, envMapIntensity: 0.25 }));
  floor.rotation.x = -Math.PI / 2; scene.add(floor);
  // subtle floor grid
  const gc = document.createElement('canvas'); gc.width = gc.height = 256; const gg = gc.getContext('2d');
  gg.strokeStyle = 'rgba(70,110,170,0.35)'; gg.lineWidth = 2; gg.strokeRect(0, 0, 256, 256);
  const gt = new THREE.CanvasTexture(gc); gt.wrapS = gt.wrapT = THREE.RepeatWrapping; gt.repeat.set(30, 20);
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(30, 20), new THREE.MeshBasicMaterial({ map: gt, transparent: true, opacity: 0.12, depthWrite: false }));
  grid.rotation.x = -Math.PI / 2; grid.position.y = 0.002; scene.add(grid);

  // pads: train (back, blue) and test (front-right, amber)
  const mkPad = (w, d, color, x, z) => {
    const g = new THREE.Group(); g.position.set(x, 0.01, z);
    const fill = new THREE.Mesh(roundedPlane(w, d, 0.3), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false }));
    fill.rotation.x = -Math.PI / 2; g.add(fill);
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(outline(w, d, 0.3)), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0 }));
    line.rotation.x = -Math.PI / 2; g.add(line);
    scene.add(g);
    return { g, fill, line };
  };
  const trainPad = mkPad(12.6, 2.5, 0x2f7dff, 0, -1.0), testPad = mkPad(4.2, 2.3, 0xff9a2e, 3.3, 3.0);
  // low glass rail dividing the two zones
  const railMat = new THREE.MeshStandardMaterial({ color: 0xbcd4ff, roughness: 0.1, transparent: true, opacity: 0.0 });
  const rail = new THREE.Mesh(new THREE.BoxGeometry(13.4, 0.34, 0.04), railMat); rail.position.set(0, 0.17, 1.35); scene.add(rail);
  const railLine = new THREE.Mesh(new THREE.BoxGeometry(13.4, 0.012, 0.05), new THREE.MeshBasicMaterial({ color: 0x4f8dff, transparent: true, opacity: 0 })); railLine.position.set(0, 0.345, 1.35); scene.add(railLine);

  // ---- patient capsules ----
  const W = 0.92, H = 1.55, D = 0.92, SP = 1.14;
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xdfeaff, roughness: 0.05, metalness: 0.0, transparent: true, opacity: 0.07, depthWrite: false, envMapIntensity: 0.9 });
  const capGeo = roundedBox(W, H, D, 0.14);
  capGeo.translate(0, H / 2, 0);
  const edgeGeo = new THREE.EdgesGeometry(capGeo, 25);
  const caps = [];
  for (let i = 0; i < P; i++) {
    const hex = HUES[i];
    const col = new THREE.Color(hex);
    const g = new THREE.Group();
    const glass = new THREE.Mesh(capGeo, glassMat); glass.renderOrder = 3; g.add(glass);
    const edges = new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.9 })); g.add(edges);
    const baseP = new THREE.Mesh(roundedPlane(W * 0.98, D * 0.98, 0.14), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85 }));
    baseP.rotation.x = -Math.PI / 2; baseP.position.y = 0.012; g.add(baseP);
    const tiles = [];
    for (let k = 0; k < SEG; k++) {
      const tex = segTexture(hex, i, k);
      const tm = new THREE.MeshBasicMaterial({ map: tex });
      tm.color.setScalar(1.15);
      const tile = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.72, D * 0.50), tm);
      tile.rotation.x = -Math.PI / 2;
      tile.position.set(0, 0.22 + k * 0.215, 0);
      g.add(tile);
      const slab = new THREE.Mesh(new THREE.BoxGeometry(W * 0.72, 0.03, D * 0.50), new THREE.MeshStandardMaterial({ color: 0x0d1a33, roughness: 0.4 }));
      slab.position.set(0, 0.22 + k * 0.215 - 0.017, 0); g.add(slab);
      tiles.push(tile);
    }
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.1, 0), new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(1.5) }));
    gem.position.y = H + 0.28; g.add(gem);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7), new THREE.MeshBasicMaterial({ map: ctx.blobTex, color: 0x20304d, transparent: true, opacity: 0.35, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.006; scene.add(shadow);
    const ripple = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.56, 48), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    ripple.rotation.x = -Math.PI / 2; ripple.position.y = 0.02; scene.add(ripple);
    scene.add(g);
    const home = new THREE.Vector3((i - (P - 1) / 2) * SP, 0, -1.2);
    caps.push({ g, glass, edges, tiles, gem, shadow, ripple, col, home, fold: Math.floor(i / 2), slot: i % 2 });
  }
  const testSlots = [new THREE.Vector3(2.4, 0, 3.0), new THREE.Vector3(4.2, 0, 3.0)];

  // ---- the deep-learning model on a dark panel at the back ----
  const panel = new THREE.Mesh(roundedPlane(12.8, 3.5, 0.35), new THREE.MeshStandardMaterial({ color: 0x0b1530, roughness: 0.5, metalness: 0.3 }));
  panel.position.set(0, 3.9, -5.4); scene.add(panel);
  const panelEdge = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(outline(12.8, 3.5, 0.35)), new THREE.LineBasicMaterial({ color: 0x4f8dff, transparent: true, opacity: 0.9 }));
  panelEdge.position.set(0, 3.9, -5.39); scene.add(panelEdge);
  const layers = [5, 8, 8, 3];
  const LX = [-5.3, -3.7, -2.1, -0.5];
  const nodePos = layers.map((n, li) => Array.from({ length: n }, (_, k) => new THREE.Vector3(LX[li], 3.9 + (k - (n - 1) / 2) * (li === 3 ? 0.9 : 0.34), -5.3)));
  const nodeMat = [];
  const nodes = [];
  nodePos.forEach((layer, li) => layer.forEach((p, k) => {
    const out = li === 3;
    const c = out ? ['#3d8bff', '#22c7b8', '#9a6bff'][k] : '#7fb6ff';
    const m = new THREE.Mesh(new THREE.SphereGeometry(out ? 0.17 : 0.085, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(1.4) }));
    m.position.copy(p); scene.add(m); nodes.push({ m, li, k });
  }));
  // connections with travelling pulses
  const cv = [], ca = [], cl = [], co = [];
  const crnd = mulberry32(3);
  for (let li = 0; li < 3; li++) for (const a of nodePos[li]) for (const b of nodePos[li + 1]) {
    const seg = 10;
    const off = crnd();
    for (let s = 0; s < seg; s++) {
      const p0 = a.clone().lerp(b, s / seg), p1 = a.clone().lerp(b, (s + 1) / seg);
      cv.push(p0.x, p0.y, p0.z + 0.01, p1.x, p1.y, p1.z + 0.01);
      ca.push(s / seg, (s + 1) / seg); cl.push(li, li); co.push(off, off);
    }
  }
  const cgeo = new THREE.BufferGeometry();
  cgeo.setAttribute('position', new THREE.Float32BufferAttribute(cv, 3));
  cgeo.setAttribute('aT', new THREE.Float32BufferAttribute(ca, 1));
  cgeo.setAttribute('aL', new THREE.Float32BufferAttribute(cl, 1));
  cgeo.setAttribute('aO', new THREE.Float32BufferAttribute(co, 1));
  const connMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uAct: { value: 0 } },
    vertexShader: 'attribute float aT; attribute float aL; attribute float aO; varying float vT; varying float vL; varying float vO; void main(){ vT=aT; vL=aL; vO=aO; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `precision highp float; varying float vT; varying float vL; varying float vO; uniform float uTime; uniform float uAct;
      void main(){
        float ph = fract(uTime * 0.9 - vL * 0.3 + vO * 0.35);
        float d = abs(vT - ph); d = min(d, 1.0 - d);
        float pulse = exp(-d * d * 120.0);
        gl_FragColor = vec4(vec3(0.3, 0.6, 1.0) * (0.35 + 2.2 * pulse * uAct), 0.12 + 0.55 * pulse * uAct);
      }`,
  });
  const conns = new THREE.LineSegments(cgeo, connMat); conns.frustumCulled = false; scene.add(conns);

  // beams from capsules into the model (train) and out to the test pad (evaluation)
  const beams = caps.map((c, i) => {
    const A = new THREE.Vector3(c.home.x, H + 0.5, c.home.z);
    const B = new THREE.Vector3(LX[0] + (i - 4.5) * 0.02, 3.9 + (i - 4.5) * 0.07, -5.2);
    const mid = A.clone().lerp(B, 0.5); mid.y += 1.2;
    const curve = new THREE.QuadraticBezierCurve3(A, mid, B);
    const geo = new THREE.TubeGeometry(curve, 36, 0.012, 5, false);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uAmt: { value: 0 }, uCol: { value: c.col.clone() }, uOff: { value: i * 0.13 } },
      vertexShader: 'varying float vU; void main(){ vU = uv.x; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `precision highp float; varying float vU; uniform float uTime; uniform float uAmt; uniform vec3 uCol; uniform float uOff;
        void main(){ float p = fract(uTime * 0.7 + uOff); float d = abs(vU - p); d = min(d, 1.0 - d);
          float pulse = exp(-d * d * 180.0);
          gl_FragColor = vec4(uCol * (0.75 + 1.6 * pulse), (0.28 + 0.7 * pulse) * uAmt); }`,
    });
    const mesh = new THREE.Mesh(geo, m); mesh.frustumCulled = false; scene.add(mesh);
    return { mesh, m };
  });

  // two calm gauges: training and held-out subjects agree
  const mkRing = () => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uFill: { value: 0 }, uGlitch: { value: 0 }, uTime: { value: 0 }, uFail: { value: 0 }, uAlpha: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: RING_FS,
  });
  const ringA = mkRing(), ringB = mkRing();
  const ringMeshes = [ringA, ringB].map((m, i) => { const r = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.75), m); r.position.set(2.7 + i * 2.2, 4.1, -5.2); scene.add(r); return r; });
  const dotsRow = Array.from({ length: 5 }, (_, i) => {
    const d = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), new THREE.MeshBasicMaterial({ color: 0x9db6d8 }));
    d.position.set(2.7 + (i - 2) * 0.45 + 1.1, 3.0, -5.2); scene.add(d); return d;
  });

  const dust = makeDust({ count: 300, radius: [2, 12], seed: 44, color: 0x6a9cff, size: 0.02, opacity: 0.25, drift: 0.1, center: [0, 3, -1], flat: 0.5 });
  scene.add(dust);

  const F0 = 4.6, FD = 1.5;
  const shot = {
    id: 'solution', scene, camera, clearColor: 0xdfe9f6,
    update(lt) {
      dust.userData.update(lt, ctx.h);
      connMat.uniforms.uTime.value = lt;
      ringA.uniforms.uTime.value = lt; ringB.uniforms.uTime.value = lt;
      const intro = smoothstep(0.0, 1.0, lt);
      // capsules rise, staggered
      let activeFold = -1;
      for (let f = 0; f < 5; f++) { const t0 = F0 + f * FD; if (lt >= t0 && lt < t0 + FD) activeFold = f; }
      caps.forEach((c, i) => {
        const rise = easeOut(clamp((lt - 0.3 - i * 0.12) / 1.0));
        const t0 = F0 + c.fold * FD;
        const w = smoothstep(t0, t0 + 0.65, lt) * (1 - smoothstep(t0 + 1.0, t0 + 1.55, lt));
        const home = c.home, dest = testSlots[c.slot];
        const p = home.clone().lerp(dest, easeInOut(w));
        p.y += Math.sin(Math.PI * w) * 0.9 * (w > 0 && w < 1 ? 1 : 0);
        c.g.position.copy(p);
        c.g.scale.set(1, Math.max(0.001, rise), 1);
        
        c.gem.position.y = H * rise + 0.28 + Math.sin(lt * 2 + i) * 0.04; c.gem.rotation.y = lt * 1.5 + i; c.gem.visible = rise > 0.4;
        c.shadow.position.set(p.x, 0.006, p.z); c.shadow.material.opacity = 0.32 * rise * (1 - 0.35 * Math.sin(Math.PI * w));
        // ripple: all segments of one patient belong together
        const rp = clamp((lt - (3.2 + i * 0.08)) / 1.0);
        c.ripple.position.set(p.x, 0.02, p.z);
        c.ripple.scale.setScalar(1 + rp * 1.5); c.ripple.material.opacity = rp > 0 && rp < 1 ? 0.65 * (1 - rp) : 0;
        c.tiles.forEach((t, k) => {
          const bump = Math.exp(-Math.pow((lt - (3.3 + i * 0.06 + k * 0.05)) * 4, 2));
          t.position.x = 0;
          t.material.color.setScalar(1.15 + 0.5 * bump);
        });
        // edge colour intensifies for patients currently under test
        c.edges.material.opacity = 0.75 + 0.25 * w;
        // beams: train patients feed the model; test patients leave it
        beams[i].m.uniforms.uTime.value = lt;
        beams[i].m.uniforms.uAmt.value = smoothstep(F0 - 0.4, F0 + 0.4, lt) * (1 - w) * (activeFold >= 0 || lt > F0 + 5 * FD ? 1 : 0.25) * 0.8;
      });
      // pads + rail
      const padIn = smoothstep(1.8, 3.0, lt);
      trainPad.fill.material.opacity = 0.09 * padIn; trainPad.line.material.opacity = 0.7 * padIn;
      testPad.fill.material.opacity = 0.10 * padIn; testPad.line.material.opacity = 0.8 * padIn;
      railMat.opacity = 0.3 * padIn; railLine.material.opacity = 0.9 * padIn;
      // model activity and gauges
      const training = smoothstep(F0 - 0.2, F0 + 0.6, lt);
      connMat.uniforms.uAct.value = 0.35 + 0.65 * training;
      const prog = clamp((lt - F0) / (5 * FD));
      const ringIn = smoothstep(F0 + 0.4, F0 + 1.6, lt);
      ringA.uniforms.uAlpha.value = ringIn; ringB.uniforms.uAlpha.value = ringIn;
      ringA.uniforms.uFill.value = lerp(0.05, 0.91, easeOut(clamp(prog * 1.1)));
      ringB.uniforms.uFill.value = lerp(0.05, 0.87, easeOut(clamp(prog * 1.05)));
      dotsRow.forEach((d, f) => {
        const t0 = F0 + f * FD;
        const on = smoothstep(t0, t0 + 0.3, lt);
        d.material.color.setRGB(lerp(0.62, 0.18, on), lerp(0.71, 0.58, on), lerp(0.85, 1.35, on));
        d.scale.setScalar(1 + 0.5 * Math.exp(-Math.pow((lt - t0 - 0.2) * 3, 2)));
      });
      nodes.forEach((n) => {
        const out = n.li === 3;
        const act = 0.55 + 0.45 * Math.sin(lt * 3 - n.li * 1.1 + n.k);
        n.m.scale.setScalar(out ? 1 + (activeFold >= 0 ? 0.25 * Math.sin(lt * 6) * (n.k === (activeFold % 3) ? 1 : 0) : 0) : 0.8 + 0.4 * act * training);
      });

      // camera: 3/4 view of the whole stage, drifting; pulls back at the end
      const a = easeInOut(smoothstep(0, 4.0, lt));
      const e = easeInOut(smoothstep(11.5, 15, lt));
      const pos = new THREE.Vector3(lerp(-2.6, 2.0, smoothstep(0, 15, lt)), lerp(3.2, 5.4, a) + e * 0.6, lerp(9.0, 10.2, a) + e * 1.6);
      pos.x += wobble(lt * 0.2, 5) * 0.05;
      camera.position.copy(pos);
      camera.lookAt(lerp(-0.2, 0.5, smoothstep(0, 15, lt)), lerp(1.5, 2.2, a), lerp(-0.2, -1.4, a));
      camera.fov = lerp(30, 36, a) + e * 2;
      camera.updateProjectionMatrix();
    },
    fx: (lt) => ({ bloom: 0.4, bloomRadius: 0.5, bloomThreshold: 0.9, vignette: 0.3, ca: 0.0015, lift: 0.0, grain: 0.03 }),
  };
  return shot;
}
