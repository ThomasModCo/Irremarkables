// Cinematic camera: one unbroken take.
//
// The camera never cuts. Every frame it is placed from a handful of shot
// parameters (distance, elevation, orbit angle, shoulder offset, lens, roll,
// framing height, look-ahead, and how far the framing leans toward a second
// subject). Each one rides a critically damped spring.
//
//  * A BASE SHOT follows what the hero is doing: a tight over-the-shoulder
//    while exploring, a lower, longer lens while running, a wide low tracking
//    shot at super speed, a floating chase when flying, a two-shot framing
//    hero and enemy in a brawl, and a slow low-angle "hero portrait" crane
//    when you stand still.
//  * EVENT SHOTS (a swing, a kill, each power, the superhero landing, taking a
//    hit) blend in and out on top with timed envelopes.
//
// The parameters are spherical around the hero, so a change of shot is a real
// camera move (an orbit, a crane, a push-in, a whip) and never a jump: you stay
// inside one continuous point of view even when it swings out of body.
//
// Steering stays in the player's frame (game.camYaw). Event shots only add a
// temporary orbit on top of it and hand it back when they finish, so the
// controls never move under your thumbs mid-fight.
import * as THREE from 'three';
import { CONFIG } from './config.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, k) => a + (b - a) * k;
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const nowS = () => performance.now() / 1000;

// critically damped spring (exact step, stable for any dt)
class Spring {
  constructor(x = 0) { this.x = x; this.v = 0; }
  step(target, omega, dt) {
    const d = this.x - target;
    const e = Math.exp(-omega * dt);
    const k = (this.v + omega * d) * dt;
    this.x = target + (d + k) * e;
    this.v = (this.v - omega * k) * e;
    return this.x;
  }
  snap(x) { this.x = x; this.v = 0; }
}

const KEYS = ['dist', 'elev', 'yaw', 'side', 'fov', 'roll', 'focusH', 'lead', 'mix'];
// how quickly each parameter settles (rad/s): low = a slow, weighty move
const OMEGA = { dist: 3.0, elev: 2.8, yaw: 2.6, side: 2.4, fov: 4.0, roll: 3.2, focusH: 3.6, lead: 2.2, mix: 2.8 };

// base shots (distances in metres at normal hero size, angles in radians,
// fov in degrees; elev is added to the player's own pitch)
const EXPLORE = { dist: 5.3, elev: 0, side: 0.72, fov: 54, roll: 0, focusH: 1.5, lead: 0, mix: 0 };
const RUN = { dist: 5.9, elev: -0.04, side: 0.55, fov: 58, lead: 1.5 };
const SPRINT = { dist: 4.4, elev: -0.13, side: 0.22, fov: 80, lead: 2.8 };
const AIR = { dist: 7.4, elev: 0.1, side: 0.9, fov: 64, focusH: 1.15, lead: 2.2 };
const BRAWL = { dist: 6.3, elev: -0.03, side: 0.3, fov: 56, mix: 0.3 };
const IDLE_AFTER = 4.5;   // seconds of calm before the lens drifts round for a hero portrait

export class CameraRig {
  constructor(game, camera) {
    this.g = game;
    this.camera = camera;
    this.s = {};
    for (const k of KEYS) this.s[k] = new Spring(0);
    this.events = [];
    this.focus = new THREE.Vector3();       // smoothed hero focus
    this.subject = new THREE.Vector3();     // smoothed second subject (enemy, flame, lifted prop)
    this.leadV = new THREE.Vector3();       // smoothed look-ahead direction
    this.look = new THREE.Vector3();
    this.pos = new THREE.Vector3();         // camera position before shake
    this.occK = 1;
    this.stillT = 0;
    this.idleK = 0;
    this.idleSide = 1;
    this.idleOn = false;
    this.runK = 0; this.sprintK = 0; this.combatK = 0; this.meteorUpK = 0; this.meteorAimK = 0;
    this.manualT = 0;
    this.lastAttackT = -9;
    this.atk = null;
    this.lastKillT = -9;
    this.mode = 'play';
    this.cinematic = 0;                     // > 0 while a big moment plays (letterbox)
    this.viewYaw = 0;                       // where the lens actually points (for spawns out of view)
    this._b = {};
    this._v = new THREE.Vector3();
  }

  get scaleK() { return 0.72 + this.g.player.ch.curScale * 0.33; }
  get yawVis() { return this.g.camYaw + this.s.yaw.x; }

