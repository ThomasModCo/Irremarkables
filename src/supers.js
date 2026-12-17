// Finishing moves: every power's second, fatal use.
//
// The power button is the utility use it always was (fly, sprint, freeze, lift
// one thing, ...). The finisher button is the showpiece: long cooldown, kills.
//
//   flight        Sky Slam        grab whoever is in reach, carry them up, dive, slam
//   speed         Lightning Dash  a dash straight through everyone in the way
//   telekinesis   Maelstrom       everything nearby is lifted, swirled, flung outward
//   pyro          Ring of Fire    a ring of flame races out from you
//   cryo          Glacier         spires of ice erupt in an arc, and stay as cover
//   duplication   The Mob         a crowd of copies that swarm whoever is near you
//   teleport      Rift            a tear in space drags enemies in and implodes
//   x-ray         Gamma Gaze      a sweeping eye beam
//   invisibility  Phantom Strike  vanish and cut down the nearest few, unseen
//   shapeshift    Road Rage       become a car and drive it: six seconds of running people down
//
// and the second wave, which live in powers2.js (the first four) and living.js:
//   hypnosis      Mass Hypnosis   everyone near you changes sides for a while
//   sonic         Banshee         a scream: kills close, dazes wide, breaks every window
//   chrono        Time Stop       five seconds in which only you move
//   gravity       Sidewinder      down is sideways: everyone falls into the nearest wall
//   animation     Street Party    the props around you get up and fight
//
// These are methods of Game (installed onto its prototype by game.js).
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { FXC } from './fx.js';
import { SFX } from './audio.js';
import { Character } from './entities.js';
import { rand, clamp } from './utils.js';

export const SUPERS = {
  flight: { name: 'Sky Slam', cooldown: 16 },
  speed: { name: 'Lightning Dash', cooldown: 12 },
  invisibility: { name: 'Phantom Strike', cooldown: 16 },
  telekinesis: { name: 'Maelstrom', cooldown: 20 },
  pyro: { name: 'Ring of Fire', cooldown: 15 },
  cryo: { name: 'Glacier', cooldown: 16 },
  teleport: { name: 'Rift', cooldown: 18 },
  xray: { name: 'Gamma Gaze', cooldown: 15 },
  shapeshift: { name: 'Road Rage', cooldown: 24 },
  duplication: { name: 'The Mob', cooldown: 22 },
  // (these five live in powers2.js and living.js)
  hypnosis: { name: 'Mass Hypnosis', cooldown: 22 },
  sonic: { name: 'Banshee', cooldown: 18 },
  chrono: { name: 'Time Stop', cooldown: 24 },
  gravity: { name: 'Sidewinder', cooldown: 22 },
  animation: { name: 'Street Party', cooldown: 24 },
};

// Road Rage: how the car handles
const CAR = {
  in: 0.5, drive: 6, out: 0.45,       // seconds: morph in, at the wheel, morph back
  top: 24, accel: 36, brake: 46, reverse: 7,
  turn: 3.5,                          // rad/s at speed
  grip: 5.5,                          // how fast the slide follows the nose (lower = more drift)
  radius: 1.15,                       // for walls
};

const now = () => performance.now() / 1000;
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
const smooth = (x) => { const k = clamp(x, 0, 1); return k * k * (3 - 2 * k); };
const near = (a, b, lim) => Math.abs(a.altitude - b.altitude) < lim;

