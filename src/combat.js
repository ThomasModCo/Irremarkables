// Hand-to-hand combat: how a fight flows.
//
//  * Input is buffered: press attack during a swing and the next blow starts
//    the moment this one has landed, so mashing makes a combo, not gaps.
//  * Target assist: each attack picks whoever you're steering at (or, close
//    up, whoever is nearest), turns the hero onto them and slides in to
//    striking distance before the blow lands. The target is held in place
//    for that beat, so blows connect cleanly.
//  * Blows have weight: a few milliseconds of hit-pause, knockback as real
//    motion (not a teleport), and a stagger that knocks the enemy out of
//    their own attack.
//  * Every third connecting blow is a finisher, and each power colours the
//    hero's fighting in a small way.
//  * Bodies fall: anyone killed in the air drops, tumbling, and lands.
//
// These are methods of Game (installed onto its prototype by game.js).
import { CONFIG } from './config.js';
import { FXC, deep } from './fx.js';
import { SFX } from './audio.js';
import { Character } from './entities.js';
import { rand, clamp } from './utils.js';

const now = () => performance.now() / 1000;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const samePlane = (a, b) => Math.abs(a.feetY - b.feetY) <= CONFIG.HIT_Y_RANGE;

export const combatMethods = {
  // a few milliseconds where the world all but stops: the crunch of a blow.
  // Unlike slow motion it ends instantly, so the pace of a fight is untouched.
  hitPause(sec) {
    this.pauseUntil = Math.max(this.pauseUntil || 0, now() + sec);
  },

  playerAttack() {
    if (this.state !== 'playing' || !this.player?.ch.alive) return;
    const P = this.player, ch = P.ch;
    if (P.super) return;                               // mid finishing move
    if (P.stunUntil > this.time) { P.attackBuf = P.stunUntil + 0.3; return; }   // parried: it'll come once you're steady
    if (P.fireballArmed) { if (P.moveDir != null) ch.yaw = P.moveDir; this.launchFireball(); return; }
    // mid-swing: remember the press and chain it when this blow has landed
    if (ch.attacking) { P.attackBuf = this.time + 0.5; return; }
    this.beginPlayerAttack(false);
  },

  // Who an attack should go for: where you're steering if you are, otherwise
  // where you face; anyone right next to you counts from any side.
  assistTarget(ch, wantDir) {
    const P = this.player;
    const dir = wantDir ?? ch.yaw, fx = Math.sin(dir), fz = Math.cos(dir);
    const reach = CONFIG.ASSIST_RANGE * ch.curScale;
    let best = null, bs = 1e9;
    for (const b of this.bots) {
      if (!b.ch.alive || b.held || !samePlane(b.ch, ch) || b.allyUntil > this.time) continue;   // (not the ones you've turned)
      const dx = b.ch.pos.x - ch.pos.x, dz = b.ch.pos.z - ch.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > reach) continue;
      const dot = (dx * fx + dz * fz) / (d || 1);
      if (dot < (d < 2.2 ? -1 : d < 3.5 ? -0.15 : 0.4)) continue;
      let score = d * (1.6 - dot);
      if (b === P.lastTarget && this.time - (P.comboT || -9) < 1.5) score *= 0.6;   // stay on the one you're fighting
      if (b.ch.frozen) score *= 0.8;                                               // a frozen foe is asking to be shattered
      if (score < bs) { bs = score; best = b; }
    }
    return best;
  },

  beginPlayerAttack(chain) {
    const P = this.player, ch = P.ch, t = now();
    if (ch.propMesh) this.revealDisguise(true);   // the "prop" springs to life
    const id = P.powerMain.id;
    if (this.time - (P.comboT || -9) > 1.3) P.combo = 0;
    const fin = P.combo % 3 === 2;                 // the third blow in a row lands hardest
    const target = this.assistTarget(ch, P.moveDir);
    const tempo = (id === 'speed' ? 1.18 : 1) * (P.speedUntil > t ? 1.2 : 1);
    const mv = ch.startAttack({ chain, speed: tempo });
    SFX.whoosh();
    const first = mv.hits[0];
    P.assist = { bot: target, yaw: P.moveDir ?? ch.yaw, until: this.time + first };
    ch.rootScale = target ? 0 : 1;                 // an assisted strike is placed by the assist, not the clip
    if (target) {
      target.pinUntil = this.time + first + 0.12;  // they brace for it rather than stroll out of reach
      const dx = target.ch.pos.x - ch.pos.x, dz = target.ch.pos.z - ch.pos.z, d = Math.hypot(dx, dz) || 1;
      const want = this.strikeDist(ch);
      const behind = id === 'teleport' && this.botGuarding(target);
      if (behind) {
        // a raised guard is no use against a teleporter: they're simply behind it
        const bx = target.ch.pos.x - Math.sin(target.ch.yaw) * want, bz = target.ch.pos.z - Math.cos(target.ch.yaw) * want;
        if (!this.world.isBlocked(bx, bz, 0.6)) {
          this.poof(ch.pos.x, 1.1 + ch.altitude, ch.pos.z, FXC.tele, FXC.teleDeep, 6);
          this.vfx.blink(ch.pos.x, ch.pos.z, bx, bz);
          ch.pos.x = bx; ch.pos.z = bz;
          target.guardUntil = 0;                     // ...and they've lost you
          target.lostUntil = this.time + first + 0.25;
        }
      } else if (id === 'teleport' && d - want > 2) {
        // teleporters don't lunge: they are simply there
        const nx = target.ch.pos.x - (dx / d) * want, nz = target.ch.pos.z - (dz / d) * want;
        if (!this.world.isBlocked(nx, nz, 0.6)) {
          this.poof(ch.pos.x, 1.1 + ch.altitude, ch.pos.z, FXC.tele, FXC.teleDeep, 6);
          this.vfx.blink(ch.pos.x, ch.pos.z, nx, nz);
          ch.pos.x = nx; ch.pos.z = nz;
        }
      } else if (d - want > 1.6) {
        // a visible dash: speed lines off the heels
        this.fx.emitDir(ch.pos.x, 1 + ch.altitude, ch.pos.z, this._v1.set(-dx / d, 0.05, -dz / d),
          { count: 5, shape: 'streak', color: FXC.white, color2: P.powerMain.color, speed: 7, life: 0.25, size: 1.3, cone: 0.25, jitter: 0.4 });
      }
    }
    // flyers rise into their big blow and come down on it
    if (fin && id === 'flight' && !P.flying && ch.altitude < 0.2) P.hop = { t: 0, dur: Math.max(0.3, first + 0.12), h: 1.5 };
    if (fin && id === 'shapeshift') { P.pulseUntil = t + first + 0.25; ch.scaleTarget = Math.max(ch.scaleTarget, 1.32); }
    if (target) this.botReact(target, first, true);   // they see it coming (block.js)
    for (const at of mv.hits) {
      this.pendingHits.push({ at: this.time + at, owner: 'player', damage: mv.damage, range: mv.range * ch.curScale, arc: mv.arc, target, fin, last: at === mv.hits[mv.hits.length - 1] });
    }
    this.cam.attack(target ? Math.atan2(target.ch.pos.x - ch.pos.x, target.ch.pos.z - ch.pos.z) : P.assist.yaw, target || this.victimAhead(ch, mv.range * ch.curScale + 2.5), mv.duration);
  },

  // how far from a target the hero stands to hit it
  strikeDist(ch) { return clamp(ch.combat.range * ch.curScale * 0.6, 1.0, 2.4 * ch.curScale); },

  // every frame of play: chain buffered attacks, steer the assisted strike
  updateMelee(dt) {
    const P = this.player, ch = P.ch;
    if (P.attackBuf > this.time && !P.super && !(P.stunUntil > this.time) && (!ch.attacking || ch.canChain)) {
      const chain = ch.attacking;
      P.attackBuf = 0;
      this.beginPlayerAttack(chain);
    }
    const a = P.assist;
    if (a) {
      if (ch.attacking && this.time < a.until + 0.03) {
        let ty = a.yaw;
        const b = a.bot;
        if (b && b.ch.alive && !b.held) {
          const dx = b.ch.pos.x - ch.pos.x, dz = b.ch.pos.z - ch.pos.z, d = Math.hypot(dx, dz) || 1;
          ty = Math.atan2(dx, dz);
          const gap = d - this.strikeDist(ch);
          const left = Math.max(0.03, a.until - this.time);
          if (gap > 0.04) {
            const step = Math.min(gap, Math.min(CONFIG.LUNGE_SPEED, gap / left) * dt);
            ch.pos.x += (dx / d) * step; ch.pos.z += (dz / d) * step;
          } else if (gap < -0.45) {
            // too close to swing: give half a step of room
            const step = Math.min(-gap - 0.45, 5 * dt);
            ch.pos.x -= (dx / d) * step; ch.pos.z -= (dz / d) * step;
          }
          this.world.resolve(ch.pos, 0.6 * ch.curScale, ch.altitude);
        }
        ch.yaw += wrap(ty - ch.yaw) * Math.min(1, dt * 24);   // a fast turn, not a snap
      } else {
        P.assist = null;
        ch.rootScale = 1;
      }
    }
    // the flyer's rising blow
    if (P.hop) {
      P.hop.t += dt;
      const k = P.hop.t / P.hop.dur;
      if (k >= 1 || P.flying || P.meteor) { if (!P.flying && !P.meteor) ch.altitude = 0; P.hop = null; }
      else ch.altitude = Math.sin(Math.PI * Math.min(1, k * 1.08)) * P.hop.h;
    }
    if (P.pulseUntil && now() > P.pulseUntil) { P.pulseUntil = 0; if (!(P.enlargeUntil > now())) ch.scaleTarget = 1; }
  },

  // send someone sliding (metres per second, decays on its own)
  knock(b, nx, nz, speed) {
    b.kbx = (b.kbx || 0) + nx * speed;
    b.kbz = (b.kbz || 0) + nz * speed;
  },

  // called first thing in a bot's update: knockback motion; returns the factor
  // its own movement is slowed by (braced for a blow, chilled, ...)
  botImpulse(b, dt) {
    const ch = b.ch;
    if (b.kbx || b.kbz) {
      ch.pos.x += b.kbx * dt; ch.pos.z += b.kbz * dt;
      const k = Math.exp(-dt * 7.5);
      b.kbx *= k; b.kbz *= k;
      if (Math.abs(b.kbx) + Math.abs(b.kbz) < 0.25) b.kbx = b.kbz = 0;
      this.world.resolve(ch.pos, 0.55, ch.altitude);
    }
    let slow = 1;
    if (b.pinUntil > this.time) slow *= b.hunter && this.director.phase === 'strike' ? 0.5 : 0.1;
    if (b.chillUntil > now()) slow *= 0.5;
    return slow;
  },

  resolvePlayerHit(h) {
    const P = this.player;
    if (!P?.ch.alive) return;
    const ch = P.ch, t = now();
    const scale = ch.curScale, id = P.powerMain.id;
    const fx = Math.sin(ch.yaw), fz = Math.cos(ch.yaw);
    const reach = h.range + (h.fin && id === 'shapeshift' ? 1.2 : 0);
    const struck = [];

    for (const b of [...this.bots]) {
      if (!b.ch.alive || b.held || b.allyUntil > this.time) continue;
      const dx = b.ch.pos.x - ch.pos.x, dz = b.ch.pos.z - ch.pos.z;
      const d = Math.hypot(dx, dz);
      if (!samePlane(b.ch, ch)) continue;
      // the one you were lined up on is hit if they're anywhere near reach
      const aimed = b === h.target && d < reach + 1.3;
      if (!aimed) {
        if (d > reach + 0.6) continue;
        if (d > 1.2 && (dx * fx + dz * fz) / (d || 1) < h.arc) continue;
      }
      struck.push(b);
      const nx = dx / (d || 1), nz = dz / (d || 1);
      const bx = b.ch.pos.x, by = 1.4 + b.ch.altitude, bz = b.ch.pos.z;

      const ambush = P.ambushUntil > t;   // struck from a prop disguise: one-shot
      const giant = scale > 1.5;
      if (b.ch.frozen) { this.killBot(b, { byPlayer: true, cause: 'shatter' }); continue; }
      if (ambush || giant) { this.knock(b, nx, nz, 9); this.killBot(b, { byPlayer: true }); continue; }

      // their guard (block.js): a blocked blow still counts toward your combo
      const open = b.openUntil > this.time;
      const guard = this.botGuard(b, h);
      if (guard === 'parried') { P.lastTarget = b; return; }
      if (guard === 'blocked') { P.lastTarget = b; continue; }

      let dmg = h.damage * (h.fin ? 1.55 : 1) * (open ? 1.6 : 1);   // a parried or broken foe takes a counter
      if (h.fin && id === 'xray') dmg *= 2;          // x-ray: the finisher finds the weak point
      b.hp -= dmg;
      // the blow knocks them out of whatever they were doing (the hunters who
      // end a round shrug it off, so a round can always end)
      const armored = b.hunter && this.director.phase === 'strike';
      b.ch.hitReaction(!armored);
      if (!armored) {
        for (let i = this.pendingHits.length - 1; i >= 0; i--) if (this.pendingHits[i].bot === b) this.pendingHits.splice(i, 1)[0].cancelled = true;
        b.attackCd = Math.max(b.attackCd, 0.5);
      }
      this.knock(b, nx, nz, ((h.fin ? 8.5 : 3.8) + dmg * 0.03) * (id === 'telekinesis' ? 1.7 : 1) * (armored ? 0.4 : 1));
      this.hitFx(bx, by, bz, h.fin ? 1.5 : 1, true);
      this.meleeFlourish(id, b, bx, by, bz, h);
      SFX.punch();
      if (b.hp <= 0) this.killBot(b, { byPlayer: true });
      else {
        this.bam(bx, by + 0.1, bz, open ? 'counter' : 'hit', h.fin ? 1.25 : 1);
        if (Math.random() < 0.5) { b.target = 'player'; b.aggressive = true; }
      }
      P.lastTarget = b;
    }

    // things on the street break too (a blow that found an enemy stays on the
    // enemy, unless it's the big one, which goes through everything)
    const brokeProp = (!struck.length || h.fin) && this.hitProps?.(ch.pos.x + fx * Math.min(1.6, reach * 0.6), ch.pos.z + fz * Math.min(1.6, reach * 0.6), Math.max(1.5, reach * 0.75), h.damage * (h.fin ? 1.55 : 1), 'melee');

    if (struck.length || brokeProp) {
      this.fx.addShake(h.fin ? 0.3 : 0.14 + h.damage * 0.002);
      this.cam.impact(h.fin ? 1.6 : 1);
      this.atmos.flash(ch.pos.x + fx * 1.6, ch.altitude + 1.5, ch.pos.z + fz * 1.6, h.fin ? P.powerMain.color : 0xfff1c8, h.fin ? 12 : 7, 0.18, 9);
      this.hitPause(h.fin ? 0.075 : h.damage > 70 ? 0.05 : 0.034);
      if (struck.length && h.last) { P.combo = (P.combo || 0) + 1; P.comboT = this.time; }
      if (h.fin && struck.length) this.meleeFinisher(id, struck, h);
    }
    if (P.ambushUntil) P.ambushUntil = 0;
  },

  // each power leaves its mark on an ordinary blow
  meleeFlourish(id, b, x, y, z, h) {
    const k = h.fin ? 2 : 1;
    if (id === 'pyro') {
      this.fx.emit(x, y, z, { count: 5 * k, shape: 'flame', color: FXC.fireHot, color2: FXC.fireDeep, speed: 4, life: 0.4, size: 1.7, gravity: 4 });
      this.energy.embers(x, y, z, { count: 4 * k, color: 0xff9a3a, speed: 3, life: 1, lift: 1.8 });
    } else if (id === 'cryo') {
      this.fx.emit(x, y, z, { count: 4 * k, shape: 'shard', color: FXC.ice, color2: FXC.iceDeep, speed: 6, life: 0.5, size: 1.0, gravity: -8, spin: 8 });
      b.chillUntil = now() + 1.6;                 // numbed: they move at half speed for a moment
    } else if (id === 'speed') {
      this.fx.emit(x, y, z, { count: 4 * k, shape: 'streak', color: FXC.speed, color2: FXC.speedDeep, speed: 8, life: 0.22, size: 1.2, gravity: 0 });
    } else if (id === 'telekinesis') {
      this.fx.emit(x, y, z, { count: 4 * k, shape: 'spark', color: FXC.tk, color2: FXC.tkDeep, speed: 6, life: 0.4, size: 1.2, spin: 6 });
    } else if (id === 'xray' && h.fin) {
      this.energy.halo(x, y, z, { color: 0xd0ff5c, size: 3.4, dur: 0.25, hdr: 2 });
      this.bam(x, y + 0.5, z, 'slam', 0.9);
    } else if (id === 'teleport') {
      this.fx.emit(x, y, z, { count: 3 * k, shape: 'spark', color: FXC.tele, color2: FXC.teleDeep, speed: 5, life: 0.35, size: 1.1 });
    }
  },

  // the third blow of a combo: each power's signature
  meleeFinisher(id, struck, h) {
    const P = this.player, ch = P.ch, t = now();
    const b0 = struck[0], x = b0.ch.pos.x, z = b0.ch.pos.z, y = 1.3 + b0.ch.altitude;
    if (id === 'pyro') {
      // a burst of fire that catches anyone standing close to the blow
      this.energy.halo(x, y, z, { color: FXC.fireHot, size: 5.5, dur: 0.3, hdr: 2 });
      this.energy.scar(x, this.world.groundHeightAt(x, z), z, { kind: 'scorch', size: 3.2, dur: 5, heat: 2, color: 0xff7a20 });
      for (const b of [...this.bots]) {
        if (!b.ch.alive || b.held || struck.includes(b)) continue;
        if (Math.hypot(b.ch.pos.x - x, b.ch.pos.z - z) < 2.8 && samePlane(b.ch, ch)) { b.hp -= 45; if (b.hp <= 0) this.killBot(b, { byPlayer: true, cause: 'fire' }); else b.ch.hitReaction(true); }
      }
    } else if (id === 'cryo') {
      for (const b of struck) if (b.ch.alive) { b.ch.freeze(1.8); b.ch.vel.set(0, 0, 0); }
      this.energy.halo(x, y, z, { color: FXC.ice, size: 4.5, dur: 0.3, hdr: 1.8 });
      this.energy.scar(x, this.world.groundHeightAt(x, z), z, { kind: 'frost', size: 4, dur: 3, heat: 2, color: 0x9fe8ff });
    } else if (id === 'telekinesis') {
      // a shove of force that throws back everyone around you
      this.energy.dome(ch.pos.x, 1.2 + ch.altitude, ch.pos.z, { color: FXC.tk, radius: 3.6, dur: 0.32 });
      for (const b of this.bots) {
        if (!b.ch.alive || b.held || struck.includes(b)) continue;
        const dx = b.ch.pos.x - ch.pos.x, dz = b.ch.pos.z - ch.pos.z, d = Math.hypot(dx, dz);
        if (d < 3.6 && samePlane(b.ch, ch)) { this.knock(b, dx / (d || 1), dz / (d || 1), 9); b.ch.hitReaction(true); }
      }
    } else if (id === 'invisibility') {
      // strike and vanish: whoever was after you loses you for a moment
      P.invisUntil = Math.max(P.invisUntil, t + 0.9);
      this.poof(ch.pos.x, 1.2 + ch.altitude, ch.pos.z, FXC.invis, FXC.invisDeep, 6);
      for (const b of this.bots) if (b.target === 'player' && !(b.hunter && this.director.phase === 'strike')) b.target = null;
    } else if (id === 'duplication') {
      // an echo of you steps out and joins in for a couple of seconds
      const cch = new Character(this.scene, { name: 'YOU', power: P.powerMain, paletteSeed: ch.paletteSeed });
      cch.pos.set(ch.pos.x + rand(-1.4, 1.4), 0, ch.pos.z + rand(-1.4, 1.4));
      this.poof(cch.pos.x, 1.0, cch.pos.z, FXC.dupe, FXC.dupeDeep, 6);
      this.clones.push({ ch: cch, until: t + 2.4, attackCd: 0, target: b0.ch.alive ? b0 : null, repath: 0 });
    } else if (id === 'speed') {
      this.energy.bolt(ch.pos.x, 1.2 + ch.altitude, ch.pos.z, x, y, z, { color: FXC.speed, width: 0.3, dur: 0.2, jag: 0.5 });
    } else if (id === 'flight') {
      this.dustRing(x, z, FXC.dust, FXC.dustDeep, 8, 5);
      this.fx.ring(x, z, { color: FXC.sky, maxR: 3, dur: 0.35 });
    } else if (id === 'teleport') {
      this.energy.dome(x, y, z, { color: FXC.tele, radius: 2.2, dur: 0.25, implode: true });
    } else if (id === 'shapeshift') {
      this.fx.burst(x, y, z, { color: FXC.pink, size: 2.6, dur: 0.2 });
    }
    void deep;
  },

  // ---------------- bodies fall ----------------

  // dir: unit vector the blow came along; a body in the air drops and tumbles
  makeCorpse(ch, nx = 0, nz = 0, push = 0, ttl = 2.8) {
    const air = ch.altitude > 0.3;
    ch.flying = false;
    ch.tumbleRate = air ? rand(3.5, 6.5) * (Math.random() < 0.5 ? -1 : 1) : 0;
    return { ch, ttl, vx: nx * push, vz: nz * push, vy: air ? 2.2 : 0, air, landed: !air };
  },

  // gravity, a slide along the ground, a landing
  stepBody(c, dt) {
    const ch = c.ch;
    let floor = Math.max(0, this.world.buildingHeightAt(ch.pos.x, ch.pos.z) - ch.groundY);   // a roof catches a body too
    if (ch.altitude < floor - 1.2) floor = 0;              // (but one that ended up inside the wall is not lifted onto the roof)
    if (!c.landed) {
      c.vy -= 30 * dt;
      ch.altitude += c.vy * dt;
      if (ch.altitude <= floor) {
        ch.altitude = floor;
        c.landed = true;
        ch.tumbleRate = 0;
        const hard = c.vy < -7;
        this.dustRing(ch.pos.x, ch.pos.z, FXC.dust, FXC.dustDeep, hard ? 10 : 6, hard ? 5 : 3, hard ? 1.6 : 1.2);
        if (hard) {
          this.fx.ring(ch.pos.x, ch.pos.z, { color: FXC.white, maxR: 2.6, dur: 0.35, y: floor + ch.groundY + 0.12 });
          this.sfxAt('slam', ch.pos.x, ch.pos.z);
          if (this.vfx.fromPlayer(ch.pos.x, ch.pos.z) < 14) this.fx.addShake(0.2);
        }
        c.vx *= 0.4; c.vz *= 0.4; c.vy = 0;
      }
    } else if (ch.altitude > floor + 0.05) {
      c.landed = false;                                    // slid off an edge: fall again
    }
    if (c.vx || c.vz) {
      ch.pos.x += c.vx * dt; ch.pos.z += c.vz * dt;
      const k = Math.exp(-dt * (c.landed ? 6 : 0.8));
      c.vx *= k; c.vz *= k;
      if (Math.abs(c.vx) + Math.abs(c.vz) < 0.2) c.vx = c.vz = 0;
      this.world.resolve(ch.pos, 0.5, ch.altitude);
    }
    // once down, the tumble settles flat instead of freezing mid-spin
    if (c.landed && ch.tumble) {
      const rest = Math.round(ch.tumble / (Math.PI * 2)) * Math.PI * 2;
      ch.tumble += (rest - ch.tumble) * Math.min(1, dt * 12);
      if (Math.abs(rest - ch.tumble) < 0.01) ch.tumble = rest;
    }
  },

  updateCorpses(dt) {
    for (let i = this.corpses.length - 1; i >= 0; i--) {
      const c = this.corpses[i];
      if (!c.pin) this.stepBody(c, dt);                    // (pinned: held to a wall by sideways gravity, powers2.js)
      if (c.landed) c.ttl -= dt;                           // the clock only runs once they're down
      c.ch.update(dt, this.time);
      if (c.ttl < 0.6) c.ch.setOpacity(Math.max(0, c.ttl / 0.6));
      if (c.ttl <= 0) { c.ch.dispose(); this.corpses.splice(i, 1); }
    }
  },
};
