import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { noise3, smoothstep, mulberry32, clamp } from './util.js';

// Procedural anatomical brain: two hemispheres, longitudinal fissure, Sylvian and
// central sulci, fine gyral folding, cerebellum and brainstem. Built once, shared.

function distToPolyline(p, pts) {
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
    const apx = p.x - a[0], apy = p.y - a[1], apz = p.z - a[2];
    const t = clamp((apx * abx + apy * aby + apz * abz) / (abx * abx + aby * aby + abz * abz));
    const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
    best = Math.min(best, Math.sqrt(dx * dx + dy * dy + dz * dz));
  }
  return best;
}

// Landmarks are in the right hemisphere (x>0); mirrored for the left.
const SYLVIAN = [[0.62, -0.28, 0.62], [0.86, -0.1, 0.34], [0.93, 0.03, 0.0], [0.86, 0.22, -0.34], [0.72, 0.5, -0.6]];
const CENTRAL = [[0.06, 0.98, 0.12], [0.34, 0.9, 0.1], [0.6, 0.72, 0.06], [0.85, 0.46, 0.0]];
const PRECENTRAL = [[0.1, 0.95, 0.42], [0.4, 0.82, 0.4], [0.72, 0.6, 0.34], [0.9, 0.3, 0.3]];
const TEMPORAL = [[0.72, -0.4, 0.55], [0.86, -0.36, 0.1], [0.78, -0.4, -0.45]];

export function brainPoint(d, out = {}) {
  const sx = d.x >= 0 ? 1 : -1;
  const ax = Math.abs(d.x);
  const m = { x: ax, y: d.y, z: d.z }; // mirrored into the right hemisphere

  // --- macro shape ---
  const front = smoothstep(0.1, 1.0, d.z);
  const back = smoothstep(-0.1, -1.0, d.z);
  const low = smoothstep(0.05, -0.8, d.y);
  let rx = 0.70 * (1 - 0.14 * front - 0.10 * back);
  let ry = 0.60 * (1 - 0.08 * back);
  let rz = 1.0;
  let yv = d.y;
  if (yv < 0) yv *= 0.86;                          // fuller underside
  // temporal lobes bulge low and lateral
  const tl = Math.exp(-(((ax - 0.74) / 0.34) ** 2 + ((d.y + 0.42) / 0.30) ** 2 + ((d.z - 0.22) / 0.55) ** 2));
  // occipital pole gently pointed and lower
  const oc = Math.exp(-(((d.z + 1.0) / 0.35) ** 2));
  let r = 1.0 + 0.13 * tl - 0.05 * oc;
  // the base of the brain is hollowed along the midline (brainstem, orbital surface)
  r -= 0.14 * Math.exp(-((ax / 0.30) ** 2)) * smoothstep(-0.45, -0.95, d.y);

  // hemisphere split: push the two halves apart and carve the longitudinal fissure
  const gap = 0.012;
  const fissureW = 0.040;
  const fissure = Math.exp(-((d.x / fissureW) ** 2)) * smoothstep(-0.55, 0.15, d.y);
  r -= 0.10 * fissure;

  // --- gyral folding ---
  // Smooth, broad meandering gyri: valleys follow the zero level-set of a domain-warped
  // noise field, with a wide smooth profile so the mesh resolves them cleanly.
  const px = d.x, py = d.y, pz = d.z;
  const w1 = noise3(px * 1.1 + 4, py * 1.1, pz * 1.1);
  const w2 = noise3(px * 1.1, py * 1.1 + 9, pz * 1.1 + 2);
  const w3 = noise3(px * 1.1 + 7, py * 1.1 + 3, pz * 1.1 + 5);
  const F = 2.7;
  const qx = px * F + w1 * 0.85, qy = py * F + w2 * 0.85, qz = pz * F + w3 * 0.85;
  const n1 = noise3(qx, qy, qz);
  const v1 = Math.exp(-((n1 / 0.16) ** 2));
  const n2 = noise3(qx * 1.9 + 11, qy * 1.9, qz * 1.9 + 5);
  const v2 = Math.exp(-((n2 / 0.18) ** 2)) * 0.5;
  let valley = Math.max(v1, v2);

  // major sulci
  const dS = distToPolyline(m, SYLVIAN);
  const sylv = Math.exp(-((dS / 0.05) ** 2));
  const dC = distToPolyline(m, CENTRAL);
  const cent = Math.exp(-((dC / 0.032) ** 2));
  const dP = distToPolyline(m, PRECENTRAL);
  const pre = Math.exp(-((dP / 0.028) ** 2)) * 0.7;
  const dT = distToPolyline(m, TEMPORAL);
  const temp = Math.exp(-((dT / 0.034) ** 2)) * 0.8;
  const majors = Math.max(sylv, cent, pre, temp);
  const depth = 0.040 * v1 + 0.016 * v2 + 0.12 * sylv + 0.050 * cent + 0.032 * pre + 0.032 * temp;
  // rounded crowns: gyri bulge slightly where valleys are absent
  const crown = 0.014 * (1 - valley);
  const fold = (1 - 0.7 * fissure) * depth;
  r += crown - fold;
  valley = Math.max(valley * (1 - 0.7 * fissure), majors);

  out.valley = clamp(valley);
  out.pos = [
    d.x * rx * r + sx * gap,
    yv * ry * r,
    d.z * rz * r,
  ];
  out.fissure = fissure;
  return out;
}