  // ---------------- round start: glide in from wherever the lens was ----------------
  begin() {
    const g = this.g, ch = g.player.ch, cam = this.camera;
    this.events.length = 0;
    this.mode = 'play';
    this.stillT = 0; this.idleK = 0; this.idleOn = false; this.cinematic = 0;
    this.runK = this.sprintK = this.combatK = this.meteorUpK = this.meteorAimK = 0;
    this.occK = 1; this.occB = 1;
    this.sinceBegin = 0;
    // focus starts where the old camera was looking and pans over to the hero
    this.focus.copy(g.camTarget);
    this.subject.copy(g.camTarget);
    this.leadV.set(0, 0, 0);
    const rel = this._v.copy(cam.position).sub(this.focus);
    const d = Math.max(1, rel.length());
    const yawVis = Math.atan2(-rel.x, -rel.z);
    const elev = Math.asin(clamp(rel.y / d, -0.95, 0.95));
    const k = this.scaleK;
    this.s.dist.snap(Math.min(d, 60) / k);
    this.s.elev.snap(elev);
    this.s.yaw.snap(wrap(yawVis - g.camYaw));
    this.s.side.snap(0);
    this.s.fov.snap(cam.fov);
    this.s.roll.snap(0);
    this.s.focusH.snap(1.5);
    this.s.lead.snap(0);
    this.s.mix.snap(0);
    // If a building stands between the lobby view and the hero, the glide
    // would fly through it (and the inside of a building is solid ink), so
    // start from a clear crane above the hero instead.
    const c0 = cam.position, hx = ch.pos.x, hy = ch.altitude + 1.7, hz = ch.pos.z;
    let blocked = g.world.buildingHeightAt(c0.x, c0.z) > c0.y;
    for (let i = 1; i < 16 && !blocked; i++) {
      const f = i / 16;
      blocked = g.world.buildingHeightAt(hx + (c0.x - hx) * f, hz + (c0.z - hz) * f) > hy + (c0.y - hy) * f;
    }
    if (blocked) {
      this.focus.set(hx, ch.altitude + 1.5, hz);
      this.s.dist.snap(15); this.s.elev.snap(0.95); this.s.yaw.snap(0); this.s.fov.snap(60);
      this.sinceBegin = 9;
      this.occB = this.occK = Math.max(0.16, this.probe(g.camYaw, 0.95, 15) - 0.05);
    }
    // a high establishing crane that settles onto the shoulder
    this.play('dropin', { in: 0.01, hold: 0.35, out: 1.9, keep: true, shot: () => ({ dist: 10, elev: 0.55, fov: 60, side: 0 }) });
    this.focus.y = Math.max(this.focus.y, ch.altitude);
  }

  // ---------------- event shots ----------------
  // shot(): returns the parameters this event wants (yawAbs = world look yaw)
  // keep: the shot is about movement itself, so running doesn't cut it short
  play(key, { in: tin = 0.3, hold = 0.5, out = 1.0, shot, sustain = null, target = null, snap = 1, cine = 0, keep = false }) {
    if (key !== 'dropin') this.stillT = 0;   // something happened: no portrait yet
    let ev = this.events.find((e) => e.key === key);
    if (ev) {
      // already running: keep it up (and take the new framing) rather than restart
      if (ev.age > ev.in + ev.hold) ev.age = ev.in * ev.w;   // falling: rise again from where it is
      else ev.age = Math.min(ev.age, ev.in);
      Object.assign(ev, { hold, out, shot, sustain, target, snap, cine, keep, yawFree: false });
      return ev;
    }
    ev = { key, in: Math.max(0.01, tin), hold, out, shot, sustain, target, snap, cine, keep, age: 0, w: 0, yawFree: false };
    this.events.push(ev);
    if (this.events.length > 5) this.events.shift();
    return ev;
  }

  release(key) {
    const ev = this.events.find((e) => e.key === key);
    if (ev && ev.age < ev.in + ev.hold) { ev.sustain = null; ev.hold = Math.max(0, ev.age - ev.in); }
  }

  // an impulse straight into the springs: a punch-in, a recoil, a lens kick
  kick(p) {
    this.stillT = 0;
    for (const k in p) {
      const sp = this.s[k];
      if (sp) sp.v += p[k] * OMEGA[k] * Math.E;   // peak displacement ~= the amount
    }
  }