export const superMethods = {
  superDown() {
    if (this.state !== 'playing' || !this.player?.ch.alive) return;
    const P = this.player, ch = P.ch, t = now();
    // already driving: the button again climbs back out
    if (P.super?.id === 'shapeshift') { if (P.super.t > CAR.in) P.super.t = Math.max(P.super.t, CAR.in + CAR.drive); return; }
    if (P.super || P.meteor || P.tk) return;
    const id = P.powerMain.id, def = SUPERS[id];
    if ((P.cds['super:' + id] || 0) > t) return;
    if (ch.propMesh) this.revealDisguise();
    const ok = this['super_' + id](P, ch, t);
    if (ok === true) {
      P.cds['super:' + id] = t + def.cooldown;
      P.attackBuf = 0;
      this.ui.announce(def.name.toUpperCase(), { dur: 1500, icon: id });
    } else {
      this.ui.announce(typeof ok === 'string' ? ok : 'NO ONE IN REACH', { dur: 900 });
      SFX.click?.();
    }
  },

  superKill(b, cause, tint = null, noCam = false) { if (b.ch.alive) this.killBot(b, { byPlayer: true, cause, tint, noCam }); },

  // a wide, raised shot for area finishers
  superCrane(hold, dist = 10.5, elev = 0.75) {
    const yawA = this.cam.yawVis + 0.45;
    this.cam.play('super', { in: 0.3, hold, out: 1.3, cine: 0.6, shot: () => ({ yawAbs: yawA, dist, elev, fov: 60, side: 0, focusH: 0.8 }) });
  },

  // ---------------- Ring of Fire ----------------
  super_pyro(P, ch, t) {
    const x = ch.pos.x, z = ch.pos.z, y = ch.altitude + 1.2, gy = this.world.groundHeightAt(x, z), e = this.energy;
    ch.cast('pyro');
    SFX.explosion(); SFX.flame();
    P.super = { id: 'pyro', t: 0, dur: 0.62, r: 9.5, x, z, alt: ch.altitude, done: new Set(), plant: true };
    P.invulnUntil = Math.max(P.invulnUntil, t + 0.8);
    this.fx.ring(x, z, { color: FXC.fire, maxR: 9.5, dur: 0.62, burst: true });
    this.fx.ring(x, z, { color: FXC.fireHot, maxR: 7, dur: 0.45 });
    e.dome(x, gy, z, { color: FXC.fire, radius: 9.6, dur: 0.62, hdr: 1.7 });
    e.halo(x, y, z, { color: FXC.fireHot, size: 11, dur: 0.5, hdr: 1.9 });
    e.halo(x, y + 0.6, z, { color: FXC.fire, size: 9, dur: 1.3, hdr: 1.1, grow: 0.5 });
    e.pillar(x, z, { color: FXC.fire, height: 12, width: 3, dur: 0.6, hdr: 2, y: gy });
    e.scar(x, gy, z, { kind: 'scorch', size: 19, dur: 9, heat: 4, color: 0xff7a20 });
    e.embers(x, y, z, { count: 60, color: 0xffa040, speed: 12, life: 2.2, size: 0.13, lift: 1.6, up: 2.5, spread: 1.4 });
    e.impactLines(0.85, { color: 0xffe2a8, ink: 0.4 });
    this.atmos.flash(x, y + 1, z, FXC.fireHot, 34, 0.8, 26);
    this.atmos.impactFrame(0xffa24a);
    this.atmos.kickFringe(0.04);
    this.fx.addShake(0.9);
    this.superCrane(0.5);
    return true;
  },
  tick_pyro(S, P, ch, dt) {
    const R = S.r * ease(S.t / S.dur);
    // a wall of comic flame riding the front of the ring
    for (let i = 0; i < 10; i++) {
      const a = rand(0, Math.PI * 2);
      this.fx.emit(S.x + Math.sin(a) * R, 0.6 + S.alt, S.z + Math.cos(a) * R, { count: 1, shape: 'flame', color: FXC.fireHot, color2: FXC.fireDeep, speed: 3, life: 0.5, size: 2.6, gravity: 5 });
    }
    for (const b of [...this.bots]) {
      if (!b.ch.alive || b.held || S.done.has(b)) continue;
      if (Math.hypot(b.ch.pos.x - S.x, b.ch.pos.z - S.z) < R + 0.5 && Math.abs(b.ch.altitude - S.alt) < 3.5) { S.done.add(b); this.superKill(b, 'fire'); }
    }
    this.hitProps?.(S.x, S.z, R, 999, 'fire');
    return S.t >= S.dur;
  },

  // ---------------- Sky Slam ----------------
  super_flight(P, ch) {
    const target = this.assistTarget(ch, P.moveDir);
    if (!target) return false;
    target.held = true; target.ch.setHeld(true); target.ch.vel.set(0, 0, 0);
    P.flying = false;
    P.meteor = { phase: 'up', t: 0, ringT: 0, carry: target, apex: 15 };
    this.vfx.meteorLaunch(ch.pos.x, ch.pos.z);
    this.dustRing(ch.pos.x, ch.pos.z, FXC.dust, FXC.dustDeep, 10, 5);
    SFX.whoosh();
    return true;
  },
  // while someone is carried: they hang in the hero's grip, then lead the dive
  carryVictim(m, ch) {
    const b = m.carry;
    if (!b || !b.ch.alive) { m.carry = null; return; }
    const down = m.phase === 'down';
    b.ch.pos.x = ch.pos.x + Math.sin(ch.yaw) * (down ? 0.2 : 0.75);
    b.ch.pos.z = ch.pos.z + Math.cos(ch.yaw) * (down ? 0.2 : 0.75);
    b.ch.altitude = Math.max(0, ch.altitude - (down ? 1.5 : 0.3));
    b.ch.yaw = ch.yaw + Math.PI;
  },

  // ---------------- Lightning Dash ----------------
  super_speed(P, ch, t) {
    const dir = P.moveDir ?? ch.yaw, dx = Math.sin(dir), dz = Math.cos(dir);
    let len = 0;
    for (let d = 1; d <= 17; d += 1) { if (this.world.isBlocked(ch.pos.x + dx * d, ch.pos.z + dz * d, 0.7) && this.world.buildingHeightAt(ch.pos.x + dx * d, ch.pos.z + dz * d) > ch.altitude) break; len = d; }
    if (len < 3) return 'NO ROOM';
    const x0 = ch.pos.x, z0 = ch.pos.z, x1 = x0 + dx * len, z1 = z0 + dz * len, y = ch.altitude + 1.1, e = this.energy;
    ch.yaw = dir;
    P.super = { id: 'speed', t: 0, dur: 0.2, x0, z0, x1, z1, len, done: new Set(), plant: true };
    P.invulnUntil = Math.max(P.invulnUntil, t + 0.6);
    P.speedUntil = Math.max(P.speedUntil, t + 1.4);
    SFX.whoosh(); SFX.teleport?.();
    this.vfx.speedStart(ch);
    e.bolt(x0, y, z0, x1, y, z1, { color: FXC.speed, width: 0.7, dur: 0.45, jag: 0.22 });
    e.bolt(x0, y + 0.4, z0, x1, y + 0.4, z1, { color: 0xfffbe0, width: 0.3, dur: 0.3, jag: 0.4 });
    e.bolt(x0, y - 0.5, z0, x1, y - 0.5, z1, { color: FXC.speedDeep, width: 0.4, dur: 0.36, jag: 0.5 });
    e.impactLines(0.8, { color: 0xfff6b0, ink: 0 });
    this.atmos.kickFringe(0.05);
    // wide and three-quarters on, from the open side: the whole lane stays in
    // frame while the hero crosses it, then the wreckage is left in view
    const side = this.cam.pickSide(Math.sign(this.cam.s.yaw.x) || 1, (sd) => [dir + sd * 0.95, 0.14, 8.5]);
    this.cam.play('super', { in: 0.12, hold: 0.5, out: 1.1, keep: true, cine: 0.6, shot: () => ({ yawAbs: dir + side * 0.95, dist: 8.5, elev: 0.14, fov: 62, side: 0, focusH: 1.0 }) });
    this.cam.kick({ fov: 8 });
    return true;
  },
  tick_speed(S, P, ch) {
    const k = clamp(S.t / S.dur, 0, 1);
    ch.pos.x = S.x0 + (S.x1 - S.x0) * k; ch.pos.z = S.z0 + (S.z1 - S.z0) * k;
    ch.vel.set((S.x1 - S.x0) / S.dur, 0, (S.z1 - S.z0) / S.dur);
    const ux = (S.x1 - S.x0) / S.len, uz = (S.z1 - S.z0) / S.len, gone = S.len * k;
    for (const b of [...this.bots]) {
      if (!b.ch.alive || b.held || S.done.has(b) || !near(b.ch, ch, 3)) continue;
      const rx = b.ch.pos.x - S.x0, rz = b.ch.pos.z - S.z0;
      const along = rx * ux + rz * uz;
      if (along < -1 || along > gone + 1) continue;
      if (Math.abs(rx * uz - rz * ux) < 2.3) {
        S.done.add(b);
        this.energy.halo(b.ch.pos.x, 1.3 + b.ch.altitude, b.ch.pos.z, { color: FXC.speed, size: 5, dur: 0.3, hdr: 2.2 });
        this.knock(b, uz * (Math.random() < 0.5 ? 1 : -1) * 0.6 + ux, -ux * 0.4 + uz, 9);
        this.superKill(b, 'slam', FXC.speed);
      }
    }
    this.hitProps?.(ch.pos.x, ch.pos.z, 2.2, 999, 'dash');
    if (k >= 1) {
      this.energy.dome(ch.pos.x, 1.1 + ch.altitude, ch.pos.z, { color: FXC.speed, radius: 3.6, dur: 0.36 });
      this.dustRing(ch.pos.x, ch.pos.z, FXC.dust, FXC.dustDeep, 12, 8);
      this.fx.addShake(0.5);
      if (S.done.size) { this.hitPause(0.08); this.atmos.impactFrame(0xffe45c); }
      return true;
    }
    return false;
  },

  // ---------------- Maelstrom ----------------
  super_telekinesis(P, ch, t) {
    const items = [];
    const cands = this.bots.filter((b) => b.ch.alive && !b.held && !b.ch.frozen && b.ch.pos.distanceTo(ch.pos) < 11.5 && near(b.ch, ch, 6))
      .sort((a, b) => a.ch.pos.distanceTo(ch.pos) - b.ch.pos.distanceTo(ch.pos)).slice(0, 9);
    for (const b of cands) { b.held = true; b.ch.setHeld(true); b.ch.vel.set(0, 0, 0); items.push({ kind: 'bot', bot: b }); }
    for (const { l } of this.world.liftablesNear(ch.pos, 11.5).slice(0, 7)) { l.busy = true; l.baseRot = l.mesh.rotation.y; items.push({ kind: 'prop', prop: l }); }
    if (!items.length) return 'NOTHING TO LIFT';
    items.forEach((it, i) => { it.ang = (i / items.length) * Math.PI * 2; it.r = rand(3.2, 5.6); it.h = rand(4.2, 7.2); it.spin = rand(3, 7); });
    ch.cast('telekinesis', true);
    P.super = { id: 'telekinesis', t: 0, dur: 2.3, items, plant: true, boltT: 0 };
    P.invulnUntil = Math.max(P.invulnUntil, t + 2.5);
    SFX.tk();
    this.energy.dome(ch.pos.x, this.world.groundHeightAt(ch.pos.x, ch.pos.z), ch.pos.z, { color: FXC.tk, radius: 11, dur: 0.6 });
    this.energy.pillar(ch.pos.x, ch.pos.z, { color: FXC.tk, height: 14, width: 2.4, dur: 2.2, hdr: 1.5 });
    this.fx.ring(ch.pos.x, ch.pos.z, { color: FXC.tk, maxR: 11, dur: 0.6 });
    this.fx.addShake(0.4);
    // low and wide, looking up into the vortex
    const yawA = this.cam.yawVis + 0.4;
    this.cam.play('super', { in: 0.4, hold: 2.0, out: 1.3, cine: 0.6, shot: () => ({ yawAbs: yawA, dist: 10, elev: 0.1, fov: 66, side: 0, focusH: 3 }) });
    return true;
  },
  itemPos(it) { return it.kind === 'bot' ? { x: it.bot.ch.pos.x, y: it.bot.ch.altitude, z: it.bot.ch.pos.z } : it.prop.mesh.position; },
  setItemPos(it, x, y, z) {
    if (it.kind === 'bot') { it.bot.ch.pos.x = x; it.bot.ch.pos.z = z; it.bot.ch.altitude = Math.max(0, y); } else it.prop.mesh.position.set(x, y, z);
  },
  tick_telekinesis(S, P, ch, dt) {
    const k = S.t / S.dur, e = this.energy;
    const w = 2.2 + 5.5 * k;                                   // it winds up
    const lift = ease(S.t / 0.7);
    const hy = ch.altitude + 1.5;
    S.items = S.items.filter((it) => (it.kind === 'bot' ? it.bot.ch.alive : it.prop.alive));
    for (const it of S.items) {
      it.ang += w * dt;
      const p = this.itemPos(it);
      const tx = ch.pos.x + Math.sin(it.ang) * it.r, tz = ch.pos.z + Math.cos(it.ang) * it.r, ty = ch.altitude + it.h * lift;
      const f = Math.min(1, dt * 7);
      this.setItemPos(it, p.x + (tx - p.x) * f, p.y + (ty - p.y) * f, p.z + (tz - p.z) * f);
      if (it.kind === 'bot') it.bot.ch.yaw += dt * it.spin; else { it.prop.mesh.rotation.y += dt * it.spin; it.prop.mesh.rotation.x += dt * it.spin * 0.6; }
      this.vfx.thrown(it, p.x, p.y, p.z);
    }
    S.boltT -= dt;
    if (S.boltT <= 0 && S.items.length) {
      S.boltT = 0.07;
      const it = S.items[Math.floor(Math.random() * S.items.length)], p = this.itemPos(it);
      e.bolt(ch.pos.x, hy, ch.pos.z, p.x, p.y + 1, p.z, { color: FXC.tk, width: 0.24, dur: 0.14, jag: 0.5 });
      e.halo(ch.pos.x, hy, ch.pos.z, { color: FXC.tk, size: 2.6, dur: 0.2, hdr: 1.8, grow: 0.8 });
      e.embers(ch.pos.x + rand(-5, 5), this.world.groundHeightAt(ch.pos.x, ch.pos.z) + 0.2, ch.pos.z + rand(-5, 5), { count: 3, color: FXC.tk, speed: 1.5, life: 1.3, lift: 4 });
    }
    if (S.t < S.dur) return false;
    // let go: everything leaves on the line it was travelling, like a sling
    for (const it of S.items) {
      const p = this.itemPos(it);
      const rx = Math.sin(it.ang), rz = Math.cos(it.ang);
      const vx = rx * 0.75 + rz * 0.65, vz = rz * 0.75 - rx * 0.65, vl = Math.hypot(vx, vz);
      const vel = new THREE.Vector3((vx / vl) * CONFIG.TK_THROW_SPEED * 1.15, 2.5, (vz / vl) * CONFIG.TK_THROW_SPEED * 1.15);
      this.thrown.push({ kind: it.kind, bot: it.bot, prop: it.prop, vel, mode: 'throw', spin: rand(4, 8), vfxKey: it.vfxKey });
      e.halo(p.x, p.y + 1, p.z, { color: FXC.tk, size: 3.4, dur: 0.25, hdr: 1.8 });
    }
    ch.stopCast();
    ch.startAttack();
    SFX.whoosh(); SFX.slam?.();
    e.dome(ch.pos.x, hy, ch.pos.z, { color: FXC.tk, radius: 9, dur: 0.5, hdr: 1.6 });
    e.impactLines(0.8, { color: 0xe6ccff, ink: 0.3 });
    this.atmos.impactFrame(0xc07bff);
    this.fx.addShake(0.8);
    this.cam.fling();
    return true;
  },
  // if the channel is cut short (death, back to the lobby), nothing stays hanging
  dropMaelstrom(S) {
    for (const it of S.items || []) {
      if (it.kind === 'bot' && it.bot.ch.alive) { it.bot.held = false; it.bot.ch.altitude = 0; it.bot.ch.setHeld(false); }
      if (it.kind === 'prop' && it.prop.alive) { it.prop.busy = false; it.prop.mesh.position.y = it.prop.baseY || 0; it.prop.mesh.rotation.x = 0; }
    }
  },

  // ---------------- Glacier ----------------
  super_cryo(P, ch, t) {
    const x = ch.pos.x, z = ch.pos.z, gy = this.world.groundHeightAt(x, z), e = this.energy;
    ch.cast('cryo');
    SFX.freeze(); SFX.shatter?.();
    const n = 9, span = 4.5;                                   // an arc of ~260 degrees, open behind you
    for (let i = 0; i < n; i++) {
      const a = ch.yaw + (i / (n - 1) - 0.5) * span;
      const r = 4.3 + (i % 2) * 0.9;
      this.spires.push({ x: x + Math.sin(a) * r, z: z + Math.cos(a) * r, h: rand(3.2, 4.6), w: rand(0.75, 1.05), rise: this.time + Math.abs(i - (n - 1) / 2) * 0.035, until: this.time + 7.5, up: 0, mesh: null, col: null, alt: ch.altitude });
    }
    P.invulnUntil = Math.max(P.invulnUntil, t + 0.6);
    e.scar(x, gy, z, { kind: 'frost', size: 14, dur: 7.5, heat: 5, color: 0x9fe8ff });
    e.halo(x, ch.altitude + 1.2, z, { color: 0xe6fbff, size: 8, dur: 0.45, hdr: 1.5 });
    e.dome(x, gy, z, { color: 0xbfefff, radius: 6.5, dur: 0.5 });
    e.embers(x, ch.altitude + 1.2, z, { count: 50, color: 0xe2f7ff, speed: 8, life: 2.6, size: 0.1, lift: -0.5, up: 3, spread: 1.3 });
    e.impactLines(0.75, { color: 0xe6fbff, ink: 0.3 });
    this.atmos.flash(x, ch.altitude + 1.6, z, FXC.ice, 26, 0.7, 20);
    this.atmos.impactFrame(0x5fbdf2);
    this.fx.addShake(0.7);
    this.superCrane(0.6, 9.5, 0.6);
    return true;
  },
  spireMesh(s) {
    // the same faceted, ink-edged crystal that encases a frozen hero, drawn tall
    const geo = new THREE.IcosahedronGeometry(1, 0);
    geo.scale(s.w, s.h * 0.62, s.w * 0.85);
    geo.translate(0, s.h * 0.5, 0);
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x9df2ff, transparent: true, opacity: 0.72, flatShading: true }));
    m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x1a3d66, transparent: true, opacity: 0.9 })));
    m.rotation.set(rand(-0.16, 0.16), rand(0, Math.PI), rand(-0.16, 0.16));
    m.userData.noOutline = true;
    return m;
  },
  updateSpires(dt) {
    const t = this.time;
    for (let i = this.spires.length - 1; i >= 0; i--) {
      const s = this.spires[i];
      const gy = this.world.groundHeightAt(s.x, s.z);
      if (!s.mesh && t >= s.rise) {
        // it bursts out of the ground: anything standing there is run through
        s.mesh = this.spireMesh(s);
        s.mesh.position.set(s.x, gy + s.alt, s.z);
        s.mesh.scale.set(1, 0.02, 1);
        this.scene.add(s.mesh);
        s.col = { x: s.x, z: s.z, hw: s.w * 0.8, hd: s.w * 0.8, h: s.h + s.alt, prop: true };
        this.world.extra.push(s.col);
        this.fx.emit(s.x, gy + s.alt + 0.5, s.z, { count: 7, shape: 'shard', color: FXC.ice, color2: FXC.iceDeep, speed: 9, life: 0.7, size: 1.3, gravity: -14, spin: 9 });
        this.dustRing(s.x, s.z, FXC.frost, FXC.frostDeep, 6, 5, 1.2);
        this.energy.halo(s.x, gy + s.alt + 1.5, s.z, { color: FXC.ice, size: 3.4, dur: 0.3, hdr: 1.6 });
        this.sfxAt('shatter', s.x, s.z, true);
        for (const b of [...this.bots]) {
          if (b.ch.alive && !b.held && Math.hypot(b.ch.pos.x - s.x, b.ch.pos.z - s.z) < 1.9 && Math.abs(b.ch.altitude - s.alt) < 3.5) this.superKill(b, 'shatter');
        }
        this.hitProps?.(s.x, s.z, 1.6, 999, 'ice');
      }
      if (s.mesh) {
        s.up = Math.min(1, s.up + dt / 0.2);
        const k = t > s.until - 0.3 ? Math.max(0.02, (s.until - t) / 0.3) : ease(s.up) * (1 + 0.12 * Math.sin(Math.min(1, s.up) * Math.PI));
        s.mesh.scale.set(1, k, 1);
        // anyone pushed into a standing spire (by a blow, a blast) is still hurt by nothing: it's cover
      }
      if (t >= s.until) {
        if (s.mesh) {
          this.fx.emit(s.x, gy + s.alt + s.h * 0.5, s.z, { count: 12, shape: 'shard', color: FXC.ice, color2: FXC.iceDeep, speed: 8, life: 0.8, size: 1.4, gravity: -16, spin: 10 });
          this.scene.remove(s.mesh); s.mesh.geometry.dispose(); s.mesh.material.dispose();
          const ci = this.world.extra.indexOf(s.col); if (ci >= 0) this.world.extra.splice(ci, 1);
        }
        this.spires.splice(i, 1);
      }
    }
  },
  clearSpires() {
    for (const s of this.spires) {
      if (s.mesh) { this.scene.remove(s.mesh); s.mesh.geometry.dispose(); s.mesh.material.dispose(); }
      const ci = this.world.extra.indexOf(s.col); if (ci >= 0) this.world.extra.splice(ci, 1);
    }
    this.spires.length = 0;
  },

  // ---------------- The Mob ----------------
  super_duplication(P, ch, t) {
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, r = rand(1.8, 3.2);
      const cch = new Character(this.scene, { name: 'YOU', power: P.powerMain, paletteSeed: ch.paletteSeed });
      cch.pos.set(ch.pos.x + Math.sin(a) * r, 0, ch.pos.z + Math.cos(a) * r);
      cch.yaw = ch.yaw;
      this.world.resolve(cch.pos, 0.55, 0);
      this.poof(cch.pos.x, 1.0, cch.pos.z, FXC.dupe, FXC.dupeDeep, 6);
      this.clones.push({ ch: cch, until: t + 12, attackCd: rand(0, 0.5), target: null, repath: rand(0, 0.4), mob: true, hp: 2, slot: a, slotR: r });
    }
    SFX.dupe();
    this.vfx.duplicate(ch.pos.x, 1.2 + ch.altitude, ch.pos.z, this.clones.slice(-n).map((c) => c.ch.pos));
    this.energy.dome(ch.pos.x, 1.2 + ch.altitude, ch.pos.z, { color: FXC.dupe, radius: 5, dur: 0.45 });
    this.fx.ring(ch.pos.x, ch.pos.z, { color: FXC.dupe, maxR: 6, dur: 0.5, burst: true });
    this.fx.addShake(0.4);
    this.superCrane(0.9, 9, 0.5);
    return true;
  },
  // A mob copy's own mind: go for whoever is near the crowd, otherwise fall in
  // around you. Returns true when it handled this copy's movement itself.
  mobThink(c, dt) {
    const ch = c.ch, P = this.player?.ch;
    if (!P) return false;
    // enemies swing back: a copy takes two blows
    if (c.hitAt && this.time >= c.hitAt) {
      c.hitAt = 0; c.hp--;
      ch.hitReaction(true);
      this.hitFx(ch.pos.x, 1.4, ch.pos.z, 0.7);
      if (c.hp <= 0) { c.until = 0; return true; }
    }
    if (c.repath <= 0 || !c.target?.ch.alive || c.target.held) {
      c.repath = 0.5;
      let best = null, bd = 1e9;
      for (const b of this.bots) {
        if (!b.ch.alive || b.held || b.ch.altitude > 2.5) continue;
        if (Math.hypot(b.ch.pos.x - P.pos.x, b.ch.pos.z - P.pos.z) > 12) continue;      // only what's near the crowd
        const d = ch.pos.distanceTo(b.ch.pos) + (b.mobbed || 0) * 2.5;                   // spread out over the enemies
        if (d < bd) { bd = d; best = b; }
      }
      c.target = best;
    }
    if (c.target) {
      const b = c.target;
      b.mobbed = (b.mobbed || 0) + 1;
      const d = ch.pos.distanceTo(b.ch.pos);
      if (d < 4.5) b.pinUntil = Math.max(b.pinUntil || 0, this.time + 0.25);            // swarmed: there's no walking out of it
      if (d < 2.4 && !c.hitAt && b.attackCd <= 0 && !b.ch.attacking && !b.ch.frozen && Math.random() < dt * 1.6) {
        const mv = b.ch.startAttack();
        b.attackCd = mv.duration + rand(0.4, 0.9);
        b.ch.yaw = Math.atan2(ch.pos.x - b.ch.pos.x, ch.pos.z - b.ch.pos.z);
        c.hitAt = this.time + mv.hits[0];
      }
      return false;                                                                    // the normal chase / attack code takes it from here
    }
    // nobody to fight: keep formation round the player
    const sx = P.pos.x + Math.sin(c.slot + this.time * 0.25) * c.slotR, sz = P.pos.z + Math.cos(c.slot + this.time * 0.25) * c.slotR;
    const dx = sx - ch.pos.x, dz = sz - ch.pos.z, d = Math.hypot(dx, dz);
    if (d > 0.5) {
      const gate = ch.motionGate(true), sp = Math.min(13, 3 + d * 3.2) * gate.scale;
      ch.vel.set((dx / d) * sp, 0, (dz / d) * sp);
      ch.pos.x += ch.vel.x * dt; ch.pos.z += ch.vel.z * dt;
      if (gate.turn) ch.yaw += Math.atan2(Math.sin(Math.atan2(dx, dz) - ch.yaw), Math.cos(Math.atan2(dx, dz) - ch.yaw)) * Math.min(1, dt * 9);
      this.world.resolve(ch.pos, 0.55, 0);
    } else ch.vel.set(0, 0, 0);
    ch.update(dt, this.time);
    return true;
  },

  // ---------------- Rift ----------------
  super_teleport(P, ch, t) {
    const dir = P.moveDir ?? ch.yaw, dx = Math.sin(dir), dz = Math.cos(dir);
    let len = 2;
    for (let d = 2; d <= 7.5; d += 0.5) { if (this.world.isBlocked(ch.pos.x + dx * d, ch.pos.z + dz * d, 1)) break; len = d; }
    const cx = ch.pos.x + dx * len, cz = ch.pos.z + dz * len, cy = ch.altitude + 1.7, e = this.energy;
    ch.cast('teleport');
    SFX.teleport();
    P.super = { id: 'teleport', t: 0, dur: 1.45, cx, cz, cy, alt: ch.altitude, pulse: 0, boltT: 0 };
    e.halo(cx, cy, cz, { color: FXC.tele, size: 6, dur: 0.5, hdr: 2 });
    e.pillar(cx, cz, { color: FXC.tele, height: 9, width: 1.4, dur: 1.4, hdr: 1.6, y: this.world.groundHeightAt(cx, cz) });
    this.fx.ring(cx, cz, { color: FXC.tele, maxR: 9, dur: 0.5 });
    this.superCrane(1.3, 11, 0.55);
    return true;
  },
  tick_teleport(S, P, ch, dt) {
    const e = this.energy, k = S.t / S.dur;
    S.pulse -= dt; S.boltT -= dt;
    if (S.pulse <= 0) {
      S.pulse = 0.2;
      e.dome(S.cx, S.cy, S.cz, { color: FXC.tele, radius: 7 - 3 * k, dur: 0.3, implode: true });
      e.halo(S.cx, S.cy, S.cz, { color: FXC.tele, size: 3 + 3 * k, dur: 0.26, hdr: 1.6 + k, grow: 0.9 });
      e.embers(S.cx + rand(-5, 5), S.cy + rand(-1, 2), S.cz + rand(-5, 5), { count: 4, color: FXC.tele, speed: 7, life: 0.6, lift: 0, dir: { x: 0, y: 0, z: 0 }, cone: 1 });
    }
    // everyone nearby is dragged toward the tear, faster the closer they get
    for (const b of this.bots) {
      if (!b.ch.alive || b.held || Math.abs(b.ch.altitude - S.alt) > 5) continue;
      const dx = S.cx - b.ch.pos.x, dz = S.cz - b.ch.pos.z, d = Math.hypot(dx, dz);
      if (d > 10.5) continue;
      b.pinUntil = this.time + 0.15;
      const pull = (16 + 30 * k) * dt;
      if (d > 0.5) { b.ch.pos.x += (dx / d) * Math.min(d, pull) + (dz / d) * pull * 0.35; b.ch.pos.z += (dz / d) * Math.min(d, pull) - (dx / d) * pull * 0.35; }
      b.ch.yaw += dt * 9;
      if (S.boltT <= 0 && d < 9) { S.boltT = 0.06; e.bolt(S.cx, S.cy, S.cz, b.ch.pos.x, 1.2 + b.ch.altitude, b.ch.pos.z, { color: FXC.tele, width: 0.22, dur: 0.13, jag: 0.5 }); }
    }
    if (S.t < S.dur) return false;
    // it snaps shut
    for (const b of [...this.bots]) {
      if (b.ch.alive && !b.held && Math.hypot(b.ch.pos.x - S.cx, b.ch.pos.z - S.cz) < 3.6 && Math.abs(b.ch.altitude - S.alt) < 5) this.superKill(b, 'slam', FXC.tele);
    }
    this.hitProps?.(S.cx, S.cz, 5.5, 999, 'rift');
    const gy = this.world.groundHeightAt(S.cx, S.cz);
    e.dome(S.cx, S.cy, S.cz, { color: FXC.tele, radius: 8, dur: 0.5, hdr: 1.8 });
    e.halo(S.cx, S.cy, S.cz, { color: 0xeafff6, size: 12, dur: 0.45, hdr: 2 });
    e.scar(S.cx, gy, S.cz, { kind: 'crater', size: 8, dur: 8, heat: 3, color: FXC.tele });
    e.embers(S.cx, S.cy, S.cz, { count: 40, color: FXC.tele, speed: 10, life: 1.8, lift: 1.2 });
    e.impactLines(0.85, { color: 0xd6fff0, ink: 0.4, at: this.vfx.screen(S.cx, S.cy, S.cz) });
    this.atmos.flash(S.cx, S.cy, S.cz, FXC.tele, 30, 0.6, 22);
    this.atmos.impactFrame(0x4fd6a8);
    this.fx.addShake(0.9);
    SFX.explosion();
    return true;
  },

  // ---------------- Gamma Gaze ----------------
  super_xray(P, ch, t) {
    ch.cast('xray', true);
    SFX.xray(); SFX.flame?.();
    P.super = { id: 'xray', t: 0, dur: 1.5, done: new Set(), plant: true, scarT: 0, emT: 0 };
    P.invulnUntil = Math.max(P.invulnUntil, t + 0.5);
    this.energy.impactLines(0.5, { color: 0xe6ffb0, ink: 0 });
    // side-on to the beam, like the flame
    const side = Math.sign(this.cam.s.yaw.x) || 1;
    this.cam.play('super', { in: 0.3, hold: 1.3, out: 1.1, keep: true, shot: () => ({ yawAbs: ch.yaw + side * 1.25, dist: 7, elev: 0.14, fov: 56, side: 0, mix: 0.5 }), target: () => this._v2.set(ch.pos.x + Math.sin(ch.yaw) * 5, ch.altitude + 1.5, ch.pos.z + Math.cos(ch.yaw) * 5) });
    return true;
  },
  tick_xray(S, P, ch, dt) {
    const e = this.energy, c = 0xb8ff4a;
    const dx = Math.sin(ch.yaw), dz = Math.cos(ch.yaw);
    const ox = ch.pos.x + dx * 0.35, oz = ch.pos.z + dz * 0.35, oy = ch.altitude + 1.62 * ch.curScale;
    let len = 24;
    for (let d = 1; d <= 24; d += 1) { if (this.world.buildingHeightAt(ox + dx * d, oz + dz * d) > oy) { len = d; break; } }
    const ex = ox + dx * len, ez = oz + dz * len;
    e.bolt(ox, oy, oz, ex, oy - 0.5, ez, { color: c, width: 0.6, dur: 0.07, jag: 0.03 });
    e.bolt(ox, oy, oz, ex, oy - 0.5, ez, { color: 0xf6ffd8, width: 0.22, dur: 0.07, jag: 0.02 });
    S.emT -= dt; S.scarT -= dt;
    if (S.emT <= 0) {
      S.emT = 0.05;
      e.halo(ox, oy, oz, { color: c, size: 1.8, dur: 0.14, hdr: 2.4, grow: 0.8 });
      e.halo(ex, oy - 0.5, ez, { color: c, size: 3.6, dur: 0.16, hdr: 1.8, grow: 0.8 });
      e.embers(ex, oy - 0.5, ez, { count: 3, color: c, speed: 5, life: 0.9, lift: 1.2 });
      this.atmos.flash(ox + dx * 4, oy, oz + dz * 4, c, 14, 0.14, 16);
    }
    if (S.scarT <= 0) {
      S.scarT = 0.16;
      const r = rand(3, len), sx = ox + dx * r, sz = oz + dz * r;
      e.scar(sx, this.world.groundHeightAt(sx, sz), sz, { kind: 'scorch', size: 2.2, dur: 5, heat: 2, color: 0x9be83a });
    }
    for (const b of [...this.bots]) {
      if (!b.ch.alive || b.held || S.done.has(b) || Math.abs(b.ch.altitude - ch.altitude) > 2.6) continue;
      const rx = b.ch.pos.x - ox, rz = b.ch.pos.z - oz, along = rx * dx + rz * dz;
      if (along > 0 && along < len + 0.5 && Math.abs(rx * dz - rz * dx) < 1.15) { S.done.add(b); this.superKill(b, 'fire'); }
    }
    for (let d = 2; d < len; d += 3) this.hitProps?.(ox + dx * d, oz + dz * d, 1.4, 999, 'beam');
    if (S.t < S.dur) return false;
    ch.stopCast();
    return true;
  },

  // ---------------- Phantom Strike ----------------
  super_invisibility(P, ch, t) {
    const pool = this.bots.filter((b) => b.ch.alive && !b.held && b.ch.pos.distanceTo(ch.pos) < 13 && near(b.ch, ch, 4));
    if (!pool.length) return false;
    // a path through the nearest few, each one the closest to the last
    const targets = [];
    let px = ch.pos.x, pz = ch.pos.z;
    while (pool.length && targets.length < 5) {
      pool.sort((a, b) => Math.hypot(a.ch.pos.x - px, a.ch.pos.z - pz) - Math.hypot(b.ch.pos.x - px, b.ch.pos.z - pz));
      const b = pool.shift();
      targets.push(b); px = b.ch.pos.x; pz = b.ch.pos.z;
    }
    P.super = { id: 'invisibility', t: 0, i: 0, next: 0.14, targets, plant: true };
    P.invisUntil = Math.max(P.invisUntil, t + 0.14 + targets.length * 0.17 + 2.6);
    P.invulnUntil = Math.max(P.invulnUntil, t + 0.3 + targets.length * 0.17);
    SFX.invis();
    this.vfx.invisibility(ch.pos.x, 1.2 + ch.altitude, ch.pos.z);
    for (const b of this.bots) if (b.target === 'player' && !(b.hunter && this.director.phase === 'strike')) b.target = null;
    this.superCrane(targets.length * 0.17 + 0.3, 11, 0.7);
    return true;
  },
  tick_invisibility(S, P, ch) {
    if (S.t < S.next) return false;
    const b = S.targets[S.i++];
    S.next = S.t + 0.17;
    if (b && b.ch.alive && !b.held) {
      // arrive behind them, unseen, and they simply fall
      const dx = b.ch.pos.x - ch.pos.x, dz = b.ch.pos.z - ch.pos.z, d = Math.hypot(dx, dz) || 1;
      const x = b.ch.pos.x, z = b.ch.pos.z, y = 1.3 + b.ch.altitude, e = this.energy;
      ch.pos.x = x + (dx / d) * 1.2; ch.pos.z = z + (dz / d) * 1.2;
      ch.altitude = P.flying ? ch.altitude : 0;
      this.world.resolve(ch.pos, 0.6, ch.altitude);
      ch.yaw = Math.atan2(-dx, -dz);
      ch.startAttack({ chain: true, speed: 1.6 });
      const a = rand(0, Math.PI);
      for (const s of [0, 1.9]) e.bolt(x + Math.sin(a + s) * 1.8, y + 0.9, z + Math.cos(a + s) * 1.8, x - Math.sin(a + s) * 1.8, y - 0.9, z - Math.cos(a + s) * 1.8, { color: 0xffffff, width: 0.26, dur: 0.22, jag: 0.06 });
      e.halo(x, y, z, { color: 0xdfe6ff, size: 4, dur: 0.24, hdr: 2 });
      this.knock(b, dx / d, dz / d, 5);
      this.superKill(b);
      this.cam.impact(1.2);
      this.hitPause(0.03);
      SFX.punch();
    }
    return S.i >= S.targets.length;
  },

  // ---------------- Road Rage ----------------
  // The shapeshifter becomes a car and drives it. Steering is the usual stick
  // or keys: the nose swings toward where you point and the body follows a
  // beat later, so it drifts through corners. Anyone the bumper meets at speed
  // goes over the hood; street props and walls take the rest.
  super_shapeshift(P, ch, t) {
    const x = ch.pos.x, z = ch.pos.z, y = ch.altitude + 1.1, e = this.energy;
    // the car wears the hero's colours
    const mesh = this.world.makePropMesh('car', ch.palette?.primary?.getHex?.());
    ch.disguiseAsProp(mesh);
    mesh.rotation.set(0, 0, 0);
    const yaw = P.moveDir ?? ch.yaw;
    P.super = { id: 'shapeshift', t: 0, plant: true, mesh, yaw, yaw0: ch.yaw, speed: 0, vx: 0, vz: 0, phase: 'in', hop: 0, roll: 0, pitch: 0, crashT: 0, smokeT: 0, hit: new Map(), kills: 0 };
    this.carMorph(ch, mesh, 0);
    P.flying = false;
    P.invulnUntil = Math.max(P.invulnUntil, t + CAR.in + 0.5);
    ch.cast('shapeshift', false, { free: true });
    SFX.morph(); SFX.engineStart();
    e.dome(x, y, z, { color: FXC.pink, radius: 4.2, dur: CAR.in, implode: true });
    e.halo(x, y, z, { color: FXC.pink, size: 4, dur: CAR.in, hdr: 1.4, grow: 0.5 });
    this.fx.ring(x, z, { color: FXC.pink, maxR: 4, dur: 0.35 });
    // a chase shot for as long as you're at the wheel
    const S = P.super;
    this.cam.play('super', {
      in: 0.4, hold: 0.2, out: 1.0, keep: true, sustain: () => P.super === S,
      shot: () => ({ dist: 8.4, elev: 0.1, fov: 62 + 12 * clamp(Math.abs(S.speed) / CAR.top, 0, 1), side: 0, focusH: 0.9, lead: 2.4 }),
    });
    return true;
  },

  // k: 0 = the hero, 1 = the car. The body sinks and spreads as the car swells
  // out of the same spot; they overlap for a few frames inside the flash.
  carMorph(ch, mesh, k) {
    const u = ch.unitScale;
    const showBody = k < 0.7;
    if (ch.body) { ch.body.visible = showBody; ch.body.scale.set(u * (1 + 0.55 * k), u * (1 - 0.85 * k), u * (1 + 0.55 * k)); }
    if (ch.cape) ch.cape.visible = showBody;
    const q = clamp((k - 0.12) / 0.88, 0, 1), back = 1 + 2.3 * Math.pow(q - 1, 3) + 1.3 * Math.pow(q - 1, 2);   // overshoots, then settles
    mesh.visible = k > 0.12;
    mesh.scale.setScalar(Math.max(0.02, back));
    mesh.position.y = Math.sin(Math.PI * clamp(k, 0, 1)) * 0.5;
  },

  // put the hero back (used at the end of the drive, and if it's cut short)
  carEnd(S, ch) {
    SFX.engineStop();
    if (ch.propMesh === S.mesh) ch.undisguise();
    if (ch.body) ch.body.scale.setScalar(ch.unitScale);
  },

  tick_shapeshift(S, P, ch, dt) {
    const done = this.carStep(S, P, ch, dt);
    // (the hero's own update ran before this: put what's drawn where the car now is)
    ch.group.position.set(ch.pos.x, ch.altitude + ch.groundY, ch.pos.z);
    ch.group.rotation.y = ch.yaw;
    return done;
  },
  carStep(S, P, ch, dt) {
    const e = this.energy, mesh = S.mesh, sc = ch.curScale;
    if (ch.propMesh !== mesh) { this.carEnd(S, ch); return true; }       // something else took the disguise away
    ch.altitude = Math.max(0, ch.altitude - dt * 16);
    const gy = ch.groundY + ch.altitude;

    // ---- morphing in: a whirl of ribbons closes on the hero and a car is standing there
    if (S.phase === 'in') {
      const k = clamp(S.t / CAR.in, 0, 1);
      this.carMorph(ch, mesh, smooth(k));
      ch.yaw = S.yaw + Math.pow(1 - k, 2) * Math.PI * 2 + wrapA(S.yaw0 - S.yaw) * (1 - k);
      ch.vel.set(0, 0, 0);
      for (let i = 0; i < 2; i++) {
        const a = S.t * 24 + i * Math.PI, r = 0.5 + 1.9 * (1 - k);
        e.trail('car-m' + i, ch.pos.x + Math.sin(a) * r, gy + 0.3 + 1.9 * k, ch.pos.z + Math.cos(a) * r, { color: i ? 0xffffff : FXC.pink, width: 0.42, life: 0.3 });
      }
      if (Math.random() < dt * 40) this.fx.emit(ch.pos.x, gy + 1, ch.pos.z, { count: 1, shape: 'spark', color: FXC.pink, color2: FXC.pinkDeep, speed: 5, life: 0.4, size: 1.2, spin: 6 });
      if (k < 1) return false;
      S.phase = 'drive';
      ch.yaw = S.yaw;
      S.speed = 13; S.vx = Math.sin(S.yaw) * 13; S.vz = Math.cos(S.yaw) * 13;    // it lands rolling
      this.carBurst(ch, gy, 1);
      SFX.engineRev();
      this.cam.kick({ fov: 7, dist: 0.5 });
    }

    // ---- morphing back
    if (S.phase === 'out') {
      const k = clamp((S.t - S.outAt) / CAR.out, 0, 1);
      this.carMorph(ch, mesh, 1 - smooth(k));
      ch.yaw = S.yaw + Math.pow(k, 2) * Math.PI * 2;
      mesh.rotation.set(0, 0, 0);
      const drag = Math.exp(-dt * 5);
      S.vx *= drag; S.vz *= drag;
      ch.pos.x += S.vx * dt; ch.pos.z += S.vz * dt;
      this.world.resolve(ch.pos, CAR.radius * sc * (1 - 0.5 * k), ch.altitude);
      ch.vel.set(S.vx, 0, S.vz);
      for (let i = 0; i < 2; i++) {
        const a = -S.t * 24 + i * Math.PI, r = 0.5 + 1.9 * k;
        e.trail('car-m' + i, ch.pos.x + Math.sin(a) * r, gy + 2.2 - 1.9 * k, ch.pos.z + Math.cos(a) * r, { color: i ? 0xffffff : FXC.pink, width: 0.42, life: 0.3 });
      }
      if (k < 1) return false;
      ch.yaw = S.yaw;
      this.carEnd(S, ch);
      ch.vel.set(0, 0, 0);
      ch.cast('shapeshift', false, { free: true });
      this.fx.emit(ch.pos.x, gy + 1.1, ch.pos.z, { count: 10, shape: 'spark', color: FXC.pink, color2: FXC.pinkDeep, speed: 6, life: 0.5, size: 1.2, spin: 7 });
      e.halo(ch.pos.x, gy + 1.1, ch.pos.z, { color: FXC.pink, size: 5, dur: 0.3, hdr: 1.8 });
      e.embers(ch.pos.x, gy + 1.1, ch.pos.z, { count: 16, color: FXC.pink, speed: 5, life: 1.2, size: 0.1, lift: 1.2 });
      this.fx.ring(ch.pos.x, ch.pos.z, { color: FXC.pink, maxR: 4, dur: 0.4 });
      return true;
    }

    // ---- at the wheel
    if (ch.body) ch.body.visible = false;                                // (a power swap can rebuild the body)
    if (ch.cape) ch.cape.visible = false;
    const st = P.steer || { x: 0, z: 0, on: false, back: false };
    const hx = Math.sin(S.yaw), hz = Math.cos(S.yaw);
    let turn = 0, accel = 0;
    if (st.back) {
      // the brake, then reverse
      S.speed = S.speed > 0 ? Math.max(0, S.speed - CAR.brake * dt) : Math.max(-CAR.reverse, S.speed - CAR.accel * 0.5 * dt);
      accel = -1;
    } else if (st.on) {
      const diff = wrapA(Math.atan2(st.x, st.z) - S.yaw), ad = Math.abs(diff);
      const bite = clamp(Math.abs(S.speed) / 7, 0.35, 1);              // a car that isn't rolling barely turns
      turn = clamp(diff * 7, -1, 1) * (CAR.turn + (ad > 1.6 ? 2.2 : 0)) * bite;
      const top = CAR.top * (1 - 0.32 * clamp(ad / 2.2, 0, 1));        // lift off a little through a hard corner
      if (S.speed < top) { S.speed = Math.min(top, S.speed + CAR.accel * dt); accel = 1; } else S.speed = Math.max(top, S.speed - 22 * dt);
    } else {
      S.speed *= Math.exp(-dt * 1.1);                                   // coasting
    }
    S.yaw = wrapA(S.yaw + turn * dt);
    ch.yaw = S.yaw;
    const nx = Math.sin(S.yaw), nz = Math.cos(S.yaw);
    // the body follows the nose a beat late: that's the drift
    const g = Math.min(1, dt * CAR.grip * (st.back ? 1.6 : 1));
    S.vx += (nx * S.speed - S.vx) * g; S.vz += (nz * S.speed - S.vz) * g;
    const px = ch.pos.x, pz = ch.pos.z;
    ch.pos.x += S.vx * dt; ch.pos.z += S.vz * dt;
    const ux = ch.pos.x, uz = ch.pos.z;
    this.world.resolve(ch.pos, CAR.radius * sc, ch.altitude);
    S.crashT -= dt;
    const ox = ch.pos.x - ux, oz = ch.pos.z - uz, od = Math.hypot(ox, oz);
    if (od > 1e-4) {
      // a wall: slide along it, or bounce off it if that was a real hit
      const wx = ox / od, wz = oz / od, vn = S.vx * wx + S.vz * wz;
      if (vn < 0) {
        const hard = vn < -9;
        S.vx -= vn * wx * (hard ? 1.45 : 1); S.vz -= vn * wz * (hard ? 1.45 : 1);
        if (hard && S.crashT <= 0) {
          S.crashT = 0.35; S.hop = 0.7;
          const cx = ux - wx * CAR.radius * sc, cz = uz - wz * CAR.radius * sc;
          this.fx.emit(cx, gy + 0.7, cz, { count: 12, shape: 'spark', color: FXC.white, color2: FXC.gold, speed: 9, life: 0.4, size: 1.2, gravity: -12 });
          this.fx.burst(cx, gy + 0.8, cz, { color: FXC.white, size: 2.2, dur: 0.16 });
          this.bam(cx, gy + 1.8, cz, 'slam', 0.9);
          this.sfxAt('slam', cx, cz, true);
          this.fx.addShake(0.45);
          this.cam.impact(1.1);
          S.vx *= 0.55; S.vz *= 0.55;
        }
        S.speed = clamp(S.vx * nx + S.vz * nz, -CAR.reverse, CAR.top);
      }
    }
    ch.vel.set((ch.pos.x - px) / Math.max(dt, 1e-4), 0, (ch.pos.z - pz) / Math.max(dt, 1e-4));
    const v = Math.hypot(S.vx, S.vz), slip = Math.abs(S.vx * nz - S.vz * nx);

    // ---- whoever is in the way
    for (const b of [...this.bots]) {
      if (!b.ch.alive || b.held || b.ch.altitude > 2.2 + ch.altitude) continue;
      const rx = b.ch.pos.x - ch.pos.x, rz = b.ch.pos.z - ch.pos.z;
      const along = rx * nx + rz * nz, side = rx * nz - rz * nx;
      const fwd = S.speed >= 0 ? 1 : -1;
      if (along * fwd < -1.5 * sc || along * fwd > 2.7 * sc || Math.abs(side) > 1.45 * sc) continue;
      if (v > 5.5) {
        // over the hood
        const sx = (side >= 0 ? nz : -nz) * 0.45 + S.vx / v, sz = (side >= 0 ? -nx : nx) * 0.45 + S.vz / v;
        this.knock(b, sx, sz, 4 + v * 0.35);
        b.ch.altitude = Math.max(b.ch.altitude, 0.7);
        const bc = b.ch;
        this.superKill(b, 'slam', FXC.pink, true);
        const body = this.corpses[this.corpses.length - 1];
        if (body && body.ch === bc) { body.vy = 6 + v * 0.22; body.landed = false; }
        e.halo(bc.pos.x, gy + 1.1, bc.pos.z, { color: FXC.pink, size: 4.2, dur: 0.26, hdr: 2 });
        e.impactLines(0.55, { color: 0xffd6f0, ink: 0.25, at: this.vfx.screen(bc.pos.x, gy + 1.1, bc.pos.z) });
        S.hop = 1; S.kills++;
        S.speed *= 0.94;
        this.fx.addShake(0.4);
        this.cam.impact(1.2);
        this.hitPause(0.045);
        this.sfxAt('slam', bc.pos.x, bc.pos.z, true);
      } else if (!(S.hit.get(b) > this.time)) {
        // nudged at a crawl: shoved aside, not flattened
        S.hit.set(b, this.time + 0.4);
        this.knock(b, side >= 0 ? nz : -nz, side >= 0 ? -nx : nx, 6);
        b.ch.hitReaction(true);
      }
    }
    if (v > 6) this.hitProps(ch.pos.x + nx * 1.4 * sc * (S.speed >= 0 ? 1 : -1), ch.pos.z + nz * 1.4 * sc * (S.speed >= 0 ? 1 : -1), 1.3 * sc, 999, 'dash');

    // ---- the car's body language: lean out of the turn, squat under power, hop over what it hits
    S.hop = Math.max(0, S.hop - dt * 3.2);
    S.roll += (clamp(turn * v * 0.0105, -0.2, 0.2) - S.roll) * Math.min(1, dt * 7);
    S.pitch += ((accel > 0 && v < CAR.top * 0.8 ? -0.055 : accel < 0 && S.speed > 1 ? 0.075 : 0) - S.pitch) * Math.min(1, dt * 6);
    mesh.scale.setScalar(1);
    mesh.rotation.set(S.pitch - Math.sin(S.hop * Math.PI) * 0.09, 0, S.roll);
    mesh.position.y = Math.sin(S.hop * Math.PI) * 0.3 + Math.sin(this.time * 31) * 0.012 * clamp(v / 8, 0.3, 1);

    // tail-light ribbons, headlights on the road ahead, smoke off the tyres when it slides
    const k = clamp(v / CAR.top, 0, 1);
    for (const sd of [-1, 1]) {
      const tx = ch.pos.x - nx * 1.95 * sc + nz * 0.72 * sc * sd, tz = ch.pos.z - nz * 1.95 * sc - nx * 0.72 * sc * sd;
      if (v > 3) e.trail(sd < 0 ? 'car-l' : 'car-r', tx, gy + 0.62 * sc, tz, { color: FXC.pink, width: 0.3, life: 0.16 + 0.3 * k });
    }
    this.atmos.flash(ch.pos.x + nx * 4, gy + 1.2, ch.pos.z + nz * 4, 0xfff0c8, 9 + 5 * k, 0.12, 13);
    S.smokeT -= dt;
    if (S.smokeT <= 0 && (slip > 3.2 || (accel > 0 && v < 9) || (accel < 0 && v > 4))) {
      S.smokeT = 0.035;
      const sd = Math.random() < 0.5 ? -1 : 1;
      this.fx.emit(ch.pos.x - nx * 1.5 * sc + nz * 0.8 * sc * sd, gy + 0.25, ch.pos.z - nz * 1.5 * sc - nx * 0.8 * sc * sd, { count: 1, shape: 'puff', color: FXC.white, color2: FXC.dustDeep, speed: 1.4, life: 0.55, size: 1.5, gravity: 1.2, drag: 2.5, grow: 2 });
      if (slip > 5 && Math.random() < 0.35) SFX.skid();
    }
    if (k > 0.55) e.speedLines(0.28 + 0.4 * (k - 0.55) / 0.45, 0xffe6f5);
    SFX.engineSet(k, accel);

    if (S.t < CAR.in + CAR.drive) return false;
    // time's up: it folds back into the hero while still rolling
    S.phase = 'out'; S.outAt = S.t;
    this.carBurst(ch, gy, 0.7, false);                                // (no dust: the fold-back should be seen)
    SFX.morph();
    return false;
  },

  // the flash the two shapes swap inside
  carBurst(ch, gy, k, dust = true) {
    const x = ch.pos.x, z = ch.pos.z, e = this.energy;
    e.dome(x, gy + 1, z, { color: FXC.pink, radius: 5 * k, dur: 0.4, hdr: 1.6 });
    e.halo(x, gy + 1, z, { color: 0xffe6f5, size: 8 * k, dur: 0.3, hdr: 1.9 });
    e.embers(x, gy + 1, z, { count: Math.round(34 * k), color: FXC.pink, speed: 8, life: 1.4, size: 0.11, lift: 1.4, spread: 1.2 });
    e.impactLines(0.6 * k, { color: 0xffd6f0, ink: 0.3 });
    this.fx.ring(x, z, { color: FXC.pink, maxR: 6 * k, dur: 0.45, burst: true });
    this.fx.emit(x, gy + 1, z, { count: Math.round(12 * k), shape: 'spark', color: FXC.pink, color2: FXC.pinkDeep, speed: 8, life: 0.5, size: 1.3, spin: 7 });
    if (dust) this.dustRing(x, z, FXC.dust, FXC.dustDeep, Math.round(14 * k), 8);
    this.atmos.flash(x, gy + 1.6, z, FXC.pink, 26 * k, 0.5, 18);
    this.fx.addShake(0.55 * k);
  },

  // ---------------- per frame ----------------
  updateSuper(dt) {
    const P = this.player, S = P?.super;
    if (S) {
      S.t += dt;
      if (this['tick_' + S.id](S, P, P.ch, dt)) P.super = null;
    }
    for (const b of this.bots) b.mobbed = 0;
  },

  // a round ending or the hero dying mid-move leaves nothing hanging
  cancelSuper() {
    const P = this.player;
    if (!P) return;
    if (P.super?.id === 'telekinesis') this.dropMaelstrom(P.super);
    if (P.super?.id === 'shapeshift') this.carEnd(P.super, P.ch);
    if (P.super?.id === 'gravity') for (const p of P.super.props) if (!p.done && p.l.alive) { p.l.busy = false; p.l.mesh.rotation.z = 0; p.l.mesh.position.y = p.l.baseY ?? 0; }
    if (P.super) P.ch.stopCast();
    this.resetPowers2();
    P.super = null;
    const m = P.meteor;
    if (m?.carry && m.carry.ch.alive) { m.carry.held = false; m.carry.ch.setHeld(false); m.carry.ch.altitude = 0; }
  },
};
