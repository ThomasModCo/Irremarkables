// The lobby scene: the hero you're about to play, alone in a studio, and the
// game films them. The city, the other heroes and the coins are all put away
// while the lobby is up: behind the hero is a blue comic-book backdrop (a
// sunburst and print dots, always centred on them) and a floor that dissolves
// into it, so nothing competes with who you're choosing.
//
//  * the hero idles, and every few seconds shows what they do: their power
//    (a flyer lifts off, a pyro pours flame, a shapeshifter folds into a car
//    and back, ...) or a bit of shadow-boxing
//  * a director cuts between slow cinematic shots: low hero angles, a
//    portrait, an orbit, over the shoulder at the city, a crane
//  * changing hero swaps them in a burst of their colour, rising out of a
//    landing, with a quick push-in. It never blocks: flip as fast as you like
//  * DROP IN brings the city back in a flash, with the same hero on the same
//    spot, and the lens glides down onto their shoulder
//
// These are methods of Game (installed onto its prototype by game.js).
import * as THREE from 'three';
import { FXC } from './fx.js';
import { SFX } from './audio.js';
import { Character } from './entities.js';
import { rand, pick, clamp } from './utils.js';
import { C2 } from './powers2.js';
import { LivingProp } from './living.js';

const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (x) => { const k = clamp(x, 0, 1); return k * k * (3 - 2 * k); };

// Shots. az: where the lens sits round the hero, in radians from dead ahead (0
// looks them in the face, PI is behind them); d: distance; h: lens height;
// look: the height it aims at. Each pair is start -> end of a slow move, and
// every shot is also played mirrored.
const SHOTS = [
  { id: 'low', size: 'close', az: [0.62, 0.4], d: [4.1, 3.5], h: [0.35, 0.5], look: [1.42, 1.5], fov: [40, 38], roll: 0.04, dur: [5, 6.5] },
  { id: 'orbit', size: 'mid', az: [-0.5, 0.45], d: [5.3, 4.9], h: [1.45, 1.7], look: [1.2, 1.25], fov: [44, 44], dur: [6, 7.5] },
  { id: 'portrait', size: 'close', az: [0.42, 0.24], d: [2.7, 2.5], h: [1.56, 1.6], look: [1.5, 1.52], fov: [32, 31], dur: [4, 5] },
  { id: 'wide', size: 'wide', az: [0.95, 0.7], d: [9.5, 8.2], h: [2.0, 3.0], look: [1.3, 1.4], fov: [50, 48], dur: [6, 7] },
  { id: 'shoulder', size: 'mid', az: [2.72, 2.5], d: [3.6, 3.2], h: [1.95, 2.0], look: [1.6, 1.7], fov: [42, 42], dur: [5, 6] },
  { id: 'crane', size: 'wide', az: [0.3, -0.2], d: [6.2, 5.6], h: [4.6, 5.8], look: [0.9, 1.0], fov: [46, 44], dur: [5.5, 6.5] },
  { id: 'profile', size: 'close', az: [1.5, 1.28], d: [3.6, 3.3], h: [1.35, 1.4], look: [1.38, 1.42], fov: [35, 35], dur: [4.5, 5.5] },
  { id: 'tilt', size: 'mid', az: [0.2, 0.1], d: [3.6, 3.3], h: [0.28, 0.32], look: [0.85, 1.6], fov: [42, 42], dur: [4.5, 5.5] },
  { id: 'rise', size: 'mid', az: [2.35, 2.8], d: [5.0, 4.4], h: [0.6, 1.0], look: [1.45, 1.5], fov: [46, 46], dur: [5.5, 6.5] },
  // the reveal after a switch: square on, a little low
  { id: 'reveal', size: 'mid', az: [0.36, 0.22], d: [4.6, 4.2], h: [1.0, 1.15], look: [1.3, 1.36], fov: [42, 41], dur: [3.2, 3.8], only: true },
  // room for the powers that need it (a lap, a blink, a car, two copies)
  { id: 'stage', size: 'wide', az: [0.5, 0.3], d: [7.4, 6.8], h: [1.7, 2.1], look: [1.2, 1.25], fov: [48, 47], dur: [4, 5], only: true },
];
const SHOT = Object.fromEntries(SHOTS.map((s) => [s.id, s]));