  // How clear a shot would be (0..1 of its distance before a building, tree
  // canopy or hedge gets in the way), so an orbit can pick the open side.
  probe(yawAbs, elev, dist) {
    const g = this.g, ch = g.player.ch, w = g.world;
    const hx = ch.pos.x, hy = ch.altitude + 1.5 * ch.curScale, hz = ch.pos.z;
    const d = dist * this.scaleK, ce = Math.cos(elev);
    const cx = hx - Math.sin(yawAbs) * ce * d, cy = Math.max(0.4, hy + Math.sin(elev) * d), cz = hz - Math.cos(yawAbs) * ce * d;
    let k = w.occlusionT(hx, hy, hz, cx, cy, cz, 0.8, true);
    for (let i = 1; i <= 8; i++) {
      const f = i / 8;
      if (w.buildingHeightAt(hx + (cx - hx) * f, hz + (cz - hz) * f) > hy + (cy - hy) * f) { k = Math.min(k, (i - 1) / 8); break; }
    }
    return k;
  }

  // shot(side) -> [yawAbs, elev, dist]: keep the preferred side unless the
  // other one is clearly more open
  pickSide(pref, shot) {
    const a = this.probe(...shot(pref)), b = this.probe(...shot(-pref));
    return b > a + 0.12 ? -pref : pref;
  }

  // ---------------- what the game calls ----------------

  // a melee swing. dir: the strike yaw; victim: the bot being hit (or null)
  attack(dir, victim, swing = 0.6) {
    const g = this.g, t = g.time;
    const fresh = t - this.lastAttackT > 1.8;
    this.lastAttackT = t;
    if (fresh || !this.atk) {
      // a new exchange: pick a framing and the side of the action to shoot from
      const r = Math.random();
      const style = r < 0.42 ? 'profile' : r < 0.78 ? 'low' : 'front';
      const cur = this.s.yaw.x;
      let side = Math.sign(wrap(g.camYaw + cur - dir)) || 1;
      if (Math.random() < 0.3) side = -side;
      const spec = { profile: (sd) => [dir + sd * 1.2, 0.1, 4.5], low: (sd) => [dir + sd * 0.55, -0.06, 3.7], front: (sd) => [dir + Math.PI - sd * 0.8, 0.16, 5.0] }[style];
      side = this.pickSide(side, spec);
      this.atk = { style, side, dir, victim };
    } else {
      this.atk.dir = dir;
      if (victim) this.atk.victim = victim;
    }
    const a = this.atk;
    const ch = g.player.ch;
    const shot = () => {
      const vic = a.victim && a.victim.ch.alive ? a.victim : null;
      const base = a.style === 'profile'
        ? { yawAbs: a.dir + a.side * 1.2, dist: 4.5, elev: 0.1, fov: 50, side: 0, roll: a.side * 0.035, focusH: 1.35 }
        : a.style === 'low'
          ? { yawAbs: a.dir + a.side * 0.55, dist: 3.7, elev: -0.06, fov: 50, side: a.side * 0.45, roll: -a.side * 0.025, focusH: 1.25 }
          : { yawAbs: a.dir + Math.PI - a.side * 0.8, dist: 5.0, elev: 0.16, fov: 50, side: 0, roll: 0, focusH: 1.4 };
      base.mix = vic ? 0.36 : 0;
      return base;
    };
    this.play('attack', {
      in: fresh ? 0.32 : 0.2, hold: Math.max(0.35, swing * 0.85), out: 1.15, shot,
      target: () => {
        const vic = a.victim && a.victim.ch.alive ? a.victim.ch : null;
        if (vic) return this._v.set(vic.pos.x, vic.altitude + 1.25, vic.pos.z);
        return this._v.set(ch.pos.x + Math.sin(a.dir) * 2.2, ch.altitude + 1.25, ch.pos.z + Math.cos(a.dir) * 2.2);
      },
    });
  }

  // a blow landed
  impact(k = 1) { this.kick({ fov: -3.2 * k, dist: -0.3 * k }); }

  // you finished someone: push in on the fall; returns true when the game
  // should add a beat of hit-stop
  kill(victimCh) {
    const t = this.g.time;
    if (t - this.lastKillT < 1.2) { this.impact(1.3); return false; }
    this.lastKillT = t;
    const px = victimCh.pos.x, pz = victimCh.pos.z, py = victimCh.altitude;
    this.play('kill', {
      in: 0.12, hold: 0.45, out: 1.1, cine: 0.6,
      shot: () => ({ dist: 3.9, fov: 44, elev: 0.07, mix: 0.45, focusH: 1.2 }),
      target: () => this._v.set(px, py + 0.9, pz),
    });
    this.kick({ fov: -4 });
    return true;
  }

  hurt(fromX, fromZ) {
    const ch = this.g.player.ch;
    const side = Math.sign(wrap(Math.atan2(fromX - ch.pos.x, fromZ - ch.pos.z) - this.yawVis)) || 1;
    this.kick({ fov: -3, dist: -0.35, roll: side * 0.05 });
  }

