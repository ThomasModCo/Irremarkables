// The second wave of powers: Hypnosis, Acoustikinesis, Chronokinesis and
// Gravitokinesis. (Animation, the fifth, has its own file: living.js.)
//
//   power          the power button            the finisher
//   hypnosis       Turn an enemy               Mass Hypnosis   everyone near you changes sides
//   sonic          Sonic beam (dazes)          Banshee         a scream: kills close, dazes wide, breaks glass
//   chrono         Foresight (their next       Time Stop       the whole map stands still but you
//                  four moves, shown)
//   gravity        Flip their gravity          Sidewinder      down is sideways for a few seconds
//
// Each of these puts enemies into a state the ordinary bot brain knows nothing
// about (turned, dazed, lofted, falling sideways, stopped, following a script),
// so the game asks botOverride() about every bot before it thinks for itself.
//
// Nothing here pays out on its own: a kill is still Game.killBot, whose bounty
// goes through the round director like every other.
//
// These are methods of Game (installed onto its prototype by game.js).
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { FXC } from './fx.js';
import { SFX } from './audio.js';
import { rand, clamp } from './utils.js';

const now = () => performance.now() / 1000;
const TAU = Math.PI * 2;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
const smooth = (x) => { const k = clamp(x, 0, 1); return k * k * (3 - 2 * k); };

export const C2 = {
  hyp: 0xe052ff, hypDeep: 0x7a1fb8,
  sonic: 0xff4d5e, sonicHot: 0xffe1e4,
  chrono: 0x4d7dff, chronoHot: 0xd4e2ff,
  grav: 0x8b3dff, gravHot: 0xff9a3c,
  glass: 0xe2f5ff, glassDeep: 0x7fb6e8,
};

// how long things last (seconds of game time)
const T = {
  turn: 10, massTurn: 9, massR: 13,
  beam: 1.7, beamLen: 17, daze: 3.6,
  screamKill: 6.5, screamDaze: 15, screamGlass: 26, screamDazeT: 5,
  stop: 5, stopIn: 0.35, stopOut: 0.5,
  loftPeak: 8.5, loftDamage: 70,
  side: { tilt: 0.55, back: 2.15, end: 2.9, accel: 30, kill: 12 },
};

