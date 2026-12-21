// Atmosphere: the light, air and lens the cinematic camera looks through.
//
//  * golden-hour light: a low warm sun with long shadows, cool violet fill in
//    the shade (teal-and-orange, the superhero-poster palette)
//  * a sky with a real sun in it: warm haze on the horizon, a glowing halo,
//    and a fog that matches it so the skyline dissolves into the light
//  * drifting motes of light in the air around the lens
//  * powers and explosions throw coloured light onto the street
//  * a lens: soft bloom on everything bright (sun, fire, sparks, rim light),
//    a gentle highlight roll-off, a split-tone grade and a chromatic fringe
//    on hard impacts and at super speed
//
// The post chain is optional: it switches itself off on devices that can't
// keep the frame rate (#nopost forces it off, #post forces it on).
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { TOON_ON } from './toon.js';

const HASH = typeof location !== 'undefined' ? location.hash + location.search : '';
// Whether the post chain will draw the frame. The canvas then doesn't need
// its own multisampled framebuffer (the chain's render target anti-aliases).
export const POST_WANTED = TOON_ON && !/nopost/.test(HASH);

export const LOOK = {
  sunDir: new THREE.Vector3(70, 52, 52).normalize(),   // ~31 degrees up: long, raking shadows
  sun: 0xffcc96, sunI: 2.3,
  hemiSky: 0xbcc8ff, hemiGround: 0xa08cb4, hemiI: 1.65,
  zenith: 0x2f5fc4, mid: 0x86aee8, horizon: 0xf1d3c6, glow: 0xffb066,
  fog: 0xecd2c9, fogNear: 34, fogFar: 146,
  cloud: 0xffe7d8,
  bloom: { strength: 0.42, radius: 0.62, threshold: 0.92 },
};

const SKY_R = 195;   // camera far plane is 200

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const SKY_FRAG = /* glsl */`
uniform vec3 uZenith, uMid, uHorizon, uGlow, uSunDir;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float s = max(dot(d, uSunDir), 0.0);
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.3, h));
  col = mix(col, uZenith, smoothstep(0.25, 1.0, h));
  // warm band along the horizon, strongest under the sun
  float band = (1.0 - smoothstep(0.0, 0.34, abs(h))) * (0.3 + 0.7 * pow(s, 3.0));
  col = mix(col, uGlow, band * 0.7);
  // halo, then the sun itself (bright enough to bloom)
  col += uGlow * (pow(s, 7.0) * 0.5 + pow(s, 60.0) * 0.9);
  col += vec3(1.0, 0.95, 0.86) * smoothstep(0.99925, 0.99965, s) * 3.0;
  // below the horizon: the haze the fog fades into
  col = mix(col, uHorizon, smoothstep(0.0, -0.1, h));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

const MOTE_VERT = /* glsl */`
uniform float uTime, uBox, uScale;
uniform vec3 uCam;
attribute float aSeed;
varying float vA;
void main() {
  vec3 p = position;
  p += vec3(sin(uTime * 0.13 + aSeed * 6.0) * 1.6, uTime * 0.16 * (0.4 + fract(aSeed * 7.0)), cos(uTime * 0.11 + aSeed * 4.0) * 1.6);
  p += vec3(uTime * 0.35, 0.0, uTime * 0.22);
  p = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5 + uCam;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float d = -mv.z;
  vA = smoothstep(0.8, 3.5, d) * (1.0 - smoothstep(uBox * 0.28, uBox * 0.5, d)) * (0.5 + 0.5 * sin(uTime * 1.3 + aSeed * 40.0));
  gl_PointSize = uScale * (0.5 + fract(aSeed * 13.0)) / max(d, 0.5);
  gl_Position = projectionMatrix * mv;
}`;
const MOTE_FRAG = /* glsl */`
uniform vec3 uColor;
varying float vA;
void main() {
  float r = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, r);
  gl_FragColor = vec4(uColor * a * a * vA, 1.0);
  #include <colorspace_fragment>
}`;

// final lens: highlight roll-off, encode, grade, fringe, dither
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    tBloom: { value: null },
    uBloom: { value: 1 },
    uExposure: { value: 1.0 },
    uSat: { value: 1.08 },
    uContrast: { value: 1.06 },
    uShadow: { value: new THREE.Vector3(-0.012, 0.0, 0.03) },
    uHigh: { value: new THREE.Vector3(0.028, 0.012, -0.022) },
    uFringe: { value: 0 },
    uAspect: { value: 1.7 },
    uImpact: { value: 0 },
    uImpactTint: { value: new THREE.Vector3(1, 0.85, 0.5) },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, tBloom;
    uniform float uBloom;
    uniform float uExposure, uSat, uContrast, uFringe, uAspect;
    uniform vec3 uShadow, uHigh, uImpactTint;
    uniform float uImpact;
    varying vec2 vUv;
    vec3 enc(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
    // scene + bloom (the bloom pass used to add this in its own full-screen pass)
    vec3 src(vec2 uv) { return texture2D(tDiffuse, uv).rgb + uBloom * texture2D(tBloom, uv).rgb; }
    void main() {
      vec2 cc = vUv - 0.5;
      vec3 col;
      if (uFringe > 0.0005) {
        vec2 off = cc * dot(cc * vec2(uAspect, 1.0), cc * vec2(uAspect, 1.0)) * uFringe;
        col = vec3(src(vUv - off).r, src(vUv).g, src(vUv + off).b);
      } else {
        col = src(vUv);
      }
      col *= uExposure;
      // keep the cel palette as drawn below 0.8, roll the highlights off softly
      vec3 hi = 0.8 + 0.2 * (1.0 - exp(-(col - 0.8) * 5.0));
      col = mix(col, hi, step(0.8, col));
      col = enc(clamp(col, 0.0, 1.0));
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l), col, uSat);
      col = (col - 0.5) * uContrast + 0.5;
      col += uShadow * (1.0 - smoothstep(0.0, 0.55, l)) + uHigh * smoothstep(0.45, 1.0, l);
      // impact frame: for a couple of frames on the biggest hits the picture
      // snaps to three flat tones (ink, the hit's colour, paper), like a panel
      if (uImpact > 0.001) {
        float li = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 flat3 = li < 0.34 ? vec3(0.05, 0.04, 0.08) : (li < 0.8 ? uImpactTint : vec3(1.0, 0.98, 0.94));
        col = mix(col, flat3, uImpact);
      }
      col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }`,
};

