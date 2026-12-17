// Mixer-driven animator for the hero rig, playing the baked Mixamo clips.
//
//  base layer : idle (ninja / hero per archetype), walk & run (forward and
//               backward), flying — crossfaded by movement state
//  overrides  : attacks (per-archetype clip sets, impact times from the bake),
//               hit reactions, power casts (held or one-shot), deaths, emotes
//  root motion: hips XZ from the clip is returned each frame so the game can
//               move the character (lunging kicks, falls) with collision
import * as THREE from 'three';
import { ANIM } from './animlib.js';
import { MX } from './rig.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const FADE = 0.16;

// The guard: no block clips are baked yet, so the pose is the boxing high guard
// the jab clips start from (fists up at the face), laid over the upper body only
// while the legs keep walking. bone -> how much of the guard it takes.
const GUARD_SRC = [['uppercut_jab', 0], ['jab_cross', 0]];
const GUARD_W = {
  mixamorigSpine: 0.45, mixamorigSpine1: 0.55, mixamorigSpine2: 0.7, mixamorigNeck: 0.5, mixamorigHead: 0.35,
  mixamorigLeftShoulder: 1, mixamorigLeftArm: 1, mixamorigLeftForeArm: 1, mixamorigLeftHand: 1,
  mixamorigRightShoulder: 1, mixamorigRightArm: 1, mixamorigRightForeArm: 1, mixamorigRightHand: 1,
};
let GUARD_POSE = null;   // bone name -> Quaternion (built once, shared)
function guardPose() {
  if (GUARD_POSE !== null) return GUARD_POSE;
  GUARD_POSE = false;
  for (const [name, t] of GUARD_SRC) {
    const clip = ANIM.clips[name];
    if (!clip) continue;
    const pose = {};
    for (const tr of clip.tracks) {
      const bone = tr.name.split('.')[0];
      if (!tr.name.endsWith('.quaternion') || !(bone in GUARD_W)) continue;
      const v = tr.createInterpolant().evaluate(Math.min(t, clip.duration - 1e-3));
      pose[bone] = new THREE.Quaternion(v[0], v[1], v[2], v[3]).normalize();
    }
    GUARD_POSE = pose;
    break;
  }
  return GUARD_POSE;
}
const _q = new THREE.Quaternion(), _ax = new THREE.Vector3(1, 0, 0);
// strides blend in step: a walk that becomes a run picks up on the same foot
const LOCO = new Set(['walking_2', 'fast_run_4', 'walking_backwards', 'running_backward_2']);
const FLY_HIPS_DROP = 11.5;   // the flying clip hovers ~13 units up; keep it near the group origin

export class Animator {
  constructor(mesh, arch, { hipsYOffset = 0 } = {}) {
    this.mesh = mesh;
    this.arch = arch;
    this.mixer = new THREE.AnimationMixer(mesh);
    this.hips = mesh.skeleton.bones.find((b) => b.name === MX.hips);
    this.hipsYOffset = hipsYOffset;
    this.actions = {};
    this.base = null; this.baseName = null;
    this.over = null;         // { action, name, mode, end, hitsFired, rootPrev }
    this.moveIndex = 0;
    this.dead = false;
    this.rootDelta = { x: 0, z: 0 };
    this.flyK = 0;
    this.floatK = 0;      // crucifix float through take-off / touch-down
    this.mixedHipsY = undefined;
    this.bones = mesh.skeleton.bones;
    // the guard layer (see GUARD_POSE)
    this.guardWant = false;
    this.guardK = 0;          // how far up the guard is, 0..1
    this.guardHitK = 0;       // the recoil of a blow taken on the guard
    this.guardBones = this.bones.filter((b) => b.name in GUARD_W);
    this.guardSaved = null;   // the mixer's own values for those bones, last frame
  }

  // up / down: the game decides when (holding the button, a bot reading a swing)
  setGuard(on) { this.guardWant = !!on; }
  // a blow absorbed: the guard rocks back (k ~ 0.5 a jab, 1 a big hit)
  guardHit(k = 1) { this.guardHitK = Math.max(this.guardHitK, k); }

  // alt: a second instance of the same clip, so a move can blend into a fresh
  // run of itself (the same punch twice, a flinch on top of a flinch) instead
  // of snapping back to its first frame
  action(name, alt = false) {
    const key = alt ? name + '~' : name;
    let a = this.actions[key];
    if (!a) {
      const clip = ANIM.clips[name];
      if (!clip) return null;
      a = this.mixer.clipAction(alt ? clip.clone() : clip);
      this.actions[key] = a;
    }
    return a;
  }

