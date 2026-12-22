// Energy: the hyper-real half of the VFX.
//
// fx.js draws the comic half: opaque, ink-outlined shapes. This layer adds what
// a camera would actually see around a superpower going off (light, heat and
// aftermath) but printed like a comic:
//
//  * halos      glows with a white-hot HDR core (it blooms) whose edge breaks
//               up into halftone print dots instead of fading softly
//  * pillars    columns of light for arrivals, departures and huge impacts
//  * embers     small burning motes that drift, flicker and bloom
//  * domes      3D blast waves that expand through the street
//  * bolts      hard-angled comic lightning with a hot core and a glow
//  * trails     ribbons behind fast things; the tail dissolves into dots
//  * scars      marks left on the ground: cracks that glow and cool, scorch,
//               frost
//  * lines      screen-space speed / impact lines (the comic focus burst)
//
// Everything is pooled and drawn in a handful of calls; idle pools are hidden.
// Colours are linear and may exceed 1: under the post chain those bloom,
// without it they simply clip.
import * as THREE from 'three';

const rnd = (a, b) => a + Math.random() * (b - a);
const CS = '#include <colorspace_fragment>';

const GLSL_INK = /* glsl */`
uniform float uCell;
// print-dot coverage for an intensity (screen-space dots on a 45 degree grid)
float halftone(float I) {
  vec2 g = mat2(0.7071, -0.7071, 0.7071, 0.7071) * gl_FragCoord.xy / uCell;
  float d = length(fract(g) - 0.5);
  return 1.0 - smoothstep(-0.07, 0.07, d - 0.74 * sqrt(clamp(I, 0.0, 1.0)));
}
// intensity -> premultiplied colour, printed like a comic panel (the reskin's
// cel look: flat inks, no airbrush): three hard bands.
//   core  (I > 0.78)  a pale, slightly hot tint of the colour: it alone
//                     catches a little bloom
//   body  (I > 0.42)  the flat colour
//   edge              solid print dots of the same colour, shrinking outward
// body = how solid the flat band is (light layers keep it see-through).
vec4 inkGlow(vec3 color, float I, float hdr, float body) {
  float aa = fwidth(I) * 0.75;
  float core = smoothstep(0.78 - aa, 0.78 + aa, I);
  float band = smoothstep(0.42 - aa, 0.42 + aa, I);
  float dots = halftone(pow(clamp(I / 0.42, 0.0, 1.0), 1.35));
  vec3 pale = mix(color, vec3(1.0, 0.98, 0.92), 0.72) * (1.0 + 0.3 * hdr);
  // the flat band is a see-through colour hold (so a burst never blots out
  // the fight behind it); the core and the dots are solid ink
  float a = mix(dots * 0.9, mix(body, 0.92, core), band);
  vec3 c = mix(color, pale, core);
  return vec4(c * a, a);
}`;

// premultiplied blending: one draw can both tint (alpha) and add light
const BLEND = {
  transparent: true, depthWrite: false, fog: false,
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
};

// ------------------------------------------------------------- billboards
const B_MAX = 56;
const BILL_VERT = /* glsl */`
attribute vec3 iPos;
attribute vec3 iSize;     // width, height, grow-from
attribute vec3 iColor;
attribute vec4 iParam;    // t0, dur, hdr, type (0 halo, 1 pillar)
uniform float uTime;
varying vec2 vUv; varying vec3 vColor; varying float vK; varying float vHdr; varying float vType;
void main() {
  float k = (uTime - iParam.x) / iParam.y;
  vUv = uv; vColor = iColor; vK = k; vHdr = iParam.z; vType = iParam.w;
  if (k < 0.0 || k >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec4 mv = viewMatrix * vec4(iPos, 1.0);
  if (iParam.w < 0.5) {
    // halo: faces the lens, snaps open then holds its size while it dims
    float s = mix(iSize.z, 1.0, 1.0 - pow(1.0 - k, 5.0));
    // sit a little toward the lens, so the light washes over the comic shapes
    // at the same spot instead of hiding behind them
    mv.xyz *= 1.0 - min(0.9, -mv.z * 0.3) / max(0.001, -mv.z);
    mv.xy += position.xy * iSize.x * s;
  } else {
    // pillar: stands on its base, turns about the world's up axis
    vec3 up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    vec3 right = normalize(cross(up, normalize(-mv.xyz)));
    float w = iSize.x * (1.0 - 0.55 * k);
    mv.xyz += right * position.x * w + up * (position.y + 0.5) * iSize.y;
  }
  gl_Position = projectionMatrix * mv;
}`;
const BILL_FRAG = /* glsl */`
${GLSL_INK}
uniform float uTime;
varying vec2 vUv; varying vec3 vColor; varying float vK; varying float vHdr; varying float vType;
void main() {
  float I;
  if (vType < 0.5) {
    float r = length(vUv - 0.5) * 2.0;
    if (r >= 1.0) discard;
    I = pow(1.0 - r, 2.1) * pow(1.0 - vK, 1.4) * 1.15;
  } else {
    float x = abs(vUv.x - 0.5) * 2.0, y = vUv.y;
    // strongest at the base, thinning into the sky; hard bands race up it
    float taper = 1.0 - smoothstep(0.25, 1.0, y);
    float bands = 0.78 + 0.22 * step(0.5, fract(y * 9.0 - uTime * 5.0));
    I = pow(1.0 - x, 1.7) * (0.25 + 0.75 * taper) * bands * pow(1.0 - vK, 1.1) * 1.2;
    I *= smoothstep(0.0, 0.02, y);
  }
  if (I < 0.004) discard;
  gl_FragColor = inkGlow(vColor, I, vHdr, 0.38 * (1.0 - vK * vK));   // the colour hold thins out with the flash, no leftover rod
  ${CS}
}`;