export class Atmosphere {
  constructor({ scene, renderer, camera, world, fx, touch }) {
    this.scene = scene; this.renderer = renderer; this.camera = camera; this.world = world; this.fx = fx;
    this.touch = touch;
    this.time = 0;

    this.light(world);
    this.sky(world);
    this.motes();

    // one coloured flash light, always on (a fixed light count means no shader
    // recompiles; every lit pixel pays for it, so there's only the one)
    this.flashes = [];
    const l = new THREE.PointLight(0xffffff, 0, 18, 1.6);
    scene.add(l);
    this.flashes.push({ l, t: 0, dur: 1, i: 0 });

    // post chain
    const hash = HASH;
    this.forced = /[#?&]post\b/.test(hash);
    this.post = POST_WANTED;
    this.lite = false;
    this.fringe = 0;
    this.ema = 1 / 60;
    this.warm = 0;
    if (this.post) {
      try { this.buildPost(); } catch (e) { console.warn('post off', e); this.post = false; this.composer = null; }
    }
    this.fx.setLinearOutput?.(this.post);
  }

  light(world) {
    if (!TOON_ON) return;
    world.sunOffset = LOOK.sunDir.clone().multiplyScalar(110);
    world.sun.color.set(LOOK.sun);
    world.sun.intensity = LOOK.sunI;
    world.hemi.color.set(LOOK.hemiSky);
    world.hemi.groundColor.set(LOOK.hemiGround);
    world.hemi.intensity = LOOK.hemiI;
    this.scene.fog.color.set(LOOK.fog);
    this.scene.fog.near = LOOK.fogNear;
    this.scene.fog.far = LOOK.fogFar;
  }

  sky(world) {
    if (!TOON_ON || !world.skyDome) return;
    const dome = world.skyDome;
    dome.geometry.dispose();
    // centred on the lens (see update) with a radius just inside the far
    // plane, and drawn after the opaque scene with a depth test: the sky shader
    // then only runs on pixels where sky actually shows
    dome.geometry = new THREE.SphereGeometry(SKY_R, 48, 24);
    dome.renderOrder = 1;
    this.skyDome = dome;
    dome.material.dispose();
    dome.material = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
      uniforms: {
        uZenith: { value: new THREE.Color(LOOK.zenith) },
        uMid: { value: new THREE.Color(LOOK.mid) },
        uHorizon: { value: new THREE.Color(LOOK.horizon) },
        uGlow: { value: new THREE.Color(LOOK.glow) },
        uSunDir: { value: LOOK.sunDir },
      },
    });
    dome.userData.noOutline = true;
    for (const c of world.clouds || []) c.spr.material.color.set(LOOK.cloud);
  }

  // the lobby is a studio: no dust in the air there
  setStudio(on) { if (this.motePts) this.motePts.visible = !on; }

  motes() {
    const N = this.touch ? 90 : 170, BOX = 34;
    const pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = Math.random() * BOX; pos[i * 3 + 1] = Math.random() * BOX; pos[i * 3 + 2] = Math.random() * BOX;
      seed[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.moteU = {
      uTime: { value: 0 }, uBox: { value: BOX }, uScale: { value: 46 * this.renderer.getPixelRatio() },
      uCam: { value: new THREE.Vector3() }, uColor: { value: new THREE.Color(0xffe2b0).multiplyScalar(0.85) },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: MOTE_VERT, fragmentShader: MOTE_FRAG, uniforms: this.moteU,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.motePts = new THREE.Points(geo, mat);
    this.motePts.frustumCulled = false;
    this.motePts.userData.noOutline = true;
    this.motePts.renderOrder = 3;
    this.scene.add(this.motePts);
  }

  buildPost() {
    const r = this.renderer;
    const size = r.getSize(new THREE.Vector2());
    // the HDR target the scene is drawn into. On desktop it's multisampled and
    // replaces the canvas's own anti-aliasing (see POST_WANTED); phones skip
    // MSAA here (their pixel density hides the edges, and not every mobile GPU
    // can multisample a half-float buffer)
    const rt = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), {
      type: THREE.HalfFloatType, samples: this.touch ? 0 : 4,
    });
    this.composer = new EffectComposer(r, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const B = LOOK.bloom;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), B.strength, B.radius, B.threshold);
    // the glow is a wide blur: half resolution looks the same and costs a quarter
    const bs = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w, h) => bs(Math.max(2, Math.round(w * 0.5)), Math.max(2, Math.round(h * 0.5)));
    // skip the bloom's own full-screen additive blend: the grade adds it in
    // the same pass it already makes (identical result, one pass fewer)
    const q = this.bloom.fsQuad, qr = q.render.bind(q), blend = this.bloom.blendMaterial;
    this.bloomInGrade = true;
    q.render = (rr) => { if (q.material !== blend || !this.bloomInGrade) qr(rr); };
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.grade.uniforms.tBloom.value = this.bloom.renderTargetsHorizontal[0].texture;
    // it draws straight to the screen: no ping-pong, so the second full-size
    // buffer the composer keeps is never used (resize() shrinks it away)
    this.grade.needsSwap = false;
    this.composer.addPass(this.grade);
  }

  // A device that can't keep up loses the bloom first; the anti-aliasing and
  // the colour grade stay, so the look holds together.
  liteMode(why) {
    if (!this.post || this.lite) return;
    this.lite = true;
    this.bloom.enabled = false;
    this.grade.uniforms.uBloom.value = 0;
    console.info('cinematic bloom off:', why);
  }

  resize(w, h) {
    if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
      // nothing swaps (see buildPost), so the composer's write buffer is never
      // drawn into: keep it tiny instead of a second full-size MSAA HDR buffer
      this.composer.writeBuffer.setSize(1, 1);
      this.grade.uniforms.uAspect.value = w / Math.max(1, h);
    }
  }

  // a burst of coloured light at a point (a power going off, an explosion)
  // The brightest thing going keeps the light: a weaker flash (a punch, the
  // flame's flicker) doesn't stomp on an explosion that is still blazing.
  flash(x, y, z, color, intensity = 14, dur = 0.4, range = 16) {
    const f = this.flashes[0];
    const k = Math.max(0, 1 - f.t / f.dur);
    if (f.i * k * k > intensity * 1.1) return;
    f.l.position.set(x, y, z);
    f.l.color.set(color);
    f.l.distance = range;
    f.t = 0; f.dur = dur; f.i = intensity;
  }

  kickFringe(a) { this.fringe = Math.min(0.018, this.fringe + a * 0.35); }   // a slight print misregistration, not a lens glitch

  // A two-tone comic "impact frame" for the biggest hits: about 0.1 s, and
  // never more than one a second.
  impactFrame(color, dur = 0.1) {
    const now = performance.now() / 1000;   // real time: slow motion mustn't stretch it
    if (!this.grade || now - (this.impactAt ?? -9) < 1) return;
    this.impactAt = now;
    this.impactDur = dur;
    const c = this._ic || (this._ic = new THREE.Color());
    c.set(color).convertLinearToSRGB();
    this.grade.uniforms.uImpactTint.value.set(c.r, c.g, c.b);
  }

  update(dt, { sprint = 0 } = {}) {
    this.time += dt;
    this.moteU.uTime.value = this.time;
    this.moteU.uCam.value.copy(this.camera.position);
    this.skyDome?.position.set(this.camera.position.x, 0, this.camera.position.z);
    for (const f of this.flashes) {
      f.t += dt;
      const k = Math.max(0, 1 - f.t / f.dur);
      f.l.intensity = f.i * k * k;
    }
    if (this.grade) {
      const a = performance.now() / 1000 - (this.impactAt ?? -9), d = this.impactDur || 0.1;
      this.grade.uniforms.uImpact.value = a < d ? (a < d * 0.6 ? 0.85 : 0.85 * (1 - (a - d * 0.6) / (d * 0.4))) : 0;
    }
    this.fringe = Math.max(0, this.fringe - dt * 0.12);
    if (this.grade) this.grade.uniforms.uFringe.value = this.fringe + sprint * 0.006;
  }

  // frame timing decides whether this device keeps the post chain
  measure(rawDt, playing) {
    if (!this.post || this.lite || this.forced || !playing) return;
    this.warm += rawDt;
    if (this.warm < 4) return;
    this.ema += (Math.min(rawDt, 0.2) - this.ema) * 0.04;
    if (this.warm > 7 && this.ema > 1 / 38) this.liteMode(`~${Math.round(1 / this.ema)} fps`);
  }

  render() {
    if (this.post) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }
}
