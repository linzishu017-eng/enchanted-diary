import * as THREE from 'three';
import { buildBrain, buildConnectome, brainMaterial } from '../brain.js';
import { glowSprite, makeDust } from '../gfx.js';
import { smoothstep, lerp, easeInOut, mulberry32, wobble, pulse } from '../util.js';

// Shot 1: a living brain emerging from darkness - cortex pulses, connectome arcs,
// memory motes drifting off the frontal and temporal regions.
export function createBrainShot(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02050b);
  scene.environment = ctx.envDark;
  scene.environmentIntensity = 0.22;
  scene.fog = new THREE.FogExp2(0x02060f, 0.07);

  const camera = new THREE.PerspectiveCamera(30, ctx.aspect, 0.1, 60);

  const mat = brainMaterial({ glow: 1.7, rimStrength: 0.45, rimPower: 2.8 });
  const brain = buildBrain({ detail: 150, material: mat });
  brain.scale.setScalar(1.18);
  scene.add(brain);

  const conn = buildConnectome({ count: 70, color: 0x58c8ff, reach: 0.34 });
  conn.scale.setScalar(1.18);
  scene.add(conn);

  // lights
  scene.add(new THREE.HemisphereLight(0x2a5ea8, 0x050a14, 0.35));
  const key = new THREE.SpotLight(0xffe8dc, 17, 0, 0.55, 0.9, 1.6);
  key.position.set(3.2, 3.6, 4.0);
  key.target.position.set(0, 0, 0);
  scene.add(key, key.target);
  const rimL = new THREE.PointLight(0x2f9bff, 16, 0, 1.8);
  rimL.position.set(-3.8, 1.4, -3.0);
  const rimR = new THREE.PointLight(0x6fe0ff, 12, 0, 1.8);
  rimR.position.set(3.6, 0.6, -3.4);
  const under = new THREE.PointLight(0x1d5fd1, 5, 0, 1.8);
  under.position.set(0, -3.0, 1.5);
  scene.add(rimL, rimR, under);

  // atmosphere
  const halo = glowSprite(0x1b6fe0, 11, 0.55);
  halo.position.set(0.2, 0.1, -3.6);
  scene.add(halo);
  const halo2 = glowSprite(0x38c6ff, 4.6, 0.22);
  halo2.position.set(0, 0, -1.4);
  scene.add(halo2);
  const dust = makeDust({ count: 900, radius: [1.8, 6.5], seed: 12, color: 0x8fd0ff, size: 0.028, opacity: 0.55, drift: 0.12 });
  scene.add(dust);

  // memory motes: small luminous orbs lifting off the cortex
  const moteCount = 70;
  const rnd = mulberry32(77);
  const moteSeed = [];
  for (let i = 0; i < moteCount; i++) {
    const th = rnd() * Math.PI * 2, ph = Math.acos(rnd() * 1.6 - 0.8);
    moteSeed.push({ d: new THREE.Vector3(Math.sin(ph) * Math.cos(th), Math.cos(ph) * 0.8 + 0.2, Math.sin(ph) * Math.sin(th)).normalize(), off: rnd(), spd: 0.06 + rnd() * 0.1, sz: 0.018 + rnd() * 0.035 });
  }
  const motes = new THREE.Group();
  const moteSprites = moteSeed.map((m) => {
    const s = glowSprite(0x6fd4ff, 0.1, 0.9);
    motes.add(s);
    return s;
  });
  scene.add(motes);

  const shot = {
    id: 'brain', scene, camera, clearColor: 0x02050b,
    update(lt) {
      mat.userData.uniforms.uTime.value = lt + 3.0;
      conn.material.uniforms.uTime.value = lt + 2.0;
      conn.material.uniforms.uOpacity.value = smoothstep(0.8, 3.2, lt) * 0.85;
      dust.userData.update(lt, ctx.h);

      // slow orbit + push-in with a hint of handheld drift
      const dbg = window.__dbg;
      const u = lt / 9.6;
      const az = lerp(-0.62, 0.42, easeInOut(Math.min(1, u)));
      const R = lerp(5.6, 4.3, easeInOut(Math.min(1, u)));
      const el = lerp(0.20, 0.34, u) + wobble(lt * 0.25, 1) * 0.015;
      camera.position.set(Math.sin(az) * R, Math.sin(el) * R + 0.1, Math.cos(az) * R);
      if (dbg && dbg.az !== undefined) {
        const R2 = dbg.R ?? 4, e2 = dbg.el ?? 0.1;
        camera.position.set(Math.sin(dbg.az) * R2 * Math.cos(e2), Math.sin(e2) * R2, Math.cos(dbg.az) * R2 * Math.cos(e2));
      }
      camera.lookAt(0.0 + wobble(lt * 0.2, 2) * 0.02, 0.02, 0);
      camera.fov = 30;
      camera.updateProjectionMatrix();

      brain.rotation.y = lt * 0.03;
      conn.rotation.y = brain.rotation.y;
      const breathe = 1 + Math.sin(lt * 1.1) * 0.0035;
      brain.scale.setScalar(1.18 * breathe);

      for (let i = 0; i < moteCount; i++) {
        const m = moteSeed[i];
        const p = (lt * m.spd + m.off) % 1;
        const r = 1.12 + p * 1.5;
        const d = m.d;
        const sp = moteSprites[i];
        sp.position.set(d.x * r * 0.9 + Math.sin(lt * 0.7 + m.off * 20) * 0.06, d.y * r * 0.8 + p * 0.55, d.z * r + Math.cos(lt * 0.6 + m.off * 9) * 0.06);
        sp.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), brain.rotation.y);
        const a = Math.sin(Math.PI * p);
        sp.material.opacity = a * 0.9 * smoothstep(0.6, 2.5, lt);
        sp.scale.setScalar(m.sz * (0.5 + a));
      }
      halo.material.opacity = 0.42 + Math.sin(lt * 0.9) * 0.05;
      key.intensity = 17 * smoothstep(0.2, 2.8, lt);
      mat.userData.uniforms.uGlow.value = 1.7 * smoothstep(0.4, 3.0, lt);
    },
    fx: (lt) => ({ bloom: 0.62, bloomRadius: 0.7, bloomThreshold: 0.72, vignette: 0.5 }),
  };
  return shot;
}
