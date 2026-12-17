// Animation: street furniture that gets up and fights.
//
// A LivingProp is an ordinary prop mesh (the same hydrant, bin, bench, car,
// mailbox, tree, lamp or bush the city is dressed with) given cartoon limbs:
// two rubber-hose legs in big red sneakers, two arms in white gloves, and a
// pair of eyes. The limbs are separate little meshes hung off pivots, posed
// by hand each frame (a run cycle, a punch, a grab, a flinch), and they grow
// out of the prop when it wakes and fold back in when it goes back to sleep.
//
//   the power button   Wake a sidekick    one prop near you: it grabs whoever is after
//                                         you and holds them open for your counter
//   the finisher       Street Party       every prop around you wakes and mobs the
//                                         enemies near you, like the Mob's copies do
//
// Their kills are the player's (Game.killBot, paid through the round director).
//
// The game half of this file is methods of Game (installed by game.js); the
// LivingProp class is also what the asset catalog renders.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { paint } from './world.js';
import { FXC } from './fx.js';
import { SFX } from './audio.js';
import { CONFIG } from './config.js';
import { rand, clamp, pick } from './utils.js';

const TAU = Math.PI * 2;
const PITCH = CONFIG.BLOCK + CONFIG.ROAD;
const GREEN = 0x5fe04a, GREEN_DEEP = 0x1f8a2e;
const HOSE = 0x1d1b24, SNEAKER = 0xe8413c, WHITE = 0xffffff;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const backOut = (x) => { const k = clamp(x, 0, 1) - 1; return 1 + k * k * (2.7 * k + 1.7); };

// How each kind wears its limbs. Lengths in metres; the rest is found on the
// mesh itself (see fit()), so a reskinned prop still gets its arms in the right place.
//   leg / arm   limb lengths            hip      half the gap between the legs (x the width)
//   shY         shoulder height (x h)   eyeY     eye height (x h)      eye   eye size
//   r           how wide it is to walk into              hp / hit       blows it takes / damage it does
export const LIVING = {
  hydrant: { leg: 0.5, arm: 0.44, hip: 0.5, shY: 0.6, eyeY: 0.74, eye: 0.075, r: 0.5, hp: 3, hit: 38, speed: 11.5 },
  bin: { leg: 0.55, arm: 0.52, hip: 0.5, shY: 0.66, eyeY: 0.72, eye: 0.11, r: 0.6, hp: 3, hit: 38, speed: 11.5 },
  mailbox: { leg: 0.42, arm: 0.42, hip: 0.9, shY: 0.86, eyeY: 0.92, eye: 0.07, r: 0.45, hp: 2, hit: 34, speed: 12.5 },
  bush: { leg: 0.42, arm: 0.48, hip: 0.4, shY: 0.5, eyeY: 0.6, eye: 0.11, r: 0.7, hp: 3, hit: 34, speed: 12 },
  bench: { leg: 0.62, arm: 0.6, hip: 0.72, shY: 0.55, eyeY: 0.82, eye: 0.1, r: 1.0, hp: 4, hit: 44, speed: 10.5 },
  tree: { leg: 0.6, arm: 0.7, hip: 0.5, shY: 0.4, eyeY: 0.5, eye: 0.135, r: 0.7, hp: 4, hit: 46, speed: 10, maxSh: 1.25, maxEye: 1.55 },
  lamppost: { leg: 0.6, arm: 0.66, hip: 0.6, shY: 0.3, eyeY: 0.36, eye: 0.125, r: 0.5, hp: 3, hit: 42, speed: 11, maxSh: 1.35, maxEye: 1.7 },
  car: { leg: 0.78, arm: 0.85, hip: 0.82, shY: 0.5, eyeY: 0.78, eye: 0.19, r: 1.35, hp: 6, hit: 70, speed: 9.5 },
};
export const LIVING_KINDS = Object.keys(LIVING);

// ---- limb geometry (vertex-coloured, shared by every living prop of a size) ----
const GEO = new Map();
function limbGeos(key, make) {
  let g = GEO.get(key);
  if (!g) { g = make(); for (const k in g) g[k].userData.shared = true; GEO.set(key, g); }
  return g;
}
const cyl = (r, len, hex) => { const g = new THREE.CylinderGeometry(r, r, len, 7); g.translate(0, -len / 2, 0); return paint(g, hex); };
const ball = (rx, ry, rz, x, y, z, hex, seg = 10) => { const g = new THREE.SphereGeometry(1, seg, Math.max(6, seg - 3)); g.scale(rx, ry, rz); g.translate(x, y, z); return paint(g, hex); };
const slab = (w, h, d, x, y, z, hex) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return paint(g, hex); };