  explosion(x, z) {
    const ch = this.g.player.ch;
    const d = Math.hypot(x - ch.pos.x, z - ch.pos.z);
    if (d < 16) this.kick({ fov: 7 * (1 - d / 16), dist: 0.6 * (1 - d / 16) });
  }

  power(id) {
    const g = this.g, P = g.player, ch = P.ch;
    let side = Math.sign(this.s.yaw.x) || (Math.random() < 0.5 ? -1 : 1);
    const yaw0 = ch.yaw;
    const spec = {
      pyro: (sd) => [yaw0 + sd * 1.42, 0.08, 6.2], speed: (sd) => [(P.moveDir ?? yaw0) + sd * 0.4, -0.06, 3.6],
      flight: (sd) => [yaw0 + sd * 0.8, -0.3, 6.4], duplication: (sd) => [yaw0 + Math.PI - sd * 0.6, 0.24, 7.2],
      cryo: (sd) => [this.yawVis + sd * 0.5, 0.85, 10.5],
    }[id];
    if (spec) side = this.pickSide(side, spec);
    switch (id) {
      case 'pyro': {
        // side-on to the jet: hero on one side of frame, fire roaring across it
        this.play('pyro', {
          in: 0.4, hold: 1.25, out: 1.2, keep: true,
          shot: () => ({ yawAbs: ch.yaw + side * 1.42, dist: 6.2, elev: 0.08, fov: 56, side: 0, focusH: 1.3, mix: 0.5, lead: 0 }),
          target: () => this._v.set(ch.pos.x + Math.sin(ch.yaw) * 3.4, ch.altitude + 1.3, ch.pos.z + Math.cos(ch.yaw) * 3.4),
        });
        break;
      }
      case 'cryo': {
        // crane up and out to see the whole frost wave race across the street
        const yawA = this.yawVis + side * 0.5;   // (side already picked for the open view)
        this.play('cryo', {
          in: 0.32, hold: 0.6, out: 1.5,
          shot: () => ({ yawAbs: yawA, dist: 10.5, elev: 0.85, fov: 60, side: 0, focusH: 0.6 }),
        });
        this.kick({ fov: 5 });
        break;
      }
      case 'speed': {
        // drop to the asphalt and track alongside as the hero rockets off
        this.play('speed', {
          in: 0.16, hold: 0.55, out: 0.95, keep: true,
          shot: () => ({ yawAbs: (P.moveDir ?? ch.yaw) + side * 0.4, dist: 3.6, elev: -0.06, fov: 84, side: 0.15, lead: 2.4 }),
        });
        this.kick({ fov: 10 });
        break;
      }
      case 'flight': {
        if (!P.flying) break;
        // worm's-eye: the lens stays low and tilts up as the hero leaves the ground
        this.play('takeoff', {
          in: 0.25, hold: 0.85, out: 1.4, keep: true,
          shot: () => ({ yawAbs: yaw0 + side * 0.8, dist: 6.4, elev: -0.48, fov: 64, side: 0, focusH: 1.0 }),
        });
        break;
      }
      case 'teleport': {
        this.kick({ fov: 16, dist: 1.1 });
        this.play('blink', { in: 0.05, hold: 0.1, out: 0.6, shot: () => ({ fov: 68 }) });
        break;
      }
      case 'invisibility': {
        this.play('invis', { in: 0.3, hold: 0.5, out: 1.1, shot: () => ({ dist: 3.6, fov: 47, elev: 0.05, side: 0.35 }) });
        break;
      }
      case 'xray': {
        this.play('xray', { in: 0.45, hold: 0.8, out: 1.3, shot: () => ({ dist: 7.8, elev: 0.42, fov: 60 }) });
        this.kick({ fov: 7 });
        break;
      }
      case 'duplication': {
        // come round the front to see the copies split off
        this.play('dupe', {
          in: 0.4, hold: 0.9, out: 1.3,
          shot: () => ({ yawAbs: yaw0 + Math.PI - side * 0.6, dist: 7.2, elev: 0.24, fov: 56, side: 0, focusH: 1.2 }),
        });
        break;
      }
      case 'shapeshift': {
        this.play('morph', { in: 0.35, hold: 0.6, out: 1.1, shot: () => ({ dist: 6.0, elev: 0.32, fov: 50, side: 0 }) });
        break;
      }
    }
  }

