// VFX recipes: what each moment in the game looks like.
//
// Every effect is built in three layers. The comic shapes (fx.js) are still
// fired by the game where they always were; the recipes here add the other
// two for each event:
//   light      halos, pillars, bolts, embers, a coloured flash on the street
//   aftermath  blast domes, scars burnt or frozen into the ground, drifting
//              embers, and for the biggest hits the comic focus lines and a
//              two-tone impact frame
import * as THREE from 'three';
import { FXC } from './fx.js';
import { rand } from './utils.js';

const WHITE = 0xffffff;

export class VFX {
  constructor(game) {
    this.g = game;
    this.e = game.energy;
    this.acc = {};          // timers for effects that tick at a fixed rate
    this.n = 0;
    this._v = new THREE.Vector3();
    this._uv = new THREE.Vector2();
  }

  gy(x, z) { return this.g.world.groundHeightAt(x, z); }

  // true once every `interval` seconds for a named ticker
  every(key, interval, dt) {
    const t = (this.acc[key] || 0) + dt;
    if (t < interval) { this.acc[key] = t; return false; }
    this.acc[key] = 0;
    return true;
  }

  // distance from the player (the effects are staged for their camera)
  fromPlayer(x, z) {
    const p = this.g.player?.ch.pos;
    return p ? Math.hypot(x - p.x, z - p.z) : 999;
  }

  // where a world point sits on screen (0..1), for focus lines to converge on
  screen(x, y, z) {
    const s = this.g.project(this._v.set(x, y, z));
    if (!s) return null;
    return this._uv.set(s.x / this.g.canvas.clientWidth, 1 - s.y / this.g.canvas.clientHeight);
  }

