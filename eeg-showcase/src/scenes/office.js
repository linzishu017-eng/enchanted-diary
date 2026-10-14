import * as THREE from 'three';
import { buildBrain, brainMaterial } from '../brain.js';
import { glowSprite, makeDust, roundedBox } from '../gfx.js';
import { paintReviewScreen, paintDashboard, PAL, eegSignal } from '../eeg.js';
import { clamp, lerp, smoothstep, easeInOut, easeOut, wobble, noise3, mulberry32, invLerp } from '../util.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ---- time-of-day palette (u: 0 morning ... 1 night) --------------------------------
const TOD = [
  { u: 0.00, skyTop: [0.14, 0.26, 0.48], skyBot: [0.42, 0.56, 0.74], sun: [0.80, 0.90, 1.0], sunI: 1.5, hemi: 0.28, night: 0.0, amb: 0.5 },
  { u: 0.30, skyTop: [0.16, 0.30, 0.55], skyBot: [0.50, 0.64, 0.80], sun: [1.0, 0.96, 0.90], sunI: 1.8, hemi: 0.3, night: 0.0, amb: 0.55 },
  { u: 0.58, skyTop: [0.14, 0.17, 0.32], skyBot: [0.80, 0.40, 0.18], sun: [1.0, 0.55, 0.24], sunI: 1.4, hemi: 0.16, night: 0.1, amb: 0.35 },
  { u: 0.78, skyTop: [0.03, 0.05, 0.16], skyBot: [0.22, 0.14, 0.30], sun: [0.40, 0.50, 1.0], sunI: 0.35, hemi: 0.09, night: 0.55, amb: 0.2 },
  { u: 1.00, skyTop: [0.008, 0.015, 0.05], skyBot: [0.02, 0.04, 0.11], sun: [0.3, 0.4, 0.9], sunI: 0.0, hemi: 0.05, night: 1.0, amb: 0.12 },
];
function todAt(u) {
  u = clamp(u);
  let i = 0;
  while (i < TOD.length - 2 && u > TOD[i + 1].u) i++;
  const a = TOD[i], b = TOD[i + 1];
  const k = smoothstep(a.u, b.u, u);
  const mixArr = (x, y) => x.map((v, j) => lerp(v, y[j], k));
  return {
    skyTop: mixArr(a.skyTop, b.skyTop), skyBot: mixArr(a.skyBot, b.skyBot), sun: mixArr(a.sun, b.sun),
    sunI: lerp(a.sunI, b.sunI, k), hemi: lerp(a.hemi, b.hemi, k), night: lerp(a.night, b.night, k), amb: lerp(a.amb, b.amb, k),
  };
}

function capsuleBetween(mesh, a, b) {
  const d = b.clone().sub(a);
  const len = d.length();
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
  mesh.scale.set(1, len / mesh.userData.baseLen, 1);
}
function makeLimb(radius, baseLen, mat) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(radius, baseLen, 8, 16), mat);
  m.userData.baseLen = baseLen + radius * 2; // approx; capsules stretch via scale
  m.castShadow = true;
  return m;
}
function solveIK(S, H, L1, L2, pole) {
  const d = H.clone().sub(S);
  let dist = d.length();
  dist = Math.min(dist, L1 + L2 - 1e-3);
  const dir = d.normalize();
  const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  const p = pole.clone().sub(dir.clone().multiplyScalar(pole.dot(dir))).normalize();
  return S.clone().add(dir.clone().multiplyScalar(a)).add(p.multiplyScalar(h));
}