// ---- small textures drawn once ----
let SWIRL = null;
function swirlTexture() {
  if (SWIRL) return SWIRL;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.lineCap = 'round';
  for (const [w, col] of [[15, '#2a0a3a'], [8, '#ffffff']]) {
    g.strokeStyle = col; g.lineWidth = w;
    g.beginPath();
    for (let i = 0; i <= 150; i++) { const a = i * 0.15, r = 3 + i * 0.34; g[i ? 'lineTo' : 'moveTo'](64 + Math.cos(a) * r, 64 + Math.sin(a) * r); }
    g.stroke();
  }
  SWIRL = new THREE.CanvasTexture(c);
  SWIRL.colorSpace = THREE.SRGBColorSpace;
  return SWIRL;
}
// cracked car glass: a few variants, so no two cars break alike
const CRACKS = [];
function crackTexture(i) {
  if (CRACKS[i]) return CRACKS[i];
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(232,244,255,0.42)'; g.fillRect(0, 0, 128, 128);          // frosted
  const hits = 1 + (i % 3);
  for (let h = 0; h < hits; h++) {
    const cx = rand(24, 104), cy = rand(24, 104), n = 7 + Math.floor(rand(0, 6));
    g.fillStyle = 'rgba(12,14,24,0.92)';
    g.beginPath();
    for (let k = 0; k < n; k++) { const a = (k / n) * TAU, r = rand(5, 17); g[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 1.6;
    for (let k = 0; k < n; k++) {
      let a = (k / n) * TAU + rand(-0.15, 0.15), x = cx, y = cy;
      g.beginPath(); g.moveTo(x, y);
      for (let s = 0; s < 5; s++) { a += rand(-0.3, 0.3); x += Math.cos(a) * rand(10, 22); y += Math.sin(a) * rand(10, 22); g.lineTo(x, y); }
      g.stroke();
    }
    g.lineWidth = 1;
    for (const rr of [24, 40]) { g.beginPath(); for (let k = 0; k <= n; k++) { const a = (k / n) * TAU, r = rr + rand(-4, 4); g[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r); } g.stroke(); }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  CRACKS[i] = t;
  return t;
}

const ICON = {
  atk: '<svg viewBox="0 0 32 32"><path d="M5 27 L8 20 L22 4 L28 4 L28 10 L12 24 Z M4 20 L12 28" fill="currentColor" stroke="#141018" stroke-width="2.5" stroke-linejoin="round"/></svg>',
  blk: '<svg viewBox="0 0 32 32"><path d="M16 3 L27 7 V15 C27 22 22 27 16 29 C10 27 5 22 5 15 V7 Z" fill="currentColor" stroke="#141018" stroke-width="2.5" stroke-linejoin="round"/></svg>',
  opn: '<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="11" fill="none" stroke="#141018" stroke-width="7"/><circle cx="16" cy="16" r="11" fill="none" stroke="currentColor" stroke-width="3.5"/><circle cx="16" cy="16" r="4" fill="currentColor" stroke="#141018" stroke-width="2"/></svg>',
};
const STEP = {
  atk: { word: 'SWING', answer: 'BLOCK', dur: 1.05 },
  blk: { word: 'GUARD', answer: 'WAIT', dur: 1.1 },
  opn: { word: 'OPEN', answer: 'STRIKE', dur: 1.6 },
};

export const power2Methods = {
  initPowers2() {
    this.p2 = { later: [], rings: [], ringI: 0, sat: 0, tint: 0, tintCol: 'stop', smashes: 0 };
    this.stop = null;      // Time Stop
    this.fore = null;      // Foresight
    this.sideG = null;     // Sidewinder
    const app = document.getElementById('app');
    const tint = document.createElement('div');
    tint.id = 'timetint'; tint.className = 'timetint';
    app.insertBefore(tint, document.getElementById('cine'));
    this.p2.tintEl = tint;
    const fs = document.createElement('div');
    fs.id = 'foresight'; fs.className = 'fs hidden';
    app.appendChild(fs);
    this.p2.fsEl = fs;
  },

  // the round is over (or the hero is dead): let go of everything
  resetPowers2() {
    const p2 = this.p2;
    if (!p2) return;
    p2.later.length = 0;
    if (this.fore) this.foreEnd();
    for (const r of p2.rings) if (r) r.visible = false;
    for (const b of this.bots) {
      if (b.doomed || b.loft || b.side) { b.held = false; b.ch.setHeld(false); b.ch.altitude = 0; b.ch.tumbleRate = 0; b.ch.tumble = 0; }
      if (b.doomed) b.ch.setOpacity(1);
      b.doomed = b.loft = b.side = null;
      b.ts = undefined; b.allyUntil = 0; b.dazeUntil = 0; b.forceParry = false;
      if (b.swirl) b.swirl.visible = false;
    }
    for (const c of this.corpses) c.pin = false;
    this.stop = null; this.fore = null; this.sideG = null;
    if (p2.disc) p2.disc.visible = false;
    p2.fsEl.classList.add('hidden');
    p2.tint = 0; p2.sat = 0;
    this.applyTint(0);
    const P = this.player;
    if (P) { P.sonicUntil = 0; if (P.ch.lean) P.ch.lean = null; }
  },

  later(delay, fn) { this.p2.later.push({ at: this.time + delay, fn }); },

  // a ring of sound: a flat hoop that flies along a direction and opens out
  sonicRing(x, y, z, dx, dy, dz, { r0 = 0.3, r1 = 1.6, speed = 28, life = 0.5, color = C2.sonic, flat = false } = {}) {
    const p2 = this.p2;
    let m = p2.rings[p2.ringI];
    if (!m) {
      m = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 40), new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      m.userData.noOutline = true; m.frustumCulled = false; m.renderOrder = 6;
      this.scene.add(m);
      p2.rings[p2.ringI] = m;
    }
    p2.ringI = (p2.ringI + 1) % 56;
    m.visible = true;
    m.material.color.set(color);
    m.position.set(x, y, z);
    if (flat) m.rotation.set(-Math.PI / 2, 0, 0); else m.lookAt(x + dx, y + dy, z + dz);
    m.userData.r = { t: 0, life, r0, r1, vx: dx * speed, vy: dy * speed, vz: dz * speed };
    m.scale.setScalar(r0);
    return m;
  },

  // ======================================================================
  // every frame of play
  // ======================================================================
  updatePowers2(dt) {
    const p2 = this.p2, P = this.player, t = this.time;
    this.p2Fx(dt);
    if (P.sonicUntil > t) this.sonicBeam(P, P.ch, dt); else if (P.sonicOn) { P.sonicOn = false; P.ch.stopCast(); }
    if (this.stop) this.stopTick(dt);
    if (this.fore) this.foreTick(dt);
    // corpses held to a wall by sideways gravity settle flat against it
    if (this.sideG) for (const c of this.corpses) if (c.pin) c.ch.tumble += (Math.PI / 2 - c.ch.tumble) * Math.min(1, dt * 9);

    // the screen: cold and drained while time is stopped, a blue wash for the vision
    const wantTint = this.stop && !this.stop.releasing ? 1 : this.fore?.phase === 'vision' ? 0.7 : 0;
    const raw = this.rawDt ?? dt;
    p2.tint += (wantTint - p2.tint) * Math.min(1, raw * (wantTint > p2.tint ? 9 : 4));
    if (Math.abs(p2.tint - (p2.tintShown ?? 0)) > 0.004 || (p2.tint < 0.004 && p2.tintShown)) this.applyTint(p2.tint);
  },

  // the purely visual half (delayed effects, sound rings, the spiral): the lobby runs this too
  p2Fx(dt) {
    const p2 = this.p2, t = this.time;
    for (let i = p2.later.length - 1; i >= 0; i--) if (p2.later[i].at <= t) p2.later.splice(i, 1)[0].fn();
    for (const m of p2.rings) {
      if (!m || !m.visible) continue;
      const r = m.userData.r;
      r.t += dt;
      const k = r.t / r.life;
      if (k >= 1) { m.visible = false; continue; }
      m.position.x += r.vx * dt; m.position.y += r.vy * dt; m.position.z += r.vz * dt;
      m.scale.setScalar(r.r0 + (r.r1 - r.r0) * ease(k));
      m.material.opacity = 0.9 * (1 - k * k);
    }
    if (this.world.smashU) this.world.smashU.uSmashT.value = t;
    if (p2.swirlMat) p2.swirlMat.rotation = -t * 5;
    if (p2.disc?.visible) {
      const d = p2.disc.userData;
      d.t += dt;
      const k = d.t / d.dur;
      if (k >= 1) p2.disc.visible = false;
      else { p2.disc.rotation.z = -d.t * 3.2; p2.disc.scale.setScalar(d.r * (0.2 + 0.8 * ease(k * 2.2))); p2.disc.material.opacity = 0.75 * (1 - Math.pow(k, 3)); }
    }
  },

  // the hypnotist's spiral, turning on the ground (r metres across, for dur seconds)
  spiralDisc(x, y, z, r, dur = 1.5) {
    const p2 = this.p2;
    if (!p2.disc) {
      p2.disc = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: swirlTexture(), color: C2.hyp, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide }));
      p2.disc.rotation.x = -Math.PI / 2;
      p2.disc.userData.noOutline = true; p2.disc.renderOrder = 4;
      this.scene.add(p2.disc);
    }
    p2.disc.visible = true;
    p2.disc.position.set(x, y + 0.14, z);
    p2.disc.userData = { ...p2.disc.userData, t: 0, dur, r };
  },

  // a clock face thrown across the ground: the rim, twelve marks, two hands
  clockFace(x, gy, z, yaw, R = 9, dur = 0.9) {
    const e = this.energy;
    for (const [r, d] of [[R, dur * 0.55], [R * 1.07, dur * 0.7]]) this.fx.ring(x, z, { color: C2.chrono, maxR: r, dur: d });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU, r0 = R * (i % 3 ? 0.89 : 0.78), sx = Math.sin(a), cz = Math.cos(a);
      e.bolt(x + sx * r0, gy + 0.25, z + cz * r0, x + sx * R * 1.03, gy + 0.25, z + cz * R * 1.03, { color: i % 3 ? C2.chrono : 0xffffff, width: i % 3 ? 0.22 : 0.4, dur, jag: 0 });
    }
    e.bolt(x, gy + 0.3, z, x + Math.sin(yaw) * R * 0.84, gy + 0.3, z + Math.cos(yaw) * R * 0.84, { color: 0xffffff, width: 0.3, dur, jag: 0 });
    e.bolt(x, gy + 0.3, z, x + Math.sin(yaw + 2.1) * R * 0.53, gy + 0.3, z + Math.cos(yaw + 2.1) * R * 0.53, { color: C2.chronoHot, width: 0.42, dur, jag: 0 });
  },

  applyTint(k) {
    const p2 = this.p2;
    p2.tintShown = k < 0.004 ? 0 : k;
    p2.tintEl.style.opacity = p2.tintShown ? String(p2.tintShown) : '0';
    p2.tintEl.classList.toggle('vision', this.fore?.phase === 'vision');
    const g = this.atmos.grade;
    if (g) g.uniforms.uSat.value = 1.08 - (this.fore?.phase === 'vision' ? 0.3 : 0.82) * p2.tintShown;
  },

  // ======================================================================
  // the bots: asked before the ordinary brain. True when the bot was handled.
  // ======================================================================
  botOverride(b, dt) {
    const ch = b.ch, t = this.time;
    if (!ch.alive) return false;
    if (this.stop) { this.stopBot(b, dt); return true; }
    if (b.ts !== undefined) b.ts = undefined;
    if (b.side) { this.sideBot(b, dt); return true; }
    if (b.loft) { this.loftBot(b, dt); return true; }
    if (b.allyUntil && b.allyUntil <= t) this.unturn(b);
    if (b.held) return false;
    if (this.fore?.b === b) { this.foreBot(b, dt); return true; }
    if (b.dazeUntil > t) {
      ch.update(dt, t);
      this.botImpulse(b, dt);
      if (ch.rootMoved) this.world.resolve(ch.pos, 0.55, ch.altitude);
      ch.vel.set(0, 0, 0);
      ch.guard(false);
      ch.flying = false;
      if (ch.altitude > 0) ch.altitude = Math.max(0, ch.altitude - dt * 9);
      if (ch.frozen) return true;
      ch.yaw += Math.sin(t * 4.3 + ch.phase) * dt * 1.6;          // swaying on the spot
      b.dazeT = (b.dazeT ?? 0) - dt;
      if (b.dazeT <= 0) {
        b.dazeT = rand(0.65, 0.95);
        ch.hitReaction(false);
        // the birds round the head
        for (let i = 0; i < 3; i++) {
          const a = t * 6 + i * (TAU / 3);
          this.fx.emit(ch.pos.x + Math.sin(a) * 0.45, ch.feetY + 2.15 * ch.curScale, ch.pos.z + Math.cos(a) * 0.45, { count: 1, shape: 'spark', color: FXC.gold, color2: C2.sonic, speed: 0.6, life: 0.6, size: 1.1, gravity: 0.5, spin: 8 });
        }
      }
      return true;
    }
    return false;
  },

  // dazed: rooted, guard down, and every blow on them is a counter
  daze(b, dur) {
    if (!b?.ch.alive) return;
    const t = this.time;
    if (b.hunter && this.director.phase === 'strike') dur *= 0.5;      // the ones who end a round shake it off sooner
    const fresh = !(b.dazeUntil > t);
    b.dazeUntil = Math.max(b.dazeUntil || 0, t + dur);
    b.openUntil = Math.max(b.openUntil || 0, b.dazeUntil);
    b.guardUntil = 0;
    b.attackCd = Math.max(b.attackCd, 0.4);
    for (let i = this.pendingHits.length - 1; i >= 0; i--) if (this.pendingHits[i].bot === b) this.pendingHits.splice(i, 1)[0].cancelled = true;
    if (fresh) { b.dazeT = 0.5; b.ch.hitReaction(true); }
  },

  // ======================================================================
  // HYPNOSIS
  // ======================================================================
  isAlly(b) { return b.allyUntil > this.time; },

  turn(b, dur, frenzy = false) {
    const p2 = this.p2, ch = b.ch;
    if (b.hunter && this.director.phase === 'strike') dur *= 0.35;     // the ones who end a round don't stay turned for long
    b.allyUntil = this.time + dur;
    b.frenzy = frenzy;
    b.target = null; b.repath = 0; b.guardUntil = 0; b.dazeUntil = 0;
    for (const h of this.pendingHits) if (h.bot === b && h.target === 'player') h.cancelled = true;
    if (!b.swirl) {
      p2.swirlMat = p2.swirlMat || new THREE.SpriteMaterial({ map: swirlTexture(), color: 0xf6b8ff, transparent: true, depthWrite: false, fog: false });
      b.swirl = new THREE.Sprite(p2.swirlMat);
      b.swirl.scale.setScalar(0.85);
      b.swirl.position.set(0, 2.55, 0);
      b.swirl.userData.shared = true;
      ch.group.add(b.swirl);
    }
    b.swirl.visible = true;
    ch.setOpacity(1);
    const x = ch.pos.x, y = ch.feetY + 1.7, z = ch.pos.z;
    this.energy.halo(x, y, z, { color: C2.hyp, size: 3.2, dur: 0.4, hdr: 1.8 });
    this.fx.emit(x, y + 0.5, z, { count: 8, shape: 'spark', color: C2.hyp, color2: C2.hypDeep, speed: 3, life: 0.6, size: 1.2, gravity: 2, spin: 8 });
    this.fx.ring(x, z, { color: C2.hyp, maxR: 2.6, dur: 0.4 });
  },

  // the trance wears off: they come round groggy, and for a moment wide open
  unturn(b) {
    const was = b.frenzy;
    b.allyUntil = 0; b.frenzy = false; b.target = null; b.repath = 0.5;
    if (b.swirl) b.swirl.visible = false;
    if (b.ch.alive) { this.poof(b.ch.pos.x, b.ch.feetY + 2.2, b.ch.pos.z, C2.hyp, C2.hypDeep, 5); this.daze(b, was ? 1.6 : 0.9); }
  },

  // who a turned bot goes for: whoever is after you first, then whoever is near you
  allyRepath(b) {
    const P = this.player, ch = b.ch;
    b.repath = 0.45;
    b.target = null;
    if (!P?.ch.alive) return;
    const reach = b.frenzy ? 24 : 17;
    let best = null, bs = 1e9;
    for (const o of this.bots) {
      if (o === b || !o.ch.alive || o.held || o.ch.frozen || this.isAlly(o)) continue;
      if (Math.abs(o.ch.feetY - ch.feetY) > 4) continue;
      const dP = o.ch.pos.distanceTo(P.ch.pos);
      if (dP > reach) continue;
      let s = ch.pos.distanceTo(o.ch.pos) + dP * 0.5 + (o.allied || 0) * 3;
      if (o.target === 'player' || o.hunter) s -= 9;               // your bodyguard
      if (s < bs) { bs = s; best = o; }
    }
    if (best) { b.target = best; best.allied = (best.allied || 0) + 1; return; }
    // nobody to fight: fall in beside you
    const a = ch.phase * 7 + this.time * 0.2, r = 3.2;
    const wx = P.ch.pos.x + Math.sin(a) * r, wz = P.ch.pos.z + Math.cos(a) * r;
    b.wander = this.world.isBlocked(wx, wz, 0.8) ? { x: P.ch.pos.x, z: P.ch.pos.z } : { x: wx, z: wz };
  },

  power_hypnosis(P, ch) {
    let b = this.assistTarget(ch, P.moveDir);
    if (!b || this.isAlly(b)) {
      // nobody in arm's reach: the nearest one you're looking at, out to ten metres
      const fx = Math.sin(ch.yaw), fz = Math.cos(ch.yaw);
      let bs = 1e9; b = null;
      for (const o of this.bots) {
        if (!o.ch.alive || o.held || this.isAlly(o) || Math.abs(o.ch.altitude - ch.altitude) > 5) continue;
        const dx = o.ch.pos.x - ch.pos.x, dz = o.ch.pos.z - ch.pos.z, d = Math.hypot(dx, dz);
        if (d > 10.5) continue;
        const s = d * (1.7 - (dx * fx + dz * fz) / (d || 1));
        if (s < bs) { bs = s; b = o; }
      }
    }
    if (!b) return false;
    ch.yaw = Math.atan2(b.ch.pos.x - ch.pos.x, b.ch.pos.z - ch.pos.z);
    const ox = ch.pos.x + Math.sin(ch.yaw) * 0.3, oy = ch.feetY + 1.62 * ch.curScale, oz = ch.pos.z + Math.cos(ch.yaw) * 0.3;
    const tx = b.ch.pos.x, ty = b.ch.feetY + 1.6, tz = b.ch.pos.z;
    SFX.hypno();
    this.energy.bolt(ox, oy, oz, tx, ty, tz, { color: C2.hyp, width: 0.32, dur: 0.4, jag: 0.12 });
    this.energy.bolt(ox, oy, oz, tx, ty, tz, { color: 0xffffff, width: 0.12, dur: 0.3, jag: 0.2 });
    const d = Math.hypot(tx - ox, tz - oz) || 1;
    for (let i = 0; i < 5; i++) this.later(i * 0.035, () => this.sonicRing(ox, oy, oz, (tx - ox) / d, (ty - oy) / d, (tz - oz) / d, { r0: 0.15, r1: 0.7, speed: d / 0.3, life: 0.3, color: i % 2 ? 0xffffff : C2.hyp }));
    this.atmos.flash(ox, oy, oz, C2.hyp, 12, 0.4, 12);
    this.turn(b, T.turn);
    this.bam(tx, ty + 0.9, tz, 'turned', 0.95);
    return true;
  },

  super_hypnosis(P, ch, t) {
    const x = ch.pos.x, z = ch.pos.z;
    const pool = this.bots.filter((b) => b.ch.alive && !b.held && Math.hypot(b.ch.pos.x - x, b.ch.pos.z - z) < T.massR && Math.abs(b.ch.altitude - ch.altitude) < 6);
    if (!pool.length) return false;
    const gy = this.world.groundHeightAt(x, z), e = this.energy;
    ch.cast('hypnosis', true);
    SFX.hypno(); SFX.worldshift();
    P.super = { id: 'hypnosis', t: 0, dur: 1.0, x, z, pool, done: new Set(), plant: true };
    P.invulnUntil = Math.max(P.invulnUntil, t + 1.1);
    // the spiral itself, turning on the street under everyone
    this.spiralDisc(x, gy, z, T.massR);
    e.dome(x, gy, z, { color: C2.hyp, radius: T.massR, dur: 0.7, hdr: 1.3 });
    e.halo(x, ch.feetY + 1.6, z, { color: C2.hyp, size: 8, dur: 0.6, hdr: 1.8 });
    e.impactLines(0.7, { color: 0xf3c4ff, ink: 0.3 });
    for (let i = 0; i < 3; i++) this.fx.ring(x, z, { color: i === 1 ? 0xffffff : C2.hyp, maxR: T.massR * (1 - i * 0.14), dur: 0.6 + i * 0.12 });
    this.atmos.flash(x, ch.feetY + 2, z, C2.hyp, 28, 0.8, 24);
    this.atmos.impactFrame(C2.hyp);
    this.atmos.kickFringe(0.035);
    this.fx.addShake(0.4);
    this.superCrane(0.9, 11.5, 0.8);
    return true;
  },
  tick_hypnosis(S, P, ch) {
    const R = T.massR * ease(S.t / 0.6);
    for (const b of S.pool) {
      if (S.done.has(b) || !b.ch.alive || b.held) continue;
      if (Math.hypot(b.ch.pos.x - S.x, b.ch.pos.z - S.z) > R + 0.5) continue;
      S.done.add(b);
      this.turn(b, T.massTurn + rand(-0.4, 0.4), true);
    }
    if (S.t < S.dur) return false;
    ch.stopCast();
    return true;
  },

  // ======================================================================
  // ACOUSTIKINESIS
  // ======================================================================
  power_sonic(P, ch) {
    P.sonicUntil = this.time + T.beam;
    P.sonicOn = true; P.sonicT = 0;
    ch.cast('sonic', true);
    SFX.sonic();
    return true;
  },

  // the beam: from the mouth, wherever you point it, for as long as it lasts
  sonicBeam(P, ch, dt) {
    const dx = Math.sin(ch.yaw), dz = Math.cos(ch.yaw);
    const oy = ch.feetY + 1.56 * ch.curScale, ox = ch.pos.x + dx * 0.4, oz = ch.pos.z + dz * 0.4;
    let len = T.beamLen;
    for (let d = 1; d <= T.beamLen; d += 1) { if (this.world.buildingHeightAt(ox + dx * d, oz + dz * d) > oy) { len = d; break; } }
    P.sonicT -= dt;
    if (P.sonicT <= 0) {
      P.sonicT = 0.045;
      P.sonicN = (P.sonicN || 0) + 1;
      this.sonicRing(ox, oy, oz, dx, 0, dz, { r0: 0.22, r1: 1.45, speed: 34, life: len / 34, color: P.sonicN % 3 === 0 ? 0xffffff : C2.sonic });
      if (P.sonicN % 4 === 0) { SFX.sonic(); this.atmos.flash(ox + dx * 3, oy, oz + dz * 3, C2.sonic, 9, 0.14, 12); }
    }
    this.energy.bolt(ox, oy, oz, ox + dx * len, oy, oz + dz * len, { color: C2.sonicHot, width: 0.1, dur: 0.06, jag: 0.02 });
    for (const b of this.bots) {
      if (!b.ch.alive || b.held || this.isAlly(b) || Math.abs(b.ch.altitude - ch.altitude) > 2.8) continue;
      const rx = b.ch.pos.x - ox, rz = b.ch.pos.z - oz, along = rx * dx + rz * dz;
      if (along < 0 || along > len + 0.5 || Math.abs(rx * dz - rz * dx) > 1.5) continue;
      if (!(b.dazeUntil > this.time + T.daze - 0.6)) {
        if (!(b.dazeUntil > this.time)) { this.bam(b.ch.pos.x, b.ch.feetY + 2.3, b.ch.pos.z, 'dazed', 0.85); this.energy.halo(b.ch.pos.x, b.ch.feetY + 1.6, b.ch.pos.z, { color: C2.sonic, size: 2.6, dur: 0.25, hdr: 1.6 }); }
        this.daze(b, T.daze);
      }
    }
  },

  super_sonic(P, ch, t) {
    const x = ch.pos.x, z = ch.pos.z, e = this.energy;
    ch.cast('sonic', true);
    SFX.screech();
    P.sonicUntil = 0;
    P.super = { id: 'sonic', t: 0, dur: 1.45, x, z, alt: ch.altitude, done: new Set(), plant: true, fired: false, n: 0, nT: 0 };
    P.invulnUntil = Math.max(P.invulnUntil, t + 1.5);
    // the breath in
    e.dome(x, ch.feetY + 1.2, z, { color: C2.sonicHot, radius: 5, dur: 0.3, implode: true });
    this.superCrane(1.0, 12.5, 0.8);
    return true;
  },
  tick_sonic(S, P, ch, dt) {
    const FIRE = 0.32, x = S.x, z = S.z, y = ch.feetY + 1.56, e = this.energy;
    if (S.t < FIRE) {
      // air and grit drawn in toward the mouth
      const a = rand(0, TAU), r = rand(3, 5);
      this.fx.emitDir(x + Math.sin(a) * r, y + rand(-0.8, 0.8), z + Math.cos(a) * r, this._v1.set(-Math.sin(a), 0, -Math.cos(a)), { count: 2, shape: 'streak', color: 0xffffff, color2: C2.sonic, speed: 13, life: 0.25, size: 1.2, cone: 0.1 });
      return false;
    }
    if (!S.fired) {
      S.fired = true;
      const gy = this.world.groundHeightAt(x, z);
      e.dome(x, gy, z, { color: C2.sonic, radius: T.screamKill, dur: 0.4, hdr: 1.9 });
      e.dome(x, gy, z, { color: 0xffffff, radius: T.screamDaze, dur: 0.75, hdr: 1.0 });
      e.halo(x, y, z, { color: C2.sonicHot, size: 10, dur: 0.45, hdr: 2.0 });
      e.scar(x, gy, z, { kind: 'crater', size: 9, dur: 7, heat: 1.5, color: C2.sonic });
      e.impactLines(1.0, { color: 0xffe9ec, ink: 0.45 });
      this.dustRing(x, z, FXC.dust, FXC.dustDeep, 18, 13, 1.9);
      this.atmos.flash(x, y + 1, z, C2.sonic, 34, 0.9, 28);
      this.atmos.impactFrame(C2.sonic);
      this.atmos.kickFringe(0.055);
      this.fx.addShake(1.0);
      this.cam.kick({ fov: 7 });
      this.hitProps(x, z, T.screamKill, 999, 'blast');
      this.smashGlass(x, z, T.screamGlass);
    }
    // the scream keeps coming: hoops of it, along the street and up
    S.nT -= dt;
    if (S.nT <= 0 && S.t < 1.15) {
      S.nT = 0.07; S.n++;
      const col = S.n % 2 ? C2.sonic : 0xffffff;
      this.sonicRing(x, y - 0.7, z, 0, 0, 0, { r0: 0.6, r1: T.screamDaze, speed: 0, life: 0.6, color: col, flat: true });
      const a = S.n * 2.4;
      this.sonicRing(x + Math.sin(a) * 0.4, y, z + Math.cos(a) * 0.4, Math.sin(a), 0.12, Math.cos(a), { r0: 0.4, r1: 3.4, speed: 24, life: 0.55, color: col });
      this.fx.ring(x, z, { color: col, maxR: T.screamDaze, dur: 0.5 });
      this.fx.addShake(0.25);
    }
    const R = T.screamDaze * ease((S.t - FIRE) / 0.4);
    for (const b of [...this.bots]) {
      if (!b.ch.alive || b.held || S.done.has(b) || Math.abs(b.ch.altitude - S.alt) > 5) continue;
      const dx = b.ch.pos.x - x, dz = b.ch.pos.z - z, d = Math.hypot(dx, dz);
      if (d > R + 0.4) continue;
      S.done.add(b);
      if (d < T.screamKill) { this.knock(b, dx / (d || 1), dz / (d || 1), 11); this.superKill(b, 'slam', C2.sonic); }
      else { this.daze(b, T.screamDazeT); this.knock(b, dx / d, dz / d, 5); this.bam(b.ch.pos.x, b.ch.feetY + 2.3, b.ch.pos.z, 'dazed', 0.8); }
    }
    if (S.t < S.dur) return false;
    ch.stopCast();
    return true;
  },

  // Every pane within r of the scream: tower windows (the facade shader paints
  // them broken, each one differently, and they stay broken), car windows, and
  // the glass itself coming down.
  smashGlass(x, z, r) {
    const W = this.world, p2 = this.p2;
    W.smashAt?.(x, z, r, this.time);
    p2.smashes++;
    let towers = 0, cars = 0, bursts = 0;
    const cols = W.collidersNear(x, z).filter((c) => !c.prop && c.h > 8)
      .map((c) => ({ c, qx: clamp(x, c.x - c.hw, c.x + c.hw), qz: clamp(z, c.z - c.hd, c.z + c.hd) }))
      .map((o) => ({ ...o, d: Math.hypot(o.qx - x, o.qz - z) }))
      .filter((o) => o.d < r && o.d > 0.2).sort((a, b) => a.d - b.d).slice(0, 9);
    for (const { c, qx, qz, d } of cols) {
      towers++;
      // the face looking at the scream, and a direction along it
      const onX = Math.abs(qx - x) > Math.abs(qz - z);
      const nx = onX ? Math.sign(x - qx) : 0, nz = onX ? 0 : Math.sign(z - qz);
      const half = onX ? c.hd : c.hw, top = Math.min(c.h - 1, Math.sqrt(Math.max(4, r * r - d * d)));
      const n = bursts > 40 ? 2 : 6;
      for (let i = 0; i < n; i++) {
        const along = rand(-1, 1) * Math.min(half, 7), py = rand(1.6, Math.max(2.4, top));
        const px = onX ? qx : clamp(qx + along, c.x - c.hw, c.x + c.hw), pz = onX ? clamp(qz + along, c.z - c.hd, c.z + c.hd) : qz;
        const delay = Math.hypot(px - x, pz - z, py - 2) / 34 + rand(0, 0.08);
        bursts++;
        this.later(delay, () => {
          const dir = this._v1.set(nx, 0.15, nz);
          this.fx.emitDir(px + nx * 0.2, py, pz + nz * 0.2, dir, { count: 5, shape: 'shard', color: C2.glass, color2: C2.glassDeep, speed: rand(4, 8), life: rand(0.9, 1.4), size: rand(0.9, 1.5), gravity: -17, cone: 0.75, spin: 11 });
          this.fx.emitDir(px + nx * 0.2, py, pz + nz * 0.2, dir, { count: 2, shape: 'spark', color: 0xffffff, color2: C2.glass, speed: 6, life: 0.3, size: 1.1, cone: 0.6 });
          if (i < 2) this.sfxAt('glass', px, pz, true);
        });
      }
    }
    for (const { l, d } of W.liftablesNear({ x, z }, r)) {
      if (l.type !== 'car' || l.smashed) continue;
      l.smashed = true; cars++;
      this.later(d / 34, () => { if (l.alive) this.smashCar(l); });
    }
    p2.lastSmash = { towers, cars, bursts };
    return p2.lastSmash;
  },

  // a car's windows: crazed panes over the cabin, and the bits on the road
  smashCar(l) {
    const m = l.mesh;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    const bb = m.geometry.boundingBox, sx = bb.max.x - bb.min.x, sy = bb.max.y - bb.min.y, sz = bb.max.z - bb.min.z;
    // the cabin: the top part of the body, the middle of its length
    const long = sz >= sx;
    const w = (long ? sx : sz) * 0.9, len = (long ? sz : sx) * 0.5, h = sy * 0.3;
    const geo = new THREE.BoxGeometry(long ? w : len, h, long ? len : w);
    const tex = crackTexture(Math.floor(rand(0, 6)));
    const mats = [0, 1, 2, 3, 4, 5].map((f) => new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, visible: f !== 3 && f !== 2 }));
    // every face reads a different part of the sheet, turned a different way
    const uv = geo.attributes.uv;
    for (let f = 0; f < 6; f++) {
      const ox = rand(0, 0.45), oy = rand(0, 0.45), s = rand(0.5, 0.55), flip = Math.random() < 0.5;
      for (let k = 0; k < 4; k++) { const i = f * 4 + k, u = uv.getX(i), v = uv.getY(i); uv.setXY(i, ox + (flip ? 1 - u : u) * s, oy + v * s); }
    }
    const glass = new THREE.Mesh(geo, mats);
    glass.position.set((bb.min.x + bb.max.x) / 2, bb.min.y + sy * 0.74, (bb.min.z + bb.max.z) / 2 - (long ? sz : 0) * 0.04);
    glass.scale.setScalar(1.015);
    glass.userData.noOutline = true; glass.userData.toonDone = true; glass.renderOrder = 3;
    m.add(glass);
    l.glass = glass;
    const p = m.position;
    this.fx.emit(p.x, p.y + sy * 0.8, p.z, { count: 16, shape: 'shard', color: C2.glass, color2: C2.glassDeep, speed: 6, life: 1.0, size: 1.1, gravity: -16, spin: 11, spread: 1.3 });
    this.fx.emit(p.x, p.y + sy * 0.8, p.z, { count: 5, shape: 'spark', color: 0xffffff, color2: C2.glass, speed: 7, life: 0.3, size: 1.2 });
    this.sfxAt('glass', p.x, p.z, true);
    l.wobble = 0.3;
  },

  // ======================================================================
  // GRAVITOKINESIS
  // ======================================================================
  power_gravity(P, ch) {
    let b = this.assistTarget(ch, P.moveDir);
    if (!b || this.isAlly(b)) {
      const fx = Math.sin(ch.yaw), fz = Math.cos(ch.yaw);
      let bs = 1e9; b = null;
      for (const o of this.bots) {
        if (!o.ch.alive || o.held || this.isAlly(o) || o.ch.altitude > 3) continue;
        const dx = o.ch.pos.x - ch.pos.x, dz = o.ch.pos.z - ch.pos.z, d = Math.hypot(dx, dz);
        if (d > 11) continue;
        const s = d * (1.7 - (dx * fx + dz * fz) / (d || 1));
        if (s < bs) { bs = s; b = o; }
      }
    }
    if (!b) return false;
    ch.yaw = Math.atan2(b.ch.pos.x - ch.pos.x, b.ch.pos.z - ch.pos.z);
    this.loft(b);
    return true;
  },

  loft(b) {
    const ch = b.ch, x = ch.pos.x, z = ch.pos.z, gy = this.world.groundHeightAt(x, z), e = this.energy;
    for (let i = this.pendingHits.length - 1; i >= 0; i--) if (this.pendingHits[i].bot === b) this.pendingHits.splice(i, 1)[0].cancelled = true;
    b.held = true; ch.setHeld(true); ch.guard(false); ch.flying = false;
    b.guardUntil = 0; b.target = null;
    b.loft = { phase: 'up', t: 0, vy: 2 };
    ch.tumbleRate = rand(1.6, 2.6) * (Math.random() < 0.5 ? -1 : 1);
    SFX.gravUp();
    e.pillar(x, z, { color: C2.grav, height: T.loftPeak + 2, width: 1.5, dur: 0.9, hdr: 1.5, y: gy });
    e.halo(x, gy + 1.2, z, { color: C2.grav, size: 3.6, dur: 0.35, hdr: 1.7 });
    e.embers(x, gy + 0.3, z, { count: 14, color: C2.gravHot, speed: 3, life: 1.2, size: 0.12, lift: 7, up: 5, spread: 1 });
    this.fx.ring(x, z, { color: C2.grav, maxR: 3.2, dur: 0.45 });
    this.atmos.flash(x, gy + 2, z, C2.grav, 14, 0.5, 14);
    this.bam(x, gy + 2.4, z, 'flip', 0.9);
    // the lens pulls back and looks up with them
    const P = this.player?.ch;
    if (P && this.state === 'playing' && !this.player.super) {
      const side = Math.sign(this.cam.s.yaw.x) || 1, yaw0 = Math.atan2(x - P.pos.x, z - P.pos.z);
      this.cam.play('loft', { in: 0.3, hold: 1.5, out: 0.9, keep: true,
        shot: () => ({ yawAbs: yaw0 + side * 0.5, dist: 9.5, elev: -0.12, fov: 60, side: 0, focusH: 1.2, mix: 0.75 }),
        target: () => this._v2.set((P.pos.x + ch.pos.x) / 2, Math.max(1.5, ch.altitude * 0.6 + 1.2), (P.pos.z + ch.pos.z) / 2) });
    }
  },

  loftBot(b, dt) {
    const ch = b.ch, L = b.loft, t = this.time;
    L.t += dt;
    ch.vel.set(0, 0, 0);
    if (L.phase === 'up') {
      L.vy = Math.min(17, L.vy + 34 * dt);
      ch.altitude += L.vy * dt;
      if (Math.random() < dt * 40) this.fx.emit(ch.pos.x + rand(-0.5, 0.5), ch.feetY - 0.2, ch.pos.z + rand(-0.5, 0.5), { count: 1, shape: 'streak', color: C2.grav, color2: C2.gravHot, speed: 1, life: 0.35, size: 1.2, gravity: 14 });
      if (ch.altitude >= T.loftPeak - 2.2) { L.phase = 'hang'; L.t = 0; }
    } else if (L.phase === 'hang') {
      // their own weight catches up with them
      L.vy *= Math.exp(-dt * 7);
      ch.altitude += L.vy * dt;
      if (L.t > 0.5) {
        L.phase = 'fall'; L.vy = 0;
        this.energy.halo(ch.pos.x, ch.feetY + 1.2, ch.pos.z, { color: C2.gravHot, size: 3, dur: 0.25, hdr: 1.8 });
        this.sonicRing(ch.pos.x, ch.feetY + 0.2, ch.pos.z, 0, 0, 0, { r0: 0.4, r1: 2.6, speed: 0, life: 0.35, color: C2.gravHot, flat: true });
      }
    } else {
      L.vy -= 36 * dt;
      ch.altitude += L.vy * dt;
      this.energy.trail('loft' + ch.phase, ch.pos.x, ch.feetY + 1.2, ch.pos.z, { color: C2.grav, width: 0.5, life: 0.3 });
      if (ch.altitude <= 0) {
        ch.altitude = 0;
        ch.tumbleRate = 0; ch.tumble = 0;
        b.loft = null; b.held = false; ch.setHeld(false);
        const x = ch.pos.x, z = ch.pos.z;
        this.dustRing(x, z, FXC.dust, FXC.dustDeep, 12, 7, 1.7);
        this.fx.ring(x, z, { color: C2.grav, maxR: 3.4, dur: 0.4 });
        this.energy.scar(x, ch.groundY, z, { kind: 'crater', size: 3.4, dur: 5, heat: 1.2, color: C2.grav });
        this.sfxAt('slam', x, z, true);
        this.fx.addShake(0.35);
        this.hitProps(x, z, 1.6, 70, 'slam');
        b.hp -= T.loftDamage;
        if (b.hp <= 0) this.killBot(b, { byPlayer: true, cause: 'slam', tint: C2.grav });
        else { this.bam(x, ch.feetY + 1.6, z, 'slam', 0.9); this.daze(b, 1.5); }
        return;
      }
    }
    ch.update(dt, t);
  },

  // ---------------- Sidewinder: down is that way ----------------
  super_gravity(P, ch, t) {
    const dir = P.moveDir ?? ch.yaw, dx = Math.sin(dir), dz = Math.cos(dir);
    const x = ch.pos.x, z = ch.pos.z, e = this.energy, gy = this.world.groundHeightAt(x, z);
    ch.cast('gravity', true);
    SFX.gravTurn();
    P.super = { id: 'gravity', t: 0, dur: T.side.end, dir, dx, dz, plant: true, back: false, braced: false, props: [] };
    P.invulnUntil = Math.max(P.invulnUntil, t + T.side.end + 0.3);
    this.sideG = { dx, dz };
    for (const b of this.bots) {
      if (!b.ch.alive || b.held || b.ch.altitude > 7 || Math.hypot(b.ch.pos.x - x, b.ch.pos.z - z) > 46) continue;
      for (let i = this.pendingHits.length - 1; i >= 0; i--) if (this.pendingHits[i].bot === b) this.pendingHits.splice(i, 1)[0].cancelled = true;
      b.held = true; b.ch.setHeld(true); b.ch.guard(false); b.ch.flying = false; b.target = null; b.guardUntil = 0;
      b.side = { state: 'fall', v: 0, lift: rand(1.3, 2.1), wait: rand(0, 0.16), hit: false };
      b.ch.tumbleRate = rand(1.2, 2.4) * (Math.random() < 0.5 ? -1 : 1);
    }
    // bins, benches and hydrants go the same way (cars are too heavy: they're what you land on)
    for (const { l } of this.world.liftablesNear({ x, z }, 24)) {
      if (l.type === 'car' || l.busy || !l.alive) continue;
      l.busy = true;
      P.super.props.push({ l, v: 0, wait: rand(0.05, 0.3) });
    }
    e.dome(x, gy, z, { color: C2.grav, radius: 16, dur: 0.8, hdr: 1.2 });
    e.halo(x, ch.feetY + 1.4, z, { color: C2.grav, size: 9, dur: 0.6, hdr: 1.7 });
    e.impactLines(0.75, { color: 0xe3d2ff, ink: 0.35 });
    this.fx.ring(x, z, { color: C2.grav, maxR: 16, dur: 0.8, burst: true });
    this.atmos.flash(x, ch.feetY + 2, z, C2.grav, 26, 0.9, 26);
    this.atmos.kickFringe(0.04);
    this.fx.addShake(0.5);
    // side-on, so the fall runs across the frame, and the frame tips over with it
    const side = this.cam.pickSide(Math.sign(this.cam.s.yaw.x) || 1, (sd) => [dir + sd * Math.PI / 2, 0.42, 12]);
    P.super.camSide = side;
    this.cam.play('super', { in: 0.55, hold: T.side.back - 0.55, out: 1.0, cine: 0.6, keep: true,
      shot: () => ({ yawAbs: dir + side * Math.PI / 2, dist: 12, elev: 0.42, fov: 62, side: 0, focusH: 1.2, roll: side * 0.5 }),
      target: () => this._v2.set(ch.pos.x + dx * 4, ch.altitude + 1.4, ch.pos.z + dz * 4) });
    return true;
  },
  tick_gravity(S, P, ch, dt) {
    const k = smooth((S.t - 0.12) / 0.45) * (S.back ? 0 : 1);
    // the hero goes with it for a few steps and braces: one hand down, leaning into the new floor
    const local = wrap(S.dir - ch.yaw);
    const slide = S.back ? 0 : 9 * k * Math.exp(-Math.max(0, S.t - 0.5) * 3.2);
    if (slide > 0.05) {
      ch.pos.x += S.dx * slide * dt; ch.pos.z += S.dz * slide * dt;
      this.world.resolve(ch.pos, 0.55, ch.altitude);
      if (Math.random() < dt * 30) this.fx.emit(ch.pos.x, ch.feetY + 0.15, ch.pos.z, { count: 1, shape: 'puff', color: FXC.dust, color2: FXC.dustDeep, speed: 1.5, life: 0.45, size: 1.3, gravity: 0, drag: 3 });
    }
    const lk = S.back ? 0 : smooth((S.t - 0.1) / 0.4);
    ch.lean = { r: -Math.sin(local) * 0.42 * lk, p: Math.cos(local) * 0.3 * lk };
    if (!S.braced && S.t > 0.34) { S.braced = true; ch.stopCast(); ch.landing(); }
    // loose grit streaming across the street the way everything is falling
    if (!S.back && S.t > 0.2) {
      for (let i = 0; i < 2; i++) {
        const a = rand(0, TAU), r = rand(2, 15);
        this.fx.emitDir(ch.pos.x + Math.sin(a) * r, ch.feetY + rand(0.1, 2.4), ch.pos.z + Math.cos(a) * r, this._v1.set(S.dx, 0.03, S.dz), { count: 1, shape: 'streak', color: 0xe3d2ff, color2: C2.grav, speed: rand(14, 22), life: 0.4, size: 1.1, cone: 0.05 });
      }
    }
    // street furniture sliding
    for (const p of S.props) {
      const l = p.l;
      if (p.done || !l.alive) continue;
      if (S.back) { p.done = true; l.busy = false; l.mesh.position.y = l.baseY ?? this.world.groundHeightAt(l.mesh.position.x, l.mesh.position.z); l.mesh.rotation.z = 0; continue; }
      if (S.t < p.wait) continue;
      p.v = Math.min(22, p.v + T.side.accel * k * dt);
      const nx = l.mesh.position.x + S.dx * p.v * dt, nz = l.mesh.position.z + S.dz * p.v * dt;
      l.mesh.position.y = (l.baseY ?? 0) + Math.min(0.5, p.v * 0.04);
      l.mesh.rotation.z = Math.min(0.5, p.v * 0.03);
      if (this.wallAhead(nx, nz, S.dx, S.dz, 1)) {
        p.done = true; l.busy = false; l.mesh.rotation.z = 0;
        if (p.v > 6) { l.hp = 0; this.breakProp(l, 'slam'); } else l.mesh.position.y = l.baseY ?? 0;
        continue;
      }
      l.mesh.position.x = nx; l.mesh.position.z = nz; l.x = nx; l.z = nz;
    }
    if (!S.back && S.t >= T.side.back) {
      // ...and gravity is put back: everything on the walls comes down at once
      S.back = true;
      this.sideG = null;
      SFX.worldshift();
      this.fx.ring(ch.pos.x, ch.pos.z, { color: C2.gravHot, maxR: 14, dur: 0.6 });
      this.energy.halo(ch.pos.x, ch.feetY + 1.4, ch.pos.z, { color: C2.gravHot, size: 7, dur: 0.4, hdr: 1.6 });
      for (const b of this.bots) if (b.side) { b.side.state = 'drop'; b.side.vy = 0; b.ch.tumbleRate = 0; }
      for (const c of this.corpses) if (c.pin) { c.pin = false; c.landed = false; c.vy = 0; c.air = true; }
    }
    if (S.t < S.dur) return false;
    ch.lean = null;
    return true;
  },

  // something solid and taller than `alt` right in front of (x, z), going (dx, dz): caught before you're inside it
  wallAhead(x, z, dx, dz, alt) {
    const W = this.world;
    return W.isBlocked(x, z, 0.6) && (W.buildingHeightAt(x, z) > alt || W.buildingHeightAt(x + dx * 0.7, z + dz * 0.7) > alt);
  },

  // one enemy, falling sideways
  sideBot(b, dt) {
    const ch = b.ch, s = b.side, P = this.player, S = P?.super?.id === 'gravity' ? P.super : null, t = this.time;
    ch.vel.set(0, 0, 0);
    if (!S && s.state !== 'drop') { s.state = 'drop'; s.vy = 0; ch.tumbleRate = 0; }      // the move was cut short
    if (s.state === 'fall') {
      const k = smooth((S.t - 0.12 - s.wait) / 0.45);
      s.v = Math.min(30, s.v + T.side.accel * k * dt);
      ch.altitude += (s.lift - ch.altitude) * Math.min(1, dt * 3.5 * k);
      const nx = ch.pos.x + S.dx * s.v * dt, nz = ch.pos.z + S.dz * s.v * dt;
      let wall = this.wallAhead(nx, nz, S.dx, S.dz, ch.altitude);
      let prop = false;
      if (!wall && s.v > 3) for (const { l, d } of this.world.liftablesNear({ x: nx, z: nz }, 2.4)) if (l.type === 'car' && d < l.radius * 0.75) { wall = prop = true; break; }
      if (wall) {
        // the landing: a wall, a tower, a parked car
        const v = s.v, x = ch.pos.x, z = ch.pos.z, y = ch.feetY + 1;
        s.state = 'stuck'; s.hit = true; s.v = 0;
        ch.tumbleRate = 0;
        ch.yaw = S.dir + Math.PI;                          // feet to the wall: it's the floor now
        this.fx.emitDir(x, y, z, this._v1.set(-S.dx, 0.2, -S.dz), { count: 9, shape: 'puff', color: FXC.dust, color2: FXC.dustDeep, speed: 5, life: 0.6, size: 1.8, gravity: 0, drag: 3, cone: 0.9 });
        this.fx.burst(x + S.dx * 0.5, y, z + S.dz * 0.5, { color: C2.grav, size: 1.6 + v * 0.05 });
        this.sfxAt('slam', x, z, true);
        if (this.vfx.fromPlayer(x, z) < 26) this.fx.addShake(0.12 + v * 0.008);
        if (prop) this.hitProps(nx, nz, 1.6, 40 + v * 3, 'slam');
        b.hp -= v * 7;
        if (v >= T.side.kill || b.hp <= 0) {
          const n0 = this.corpses.length;
          this.killBot(b, { byPlayer: true, cause: 'slam', tint: C2.grav, noCam: true });
          const c = this.corpses[n0];
          // (rootScale 0: the death clip staggers back a couple of metres, which here is into the wall)
          if (c && c.ch === ch && this.sideG) { c.pin = true; c.vx = c.vz = c.vy = 0; c.landed = false; ch.tumbleRate = 0; ch.rootScale = 0; }
          b.side = null;
          return;
        }
        this.bam(x, y + 0.8, z, 'slam', 0.8);
      } else { ch.pos.x = nx; ch.pos.z = nz; }
    } else if (s.state === 'stuck') {
      ch.tumble += (Math.PI / 2 - ch.tumble) * Math.min(1, dt * 9);       // lying on the wall
    } else {
      // gravity is back where it belongs
      s.vy = (s.vy || 0) - 30 * dt;
      ch.altitude += s.vy * dt;
      ch.tumble += (0 - ch.tumble) * Math.min(1, dt * 8);
      if (s.v) { ch.pos.x += (S?.dx ?? 0) * s.v * dt; ch.pos.z += (S?.dz ?? 0) * s.v * dt; s.v *= Math.exp(-dt * 3); this.world.resolve(ch.pos, 0.55, ch.altitude); }
      if (ch.altitude <= 0) {
        ch.altitude = 0; ch.tumble = 0; ch.tumbleRate = 0;
        b.side = null; b.held = false; ch.setHeld(false);
        this.dustRing(ch.pos.x, ch.pos.z, FXC.dust, FXC.dustDeep, 7, 4, 1.3);
        if (!s.hit) { b.hp -= 25; if (b.hp <= 0) { this.killBot(b, { byPlayer: true, cause: 'slam', tint: C2.grav, noCam: true }); return; } }
        this.daze(b, 1.4);
        return;
      }
    }
    ch.update(dt, t);
  },

  // ======================================================================
  // CHRONOKINESIS: Time Stop
  // ======================================================================
  super_chrono(P, ch, t) {
    const x = ch.pos.x, z = ch.pos.z, gy = this.world.groundHeightAt(x, z), e = this.energy;
    if (this.fore) this.foreEnd();
    ch.cast('chrono');
    SFX.timestop();
    P.super = { id: 'chrono', t: 0, dur: 0.55, plant: true };
    P.invulnUntil = Math.max(P.invulnUntil, t + 0.8);
    this.stop = { t: 0, until: this.time + T.stop, releasing: false, out: 0, doomed: 0 };
    e.dome(x, gy, z, { color: C2.chrono, radius: 30, dur: 0.6, hdr: 1.2 });
    e.halo(x, ch.feetY + 1.5, z, { color: C2.chronoHot, size: 10, dur: 0.5, hdr: 2.0 });
    this.fx.ring(x, z, { color: C2.chrono, maxR: 22, dur: 0.7 });
    this.clockFace(x, gy, z, ch.yaw);
    e.impactLines(0.9, { color: 0xdfe9ff, ink: 0.4 });
    this.atmos.flash(x, ch.feetY + 2, z, C2.chrono, 30, 0.8, 26);
    this.atmos.impactFrame(C2.chrono);
    this.atmos.kickFringe(0.05);
    this.fx.addShake(0.5);
    this.superCrane(0.5, 10.5, 0.7);
    return true;
  },
  tick_chrono(S) { return S.t >= S.dur; },

  // one bot while time is stopped: its own clock (ts) is 0 unless you've just
  // hit it, when it runs for a moment and winds down again
  stopBot(b, dt) {
    const ch = b.ch, st = this.stop, t = this.time;
    if (b.ts === undefined) { b.ts = st.t > 0.5 ? 0 : 1; b.stopHp = b.hp; b.thawUntil = 0; }   // (anyone arriving late arrives frozen)
    if (b.hp !== b.stopHp) { b.stopHp = b.hp; b.thawUntil = t + 0.4; }
    const want = st.releasing ? 1 : t < b.thawUntil ? 1 : 0;
    b.ts += (want - b.ts) * Math.min(1, dt * (want > b.ts ? 16 : st.t < 0.6 ? 9 : 5.5));
    if (b.ts < 0.012 && !want) b.ts = 0;
    const d = dt * b.ts;
    ch.guard(false);
    if (b.loft || b.side) { if (d > 0) (b.loft ? this.loftBot(b, d) : this.sideBot(b, d)); return; }
    ch.vel.set(0, 0, 0);
    if (d > 0) {
      this.botImpulse(b, d);
      ch.update(d, t);
      if (ch.rootMoved) this.world.resolve(ch.pos, 0.55, ch.altitude);
    } else ch.update(0, t);
  },

  // a kill while time is stopped: they don't know it yet
  doom(b, opts) {
    if (b.doomed) return;
    b.doomed = { ...opts, force: true, noCam: true };
    b.hp = 0; b.stopHp = 0;
    b.held = true;
    b.thawUntil = this.time + 0.4;
    b.ch.setOpacity(0.36);
    if (b.swirl) b.swirl.visible = false;
    this.stop.doomed++;
    const x = b.ch.pos.x, y = b.ch.feetY + 1.3, z = b.ch.pos.z;
    this.energy.halo(x, y, z, { color: C2.chrono, size: 3, dur: 0.3, hdr: 1.6 });
    this.fx.emit(x, y, z, { count: 7, shape: 'spark', color: C2.chronoHot, color2: C2.chrono, speed: 2.5, life: 0.9, size: 1.2, gravity: 0, drag: 4 });
    SFX.tick();
  },

  stopTick(dt) {
    const st = this.stop, P = this.player, t = this.time;
    st.t += dt;
    // blows already on their way wait with the people throwing them
    for (const h of this.pendingHits) if (h.owner === 'bot') h.at += dt;
    if (!st.releasing) {
      const left = st.until - t;
      if (left < 1.6 && Math.floor(left * 2.5) !== st.tk) { st.tk = Math.floor(left * 2.5); SFX.tick(); }
      if (left <= 0 || !P?.ch.alive) this.stopRelease();
      return;
    }
    st.out += dt;
    if (st.out >= T.stopOut) {
      for (const b of this.bots) { b.ts = undefined; b.thawUntil = 0; }
      this.stop = null;
    }
  },

  // time starts again: everyone you killed finds out together
  stopRelease() {
    const st = this.stop, P = this.player;
    if (!st || st.releasing) return;
    st.releasing = true; st.out = 0;
    SFX.timego();
    const ch = P?.ch;
    if (ch) {
      this.fx.ring(ch.pos.x, ch.pos.z, { color: C2.chrono, maxR: 20, dur: 0.6, burst: true });
      this.energy.halo(ch.pos.x, ch.feetY + 1.5, ch.pos.z, { color: C2.chronoHot, size: 8, dur: 0.4, hdr: 1.8 });
      this.atmos.flash(ch.pos.x, ch.feetY + 2, ch.pos.z, C2.chrono, 22, 0.6, 22);
    }
    let n = 0;
    for (const b of [...this.bots]) {
      if (!b.doomed) continue;
      const o = b.doomed;
      b.doomed = null; b.held = false;
      b.ch.setOpacity(1);
      this.killBot(b, o);
      n++;
    }
    if (n) { this.fx.addShake(0.3 + Math.min(0.5, n * 0.1)); this.atmos.kickFringe(0.03); if (n > 1) this.ui.announce(n + ' AT ONCE', { dur: 1200 }); }
  },

  // ======================================================================
  // CHRONOKINESIS: Foresight
  // ======================================================================
  power_chrono(P, ch) {
    if (this.stop || this.fore) return false;
    let b = this.assistTarget(ch, P.moveDir);
    if (!b || this.isAlly(b)) {
      const fx = Math.sin(ch.yaw), fz = Math.cos(ch.yaw);
      let bs = 1e9; b = null;
      for (const o of this.bots) {
        if (!o.ch.alive || o.held || o.ch.frozen || this.isAlly(o) || o.dazeUntil > this.time || o.ch.altitude > 2) continue;
        const dx = o.ch.pos.x - ch.pos.x, dz = o.ch.pos.z - ch.pos.z, d = Math.hypot(dx, dz);
        if (d > 10) continue;
        const s = d * (1.7 - (dx * fx + dz * fz) / (d || 1));
        if (s < bs) { bs = s; b = o; }
      }
    }
    if (!b) return false;
    // what they'll do: a few swings and guards in some order, and then the mistake
    const kinds = [];
    const n = 3;
    for (let i = 0; i < n; i++) kinds.push(Math.random() < 0.58 ? 'atk' : 'blk');
    if (!kinds.includes('atk')) kinds[Math.floor(rand(0, n))] = 'atk';
    if (!kinds.includes('blk') && Math.random() < 0.7) kinds[Math.floor(rand(1, n))] = 'blk';
    kinds.push('opn');
    const F = this.fore = { b, steps: kinds.map((k) => ({ kind: k, dur: STEP[k].dur })), phase: 'vision', rt: 0, shown: 0, i: -1, at: 0,
      x: b.ch.pos.x, z: b.ch.pos.z, yaw: b.ch.yaw, scale0: this.timescale };
    for (let i = this.pendingHits.length - 1; i >= 0; i--) if (this.pendingHits[i].bot === b) this.pendingHits.splice(i, 1)[0].cancelled = true;
    b.guardUntil = 0; b.target = 'player';
    ch.yaw = Math.atan2(b.ch.pos.x - ch.pos.x, b.ch.pos.z - ch.pos.z);
    b.ch.yaw = ch.yaw + Math.PI;
    F.yaw = b.ch.yaw;
    // the timeline over their head: filled in as the vision runs
    const el = this.p2.fsEl;
    el.innerHTML = F.steps.map((s) => `<span class="fs-step ${s.kind}"><i>${ICON[s.kind]}</i><b>${STEP[s.kind].word}</b><em>${STEP[s.kind].answer}</em><u></u></span>`).join('');
    el.classList.remove('hidden');
    el.classList.add('vision');
    F.cells = [...el.children];
    SFX.foresight();
    // (the world is about to run at a fraction of its speed, and these with it: what's lit here
    // hangs in the air for the whole vision, so it's a thread between you and them and little else)
    const x = b.ch.pos.x, y = b.ch.feetY + 1.3, z = b.ch.pos.z, e = this.energy;
    e.bolt(ch.pos.x, ch.feetY + 1.6, ch.pos.z, x, y + 0.3, z, { color: C2.chrono, width: 0.12, dur: 0.09, jag: 0.05 });
    e.impactLines(0.5, { color: 0xdfe9ff, ink: 0 });
    this.fx.ring(x, z, { color: C2.chrono, maxR: 2.6, dur: 0.1 });
    this.atmos.kickFringe(0.05);
    b.ch.setOpacity(0.55);
    // the lens swings onto them, over your shoulder, and stays for the run-through
    const side = Math.sign(this.cam.s.yaw.x) || 1, yaw0 = ch.yaw;
    this.cam.play('fore', { in: 0.28, hold: 1.6, out: 1.0, keep: true,
      shot: () => ({ yawAbs: yaw0 + side * 0.55, dist: 5.4, elev: 0.14, fov: 50, side: 0, focusH: 1.35, mix: 0.65 }),
      target: () => this._v2.set(b.ch.pos.x, b.ch.feetY + 1.4, b.ch.pos.z) });
    return true;
  },

  foreEnd() {
    const F = this.fore;
    if (!F) return;
    const b = F.b;
    this.fore = null;
    this.p2.fsEl.classList.add('hidden');
    b.forceParry = false;
    if (b.ch.alive) { b.ch.setOpacity(1); b.ch.guard(false); b.guardUntil = Math.min(b.guardUntil || 0, this.time); b.target = 'player'; b.aggressive = true; b.repath = 1.5; b.attackCd = Math.max(b.attackCd, 0.6); }
    if (F.phase === 'vision') this.timescale = 1;
  },

  foreTick(dt) {
    const F = this.fore, b = F.b, P = this.player;
    if (!b.ch.alive || b.held || !P?.ch.alive || b.ch.frozen || this.isAlly(b) || b.dazeUntil > this.time) { this.foreEnd(); return; }
    const raw = this.rawDt ?? dt;
    // the strip rides over their head
    const s = this.project(this._v1.set(b.ch.pos.x, b.ch.feetY + 2.75 * b.ch.curScale, b.ch.pos.z));
    const el = this.p2.fsEl;
    if (s) { el.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, -100%)`; el.style.visibility = ''; } else el.style.visibility = 'hidden';

    if (F.phase === 'vision') {
      // time runs on without you for a second: they go through it all, fast
      F.rt += raw;
      this.timescale = 0.07;
      this.slowmoUntil = now() + 0.2;
      const per = 0.27, k = Math.floor((F.rt - 0.12) / per);
      if (k >= F.shown && k < F.steps.length) {
        F.shown = k + 1;
        const st = F.steps[k];
        F.cells[k].classList.add('on');
        SFX.tick();
        b.ch.guard(false);
        if (b.ch.anim.over) b.ch.anim.endOverride(0.03);
        if (st.kind === 'atk') b.ch.startAttack();
        else if (st.kind === 'blk') b.ch.guard(true);
        else b.ch.emote();
      }
      if (F.rt >= 0.12 + per * F.steps.length + 0.1) {
        // ...and back to now
        F.phase = 'run'; F.i = -1; F.at = this.time + 0.55;
        this.timescale = 1;
        el.classList.remove('vision');
        for (const c of F.cells) c.classList.remove('on');
        b.ch.guard(false);
        if (b.ch.anim.over) b.ch.anim.endOverride(0.1);
        b.ch.pos.x = F.x; b.ch.pos.z = F.z; b.ch.yaw = F.yaw;
        b.ch.setOpacity(1);
        this.fx.ring(b.ch.pos.x, b.ch.pos.z, { color: C2.chronoHot, maxR: 3, dur: 0.35 });
        this.atmos.flash(b.ch.pos.x, b.ch.feetY + 1.6, b.ch.pos.z, C2.chrono, 12, 0.3, 12);
        SFX.whoosh();
      }
      return;
    }
    // the real thing, on the clock
    const t = this.time;
    if (b.ch.pos.distanceTo(P.ch.pos) > 26) { this.foreEnd(); return; }
    if (t >= F.at) {
      if (F.i >= 0) F.cells[F.i].classList.remove('now'), F.cells[F.i].classList.add('past');
      F.i++;
      b.forceParry = false;
      if (F.i >= F.steps.length) { this.foreEnd(); return; }
      const st = F.steps[F.i];
      st.t0 = t; st.fired = false;
      F.at = t + st.dur;
      F.cells[F.i].classList.add('now');
      F.cells[F.i].style.setProperty('--d', st.dur + 's');
      SFX.tick();
      if (st.kind === 'blk') { if (b.ch.attacking) b.ch.anim.endOverride(0.12); b.guardAt = t; b.guardUntil = F.at; b.guardFrom = 'player'; b.parryRoll = false; b.forceParry = true; b.openUntil = 0; }
      else if (st.kind === 'opn') { b.guardUntil = 0; b.openUntil = F.at; b.ch.guard(false); if (b.ch.anim.over) b.ch.anim.endOverride(0.08); b.ch.emote(); this.bam(b.ch.pos.x, b.ch.feetY + 2.4, b.ch.pos.z, 'open', 0.8); }
      else { b.guardUntil = 0; }
    }
  },

  // the bot whose next few seconds you've seen
  foreBot(b, dt) {
    const F = this.fore, ch = b.ch, t = this.time;
    if (F.phase === 'vision') {
      // their clock, not yours
      ch.vel.set(0, 0, 0);
      ch.update((this.rawDt ?? dt) * 2.4, t);
      ch.pos.x = F.x; ch.pos.z = F.z;
      return;
    }
    const P = this.player.ch;
    const dx = P.pos.x - ch.pos.x, dz = P.pos.z - ch.pos.z, d = Math.hypot(dx, dz) || 1;
    const st = F.steps[F.i];
    const slow = this.botImpulse(b, dt);
    ch.flying = false;
    if (ch.altitude > 0) ch.altitude = Math.max(0, ch.altitude - dt * 9);
    let move = 0;
    if (st?.kind === 'blk') {
      b.ch.guard(this.botGuarding(b));
    } else {
      ch.guard(false);
      if (st?.kind === 'atk') {
        const reach = ch.combat.range;
        if (!st.fired && t - st.t0 > 0.28 && d < reach + 0.5 && !ch.attacking && Math.abs(P.feetY - ch.feetY) < 2.5) {
          st.fired = true;
          const mv = ch.startAttack();
          ch.yaw = Math.atan2(dx, dz);
          for (const at of mv.hits) this.pendingHits.push({ at: t + at, owner: 'bot', bot: b, target: 'player', damage: mv.damage, range: mv.range });
        } else if (!st.fired && d > reach * 0.8) move = 9;         // closing for it
      } else if (!st && d > ch.combat.range * 0.85) move = CONFIG.BOT_SPEED * 1.1;   // the beat before it starts
    }
    if (!ch.attacking && st?.kind !== 'opn') ch.yaw += wrap(Math.atan2(dx, dz) - ch.yaw) * Math.min(1, dt * 9);
    if (move && !ch.attacking) {
      const sp = move * slow;
      ch.vel.set((dx / d) * sp, 0, (dz / d) * sp);
      ch.pos.x += ch.vel.x * dt; ch.pos.z += ch.vel.z * dt;
      this.world.resolve(ch.pos, 0.55, ch.altitude);
    } else ch.vel.set(0, 0, 0);
    ch.update(dt, t);
    if (ch.rootMoved) this.world.resolve(ch.pos, 0.55, ch.altitude);
  },
};

export { T as POWERS2_T };