  // telekinesis: over the shoulder toward whatever is lifted, held while you channel
  telekinesis(getTarget, holding) {
    const side = Math.sign(this.s.yaw.x) || 1;
    const ch = this.g.player.ch;
    this.play('tk', {
      in: 0.4, hold: 0.2, out: 1.1, sustain: holding, keep: true,
      shot: () => {
        const t = getTarget();
        const yaw = t ? Math.atan2(t.x - ch.pos.x, t.z - ch.pos.z) : ch.yaw;
        return { yawAbs: yaw + side * 0.42, dist: 4.7, elev: 0.16, fov: 52, side: side * 0.85, mix: t ? 0.33 : 0 };
      },
      target: () => { const t = getTarget(); return t ? this._v.set(t.x, t.y + 1.0, t.z) : null; },
    });
  }

  fling() { this.release('tk'); this.kick({ fov: 8, dist: 0.5 }); }

  fireball() { this.kick({ fov: 6, dist: 0.5 }); }

  // the superhero landing: the money shot, low and in front, held a beat
  landing() {
    const ch = this.g.player.ch;
    const yaw0 = ch.yaw;
    const side = this.pickSide(Math.random() < 0.5 ? -1 : 1, (sd) => [yaw0 + Math.PI + sd * 0.7, 0.03, 5.6]);
    this.play('landing', {
      in: 0.2, hold: 1.1, out: 1.6, cine: 1, snap: 1.1,
      shot: () => ({ yawAbs: yaw0 + Math.PI + side * 0.7, dist: 5.6, elev: 0.03, fov: 50, side: 0, focusH: 0.95, lead: 0, roll: side * 0.03 }),
    });
    this.kick({ fov: 11, dist: 1.6 });
  }

  adrenaline() {
    this.play('adrenaline', { in: 0.12, hold: 0.5, out: 1.1, cine: 0.6, shot: () => ({ dist: 3.8, fov: 44, elev: 0.06 }) });
  }

  // ---------------- per-frame ----------------

  // where the hero's chest is, and whether someone is fighting them
  _combatTarget() {
    const g = this.g, ch = g.player.ch;
    let best = null, bd = 10;
    for (const b of g.bots) {
      if (!b.ch.alive || b.held) continue;
      if (Math.abs(b.ch.altitude - ch.altitude) > 3) continue;
      const d = Math.hypot(b.ch.pos.x - ch.pos.x, b.ch.pos.z - ch.pos.z);
      // someone coming for you, or anyone close while you're swinging
      const engaged = b.target === 'player' || (d < 6 && g.time - this.lastAttackT < 2.5);
      if (engaged && d < bd) { bd = d; best = b; }
    }
    return best;
  }

  _blend(out, shot, w) {
    if (w <= 0) return;
    for (const k of KEYS) {
      if (k === 'yaw') continue;
      if (shot[k] !== undefined) out[k] = lerp(out[k], shot[k], w);
    }
    if (shot.yawOff !== undefined) out.yaw = lerp(out.yaw, out.yaw + wrap(shot.yawOff - out.yaw), w);
  }