function legGeos(L, s) {
  return limbGeos(`leg:${L.toFixed(2)}:${s.toFixed(2)}`, () => {
    const half = L / 2, r = 0.05 * s;
    return {
      thigh: mergeGeometries([cyl(r, half, HOSE), ball(r * 1.25, r * 1.25, r * 1.25, 0, -half, 0, HOSE, 7)], false),
      // the shin ends in a sock and a sneaker: red upper, white toe cap, white sole, laces
      shin: mergeGeometries([
        cyl(r, half * 0.9, HOSE),
        cyl(r * 1.7, 0.07 * s, WHITE).translate(0, -half * 0.72, 0),
        ball(0.115 * s, 0.085 * s, 0.2 * s, 0, -half + 0.03 * s, 0.085 * s, SNEAKER),
        ball(0.1 * s, 0.07 * s, 0.09 * s, 0, -half + 0.02 * s, 0.23 * s, WHITE, 8),
        slab(0.215 * s, 0.04 * s, 0.42 * s, 0, -half - 0.045 * s, 0.085 * s, WHITE),
        slab(0.11 * s, 0.012 * s, 0.02 * s, 0, -half + 0.118 * s, 0.07 * s, WHITE),
        slab(0.11 * s, 0.012 * s, 0.02 * s, 0, -half + 0.112 * s, 0.13 * s, WHITE),
      ], false),
    };
  });
}
function armGeos(A, s) {
  return limbGeos(`arm:${A.toFixed(2)}:${s.toFixed(2)}`, () => {
    const half = A / 2, r = 0.042 * s;
    return {
      upper: mergeGeometries([cyl(r, half, HOSE), ball(r * 1.25, r * 1.25, r * 1.25, 0, -half, 0, HOSE, 7)], false),
      // the forearm ends in a cuff and a four-fingered glove
      fore: mergeGeometries([
        cyl(r, half * 0.85, HOSE),
        cyl(r * 2.2, 0.06 * s, WHITE).translate(0, -half * 0.74, 0),
        ball(0.105 * s, 0.115 * s, 0.085 * s, 0, -half - 0.04 * s, 0, WHITE),
        ball(0.04 * s, 0.05 * s, 0.04 * s, 0, -half - 0.01 * s, 0.09 * s, WHITE, 7),
      ], false),
    };
  });
}
function eyeGeos(e) {
  return limbGeos(`eye:${e.toFixed(3)}`, () => {
    const gap = e * 1.08;
    return {
      whites: mergeGeometries([ball(e, e * 1.28, e * 0.55, -gap, 0, 0, WHITE, 12), ball(e, e * 1.28, e * 0.55, gap, 0, 0, WHITE, 12)], false),
      pupils: mergeGeometries([ball(e * 0.42, e * 0.55, e * 0.3, -gap, -e * 0.1, e * 0.42, HOSE, 8), ball(e * 0.42, e * 0.55, e * 0.3, gap, -e * 0.1, e * 0.42, HOSE, 8)], false),
      // heavy brows, set in a scowl
      brows: mergeGeometries([
        slab(e * 1.7, e * 0.3, e * 0.35, 0, 0, 0, HOSE).rotateZ(-0.32).translate(-gap, e * 1.4, e * 0.25),
        slab(e * 1.7, e * 0.3, e * 0.35, 0, 0, 0, HOSE).rotateZ(0.32).translate(gap, e * 1.4, e * 0.25),
      ], false),
    };
  });
}