// ---- what each hero does to show their power (t: seconds into it) ----
const ACTS = {
  flight: {
    dur: 3.7, shot: 'low',
    start(g, M, ch) {
      ch.flying = true;
      SFX.play('whoosh', 0.5);
      g.fx.ring(M.pos.x, M.pos.z, { color: FXC.sky, maxR: 4, dur: 0.5 });
      g.dustRing(M.pos.x, M.pos.z, FXC.sky, FXC.skyDeep, 10, 5);
      g.vfx.takeoff(M.pos.x, M.pos.z);
    },
    tick(g, M, ch, t, dt) {
      ch.altitude = 3.1 * (t < 0.9 ? smooth(t / 0.9) : t > 3.0 ? 1 - smooth((t - 3.0) / 0.7) : 1) + (t > 0.9 && t < 3 ? Math.sin(t * 2.4) * 0.08 : 0);
      if (Math.random() < dt * 16) g.fx.emitDir(M.pos.x + rand(-0.3, 0.3), ch.groundY + ch.altitude + 0.3, M.pos.z + rand(-0.3, 0.3), g._v1.set(0, -1, 0), { count: 1, shape: 'streak', color: FXC.sky, color2: FXC.skyDeep, speed: 5, life: 0.35, size: 1.2, cone: 0.25 });
    },
    end(g, M, ch) { ch.flying = false; ch.altitude = 0; },
  },
  speed: {
    // two laps of a tight circle, back where they started before the dust lands
    dur: 1.9, shot: 'crane',
    start(g, M, ch) {
      SFX.play('whoosh', 0.55);
      g.vfx.speedStart(ch);
      g.fx.ring(M.pos.x, M.pos.z, { color: FXC.speed, maxR: 5, dur: 0.45 });
    },
    tick(g, M, ch, t, dt) {
      const R = 2.2, T = 1.15, fx = Math.sin(M.yaw), fz = Math.cos(M.yaw), rx = fz, rz = -fx;
      if (t < T) {
        const th = smooth(t / T) * Math.PI * 4, c = Math.cos(th), s = Math.sin(th);
        const cx = M.pos.x - rx * R, cz = M.pos.z - rz * R;
        const x = cx + (rx * c + fx * s) * R, z = cz + (rz * c + fz * s) * R;
        const tx = -rx * s + fx * c, tz = -rz * s + fz * c;
        ch.vel.set((x - ch.pos.x) / Math.max(dt, 1e-3), 0, (z - ch.pos.z) / Math.max(dt, 1e-3));
        ch.pos.x = x; ch.pos.z = z; ch.yaw = Math.atan2(tx, tz);
        g.energy.trail('menu-speed', x, ch.groundY + 1.0, z, { color: FXC.speed, width: 0.5, life: 0.5 });
        if (Math.random() < dt * 30) g.fx.emit(x, ch.groundY + 0.3, z, { count: 1, shape: 'puff', color: FXC.dust, color2: FXC.dustDeep, speed: 0.6, life: 0.4, size: 1.1, gravity: 0, drag: 3 });
      } else if (!this.done) {
        this.done = true;
        ch.pos.copy(M.pos); ch.vel.set(0, 0, 0); ch.yaw = M.yaw;
        g.vfx.groundBolts(M.pos.x, M.pos.z, 5, 3.4, FXC.speed, 0.22);
        g.energy.halo(M.pos.x, ch.groundY + 1.1, M.pos.z, { color: FXC.speed, size: 4, dur: 0.25, hdr: 1.8 });
        g.dustRing(M.pos.x, M.pos.z, FXC.dust, FXC.dustDeep, 10, 6);
      }
    },
    end(g, M, ch) { this.done = false; ch.pos.copy(M.pos); ch.vel.set(0, 0, 0); ch.yaw = M.yaw; },
  },
  invisibility: {
    dur: 2.8, shot: 'portrait',
    start(g, M, ch) { SFX.play('invis', 0.5); g.poof(M.pos.x, ch.groundY + 1.2, M.pos.z, FXC.invis, FXC.invisDeep, 10); g.vfx.invisibility(M.pos.x, ch.groundY + 1.2, M.pos.z); },
    tick(g, M, ch, t) { ch.setOpacity(t < 0.35 ? lerp(1, 0.12, t / 0.35) : t > 2.3 ? lerp(0.12, 1, (t - 2.3) / 0.5) : 0.12); },
    end(g, M, ch) { ch.setOpacity(1); },
  },
  telekinesis: {
    // something off the street floats up and turns over in their grip
    dur: 3.4, shot: 'stage',
    start(g, M, ch) {
      ch.cast('telekinesis', true);
      SFX.play('tk', 0.5);
      const m = g.world.makePropMesh(pick(['bin', 'bench', 'hydrant']));
      const a = M.yaw - M.shotSide * 0.75, fx = Math.sin(a), fz = Math.cos(a);          // out in front, on the far side from the lens
      m.position.set(M.pos.x + fx * 2.7, ch.groundY, M.pos.z + fz * 2.7);
      g.scene.add(m);
      this.mesh = m; this.y0 = ch.groundY;
      g.fx.ring(m.position.x, m.position.z, { color: FXC.tk, maxR: 3, dur: 0.5 });
    },
    tick(g, M, ch, t, dt) {
      const m = this.mesh; if (!m) return;
      const k = t < 0.8 ? smooth(t / 0.8) : t > 2.7 ? 1 - smooth((t - 2.7) / 0.6) : 1;
      m.position.y = this.y0 + 2.1 * k + Math.sin(t * 3) * 0.12 * k;
      m.rotation.y += dt * 2.6; m.rotation.x = Math.sin(t * 1.7) * 0.5 * k;
      g.vfx.telekinesis(ch, { x: m.position.x, y: m.position.y - ch.groundY, z: m.position.z }, dt);
      if (Math.random() < dt * 12) g.fx.emit(m.position.x, m.position.y + 0.6, m.position.z, { count: 1, shape: 'spark', color: FXC.tk, color2: FXC.tkDeep, speed: 1.6, life: 0.5, size: 1.2, gravity: 2, jitter: 0.7, spin: 5 });
    },
    end(g, M, ch) {
      ch.stopCast();
      if (this.mesh) { g.poof(this.mesh.position.x, this.mesh.position.y + 0.5, this.mesh.position.z, FXC.tk, FXC.tkDeep, 6); g.scene.remove(this.mesh); this.mesh = null; }
    },
  },
  pyro: {
    dur: 2.0, shot: 'profile',
    start(g, M, ch) { ch.cast('pyro', true); SFX.play('flame', 0.5); },
    tick(g, M, ch, t, dt) {
      if (t > 1.55) { if (!this.off) { this.off = true; ch.stopCast(); } return; }
      const d = g._v1.set(Math.sin(ch.yaw), 0.05, Math.cos(ch.yaw)), y = ch.groundY + 1.3;
      g.vfx.flame(ch, d, dt);
      g.fx.emitDir(ch.pos.x + d.x, y, ch.pos.z + d.z, d, { count: 5, shape: 'flame', color: FXC.fireHot, color2: FXC.fireDeep, speed: 14, life: 0.5, size: 2.5, cone: 0.22, gravity: 3 });
      g.fx.emitDir(ch.pos.x + d.x, y, ch.pos.z + d.z, d, { count: 2, shape: 'flame', color: FXC.white, color2: FXC.fire, speed: 11, life: 0.3, size: 1.7, cone: 0.15 });
      g.atmos.flash(ch.pos.x + d.x * 3, y + 0.3, ch.pos.z + d.z * 3, FXC.fireHot, 14, 0.12, 14);
    },
    end(g, M, ch) { this.off = false; ch.stopCast(); },
  },
  cryo: {
    dur: 1.8, shot: 'crane',
    start(g, M, ch) {
      const x = M.pos.x, z = M.pos.z;
      ch.cast('cryo');
      SFX.play('freeze', 0.5);
      g.fx.ring(x, z, { color: FXC.ice, maxR: 8, dur: 0.8, burst: true });
      g.fx.emit(x, ch.groundY + 0.8, z, { count: 20, shape: 'shard', color: FXC.ice, color2: FXC.iceDeep, speed: 12, life: 0.75, size: 1.25, gravity: -4, spread: 1.3, spin: 8 });
      g.dustRing(x, z, FXC.frost, FXC.frostDeep, 12, 9, 1.4);
      g.vfx.cryo(x, ch.groundY + 1.2, z);
      g.atmos.flash(x, ch.groundY + 1.6, z, FXC.ice, 20, 0.7, 18);
    },
  },
  teleport: {
    // gone, there, and back
    dur: 2.3, shot: 'stage',
    start() { this.step = 0; },
    tick(g, M, ch, t) {
      const y = ch.groundY + 1.2;
      const hop = (x, z) => {
        SFX.play('teleport', 0.5);
        g.poof(ch.pos.x, y, ch.pos.z, FXC.tele, FXC.teleDeep, 9);
        g.vfx.teleport(ch.pos.x, y, ch.pos.z, x, y, z);
        ch.pos.x = x; ch.pos.z = z;
        g.poof(x, y, z, FXC.tele, FXC.teleDeep, 9);
        g.fx.burst(x, y, z, { color: FXC.tele, size: 2.2 });
        g.fx.ring(x, z, { color: FXC.tele, maxR: 4, dur: 0.45 });
        g.atmos.flash(x, y, z, FXC.tele, 16, 0.45, 14);
      };
      if (this.step === 0 && t > 0.3) { this.step = 1; ch.cast('teleport', false, { free: true }); hop(M.pos.x + Math.sin(M.yaw - M.shotSide * 1.25) * 3.4, M.pos.z + Math.cos(M.yaw - M.shotSide * 1.25) * 3.4); }
      if (this.step === 1 && t > 1.3) { this.step = 2; hop(M.pos.x, M.pos.z); }
    },
    end(g, M, ch) { ch.pos.copy(M.pos); },
  },
  xray: {
    // scanning pulses roll out from the eyes
    dur: 2.6, shot: 'portrait',
    start(g, M, ch) {
      ch.cast('xray');
      SFX.play('xray', 0.5);
      g.vfx.xray(M.pos.x, ch.groundY + 1.2, M.pos.z);
      this.n = 0;
    },
    tick(g, M, ch, t) {
      if (this.n < 3 && t > 0.15 + this.n * 0.55) {
        this.n++;
        const y = ch.groundY + 1.62, c = 0xd0ff5c;
        g.energy.dome(M.pos.x, y, M.pos.z, { color: c, radius: 5.5, dur: 0.6 });
        g.energy.halo(M.pos.x + Math.sin(ch.yaw) * 0.2, y, M.pos.z + Math.cos(ch.yaw) * 0.2, { color: c, size: 1.7, dur: 0.3, hdr: 2.2 });
        g.fx.ring(M.pos.x, M.pos.z, { color: c, maxR: 6, dur: 0.6 });
        g.atmos.flash(M.pos.x, y, M.pos.z, c, 12, 0.3, 12);
      }
    },
  },
  shapeshift: {
    // the Road Rage car, standing still: in, a rev on its springs, and back
    dur: 2.9, shot: 'stage',
    start(g, M, ch) {
      const m = g.world.makePropMesh('car', ch.palette?.primary?.getHex?.());
      ch.disguiseAsProp(m); m.rotation.set(0, 0, 0);
      this.mesh = m;
      g.carMorph(ch, m, 0);
      ch.cast('shapeshift', false, { free: true });
      SFX.play('morph', 0.5);
      g.energy.dome(M.pos.x, ch.groundY + 1.1, M.pos.z, { color: FXC.pink, radius: 4, dur: 0.5, implode: true });
    },
    tick(g, M, ch, t, dt) {
      const m = this.mesh; if (!m || ch.propMesh !== m) return;
      const IN = 0.5, OUT0 = 2.3, OUT = 0.5;
      const k = t < IN ? smooth(t / IN) : t > OUT0 ? 1 - smooth((t - OUT0) / OUT) : 1;
      g.carMorph(ch, m, k);
      ch.yaw = M.yaw + (t < IN ? Math.pow(1 - t / IN, 2) : t > OUT0 ? Math.pow(clamp((t - OUT0) / OUT, 0, 1), 2) : 0) * Math.PI * 2;
      if (k < 1) {
        for (let i = 0; i < 2; i++) {
          const a = t * 24 + i * Math.PI, r = 0.5 + 1.9 * (1 - k);
          g.energy.trail('menu-m' + i, M.pos.x + Math.sin(a) * r, ch.groundY + 0.3 + 1.9 * k, M.pos.z + Math.cos(a) * r, { color: i ? 0xffffff : FXC.pink, width: 0.4, life: 0.3 });
        }
      } else {
        // idling: it rocks on its springs when it revs
        const rev = Math.max(0, Math.sin((t - IN) * 5.2));
        m.position.y = rev * 0.06; m.rotation.set(-rev * 0.035, 0, Math.sin(t * 31) * 0.006);
        if (!this.burst) { this.burst = true; g.carBurst(ch, ch.groundY, 0.7, false); }
      }
      if (t > OUT0 && !this.back) { this.back = true; m.rotation.set(0, 0, 0); SFX.play('morph', 0.5); g.fx.ring(M.pos.x, M.pos.z, { color: FXC.pink, maxR: 4, dur: 0.4 }); }
    },
    end(g, M, ch) {
      this.burst = this.back = false;
      if (this.mesh && ch.propMesh === this.mesh) ch.undisguise();
      this.mesh = null;
      if (ch.body) ch.body.scale.setScalar(ch.unitScale);
      ch.yaw = M.yaw;
    },
  },
  duplication: {
    dur: 3.6, shot: 'stage',
    start(g, M, ch) {
      SFX.play('dupe', 0.5);
      this.copies = [-1, 1].map((sd) => {
        const c = new Character(g.scene, { name: '', power: M.power, paletteSeed: ch.paletteSeed });
        c.pos.set(M.pos.x + Math.sin(M.yaw + sd * 1.9) * 1.9, 0, M.pos.z + Math.cos(M.yaw + sd * 1.9) * 1.9);
        c.yaw = M.yaw + sd * 0.25;
        g.poof(c.pos.x, 1.0, c.pos.z, FXC.dupe, FXC.dupeDeep, 8);
        return c;
      });
      g.fx.ring(M.pos.x, M.pos.z, { color: FXC.dupe, maxR: 5, dur: 0.5 });
      g.vfx.duplicate(M.pos.x, ch.groundY + 1.2, M.pos.z, this.copies.map((c) => c.pos));
    },
    tick(g, M, ch, t, dt) {
      if (t > 1.1 && !this.posed) { this.posed = true; for (const c of this.copies) { c.rootScale = 0; c.startAttack(); } }
      for (const c of this.copies || []) c.update(dt, g.time);
    },
    end(g) {
      this.posed = false;
      for (const c of this.copies || []) { g.poof(c.pos.x, 1.0, c.pos.z, FXC.dupe, FXC.dupeDeep, 7); c.dispose(); }
      this.copies = null;
    },
  },
  hypnosis: {
    // the spiral opens under them, and the rings come off the spectacles at you
    dur: 2.7, shot: 'portrait',
    start(g, M, ch) {
      ch.cast('hypnosis', true);
      SFX.play('hypno', 0.5);
      g.spiralDisc(M.pos.x, ch.groundY, M.pos.z, 5.5, 2.6);
      g.energy.halo(M.pos.x, ch.groundY + 1.62, M.pos.z, { color: C2.hyp, size: 3.4, dur: 0.5, hdr: 1.8 });
      g.atmos.flash(M.pos.x, ch.groundY + 1.7, M.pos.z, C2.hyp, 16, 0.6, 14);
      this.n = 0;
    },
    tick(g, M, ch, t) {
      if (t > 2.1) { if (!this.off) { this.off = true; ch.stopCast(); } return; }
      if (t > this.n * 0.13) {
        this.n++;
        const a = ch.yaw + M.shotSide * 0.3, dx = Math.sin(a), dz = Math.cos(a);
        g.sonicRing(M.pos.x + dx * 0.3, ch.groundY + 1.64, M.pos.z + dz * 0.3, dx, 0, dz, { r0: 0.08, r1: 1.1, speed: 5, life: 0.75, color: this.n % 2 ? C2.hyp : 0xffffff });
      }
    },
    end(g, M, ch) { this.off = false; ch.stopCast(); },
  },
  sonic: {
    dur: 2.1, shot: 'profile',
    start(g, M, ch) { ch.cast('sonic', true); this.n = 0; },
    tick(g, M, ch, t) {
      if (t > 1.6) { if (!this.off) { this.off = true; ch.stopCast(); } return; }
      if (t > this.n * 0.075) {
        this.n++;
        const dx = Math.sin(ch.yaw), dz = Math.cos(ch.yaw), y = ch.groundY + 1.56;
        g.sonicRing(M.pos.x + dx * 0.4, y, M.pos.z + dz * 0.4, dx, 0, dz, { r0: 0.2, r1: 1.25, speed: 11, life: 0.62, color: this.n % 3 ? C2.sonic : 0xffffff });
        if (this.n % 5 === 1) { SFX.play('sonic', 0.45); g.atmos.flash(M.pos.x + dx * 3, y, M.pos.z + dz * 3, C2.sonic, 10, 0.16, 12); }
      }
    },
    end(g, M, ch) { this.off = false; ch.stopCast(); },
  },
  chrono: {
    // a clock face across the floor, and the colour drains out of the room for a moment
    dur: 2.7, shot: 'crane',
    start(g, M, ch) {
      ch.cast('chrono');
      SFX.play('timestop', 0.5);
      g.clockFace(M.pos.x, ch.groundY, M.pos.z, ch.yaw, 5.5, 2.0);
      g.energy.dome(M.pos.x, ch.groundY, M.pos.z, { color: C2.chrono, radius: 9, dur: 0.6 });
      g.energy.halo(M.pos.x, ch.groundY + 1.5, M.pos.z, { color: C2.chronoHot, size: 6, dur: 0.5, hdr: 1.9 });
      g.atmos.flash(M.pos.x, ch.groundY + 2, M.pos.z, C2.chrono, 20, 0.7, 18);
    },
    tick(g, M, ch, t) { g.applyTint(0.85 * smooth(t / 0.35) * (1 - smooth((t - 1.8) / 0.7))); },
    end(g) { g.applyTint(0); },
  },
  gravity: {
    // something beside them falls upward, hangs, and is let go
    dur: 3.0, shot: 'stage',
    start(g, M, ch) {
      ch.cast('gravity', true);
      SFX.play('gravUp', 0.5);
      const m = g.world.makePropMesh(pick(['bin', 'bench', 'hydrant']));
      const a = M.yaw - M.shotSide * 0.8, x = M.pos.x + Math.sin(a) * 2.6, z = M.pos.z + Math.cos(a) * 2.6;
      m.position.set(x, ch.groundY, z);
      g.scene.add(m);
      this.mesh = m; this.y0 = ch.groundY; this.vy = 0; this.down = false;
      g.energy.pillar(x, z, { color: C2.grav, height: 6, width: 1.4, dur: 1.0, hdr: 1.5, y: ch.groundY });
      g.fx.ring(x, z, { color: C2.grav, maxR: 3, dur: 0.45 });
      g.energy.embers(x, ch.groundY + 0.3, z, { count: 12, color: C2.gravHot, speed: 3, life: 1.2, size: 0.12, lift: 7, up: 5, spread: 1 });
    },
    tick(g, M, ch, t, dt) {
      const m = this.mesh; if (!m || this.down) return;
      if (t < 1.7) {
        const k = t < 0.9 ? smooth(t / 0.9) : 1;
        m.position.y = this.y0 + 3.3 * k + Math.sin(t * 3) * 0.1 * k;
        m.rotation.x += dt * 1.6; m.rotation.z += dt * 1.1;
      } else {
        if (!this.vy) { this.vy = -1; ch.stopCast(); g.energy.halo(m.position.x, m.position.y, m.position.z, { color: C2.gravHot, size: 2.6, dur: 0.25, hdr: 1.8 }); }
        this.vy -= 36 * dt;
        m.position.y += this.vy * dt;
        if (m.position.y <= this.y0) {
          m.position.y = this.y0; m.rotation.set(0, m.rotation.y, 0); this.down = true;
          g.dustRing(m.position.x, m.position.z, FXC.dust, FXC.dustDeep, 10, 6, 1.6);
          g.fx.ring(m.position.x, m.position.z, { color: C2.grav, maxR: 3.2, dur: 0.4 });
          SFX.play('slam', 0.5);
          g.fx.addShake(0.2);
        }
      }
    },
    end(g, M, ch) {
      ch.stopCast();
      if (this.mesh) { g.poof(this.mesh.position.x, this.mesh.position.y + 0.5, this.mesh.position.z, C2.grav, 0x4a1f9e, 6); g.scene.remove(this.mesh); this.mesh = null; }
    },
  },
  animation: {
    // the hydrant beside them wakes up, stretches its legs, throws a punch, and sits back down
    dur: 4.0, shot: 'stage',
    start(g, M, ch) {
      ch.cast('animation');
      const kind = pick(['hydrant', 'bin', 'mailbox']);
      const lp = new LivingProp(g.world.makePropMesh(kind), kind, g.world.vcMat);
      const a = M.yaw - M.shotSide * 0.75, x = M.pos.x + Math.sin(a) * 2.3, z = M.pos.z + Math.cos(a) * 2.3;
      lp.pos.set(x, ch.groundY, z);
      lp.yaw = M.yaw + M.shotSide * 0.5;
      g.scene.add(lp.root);
      this.lp = lp; this.hit = false;
      SFX.play('wake', 0.6);
      g.energy.bolt(M.pos.x, ch.groundY + 1.4, M.pos.z, x, ch.groundY + 0.7, z, { color: 0x5fe04a, width: 0.24, dur: 0.35, jag: 0.25 });
      g.energy.halo(x, ch.groundY + 0.6, z, { color: 0x5fe04a, size: 2.6, dur: 0.35, hdr: 1.7 });
      g.fx.ring(x, z, { color: 0x5fe04a, maxR: 2.6, dur: 0.4 });
      g.fx.emit(x, ch.groundY + 0.7, z, { count: 8, shape: 'spark', color: 0x5fe04a, color2: 0xffffff, speed: 5, life: 0.5, size: 1.2, spin: 8 });
    },
    tick(g, M, ch, t, dt) {
      const lp = this.lp; if (!lp) return;
      lp.speed = t > 0.9 && t < 2.2 ? 7 : 0;                       // a jog on the spot
      if (t > 2.5 && !this.hit) { this.hit = true; lp.atk = { t: 0, dur: 0.5, arm: 0 }; }
      if (t > 3.3) lp.awake = false;
      lp.pose(dt, g.time);
    },
    end(g) {
      const lp = this.lp;
      if (lp) { g.poof(lp.pos.x, lp.pos.y + 0.6, lp.pos.z, 0x5fe04a, 0x1f8a2e, 6); const m = lp.mesh; lp.dispose(); m.parent?.remove(m); }
      this.lp = null;
    },
  },
  // ---- not powers: a little life between them ----
  pump: { dur: 2.1, start(g, M, ch) { ch.emote(); } },
  spar: {
    dur: 2.2,
    start(g, M, ch) { this.n = 0; ch.rootScale = 0; const mv = ch.startAttack(); this.next = mv.duration * 0.62; },
    tick(g, M, ch, t) { if (this.n < 1 && t > this.next) { this.n++; ch.startAttack({ chain: true }); } },
    end(g, M, ch) { ch.rootScale = 0; },
  },
};