  update(dt, input) {
    const g = this.g, P = g.player, ch = P.ch;
    const s = this.s;
    const t = nowS();

    // ---- the player's own frame (unchanged steering) ----
    const manual = Math.abs(input.look) > 1e-4 || Math.abs(input.pitch) > 1e-4 || input.turn !== 0 || input.recenter;
    const wantsMove = Math.hypot(input.moveX, input.moveZ) > 0.05;
    if (manual || wantsMove) {
      if (this.idleOn) {
        // you were admiring the hero: whatever you do next happens from here
        g.camYaw += s.yaw.x;
        s.yaw.snap(0);
        this.idleOn = false;
        this.idleK = 0;
      }
      this.stillT = 0;
    } else {
      this.stillT += dt;
    }
    if (manual) {
      // the shot lets go of the orbit so the player's look is never fought
      for (const ev of this.events) ev.yawFree = true;
      this.manualT = 0.6;
    }
    this.manualT = Math.max(0, this.manualT - dt);
    g.camYaw -= input.look + input.turn * 2.6 * dt;
    g.camPitch = clamp(g.camPitch + input.pitch, 0.12, 1.1);
    if (input.recenter) {
      const d = wrap(ch.yaw - g.camYaw);
      g.camYaw += d * Math.min(1, dt * 9);
    }
    if (!Number.isFinite(g.camYaw)) g.camYaw = ch.yaw + Math.PI;
    if (!Number.isFinite(g.camPitch)) g.camPitch = 0.42;

    // ---- read the moment ----
    const air = clamp((ch.altitude - 0.6) / 2.5, 0, 1);
    const speed = Math.hypot(ch.vel.x, ch.vel.z);
    const fk = (cur, want, up, down) => cur + (want - cur) * Math.min(1, dt * (want > cur ? up : down));
    this.runK = fk(this.runK, clamp(speed / CONFIG.PLAYER_SPEED, 0, 1), 3, 2);
    this.sprintK = fk(this.sprintK, P.speedUntil > t && speed > 2 ? 1 : 0, 3, 1.6);
    const foe = air < 0.5 ? this._combatTarget() : null;
    this.combatK = fk(this.combatK, foe ? 1 : 0, 2, 0.8);
    const m = P.meteor;
    this.meteorUpK = fk(this.meteorUpK, m && m.phase === 'up' ? 1 : 0, 4, 3);
    this.meteorAimK = fk(this.meteorAimK, m && m.phase !== 'up' ? 1 : 0, 3, 6);
    const busy = this.events.some((e) => e.w > 0.05 && e.key !== 'dropin');
    const canIdle = this.stillT > IDLE_AFTER && !foe && air === 0 && !busy && !P.tk && !m && speed < 0.3;
    if (canIdle && !this.idleOn) {
      this.idleOn = true;
      // swing round to whichever front three-quarter is closer
      this.idleSide = this.pickSide(Math.sign(wrap(this.yawVis - (ch.yaw + Math.PI))) || 1, (sd) => [ch.yaw + Math.PI + sd * 0.78, 0.02, 4.3]);
    } else if (!canIdle && this.idleOn && (foe || busy)) {
      g.camYaw += s.yaw.x; s.yaw.snap(0);   // keep the view; the frame follows it
      this.idleOn = false;
    }
    this.idleK = fk(this.idleK, this.idleOn ? 1 : 0, 0.45, 3);

    // ---- base shot ----
    const userElev = 0.2 + (g.camPitch - 0.42) * 0.8;
    const b = this._b;
    Object.assign(b, EXPLORE);
    b.yaw = 0;
    this._blend(b, RUN, this.runK);
    this._blend(b, SPRINT, this.sprintK);
    this._blend(b, AIR, air);
    this._blend(b, BRAWL, this.combatK * (1 - this.sprintK));
    b.elev += userElev;
    if (this.meteorUpK > 0) this._blend(b, { dist: 11, elev: -0.55, fov: 68, side: 0, focusH: 1.0, lead: 0 }, this.meteorUpK);
    if (this.meteorAimK > 0) this._blend(b, { dist: 8.5, elev: 1.0, fov: 60, side: 0, focusH: 0, lead: 0 }, this.meteorAimK);
    if (this.idleK > 0) {
      // the hero portrait: low, long lens, slowly drifting round the front
      const drift = Math.sin(g.time * 0.11) * 0.28;
      const yawAbs = ch.yaw + Math.PI + this.idleSide * (0.78 + drift);
      const shot = { dist: 4.3, elev: 0.02, side: 0.12, fov: 45, focusH: 1.38, lead: 0, mix: 0 };
      if (this.idleOn) shot.yawOff = wrap(yawAbs - g.camYaw);
      this._blend(b, shot, ease(this.idleK));
    }

    // ---- event shots on top ----
    let subjectPos = foe ? this._v.set(foe.ch.pos.x, foe.ch.altitude + 1.25, foe.ch.pos.z).clone() : null;
    let snap = 1;
    let cine = 0;
    const moving = speed > 1.5;
    for (let i = this.events.length - 1; i >= 0; i--) {
      const ev = this.events[i];
      if (ev.sustain && ev.age > ev.in) {
        if (ev.sustain()) ev.age = ev.in;
        else ev.sustain = null;
      }
      // once you're running again, a shot hands the lens back sooner
      const out = ev.age > ev.in + ev.hold;
      ev.age += dt * (moving && (out || ev.age > ev.in) && !ev.keep ? 2.2 : 1);
      const a = ev.age;
      ev.w = a < ev.in ? ease(a / ev.in) : a < ev.in + ev.hold ? 1 : 1 - ease((a - ev.in - ev.hold) / ev.out);
      if (a >= ev.in + ev.hold + ev.out) { this.events.splice(i, 1); continue; }
    }
    for (const ev of this.events) {
      const shot = ev.shot();
      if (shot.yawAbs !== undefined && !ev.yawFree) shot.yawOff = wrap(shot.yawAbs - g.camYaw);
      this._blend(b, shot, ev.w);
      if (ev.target && (shot.mix ?? 0) > 0) {
        const tp = ev.target();
        if (tp) subjectPos = tp.clone();
      }
      snap = lerp(snap, ev.snap, ev.w);
      cine = Math.max(cine, ev.cine * ev.w);
    }
    this.cinematic = cine;

    // ---- springs ----
    const om = (k) => OMEGA[k] * snap * (k === 'yaw' && this.manualT > 0 ? 2.2 : 1) * (k !== 'fov' && this.idleOn ? 0.6 : 1);
    for (const k of KEYS) {
      let target = b[k];
      if (k === 'yaw') target = s.yaw.x + wrap(target - s.yaw.x);
      s[k].step(target, om(k), dt);
    }
    s.yaw.x = wrap(s.yaw.x);

    this.place(dt, subjectPos, air);
  }