// Taubin smoothing (lambda|mu) over the indexed mesh: removes the triangle-scale stair-steps
// on steep sulcal walls without shrinking the overall shape.
function taubinSmooth(geo, iterations = 3, lambda = 0.5, mu = -0.53) {
  const pos = geo.attributes.position;
  const n = pos.count;
  const idx = geo.index.array;
  const deg = new Uint32Array(n + 1);
  for (let i = 0; i < idx.length; i += 3) {
    deg[idx[i]] += 2; deg[idx[i + 1]] += 2; deg[idx[i + 2]] += 2;
  }
  const start = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i] + deg[i];
  const fill = new Uint32Array(n);
  const adj = new Uint32Array(start[n]);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    adj[start[a] + fill[a]++] = b; adj[start[a] + fill[a]++] = c;
    adj[start[b] + fill[b]++] = a; adj[start[b] + fill[b]++] = c;
    adj[start[c] + fill[c]++] = a; adj[start[c] + fill[c]++] = b;
  }
  const a = pos.array;
  const tmp = new Float32Array(a.length);
  const pass = (k) => {
    for (let i = 0; i < n; i++) {
      let sx = 0, sy = 0, sz = 0;
      const s0 = start[i], s1 = start[i + 1];
      for (let j = s0; j < s1; j++) {
        const q = adj[j] * 3;
        sx += a[q]; sy += a[q + 1]; sz += a[q + 2];
      }
      const cnt = s1 - s0;
      tmp[i * 3] = a[i * 3] + k * (sx / cnt - a[i * 3]);
      tmp[i * 3 + 1] = a[i * 3 + 1] + k * (sy / cnt - a[i * 3 + 1]);
      tmp[i * 3 + 2] = a[i * 3 + 2] + k * (sz / cnt - a[i * 3 + 2]);
    }
    a.set(tmp);
  };
  for (let it = 0; it < iterations; it++) { pass(lambda); pass(mu); }
  pos.needsUpdate = true;
}

export function buildCerebrum(detail = 80) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-4);
  const n = g.attributes.position.count;
  const pos = g.attributes.position;
  const col = new Float32Array(n * 3);
  const valleyAttr = new Float32Array(n);
  const d = new THREE.Vector3();
  const tmp = {};
  const rnd = mulberry32(5);
  for (let i = 0; i < n; i++) {
    d.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
    brainPoint(d, tmp);
    pos.setXYZ(i, tmp.pos[0], tmp.pos[1], tmp.pos[2]);
    const v = tmp.valley;
    valleyAttr[i] = v;
    // wet pink-grey tissue; sulci darker and redder, crowns paler
    const tone = 0.52 + 0.48 * (1 - v);
    const warm = noise3(d.x * 3, d.y * 3, d.z * 3) * 0.04;
    const t2 = Math.pow(tone, 1.35);
    col[i * 3] = (0.84 + warm) * t2;
    col[i * 3 + 1] = (0.52 + warm * 0.7) * t2 * (0.9 + 0.1 * (1 - v));
    col[i * 3 + 2] = (0.49 + warm * 0.5) * t2 * (0.9 + 0.1 * (1 - v));
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aValley', new THREE.BufferAttribute(valleyAttr, 1));
  taubinSmooth(g, 4);
  g.computeVertexNormals();
  return g;
}

