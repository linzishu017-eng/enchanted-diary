import * as THREE from 'three';
import { makeDust, glowSprite } from '../gfx.js';
import { smoothstep, lerp, easeInOut, mulberry32, wobble, clamp } from '../util.js';

const SIGNAL_GLSL = /* glsl */ `
float h11(float n){ return fract(sin(n * 127.1) * 43758.5453123); }
float vn(float x){ float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h11(i), h11(i + 1.0), f) * 2.0 - 1.0; }
float sig(float ch, float x){
  float s = ch * 13.37;
  float v = 0.0;
  v += 0.9 * vn(x * 0.33 + s);
  v += 0.65 * sin(6.2831 * (9.3 + 0.35 * mod(ch * 5.0, 4.0)) * x + ch * 1.3) * (0.5 + 0.5 * vn(x * 0.35 + s + 1.7));
  v += 0.45 * vn(x * 15.0 + s + 2.3);
  v += 0.22 * vn(x * 29.0 + s + 3.1);
  float b = vn(x * 0.4 + s * 0.1 + 4.4);
  v += 2.2 * smoothstep(0.72, 0.92, b) * sin(x * 52.0);
  return v;
}`;

// Dense multi-channel EEG: instanced screen-space ribbons whose waveforms are evaluated
// in the vertex shader (a pure function of time, so every frame is reproducible).
export function createEegWall(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02050c);
  scene.fog = new THREE.FogExp2(0x02050c, 0.045);
  const camera = new THREE.PerspectiveCamera(34, ctx.aspect, 0.05, 80);

  const N = 1800, XR = 16;
  const verts = (N + 1) * 2;
  const idxArr = [];
  const aIdx = new Float32Array(verts), aSide = new Float32Array(verts);
  for (let i = 0; i <= N; i++) {
    aIdx[i * 2] = i; aIdx[i * 2 + 1] = i; aSide[i * 2] = -1; aSide[i * 2 + 1] = 1;
    if (i < N) { const a = i * 2; idxArr.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const LAYERS = 9, CH = 20, SPACING = 0.2;
  const inst = LAYERS * CH;
  const iChan = new Float32Array(inst), iY = new Float32Array(inst), iZ = new Float32Array(inst), iSpeed = new Float32Array(inst);
  const iAmp = new Float32Array(inst), iRot = new Float32Array(inst), iLayer = new Float32Array(inst), iColor = new Float32Array(inst * 3);
  const iWidth = new Float32Array(inst), iPhase = new Float32Array(inst), iAlpha = new Float32Array(inst);
  const rnd = mulberry32(404);
  const pal = [[0.32, 0.84, 1.0], [0.24, 0.52, 1.0], [0.7, 0.92, 1.0], [0.46, 0.38, 1.0], [0.26, 0.9, 0.82]];
  let k = 0;
  for (let l = 0; l < LAYERS; l++) {
    const rot = l === 0 ? 0 : (rnd() - 0.5) * 0.55;
    for (let c = 0; c < CH; c++, k++) {
      iChan[k] = l * 31 + c + (l === 0 ? 0 : rnd() * 3);
      iY[k] = (c - (CH - 1) / 2) * SPACING * (1 + l * 0.04);
      iZ[k] = -l * 1.35 - rnd() * 0.3;
      iSpeed[k] = (0.7 + rnd() * 0.9) * (l % 2 ? -1 : 1) * (l === 0 ? 0.6 : 1);
      iAmp[k] = SPACING * (0.55 + rnd() * 0.55) * (l === 0 ? 0.9 : 1.2);
      iRot[k] = rot + (rnd() - 0.5) * 0.04;
      iLayer[k] = l;
      const col = pal[(rnd() * (l === 0 ? 3 : 5)) | 0];
      iColor[k * 3] = col[0]; iColor[k * 3 + 1] = col[1]; iColor[k * 3 + 2] = col[2];
      iWidth[k] = 1.1 + rnd() * 0.9;
      iPhase[k] = rnd() * 100;
      iAlpha[k] = 0.55 + rnd() * 0.45;
    }
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('aIdx', new THREE.BufferAttribute(aIdx, 1));
  geo.setAttribute('aSide', new THREE.BufferAttribute(aSide, 1));
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
  geo.setIndex(idxArr);
  geo.instanceCount = inst;
  const ia = (name, arr, n) => geo.setAttribute(name, new THREE.InstancedBufferAttribute(arr, n));
  ia('iChan', iChan, 1); ia('iY', iY, 1); ia('iZ', iZ, 1); ia('iSpeed', iSpeed, 1); ia('iAmp', iAmp, 1); ia('iRot', iRot, 1);
  ia('iLayer', iLayer, 1); ia('iColor', iColor, 3); ia('iWidth', iWidth, 1); ia('iPhase', iPhase, 1); ia('iAlpha', iAlpha, 1);

  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: {
      uScroll: { value: 0 }, uRes: { value: new THREE.Vector2(ctx.w, ctx.h) }, uLayerVis: { value: 1 },
      uXR: { value: XR }, uN: { value: N }, uXScale: { value: 0.8 }, uGain: { value: 1 }, uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aIdx; attribute float aSide;
      attribute float iChan; attribute float iY; attribute float iZ; attribute float iSpeed; attribute float iAmp; attribute float iRot;
      attribute float iLayer; attribute vec3 iColor; attribute float iWidth; attribute float iPhase; attribute float iAlpha;
      uniform float uScroll; uniform vec2 uRes; uniform float uLayerVis; uniform float uXR; uniform float uN; uniform float uXScale; uniform float uTime;
      varying float vSide; varying vec3 vCol; varying float vA;
      ${SIGNAL_GLSL}
      vec3 place(float xw, float xs){
        float y = iY + iAmp * sig(iChan, xw * uXScale + uScroll * iSpeed + iPhase);
        float c = cos(iRot), s = sin(iRot);
        return vec3(c * xw - s * y, s * xw + c * y, iZ);
      }
      void main(){
        float xw = mix(-uXR, uXR, aIdx / uN);
        float xw2 = mix(-uXR, uXR, (aIdx + 1.0) / uN);
        vec3 p0 = place(xw, 0.0), p1 = place(xw2, 0.0);
        vec4 c0 = projectionMatrix * viewMatrix * vec4(p0, 1.0);
        vec4 c1 = projectionMatrix * viewMatrix * vec4(p1, 1.0);
        vec2 s0 = c0.xy / c0.w * uRes * 0.5, s1 = c1.xy / c1.w * uRes * 0.5;
        vec2 d = s1 - s0; float ln = length(d);
        vec2 dir = ln > 1e-4 ? d / ln : vec2(1.0, 0.0);
        vec2 nrm = vec2(-dir.y, dir.x);
        gl_Position = c0 + vec4(nrm * aSide * iWidth / uRes * 2.0 * c0.w, 0.0, 0.0);
        vSide = aSide; vCol = iColor;
        float vis = clamp(uLayerVis - iLayer, 0.0, 1.0);
        float edge = smoothstep(uXR, uXR * 0.75, abs(xw));
        float dist = length((viewMatrix * vec4(p0, 1.0)).xyz);
        vA = iAlpha * vis * edge * exp(-dist * 0.075);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uGain; varying float vSide; varying vec3 vCol; varying float vA;
      void main(){
        float a = smoothstep(1.0, 0.15, abs(vSide));
        gl_FragColor = vec4(vCol * uGain, a * vA * 0.42);
      }`,
  });
  const ribbons = new THREE.Mesh(geo, mat);
  ribbons.frustumCulled = false;
  scene.add(ribbons);

  // anomaly highlights: bright amber markers sliding through the weave
  const marks = [];
  const mrnd = mulberry32(99);
  for (let i = 0; i < 9; i++) {
    const s = glowSprite(i % 3 === 0 ? 0xffb347 : 0xeaf6ff, 0.5, 0.0);
    s.userData = { l: i % LAYERS, x0: (mrnd() - 0.5) * 14, y0: (mrnd() - 0.5) * 3.5, sp: 0.4 + mrnd() * 0.6, ph: mrnd() * 6 };
    marks.push(s); scene.add(s);
  }
  const dust = makeDust({ count: 600, radius: [1, 14], seed: 31, color: 0x6fb8ff, size: 0.03, opacity: 0.45, drift: 0.2, center: [0, 0, -4], flat: 0.5 });
  scene.add(dust);
  const haze = glowSprite(0x1e5ad8, 26, 0.22); haze.position.set(0, 0, -10); scene.add(haze);

  const shot = {
    id: 'wall', scene, camera, clearColor: 0x02050c,
    update(lt) {
      dust.userData.update(lt, ctx.h);
      const dbg = window.__dbg;
      if (dbg && dbg.xs !== undefined) mat.uniforms.uXScale.value = dbg.xs;
      // scrolling accelerates as the shot proceeds: data arrives faster than anyone can read it
      const speedUp = 0.8 + 0.12 * lt + 0.05 * lt * lt;
      mat.uniforms.uScroll.value = speedUp * 0.9 * lt * 0.6 + lt * 0.6;
      mat.uniforms.uLayerVis.value = lerp(1.0, LAYERS + 0.5, smoothstep(0.6, 6.5, lt));
      mat.uniforms.uGain.value = lerp(0.8, 0.95, smoothstep(0, 8, lt));

      // camera: start framed like the monitor, then pull and plunge through the layers
      const a = easeInOut(smoothstep(0.0, 10.0, lt));
      const z = lerp(6.6, -3.2, a);
      const x = lerp(0, 1.5, a) + Math.sin(lt * 0.35) * 0.5 * smoothstep(1, 5, lt);
      const y = lerp(0, 0.35, a) + wobble(lt * 0.3, 7) * 0.05;
      camera.position.set(x, y, z);
      camera.lookAt(lerp(0, -0.6, a), lerp(0, 0.1, a), z - 7);
      camera.rotation.z += lerp(0, 0.09, a) * Math.sin(lt * 0.4);
      camera.fov = lerp(34, 52, smoothstep(2, 9, lt));
      camera.updateProjectionMatrix();

      marks.forEach((m, i) => {
        const u = m.userData;
        const vis = smoothstep(1.5 + i * 0.35, 2.4 + i * 0.35, lt);
        const px = u.x0 + (lt * u.sp * 1.5) % 16 - 8;
        m.position.set(px, u.y0 + Math.sin(lt + u.ph) * 0.2, -u.l * 1.35);
        m.material.opacity = vis * (0.5 + 0.5 * Math.sin(lt * 3 + u.ph)) * 0.8;
        m.scale.setScalar(0.5 + 0.3 * Math.sin(lt * 2 + u.ph));
      });
    },
    fx: (lt) => ({ bloom: 0.75, bloomRadius: 0.7, bloomThreshold: 0.5, vignette: 0.5, ca: 0.0035 }),
  };
  return shot;
}