// ------------------------------------------------------------------ embers
const E_MAX = 1536;
const EMBER_VERT = /* glsl */`
attribute vec3 aVel;
attribute vec4 aParam;    // t0, life, size, lift (m/s up, negative falls)
attribute vec3 aColor;
uniform float uTime, uScale;
varying vec3 vColor; varying float vK; varying float vFl;
void main() {
  float age = uTime - aParam.x, k = age / aParam.y;
  if (k < 0.0 || k >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  vec3 p = position + aVel * (1.0 - exp(-1.7 * age)) / 1.7;
  p.y += aParam.w * age;
  // a little turbulence so they wander like real embers
  p.xz += vec2(sin(age * 3.1 + position.y * 7.0), cos(age * 2.7 + position.x * 5.0)) * 0.22 * age;
  p.y = max(p.y, 0.04);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vK = k; vColor = aColor;
  vFl = 0.72 + 0.28 * sin(uTime * 31.0 + position.x * 91.0 + position.z * 57.0);
  gl_PointSize = clamp(aParam.z * uScale * (1.0 - 0.55 * k) / max(1.0, -mv.z), 0.0, 48.0);
  gl_Position = projectionMatrix * mv;
}`;
const EMBER_FRAG = /* glsl */`
varying vec3 vColor; varying float vK; varying float vFl;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r >= 1.0) discard;
  float fade = 1.0 - vK * vK;
  if (r > 0.25 + 0.75 * fade) discard;               // shrinks as it cools
  // a solid spark of colour; only fresh ones still have a small pale heart
  float core = step(r, 0.34) * step(0.6, fade);
  vec3 col = mix(vColor, vec3(1.0, 0.97, 0.88) * 1.1, core) * vFl;
  gl_FragColor = vec4(col, 1.0);
  ${CS}
}`;

// ------------------------------------------------------------------- domes
const DOME_VERT = /* glsl */`
varying vec3 vN; varying vec3 vV; varying float vY;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vY = w.y;
  vec4 mv = viewMatrix * w;
  vN = normalize(mat3(viewMatrix) * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const DOME_FRAG = /* glsl */`