// Where the limbs go on this particular mesh: its size, and the surface at eye
// and shoulder height (found by casting rays at it, so a tree gets its eyes on
// the trunk and not out at the edge of the canopy). Cached per geometry.
const FIT = new Map();
const _ray = new THREE.Raycaster(), _probeMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
function fit(mesh, kind) {
  const geo = mesh.geometry, key = geo.uuid + ':' + mesh.scale.x.toFixed(2);
  let f = FIT.get(key);
  if (f) return f;
  const K = LIVING[kind];
  if (!geo.boundingBox) geo.computeBoundingBox();
  const bb = geo.boundingBox, sc = mesh.scale.x;
  const min = bb.min.clone().multiplyScalar(sc), max = bb.max.clone().multiplyScalar(sc);
  const h = max.y - Math.max(0, min.y), cx = (min.x + max.x) / 2, cz = (min.z + max.z) / 2;
  // cars and benches are long: their face is on the end, their limbs along the sides
  const long = (max.z - min.z) > (max.x - min.x) * 1.5;
  const probe = new THREE.Mesh(geo, _probeMat);
  probe.scale.setScalar(sc); probe.updateMatrixWorld(true);
  const cast = (ox, oy, oz, dx, dz, fallback) => {
    _ray.set(new THREE.Vector3(ox, oy, oz), new THREE.Vector3(dx, 0, dz));
    const hit = _ray.intersectObject(probe, false)[0];
    return hit ? hit.point : fallback;
  };
  const eyeY = Math.min(h * K.eyeY, K.maxEye ?? 99), shY = Math.min(h * K.shY, K.maxSh ?? 99);
  const front = cast(cx, eyeY, max.z + 2, 0, -1, new THREE.Vector3(cx, eyeY, max.z));
  const shR = cast(max.x + 2, shY, cz, -1, 0, new THREE.Vector3(max.x, shY, cz));
  const shL = cast(min.x - 2, shY, cz, 1, 0, new THREE.Vector3(min.x, shY, cz));
  f = {
    h, w: max.x - min.x, d: max.z - min.z, cx, cz, long,
    eye: new THREE.Vector3(cx, eyeY, front.z + K.eye * 0.3),
    shL: new THREE.Vector3(shL.x, shY, cz), shR: new THREE.Vector3(shR.x, shY, cz),
    hipX: Math.max(0.13, (max.x - min.x) * 0.5 * K.hip),
    hipZ: long ? [cz + (max.z - min.z) * 0.24, cz - (max.z - min.z) * 0.24] : [cz],
  };
  FIT.set(key, f);
  return f;
}

export class LivingProp {
  // mesh: the prop (its origin on the ground, facing +Z). mat: the vertex-colour material for the limbs.
  constructor(mesh, kind, mat) {
    const K = this.K = LIVING[kind] || LIVING.bin;
    this.kind = kind;
    this.mesh = mesh;
    const F = this.F = fit(mesh, kind);
    const s = this.s = clamp(0.75 + F.h * 0.22, 0.85, 1.35) * (kind === 'car' ? 1.25 : 1);
    this.root = new THREE.Group();          // on the ground, turned to face where it's going
    this.body = new THREE.Group();          // rides up on the legs; the prop hangs in it
    this.root.add(this.body);
    this.limbs = [];
    const part = (geo, parent, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = mesh.castShadow;
      parent.add(m);
      this.limbs.push(m);
      return m;
    };
    // legs: hip -> knee -> sneaker (a long prop gets a pair at each end)
    const lg = legGeos(K.leg, s);
    this.legs = [];
    for (const hz of F.hipZ) for (const sd of [-1, 1]) {
      const hip = part(lg.thigh, this.body, F.cx + sd * F.hipX, 0.04, hz);
      const knee = part(lg.shin, hip, 0, -K.leg / 2, 0);
      this.legs.push({ hip, knee, sd, off: (sd > 0 ? Math.PI : 0) + (hz === F.hipZ[0] ? 0 : Math.PI) });
    }
    // arms: shoulder -> elbow -> glove
    const ag = armGeos(K.arm, s);
    this.arms = [];
    for (const sd of [-1, 1]) {
      const at = sd < 0 ? F.shL : F.shR;
      const sh = part(ag.upper, this.body, at.x - sd * 0.03, at.y, F.long ? F.cz + F.d * 0.3 : at.z);
      const el = part(ag.fore, sh, 0, -K.arm / 2, 0);
      this.arms.push({ sh, el, sd });
    }
    // a face
    const eg = eyeGeos(K.eye);
    this.eyes = new THREE.Group();
    this.eyes.position.copy(F.eye);
    this.body.add(this.eyes);
    this.whites = part(eg.whites, this.eyes);
    this.pupils = part(eg.pupils, this.eyes);
    this.brows = part(eg.brows, this.eyes);

    this.pos = this.root.position;
    this.yaw = 0;
    this.k = 0;            // 0 asleep (no limbs) .. 1 awake
    this.awake = true;     // false: folding back up
    this.ph = rand(0, TAU);
    this.run = 0;          // 0 standing .. 1 flat out
    this.speed = 0;
    this.atk = null;       // { t, dur, arm }
    this.grab = 0;         // 0..1 both arms round somebody
    this.flinch = 0;
    this.blink = rand(1, 3);
    this.look = 0;
    this.adopt();
    this.pose(0, 0);
  }