  // ---- death: slow-motion orbit that cranes up and away ----
  updateDeath(dt, deathT) {
    const g = this.g, s = this.s;
    if (this.mode !== 'death') {
      this.mode = 'death';
      this.events.length = 0;
      this.deathYaw = this.yawVis;
      this.idleOn = false;
    }
    const k = ease(deathT / 3);
    const yawAbs = this.deathYaw + deathT * 0.42;
    const b = { dist: lerp(4.2, 11, k), elev: lerp(0.08, 0.62, k), yaw: wrap(yawAbs - g.camYaw), side: 0, fov: lerp(46, 56, k), roll: 0, focusH: 0.7, lead: 0, mix: 0 };
    for (const key of KEYS) {
      let target = b[key];
      if (key === 'yaw') target = s.yaw.x + wrap(target - s.yaw.x);
      s[key].step(target, OMEGA[key] * 0.8, dt);
    }
    this.cinematic = 1;
    this.place(dt, null, 0);
  }

  // turn the spring state into a camera
  place(dt, subjectPos, air) {
    const g = this.g, ch = g.player.ch, s = this.s, cam = this.camera;
    const scale = ch.curScale, sk = this.scaleK;
    const aspect = cam.aspect || 1.6;
    const narrow = Math.max(0, 1.3 - aspect);

    // hero focus: follows fast (a teleport becomes a whip pan, not a cut),
    // except while the drop-in glide pans over from the lobby view
    this.sinceBegin = (this.sinceBegin ?? 9) + dt;
    const fx = ch.pos.x, fy = ch.altitude + s.focusH.x * scale, fz = ch.pos.z;
    const fr = Math.min(1, dt * lerp(0.15, 12, ease(this.sinceBegin / 1.9)));   // eases in from rest
    this.focus.x += (fx - this.focus.x) * fr;
    this.focus.y += (fy - this.focus.y) * Math.min(1, dt * lerp(0.15, 9, ease(this.sinceBegin / 1.9)));
    this.focus.z += (fz - this.focus.z) * fr;
    if (!Number.isFinite(this.focus.x)) this.focus.set(fx, fy, fz);
    // look ahead where the hero is going
    const sp = Math.hypot(ch.vel.x, ch.vel.z);
    const lx = sp > 0.5 ? ch.vel.x / sp : 0, lz = sp > 0.5 ? ch.vel.z / sp : 0;
    this.leadV.x += (lx - this.leadV.x) * Math.min(1, dt * 2.5);
    this.leadV.z += (lz - this.leadV.z) * Math.min(1, dt * 2.5);
    if (subjectPos) {
      if (this.subjectLive) this.subject.lerp(subjectPos, Math.min(1, dt * 6));
      else this.subject.copy(subjectPos);
      this.subjectLive = true;
    } else {
      this.subjectLive = false;
    }
    const mix = clamp(this.subjectLive || s.mix.x > 0.01 ? s.mix.x : 0, 0, 0.6);
    const lead = s.lead.x * sk;
    const look = this.look.set(
      this.focus.x + this.leadV.x * lead,
      this.focus.y,
      this.focus.z + this.leadV.z * lead
    );
    if (mix > 0) look.lerp(this.subject, mix);

    const yaw = this.yawVis;
    this.viewYaw = yaw;
    const elev = clamp(s.elev.x, -0.9, 1.25);
    const dist = Math.max(1.6, s.dist.x) * sk * (1 + narrow * 0.25);
    const dx = Math.sin(yaw) * Math.cos(elev), dy = -Math.sin(elev), dz = Math.cos(yaw) * Math.cos(elev);
    // shoulder offset: frame the hero off-centre (to the left of the lens)
    const rx = -Math.cos(yaw), rz = Math.sin(yaw);
    const side = s.side.x * sk;
    look.x += rx * side; look.z += rz * side;
    let cx = look.x - dx * dist, cy = look.y - dy * dist, cz = look.z - dz * dist;

    // occlusion: march from the hero's head toward the lens and stop short of
    // the first building in the way (pull in fast, ease back out slowly)
    // (during the drop-in the lens is still looking at the lobby view, so the
    // test starts from there and slides over to the hero as the pan completes)
    const wB = 1 - ease(this.sinceBegin / 2.2);
    const hx = lerp(ch.pos.x, this.focus.x, wB), hy = lerp(ch.altitude + 1.7 * scale, this.focus.y, wB), hz = lerp(ch.pos.z, this.focus.z, wB);
    // walls: pull in quickly (never see inside a building) but over a few
    // frames, never in one, so it reads as a dolly rather than a cut
    const steps = 12;
    const wall = (tx, ty, tz) => {
      for (let i = 1; i <= steps; i++) {
        const f = i / steps;
        if (g.world.buildingHeightAt(hx + (tx - hx) * f, hz + (tz - hz) * f) > hy + (ty - hy) * f) return Math.max(0.16, (i - 1.2) / steps);
      }
      return 1;
    };
    let kB = wall(cx, cy, cz);
    // look ahead along the lens's own sweep round the hero, so it starts
    // pulling in before it reaches a wall instead of spending frames inside
    // it (the inside of a building's ink outline is solid black)
    const rx0 = cx - hx, ry0 = cy - hy, rz0 = cz - hz;
    if (this.relPrev && dt > 1e-4 && this.sinceBegin > 2.2) {
      const la = Math.min(0.2 / dt, 14);
      kB = Math.min(kB, wall(cx + (rx0 - this.relPrev.x) * la, cy + (ry0 - this.relPrev.y) * la, cz + (rz0 - this.relPrev.z) * la));
    }
    (this.relPrev || (this.relPrev = new THREE.Vector3())).set(rx0, ry0, rz0);
    // tree canopies, bushes and hedges: drift in front of them more gently
    // (a moment of leaves is fine; a lurch isn't)
    const segLen = Math.hypot(cx - hx, cy - hy, cz - hz) || 1;
    const tp = g.world.occlusionT(hx, hy, hz, cx, cy, cz, 0.8);
    const kS = tp < 1 ? Math.max(0.16, tp - 0.4 / segLen) : 1;
    this.occB = this.occB ?? 1;
    // each pull is also speed-limited in metres per second, so a far lens never
    // jumps a big fraction of a long distance in one frame (gentler still
    // during the drop-in swoop: it may pass through a roof rather than lurch)
    const settle = ease(this.sinceBegin / 2.2);
    const step = (cur, want, rateIn, rateOut, vmax) => {
      const d = (want - cur) * Math.min(1, dt * (want < cur ? rateIn : rateOut));
      const lim = (vmax * dt) / segLen;
      return cur + clamp(d, -lim, lim);
    };
    this.occB = step(this.occB, kB, lerp(2.5, 16, settle), 2.2, lerp(9, 45, settle));
    this.occK = step(this.occK, kS, 9, 1.6, 22);
    const occ = Math.min(this.occB, this.occK);
    cx = hx + (cx - hx) * occ; cy = hy + (cy - hy) * occ; cz = hz + (cz - hz) * occ;
    cy = Math.max(0.38, cy);
    this.pos.set(cx, cy, cz);
    if (!Number.isFinite(cx + cy + cz)) this.pos.set(hx - Math.sin(g.camYaw) * 6, hy + 2, hz - Math.cos(g.camYaw) * 6);

    cam.position.copy(this.pos).add(g.fx.shakeOffset);
    cam.lookAt(look);
    // a living lens: the faintest operator drift, more when things move fast
    const T = g.time;
    const amp = 0.0032 + 0.005 * this.runK + 0.007 * air + 0.008 * this.sprintK;
    cam.rotateY((Math.sin(T * 0.83) + Math.sin(T * 2.11 + 1.3) * 0.45) * amp);
    cam.rotateX((Math.sin(T * 1.07 + 0.4) + Math.sin(T * 2.63) * 0.35) * amp * 0.8);
    // bank with the hero when flying, plus any dutch tilt the shot asks for
    const roll = s.roll.x - ch.bank * 0.16 * air;
    if (Number.isFinite(roll)) cam.rotateZ(roll);

    const fov = clamp(s.fov.x, 30, 100) + narrow * 22;
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }

    // keep the game's old camera fields meaningful (sound falloff, comic words)
    g.camPos.copy(this.pos);
    g.camTarget.copy(look);
  }
}