${GLSL_INK}
uniform vec3 uColor; uniform float uK, uHdr;
varying vec3 vN; varying vec3 vV; varying float vY;
void main() {
  if (vY < 0.03) discard;
  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  float env = pow(1.0 - uK, 1.3);
  // bright at the silhouette (a shell seen edge-on) and where it meets the street
  float I = (pow(f, 2.6) * 1.25 + (1.0 - smoothstep(0.0, 0.7, vY)) * 0.7 + 0.05) * env;
  if (I < 0.004) discard;
  gl_FragColor = inkGlow(uColor, I, uHdr, 0.22);
  ${CS}
}`;

// ----------------------------------------------------------------- ribbons
const R_MAX = 22, R_SEG = 18;
const RIB_VERT = /* glsl */`
attribute vec2 aUv; attribute vec3 aColor; attribute vec2 aA;   // intensity, kind
varying vec2 vUv; varying vec3 vColor; varying vec2 vA;
void main() { vUv = aUv; vColor = aColor; vA = aA; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
const RIB_FRAG = /* glsl */`
${GLSL_INK}
varying vec2 vUv; varying vec3 vColor; varying vec2 vA;
void main() {
  float x = abs(vUv.x);
  if (vA.x < 0.004) discard;
  if (vA.y > 0.5) {
    // bolt: comic lightning. Pale core, flat colour jacket, black ink edge.
    float k = smoothstep(0.0, 0.25, vA.x);
    if (x > 0.62 * k + 0.12) discard;                   // thins out as it dies
    if (x < 0.18) gl_FragColor = vec4(vec3(1.0, 0.98, 0.93) * 1.25, 1.0);
    else if (x < 0.44) gl_FragColor = vec4(vColor, 1.0);
    else gl_FragColor = vec4(vec3(0.03, 0.025, 0.05), 1.0);
  } else {
    // trail: a streak of light, white-hot down the middle near the head, and
    // its tail (not its edge) breaks up into print dots as it dies
    float cov = vA.x >= 0.45 ? 1.0 : halftone(vA.x / 0.45);
    float prof = (1.0 - x * x); prof *= prof;
    float core = (1.0 - smoothstep(0.0, 0.3, x)) * smoothstep(0.35, 1.0, vA.x);
    vec3 col = vColor * prof * (0.6 + 0.6 * vA.x) + vec3(1.0, 0.97, 0.9) * core * 0.7;
    gl_FragColor = vec4(col * cov, 0.55 * prof * cov * vA.x);
  }
  ${CS}
}`;

// ------------------------------------------------------------------- scars
const S_MAX = 24;
const SCAR_VERT = /* glsl */`
attribute vec3 iPos;
attribute vec4 iParam;    // t0, dur, type, heat seconds
attribute vec4 iShape;    // size, rotation, -, -
attribute vec3 iColor;
uniform float uTime;
varying vec2 vUv; varying float vK; varying float vAge; varying float vType; varying float vHeat; varying vec3 vColor;
void main() {
  float age = uTime - iParam.x, k = age / iParam.y;
  vK = k; vAge = age; vType = iParam.z; vHeat = iParam.w; vColor = iColor;
  vUv = vec2((uv.x + iParam.z) / 3.0, uv.y);
  if (k < 0.0 || k >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float s = iShape.x * mix(0.25, 1.0, 1.0 - pow(1.0 - min(1.0, age / 0.16), 3.0));   // slams open
  float c = cos(iShape.y), sn = sin(iShape.y);
  vec2 q = vec2(c * position.x - sn * position.y, sn * position.x + c * position.y) * s;
  gl_Position = projectionMatrix * viewMatrix * vec4(iPos.x + q.x, iPos.y, iPos.z + q.y, 1.0);
}`;
const SCAR_FRAG = /* glsl */`
uniform sampler2D uMap; uniform float uTime;
varying vec2 vUv; varying float vK; varying float vAge; varying float vType; varying float vHeat; varying vec3 vColor;
void main() {
  vec4 m = texture2D(uMap, vUv);   // r: inked lines, g: glow, b: body
  float fade = 1.0 - smoothstep(0.72, 1.0, vK);
  float heat = pow(max(0.0, 1.0 - vAge / max(vHeat, 0.01)), 1.6);
  vec3 body; float bodyA; vec3 ink; float inkA; vec3 glow;
  if (vType < 0.5) {            // crater: broken ground, cracks lit from below
    body = vec3(0.045, 0.04, 0.06); bodyA = m.b * 0.5;
    ink = vec3(0.02, 0.018, 0.03); inkA = m.r * 0.95;
    glow = (vColor * smoothstep(0.22, 0.32, m.g) + vec3(1.0, 0.95, 0.8) * 0.6 * step(0.5, m.r * m.g)) * heat * 1.1;   // flat lit cracks
  } else if (vType < 1.5) {     // scorch: soot with hatching, a few cracks still burning
    body = vec3(0.035, 0.03, 0.035); bodyA = m.b * 0.78;
    ink = vec3(0.015, 0.012, 0.02); inkA = m.r * 0.9;
    glow = vColor * smoothstep(0.22, 0.32, m.g) * heat * 1.15;
  } else {                      // frost: a pale sheet of ice with crystal lines
    body = vec3(0.72, 0.9, 1.0); bodyA = m.b * 0.4;
    ink = vec3(0.93, 0.98, 1.0); inkA = m.r * 0.8;
    glow = vColor * m.g * (0.3 + 0.7 * heat) * (0.6 + 0.4 * sin(uTime * 9.0 + vUv.x * 80.0 + vUv.y * 61.0)) * 0.6;
  }
  float a = (1.0 - (1.0 - bodyA) * (1.0 - inkA)) * fade;
  vec3 col = (mix(body * bodyA, ink, inkA) + glow) * fade;
  if (a < 0.004 && dot(col, vec3(1.0)) < 0.004) discard;
  gl_FragColor = vec4(col, a);
  ${CS}
}`;

// three tiles (crater, scorch, frost), drawn once: r = lines, g = glow, b = body
function scarAtlas() {
  const S = 512;
  const layer = () => { const c = document.createElement('canvas'); c.width = S * 3; c.height = S; const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, S * 3, S); g.lineCap = 'round'; g.lineJoin = 'miter'; return [c, g]; };
  const [, R] = layer(), [, G] = layer(), [, B] = layer();
  const W = '#fff';
  // a jagged crack from (x,y) heading at angle a for length len, with branches
  const crack = (ox, x, y, a, len, w, depth = 0) => {
    const pts = [[x, y]];
    let d = 0;
    while (d < len) {
      const step = rnd(10, 26);
      a += rnd(-0.55, 0.55);
      x += Math.cos(a) * step; y += Math.sin(a) * step; d += step;
      pts.push([x, y]);
      if (depth < 2 && Math.random() < 0.3) crack(ox, x, y, a + rnd(0.5, 1.1) * (Math.random() < 0.5 ? -1 : 1), (len - d) * 0.6, w * 0.6, depth + 1);
    }
    for (const [g, k, alpha] of [[G, 3.2, 0.6], [R, 1, 1]]) {
      g.save(); g.beginPath(); g.rect(ox, 0, S, S); g.clip();
      g.strokeStyle = W; g.globalAlpha = alpha;
      for (let i = 1; i < pts.length; i++) {
        g.lineWidth = Math.max(0.8, w * k * (1 - (i / pts.length) * 0.75));
        g.beginPath(); g.moveTo(ox + pts[i - 1][0], pts[i - 1][1]); g.lineTo(ox + pts[i][0], pts[i][1]); g.stroke();
      }
      g.restore();
    }
  };
  const blot = (g, ox, n, r0, r1, spread, alpha = 1) => {
    g.save(); g.beginPath(); g.rect(ox, 0, S, S); g.clip(); g.fillStyle = W; g.globalAlpha = alpha;
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2), d = Math.sqrt(Math.random()) * spread, r = rnd(r0, r1) * (1 - d / (spread * 1.6));
      g.beginPath(); g.arc(ox + S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, Math.max(3, r), 0, Math.PI * 2); g.fill();
    }
    g.restore();
  };
  const C = S / 2;

  // ---- tile 0: crater ----
  const n0 = 11;
  for (let i = 0; i < n0; i++) crack(0, C, C, (i / n0) * Math.PI * 2 + rnd(-0.2, 0.2), rnd(150, 235), 5);
  for (const rr of [70, 135]) {     // broken rings where the slabs sheared
    for (let i = 0; i < 9; i++) {
      const a0 = rnd(0, Math.PI * 2), a1 = a0 + rnd(0.25, 0.6);
      for (const [g, lw, al] of [[G, 6, 0.35], [R, 2.6, 1]]) {
        g.strokeStyle = W; g.globalAlpha = al; g.lineWidth = lw; g.beginPath();
        for (let a = a0; a <= a1; a += 0.09) g.lineTo(C + Math.cos(a) * (rr + rnd(-5, 5)), C + Math.sin(a) * (rr + rnd(-5, 5)));
        g.stroke();
      }
    }
  }
  G.globalAlpha = 1;
  const g0 = G.createRadialGradient(C, C, 0, C, C, 46); g0.addColorStop(0, 'rgba(255,255,255,0.7)'); g0.addColorStop(1, 'rgba(255,255,255,0)');
  G.fillStyle = g0; G.fillRect(0, 0, S, S);
  const b0 = B.createRadialGradient(C, C, 20, C, C, 240); b0.addColorStop(0, 'rgba(255,255,255,0.95)'); b0.addColorStop(0.6, 'rgba(255,255,255,0.45)'); b0.addColorStop(1, 'rgba(255,255,255,0)');
  B.fillStyle = b0; B.fillRect(0, 0, S, S);

  // ---- tile 1: scorch ----
  blot(B, S, 70, 26, 70, 150);
  blot(B, S, 40, 6, 18, 215, 0.8);                      // spatter round the edge
  R.save(); R.beginPath(); R.rect(S, 0, S, S); R.clip(); R.strokeStyle = W; R.lineWidth = 2.2;
  for (let i = 0; i < 90; i++) {                        // comic hatching, raked one way
    const a = rnd(0, Math.PI * 2), d = rnd(90, 205), x = S + C + Math.cos(a) * d, y = C + Math.sin(a) * d, l = rnd(10, 30);
    R.globalAlpha = rnd(0.5, 1); R.beginPath(); R.moveTo(x - l * 0.7, y + l * 0.7); R.lineTo(x + l * 0.7, y - l * 0.7); R.stroke();
  }
  R.restore();
  for (let i = 0; i < 6; i++) crack(S, C + rnd(-40, 40), C + rnd(-40, 40), rnd(0, Math.PI * 2), rnd(60, 130), 3);
  const g1 = G.createRadialGradient(S + C, C, 0, S + C, C, 110); g1.addColorStop(0, 'rgba(255,255,255,0.5)'); g1.addColorStop(1, 'rgba(255,255,255,0)');
  G.globalAlpha = 1; G.fillStyle = g1; G.fillRect(S, 0, S, S);

  // ---- tile 2: frost ----
  blot(B, S * 2, 60, 30, 78, 140, 0.9);
  B.save(); B.beginPath(); B.rect(S * 2, 0, S, S); B.clip(); B.fillStyle = W; B.globalAlpha = 0.9;
  for (let i = 0; i < 26; i++) {                        // jagged icy fingers reaching out
    const a = (i / 26) * Math.PI * 2 + rnd(-0.08, 0.08), l = rnd(150, 245), w = rnd(0.05, 0.11);
    B.beginPath(); B.moveTo(S * 2 + C + Math.cos(a - w) * 90, C + Math.sin(a - w) * 90); B.lineTo(S * 2 + C + Math.cos(a) * l, C + Math.sin(a) * l); B.lineTo(S * 2 + C + Math.cos(a + w) * 90, C + Math.sin(a + w) * 90); B.fill();
  }
  B.restore();
  const fern = (x, y, a, len, w, depth) => {            // six-fold crystal branches
    const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
    for (const [g, k, al] of [[G, 4, 0.35], [R, 1, 1]]) { g.save(); g.beginPath(); g.rect(S * 2, 0, S, S); g.clip(); g.strokeStyle = W; g.globalAlpha = al; g.lineWidth = w * k; g.beginPath(); g.moveTo(x, y); g.lineTo(ex, ey); g.stroke(); g.restore(); }
    if (depth <= 0) return;
    for (let f = 0.3; f < 0.95; f += 0.22) for (const sd of [-1, 1]) fern(x + (ex - x) * f, y + (ey - y) * f, a + sd * 1.047, len * (1 - f) * 0.55, w * 0.65, depth - 1);
  };
  for (let k = 0; k < 16; k++) {                        // many small crystals, scattered
    const a = rnd(0, Math.PI * 2), d = k === 0 ? 0 : rnd(40, 190), len = k === 0 ? 105 : rnd(34, 78), rot = rnd(0, 1);
    for (let i = 0; i < 6; i++) fern(S * 2 + C + Math.cos(a) * d, C + Math.sin(a) * d, (i / 6) * Math.PI * 2 + rot, len, k === 0 ? 2.6 : 1.8, 2);
  }
  for (let i = 0; i < 70; i++) { const a = rnd(0, Math.PI * 2), d = rnd(20, 220); G.globalAlpha = 1; G.fillStyle = W; G.beginPath(); G.arc(S * 2 + C + Math.cos(a) * d, C + Math.sin(a) * d, rnd(1.5, 3.5), 0, Math.PI * 2); G.fill(); }

  // pack the three masks into one texture
  const out = document.createElement('canvas'); out.width = S * 3; out.height = S;
  const o = out.getContext('2d');
  const r = R.getImageData(0, 0, S * 3, S).data, gg = G.getImageData(0, 0, S * 3, S).data, bb = B.getImageData(0, 0, S * 3, S).data;
  const img = o.createImageData(S * 3, S);
  for (let i = 0; i < img.data.length; i += 4) { img.data[i] = r[i]; img.data[i + 1] = gg[i]; img.data[i + 2] = bb[i]; img.data[i + 3] = 255; }
  o.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(out);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