  // take the prop into the body (and take it back if something else re-parented it)
  adopt() {
    const m = this.mesh;
    if (m.parent !== this.body) { this.body.add(m); m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); }
  }

  // one frame. time only drives the idle bounce and the blink.
  pose(dt, time) {
    const K = this.K, s = this.s;
    this.k = clamp(this.k + dt * (this.awake ? 2.3 : -3.2), 0, 1);
    const k = this.awake ? backOut(this.k) : this.k * this.k;
    this.run += (clamp(this.speed / 7, 0, 1) - this.run) * Math.min(1, dt * 9);
    this.ph += dt * (4.5 + this.speed * 1.15) * (this.run > 0.05 ? 1 : 0);
    this.flinch = Math.max(0, this.flinch - dt * 3.5);
    const run = this.run, ph = this.ph;
    const idle = Math.sin(time * 5.5 + this.ph0()) * (1 - run);

    // the punch: wind up, throw, hold a beat, come back
    let punch = 0, wind = 0, arm = -1;
    if (this.atk) {
      const a = this.atk;
      a.t += dt;
      const u = a.t / a.dur;
      arm = a.arm;
      wind = u < 0.32 ? Math.sin((u / 0.32) * Math.PI * 0.5) : Math.max(0, 1 - (u - 0.32) / 0.12);
      punch = u < 0.32 ? 0 : u < 0.5 ? (u - 0.32) / 0.18 : Math.max(0, 1 - (u - 0.62) / 0.38);
      punch = clamp(punch, 0, 1);
      if (u >= 1) this.atk = null;
    }

    // the body: up on its legs, bobbing, leaning into the run, squashed by a blow
    const legLen = K.leg * 0.93 + 0.07 * s;
    const squash = 1 - this.flinch * 0.22;
    this.body.position.set(0, legLen * k * (1 - 0.05 * run) + Math.abs(Math.sin(ph)) * 0.09 * run * k + idle * 0.025 * k, punch * 0.28 - wind * 0.12);
    this.body.rotation.set(0.2 * run + punch * 0.26 - wind * 0.16 - this.flinch * 0.3, 0, Math.sin(ph) * 0.07 * run);
    this.body.scale.set(1 + (1 - squash) * 0.6, squash, 1 + (1 - squash) * 0.6);

    for (const L of this.legs) {
      const p = ph + L.off;
      L.hip.scale.setScalar(Math.max(0.001, k));
      L.hip.rotation.set(-Math.sin(p) * 0.95 * run - 0.2 * run + punch * 0.25 * L.sd, 0, L.sd * (0.06 + 0.1 * (1 - run)) * 1);
      L.knee.rotation.x = (0.12 + Math.max(0, Math.cos(p)) * 1.25) * run + this.flinch * 0.5;
    }
    for (let i = 0; i < this.arms.length; i++) {
      const A = this.arms[i], p = ph + (A.sd > 0 ? 0 : Math.PI);
      A.sh.scale.setScalar(Math.max(0.001, k));
      // at rest: out from the side, elbows bent, fists up; pumping when it runs
      let rx = Math.sin(p) * 1.05 * run - 0.25 * (1 - run), rz = A.sd * (0.55 + 0.2 * (1 - run) + idle * 0.04), el = -(1.5 * run + 1.9 * (1 - run));
      if (i === arm) { rx = wind * 1.0 - punch * 1.75; rz = A.sd * (0.3 - punch * 0.15); el = -(1.9 * wind * (1 - punch) + 0.1 * punch); }
      if (this.grab > 0) { const g = this.grab; rx = rx * (1 - g) - 1.45 * g; rz = rz * (1 - g) - A.sd * 0.28 * g; el = el * (1 - g) - 0.5 * g; }
      A.sh.rotation.set(rx, 0, rz);
      A.el.rotation.x = el;
    }
    // eyes: pop open, blink now and then, look where it's going
    this.blink -= dt;
    if (this.blink < -0.11) this.blink = rand(1.6, 4);
    const lid = this.blink < 0 ? 0.12 : 1;
    this.eyes.scale.set(k, k * lid * (1 + this.flinch * 0.5), k);
    this.pupils.position.x += (this.look * K.eye * 0.3 - this.pupils.position.x) * Math.min(1, dt * 10);
    this.brows.position.y = (this.atk || this.grab > 0.3 ? -K.eye * 0.22 : 0) + this.flinch * K.eye * 0.5;
    this.root.rotation.y = this.yaw;
  }
  ph0() { return this.F.h * 3.1; }

  // a fixed pose, for a still picture (the asset catalog)
  still(run = 1, ph = 1.15) { this.k = 1; this.awake = true; this.run = run; this.speed = run * 7; this.ph = ph; this.pose(0, 0); return this; }

  dispose() {
    this.root.parent?.remove(this.root);
    for (const m of this.limbs) m.userData.outline?.parent?.remove(m.userData.outline);
  }
}