  // ---- base layer ----
  setBase(name, timeScale = 1) {
    const a = this.action(name);
    if (!a) return;
    if (this.base !== a) {
      // crossFadeFrom only schedules weights — the new action must be played
      a.reset().setLoop(THREE.LoopRepeat, Infinity);
      a.clampWhenFinished = false;
      a.enabled = true;
      if (this.base && LOCO.has(name) && LOCO.has(this.baseName)) {
        const from = ANIM.duration[this.baseName], to = ANIM.duration[name];
        if (from > 0 && to > 0) a.time = (((this.base.time / from) % 1) + 1) % 1 * to;
      }
      a.play();
      if (this.over) {
        // an override owns the body: park both (disabled, but with full weight so
        // the fadeIn on endOverride has something to ramp — fadeIn multiplies weight)
        a.setEffectiveWeight(1);
        a.enabled = false;
        if (this.base) this.base.enabled = false;
      } else if (this.base) {
        a.setEffectiveWeight(1);
        // hover <-> cruise blends slower so stopping in the air reads as settling
        const fade = (name === 'flying' || name === 'flying_idle') && (this.baseName === 'flying' || this.baseName === 'flying_idle') ? 0.55 : FADE * 1.6;
        a.crossFadeFrom(this.base, fade, false);
      } else {
        a.setEffectiveWeight(1);
      }
      this.base = a; this.baseName = name;
    }
    a.setEffectiveTimeScale(timeScale);
  }

  // ---- overrides (full body, one-shot) ----
  // cancelAt: clip time (s) after which moving may cut the rest of the move short
  startOverride(name, { mode, timeScale = 1, end = 1, loop = false, fade = FADE, cancelAt = Infinity, at = 0 } = {}) {
    let a = this.action(name);
    if (!a) return null;
    if (this.over && this.over.action === a) a = this.action(name, true);   // the same move again: blend into a second copy of it
    if (this.over) this.over.action.fadeOut(fade);
    a.reset();
    if (at) a.time = at;                                                    // join the clip part-way through
    a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    a.clampWhenFinished = true;
    a.enabled = true;
    a.setEffectiveTimeScale(timeScale);
    a.setEffectiveWeight(1);
    a.fadeIn(fade);
    a.play();
    if (this.base) this.base.fadeOut(fade);
    const dur = ANIM.duration[name];
    const rx = ANIM.rootXZ[name];
    const f0 = at ? Math.min(rx.length / 2 - 1, Math.round(at * ANIM.fps)) : 0;
    this.over = { action: a, name, mode, end: end * dur, rootPrev: [rx[f0 * 2], rx[f0 * 2 + 1]], loop, cancelAt };
    return { duration: (end * dur) / timeScale, rawDuration: dur, timeScale };
  }

  endOverride(fade = FADE) {
    if (!this.over) return;
    this.over.action.fadeOut(fade);
    this.over = null;
    if (this.base) {
      // a fully faded-out action disables itself; re-arm it before fading back in
      this.base.enabled = true;
      this.base.paused = false;
      this.base.setEffectiveWeight(1);
      this.base.play();
      this.base.fadeIn(fade);
    }
  }

  // telekinesis victims flail in a looped reaction until dropped / thrown / killed
  startHeld() {
    if (this.dead || (this.over && this.over.mode === 'held')) return;
    const name = ANIM.clips.reaction_2 ? 'reaction_2' : 'reaction';
    this.startOverride(name, { mode: 'held', loop: true, timeScale: 0.7 });
  }
  endHeld() { if (this.over && this.over.mode === 'held') this.endOverride(); }

  get attacking() { return !!this.over && this.over.mode === 'attack'; }
  // the blow has landed: the next attack may start now instead of waiting out
  // the follow-through (this is what makes a combo flow)
  get canChain() { const o = this.over; return !!o && o.mode === 'attack' && o.action.time >= o.cancelAt; }
  get busy() { return !!this.over && (this.over.mode === 'attack' || this.over.mode === 'death' || this.over.mode === 'landing'); }

  nextMove() {
    const list = this.arch.combat.moves;
    const name = list[this.moveIndex % list.length];
    this.moveIndex++;
    return name;
  }