// -------------------------------------------------------------- screen lines
const LINES_FRAG = /* glsl */`
uniform vec2 uCenter, uRes; uniform float uI, uSeed, uInk; uniform vec3 uColor;
void main() {
  vec2 d = (gl_FragCoord.xy / uRes - uCenter) * vec2(uRes.x / uRes.y, 1.0);
  float r = length(d), a = atan(d.y, d.x);
  float s = a / 6.2831853 * 72.0, id = floor(s), f = fract(s) - 0.5;
  float h = fract(sin((id + uSeed * 17.0) * 91.345) * 47453.5);
  float h2 = fract(sin((id + uSeed * 31.0) * 12.9898) * 43758.5);
  if (h > 0.2 + uI * 0.6) discard;                       // more lines as it intensifies
  float start = mix(0.7, 0.34, uI) + h2 * 0.26;          // and they reach further in
  if (r < start || abs(f) > (r - start) * (0.12 + 0.3 * h2)) discard;   // wedges that taper inward
  vec3 col = mix(uColor, vec3(0.02, 0.015, 0.03), step(0.5, fract(h * 7.0)) * uInk);
  gl_FragColor = vec4(col, 1.0);
  ${CS}
}`;

export class Energy {
  constructor(scene, renderer, camera) {
    this.scene = scene; this.renderer = renderer; this.camera = camera;
    this.time = 0;
    this.q = 1;                       // detail scale (a struggling device gets fewer embers)
    this.uTime = { value: 0 };
    this.uCell = { value: 6 };
    this._c = new THREE.Color();
    this._v = new THREE.Vector3(); this._t = new THREE.Vector3(); this._s = new THREE.Vector3();
    this.initBillboards(); this.initEmbers(); this.initDomes(); this.initRibbons(); this.initScars(); this.initLines();
  }