  // jagged arcs running out along the ground from a point
  groundBolts(x, z, n, len, color, width = 0.3) {
    const y = this.gy(x, z) + 0.18;
    const a0 = rand(0, Math.PI * 2);
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * Math.PI * 2 + rand(-0.3, 0.3), l = len * rand(0.6, 1.1);
      this.e.bolt(x, y, z, x + Math.sin(a) * l, y, z + Math.cos(a) * l, { color, width, dur: rand(0.22, 0.38), jag: 0.4 });
    }
  }

  // ---------------- combat ----------------

  hit(x, y, z, k = 1, mine = false) {
    this.e.halo(x, y, z, { color: 0xfff1c0, size: 2.5 * k, dur: 0.16, hdr: 1.8 });
    this.e.embers(x, y, z, { count: 5 * k, color: 0xffd27a, speed: 7, life: 0.55, size: 0.09, lift: -4, up: 1.5 });
    if (mine) this.e.impactLines(0.34 * k, { ink: 0.6, at: this.screen(x, y, z) });
  }

  kill(x, y, z, color, cause, byPlayer, tint = null) {
    const e = this.e, gy = this.gy(x, z);
    if (cause === 'shatter') {
      e.halo(x, y, z, { color: FXC.ice, size: 5.5, dur: 0.36, hdr: 2 });
      e.dome(x, gy, z, { color: 0xbfefff, radius: 4.4, dur: 0.42 });
      e.embers(x, y, z, { count: 28, color: 0xd8f4ff, speed: 6.5, life: 2.0, size: 0.1, lift: -0.7, up: 2 });
      e.scar(x, gy, z, { kind: 'frost', size: 5.5, dur: 5.5, heat: 3, color: 0x9fe8ff });
    } else if (cause === 'fire') {
      e.halo(x, y, z, { color: FXC.fire, size: 3.8, dur: 0.3, hdr: 1.8 });
      e.embers(x, y, z, { count: 10, color: 0xff9a3a, speed: 3.5, life: 1.7, lift: 2 });
      e.scar(x, gy, z, { kind: 'scorch', size: 2.8, dur: 7, heat: 2.2, color: 0xff7a20 });
    } else if (cause === 'slam') {
      const sc = tint ?? FXC.tk;                    // telekinetic purple unless something else did the slamming
      e.halo(x, y, z, { color: sc, size: 5, dur: 0.32, hdr: 1.8 });
      e.dome(x, gy, z, { color: sc, radius: 3.8, dur: 0.36 });
      e.scar(x, gy, z, { kind: 'crater', size: 4.8, dur: 7, heat: 2, color: sc });
      e.embers(x, y, z, { count: 12, color: sc, speed: 5, life: 1.1, lift: 0.8 });
      this.groundBolts(x, z, 3, 3, sc, 0.22);
    } else if (cause === 'squish') {
      e.halo(x, 0.6 + gy, z, { color: 0xfff1c0, size: 3.2, dur: 0.22, hdr: 1.2 });
      e.scar(x, gy, z, { kind: 'crater', size: 3.4, dur: 6, heat: 0.01, color: 0x000000 });
    } else {
      e.halo(x, y, z, { color, size: 6, dur: 0.34, hdr: 2.2 });
      e.dome(x, y, z, { color, radius: 3, dur: 0.32 });
      e.embers(x, y, z, { count: 12, color, speed: 5.5, life: 1.1, lift: 0.9 });
    }
    if (byPlayer && cause !== 'fire') e.impactLines(0.5, { ink: 0.55, at: this.screen(x, y, z) });
  }

  hurt(x, y, z) {
    this.e.halo(x, y, z, { color: FXC.hurt, size: 2.8, dur: 0.2, hdr: 1.3 });
    this.e.embers(x, y, z, { count: 5, color: 0xff8a9a, speed: 5, life: 0.6, size: 0.09, lift: -3, up: 1 });
    this.e.impactLines(0.3, { color: 0xff9aa8, ink: 0.7 });
  }

  death(x, y, z) {
    const e = this.e, gy = this.gy(x, z);
    e.pillar(x, z, { color: FXC.hurt, height: 26, width: 2.6, dur: 1.7, hdr: 1.7, y: gy });
    e.dome(x, gy, z, { color: FXC.hurt, radius: 7.5, dur: 1.0 });
    e.halo(x, y, z, { color: FXC.hurt, size: 9, dur: 0.7, hdr: 1.5 });
    e.halo(x, y, z, { color: FXC.hurt, size: 7, dur: 1.8, hdr: 1.0, grow: 0.5 });
    e.embers(x, y, z, { count: 46, color: 0xff8a9a, speed: 4, life: 2.8, lift: 2.2, spread: 1.2 });
    e.scar(x, gy, z, { kind: 'crater', size: 6.5, dur: 8, heat: 3.2, color: FXC.hurt });
    e.impactLines(0.85, { color: 0xffb0bb, ink: 0.7 });
    this.g.atmos.impactFrame(0xff8a9a);
  }

  explosion(x, y, z) {
    const e = this.e, gy = this.gy(x, z), d = this.fromPlayer(x, z);
    e.halo(x, y, z, { color: FXC.fireHot, size: 15, dur: 0.55, hdr: 1.9 });
    e.halo(x, y, z, { color: WHITE, size: 6.5, dur: 0.16, hdr: 2.6, grow: 0.6 });
    e.halo(x, y + 0.8, z, { color: FXC.fire, size: 10, dur: 1.25, hdr: 1.3, grow: 0.5 });      // the fireball's afterglow
    e.dome(x, gy, z, { color: FXC.fire, radius: 7.6, dur: 0.5, hdr: 1.7 });
    e.pillar(x, z, { color: FXC.fire, height: 9.5, width: 3.6, dur: 0.5, hdr: 2, y: gy });
    e.embers(x, y, z, { count: 48, color: 0xffa040, speed: 11, life: 2.1, size: 0.13, lift: 1.6, up: 2.5 });
    e.scar(x, gy, z, { kind: 'scorch', size: 9.5, dur: 10, heat: 3.6, color: 0xff7a20 });
    if (d < 20) e.impactLines(0.95 * (1 - d / 24), { color: 0xffe9b0, ink: 0.5, at: this.screen(x, y, z) });
    if (d < 11) this.g.atmos.impactFrame(0xffc27a);
  }

  // ---------------- arriving, switching, pickups ----------------

  dropIn(x, z, color) {
    const e = this.e, gy = this.gy(x, z);
    e.pillar(x, z, { color, height: 48, width: 2.8, dur: 1.4, hdr: 2.2, y: gy });
    e.halo(x, gy + 1.1, z, { color, size: 7.5, dur: 0.6, hdr: 2.2 });
    e.dome(x, gy, z, { color, radius: 5.6, dur: 0.55 });
    e.scar(x, gy, z, { kind: 'crater', size: 4.6, dur: 8, heat: 2.4, color });
    e.embers(x, gy + 1, z, { count: 28, color, speed: 6.5, life: 1.7, lift: 1.4 });
    this.groundBolts(x, z, 5, 4.2, color);
  }

  switchPower(x, z, color) {
    const e = this.e, gy = this.gy(x, z);
    e.pillar(x, z, { color, height: 11, width: 1.7, dur: 0.55, y: gy });
    e.halo(x, gy + 1.3, z, { color, size: 4.6, dur: 0.4, hdr: 1.8 });
    e.dome(x, gy + 1, z, { color, radius: 3.4, dur: 0.4 });
    e.embers(x, gy + 1.2, z, { count: 14, color, speed: 5, life: 1.2, lift: 1.5 });
  }

  token(x, z) {
    // coins come in streams, and the flash sits on your own hero: keep it a
    // small gold wink over the shoulder, not a disc of print dots over the body
    const y = this.gy(x, z) + 2.25;
    this.e.halo(x, y, z, { color: FXC.gold, size: 0.85, dur: 0.18, hdr: 1.4, grow: 0.5 });
    this.e.embers(x, y - 0.6, z, { count: 3, color: FXC.gold, speed: 2.2, life: 0.6, size: 0.07, lift: 1.6 });
  }

  item(x, z, color) {
    const e = this.e, gy = this.gy(x, z);
    e.pillar(x, z, { color, height: 7.5, width: 1.4, dur: 0.5, y: gy });
    e.halo(x, gy + 1.2, z, { color, size: 4.2, dur: 0.4, hdr: 2 });
    e.dome(x, gy + 1, z, { color, radius: 2.7, dur: 0.36 });
    e.embers(x, gy + 1.2, z, { count: 16, color, speed: 4.5, life: 1.3, lift: 1.6 });
  }

  // ---------------- powers ----------------

  takeoff(x, z) {
    const e = this.e, gy = this.gy(x, z);
    e.pillar(x, z, { color: FXC.sky, height: 7.5, width: 1.5, dur: 0.45, y: gy });
    e.halo(x, gy + 0.5, z, { color: FXC.sky, size: 5, dur: 0.4, hdr: 1.6 });
    e.dome(x, gy, z, { color: FXC.sky, radius: 4.2, dur: 0.45 });
    e.embers(x, gy + 0.4, z, { count: 14, color: 0xdff1ff, speed: 4, life: 1.2, size: 0.09, lift: 2.6 });
  }

  // the slipstream behind a flyer
  flying(ch) {
    this.e.trail('fly', ch.pos.x, ch.altitude + 0.45, ch.pos.z, { color: 0x9fd0ff, width: 0.5, life: 0.6 });
  }

  speedStart(ch) {
    const e = this.e, x = ch.pos.x, z = ch.pos.z, y = ch.altitude + 1.2;
    e.halo(x, y, z, { color: FXC.speed, size: 5.2, dur: 0.36, hdr: 2 });
    e.dome(x, y, z, { color: FXC.speed, radius: 3.6, dur: 0.34 });
    e.embers(x, y, z, { count: 16, color: FXC.speed, speed: 8, life: 0.9, size: 0.09, lift: -2.5, up: 1.5 });
    for (let i = 0; i < 5; i++) {
      const a = rand(0, Math.PI * 2), r = rand(1.8, 4.2);
      e.bolt(x, y + rand(-0.3, 0.5), z, x + Math.sin(a) * r, this.gy(x, z) + 0.1, z + Math.cos(a) * r, { color: FXC.speed, width: 0.24, dur: rand(0.2, 0.34), jag: 0.55 });
    }
    e.impactLines(0.5, { color: 0xfff6b0, ink: 0 });
  }

  // every frame while sprinting: twin ribbons, crackle off the heels, speed lines
  speeding(ch, dt, k = 1) {
    const e = this.e, x = ch.pos.x, z = ch.pos.z;
    e.trail('spd', x, ch.altitude + 1.05, z, { color: FXC.speed, width: 0.7, life: 0.3 });
    e.trail('spd2', x, ch.altitude + 0.3, z, { color: FXC.speedDeep, width: 0.4, life: 0.4 });
    e.speedLines(0.42 * k, 0xfff8d0);
    if (this.every('spdBolt', 0.09, dt)) {
      const a = rand(0, Math.PI * 2), r = rand(0.8, 2);
      e.bolt(x, ch.altitude + rand(0.4, 1.3), z, x + Math.sin(a) * r, this.gy(x, z) + 0.08, z + Math.cos(a) * r, { color: FXC.speed, width: 0.16, dur: 0.14, jag: 0.6 });
      e.embers(x, ch.altitude + 0.25, z, { count: 2, color: FXC.speed, speed: 2.5, life: 0.6, size: 0.07, lift: 0.6 });
    }
  }

  invisibility(x, y, z) {
    const e = this.e;
    e.dome(x, y, z, { color: 0xdfe6ff, radius: 3, dur: 0.45, implode: true });
    e.halo(x, y, z, { color: 0xdfe6ff, size: 4.2, dur: 0.36, hdr: 1.1 });
    e.embers(x, y, z, { count: 22, color: 0xdfe6ff, speed: 2.6, life: 1.7, size: 0.08, lift: 1 });
  }

  // every frame the flame pours: the jet lights up, sheds embers, burns the road
  flame(ch, dir, dt) {
    const e = this.e, y = ch.altitude + 1.3;
    const x = ch.pos.x + dir.x * 1.2, z = ch.pos.z + dir.z * 1.2;
    if (this.every('flMuzzle', 0.045, dt)) e.halo(x, y, z, { color: FXC.fireHot, size: rand(2.0, 2.6), dur: 0.13, hdr: 1.9, grow: 0.7 });
    if (this.every('flJet', 0.09, dt)) e.halo(ch.pos.x + dir.x * 4.6, y + 0.3, ch.pos.z + dir.z * 4.6, { color: FXC.fire, size: rand(5, 6.5), dur: 0.2, hdr: 1.3, grow: 0.7 });
    e.embers(ch.pos.x + dir.x * rand(2, 7), y + rand(-0.2, 0.6), ch.pos.z + dir.z * rand(2, 7), { count: 2, color: 0xff9a3a, speed: 5, life: 1.5, lift: 2.3, dir, cone: 0.5 });
    if (this.every('flScorch', 0.33, dt)) {
      const r = rand(3.5, 8), sx = ch.pos.x + dir.x * r + rand(-0.8, 0.8), sz = ch.pos.z + dir.z * r + rand(-0.8, 0.8);
      e.scar(sx, this.gy(sx, sz), sz, { kind: 'scorch', size: rand(2.4, 3.4), dur: 5, heat: 2.2, color: 0xff7a20 });
    }
  }

  cryo(x, y, z) {
    const e = this.e, gy = this.gy(x, z);
    e.dome(x, gy, z, { color: 0xbfefff, radius: 10.6, dur: 0.72, hdr: 1.7 });
    e.dome(x, gy, z, { color: WHITE, radius: 5.2, dur: 0.36, hdr: 1.4 });
    e.halo(x, y, z, { color: 0xe6fbff, size: 9.5, dur: 0.46, hdr: 1.5 });
    e.halo(x, y - 0.4, z, { color: 0xbfefff, size: 12, dur: 1.3, hdr: 0.9, grow: 0.5 });       // cold light hanging in the air
    e.pillar(x, z, { color: 0xbfefff, height: 10, width: 2.5, dur: 0.5, y: gy });
    e.scar(x, gy, z, { kind: 'frost', size: 21, dur: 5.2, heat: 4.5, color: 0x9fe8ff });
    e.embers(x, y, z, { count: 64, color: 0xe2f7ff, speed: 9.5, life: 2.8, size: 0.1, lift: -0.55, up: 3.4, spread: 1.3 });
    e.impactLines(0.8, { color: 0xe6fbff, ink: 0.3 });
    this.g.atmos.impactFrame(0x5fbdf2);
  }

  teleport(ax, ay, az, bx, by, bz) {
    const e = this.e, c = FXC.tele;
    e.bolt(ax, ay, az, bx, by, bz, { color: c, width: 0.6, dur: 0.34, jag: 0.3 });
    e.bolt(ax, ay + 0.3, az, bx, by + 0.3, bz, { color: 0xeafff6, width: 0.26, dur: 0.22, jag: 0.5 });
    e.pillar(ax, az, { color: c, height: 8, width: 1.3, dur: 0.4, y: this.gy(ax, az) });
    e.pillar(bx, bz, { color: c, height: 10.5, width: 1.8, dur: 0.52, hdr: 2, y: this.gy(bx, bz) });
    e.dome(ax, ay, az, { color: c, radius: 2.7, dur: 0.3, implode: true });
    e.dome(bx, by, bz, { color: c, radius: 3.3, dur: 0.4 });
    e.halo(ax, ay, az, { color: c, size: 3.6, dur: 0.28, hdr: 1.4 });
    e.halo(bx, by, bz, { color: c, size: 5.2, dur: 0.38, hdr: 2.2 });
    e.embers(ax, ay, az, { count: 12, color: c, speed: 3, life: 1.2, lift: 1.5 });
    e.embers(bx, by, bz, { count: 16, color: c, speed: 5, life: 1.3, lift: 1.5 });
  }

  // a bot blinking: the same idea, kept small
  blink(ax, az, bx, bz) {
    const e = this.e, c = FXC.tele;
    e.bolt(ax, 1.2, az, bx, 1.2, bz, { color: c, width: 0.34, dur: 0.24, jag: 0.35 });
    e.halo(bx, 1.2, bz, { color: c, size: 3.4, dur: 0.3, hdr: 1.6 });
    e.pillar(bx, bz, { color: c, height: 6, width: 1.1, dur: 0.36, y: this.gy(bx, bz) });
  }

  xray(x, y, z) {
    this.e.dome(x, y, z, { color: 0xd0ff5c, radius: 34, dur: 1.15, hdr: 0.9 });
    this.e.dome(x, y, z, { color: 0xf2ffc4, radius: 14, dur: 0.6, hdr: 0.9 });
    this.e.halo(x, y, z, { color: 0xd0ff5c, size: 5, dur: 0.4, hdr: 1.8 });
  }

  shapeshift(x, y, z) {
    const e = this.e;
    e.halo(x, y, z, { color: FXC.pink, size: 4.2, dur: 0.36, hdr: 1.6 });
    e.dome(x, y, z, { color: FXC.pink, radius: 2.6, dur: 0.36, implode: true });
    e.embers(x, y, z, { count: 18, color: FXC.pink, speed: 3.2, life: 1.3, lift: 1.3 });
  }

  duplicate(x, y, z, clones) {
    const e = this.e;
    e.halo(x, y, z, { color: FXC.dupe, size: 3.6, dur: 0.36, hdr: 1.3 });
    for (const c of clones) {
      e.bolt(x, y, z, c.x, y, c.z, { color: FXC.dupe, width: 0.32, dur: 0.3, jag: 0.5 });
      e.halo(c.x, y, c.z, { color: FXC.dupe, size: 2.8, dur: 0.34, hdr: 1.1 });
      e.embers(c.x, y, c.z, { count: 8, color: FXC.dupe, speed: 3.5, life: 1.1, lift: 1.2 });
    }
  }

  // every frame something is held: a crackling tether, a glow, debris lifting
  telekinesis(ch, pos, dt) {
    const e = this.e, c = FXC.tk;
    const hx = ch.pos.x + Math.sin(ch.yaw) * 0.6, hz = ch.pos.z + Math.cos(ch.yaw) * 0.6, hy = ch.altitude + 1.45;
    if (this.every('tkBolt', 0.07, dt)) e.bolt(hx, hy, hz, pos.x, pos.y + 1.1, pos.z, { color: c, width: 0.24, dur: 0.13, jag: 0.5 });
    if (this.every('tkGlow', 0.1, dt)) {
      e.halo(pos.x, pos.y + 1.1, pos.z, { color: c, size: 3.4, dur: 0.24, hdr: 1.3, grow: 0.8 });
      e.halo(hx, hy, hz, { color: c, size: 1.4, dur: 0.2, hdr: 2, grow: 0.8 });
      e.embers(pos.x, this.gy(pos.x, pos.z) + 0.2, pos.z, { count: 2, color: c, speed: 1.2, life: 1.2, size: 0.09, lift: 3, jitter: 0.9 });
    }
  }

  tkThrow(x, y, z) {
    this.e.dome(x, y, z, { color: FXC.tk, radius: 3.2, dur: 0.3 });
    this.e.halo(x, y, z, { color: FXC.tk, size: 5.2, dur: 0.3, hdr: 2.2 });
    this.e.impactLines(0.45, { color: 0xe6ccff, ink: 0.3 });
  }

  // a flung body or prop leaves a comet tail
  thrown(th, x, y, z) {
    th.vfxKey = th.vfxKey || 'th' + (++this.n);
    this.e.trail(th.vfxKey, x, y + 1, z, { color: FXC.tk, width: 1.0, life: 0.4 });
  }

  slam(x, z) {
    const e = this.e, gy = this.gy(x, z);
    e.dome(x, gy, z, { color: FXC.tk, radius: 4.8, dur: 0.42 });
    e.halo(x, gy + 0.8, z, { color: FXC.tk, size: 6, dur: 0.34, hdr: 2 });
    e.scar(x, gy, z, { kind: 'crater', size: 5.8, dur: 8, heat: 2.2, color: FXC.tk });
    e.embers(x, gy + 0.5, z, { count: 16, color: FXC.tk, speed: 7, life: 1.2, lift: 0.6, up: 2 });
    this.groundBolts(x, z, 4, 3.6, FXC.tk, 0.24);
  }

  fireballLaunch(x, y, z) {
    this.e.halo(x, y, z, { color: FXC.fireHot, size: 5.2, dur: 0.26, hdr: 2.6 });
    this.e.dome(x, y, z, { color: FXC.fire, radius: 2.6, dur: 0.26 });
    this.e.impactLines(0.4, { color: 0xffe2a8, ink: 0.3 });
  }

  // every frame a fireball flies: a burning ribbon, a moving glow, falling sparks
  fireball(pr, dt) {
    const e = this.e, p = pr.pos;
    pr.vfxKey = pr.vfxKey || 'fb' + (++this.n);
    e.trail(pr.vfxKey, p.x, p.y, p.z, { color: FXC.fire, width: 1.35, life: 0.42 });
    pr.vfxT = (pr.vfxT || 0) + dt;
    if (pr.vfxT > 0.045) {
      pr.vfxT = 0;
      e.halo(p.x, p.y, p.z, { color: FXC.fireHot, size: 3.4, dur: 0.13, hdr: 2.4, grow: 0.8 });
      e.embers(p.x, p.y, p.z, { count: 2, color: 0xffa040, speed: 2.5, life: 1.2, lift: 0.9 });
    }
  }

  // ---------------- the superhero landing ----------------

  meteorLaunch(x, z) {
    const e = this.e, gy = this.gy(x, z);
    e.pillar(x, z, { color: FXC.gold, height: 15, width: 1.7, dur: 0.55, hdr: 2, y: gy });
    e.halo(x, gy + 1, z, { color: FXC.gold, size: 5, dur: 0.36, hdr: 2 });
    e.dome(x, gy, z, { color: FXC.gold, radius: 4.2, dur: 0.4 });
    e.embers(x, gy + 0.5, z, { count: 16, color: FXC.gold, speed: 5, life: 1.2, lift: 2.4 });
  }

  // every frame of the climb, the hang and the dive
  meteor(ch, phase, dt) {
    const e = this.e, x = ch.pos.x, z = ch.pos.z, y = ch.altitude + 1;
    if (phase === 'down') {
      e.trail('met', x, y, z, { color: FXC.gold, width: 2.3, life: 0.5 });
      e.trail('met2', x, y + 0.2, z, { color: FXC.fireHot, width: 0.9, life: 0.7 });
      e.speedLines(0.85, 0xfff0c0);
      e.halo(x, y - 0.6, z, { color: FXC.fireHot, size: 4.4, dur: 0.09, hdr: 2.6, grow: 0.9 });
      e.embers(x, y + 0.6, z, { count: 3, color: 0xffc45a, speed: 3, life: 1.3, lift: 1.5 });
    } else {
      e.trail('met', x, y, z, { color: FXC.gold, width: 0.9, life: 0.5 });
      if (phase === 'hang' && this.every('metHang', 0.14, dt)) {
        e.halo(x, y, z, { color: FXC.gold, size: 4.4, dur: 0.3, hdr: 1.8, grow: 0.6 });
        e.embers(x, y, z, { count: 3, color: FXC.gold, speed: 2, life: 0.9, lift: -1.5 });
      }
    }
  }

  landing(x, z) {
    const e = this.e, gy = this.gy(x, z);
    e.pillar(x, z, { color: FXC.gold, height: 32, width: 4.8, dur: 0.8, hdr: 2.0, y: gy });
    e.halo(x, gy + 1, z, { color: FXC.gold, size: 19, dur: 0.62, hdr: 1.8 });
    e.halo(x, gy + 1, z, { color: WHITE, size: 8.5, dur: 0.2, hdr: 2.6, grow: 0.6 });
    e.halo(x, gy + 1.2, z, { color: FXC.gold, size: 12, dur: 1.5, hdr: 1.3, grow: 0.5 });      // afterglow while the dust settles
    e.dome(x, gy, z, { color: FXC.gold, radius: 9.6, dur: 0.62, hdr: 1.9 });
    e.dome(x, gy, z, { color: WHITE, radius: 5.2, dur: 0.3, hdr: 1.5 });
    e.scar(x, gy, z, { kind: 'crater', size: 17.5, dur: 11, heat: 4.6, color: 0xffb23c });
    e.embers(x, gy + 0.6, z, { count: 72, color: 0xffc45a, speed: 12.5, life: 2.5, size: 0.13, lift: 1.4, up: 3.4, spread: 1.3 });
    this.groundBolts(x, z, 9, 7, FXC.gold, 0.36);
    e.impactLines(1, { color: 0xfff0c0, ink: 0.5, at: this.screen(x, gy + 1, z) });
    this.g.atmos.impactFrame(0xffd27a);
  }

  enlarge(x, z) {
    const e = this.e, gy = this.gy(x, z);
    e.pillar(x, z, { color: 0xb6ff7a, height: 9, width: 2.2, dur: 0.6, y: gy });
    e.dome(x, gy, z, { color: 0xb6ff7a, radius: 5, dur: 0.5 });
    e.halo(x, gy + 1.5, z, { color: 0xb6ff7a, size: 6, dur: 0.45, hdr: 1.8 });
  }

  adrenaline(x, y, z) {
    this.e.halo(x, y, z, { color: WHITE, size: 5.5, dur: 0.4, hdr: 2 });
    this.e.dome(x, y, z, { color: WHITE, radius: 3.4, dur: 0.4 });
    this.e.impactLines(0.7, { ink: 0.2 });
  }
}