  // chain: this attack follows straight on from another. It blends in a touch
  // longer (two full-body poses) and skips the first beat of its wind-up, so a
  // combo reads as one flowing sequence rather than separate moves.
  startAttack(name, speedMul = 1, { chain = false } = {}) {
    const ts = 1.25 * speedMul;
    const impacts = ANIM.impacts[name] || [];
    const raw = ANIM.duration[name];
    const first = impacts.length ? impacts[0] : raw * 0.5;
    const last = impacts.length ? impacts[impacts.length - 1] : raw * 0.5;
    const end = clamp((last + 0.38) / raw, 0.55, 0.95);
    // planted until the last blow lands, then moving can cut the follow-through
    const info = this.startOverride(name, { mode: 'attack', timeScale: ts, end, fade: chain ? 0.13 : 0.09, cancelAt: Math.min(last + 0.1, end * raw) });
    if (!info) return null;
    const skip = chain ? Math.min(first * 0.3, 0.14) : 0;
    if (skip) this.over.action.time = skip;
    const hits = (impacts.length ? impacts : [raw * 0.5]).map((t) => Math.max(0.03, (t - skip) / ts));
    return { duration: info.duration - skip / ts, hits, hitScale: hits.length > 1 ? 0.6 : 1 };
  }

  // force: the blow staggers them out of their own attack
  hitReaction(force = false) {
    if (this.dead || (this.over && (this.over.mode === 'death' || (this.over.mode === 'attack' && !force)))) return;
    const names = ['reaction', 'reaction_2', 'reaction_3'].filter((n) => ANIM.clips[n]);
    if (!names.length) return;
    const name = names[Math.floor(Math.random() * names.length)];
    this.startOverride(name, { mode: 'hit', timeScale: 1.4, end: 0.55, cancelAt: 0.55 * ANIM.duration[name] * 0.5 });
  }

  // free: a quick buff the player can run out of at once (it only plays when standing)
  startCast(name, hold = false, { free = false } = {}) {
    if (this.dead) return;
    if (hold) this.startOverride(name, { mode: 'cast', loop: true, timeScale: 1 });
    else this.startOverride(name, { mode: 'cast', timeScale: 1.3, end: 0.9, cancelAt: free ? 0 : 0.9 * ANIM.duration[name] * 0.62 });
  }
  stopCast() { if (this.over && this.over.mode === 'cast') this.endOverride(); }

  landing() { this.startOverride('superhero_landing', { mode: 'landing', timeScale: 1.2, end: 0.98, cancelAt: 0.98 * ANIM.duration.superhero_landing * 0.7 }); }
  // up out of the three-point landing pose (the menu's hero reveal)
  rise() { if (ANIM.clips.superhero_landing) this.startOverride('superhero_landing', { mode: 'emote', timeScale: 1.25, end: 0.98, cancelAt: 0, at: 0.52, fade: 0.01 }); }
  emote() { if (!this.busy) this.startOverride('fist_pump', { mode: 'emote', timeScale: 1, end: 0.6, cancelAt: 0 }); }

  // How far a full-body move lets the hero travel by steering. null when only
  // locomotion is playing. Otherwise { scale, cancelable, aim }:
  //   scale       fraction of normal speed still allowed (0 = planted)
  //   cancelable  moving now may cut the rest of the move (see cutShort)
  //   aim         a held channel: the hero may still turn to aim
  moveGate() {
    const o = this.over;
    if (!o) return null;
    return {
      mode: o.mode,
      scale: o.mode === 'hit' ? 0.3 : 0,   // a flinch staggers rather than stops
      cancelable: !o.loop && o.mode !== 'death' && o.action.time >= o.cancelAt,
      aim: o.mode === 'cast' && o.loop,
    };
  }
  cutShort() { if (this.over && !this.over.loop && this.over.mode !== 'death') this.endOverride(0.14); }

  die(kind = 'back') {
    const name = kind === 'forward' ? 'falling_forward_death' : kind === 'fly' ? 'flying_back_death_3' : 'falling_back_death';
    this.dead = true;
    this.startOverride(name, { mode: 'death', timeScale: 1, end: 1, fade: 0.08 });
  }

