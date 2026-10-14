import * as THREE from 'three';
import { mulberry32 } from './util.js';

export function radialTexture(size = 256, inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)', power = 1) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = Math.pow(1 - t, power);
    grd.addColorStop(t, `rgba(255,255,255,${a.toFixed(4)})`);
  }
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const _glowTex = { tex: null };
export function glowTexture() {
  if (!_glowTex.tex) _glowTex.tex = radialTexture(256, '', '', 2.2);
  return _glowTex.tex;
}

export function glowSprite(color, scale, opacity = 1, blending = THREE.AdditiveBlending) {
  const mat = new THREE.SpriteMaterial({
    map: glowTexture(), color, transparent: true, opacity, blending, depthWrite: false, fog: false,
  });
  const s = new THREE.Sprite(mat);
  s.scale.setScalar(scale);
  return s;
}

// A cloud of slowly drifting luminous dust. Positions are analytic in time.
export function makeDust({ count = 400, radius = [2, 6], seed = 1, color = 0x7fc4ff, size = 0.03, opacity = 0.6, drift = 0.15, center = [0, 0, 0], flat = 1 }) {
  const rnd = mulberry32(seed);
  const pos = new Float32Array(count * 3);
  const rnds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const r = radius[0] + (radius[1] - radius[0]) * Math.cbrt(rnd());
    const th = rnd() * Math.PI * 2;
    const ph = Math.acos(2 * rnd() - 1);
    pos[i * 3] = center[0] + r * Math.sin(ph) * Math.cos(th);
    pos[i * 3 + 1] = center[1] + r * Math.cos(ph) * flat;
    pos[i * 3 + 2] = center[2] + r * Math.sin(ph) * Math.sin(th);
    rnds[i * 4] = rnd(); rnds[i * 4 + 1] = rnd(); rnds[i * 4 + 2] = rnd(); rnds[i * 4 + 3] = rnd();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aRnd', new THREE.BufferAttribute(rnds, 4));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uSize: { value: size },
      uOpacity: { value: opacity }, uDrift: { value: drift }, uScale: { value: 1000 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aRnd; uniform float uTime; uniform float uSize; uniform float uDrift; uniform float uScale;
      varying float vA;
      void main(){
        vec3 p = position;
        float t = uTime * uDrift;
        p += vec3(sin(t*1.7 + aRnd.x*40.0), cos(t*1.3 + aRnd.y*40.0), sin(t*1.1 + aRnd.z*40.0)) * (0.25 + aRnd.w*0.5);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = uSize * uScale / -mv.z * (0.4 + aRnd.w);
        vA = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * (0.5 + aRnd.y) + aRnd.x * 30.0));
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uOpacity; varying float vA;
      void main(){
        vec2 q = gl_PointCoord - 0.5; float d = length(q) * 2.0;
        float a = smoothstep(1.0, 0.0, d); a *= a;
        gl_FragColor = vec4(uColor, a * vA * uOpacity);
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.userData.update = (t, h) => {
    mat.uniforms.uTime.value = t;
    mat.uniforms.uScale.value = h * 0.9;
  };
  return pts;
}

// Studio-style environment map for glossy reflections: a gradient dome plus a few soft boxes.
export function makeStudioEnv(renderer, { top = 0x0a1a33, bottom = 0x02060d, boxes = [] } = {}) {
  const s = new THREE.Scene();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(20, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { top: { value: new THREE.Color(top) }, bottom: { value: new THREE.Color(bottom) } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ gl_FragColor = vec4(mix(bottom, top, smoothstep(-0.6,0.9,vP.y)),1.0); }',
    })
  );
  s.add(dome);
  for (const b of boxes) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(b.w, b.h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(b.color).multiplyScalar(b.intensity ?? 1), side: THREE.DoubleSide })
    );
    m.position.set(...b.pos);
    m.lookAt(0, 0, 0);
    s.add(m);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0.02);
  pm.dispose();
  return rt.texture;
}

export function roundedRectShape(w, h, r) {
  const x = -w / 2, y = -h / 2;
  const s = new THREE.Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - r);
  s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + h);
  s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r);
  s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

export function roundedPlane(w, h, r, seg = 6) {
  const g = new THREE.ShapeGeometry(roundedRectShape(w, h, r), seg);
  // normalised UVs across the whole rectangle
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getY(i) / h + 0.5);
  return g;
}

export function roundedBox(w, h, d, r) {
  const g = new THREE.ExtrudeGeometry(roundedRectShape(w, h, r), {
    depth: d - 2 * Math.min(r, d / 2.1), bevelEnabled: true, bevelThickness: Math.min(r, d / 2.1), bevelSize: Math.min(r, d / 2.1) * 0.9,
    bevelSegments: 3, curveSegments: 6,
  });
  g.translate(0, 0, -(d - 2 * Math.min(r, d / 2.1)) / 2);
  return g;
}

export function lookAtLerp(camera, target) {
  camera.lookAt(target);
}
