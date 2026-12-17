// Blocking and parrying: the second half of hand-to-hand.
//
//   hold BLOCK      the guard comes up: blows from the front are stopped (from
//                   behind they still land), you move at a walk and square
//                   up to whoever is coming at you from in front
//   PARRY           press BLOCK just before a blow lands: the attacker is thrown
//                   off balance and left open, and your next hits on them land
//                   as COUNTERs for extra damage. Mashing doesn't work: after
//                   letting go, a fresh press needs a moment before it can parry
//   GUARD BREAK     the third, heavy blow of a combo smashes through a guard.
//                   Finishers, powers, thrown things and blasts ignore guards
//                   altogether, an invisible attacker can't be blocked, and a
//                   teleporter blinks round behind a raised guard
//
// Bots play by the same rules. They raise a guard when they see a swing coming
// (the tougher ones more often, and some time it so late it's a parry that
// leaves YOU open), keep it up while you press them, and drop it to hit back.
// The hunters who end a round never block, and their blows go through yours,
// so the round still lands on its payout.
//
// These are methods of Game (installed onto its prototype by game.js).
import { CONFIG } from './config.js';
import { FXC } from './fx.js';
import { SFX } from './audio.js';
import { rand } from './utils.js';

const now = () => performance.now() / 1000;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const PARRY = CONFIG.PARRY_WINDOW;   // seconds before the blow lands
const REARM = 0.35;                  // after letting go, how long before a press can parry again
const OPEN = 1.1;                    // a parried bot is wide open this long
const STUN = 0.55;                   // a parried player can't swing or guard this long
const ARC = 0.12;                    // the guard covers ~83 degrees either side of where you face
const GOLD = 0xffd23f;