// ======================================================================
// the game's side of it
// ======================================================================
export const livingMethods = {
  initLiving() { this.living = []; },

  // l: a prop already on the street (it's taken off the street for the duration);
  // or none, and one of `kind` is conjured at (x, z)
  wakeProp(l, kind, x, z, { dur = 11, mode = 'mob', delay = 0 } = {}) {
    const W = this.world;
    const mesh = l ? l.mesh : W.makePropMesh(kind);
    // (where it stands and which way it faces, before it's lifted off the street into its new body)
    const home = l ? mesh.parent : null, yaw = l ? mesh.rotation.y : rand(0, TAU);
    if (l) { l.busy = true; x = mesh.position.x; z = mesh.position.z; }
    const lp = new LivingProp(mesh, l ? l.type : kind, W.vcMat);
    lp.l = l; lp.mode = mode;
    lp.home = home;
    lp.yaw = yaw;
    lp.pos.set(x, W.groundHeightAt(x, z), z);
    lp.until = this.time + dur + delay;
    lp.wakeAt = this.time + delay;
    lp.started = false;
    lp.k = 0;
    lp.hp = lp.K.hp; lp.cd = rand(0.2, 0.5); lp.repath = 0; lp.target = null; lp.hitAt = 0; lp.struck = 0;
    lp.slot = rand(0, TAU); lp.slotR = rand(2.4, 4.2);
    lp.conjured = !l;
    if (!l) lp.root.visible = false;
    this.scene.add(lp.root);
    this.living.push(lp);
    return lp;
  },

  // back to being furniture, where it stands
  sleepProp(lp, quiet = false) {
    const i = this.living.indexOf(lp);
    if (i >= 0) this.living.splice(i, 1);
    const W = this.world, l = lp.l, m = lp.mesh, x = lp.pos.x, z = lp.pos.z;
    if (lp.held) { lp.held.pinUntil = 0; lp.held = null; }
    if (l && l.alive) {
      const home = lp.home?.parent ? lp.home : this.scene;      // (its block may have streamed out meanwhile)
      home.add(m);
      const gy = W.groundHeightAt(x, z);
      m.position.set(x, gy, z);
      m.rotation.set(0, lp.yaw, 0);
      l.x = x; l.z = z; l.baseY = gy; l.busy = false;
      if (!quiet) { this.dustRing(x, z, FXC.dust, FXC.dustDeep, 6, 3, 1.2); l.wobble = 0.3; }
    } else if (!l) {
      if (!quiet) this.poof(x, lp.pos.y + 0.8, z, GREEN, GREEN_DEEP, 8);
      m.parent?.remove(m);
      if (!m.userData.authored) m.geometry.dispose(); else m.material?.dispose?.();
    }
    lp.dispose();
  },

  resetLiving(quiet = false) { for (const lp of [...(this.living || [])]) this.sleepProp(lp, quiet); },

  wakeFx(lp) {
    const x = lp.pos.x, y = lp.pos.y, z = lp.pos.z, h = lp.F.h;
    this.sfxAt('wake', x, z, true);
    this.energy.halo(x, y + h * 0.5, z, { color: GREEN, size: 2.2 + h, dur: 0.35, hdr: 1.7 });
    this.energy.embers(x, y + 0.2, z, { count: 10, color: 0xc8ff9a, speed: 2.5, life: 1.0, size: 0.12, lift: 4, up: 3, spread: 0.8 });
    this.fx.ring(x, z, { color: GREEN, maxR: 2.4 + lp.K.r, dur: 0.4, y: y + 0.12 });
    this.fx.emit(x, y + h * 0.6, z, { count: 8, shape: 'spark', color: GREEN, color2: 0xffffff, speed: 5, life: 0.5, size: 1.2, spin: 8 });
    this.bam(x, y + h + 0.9, z, 'wake', 0.85);
  },

  // a spot near (x, z) to conjure one at
  livingSpot(x, z, r0, r1) {
    for (let i = 0; i < 10; i++) {
      const a = rand(0, TAU), r = rand(r0, r1), px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
      if (!this.world.isBlocked(px, pz, 0.9)) return { x: px, z: pz };
    }
    return { x: x + rand(-1.5, 1.5), z: z + rand(-1.5, 1.5) };
  },
  livingKindsHere(x, z) {
    return this.world.themeAt(Math.round(x / PITCH), Math.round(z / PITCH)) === 'suburb' ? ['mailbox', 'bush', 'tree', 'bin', 'hydrant'] : ['hydrant', 'bin', 'lamppost', 'mailbox', 'bench'];
  },

  // ---------------- the power button: one sidekick ----------------
  power_animation(P, ch) {
    for (const lp of [...this.living]) if (lp.mode === 'guard') { lp.until = Math.min(lp.until, this.time); }
    const x = ch.pos.x, z = ch.pos.z;
    const near = this.world.liftablesNear({ x, z }, 13).filter(({ l }) => l.type !== 'car' && !l.burning && LIVING[l.type]).sort((a, b) => a.d - b.d)[0];
    let lp;
    if (near) lp = this.wakeProp(near.l, near.l.type, 0, 0, { dur: 10, mode: 'guard' });
    else { const p = this.livingSpot(x + Math.sin(ch.yaw) * 2, z + Math.cos(ch.yaw) * 2, 0.5, 2); lp = this.wakeProp(null, pick(this.livingKindsHere(x, z).slice(0, 4)), p.x, p.z, { dur: 10, mode: 'guard' }); }
    const tx = lp.pos.x, tz = lp.pos.z, oy = ch.feetY + 1.4;
    this.energy.bolt(x, oy, z, tx, lp.pos.y + 0.8, tz, { color: GREEN, width: 0.26, dur: 0.35, jag: 0.25 });
    this.energy.bolt(x, oy, z, tx, lp.pos.y + 0.8, tz, { color: 0xffffff, width: 0.1, dur: 0.25, jag: 0.4 });
    ch.yaw = Math.atan2(tx - x, tz - z);
    return true;
  },

  // ---------------- the finisher: the whole street ----------------
  super_animation(P, ch, t) {
    const x = ch.pos.x, z = ch.pos.z, e = this.energy, gy = this.world.groundHeightAt(x, z);
    const R = 17, MAX = 7, MIN = 4;
    const found = this.world.liftablesNear({ x, z }, R).filter(({ l }) => !l.burning && LIVING[l.type]).sort((a, b) => a.d - b.d).slice(0, MAX);
    ch.cast('animation', true);
    P.super = { id: 'animation', t: 0, dur: 0.95, plant: true };
    P.invulnUntil = Math.max(P.invulnUntil, t + 1.0);
    let n = 0;
    for (const { l, d } of found) { this.wakeProp(l, l.type, 0, 0, { dur: 11, mode: 'mob', delay: 0.1 + d / 34 }); n++; }
    // a quiet street: what's under the pavement comes up to make the numbers
    const kinds = this.livingKindsHere(x, z);
    for (let i = n; i < MIN; i++) {
      const p = this.livingSpot(x, z, 2.5, 5.5);
      this.wakeProp(null, kinds[i % kinds.length], p.x, p.z, { dur: 11, mode: 'mob', delay: 0.15 + i * 0.09 });
    }
    SFX.worldshift();
    e.dome(x, gy, z, { color: GREEN, radius: R, dur: 0.7, hdr: 1.2 });
    e.halo(x, ch.feetY + 1.5, z, { color: 0xd8ffb0, size: 8, dur: 0.5, hdr: 1.8 });
    e.impactLines(0.7, { color: 0xe4ffd0, ink: 0.3 });
    this.fx.ring(x, z, { color: GREEN, maxR: R, dur: 0.7, burst: true });
    this.fx.ring(x, z, { color: 0xffffff, maxR: R * 0.7, dur: 0.5 });
    this.atmos.flash(x, ch.feetY + 2, z, GREEN, 26, 0.8, 24);
    this.atmos.impactFrame(GREEN);
    this.fx.addShake(0.4);
    this.superCrane(0.9, 12, 0.75);
    return true;
  },
  tick_animation(S, P, ch) {
    if (S.t < S.dur) return false;
    ch.stopCast();
    return true;
  },

  // ---------------- every frame ----------------
  updateLiving(dt) {
    if (!this.living.length) return;
    const P = this.player?.ch, t = this.time;
    for (const lp of [...this.living]) {
      if (t < lp.wakeAt) continue;
      if (!lp.started) { lp.started = true; lp.root.visible = true; this.wakeFx(lp); }
      lp.adopt();
      if (lp.l && !lp.l.alive) { lp.l = null; lp.conjured = true; }
      if (lp.awake && (t >= lp.until || !P || !P.alive)) { lp.awake = false; lp.speed = 0; lp.grab = 0; if (lp.held) { lp.held.pinUntil = 0; lp.held = null; } }
      if (!lp.awake) {
        lp.speed = 0;
        lp.pose(dt, t);
        if (lp.k <= 0) this.sleepProp(lp);
        continue;
      }
      if (lp.k > 0.85) this.livingThink(lp, P, dt);
      lp.pose(dt, t);
      // sneakers slap the pavement
      if (lp.speed > 4 && Math.sin(lp.ph) * Math.sin(lp.ph - dt * (4.5 + lp.speed * 1.15)) < 0 && Math.random() < 0.6) {
        this.fx.emit(lp.pos.x, lp.pos.y + 0.1, lp.pos.z, { count: 1, shape: 'puff', color: FXC.dust, color2: FXC.dustDeep, speed: 1.2, life: 0.35, size: 1.1, gravity: 0, drag: 3 });
      }
    }
  },

  // run at (x, z), stopping `stop` short of it. Returns the distance left.
  livingMove(lp, x, z, stop, dt, top = lp.K.speed) {
    const dx = x - lp.pos.x, dz = z - lp.pos.z, d = Math.hypot(dx, dz);
    if (d > stop) {
      const sp = Math.min(top, 2.5 + (d - stop) * 4.5) * (lp.atk ? 0.25 : 1);
      lp.speed = sp;
      lp.pos.x += (dx / d) * sp * dt; lp.pos.z += (dz / d) * sp * dt;
      this.world.resolve(lp.pos, lp.K.r, 0);
      lp.pos.y = this.world.groundHeightAt(lp.pos.x, lp.pos.z);
    } else lp.speed = 0;
    if (d > 0.3) lp.yaw += wrap(Math.atan2(dx, dz) - lp.yaw) * Math.min(1, dt * 11);
    return d;
  },

  livingThink(lp, P, dt) {
    const t = this.time, K = lp.K, guard = lp.mode === 'guard';
    lp.cd -= dt; lp.repath -= dt;
    lp.grab += ((lp.held ? 1 : 0) - lp.grab) * Math.min(1, dt * 10);

    // a blow it has coming lands: it's furniture, it can take a few
    if (lp.hitAt && t >= lp.hitAt) {
      lp.hitAt = 0; lp.hp--;
      lp.flinch = 1;
      this.hitFx(lp.pos.x, lp.pos.y + lp.F.h * 0.6 + 0.4, lp.pos.z, 0.7);
      this.sfxAt('slam', lp.pos.x, lp.pos.z, true);
      if (lp.held) { lp.held.pinUntil = 0; lp.held = null; lp.cd = 1.0; }
      if (lp.hp <= 0) { lp.until = t; return; }
    }

    // who to go for
    const b0 = lp.target;
    if (lp.repath <= 0 || !b0 || !b0.ch.alive || b0.held || this.isAlly(b0)) {
      lp.repath = 0.45;
      const reach = guard ? 9.5 : 14;
      let best = null, bs = 1e9;
      for (const b of this.bots) {
        if (!b.ch.alive || b.held || this.isAlly(b) || b.ch.altitude > 2.5) continue;
        const dP = Math.hypot(b.ch.pos.x - P.pos.x, b.ch.pos.z - P.pos.z);
        if (dP > reach) continue;
        // the mob spreads out over everyone; the sidekick goes for whoever is after you
        let s = guard ? dP + ((b.target === 'player' || b.hunter) ? -6 : 0) + (b === b0 ? -2 : 0)
          : Math.hypot(b.ch.pos.x - lp.pos.x, b.ch.pos.z - lp.pos.z) + (b.mobbed || 0) * 2.6 + (b === b0 ? -1.5 : 0);
        if (s < bs) { bs = s; best = b; }
      }
      if (lp.held && lp.held !== best) { lp.held.pinUntil = 0; lp.held = null; }
      lp.target = best;
    }
    const b = lp.target;
    if (!b) {
      // nobody about: keep station round the hero
      lp.held = null;
      const a = lp.slot + t * 0.3;
      this.livingMove(lp, P.pos.x + Math.sin(a) * lp.slotR, P.pos.z + Math.cos(a) * lp.slotR, 0.6, dt, 13);
      lp.look = 0;
      return;
    }
    b.mobbed = (b.mobbed || 0) + 1;
    const reach = K.r + 0.75 + 0.5 * b.ch.curScale;
    const d = this.livingMove(lp, b.ch.pos.x, b.ch.pos.z, reach * 0.82, dt);
    lp.look = clamp(wrap(Math.atan2(b.ch.pos.x - lp.pos.x, b.ch.pos.z - lp.pos.z) - lp.yaw) * 2, -1, 1);
    const armored = b.hunter && this.director.phase === 'strike';

    if (guard) {
      // the sidekick: arms round them. Held, they can't swing and every blow of yours is a counter;
      // they shake it off after a few seconds (sooner, if they're one of the ones ending the round)
      if (!lp.held && d < reach + 0.3 && lp.cd <= 0) {
        lp.held = b; lp.heldAt = t; lp.slapAt = t + 0.5;
        this.bam(b.ch.pos.x, b.ch.feetY + 2.2, b.ch.pos.z, 'hit', 0.8);
        this.sfxAt('punch', lp.pos.x, lp.pos.z, true);
        b.ch.hitReaction(!armored);
      }
      if (lp.held === b) {
        if (d > reach + 1.6 || t - lp.heldAt > (armored ? 1.4 : 3.6)) {
          lp.held = null; b.pinUntil = 0; lp.cd = 1.3; lp.flinch = 0.7;      // shoved off
        } else {
          b.pinUntil = t + 0.2;
          b.openUntil = Math.max(b.openUntil || 0, t + 0.25);
          b.guardUntil = 0;
          b.attackCd = Math.max(b.attackCd, 0.3);
          for (let i = this.pendingHits.length - 1; i >= 0; i--) if (this.pendingHits[i].bot === b) this.pendingHits.splice(i, 1)[0].cancelled = true;
          if (t >= lp.slapAt) {
            lp.slapAt = t + 0.9;
            if (b.hp > 14) b.hp -= 10;                                       // it softens them up; the finish is yours
            b.ch.hitReaction(!armored);
            this.hitFx(b.ch.pos.x, b.ch.feetY + 1.4, b.ch.pos.z, 0.6);
          }
        }
      }
      return;
    }

    // the mob: swarmed enemies can't walk away, and swing back
    if (d < 4.5) b.pinUntil = Math.max(b.pinUntil || 0, t + 0.25);
    if (d < reach + 0.9 && !lp.hitAt && !this.stop && b.attackCd <= 0 && !b.ch.attacking && !b.ch.frozen && !(b.dazeUntil > t) && Math.random() < dt * 1.4) {
      const mv = b.ch.startAttack();
      b.attackCd = mv.duration + rand(0.4, 0.9);
      b.ch.yaw = Math.atan2(lp.pos.x - b.ch.pos.x, lp.pos.z - b.ch.pos.z);
      lp.hitAt = t + mv.hits[0];
    }
    if (d < reach + 0.25 && lp.cd <= 0 && !lp.atk) {
      lp.atk = { t: 0, dur: 0.5, arm: Math.random() < 0.5 ? 0 : 1 };
      lp.cd = 0.5 + rand(0.2, 0.45);
      lp.struck = t + 0.5 * 0.42;
      lp.strikeAt = b;
    }
    if (lp.struck && t >= lp.struck) {
      const v = lp.strikeAt;
      lp.struck = 0;
      if (v && v.ch.alive && !v.held && Math.hypot(v.ch.pos.x - lp.pos.x, v.ch.pos.z - lp.pos.z) < reach + 1.1) {
        const nx = v.ch.pos.x - lp.pos.x, nz = v.ch.pos.z - lp.pos.z, n = Math.hypot(nx, nz) || 1;
        const bx = v.ch.pos.x, by = v.ch.feetY + 1.4, bz = v.ch.pos.z;
        v.hp -= K.hit;
        v.ch.hitReaction(!armored);
        if (!armored) for (let i = this.pendingHits.length - 1; i >= 0; i--) if (this.pendingHits[i].bot === v) this.pendingHits.splice(i, 1)[0].cancelled = true;
        this.knock(v, nx / n, nz / n, 3.5 + K.hit * 0.05);
        this.hitFx(bx, by, bz, K.hit > 50 ? 1.3 : 0.9, true);
        this.sfxAt('punch', bx, bz, true);
        if (v.hp <= 0) this.killBot(v, { byPlayer: true });
        else this.bam(bx, by + 0.1, bz, 'hit', 0.8);
      }
    }
  },
};