  // ctx: { speed, backward, flying, time }
  // returns { root: {x, z} } root motion in rig units (character-local, +Z forward)
  update(dt, ctx) {
    // base state
    if (!this.dead) {
      let name, ts = 1;
      if (ctx.flying) {
        // hover upright when slowing to a stop or drifting backward, stretch out prone once moving
        name = (ctx.speed < 1.6 || ctx.backward) && ANIM.clips.flying_idle ? 'flying_idle' : 'flying';
        ts = 1;
      }
      else {
        // walk / run / idle with a little hysteresis, so a speed hovering at a
        // threshold doesn't flip clips back and forth
        const g = this.gait || 0;
        this.gait = ctx.speed > (g === 2 ? 2.6 : 3.4) ? 2 : ctx.speed > (g >= 1 ? 0.3 : 0.6) ? 1 : 0;
        if (this.gait === 2) { name = ctx.backward ? 'running_backward_2' : 'fast_run_4'; ts = clamp(0.6 + ctx.speed / 11, 0.7, 2.4); }
        else if (this.gait === 1) { name = ctx.backward ? 'walking_backwards' : 'walking_2'; ts = clamp(0.5 + ctx.speed / 3.2, 0.6, 1.6); }
        else { name = this.arch.idle || 'idle_4'; ts = 1; }
      }
      if (!ANIM.clips[name]) name = 'idle_4';
      this.setBase(name, ts);
    }

    // override bookkeeping
    this.rootDelta.x = 0; this.rootDelta.z = 0;
    if (this.over) {
      const o = this.over;
      const t = o.action.time;
      // root motion
      const rx = ANIM.rootXZ[o.name];
      if (rx) {
        const fps = ANIM.fps, frames = rx.length / 2;
        const fi = clamp(t * fps, 0, frames - 1);
        const i0 = Math.floor(fi), i1 = Math.min(frames - 1, i0 + 1), k = fi - i0;
        const x = rx[i0 * 2] + (rx[i1 * 2] - rx[i0 * 2]) * k;
        const z = rx[i0 * 2 + 1] + (rx[i1 * 2 + 1] - rx[i0 * 2 + 1]) * k;
        if (o.mode !== 'cast' && o.mode !== 'hit') {
          this.rootDelta.x = x - o.rootPrev[0];
          this.rootDelta.z = z - o.rootPrev[1];
        }
        o.rootPrev[0] = x; o.rootPrev[1] = z;
      }
      // settle back out of a strike a little slower than everything else: the
      // recovery is where a snap reads as robotic
      if (!o.loop && t >= o.end && o.mode !== 'death') this.endOverride(o.mode === 'attack' ? 0.24 : FADE);
    }

    // the mixer skips writing a bone whose blended value did not change since the
    // last frame, so undo last frame's hips fix-up first or it would accumulate
    if (this.hips && this.mixedHipsY !== undefined) this.hips.position.y = this.mixedHipsY;
    // same for the guard: put back what the mixer last wrote before it mixes again
    if (this.guardSaved) {
      this.guardBones.forEach((b, i) => b.quaternion.copy(this.guardSaved[i]));
      this.guardSaved = null;
    }

    this.mixer.update(dt);

    // post-fix hips: proportion offset, flying hover (smoothed, applies across
    // overrides too so mid-air attacks don't pop the body up)
    this.flyK += ((ctx.flying ? 1 : 0) - this.flyK) * Math.min(1, dt * 7);
    if (this.hips) this.mixedHipsY = this.hips.position.y;

    // the guard: up fast (a block has to be there when you press it), down a
    // little slower; any full-body move (a swing, a cast, a fall) owns the arms
    const pose = guardPose();
    const om = this.over?.mode;
    const guardOn = this.guardWant && !this.dead && !ctx.flying && (!om || om === 'hit');
    this.guardK += ((guardOn ? 1 : 0) - this.guardK) * Math.min(1, dt * (guardOn ? 24 : 11));
    this.guardHitK = Math.max(0, this.guardHitK - dt * 4.5);
    if (pose && this.guardK > 0.002) {
      this.guardSaved = this.guardBones.map((b) => b.quaternion.clone());
      const k = this.guardK, kick = Math.sin(Math.min(1, this.guardHitK) * Math.PI * 0.5) * k;
      for (const b of this.guardBones) {
        const q = pose[b.name];
        if (q) b.quaternion.slerp(q, k * GUARD_W[b.name]);
        // the recoil: the torso rocks back and the head snaps a little
        if (kick > 0.001) {
          const r = b.name === 'mixamorigSpine2' ? 0.22 : b.name === 'mixamorigSpine1' ? 0.14 : b.name === 'mixamorigHead' ? 0.2 : 0;
          if (r) b.quaternion.multiply(_q.setFromAxisAngle(_ax, -r * kick));
        }
      }
    }

    // take-off / touch-down: blend the whole body toward the bind pose — arms
    // out, legs together, a clean crucifix float — instead of leaving the feet
    // planted in a ground stance while the ground drops away
    this.floatK += ((ctx.float && !this.over ? 1 : 0) - this.floatK) * Math.min(1, dt * 7);
    if (this.floatK > 0.002) {
      for (const b of this.bones) {
        const r = b.userData.restQuat;
        if (r) b.quaternion.slerp(r, this.floatK);
      }
      if (this.hips) {
        const restY = this.hips.userData.restPos?.y ?? this.hips.position.y;
        this.hips.position.y += (restY - this.hips.position.y) * this.floatK;
      }
    }

    if (this.hips) this.hips.position.y += this.hipsYOffset - FLY_HIPS_DROP * this.flyK * (1 - this.floatK);
    return { root: this.rootDelta };
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mesh);
  }
}