function makeMRITexture() {
  const N = 512;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');
  const img = g.createImageData(N, N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i / N - 0.5) * 2, y = (j / N - 0.5) * 2.1;
    const r = Math.hypot(x * 0.92, y * 1.1);
    let v = 0;
    if (r < 0.93 && r > 0.86) v = 0.55 + 0.1 * noise3(i * 0.05, j * 0.05, 1);           // skull / scalp ring
    else if (r < 0.80) {
      const gy = noise3(x * 5 + 2, y * 5, 3) + 0.5 * noise3(x * 11, y * 11 + 4, 7);
      v = 0.30 + 0.30 * smoothstep(-0.2, 0.5, gy);                                     // cortex folds
      const vent = Math.exp(-(((Math.abs(x) - 0.12) / 0.09) ** 2 + ((y + 0.05) / 0.25) ** 2));
      v = lerp(v, 0.04, vent * 0.95);                                                  // ventricles
      if (Math.abs(x) < 0.02) v *= 0.4;                                                // fissure
    }
    const o = (j * N + i) * 4;
    img.data[o] = 120 * v + 20; img.data[o + 1] = 190 * v + 24; img.data[o + 2] = 255 * v + 30; img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makePaperTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#f2f4f2'; g.fillRect(0, 0, 256, 512);
  g.strokeStyle = 'rgba(70,150,110,0.35)'; g.lineWidth = 1;
  for (let x = 0; x < 256; x += 8) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 512); g.stroke(); }
  for (let y = 0; y < 512; y += 8) { g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); }
  g.strokeStyle = 'rgba(20,30,60,0.8)'; g.lineWidth = 1.2;
  for (let ch = 0; ch < 14; ch++) {
    g.beginPath();
    for (let y = 0; y < 512; y += 2) {
      const x = 18 + ch * 16.5 + eegSignal(ch, y * 0.07) * 6;
      if (y === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

const WINDOW_FS = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec3 uTop; uniform vec3 uBot; uniform float uNight; uniform float uSun;
float h1(float n){ return fract(sin(n * 91.345) * 47453.5453); }
void main(){
  vec2 uv = vUv;
  vec3 sky = mix(uBot, uTop, smoothstep(0.15, 1.0, uv.y));
  // soft sun glow low on the horizon
  sky += vec3(1.0, 0.8, 0.55) * uSun * exp(-pow(length(uv - vec2(0.72, 0.35)) * 2.5, 2.0));
  // defocused skyline: several soft layers of buildings
  float col = 0.0; vec3 city = sky;
  for (int L = 0; L < 3; L++) {
    float fl = float(L);
    float sc = 7.0 + fl * 6.0;
    float cell = floor(uv.x * sc + fl * 3.0);
    float hh = 0.10 + 0.28 * h1(cell + fl * 17.0) - fl * 0.04;
    float edge = smoothstep(hh + 0.03, hh - 0.03, uv.y);
    vec3 body = mix(vec3(0.20, 0.27, 0.36), vec3(0.05, 0.08, 0.14), 0.6 + 0.25 * fl) * mix(1.0, 0.45, uNight);
    city = mix(city, body, edge);
    // lit windows, faint dots that bloom at night
    vec2 g = fract(vec2(uv.x * sc * 5.0 + fl * 3.0 * 5.0, uv.y * 40.0));
    float lit = step(0.72, h1(floor(uv.x * sc * 5.0 + fl * 15.0) + floor(uv.y * 40.0) * 7.0 + fl)) * edge;
    float dot = smoothstep(0.5, 0.15, length(g - 0.5));
    city += vec3(1.0, 0.82, 0.55) * lit * dot * uNight * 0.9;
  }
  gl_FragColor = vec4(city * 0.8, 1.0);
}`;

export function createOffice(ctx, mode) {
  const finale = mode === 'finale';
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a1220);
  scene.environment = ctx.envOffice;
  scene.environmentIntensity = finale ? 0.55 : 0.4;
  const camera = new THREE.PerspectiveCamera(30, ctx.aspect, 0.05, 40);

  const M = (c, r = 0.7, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
  const add = (mesh, parent = scene) => { mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh); return mesh; };

  // ---------------------------------------------------------------- room shell
  const room = new THREE.Group();
  scene.add(room);
  const wallMat = M(0x8e9aab, 0.95);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 10), M(0x7c8591, 0.38, 0.0));
  floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, 0.5); floor.receiveShadow = true; room.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(12, 10), M(0xe9edf2, 0.95));
  ceil.rotation.x = Math.PI / 2; ceil.position.set(0, 3.0, 0.5); room.add(ceil);
  const WZ = -3.2;
  // back wall around the window opening (window spans x -3.4..-0.7, y 0.7..2.8)
  const bw = (w, h, x, y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.2), wallMat); m.position.set(x, y, WZ); m.receiveShadow = true; m.castShadow = true; room.add(m); };
  bw(4.4, 3.0, -5.6, 1.5);      // far-left chunk (x -7.8 .. -3.4)
  bw(8.0, 3.0, 3.3, 1.5);       // right chunk (x -0.7 .. 7.3)
  bw(2.7, 0.7, -2.05, 0.35);    // below window
  bw(2.7, 0.2, -2.05, 2.9);     // above window
  const sideL = new THREE.Mesh(new THREE.PlaneGeometry(10, 3), wallMat); sideL.rotation.y = Math.PI / 2; sideL.position.set(-4.2, 1.5, 0.5); sideL.receiveShadow = true; room.add(sideL);
  const sideR = new THREE.Mesh(new THREE.PlaneGeometry(10, 3), wallMat); sideR.rotation.y = -Math.PI / 2; sideR.position.set(4.2, 1.5, 0.5); sideR.receiveShadow = true; room.add(sideR);
  const backCam = new THREE.Mesh(new THREE.PlaneGeometry(12, 3), wallMat); backCam.rotation.y = Math.PI; backCam.position.set(0, 1.5, 5.0); room.add(backCam);
  // window sky + skyline
  const winMat = new THREE.ShaderMaterial({
    uniforms: { uTop: { value: new THREE.Color() }, uBot: { value: new THREE.Color() }, uNight: { value: 0 }, uSun: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: WINDOW_FS,
  });
  const winPane = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 2.1), winMat);
  winPane.position.set(-2.05, 1.75, WZ - 0.06); room.add(winPane);
  // mullions
  const frameMat = M(0x1b2029, 0.5, 0.4);
  for (const x of [-3.4, -2.05, -0.7]) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.1, 0.08), frameMat); m.position.set(x, 1.75, WZ + 0.02); room.add(m); }
  for (const y of [0.7, 2.8]) { const m = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.05, 0.08), frameMat); m.position.set(-2.05, y, WZ + 0.02); room.add(m); }
  // ceiling light strips
  const stripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.98, 0.95).multiplyScalar(3.0) });
  const strips = [];
  for (const [x, z] of [[-1.2, -1.2], [1.4, -1.2], [-1.2, 1.4], [1.4, 1.4]]) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.03, 0.14), stripMat); s.position.set(x, 2.97, z); room.add(s); strips.push(s);
  }

  // ---------------------------------------------------------------- desk + equipment
  const desk = new THREE.Group(); scene.add(desk);
  const top = add(new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.045, 0.95), M(0xbab5ac, 0.7, 0.0)), desk); top.position.set(0, 0.74, -1.5);
  for (const sx of [-1.38, 1.38]) { const l = add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.72, 0.9), M(0xc8ccd2, 0.5, 0.3)), desk); l.position.set(sx, 0.36, -1.5); }
  const modesty = add(new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.4, 0.03), M(0xc8ccd2, 0.5, 0.3)), desk); modesty.position.set(0, 0.5, -1.9);

  // main monitor
  const SCW = 0.66, SCH = 0.37;
  const mon = new THREE.Group(); desk.add(mon);
  mon.position.set(0.05, 0.77, -1.62); mon.rotation.y = 0.40;
  const bezel = add(new THREE.Mesh(roundedBox(SCW + 0.03, SCH + 0.03, 0.03, 0.008), M(0x090c11, 0.35, 0.6)), mon); bezel.position.set(0, 0.46, 0);
  const stand = add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.3, 0.025), M(0x1a1e26, 0.4, 0.8)), mon); stand.position.set(0, 0.15, -0.03);
  const baseP = add(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.012, 0.18), M(0x1a1e26, 0.4, 0.8)), mon); baseP.position.set(0, 0.006, -0.02);
  const cv = document.createElement('canvas'); cv.width = 2048; cv.height = 1152;
  const g2 = cv.getContext('2d');
  const screenTex = new THREE.CanvasTexture(cv); screenTex.colorSpace = THREE.SRGBColorSpace; screenTex.anisotropy = 8;
  const screenMat = new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: true });
  screenMat.color.setScalar(1.15);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(SCW, SCH), screenMat);
  screen.position.set(0, 0.46, 0.0165); mon.add(screen);
  // second monitor (angled)
  const mon2 = new THREE.Group(); desk.add(mon2);
  mon2.position.set(-0.78, 0.77, -1.58); mon2.rotation.y = 0.62;
  const bez2 = add(new THREE.Mesh(roundedBox(0.5, 0.3, 0.03, 0.008), M(0x090c11, 0.35, 0.6)), mon2); bez2.position.set(0, 0.43, 0);
  const st2 = add(new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.27, 0.025), M(0x1a1e26, 0.4, 0.8)), mon2); st2.position.set(0, 0.135, -0.03);
  const cv2 = document.createElement('canvas'); cv2.width = 1024; cv2.height = 576;
  const g3 = cv2.getContext('2d');
  const tex2 = new THREE.CanvasTexture(cv2); tex2.colorSpace = THREE.SRGBColorSpace;
  const screen2 = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 0.27), new THREE.MeshBasicMaterial({ map: tex2 }));
  screen2.position.set(0, 0.43, 0.0165); mon2.add(screen2);
  // keyboard + mouse
  const kb = add(new THREE.Mesh(roundedBox(0.44, 0.02, 0.15, 0.006), M(0x20252e, 0.5, 0.2)), desk); kb.position.set(-0.1, 0.775, -1.12); kb.rotation.y = 0.1;
  const mouse = add(new THREE.Mesh(roundedBox(0.06, 0.03, 0.1, 0.012), M(0x20252e, 0.4, 0.2)), desk);
  // desk lamp
  const lampBase = add(new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.02, 24), M(0x1d222b, 0.4, 0.7)), desk); lampBase.position.set(0.95, 0.77, -1.75);
  const lampArm = makeLimb(0.009, 0.45, M(0x1d222b, 0.4, 0.7)); desk.add(lampArm);
  capsuleBetween(lampArm, V(0.95, 0.78, -1.75), V(0.78, 1.18, -1.62));
  const lampHead = add(new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.12, 24, 1, true), M(0x1d222b, 0.4, 0.7)), desk);
  lampHead.position.set(0.76, 1.15, -1.6); lampHead.rotation.set(0.3, 0, 0.35);
  const lampBulb = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.85, 0.6).multiplyScalar(4) }));
  lampBulb.position.set(0.77, 1.1, -1.59); desk.add(lampBulb);
  // mug
  const mug = add(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.09, 20), M(0xf0f2f4, 0.3)), desk); mug.position.set(0.62, 0.8, -1.3);
  // EEG printouts: fan-fold stack growing across the day
  const paperTex = makePaperTexture();
  const stackMat = new THREE.MeshStandardMaterial({ map: paperTex, roughness: 0.9 });
  const stack = add(new THREE.Mesh(new THREE.BoxGeometry(0.30, 1, 0.22), stackMat), desk); stack.position.set(1.15, 0.77, -1.25); stack.rotation.y = -0.15;
  const stackTop = add(new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.004, 0.22), M(0xf5f7f5, 0.9)), desk);
  const sheets = [];
  const rS = mulberry32(31);
  for (let i = 0; i < 7; i++) {
    const s = add(new THREE.Mesh(new THREE.BoxGeometry(0.21 + rS() * 0.04, 0.003, 0.30), new THREE.MeshStandardMaterial({ map: paperTex, roughness: 0.9 })), desk);
    s.position.set(0.55 + rS() * 0.25, 0.7665 + i * 0.0035, -1.18 + rS() * 0.18); s.rotation.y = (rS() - 0.5) * 0.9; sheets.push(s);
  }
  // anatomical brain model on a stand
  const modelBrain = buildBrain({ detail: 36, material: brainMaterial({ glow: 0.0, rimStrength: 0.0 }) });
  modelBrain.scale.setScalar(0.09); modelBrain.position.set(0.74, 0.93, -1.42); modelBrain.rotation.y = 0.6;
  modelBrain.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
  desk.add(modelBrain);
  const stand2 = add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 0.1, 20), M(0x2a2f38, 0.4, 0.5)), desk); stand2.position.set(0.74, 0.8, -1.42);

  // wall clock + scan light-box on the right-hand wall segment
  const clock = new THREE.Group(); scene.add(clock); clock.position.set(1.65, 2.28, WZ + 0.11);
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.26, 48), new THREE.MeshStandardMaterial({ color: 0xf6f7f9, roughness: 0.5, emissive: 0x222a33, emissiveIntensity: 0.3 })); clock.add(face);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.265, 0.02, 12, 48), M(0x161a21, 0.4, 0.7)); clock.add(rim);
  for (let i = 0; i < 12; i++) {
    const tk = new THREE.Mesh(new THREE.BoxGeometry(0.012, i % 3 === 0 ? 0.05 : 0.026, 0.004), M(0x1a1e26, 0.5));
    const a = (i / 12) * Math.PI * 2;
    tk.position.set(Math.sin(a) * 0.22, Math.cos(a) * 0.22, 0.003); tk.rotation.z = -a; clock.add(tk);
  }
  const hourH = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.13, 0.006), M(0x14181f, 0.4)); hourH.geometry.translate(0, 0.055, 0); hourH.position.z = 0.008; clock.add(hourH);
  const minH = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.2, 0.006), M(0x14181f, 0.4)); minH.geometry.translate(0, 0.085, 0); minH.position.z = 0.011; clock.add(minH);
  const secH = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.22, 0.004), new THREE.MeshBasicMaterial({ color: 0xd8333f })); secH.geometry.translate(0, 0.09, 0); secH.position.z = 0.014; clock.add(secH);

  const mriTex = makeMRITexture();
  const lightBox = new THREE.Group(); scene.add(lightBox); lightBox.position.set(0.6, 1.95, WZ + 0.105);
  for (let i = 0; i < 3; i++) {
    const fr = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.02), M(0x151921, 0.5, 0.4)); fr.position.set(i * 0.4 - 0.4, 0, 0); lightBox.add(fr);
    const im = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), new THREE.MeshBasicMaterial({ map: mriTex, color: new THREE.Color(0.9 + i * 0.1, 0.95, 1.0).multiplyScalar(0.85) }));
    im.position.set(i * 0.4 - 0.4, 0, 0.0115); lightBox.add(im);
  }
  // plant for life
  const pot = add(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.3, 20), M(0xcfd3d9, 0.7)), scene); pot.position.set(2.4, 0.15, -2.5);
  const leafMat = M(0x3f7d55, 0.6);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rS();
    const leaf = add(new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), leafMat), scene);
    leaf.scale.set(0.35, 1.6 + rS() * 0.8, 0.12);
    leaf.position.set(2.4 + Math.cos(a) * 0.14, 0.62 + rS() * 0.45, -2.5 + Math.sin(a) * 0.14);
    leaf.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
  }

  // ---------------------------------------------------------------- the doctor
  const doc = new THREE.Group(); scene.add(doc);
  const DOC_Z = finale ? -0.74 : -0.80;
  doc.position.set(-0.12, 0, DOC_Z); doc.rotation.y = -0.1;
  const coatM = new THREE.MeshStandardMaterial({ color: 0xd9dfe6, roughness: 0.9 });
  const shirtM = M(0x8fb2d6, 0.7);
  const skinM = new THREE.MeshStandardMaterial({ color: 0xa9795e, roughness: 0.6 });
  const hairM = new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.92 });
  const pantM = M(0x222a38, 0.7);
  const chairM = M(0x151a22, 0.55, 0.2);

  // chair
  const chair = new THREE.Group(); doc.add(chair);
  const seat = add(new THREE.Mesh(roundedBox(0.5, 0.07, 0.48, 0.03), chairM), chair); seat.position.set(0, 0.47, 0.02);
  const back = add(new THREE.Mesh(roundedBox(0.44, 0.46, 0.07, 0.03), chairM), chair); back.position.set(0, 0.76, 0.27); back.rotation.x = -0.12;
  const post = add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.34, 12), M(0x2a2f38, 0.4, 0.8)), chair); post.position.set(0, 0.27, 0);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = makeLimb(0.017, 0.26, M(0x2a2f38, 0.4, 0.8)); chair.add(leg);
    capsuleBetween(leg, V(0, 0.12, 0), V(Math.cos(a) * 0.29, 0.06, Math.sin(a) * 0.29));
    const wheel = add(new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), chairM), chair); wheel.position.set(Math.cos(a) * 0.3, 0.035, Math.sin(a) * 0.3);
  }
  // body
  const hip = new THREE.Group(); hip.position.set(0, 0.54, 0.03); doc.add(hip);
  const torsoGeo = new THREE.LatheGeometry([
    new THREE.Vector2(0.01, 0.0), new THREE.Vector2(0.15, 0.0), new THREE.Vector2(0.185, 0.06), new THREE.Vector2(0.17, 0.2),
    new THREE.Vector2(0.185, 0.34), new THREE.Vector2(0.2, 0.46), new THREE.Vector2(0.16, 0.54), new THREE.Vector2(0.075, 0.57), new THREE.Vector2(0.01, 0.57),
  ], 32);
  const torso = add(new THREE.Mesh(torsoGeo, coatM), hip); torso.scale.set(1.05, 1, 0.62);
  const skirt = add(new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.24, 0.2, 32, 1, true), coatM), hip); skirt.scale.set(1.0, 1, 0.78); skirt.position.set(0, -0.08, 0.02); skirt.material = new THREE.MeshStandardMaterial({ color: 0xe6eaee, roughness: 0.85, side: THREE.DoubleSide });
  const neck = add(new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.12, 16), skinM), hip); neck.position.set(0, 0.62, -0.015);
  const collar = add(new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.022, 10, 24), shirtM), hip); collar.position.set(0, 0.575, -0.015); collar.rotation.x = Math.PI / 2; collar.scale.set(1, 1, 0.9);
  const coatCollar = add(new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.028, 10, 24, Math.PI * 1.5), coatM), hip); coatCollar.position.set(0, 0.56, 0.0); coatCollar.rotation.set(Math.PI / 2, 0, Math.PI * 1.25);
  for (const sx of [-1, 1]) { const sh = add(new THREE.Mesh(new THREE.SphereGeometry(0.056, 20, 16), coatM), hip); sh.position.set(sx * 0.2, 0.5, 0.0); }
  // stethoscope
  const steth = add(new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.009, 8, 36, Math.PI * 1.25), M(0x1f242c, 0.5, 0.2)), hip);
  steth.position.set(0, 0.52, -0.045); steth.rotation.set(0.15, 0, Math.PI * 1.375); steth.scale.set(1, 1.35, 0.7);
  const chest = add(new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.008, 16), M(0x8b94a1, 0.3, 0.8)), hip); chest.position.set(0.04, 0.2, -0.115); chest.rotation.x = Math.PI / 2;
  // head
  const head = new THREE.Group(); head.position.set(0, 0.76, -0.02); hip.add(head);
  const skull = add(new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), skinM), head); skull.scale.set(0.083, 0.105, 0.098);
  const jaw = add(new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), skinM), head); jaw.scale.set(0.068, 0.07, 0.082); jaw.position.set(0, -0.06, -0.016);
  const nose = add(new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), skinM), head); nose.scale.set(0.016, 0.031, 0.026); nose.position.set(0, -0.013, -0.1);
  for (const sx of [-1, 1]) {
    const ear = add(new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), skinM), head); ear.scale.set(0.01, 0.028, 0.019); ear.position.set(sx * 0.083, -0.012, 0.012);
    const brow = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.0045, 0.03, 4, 8), hairM), head); brow.rotation.z = Math.PI / 2 + sx * 0.12; brow.position.set(sx * 0.035, 0.044, -0.093);
    const eye = add(new THREE.Mesh(new THREE.SphereGeometry(0.0085, 12, 10), M(0x15181d, 0.2)), head); eye.position.set(sx * 0.035, 0.022, -0.09);
  }
  const hair = add(new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28, 0, Math.PI * 2, 0, 1.72), hairM), head); hair.scale.set(0.087, 0.108, 0.104); hair.position.set(0, 0.006, 0.018); hair.rotation.x = -0.22;
  for (const sx of [-1, 1]) { const sb = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.035, 4, 8), hairM), head); sb.position.set(sx * 0.083, 0.016, 0.006); }
  // glasses
  const glassM = new THREE.MeshStandardMaterial({ color: 0x15191f, roughness: 0.3, metalness: 0.7 });
  const lensM = new THREE.MeshBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false });
  const lenses = [];
  for (const sx of [-1, 1]) {
    const ring = add(new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.0018, 8, 28), glassM), head); ring.position.set(sx * 0.037, 0.02, -0.0985);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.027, 24), lensM.clone()); lens.position.set(sx * 0.037, 0.02, -0.0985); head.add(lens); lenses.push(lens);
    const temple = makeLimb(0.0014, 0.1, glassM); head.add(temple);
    capsuleBetween(temple, V(sx * 0.064, 0.022, -0.097), V(sx * 0.084, 0.018, 0.005));
  }
  const bridge = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.0015, 0.014, 4, 6), glassM), head); bridge.rotation.z = Math.PI / 2; bridge.position.set(0, 0.026, -0.1);
  // limbs
  const armUpper = [makeLimb(0.04, 0.2, coatM), makeLimb(0.04, 0.2, coatM)];
  const armLower = [makeLimb(0.029, 0.18, coatM), makeLimb(0.029, 0.18, coatM)];
  const hands = [add(new THREE.Mesh(new THREE.SphereGeometry(0.036, 14, 12), skinM), scene), add(new THREE.Mesh(new THREE.SphereGeometry(0.036, 14, 12), skinM), scene)];
  hands.forEach((h) => h.scale.set(1, 0.55, 1.35));
  [...armUpper, ...armLower].forEach((m) => scene.add(m));
  const legUp = [makeLimb(0.075, 0.25, pantM), makeLimb(0.075, 0.25, pantM)];
  const legLow = [makeLimb(0.052, 0.34, pantM), makeLimb(0.052, 0.34, pantM)];
  [...legUp, ...legLow].forEach((m) => scene.add(m));
  const shoes = [0, 1].map(() => add(new THREE.Mesh(roundedBox(0.1, 0.07, 0.26, 0.03), M(0x15181d, 0.5)), scene));

  // ---------------------------------------------------------------- lights
  const hemi = new THREE.HemisphereLight(0xb8d0ff, 0x141a26, 0.3); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.5);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
  const sc = sun.shadow.camera; sc.left = -5; sc.right = 5; sc.top = 5; sc.bottom = -5; sc.near = 1; sc.far = 30;
  sun.target.position.set(0, 0.8, -0.5);
  scene.add(sun, sun.target);
  const ceilA = new THREE.PointLight(0xfff4e8, 8, 0, 1.6); ceilA.position.set(-0.5, 2.7, 0.2); scene.add(ceilA);
  const ceilB = new THREE.PointLight(0xfff4e8, 6, 0, 1.6); ceilB.position.set(1.8, 2.7, -0.6); scene.add(ceilB);
  const screenLight = new THREE.PointLight(0x5aa8ff, 1.0, 5, 2.0); screenLight.position.set(0.7, 1.45, -0.6); scene.add(screenLight);
  const lamp = new THREE.SpotLight(0xffc38a, 4, 4, 0.7, 0.8, 2.0); lamp.position.set(0.77, 1.1, -1.59); lamp.target.position.set(0.3, 0.76, -1.2); scene.add(lamp, lamp.target);
  const rimBack = new THREE.PointLight(0x7fb8ff, 1.0, 6, 2.0); rimBack.position.set(1.9, 1.9, 0.9); scene.add(rimBack);
  const dust = makeDust({ count: 220, radius: [0.5, 3.5], seed: 9, color: 0xffffff, size: 0.012, opacity: 0.28, drift: 0.05, center: [0, 1.4, -0.5], flat: 0.5 });
  scene.add(dust);
  const bloomHalo = glowSprite(0x5aa8ff, 1.6, 0.0); bloomHalo.position.set(0.1, 1.2, -1.5); scene.add(bloomHalo);

  // ---------------------------------------------------------------- per-frame update
  const hipPos = V(0, 0, 0), tmpA = V(0, 0, 0), tmpB = V(0, 0, 0);
  let lastPainted = -1;

  function paintSecond(t) {
    g3.fillStyle = '#060b15'; g3.fillRect(0, 0, 1024, 576);
    // spectrogram heat strips
    for (let r = 0; r < 14; r++) for (let c = 0; c < 64; c++) {
      const v = 0.5 + 0.5 * noise3(c * 0.2 + t * 0.15, r * 0.5, 4.2);
      g3.fillStyle = `hsl(${250 - v * 70}, 75%, ${10 + v * 40}%)`;
      g3.fillRect(24 + c * 15.4, 30 + r * 18, 14, 16);
    }
    g3.strokeStyle = PAL.grid2; g3.strokeRect(20, 26, 990, 264);
    // topographic dots
    for (let k = 0; k < 19; k++) {
      const a = (k / 19) * Math.PI * 2, rr2 = 70 + (k % 3) * 25;
      g3.fillStyle = `hsl(${200 + Math.sin(t + k) * 40},80%,55%)`;
      g3.beginPath(); g3.arc(250 + Math.cos(a) * rr2, 430 + Math.sin(a) * rr2 * 0.6, 9, 0, 7); g3.fill();
    }
    g3.strokeStyle = PAL.trace; g3.lineWidth = 2; g3.beginPath();
    for (let x = 0; x < 440; x += 3) { const y = 430 + eegSignal(4, t + x * 0.02) * 30; if (x === 0) g3.moveTo(520 + x, y); else g3.lineTo(520 + x, y); }
    g3.stroke();
    tex2.needsUpdate = true;
  }

  const shot = {
    id: mode === 'finale' ? 'finale' : 'office', scene, camera, clearColor: 0x0a1220,
    update(lt) {
      dust.userData.update(lt, ctx.h);
      // ---- environment & time of day ----
      let u, T;
      if (!finale) { u = clamp(lt / 11.0); T = todAt(u); }
      else { u = 0.04; T = todAt(0.04); }
      winMat.uniforms.uTop.value.setRGB(...T.skyTop); winMat.uniforms.uBot.value.setRGB(...T.skyBot);
      winMat.uniforms.uNight.value = T.night; winMat.uniforms.uSun.value = smoothstep(0.45, 0.62, u) * (1 - smoothstep(0.68, 0.8, u)) * 0.9;
      sun.color.setRGB(...T.sun); sun.intensity = T.sunI;
      sun.position.set(lerp(-7, 5, u), 2.2 + 3.2 * Math.sin(Math.PI * clamp(u * 0.92)), -8.5);
      hemi.intensity = T.hemi;
      const nightK = T.night;
      ceilA.intensity = 1.2 + 3 * nightK + (finale ? 3 : 0); ceilB.intensity = 0.8 + 2.5 * nightK + (finale ? 2.5 : 0);
      stripMat.color.setRGB(1, 0.98, 0.95).multiplyScalar(1.2 + 1.0 * nightK);
      lamp.intensity = finale ? 0.08 : 0.1 + 3.0 * smoothstep(0.55, 0.9, u);
      lampBulb.material.color.setRGB(1, 0.85, 0.6).multiplyScalar(0.8 + 4 * smoothstep(0.55, 0.9, u));
      scene.environmentIntensity = (finale ? 0.38 : 0.08 + 0.2 * (1 - nightK));

      // clock: 08:00 -> 22:00 over the shot; one fast sweep
      const hrs = finale ? 9.4 + lt * 0.001 : 8.0 + 14.0 * u;
      hourH.rotation.z = -(hrs / 12) * Math.PI * 2;
      minH.rotation.z = -(hrs % 1) * Math.PI * 2;
      secH.rotation.z = -((hrs * 60) % 1) * Math.PI * 2;
      // printouts accumulate through the long day
      const stackH = finale ? 0.001 : lerp(0.03, 0.34, smoothstep(0.0, 1.0, u));
      stack.visible = !finale; stackTop.visible = !finale;
      stack.scale.set(1, stackH, 1); stack.position.y = 0.7625 + stackH / 2; stackTop.position.set(stack.position.x, 0.7625 + stackH + 0.002, stack.position.z); stackTop.rotation.y = stack.rotation.y;
      sheets.forEach((s, i) => { s.visible = !finale && u > 0.1 + i * 0.1; });

      // ---- screens ----
      const k = Math.floor(lt * 30);
      if (finale) {
        const reveal = smoothstep(0.5, 4.5, lt);
        paintDashboard(g2, 2048, 1152, lt, { reveal });
      } else {
        paintReviewScreen(g2, 2048, 1152, lt * (0.5 + 2.4 * u), { flipEvery: 3.0, pageSeconds: 12 });
      }
      screenTex.needsUpdate = true;
      if (k !== lastPainted) { paintSecond(lt); lastPainted = k; }
      screenLight.intensity = finale ? 0.55 : 0.7 + 0.06 * Math.sin(lt * 7.0);
      bloomHalo.material.opacity = 0.12;

      // ---- the doctor ----
      const breathe = Math.sin(lt * 1.7) * 0.004;
      let lean, yaw, pitch, chinW;
      if (!finale) {
        // intense forward lean, scanning left to right; a thinking beat with hand to chin
        lean = 0.26 + 0.05 * smoothstep(1, 9, lt) + 0.02 * wobble(lt * 0.4, 3);
        yaw = 0.05 + 0.14 * wobble(lt * 0.35, 5) + 0.05 * Math.sin(lt * 0.9);
        pitch = 0.10 + 0.04 * wobble(lt * 0.5, 6);
        chinW = smoothstep(4.6, 5.8, lt) * (1 - smoothstep(8.0, 9.0, lt));
      } else {
        lean = 0.02 + 0.03 * wobble(lt * 0.3, 3); yaw = -0.06 + 0.05 * wobble(lt * 0.25, 5); pitch = 0.02;
        chinW = 0.0;
      }
      hip.rotation.x = -lean * 0.0; // forward lean is rotation around x (+ tilts top toward -z)
      hip.rotation.set(-lean, 0, 0);
      hip.position.y = 0.54 + breathe;
      head.rotation.set(pitch + lean * 0.55, yaw, 0.02 * Math.sin(lt * 0.6));
      chair.rotation.y = 0.08 * wobble(lt * 0.2, 9);
      

      // arms: IK from shoulder to targets
      hip.updateMatrixWorld(true);
      const hipW = (x, y, z) => hip.localToWorld(V(x, y, z));
      const shoulderR = hipW(0.205, 0.5, 0), shoulderL = hipW(-0.205, 0.5, 0);
      // mouse hand wanders in small circles; keyboard hand taps
      const mx = 0.2 + 0.035 * Math.sin(lt * 0.8) + 0.02 * wobble(lt * 1.3, 2), mz = -1.12 + 0.03 * Math.cos(lt * 0.7);
      mouse.position.set(mx, 0.785, mz); mouse.rotation.y = 0.1 * Math.sin(lt * 0.8);
      const handR = V(mx, 0.83, mz + 0.02);
      const kbHand = V(-0.26 + 0.03 * Math.sin(lt * 2.1), 0.83, -1.12);
      const chinPt = head.localToWorld(V(-0.045, -0.095, -0.095));
      const handL = kbHand.clone().lerp(chinPt, chinW);
      const sol = (S, H, side) => solveIK(S, H, 0.29, 0.27, V(side * 0.5, -1, 0.2));
      const eR = sol(shoulderR, handR, 1), eL = sol(shoulderL, handL, -1);
      capsuleBetween(armUpper[0], shoulderR, eR); capsuleBetween(armLower[0], eR, handR);
      capsuleBetween(armUpper[1], shoulderL, eL); capsuleBetween(armLower[1], eL, handL);
      hands[0].position.copy(handR); hands[1].position.copy(handL); hands[0].rotation.y = 0.1;
      // legs
      for (const [i, sx] of [[0, 1], [1, -1]]) {
        const hp = doc.localToWorld(V(sx * 0.1, 0.55, 0.02));
        const kn = doc.localToWorld(V(sx * 0.12, 0.56, -0.36));
        const an = doc.localToWorld(V(sx * 0.12, 0.09, -0.40));
        capsuleBetween(legUp[i], hp, kn); capsuleBetween(legLow[i], kn, an);
        shoes[i].position.copy(an).add(V(0, -0.045, -0.05)); 
      }
      // glasses glint reflects the screen
      const glint = 0.1 + 0.07 * Math.sin(lt * 5.0) + 0.05 * (!finale ? 1 : 0);
      lenses.forEach((l) => { l.material.opacity = glint * (finale ? 0.7 : 1); });

      // ---- camera ----
      const SCREEN_C = V(0.05, 1.235, -1.62);
      const FRONT = V(0.79, 1.25, 0.13);
      if (!finale) {
        // 1) over-the-shoulder from the right, easing in towards the reader; 2) lens tightens onto the screen
        const k1 = easeInOut(smoothstep(0, 9.2, lt));
        const pos = V(lerp(2.35, 1.75, k1), lerp(1.58, 1.46, k1), lerp(1.3, 0.75, k1));
        pos.x += wobble(lt * 0.3, 1) * 0.012; pos.y += wobble(lt * 0.3, 2) * 0.008;
        const look = V(lerp(-0.1, -0.02, k1), lerp(1.10, 1.16, k1), lerp(-1.25, -1.45, k1));
        const zE = easeInOut(smoothstep(9.2, 12.6, lt));
        pos.lerp(FRONT, zE);
        look.lerp(SCREEN_C, zE);
        camera.position.copy(pos);
        camera.lookAt(look);
        camera.fov = lerp(30, 9.3, Math.pow(zE, 1.5));
      } else {
        // open tight on the structured screen, then ease back and round to reveal the room
        const e = easeInOut(smoothstep(0.0, 10.0, lt));
        const zE = 1 - easeInOut(smoothstep(0.0, 4.6, lt));
        const pos = FRONT.clone().lerp(V(2.4, 1.52, 1.45), e);
        pos.x += wobble(lt * 0.25, 4) * 0.01;
        const look = SCREEN_C.clone().lerp(V(-0.12, 1.08, -1.0), e);
        camera.position.copy(pos);
        camera.lookAt(look);
        camera.fov = lerp(30, 9.3, Math.pow(zE, 1.5));
      }
      camera.updateProjectionMatrix();
    },
    fx: (lt) => (finale ? { bloom: 0.3, bloomThreshold: 0.95, bloomRadius: 0.5, vignette: 0.34, lift: 0.008 } : { bloom: 0.3, bloomThreshold: 0.95, bloomRadius: 0.5, vignette: 0.5 }),
  };
  return shot;
}
