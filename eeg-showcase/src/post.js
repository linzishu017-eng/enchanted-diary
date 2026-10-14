import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { TexturePass } from 'three/addons/postprocessing/TexturePass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const FULLSCREEN_VS = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// Blends two rendered scenes. Modes:
//  0 dissolve   1 dip through bright light   2 push-in zoom dissolve   3 glitch cut
const MIX_FS = /* glsl */ `
precision highp float;
uniform sampler2D tA; uniform sampler2D tB;
uniform float uMix; uniform int uMode; uniform float uSeed;
varying vec2 vUv;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec2 uv = vUv;
  vec4 a, b;
  float m = uMix;
  if (uMode == 2) {
    vec2 c = vec2(0.5);
    vec2 ua = c + (uv - c) / (1.0 + 0.35 * m);
    vec2 ub = c + (uv - c) * (1.0 + 0.35 * (1.0 - m));
    a = texture2D(tA, ua); b = texture2D(tB, ub);
  } else if (uMode == 3) {
    float row = floor(uv.y * 36.0);
    float jitter = (hash(vec2(row, uSeed)) - 0.5) * 0.08 * sin(3.14159 * m) ;
    vec2 ua = uv + vec2(jitter, 0.0);
    a = texture2D(tA, ua); b = texture2D(tB, ua);
    float th = hash(vec2(row, uSeed + 3.0));
    m = step(th, m);
  } else {
    a = texture2D(tA, uv); b = texture2D(tB, uv);
  }
  vec3 col;
  if (uMode == 1) {
    float k = exp(-pow((m - 0.5) / 0.13, 2.0));  // narrow flash at the midpoint
    col = mix(a.rgb, b.rgb, smoothstep(0.40, 0.60, m)) + vec3(0.62, 0.82, 1.25) * k * 1.15;
  } else {
    col = mix(a.rgb, b.rgb, smoothstep(0.0, 1.0, m));
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

const GRADE_FS = /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse;
uniform float uTime; uniform float uFade; uniform float uGlitch; uniform float uFlash;
uniform float uGrain; uniform float uVignette; uniform float uCA; uniform vec3 uTint; uniform float uLift;
uniform vec2 uRes;
varying vec2 vUv;
float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
vec3 sampleCA(vec2 uv, float amt){
  vec2 d = (uv - 0.5);
  vec2 off = d * amt;
  return vec3(texture2D(tDiffuse, uv + off).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - off).b);
}
void main(){
  vec2 uv = vUv;
  float g = uGlitch;
  if (g > 0.001) {
    float row = floor(uv.y * 48.0 + floor(uTime * 24.0) * 7.0);
    float r = hash(vec2(row, floor(uTime * 24.0)));
    float blk = step(0.84 - 0.25 * g, r);
    uv.x += blk * (hash(vec2(row, 9.0 + floor(uTime * 24.0))) - 0.5) * 0.12 * g;
    uv.y += step(0.985 - 0.02 * g, hash(vec2(floor(uTime * 24.0), 4.0))) * 0.03 * g;
  }
  float ca = uCA + g * 0.012;
  vec3 col = sampleCA(uv, ca);
  // gentle filmic colour grade: cool shadows, neutral highlights
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, col * uTint, (1.0 - smoothstep(0.0, 0.6, l)) * 0.6);
  col += uLift * vec3(0.4, 0.7, 1.0) * (1.0 - l);
  col = mix(vec3(l), col, 1.04);
  // glitch colour scan-lines
  if (g > 0.001) {
    float scan = 0.5 + 0.5 * sin(vUv.y * uRes.y * 1.5);
    col *= 1.0 - 0.10 * g * scan;
    col += vec3(0.5, 0.0, 0.05) * g * 0.12 * hash(vec2(floor(vUv.y * 90.0), floor(uTime * 12.0)));
  }
  // vignette
  vec2 q = vUv - 0.5; q.x *= uRes.x / uRes.y;
  float v = smoothstep(1.05, 0.25, length(q) * 1.15);
  col *= mix(1.0 - uVignette, 1.0, v);
  // film grain, also dithers gradients to avoid banding
  float n = hash(vUv * uRes + fract(uTime * 7.31) * 71.0) - 0.5;
  col += n * uGrain;
  col += uFlash;
  col *= uFade;
  gl_FragColor = vec4(col, 1.0);
}
`;

export class Post {
  constructor(renderer, w, h) {
    this.renderer = renderer;
    this.w = w;
    this.h = h;
    const mk = () =>
      new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        samples: 4,
        depthBuffer: true,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    this.rtA = mk();
    this.rtB = mk();
    this.rtMix = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });

    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.mixMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VS,
      fragmentShader: MIX_FS,
      uniforms: {
        tA: { value: null }, tB: { value: null }, uMix: { value: 0 }, uMode: { value: 0 }, uSeed: { value: 0 },
      },
      depthTest: false, depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mixMat);
    this.quadScene.add(this.quad);

    this.composer = new EffectComposer(
      renderer,
      new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType })
    );
    this.composer.setSize(w, h);
    this.composer.setPixelRatio(1);
    this.texPass = new TexturePass(this.rtMix.texture);
    this.composer.addPass(this.texPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.55, 0.65, 0.82);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.gradePass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null }, uTime: { value: 0 }, uFade: { value: 1 }, uGlitch: { value: 0 },
        uFlash: { value: 0 }, uGrain: { value: 0.035 }, uVignette: { value: 0.45 }, uCA: { value: 0.0025 },
        uTint: { value: new THREE.Vector3(0.9, 1.0, 1.12) }, uLift: { value: 0.0 },
        uRes: { value: new THREE.Vector2(w, h) },
      },
      vertexShader: FULLSCREEN_VS.replace('gl_Position = vec4(position.xy, 0.0, 1.0);', 'gl_Position = vec4(position.xy, 0.0, 1.0);'),
      fragmentShader: GRADE_FS,
    });
    this.composer.addPass(this.gradePass);
  }

  renderScene(shot, rt) {
    const r = this.renderer;
    r.setRenderTarget(rt);
    r.setClearColor(shot.clearColor ?? 0x000000, 1);
    r.clear(true, true, true);
    r.render(shot.scene, shot.camera);
    r.setRenderTarget(null);
  }

  // a, b: shots (b optional). mix 0..1, mode: see MIX_FS
  render({ a, b, mix = 0, mode = 0, seed = 0, fx, time }) {
    this.renderScene(a, this.rtA);
    if (b) this.renderScene(b, this.rtB);
    this.mixMat.uniforms.tA.value = this.rtA.texture;
    this.mixMat.uniforms.tB.value = b ? this.rtB.texture : this.rtA.texture;
    this.mixMat.uniforms.uMix.value = b ? mix : 0;
    this.mixMat.uniforms.uMode.value = mode;
    this.mixMat.uniforms.uSeed.value = seed;
    this.renderer.setRenderTarget(this.rtMix);
    this.renderer.render(this.quadScene, this.quadCam);
    this.renderer.setRenderTarget(null);

    this.bloom.strength = fx.bloom;
    this.bloom.radius = fx.bloomRadius;
    this.bloom.threshold = fx.bloomThreshold;
    const u = this.gradePass.uniforms;
    u.uTime.value = time;
    u.uFade.value = fx.fade;
    u.uGlitch.value = fx.glitch;
    u.uFlash.value = fx.flash;
    u.uGrain.value = fx.grain;
    u.uVignette.value = fx.vignette;
    u.uCA.value = fx.ca;
    u.uLift.value = fx.lift;
    this.composer.render();
  }
}