export const blockMethods = {
  // ---------------- input ----------------
  blockDown() {
    const P = this.player;
    if (this.state !== 'playing' || !P?.ch.alive || P.blockHeld) return;
    P.blockHeld = true;
    P.blockPressT = this.time;
    P.parryOk = this.time >= (P.parryReadyAt || 0);
  },
  blockUp() {
    const P = this.player;
    if (!P || !P.blockHeld) return;
    P.blockHeld = false;
    P.parryReadyAt = this.time + REARM;
  },

  // is the defender facing the point (within the guard's arc)?
  guardFaces(def, x, z) {
    const dx = x - def.pos.x, dz = z - def.pos.z, d = Math.hypot(dx, dz);
    return d < 0.05 || (dx * Math.sin(def.yaw) + dz * Math.cos(def.yaw)) / d > ARC;
  },

  // once per player (kept across visits): a one-line tip the first time something happens
  hint(key, text) {
    if (!this.hints) { try { this.hints = new Set(JSON.parse(localStorage.getItem('irr_hints') || '[]')); } catch { this.hints = new Set(); } }
    if (this.hints.has(key)) return;
    this.hints.add(key);
    try { localStorage.setItem('irr_hints', JSON.stringify([...this.hints])); } catch { /* private mode */ }
    this.ui.announce(text, { dur: 2600 });
  },

  // ---------------- the player's guard (each frame, first thing in updatePlayer) ----------------
  updateBlock(dt) {
    const P = this.player, ch = P.ch, t = this.time;
    // a blow taken on the guard (or a parry) shoves you back a step
    if (P.kbx || P.kbz) {
      ch.pos.x += P.kbx * dt; ch.pos.z += P.kbz * dt;
      const k = Math.exp(-dt * 8);
      P.kbx *= k; P.kbz *= k;
      if (Math.abs(P.kbx) + Math.abs(P.kbz) < 0.2) P.kbx = P.kbz = 0;
    }
    let can = P.blockHeld && t >= (P.stunUntil || 0) && !P.super && !P.tk && !P.meteor && !ch.propMesh && !P.flying && ch.altitude < 0.6;
    if (can && ch.anim.over) {
      // a flinch or the tail of a swing gives way to the guard; a swing that
      // hasn't landed yet, or a combo you've queued, comes first
      const o = ch.anim.over, g = ch.anim.moveGate();
      if (o.mode === 'death' || P.attackBuf > t) can = false;
      else if (o.mode === 'hit' || g?.cancelable) ch.anim.cutShort();
      else can = false;
    }
    if (can && !P.blocking) {
      P.blocking = true;
      this.hint('block', 'TAP BLOCK AS A HIT LANDS TO PARRY');
    } else if (!can && P.blocking) P.blocking = false;
    ch.guard(P.blocking);
  },

  // while guarding: square up to whoever is coming (called after the normal facing code)
  blockFace(dt, moving, mx, mz) {
    const P = this.player, ch = P.ch;
    if (!P.blocking) return;
    let foe = null, best = 1e9;
    const fx = Math.sin(ch.yaw), fz = Math.cos(ch.yaw);
    for (const b of this.bots) {
      if (!b.ch.alive || b.held || Math.abs(b.ch.feetY - ch.feetY) > CONFIG.HIT_Y_RANGE) continue;
      const dx = b.ch.pos.x - ch.pos.x, dz = b.ch.pos.z - ch.pos.z, d = Math.hypot(dx, dz);
      // only someone already in front: the guard doesn't spin you round to
      // meet a blow from behind (getting round a guard is a real tactic)
      if (d > 6.5 || (d > 0.5 && (dx * fx + dz * fz) / d < -0.2)) continue;
      const s = d - (b.target === 'player' ? 2 : 0) - (b.ch.attacking ? 1.5 : 0);
      if (s < best) { best = s; foe = b; }
    }
    if (!foe) return;
    const want = Math.atan2(foe.ch.pos.x - ch.pos.x, foe.ch.pos.z - ch.pos.z);
    ch.yaw += wrap(want - ch.yaw) * Math.min(1, dt * 10);
    // stepping away from them while covering up: the backward walk
    const len = Math.hypot(mx, mz);
    ch.backward = moving && len > 0.05 && (mx * Math.sin(ch.yaw) + mz * Math.cos(ch.yaw)) / len < -0.3;
  },

  // ---------------- a bot's blow on the player ----------------
  // true when the guard stopped it (or turned it into a parry)
  playerGuard(att) {
    const P = this.player, ch = P?.ch;
    if (!P?.blocking || !this.guardFaces(ch, att.ch.pos.x, att.ch.pos.z)) return false;
    const t = this.time, a = att.ch;
    const nx = ch.pos.x - a.pos.x, nz = ch.pos.z - a.pos.z, d = Math.hypot(nx, nz) || 1;
    const cx = ch.pos.x - (nx / d) * 0.55, cy = ch.feetY + 1.35, cz = ch.pos.z - (nz / d) * 0.55;
    // the hunters who end a round come straight through a guard
    if (att.hunter && this.director.phase === 'strike') {
      this.guardFx(cx, cy, cz, 'break', att.power.color);
      P.blocking = false; ch.guard(false);
      P.stunUntil = t + 0.4;
      return false;
    }
    if (P.parryOk && t - P.blockPressT <= PARRY) {
      this.parryBot(att, ch, cx, cy, cz);
      return true;
    }
    ch.blockHit(0.75);
    P.kbx = (P.kbx || 0) + (nx / d) * 3.4; P.kbz = (P.kbz || 0) + (nz / d) * 3.4;
    this.knock(att, -nx / d, -nz / d, 1.6);
    att.attackCd = Math.max(att.attackCd, 0.3) + 0.25;      // it bounced off: they need a moment
    this.guardFx(cx, cy, cz, 'block', att.power.color, true);
    this.hitPause(0.028);
    this.fx.addShake(0.1);
    return true;
  },

  // the player's guard turned a blow: the attacker reels, wide open
  parryBot(att, defCh, cx, cy, cz) {
    const P = this.player, t = this.time;
    defCh.blockHit(1, GOLD);
    att.ch.hitReaction(true);
    for (let i = this.pendingHits.length - 1; i >= 0; i--) if (this.pendingHits[i].bot === att) this.pendingHits.splice(i, 1)[0].cancelled = true;
    att.openUntil = t + OPEN;
    att.guardUntil = 0;
    att.attackCd = Math.max(att.attackCd, OPEN);
    att.pinUntil = t + 0.5;
    const nx = att.ch.pos.x - defCh.pos.x, nz = att.ch.pos.z - defCh.pos.z, d = Math.hypot(nx, nz) || 1;
    this.knock(att, nx / d, nz / d, 4.5);
    P.parries = (P.parries || 0) + 1;
    this.guardFx(cx, cy, cz, 'parry', GOLD, true);
    this.hitPause(0.09);
    this.cam.impact(1.3);
    this.atmos.kickFringe(0.025);
    this.fx.addShake(0.3);
    this.hint('parry', 'PARRIED! HIT BACK FOR A COUNTER');
  },

  // ---------------- the player's blow on a bot ----------------
  botGuarding(b) {
    const t = this.time;
    return b.ch.alive && !b.held && !b.ch.frozen && !b.ch.attacking && !b.ch.flying && b.ch.altitude < 0.6 && t >= (b.guardAt ?? 1e9) && t < (b.guardUntil || 0) && !(b.openUntil > t) && !this.stop && !(b.allyUntil > t);
  },

  // null: the guard had nothing to do with it (the blow lands). Otherwise
  // 'blocked', 'broken' (it lands, and they're open) or 'parried' (you're open)
  botGuard(b, h) {
    const P = this.player, ch = P.ch, t = this.time;
    if (!this.botGuarding(b) || !this.guardFaces(b.ch, ch.pos.x, ch.pos.z)) return null;
    if (P.invisUntil > now()) return null;                // you can't block what you can't see
    const nx = b.ch.pos.x - ch.pos.x, nz = b.ch.pos.z - ch.pos.z, d = Math.hypot(nx, nz) || 1;
    const cx = b.ch.pos.x - (nx / d) * 0.55, cy = b.ch.feetY + 1.35, cz = b.ch.pos.z - (nz / d) * 0.55;
    // (forceParry: a guard you were shown coming, in Foresight: walk into it and it turns you)
    if (b.forceParry || (b.parryRoll && t - b.guardAt <= PARRY + 0.02)) {
      this.parryPlayer(b, cx, cy, cz);
      return 'parried';
    }
    if (h.fin) {
      // the heavy third blow smashes the guard open
      b.guardUntil = 0;
      b.openUntil = t + 0.8;
      b.attackCd = Math.max(b.attackCd, 0.8);
      this.guardFx(cx, cy, cz, 'break', b.power.color, true);
      return 'broken';
    }
    // they hold the guard while you keep pressing
    b.guardUntil = Math.max(b.guardUntil, t + 0.65);
    b.ch.blockHit(0.7);
    this.knock(b, nx / d, nz / d, 2.4);
    this.guardFx(cx, cy, cz, 'block', b.power.color, true);
    this.hint('blocked', 'A 3-HIT COMBO BREAKS A GUARD');
    return 'blocked';
  },

  // a bot timed its guard: the player's swing is turned, and they're open
  parryPlayer(b, cx, cy, cz) {
    const P = this.player, ch = P.ch, t = this.time;
    b.ch.blockHit(1, GOLD);
    for (let i = this.pendingHits.length - 1; i >= 0; i--) if (this.pendingHits[i].owner === 'player') this.pendingHits.splice(i, 1)[0].cancelled = true;
    ch.hitReaction(true);
    P.attackBuf = 0; P.assist = null; ch.rootScale = 1; P.hop = null;
    P.stunUntil = t + STUN;
    P.blocking = false; ch.guard(false);
    const nx = ch.pos.x - b.ch.pos.x, nz = ch.pos.z - b.ch.pos.z, d = Math.hypot(nx, nz) || 1;
    P.kbx = (P.kbx || 0) + (nx / d) * 5; P.kbz = (P.kbz || 0) + (nz / d) * 5;
    // ...and they come straight back at you
    b.guardUntil = 0; b.attackCd = 0; b.target = 'player'; b.aggressive = true;
    this.guardFx(cx, cy, cz, 'parry', GOLD, true);
    this.hitPause(0.07);
    this.cam.impact(1.2);
    this.fx.addShake(0.25);
    this.hint('parried', 'PARRIED! MIX UP YOUR TIMING');
  },

  // ---------------- bots raising a guard ----------------
  // b sees a blow coming that lands in `toHit` seconds. vsPlayer: it's yours
  botReact(b, toHit, vsPlayer = true, from = null) {
    const t = this.time;
    if (!b || !b.ch.alive || b.held || b.ch.frozen || b.ch.attacking || b.openUntil > t || b.lostUntil > t || b.ch.altitude > 1) return;
    if (b.hunter && this.director.phase === 'strike') return;
    if (b.guardUntil > t) { b.guardUntil = Math.max(b.guardUntil, t + toHit + 0.4); return; }
    const sk = b.skill ?? 0.3;
    if (Math.random() > (vsPlayer ? 0.12 + 0.5 * sk : 0.06 + 0.3 * sk)) return;
    // the better they are, the more often they leave it late enough to parry
    const parry = vsPlayer && sk > 0.5 && toHit > 0.12 && Math.random() < (sk - 0.5) * 0.9;
    const react = parry ? Math.max(0.03, toHit - rand(0.05, 0.14)) : Math.min(toHit * 0.6, rand(0.06, 0.2));
    b.guardAt = t + react;
    b.guardUntil = b.guardAt + rand(0.7, 1.3);
    b.parryRoll = parry;
    b.guardFrom = vsPlayer ? 'player' : from;
  },

  // in updateBot: a guarding bot stands its ground and squares up. True when it did.
  botHoldGuard(b, dt) {
    const on = this.botGuarding(b);
    b.ch.guard(on);
    if (!on) return false;
    const ch = b.ch, src = b.guardFrom === 'player' ? this.player?.ch : b.guardFrom?.ch;
    this.botImpulse(b, dt);
    ch.vel.set(0, 0, 0);
    // planted: they turn with you, but not fast enough to stop you circling round
    if (src) ch.yaw += wrap(Math.atan2(src.pos.x - ch.pos.x, src.pos.z - ch.pos.z) - ch.yaw) * Math.min(1, dt * 5);
    return true;
  },

  // a bot's (or a clone's) blow on a bot: true when the guard stopped it
  botBlocksBot(tgt, att) {
    if (!this.botGuarding(tgt) || !this.guardFaces(tgt.ch, att.ch.pos.x, att.ch.pos.z)) return false;
    const nx = tgt.ch.pos.x - att.ch.pos.x, nz = tgt.ch.pos.z - att.ch.pos.z, d = Math.hypot(nx, nz) || 1;
    tgt.ch.blockHit(0.6);
    this.knock(tgt, nx / d, nz / d, 2);
    tgt.guardUntil = Math.max(tgt.guardUntil, this.time + 0.5);
    if (this.vfx.fromPlayer(tgt.ch.pos.x, tgt.ch.pos.z) < 30) this.guardFx(tgt.ch.pos.x - (nx / d) * 0.55, tgt.ch.feetY + 1.35, tgt.ch.pos.z - (nz / d) * 0.55, 'block', tgt.power.color, false);
    return true;
  },

  // ---------------- how it looks and sounds ----------------
  guardFx(x, y, z, kind, color, mine = false) {
    const e = this.energy, fx = this.fx;
    if (kind === 'block') {
      fx.emit(x, y, z, { count: mine ? 9 : 5, shape: 'spark', color: FXC.white, color2: color, speed: 7, life: 0.3, size: 1.1, gravity: -6 });
      e.halo(x, y, z, { color: 0xe8f4ff, size: mine ? 2.4 : 1.8, dur: 0.13, hdr: 1.6 });
      this.bam(x, y + 0.35, z, 'block', mine ? 0.9 : 0.7);
      this.sfxAt('block', x, z, mine);
    } else if (kind === 'parry') {
      fx.burst(x, y, z, { color: GOLD, size: 2.8, dur: 0.22 });
      fx.emit(x, y, z, { count: 16, shape: 'spark', color: GOLD, color2: FXC.white, speed: 10, life: 0.45, size: 1.3, spin: 8 });
      fx.ring(x, z, { color: GOLD, maxR: 3.2, dur: 0.35, y: y - 1.2 });
      e.halo(x, y, z, { color: GOLD, size: 4, dur: 0.24, hdr: 2.2 });
      e.embers(x, y, z, { count: 12, color: GOLD, speed: 6, life: 0.9, size: 0.09, lift: 0.6 });
      if (mine) e.impactLines(0.4, { color: 0xfff0b0, ink: 0.3, at: this.vfx.screen(x, y, z) });
      this.atmos.flash(x, y, z, GOLD, 14, 0.25, 10);
      this.bam(x, y + 0.45, z, 'parry', 1.15);
      this.sfxAt('parry', x, z, mine);
    } else {
      fx.emit(x, y, z, { count: 14, shape: 'shard', color: FXC.white, color2: color, speed: 9, life: 0.55, size: 1.2, gravity: -12, spin: 9 });
      fx.burst(x, y, z, { color: 0xff6b6b, size: 2.4, dur: 0.18 });
      e.halo(x, y, z, { color: 0xffd0d0, size: 3.2, dur: 0.2, hdr: 1.9 });
      this.bam(x, y + 0.45, z, 'guardbreak', 1.1);
      this.sfxAt('guardBreak', x, z, mine);
    }
  },
};