// ---- the studio ----
// The backdrop is drawn in screen space, behind everything: bright blue behind
// the hero, deep at the corners, a slow sunburst, print dots toward the edges.
const BACK_FRAG = /* glsl */`
uniform vec2 uCenter; uniform float uAspect, uTime, uCell;
uniform vec3 uHot, uMid, uDeep;
varying vec2 vUv;
void main() {
  vec2 p = vUv - uCenter; p.x *= uAspect;
  float r = length(p), a = atan(p.y, p.x);
  vec3 col = mix(uMid, uDeep, smoothstep(0.12, 1.0, r));
  col = mix(uHot, col, smoothstep(0.0, 0.46, r));
  float ray = step(0.5, fract((a + uTime * 0.025) / 6.2831853 * 13.0));
  col *= 1.0 + (ray - 0.5) * 0.2 * smoothstep(0.05, 0.4, r);
  vec2 g = mat2(0.866, -0.5, 0.5, 0.866) * gl_FragCoord.xy / uCell;
  float d = length(fract(g) - 0.5);
  float dots = 1.0 - smoothstep(-0.05, 0.05, d - 0.62 * sqrt(clamp((r - 0.3) * 0.9, 0.0, 1.0)));
  col = mix(col, uDeep * 0.55, dots * 0.55);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;
// The floor: a disc under the hero that breaks into dots and is gone before it reaches a horizon.
const FLOOR_FRAG = /* glsl */`
uniform vec3 uC, uNear, uFar; uniform float uCell;
varying vec3 vW;
void main() {
  float r = length(vW.xz - uC.xz);
  vec3 col = mix(uNear, uFar, smoothstep(0.0, 11.0, r));
  col *= 1.0 + 0.22 * (smoothstep(0.07, 0.0, abs(r - 3.0)) + 0.6 * smoothstep(0.05, 0.0, abs(r - 6.2)));
  float I = 1.0 - smoothstep(5.5, 15.0, r);
  vec2 g = mat2(0.866, -0.5, 0.5, 0.866) * gl_FragCoord.xy / uCell;
  float cov = I > 0.985 ? 1.0 : 1.0 - smoothstep(-0.06, 0.06, length(fract(g) - 0.5) - 0.74 * sqrt(I));
  gl_FragColor = vec4(col, cov);
  #include <colorspace_fragment>
}`;

export const menuMethods = {
  initMenu() {
    const lin = (h) => new THREE.Color(h);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }', fragmentShader: BACK_FRAG,
      uniforms: { uCenter: { value: new THREE.Vector2(0.5, 0.5) }, uAspect: { value: 1.6 }, uTime: { value: 0 }, uCell: { value: 9 },
        uHot: { value: lin(0x74bbff) }, uMid: { value: lin(0x2f6fe0) }, uDeep: { value: lin(0x15308c) } },
      depthTest: false, depthWrite: false, fog: false,
    }));
    back.frustumCulled = false; back.renderOrder = -1000;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(17, 48).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }', fragmentShader: FLOOR_FRAG,
      uniforms: { uC: { value: new THREE.Vector3() }, uCell: { value: 9 }, uNear: { value: lin(0x3a72e0) }, uFar: { value: lin(0x1c3d9c) } },
      transparent: true, depthWrite: false, fog: false,
    }));
    floor.frustumCulled = false; floor.renderOrder = -900;
    for (const m of [back, floor]) { m.userData.noOutline = true; m.userData.toonDone = true; m.visible = false; this.scene.add(m); }
    this.studio = { back, floor, on: false };

    this.show = { ch: null, power: null, ready: false, pos: new THREE.Vector3(), yaw: 0, side: 1, act: null, actT: 0, nextAct: 0, lastAct: null,
      shot: null, shotT: 0, shotDur: 5, lastShots: [], push: 0, look: new THREE.Vector3(), alt: 0, staged: false };
  },

  // the studio on: the city, its people and its coins are put away. Off: they're back.
  setStudio(on) {
    const S = this.studio;
    if (S.on === on) return;
    S.on = on;
    S.back.visible = S.floor.visible = on;
    this.world.setShown(!on);
    this.collectibles.root.visible = !on;
    this.atmos.setStudio(on);
    for (const b of this.bots) b.ch.setShown(!on);
    if (on) this.projectiles = [];
  },

  // (re)enter the lobby: lights up on the studio, the hero on their mark
  enterMenu() {
    const M = this.show, W = this.world;
    this.leaveMenu();
    this.setStudio(true);
    M.power = this.ui.power;
    M.pos.set(W.focus.x, 0, W.focus.z);
    M.staged = false;
    M.side = Math.random() < 0.5 ? -1 : 1;
    const so = W.sunOffset;
    M.yaw = (so ? Math.atan2(so.x, so.z) : 0) + M.side * rand(0.35, 0.8);      // three-quarters into the low sun
    const ch = new Character(this.scene, { name: '', isPlayer: true, power: M.power });
    ch.pos.copy(M.pos); ch.yaw = M.yaw; ch.rootScale = 0;
    ch.noFloat = true;                       // lift-offs go straight to the hover (no arms-out float for the camera)
    if (ch.label) ch.label.visible = false;
    M.ch = ch;
    M.ready = true;
    M.act = null; M.lastAct = null;
    M.nextAct = this.time + rand(1.6, 2.4);
    M.lastShots.length = 0;
    this.menuCut('reveal', M.side);
    M.push = 0;
    this.menuStage();
  },

  // The mark is also where the round will start, so once the city has streamed
  // in around it, move it (unseen: the studio moves with it) onto open, level street.
  menuStage() {
    const M = this.show, W = this.world;
    if (M.staged || !W.chunks.size || M.act) return;
    let best = null;
    for (let i = 0; i < 60; i++) {
      const p = W.randomOpenPos(M.pos, 0, 30);
      if (W.groundHeightAt(p.x, p.z) > 0.3) continue;
      let clear = 0;
      for (let a = 0; a < 8; a++) for (const r of [1.5, 3, 5]) { if (W.isBlocked(p.x + Math.sin(a * 0.785) * r, p.z + Math.cos(a * 0.785) * r, 0.8)) break; clear++; }
      if (!best || clear > best.clear) best = { p, clear };
      if (clear >= 24) break;
    }
    if (!best) return;
    M.pos.set(best.p.x, 0, best.p.z);
    M.ch.pos.copy(M.pos);
    M.ch.groundY = W.groundHeightAt(M.pos.x, M.pos.z);
    M.staged = true;
  },

  // the round is starting (or the lobby is being rebuilt): strike the set
  leaveMenu() {
    const M = this.show;
    this.menuActEnd();
    if (M.ch) { M.ch.dispose(); M.ch = null; }
    M.ready = false;
    this.camera.clearViewOffset();
    this.setStudio(false);
  },

  menuActEnd() {
    const M = this.show;
    if (!M.act) return;
    const A = ACTS[M.act];
    M.act = null;
    if (M.ch) { A.end?.(this, M, M.ch); M.ch.stopCast(); M.ch.pos.copy(M.pos); M.ch.yaw = M.yaw; M.ch.vel.set(0, 0, 0); }
  },

  // a new hero walks on: same mark, their colours, a burst, a push-in
  setMenuPower(power, dir = 1) {
    const M = this.show;
    M.power = power;
    if (!M.ready) return;
    this.menuActEnd();
    const ch = M.ch, x = M.pos.x, z = M.pos.z, c = power.color, e = this.energy;
    ch.setPower(power);
    ch.setOpacity(1); ch.flying = false; ch.altitude = 0; ch.rootScale = 0;
    if (ch.label) ch.label.visible = false;
    ch.rise();
    const gy = this.world.groundHeightAt(x, z);
    e.pillar(x, z, { color: c, height: 10, width: 1.7, dur: 0.42, hdr: 1.7, y: gy });
    e.dome(x, gy + 1, z, { color: c, radius: 3.4, dur: 0.36 });
    e.halo(x, gy + 1.2, z, { color: c, size: 4.6, dur: 0.24, hdr: 1.5 });
    e.embers(x, gy + 1, z, { count: 22, color: c, speed: 7, life: 1.3, size: 0.11, lift: 1.4, spread: 1.2 });
    e.impactLines(0.42, { color: c, ink: 0.2 });
    this.fx.ring(x, z, { color: c, maxR: 4.6, dur: 0.4, burst: true });
    this.fx.emit(x, gy + 1, z, { count: 10, shape: 'spark', color: c, color2: FXC.white, speed: 8, life: 0.45, size: 1.3, spin: 7 });
    this.atmos.flash(x, gy + 1.6, z, c, 20, 0.4, 15);
    SFX.play('whoosh', 0.45);
    M.side = dir >= 0 ? 1 : -1;
    this.menuCut('reveal', M.side);
    M.push = 1;
    M.lastAct = null;
    M.nextAct = this.time + 1.25;          // ...and straight into what they can do
  },

  // ---- the director ----
  menuPose(shot, side, k, out) {
    const M = this.show, az = M.yaw + side * lerp(shot.az[0], shot.az[1], k), d = lerp(shot.d[0], shot.d[1], k);
    return out.set(M.pos.x + Math.sin(az) * d, lerp(shot.h[0], shot.h[1], k), M.pos.z + Math.cos(az) * d);
  },
  // cut to a shot (by id, or the next one in a shuffled run that alternates tight and wide)
  menuCut(id = null, side = null) {
    const M = this.show;
    let shot = id ? SHOT[id] : null, sd = side ?? (Math.random() < 0.5 ? -1 : 1);
    if (!shot) {
      const last = M.shot, pool = SHOTS.filter((s) => !s.only && s !== last && !M.lastShots.includes(s.id));
      pool.sort(() => Math.random() - 0.5);
      pool.sort((a, b) => (a.size === last?.size ? 1 : 0) - (b.size === last?.size ? 1 : 0));   // a different size of shot first
      shot = pool[0] || SHOT.reveal;
    }
    M.shot = shot; M.shotSide = sd; M.shotT = 0; M.shotDur = rand(shot.dur[0], shot.dur[1]);
    M.lastShots.push(shot.id); if (M.lastShots.length > 4) M.lastShots.shift();
  },

  // every frame the lobby is up
  updateMenu(dt) {
    const M = this.show;
    if (!M.ready) return;
    this.menuStage();
    const ch = M.ch, t = this.time;

    // ---- what the hero is doing
    if (M.act) {
      const A = ACTS[M.act];
      M.actT += dt;
      A.tick?.call(A, this, M, ch, M.actT, dt);
      if (M.actT >= A.dur) { this.menuActEnd(); M.nextAct = t + rand(3.2, 5.5); }
    } else if (t >= M.nextAct && !ch.anim.over) {
      // their power, then a breather, then their power again
      const id = M.lastAct === M.power.id || !ACTS[M.power.id] ? pick(['pump', 'spar']) : M.power.id;
      const A = ACTS[id];
      M.act = id; M.actT = 0; M.lastAct = id;
      if (A.shot && M.shot?.id !== A.shot) this.menuCut(A.shot, M.shotSide);          // the lens goes where the move can be seen
      A.start?.call(A, this, M, ch);
    }
    ch.update(dt, t);
    this.p2Fx(dt);

    // ---- the lens
    M.shotT += dt;
    if (M.shotT >= M.shotDur && !(M.act && ACTS[M.act].shot)) this.menuCut();
    const shot = M.shot, u = clamp(M.shotT / M.shotDur, 0, 1), k = u * 0.55 + smooth(u) * 0.45;
    const gy = this.world.groundHeightAt(M.pos.x, M.pos.z);
    M.push = Math.max(0, M.push - dt * 2.9);
    const pk = M.push * M.push;
    const p = this.menuPose(shot, M.shotSide, k, this._v2);
    // the push-in after a switch: it starts back and a little round to the side you came from
    p.x += (p.x - M.pos.x) * 0.34 * pk; p.z += (p.z - M.pos.z) * 0.34 * pk;
    M.alt += (ch.altitude - M.alt) * Math.min(1, dt * 5);
    const sway = 0.012;
    this.camPos.set(p.x + Math.sin(t * 0.7) * sway, gy + p.y + M.alt * 0.75 + Math.sin(t * 0.9 + 1) * sway, p.z + Math.cos(t * 0.6) * sway);
    this.camTarget.set(M.pos.x, gy + lerp(shot.look[0], shot.look[1], k) + M.alt * 0.9, M.pos.z);
    const cam = this.camera;
    cam.position.copy(this.camPos);
    cam.lookAt(this.camTarget);
    if (shot.roll) cam.rotateZ(shot.roll * M.shotSide);
    cam.fov = lerp(shot.fov[0], shot.fov[1], k) + 9 * pk;
    // keep the hero clear of the page: up from the deal on a phone, a touch right of the name plate on a desktop
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1, tall = h > w;
    cam.setViewOffset(w, h, tall ? 0 : -w * 0.03, h * (tall ? 0.085 : 0.05), w, h);

    // the studio follows the mark: floor under it, the sunburst behind it on screen
    const S = this.studio, bu = S.back.material.uniforms, fu = S.floor.material.uniforms;
    cam.updateMatrixWorld();
    const sp = this.project(this._v1.copy(this.camTarget));           // (what the shot is aimed at, so it sits behind them in every framing)
    if (sp) bu.uCenter.value.set(sp.x / w, 1 - sp.y / h);
    const cell = Math.max(6, (h * this.renderer.getPixelRatio()) / 84);
    bu.uAspect.value = w / h; bu.uTime.value = t; bu.uCell.value = cell;
    S.floor.position.set(M.pos.x, gy + 0.02, M.pos.z);
    fu.uC.value.set(M.pos.x, 0, M.pos.z); fu.uCell.value = cell;
  },
};