function buildCerebellum(detail = 40) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-4);
  const pos = g.attributes.position;
  const n = pos.count;
  const col = new Float32Array(n * 3);
  const valleyAttr = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // folia: fine horizontal ridges that curve with the surface
    const ridge = Math.sin((y * 0.9 + 0.12 * Math.sin(x * 5) + 0.1 * noise3(x * 2, y, z * 2)) * 46);
    const v = smoothstep(0.55, 1.0, -ridge);
    const mid = Math.exp(-((x / 0.08) ** 2));
    const r = 1 - 0.05 * v - 0.05 * mid;
    // ellipsoid 0.50 x 0.30 x 0.34
    pos.setXYZ(i, x * 0.44 * r, y * 0.23 * r, z * 0.30 * r);
    valleyAttr[i] = v;
    const tone = 0.5 + 0.5 * (1 - v);
    col[i * 3] = 0.82 * tone;
    col[i * 3 + 1] = 0.58 * tone;
    col[i * 3 + 2] = 0.56 * tone;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aValley', new THREE.BufferAttribute(valleyAttr, 1));
  g.computeVertexNormals();
  return g;
}

export function brainMaterial({ glow = 1, rim = new THREE.Color(0x3aa8ff), rimPower = 2.6, rimStrength = 0.8, key = null } = {}) {
  const mat = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.5, metalness: 0.0, clearcoat: 0.55, clearcoatRoughness: 0.28,
    envMapIntensity: 0.9,
  });
  const seeds = [];
  const rnd = mulberry32(21);
  for (let i = 0; i < 8; i++) {
    // seed points on the cortex (hemisphere surface), scattered
    const th = rnd() * Math.PI * 2, ph = Math.acos(2 * rnd() - 1);
    const d = new THREE.Vector3(Math.sin(ph) * Math.cos(th), Math.abs(Math.cos(ph)) * 0.9, Math.sin(ph) * Math.sin(th)).normalize();
    const tmp = {};
    brainPoint(d, tmp);
    seeds.push(new THREE.Vector3(...tmp.pos));
  }
  const uniforms = {
    uTime: { value: 0 },
    uGlow: { value: glow },
    uSeeds: { value: seeds },
    uRim: { value: rim },
    uRimPower: { value: rimPower },
    uRimStrength: { value: rimStrength },
    uPulseColor: { value: new THREE.Color(0.06, 0.5, 1.0) },
  };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aValley; varying float vValley; varying vec3 vObj;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvValley = aValley; vObj = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime; uniform float uGlow; uniform vec3 uSeeds[8]; uniform vec3 uRim; uniform float uRimPower; uniform float uRimStrength; uniform vec3 uPulseColor;
        varying float vValley; varying vec3 vObj;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float act = 0.0;
          for (int i = 0; i < 8; i++) {
            float ph = fract(uTime * 0.14 + float(i) * 0.1337);
            float dist = distance(vObj, uSeeds[i]);
            float ring = exp(-pow((dist - ph * 2.1) / 0.10, 2.0));
            act += ring * (1.0 - ph) * (1.0 - ph) * smoothstep(0.0, 0.08, ph);
          }
          float tw = 0.5 + 0.5 * sin(uTime * 1.6 + vObj.x * 13.0 + vObj.y * 9.0 + vObj.z * 11.0);
          float basal = 0.05 * vValley * tw;
          totalEmissiveRadiance += uPulseColor * uGlow * (min(act, 0.85) * (0.12 + 1.0 * vValley) + basal);
          float fr = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), uRimPower);
          totalEmissiveRadiance += uRim * fr * uRimStrength;
        }`);
  };
  return mat;
}

export function buildBrain({ detail = 80, material } = {}) {
  const group = new THREE.Group();
  const mat = material ?? brainMaterial();
  const cerebrum = new THREE.Mesh(buildCerebrum(detail), mat);
  group.add(cerebrum);
  const cb = new THREE.Mesh(buildCerebellum(Math.max(24, detail >> 1)), mat);
  cb.position.set(0, -0.38, -0.62);
  cb.rotation.x = 0.35;
  group.add(cb);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.10, 0.02),
    new THREE.Vector3(0, -0.40, -0.14),
    new THREE.Vector3(0, -0.68, -0.30),
    new THREE.Vector3(0, -0.98, -0.42),
  ]);
  const TUB = 28, RAD = 20;
  const stemGeo = new THREE.TubeGeometry(curve, TUB, 1, RAD, false);
  const sp = stemGeo.attributes.position;
  const cols = new Float32Array(sp.count * 3);
  const val = new Float32Array(sp.count);
  for (let i = 0; i < sp.count; i++) {
    const ring = Math.floor(i / (RAD + 1));
    const u = ring / TUB;
    const c = curve.getPointAt(u);
    const taper = 0.17 - 0.09 * smoothstep(0.1, 1.0, u) + 0.02 * Math.exp(-(((u - 0.35) / 0.12) ** 2)); // pons bulge
    sp.setXYZ(i, c.x + (sp.getX(i) - c.x) * taper, c.y + (sp.getY(i) - c.y) * taper, c.z + (sp.getZ(i) - c.z) * taper);
    cols[i * 3] = 0.86; cols[i * 3 + 1] = 0.66; cols[i * 3 + 2] = 0.62;
  }
  stemGeo.computeVertexNormals();
  stemGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  stemGeo.setAttribute('aValley', new THREE.BufferAttribute(val, 1));
  const stem = new THREE.Mesh(stemGeo, mat);
  group.add(stem);
  group.userData.material = mat;
  return group;
}

// Glowing "connectome" arcs hovering around the cortex with travelling pulses.
export function buildConnectome({ count = 260, seed = 8, color = 0x4fc3ff, reach = 0.28 } = {}) {
  const rnd = mulberry32(seed);
  const verts = [], tAttr = [], offAttr = [], spdAttr = [];
  const seg = 36;
  const pts = [];
  for (let i = 0; i < 700; i++) {
    const th = rnd() * Math.PI * 2, ph = Math.acos(2 * rnd() - 1);
    const d = new THREE.Vector3(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th)).normalize();
    if (d.y < -0.35) continue;
    const t = {};
    brainPoint(d, t);
    pts.push(new THREE.Vector3(...t.pos));
  }
  for (let i = 0; i < count; i++) {
    const a = pts[Math.floor(rnd() * pts.length)];
    let b = pts[Math.floor(rnd() * pts.length)];
    for (let tries = 0; tries < 6; tries++) {
      const dd = a.distanceTo(b);
      if (dd > 0.4 && dd < 1.6) break;
      b = pts[Math.floor(rnd() * pts.length)];
    }
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const dist = a.distanceTo(b);
    const ctrl = mid.clone().normalize().multiplyScalar(mid.length() + reach * (0.9 + dist * 1.1));
    const curve = new THREE.QuadraticBezierCurve3(a.clone().multiplyScalar(1.02), ctrl, b.clone().multiplyScalar(1.02));
    const off = rnd(), spd = 0.12 + rnd() * 0.25;
    const p = curve.getPoints(seg);
    for (let k = 0; k < seg; k++) {
      verts.push(p[k].x, p[k].y, p[k].z, p[k + 1].x, p[k + 1].y, p[k + 1].z);
      tAttr.push(k / seg, (k + 1) / seg);
      offAttr.push(off, off);
      spdAttr.push(spd, spd);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('aT', new THREE.Float32BufferAttribute(tAttr, 1));
  geo.setAttribute('aOff', new THREE.Float32BufferAttribute(offAttr, 1));
  geo.setAttribute('aSpd', new THREE.Float32BufferAttribute(spdAttr, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uOpacity: { value: 1 } },
    vertexShader: `attribute float aT; attribute float aOff; attribute float aSpd; uniform float uTime; varying float vP; varying float vT;
      void main(){ vT = aT; vP = fract(uTime * aSpd + aOff); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uColor; uniform float uOpacity; varying float vP; varying float vT;
      void main(){
        float d = abs(vT - vP); d = min(d, 1.0 - d);
        float pulse = exp(-d * d * 900.0);
        float base = 0.10 * sin(3.14159 * vT);
        gl_FragColor = vec4(uColor, (base + pulse * 0.9) * uOpacity);
      }`,
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  return lines;
}