  add(obj, order) {
    obj.frustumCulled = false; obj.userData.noOutline = true; obj.renderOrder = order; obj.visible = false;
    this.scene.add(obj);
    return obj;
  }

  // skip anything far off in the haze
  far(x, z, lim = 75) {
    const c = this.camera.position;
    return (x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) > lim * lim;
  }

  // ---------------- halos and pillars ----------------
  initBillboards() {
    const g = new THREE.InstancedBufferGeometry();
    const q = new THREE.PlaneGeometry(1, 1);
    g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv);
    const I = (n) => new THREE.InstancedBufferAttribute(new Float32Array(B_MAX * n), n).setUsage(THREE.DynamicDrawUsage);
    this.bPos = I(3); this.bSize = I(3); this.bColor = I(3); this.bParam = I(4);
    for (let i = 0; i < B_MAX; i++) { this.bParam.array[i * 4] = -99; this.bParam.array[i * 4 + 1] = 1; }
    g.setAttribute('iPos', this.bPos); g.setAttribute('iSize', this.bSize); g.setAttribute('iColor', this.bColor); g.setAttribute('iParam', this.bParam);
    g.instanceCount = B_MAX;
    this.bills = this.add(new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: BILL_VERT, fragmentShader: BILL_FRAG, uniforms: { uTime: this.uTime, uCell: this.uCell }, ...BLEND, side: THREE.DoubleSide,
    })), 5);
    this.bCursor = 0; this.bUntil = 0;
  }

  bill(type, x, y, z, w, h, grow, color, dur, hdr) {
    const i = this.bCursor; this.bCursor = (i + 1) % B_MAX;
    this.bPos.array.set([x, y, z], i * 3); this.bSize.array.set([w, h, grow], i * 3);
    this._c.set(color); this.bColor.array.set([this._c.r, this._c.g, this._c.b], i * 3);
    this.bParam.array.set([this.time, dur, hdr, type], i * 4);
    this.bPos.needsUpdate = this.bSize.needsUpdate = this.bColor.needsUpdate = this.bParam.needsUpdate = true;
    this.bUntil = Math.max(this.bUntil, this.time + dur);
  }

  // a flash of light at a point. size: diameter in metres; hdr: how hot the core
  halo(x, y, z, { color = 0xffffff, size = 3, dur = 0.3, hdr = 1.4, grow = 0.35 } = {}) {
    if (this.far(x, z)) return;
    this.bill(0, x, y, z, size, size, grow, color, dur, hdr);
  }

  // a column of light standing on the ground
  pillar(x, z, { color = 0xffffff, height = 12, width = 2, dur = 0.6, hdr = 1.6, y = 0 } = {}) {
    if (this.far(x, z, 110)) return;
    this.bill(1, x, y, z, width, height, 1, color, dur, hdr);
  }

  // ---------------- embers ----------------
  initEmbers() {
    const g = new THREE.BufferGeometry();
    const A = (n) => new THREE.BufferAttribute(new Float32Array(E_MAX * n), n).setUsage(THREE.DynamicDrawUsage);
    this.ePos = A(3); this.eVel = A(3); this.eParam = A(4); this.eColor = A(3);
    for (let i = 0; i < E_MAX; i++) { this.eParam.array[i * 4] = -99; this.eParam.array[i * 4 + 1] = 1; }
    g.setAttribute('position', this.ePos); g.setAttribute('aVel', this.eVel); g.setAttribute('aParam', this.eParam); g.setAttribute('aColor', this.eColor);
    this.uEmberScale = { value: 300 };
    this.emberPts = this.add(new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader: EMBER_VERT, fragmentShader: EMBER_FRAG, uniforms: { uTime: this.uTime, uScale: this.uEmberScale }, ...BLEND,
    })), 6);
    this.eCursor = 0; this.eUntil = 0;
  }

  // burning motes. lift: metres per second they rise (negative: they fall)
  embers(x, y, z, { count = 12, color = 0xffb040, speed = 4, life = 1.4, size = 0.16, lift = 1.2, spread = 1, up = 0.5, jitter = 0.3, dir = null, cone = 0.4 } = {}) {
    if (this.far(x, z, 60)) return;
    const n = Math.max(1, Math.round(count * this.q));
    this._c.set(color);
    for (let k = 0; k < n; k++) {
      const i = this.eCursor; this.eCursor = (i + 1) % E_MAX;
      let vx, vy, vz;
      if (dir) {
        const sp = speed * rnd(0.5, 1.1);
        vx = (dir.x + rnd(-cone, cone)) * sp; vy = (dir.y + rnd(-cone, cone)) * sp; vz = (dir.z + rnd(-cone, cone)) * sp;
      } else {
        const th = rnd(0, Math.PI * 2), ph = Math.acos(rnd(-1, 1)), sp = speed * rnd(0.3, 1.1);
        vx = Math.sin(ph) * Math.cos(th) * sp * spread; vy = Math.abs(Math.cos(ph)) * sp * 0.8 + up; vz = Math.sin(ph) * Math.sin(th) * sp * spread;
      }
      this.ePos.array.set([x + rnd(-jitter, jitter), y + rnd(-jitter, jitter), z + rnd(-jitter, jitter)], i * 3);
      this.eVel.array.set([vx, vy, vz], i * 3);
      const l = life * rnd(0.55, 1.2);
      this.eParam.array.set([this.time, l, size * rnd(0.6, 1.4), lift * rnd(0.6, 1.3)], i * 4);
      const v = rnd(0.85, 1.15);
      this.eColor.array.set([this._c.r * v, this._c.g * v, this._c.b * v], i * 3);
      this.eUntil = Math.max(this.eUntil, this.time + l);
    }
    this.ePos.needsUpdate = this.eVel.needsUpdate = this.eParam.needsUpdate = this.eColor.needsUpdate = true;
  }

  // ---------------- domes ----------------
  initDomes() {
    const geo = new THREE.SphereGeometry(1, 30, 18);
    this.domes = [];
    for (let i = 0; i < 5; i++) {
      const m = this.add(new THREE.Mesh(geo, new THREE.ShaderMaterial({
        vertexShader: DOME_VERT, fragmentShader: DOME_FRAG, ...BLEND, side: THREE.DoubleSide,
        uniforms: { uColor: { value: new THREE.Color() }, uK: { value: 0 }, uHdr: { value: 1 }, uCell: this.uCell },
      })), 4);
      this.domes.push({ m, t: 0, dur: 1, r0: 0, r1: 1 });
    }
  }

  // a blast wave: a sphere that races out (or, with implode, collapses in)
  dome(x, y, z, { color = 0xffffff, radius = 6, dur = 0.5, hdr = 1.2, implode = false, from = 0.05 } = {}) {
    if (this.far(x, z)) return;
    const d = this.domes.find((o) => !o.m.visible) || this.domes.reduce((a, b) => (a.t / a.dur > b.t / b.dur ? a : b));
    d.m.visible = true; d.m.position.set(x, y, z);
    d.m.material.uniforms.uColor.value.set(color); d.m.material.uniforms.uHdr.value = hdr; d.m.material.uniforms.uK.value = 0;
    d.t = 0; d.dur = dur; d.r0 = implode ? radius : radius * from; d.r1 = implode ? 0.05 : radius;
    d.m.scale.setScalar(Math.max(0.01, d.r0));
  }

  // ---------------- bolts and trails ----------------
  initRibbons() {
    const V = R_MAX * R_SEG * 2;
    const g = new THREE.BufferGeometry();
    const A = (n) => new THREE.BufferAttribute(new Float32Array(V * n), n).setUsage(THREE.DynamicDrawUsage);
    this.rPos = A(3); this.rUv = A(2); this.rColor = A(3); this.rA = A(2);
    g.setAttribute('position', this.rPos); g.setAttribute('aUv', this.rUv); g.setAttribute('aColor', this.rColor); g.setAttribute('aA', this.rA);
    const idx = [];
    for (let r = 0; r < R_MAX; r++) for (let s = 0; s < R_SEG - 1; s++) {
      const a = (r * R_SEG + s) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    g.setIndex(idx);
    this.ribMesh = this.add(new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: RIB_VERT, fragmentShader: RIB_FRAG, uniforms: { uCell: this.uCell }, ...BLEND, side: THREE.DoubleSide,
    })), 5);
    this.ribs = [];
    for (let r = 0; r < R_MAX; r++) this.ribs.push({ on: false, kind: 0, pts: new Float32Array(R_SEG * 3), born: new Float32Array(R_SEG), n: 0, key: null });
    this.trails = new Map();
  }

  freeRib() {
    let best = null;
    for (const r of this.ribs) { if (!r.on) return r; if (r.kind === 1 && (!best || r.t / r.dur > best.t / best.dur)) best = r; }
    if (best && best.key) this.trails.delete(best.key);
    return best || this.ribs[0];
  }

  // comic lightning from a to b. It re-draws itself a few times while it lives.
  bolt(ax, ay, az, bx, by, bz, { color = 0xfff27a, width = 0.3, dur = 0.26, jag = 0.5 } = {}) {
    if (this.far(ax, az) && this.far(bx, bz)) return;
    const r = this.freeRib();
    if (r.key) { this.trails.delete(r.key); r.key = null; }
    Object.assign(r, { on: true, kind: 1, t: 0, dur, width, jag, redraw: 0, a: [ax, ay, az], b: [bx, by, bz] });
    r.color = this._c.set(color).clone();
    r.n = Math.max(5, Math.min(R_SEG, Math.round(Math.hypot(bx - ax, by - ay, bz - az) * 1.4) + 4));
  }

  jagBolt(r) {
    const [ax, ay, az] = r.a, [bx, by, bz] = r.b;
    const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz) || 1;
    // two directions square to the bolt
    this._t.set(dx / len, dy / len, dz / len);
    this._s.set(0, 1, 0); if (Math.abs(this._t.y) > 0.9) this._s.set(1, 0, 0);
    const u = this._v.crossVectors(this._t, this._s).normalize().clone();
    const w = this._s.crossVectors(this._t, u).normalize();
    let sign = Math.random() < 0.5 ? -1 : 1;
    for (let i = 0; i < r.n; i++) {
      const f = i / (r.n - 1), pin = Math.sin(Math.PI * f);
      const o1 = sign * rnd(0.35, 1) * r.jag * pin * Math.min(1.6, len * 0.22), o2 = rnd(-0.6, 0.6) * r.jag * pin * Math.min(1.6, len * 0.22);
      sign = -sign;                                         // hard zig-zag
      r.pts[i * 3] = ax + dx * f + u.x * o1 + w.x * o2;
      r.pts[i * 3 + 1] = ay + dy * f + u.y * o1 + w.y * o2;
      r.pts[i * 3 + 2] = az + dz * f + u.z * o1 + w.z * o2;
    }
  }

  // Feed a point every frame; the ribbon follows and fades when you stop.
  trail(key, x, y, z, { color = 0xffffff, width = 0.6, life = 0.45 } = {}) {
    let r = this.trails.get(key);
    if (!r) {
      if (this.far(x, z, 90)) return;
      r = this.freeRib();
      if (r.key) this.trails.delete(r.key);
      Object.assign(r, { on: true, kind: 0, n: 0, key, t: 0, dur: 1 });
      r.color = this._c.set(color).clone();
      this.trails.set(key, r);
    }
    r.width = width; r.life = life; r.color.set(color); r.fed = this.time;
    const lx = r.pts[0], ly = r.pts[1], lz = r.pts[2];
    if (r.n === 0 || (x - lx) * (x - lx) + (y - ly) * (y - ly) + (z - lz) * (z - lz) > 0.09) {
      r.pts.copyWithin(3, 0, (R_SEG - 1) * 3); r.born.copyWithin(1, 0, R_SEG - 1);
      r.pts[0] = x; r.pts[1] = y; r.pts[2] = z; r.born[0] = this.time;
      r.n = Math.min(R_SEG, r.n + 1);
    } else {
      r.pts[0] = x; r.pts[1] = y; r.pts[2] = z;
    }
  }

  // ---------------- ground scars ----------------
  initScars() {
    const g = new THREE.InstancedBufferGeometry();
    const q = new THREE.PlaneGeometry(1, 1);
    g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv);
    const I = (n) => new THREE.InstancedBufferAttribute(new Float32Array(S_MAX * n), n).setUsage(THREE.DynamicDrawUsage);
    this.sPos = I(3); this.sParam = I(4); this.sShape = I(4); this.sColor = I(3);
    for (let i = 0; i < S_MAX; i++) { this.sParam.array[i * 4] = -99; this.sParam.array[i * 4 + 1] = 1; }
    g.setAttribute('iPos', this.sPos); g.setAttribute('iParam', this.sParam); g.setAttribute('iShape', this.sShape); g.setAttribute('iColor', this.sColor);
    g.instanceCount = S_MAX;
    this.scarMesh = this.add(new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: SCAR_VERT, fragmentShader: SCAR_FRAG, uniforms: { uTime: this.uTime, uMap: { value: scarAtlas() } }, ...BLEND,
      side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    })), 1);
    this.sCursor = 0; this.sUntil = 0;
  }

  // a mark left on the ground. kind: 'crater' | 'scorch' | 'frost'
  scar(x, y, z, { kind = 'crater', size = 6, dur = 6, heat = 2.5, color = 0xffa030 } = {}) {
    if (this.far(x, z)) return;
    const i = this.sCursor; this.sCursor = (i + 1) % S_MAX;
    this.sPos.array.set([x, y + 0.035 + i * 0.0015, z], i * 3);
    this.sParam.array.set([this.time, dur, kind === 'scorch' ? 1 : kind === 'frost' ? 2 : 0, heat], i * 4);
    this.sShape.array.set([size, rnd(0, Math.PI * 2), 0, 0], i * 4);
    this._c.set(color); this.sColor.array.set([this._c.r, this._c.g, this._c.b], i * 3);
    this.sPos.needsUpdate = this.sParam.needsUpdate = this.sShape.needsUpdate = this.sColor.needsUpdate = true;
    this.sUntil = Math.max(this.sUntil, this.time + dur);
  }

  // ---------------- screen speed / impact lines ----------------
  initLines() {
    this.uLines = { uCenter: { value: new THREE.Vector2(0.5, 0.5) }, uRes: { value: new THREE.Vector2(1280, 720) }, uI: { value: 0 }, uSeed: { value: 0 }, uInk: { value: 0 }, uColor: { value: new THREE.Color(1, 1, 1) } };
    this.lineMesh = this.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: LINES_FRAG, uniforms: this.uLines,
      transparent: true, depthTest: false, depthWrite: false, fog: false,
    })), 60);
    this.lineHit = 0; this.lineHold = 0; this.lineInk = 0;
    this.lineColor = new THREE.Color(1, 1, 1);
  }

  // a burst of focus lines (an impact). ink: mix black lines in with the white
  impactLines(strength = 0.8, { color = 0xffffff, ink = 0.5, at = null } = {}) {
    if (strength < this.lineHit) return;
    this.lineHit = strength; this.lineInk = ink; this.lineColor.set(color);
    if (at) this.uLines.uCenter.value.copy(at); else this.uLines.uCenter.value.set(0.5, 0.5);
  }

  // continuous lines while something is sustained (super speed, the dive)
  speedLines(level, color = 0xffffff) {
    if (level > this.lineHold) { this.lineHold = level; if (this.lineHit < 0.02) { this.lineColor.set(color); this.lineInk = 0; this.uLines.uCenter.value.set(0.5, 0.5); } }
  }

  // ---------------- per frame ----------------
  update(dt) {
    this.time += dt;
    const t = this.time;
    this.uTime.value = t;
    const pr = this.renderer.getPixelRatio();
    this.uCell.value = 5.5 * pr;
    const size = this.renderer.getDrawingBufferSize(this.uLines.uRes.value);
    this.uEmberScale.value = size.y * 0.9;
    this.bills.visible = t < this.bUntil;
    this.emberPts.visible = t < this.eUntil;
    this.scarMesh.visible = t < this.sUntil;

    for (const d of this.domes) {
      if (!d.m.visible) continue;
      d.t += dt;
      const k = d.t / d.dur;
      if (k >= 1) { d.m.visible = false; continue; }
      const e = 1 - Math.pow(1 - k, 3);
      d.m.scale.setScalar(Math.max(0.01, d.r0 + (d.r1 - d.r0) * e));
      d.m.material.uniforms.uK.value = k;
    }

    // ribbons: build camera-facing strips
    let any = false;
    const cam = this.camera.position, P = this.rPos.array, U = this.rUv.array, C = this.rColor.array, A = this.rA.array;
    for (let ri = 0; ri < R_MAX; ri++) {
      const r = this.ribs[ri];
      const base = ri * R_SEG * 2;
      if (!r.on) continue;
      let alive = true, n = r.n;
      if (r.kind === 1) {
        r.t += dt;
        if (r.t >= r.dur) alive = false;
        else { r.redraw -= dt; if (r.redraw <= 0) { r.redraw = 0.05; this.jagBolt(r); } }
      } else {
        while (n > 0 && t - r.born[n - 1] > r.life) n--;      // the tail burns away
        r.n = n;
        if (n < 2 && t - r.fed > 0.1) alive = false;
      }
      if (!alive || n < 2) {
        if (!alive) { r.on = false; if (r.key) { this.trails.delete(r.key); r.key = null; } }
        for (let s = 0; s < R_SEG * 2; s++) A[(base + s) * 2] = 0;
        any = true;
        continue;
      }
      any = true;
      const env = r.kind === 1 ? Math.pow(1 - r.t / r.dur, 0.6) : 1;
      let sx = 0, sy = 0, sz = 0;
      for (let s = 0; s < R_SEG; s++) {
        const i = Math.min(s, n - 1);
        const px = r.pts[i * 3], py = r.pts[i * 3 + 1], pz = r.pts[i * 3 + 2];
        const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
        this._t.set(r.pts[b * 3] - r.pts[a * 3], r.pts[b * 3 + 1] - r.pts[a * 3 + 1], r.pts[b * 3 + 2] - r.pts[a * 3 + 2]);
        this._v.set(cam.x - px, cam.y - py, cam.z - pz);
        this._s.crossVectors(this._t, this._v);
        // keep one facing down the whole strip: a zig-zag pointing away from
        // the lens would otherwise flip side to side and twist shut
        if (s > 0 && this._s.x * sx + this._s.y * sy + this._s.z * sz < 0) this._s.negate();
        sx = this._s.x; sy = this._s.y; sz = this._s.z;
        const sl = this._s.length() || 1;
        const f = n > 1 ? i / (n - 1) : 0;
        let w, inten;
        if (r.kind === 1) { w = r.width * (0.55 + 0.45 * Math.sin(Math.PI * f)); inten = env; }
        else { const age = Math.min(1, (t - r.born[i]) / r.life); w = r.width * (1 - 0.7 * age); inten = s >= n ? 0 : Math.pow(1 - age, 1.25); }
        // nothing right at the lens: a trail behind a runner passes straight by it
        const dc = this._v.length();
        inten *= Math.min(1, Math.max(0, (dc - 1.6) / 3));
        const hx = (this._s.x / sl) * w * 0.5, hy = (this._s.y / sl) * w * 0.5, hz = (this._s.z / sl) * w * 0.5;
        const v0 = base + s * 2, v1 = v0 + 1;
        P[v0 * 3] = px - hx; P[v0 * 3 + 1] = py - hy; P[v0 * 3 + 2] = pz - hz;
        P[v1 * 3] = px + hx; P[v1 * 3 + 1] = py + hy; P[v1 * 3 + 2] = pz + hz;
        U[v0 * 2] = -1; U[v0 * 2 + 1] = f; U[v1 * 2] = 1; U[v1 * 2 + 1] = f;
        C[v0 * 3] = C[v1 * 3] = r.color.r; C[v0 * 3 + 1] = C[v1 * 3 + 1] = r.color.g; C[v0 * 3 + 2] = C[v1 * 3 + 2] = r.color.b;
        A[v0 * 2] = A[v1 * 2] = inten; A[v0 * 2 + 1] = A[v1 * 2 + 1] = r.kind;
      }
    }
    if (any) this.rPos.needsUpdate = this.rUv.needsUpdate = this.rColor.needsUpdate = this.rA.needsUpdate = true;
    this.ribMesh.visible = this.ribs.some((r) => r.on);

    // screen lines: an impact burst decays fast; a sustained level follows its feed
    this.lineHit = Math.max(0, this.lineHit - dt * 3.2);
    const level = Math.max(this.lineHit, this.lineHold);
    this.lineHold = Math.max(0, this.lineHold - dt * 2.5);
    this.lineMesh.visible = level > 0.02;
    if (this.lineMesh.visible) {
      this.uLines.uI.value = Math.min(1, level);
      this.uLines.uSeed.value = Math.floor(t * 14);          // redrawn 14 times a second, like hand-drawn boil
      this.uLines.uInk.value = this.lineHit > this.lineHold ? this.lineInk : 0;
      this.uLines.uColor.value.copy(this.lineColor);
    }
  }
}
