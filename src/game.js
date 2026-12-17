import * as THREE from 'three';
import { toonify, toonLights } from './toon.js';
import { onAuthoredHero } from './authored.js';
import { CONFIG } from './config.js';
import { POWERS, counterPowerFor } from './powers.js';
import { World } from './world.js';
import { FX, FXC, deep } from './fx.js';
import { BamText } from './bam.js';
import { Collectibles } from './collectibles.js';
import { Character, setCharacterWorld } from './entities.js';
import { Director } from './rtp.js';
import { Controls } from './controls.js';
import { UI } from './ui.js';
import { SFX } from './audio.js';
import { rand, randInt, pick, clamp, botName, weightedPick, RUNTIME } from './utils.js';
import { Platform } from './rollerz.js';
import { CameraRig } from './camera.js';
import { Atmosphere, POST_WANTED } from './atmos.js';
import { Energy } from './energy.js';
import { VFX } from './vfx.js';
import { PILL_COLORS, POTION_COLORS } from './collectibles.js';
import { combatMethods } from './combat.js';
import { superMethods, SUPERS } from './supers.js';
import { propMethods } from './props.js';
import { menuMethods } from './menu.js';
import { blockMethods } from './block.js';
import { power2Methods } from './powers2.js';
import { livingMethods } from './living.js';

const now = () => performance.now() / 1000;
const TK_COLOR = 0xc07bff;

const finite3 = (v) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

// Blows only connect between characters at the same height: a flyer overhead is
// out of reach of someone on the pavement, and vice versa. The tolerance is
// about one body, so two heroes passing mid-climb can still trade hits.
const samePlane = (a, b) => Math.abs(a.feetY - b.feetY) <= CONFIG.HIT_Y_RANGE;
// straight-line distance between a character's chest and a world point
const chestDist = (ch, p) => Math.hypot(ch.pos.x - p.x, ch.feetY + 1.1 - p.y, ch.pos.z - p.z);

// Camera positions are lerp accumulators: once one holds a NaN it keeps it for
// the rest of the session and the scene renders black. Snap rather than blend
// whenever either side goes bad, so a single glitched frame can't stick.
function safeLerp(v, target, k) {
  if (!finite3(target)) return;
  if (!finite3(v)) { v.copy(target); return; }
  v.lerp(target, k);
}

// comic-book impact words per hit kind
const BAM_WORDS = {
  hit: ['POW!', 'WHAM!', 'SMACK!', 'BIFF!', 'THWACK!', 'BONK!', 'WHACK!', 'BAM!'],
  kill: ['KAPOW!', 'CRUNCH!', 'BLAM!', 'KRAK!', 'WHAMMO!', 'KA-BLAM!'],
  fire: ['FWOOSH!', 'KABOOM!', 'BLAZE!'],
  shatter: ['CRACK!', 'SHATTER!', 'KRISH!'],
  slam: ['SLAM!', 'CRASH!', 'WHUMP!'],
  hurt: ['OOF!', 'OUCH!', 'UGH!', 'ARGH!'],
  boom: ['BOOM!', 'KABOOM!', 'KRAKOOM!'],
  squish: ['SQUISH!', 'SPLAT!', 'CRUNCH!'],
  block: ['BLOCK!', 'CLANK!', 'THUNK!'],
  parry: ['PARRY!', 'DENIED!'],
  guardbreak: ['GUARD BREAK!', 'CRACK!'],
  counter: ['COUNTER!'],
  turned: ['TURNED!', 'MINE!', 'OBEY!'],
  dazed: ['DAZED!', 'REELING!', 'EEEEE!'],
  flip: ['WHOOP!', 'UP!', 'FLIP!'],
  open: ['OPEN!', 'NOW!'],
  wake: ['BOING!', 'POP!', 'SPROING!'],
};
const BAM_STYLE = {
  hit: { size: 1 },
  kill: { size: 1.35 },
  fire: { size: 1.45 },
  shatter: { size: 1.25 },
  slam: { size: 1.35 },
  hurt: { size: 0.9 },
  boom: { size: 1.7 },
  squish: { size: 1.25 },
  block: { size: 0.85, color: '#8ecbff' },
  parry: { size: 1.3, color: '#ffe45c' },
  guardbreak: { size: 1.25, color: '#ff6b6b' },
  counter: { size: 1.2, color: '#ffb347' },
  turned: { size: 1.1, color: '#f08cff' },
  dazed: { size: 1.05, color: '#ff8f9a' },
  flip: { size: 1.1, color: '#b98cff' },
  open: { size: 1.2, color: '#ffe45c' },
  wake: { size: 1.1, color: '#8df07a' },
};

// powers whose cast is a quick gesture you can run straight out of
const QUICK_CASTS = new Set(['flight', 'speed', 'invisibility', 'teleport', 'xray', 'shapeshift']);

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    // when the cinematic post chain draws the frame it anti-aliases in its own
    // render target, so the canvas doesn't pay for a second multisampled buffer
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !POST_WANTED, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    // real-time sun shadows on desktop; mobile keeps cheap blob shadows only
    RUNTIME.shadows = window.matchMedia('(pointer: fine)').matches && !('ontouchstart' in window);
    if (RUNTIME.shadows) {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }

    this.scene = new THREE.Scene();
    // far plane just past the fog end (~146 m): nothing beyond it is visible anyway
    this.camera = new THREE.PerspectiveCamera(56, 1, 0.1, 200);
    this.baseFov = 56;

    this.world = new World(this.scene);
    toonLights(this.world, this.renderer);
    // streamed hero models: swap anyone already wearing that look
    onAuthoredHero((suit) => {
      const all = [this.player?.ch, this.show?.ch, ...this.bots.map((b) => b.ch)].filter(Boolean);
      for (const ch of all) if (ch.arch && ch.arch.suit === suit && ch.alive !== false) ch.refreshLook();
    });
    setCharacterWorld(this.world);
    this.fx = new FX(this.scene, this.renderer);
    // golden-hour light, sky, air and lens; and the camera that looks through them
    this.atmos = new Atmosphere({ scene: this.scene, renderer: this.renderer, camera: this.camera, world: this.world, fx: this.fx, touch: !RUNTIME.shadows });
    this.cam = new CameraRig(this, this.camera);
    // the hyper-real layer of the effects (light, blast waves, scars) and the
    // recipes that stage each moment with it
    this.energy = new Energy(this.scene, this.renderer, this.camera);
    this.vfx = new VFX(this);
    this.bams = new BamText(this.scene);
    this.collectibles = new Collectibles(this.scene, this.world);
    // the Rollerz platform: balance, stakes, and every round's payout
    this.platform = new Platform();
    this.ui = new UI(this.platform);
    this.controls = new Controls(canvas);
    this.director = new Director();

    this.state = 'menu';
    this.timescale = 1;
    this.slowmoUntil = 0;
    this.pauseUntil = 0;      // hit-pause (real seconds), see combat.js
    this.time = 0;

    this.shownTotal = 0;      // the total the HUD shows (whole minor units)
    this.roundStarting = false;

    this.bots = [];
    this.clones = [];
    this.thrown = [];          // telekinetically flung bodies & props
    this.pendingHits = [];     // scheduled melee impacts (land on the animation's hit frame)
    this.corpses = [];         // fallen heroes playing out their death clip before vanishing
    this.spires = [];          // standing ice from the Glacier finisher (supers.js)
    this.pendingRespawns = [];
    this.player = null;
    this.hunters = [];        // bots quietly assigned to end the round
    this.strikeT = 0;         // seconds since the strike began (drives escalation)
    this.hunterRefill = 0;
    this.hunterFireCd = 0;

    // camera state
    this.camYaw = 0;
    this.camPitch = 0.42;
    this.camPos = new THREE.Vector3(0, 30, 40);
    this.camTarget = new THREE.Vector3();
    this.attractBot = null;
    this.attractTimer = 0;
    this.deathT = 0;

    this.lbTimer = 0;

    this._v1 = new THREE.Vector3();
    this._v2 = new THREE.Vector3();

    this.initProps();
    this.initPowers2();
    this.initLiving();
    this.initMenu();
    this.collectibles.respawnAll();
    for (let i = 0; i < CONFIG.BOT_COUNT; i++) this.spawnBot({ initial: true });

    this.ui.onPlay = (power, bet) => this.startRound(power, bet);
    this.ui.onPowerChange = (power, dir) => this.setMenuPower(power, dir);
    this.ui.onResultsDone = () => this.backToMenu();
    this.ui.onSwitchOpen = () => this.openSwitch();
    this.ui.onSwitchPick = (p) => this.doSwitch(p);
    this.controls.onAttack = () => this.playerAttack();
    this.controls.onPowerDown = () => this.powerDown();
    this.controls.onPowerUp = () => this.powerUp();
    this.controls.onSuper = () => this.superDown();
    this.controls.onBlockDown = () => this.blockDown();
    this.controls.onBlockUp = () => this.blockUp();
    this.controls.onSwitch = () => this.openSwitch();
    // controller: rumble with the screen shake, swap the on-screen hints
    this.fx.onShake = (a) => this.controls.pad.rumble(a);
    this.controls.pad.onActiveChange = (on) => this.ui.setPadMode(on, this.controls.pad.labels);

    this.ui.showMenu();
    this.enterMenu();
    window.addEventListener('pointerdown', () => SFX.unlock(), { once: true });
  }

  // ================= PLATFORM =================

  // Open the Rollerz session (main.js calls this once the world is up).
  async connect() {
    this.ui.hideFatal();
    this.ui.setPlayBusy(true, 'CONNECTING…');
    try {
      const { recovered } = await this.platform.connect({
        onMute: (muted) => SFX.setPlatformMuted(muted),
        onClose: () => this.sessionClosed(),
      });
      this.ui.setPlayAmounts(this.platform.amounts, this.platform.defaultAmount);
      if (this.state === 'menu') this.ui.showMenu();
      if (recovered?.paid > 0) this.ui.menuNotice(`Your unfinished round was paid out: ${this.platform.format(recovered.paid)}`);
    } catch (e) {
      this.platformFailed(e, () => this.connect());
    }
  }

  // Explain a platform failure the right way: a retry in place, a reload,
  // or back to the lobby when the session is over.
  platformFailed(e, retry = null) {
    if (e.kind === 'retry' && retry) {
      this.ui.showFatal(e.message, { actionLabel: 'TRY AGAIN', onAction: () => { this.ui.hideFatal(); retry(); } });
    } else if (e.kind === 'lobby') {
      this.ui.showFatal(e.message, { actionLabel: 'BACK TO LOBBY', onAction: () => this.platform.exitToLobby(e) });
    } else if (e.kind === 'stop') {
      this.ui.showFatal(e.message);
    } else {
      this.ui.showFatal(e.message, { actionLabel: 'RELOAD', onAction: () => window.location.reload() });
    }
  }

  // The platform closed the game (GAME_CLOSE_REQUESTED): stop everything.
  sessionClosed() {
    this.controls.setEnabled(false);
    SFX.setPlatformMuted(true);
    this.ui.showFatal('This game session has been closed.');
  }

  resize(w, h) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.atmos.resize(w, h);
  }

  get focusPos() {
    if (this.player && (this.state === 'playing' || this.state === 'dying')) return this.player.ch.pos;
    if (this.state === 'menu' && this.show?.ready) return this.show.pos;
    if (this.attractBot?.ch.alive) return this.attractBot.ch.pos;
    return this.world.focus;
  }

  // ---- comic impact words ----
  bam(x, y, z, kind, sizeMul = 1) {
    const dc = Math.hypot(x - this.camPos.x, z - this.camPos.z);
    if (dc > 55) return;
    const st = BAM_STYLE[kind] || BAM_STYLE.hit;
    // words are world-sized sprites: slightly larger far away so they stay readable
    const far = clamp(0.8 + dc / 30, 0.8, 1.9);
    this.bams.spawn(x + rand(-0.25, 0.25), y + rand(-0.1, 0.25), z + rand(-0.25, 0.25), pick(BAM_WORDS[kind] || BAM_WORDS.hit),
      { size: st.size * sizeMul * far, camPos: this.camPos, color: st.color });
  }

  // world sounds fade with distance from the camera (bots brawling across the
  // map shouldn't drown out your own fight); anything you cause stays full
  sfxAt(name, x, z, mine = false) {
    if (mine) { SFX[name](); return; }
    const d = Math.hypot(x - this.camPos.x, z - this.camPos.z);
    if (d > 38) return;
    const k = 1 - d / 38;
    SFX.play(name, k * k * 0.8);
  }

  // ---- shared comic VFX recipes (fx.js draws them) ----
  // a cel-shaded cloud poof: puffs that swell and pop, plus a couple of sparks
  poof(x, y, z, c1, c2, n = 10) {
    this.fx.emit(x, y, z, { count: n, shape: 'puff', color: c1, color2: c2, speed: 3.2, life: 0.55, size: 1.7, gravity: 0.6, drag: 3.2, jitter: 0.35, grow: 1.8 });
  }
  // a punch connecting: starburst flash and a spray of sparks
  hitFx(x, y, z, k = 1, mine = false) {
    this.vfx.hit(x, y, z, k, mine);
    this.fx.burst(x, y, z, { color: FXC.speed, size: 1.9 * k, dur: 0.17 });
    this.fx.emit(x, y, z, { count: Math.round(6 * k), shape: 'spark', color: FXC.white, color2: FXC.speed, speed: 5, life: 0.3, size: 1.1 * k, gravity: -4, spin: 8 });
  }
  // fireball / big boom: fire tongues, rolling smoke, debris and a spiky shockwave
  explosionFx(x, y, z) {
    this.vfx.explosion(x, y, z);
    this.fx.burst(x, y, z, { color: FXC.fire, size: 4.2, dur: 0.28 });
    this.fx.emit(x, y, z, { count: 26, shape: 'flame', color: FXC.fireHot, color2: FXC.fireDeep, speed: 11, life: 0.65, size: 3, gravity: 4, drag: 2.5 });
    this.fx.emit(x, y + 0.5, z, { count: 12, shape: 'puff', color: FXC.smoke, color2: FXC.smokeDark, speed: 4, life: 1.3, size: 2.6, gravity: 2.5, drag: 2, grow: 2.3, jitter: 0.8 });
    this.fx.emit(x, y, z, { count: 12, shape: 'spark', color: FXC.fireHot, color2: FXC.fire, speed: 15, life: 0.5, size: 1.3, gravity: -10 });
    this.fx.ring(x, z, { color: FXC.fire, maxR: 8, dur: 0.6, burst: true });
  }
  // ground-level dust skirt kicked out from a stomp, take-off or landing
  dustRing(x, z, c1, c2, n = 12, speed = 7, size = 1.8) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rand(-0.2, 0.2);
      this.fx.emitDir(x + Math.sin(a) * 0.6, 0.35, z + Math.cos(a) * 0.6, this._v1.set(Math.sin(a), 0.12, Math.cos(a)),
        { count: 1, shape: 'puff', color: c1, color2: c2, speed, life: 0.6, size, cone: 0.1, drag: 3.5, grow: 1.9 });
    }
  }

  // ================= BOTS =================

  spawnBot({ initial = false, pos = null } = {}) {
    const power = weightedPick(POWERS, (p) => (p.rare ? 0.35 : 1));
    const ch = new Character(this.scene, { name: botName(), power });
    let p = pos;
    if (!p && !initial && this.player && this.state === 'playing' && Math.random() < 0.65) {
      // bias replacements toward the player so the lobby stays lively nearby
      p = this.world.randomOpenPos(this.player.ch.pos, 25, 65);
    }
    p = p || this.world.randomOpenPos(this.focusPos, 15, 90);
    ch.pos.set(p.x, 0, p.z);
    ch.yaw = rand(0, Math.PI * 2);
    const bot = {
      ch, power,
      state: 'roam',
      target: null,
      wander: this.world.randomOpenPos(p, 8, 40),
      repath: rand(0.5, 3),
      attackCd: 0,
      quirkCd: rand(2, 8),
      aggressive: Math.random() < 0.35,
      score: initial ? rand(0.2, 8) * 10 : rand(0.5, 3),
      hunter: false,
      stalkCd: 0,
      farT: 0,
      hp: 100,
      held: false,
      skill: Math.pow(Math.random(), 1.4),   // how well they read a fight: guards, parries (block.js)
      guardAt: 0, guardUntil: 0, openUntil: 0, parryRoll: false, guardFrom: null,
    };
    this.bots.push(bot);
    return bot;
  }

  updateBot(b, dt) {
    const ch = b.ch;
    if (!ch.alive) return;
    if (b.held) { ch.update(dt, this.time); return; }  // telekinesis has them
    ch.update(dt, this.time);
    if (ch.rootMoved) this.world.resolve(ch.pos, 0.55, ch.altitude);
    if (ch.frozen) { ch.vel.set(0, 0, 0); ch.guard(false); return; }
    if (this.botHoldGuard(b, dt)) { b.attackCd -= dt; return; }   // covering up (block.js)

    // keep the lobby near the action: far-drifted bots quietly re-enter nearby
    const f = this.focusPos;
    if (!b.hunter && Math.hypot(ch.pos.x - f.x, ch.pos.z - f.z) > CONFIG.RECYCLE_DIST + 20) {
      const p = this.world.randomOpenPos(f, 55, 100);
      ch.pos.set(p.x, 0, p.z);
      b.target = null;
      b.wander = this.world.randomOpenPos(f, 15, 60);
    }

    b.repath -= dt;
    b.attackCd -= dt;
    b.quirkCd -= dt;
    b.stalkCd -= dt;

    const phase = this.director.phase;
    const ally = b.allyUntil > this.time;                     // hypnotised: yours for now
    const hunting = !ally && b.hunter && phase === 'strike' && this.player?.ch.alive && this.state === 'playing';
    const stalking = !ally && b.hunter && phase === 'stalk' && this.player?.ch.alive && this.state === 'playing';
    const playerTargetable = this.player && this.player.ch.alive && this.state === 'playing' &&
      !this.playerHidden() && this.player.ch.curScale < 1.5;

    if (ally) { if (b.repath <= 0) this.allyRepath(b); }
    else if (b.repath <= 0 && !hunting) {
      b.repath = rand(1.2, 3);
      b.target = null;
      let best = null, bestD = 24;
      for (const other of this.bots) {
        if (other === b || !other.ch.alive || other.ch.frozen || other.held) continue;
        if (Math.abs(other.ch.feetY - ch.feetY) > 4) continue;   // can't reach them up there
        if (other.allyUntil > this.time && this.player && other.ch.pos.distanceTo(this.player.ch.pos) > 26) continue;
        const d = ch.pos.distanceTo(other.ch.pos);
        if (d < bestD) { best = other; bestD = d; }
      }
      if (playerTargetable && b.aggressive && !stalking && Math.abs(this.player.ch.feetY - ch.feetY) < 4) {
        const dP = ch.pos.distanceTo(this.player.ch.pos);
        if (dP < 15 && dP < bestD) { b.target = 'player'; }
      }
      if (!b.target && best && Math.random() < (stalking ? 0.25 : 0.55)) b.target = best;
      if (!b.target && !stalking && Math.random() < 0.6) b.wander = this.world.randomOpenPos(ch.pos, 10, 45);
    }

    // stalking: look like an idle wanderer, but always drift to within a few
    // metres of the player so the strike starts from close range
    if (stalking && b.stalkCd <= 0) {
      b.stalkCd = rand(1.5, 3.5);
      const pp = this.player.ch.pos;
      const ang = rand(0, Math.PI * 2), r = rand(6, 13);
      const wx = pp.x + Math.sin(ang) * r, wz = pp.z + Math.cos(ang) * r;
      b.wander = this.world.isBlocked(wx, wz, 0.9) ? this.world.randomOpenPos(pp, 5, 13) : { x: wx, z: wz };
      if (b.target && ch.pos.distanceTo(pp) > 18) b.target = null;   // don't get dragged off by a brawl
    }

    if (hunting) b.target = 'player';

    let dest = b.wander, chasing = false;
    if (b.target === 'player') {
      if (!this.player || !this.player.ch.alive || (!hunting && !playerTargetable)) b.target = null;
      else { dest = this.player.ch.pos; chasing = true; }
    } else if (b.target) {
      if (!b.target.ch.alive || b.target.ch.frozen || b.target.held) b.target = null;
      else { dest = b.target.ch.pos; chasing = true; }
    }

    const dx = dest.x - ch.pos.x, dz = dest.z - ch.pos.z;
    const dist = Math.hypot(dx, dz);
    let speed = (hunting ? CONFIG.HUNTER_SPEED : CONFIG.BOT_SPEED) * this.botImpulse(b, dt) * (ally ? (b.frenzy ? 1.5 : 1.3) : 1);

    // power quirks — spectacle & motion variety
    if (b.quirkCd <= 0) {
      b.quirkCd = rand(4, 10);
      const id = b.power.id;
      if (id === 'speed') { b.speedBurst = now() + 1.2; }
      else if (id === 'flight') { b.flyUntil = now() + rand(3, 6); }
      else if (id === 'teleport' && dist > 8) {
        const k = Math.min(9, dist * 0.6) / dist;
        const nx = ch.pos.x + dx * k, nz = ch.pos.z + dz * k;
        if (!this.world.isBlocked(nx, nz)) {
          this.poof(ch.pos.x, 1.1, ch.pos.z, FXC.tele, FXC.teleDeep, 7);
          this.vfx.blink(ch.pos.x, ch.pos.z, nx, nz);
          ch.pos.set(nx, 0, nz);
          this.poof(nx, 1.1, nz, FXC.tele, FXC.teleDeep, 7);
        }
      } else if (id === 'invisibility') { b.fadeUntil = now() + 2.5; }
      else if (id === 'telekinesis') {
        this.fx.emit(ch.pos.x, 1.6, ch.pos.z, { count: 6, shape: 'spark', color: FXC.tk, color2: FXC.tkDeep, speed: 2.5, life: 0.7, gravity: 1, size: 1.1, spin: 4 });
      }
    }
    if (b.speedBurst && now() < b.speedBurst) {
      speed *= 2.1;
      this.fx.emitDir(ch.pos.x, 1, ch.pos.z, this._v1.set(-dx / (dist || 1), 0, -dz / (dist || 1)),
        { count: 1, shape: 'streak', color: FXC.speed, color2: FXC.speedDeep, speed: 5, life: 0.3, size: 1.3, cone: 0.15, jitter: 0.4 });
    }
    ch.setOpacity(!ally && b.fadeUntil && now() < b.fadeUntil ? 0.25 : 1);

    // flight altitude
    const chasingFlyer = hunting && this.player.ch.altitude > 2;
    const wantFly = (b.flyUntil && now() < b.flyUntil) || chasingFlyer;
    let targetAlt = 0;
    if (wantFly) {
      const deck = chasingFlyer ? Math.max(0, this.player.ch.altitude) : CONFIG.BOT_FLIGHT_DECK + Math.sin(this.time * 0.7 + ch.phase) * 1.2;
      // flyers lift over rooftops in their path rather than passing through them
      targetAlt = Math.max(deck, this.flightCeiling(ch, ch.vel.x, ch.vel.z));
    }
    if (!Number.isFinite(ch.altitude)) ch.altitude = 0;
    ch.altitude += (targetAlt - ch.altitude) * Math.min(1, dt * (targetAlt > ch.altitude ? 3.2 : 2.2));
    if (!(ch.altitude > 0.05)) ch.altitude = 0;
    // flying pose only for real flight (and the glide back down after it)
    ch.flying = wantFly || (ch.flying && ch.altitude > 0.4);

    // a hunter that loses the player quietly re-enters the scene nearby
    if (hunting) {
      const dP = ch.pos.distanceTo(this.player.ch.pos);
      if (dP > 34) b.farT += dt; else b.farT = 0;
      if (b.farT > 2.5 || (this.strikeT > CONFIG.HUNTER_BLINK_AT && dP > 9)) {
        this.relocateHunter(b, this.strikeT > CONFIG.HUNTER_BLINK_AT);
        b.farT = 0;
      }
      // enlarged reinforcements crush on contact
      if (ch.curScale > 1.5 && dP < 1.9 * ch.curScale && samePlane(this.player.ch, ch)) {
        this.bam(this.player.ch.pos.x, 1.2 + this.player.ch.altitude, this.player.ch.pos.z, 'squish', 1.3);
        this.playerDeath(b);
        return;
      }
    }

    // move (hold position while swinging; infighters close tighter)
    const stopDist = chasing ? Math.max(1.6, ch.combat.range * 0.72) : 1.2;
    if (ch.attacking && chasing) {
      ch.vel.set(0, 0, 0);
    } else if (dist > stopDist) {
      // same rules as the player: no gliding through casts and flinches
      const gate = ch.motionGate(true);
      const vx = (dx / dist) * speed * gate.scale, vz = (dz / dist) * speed * gate.scale;
      ch.vel.set(vx, 0, vz);
      ch.pos.x += vx * dt;
      ch.pos.z += vz * dt;
      if (gate.turn) {
        const targetYaw = Math.atan2(vx, vz);
        let dy = targetYaw - ch.yaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        ch.yaw += dy * Math.min(1, dt * 8);
      }
      this.world.resolve(ch.pos, 0.55, ch.altitude);   // walls hold you until you're over them
    } else {
      ch.vel.set(0, 0, 0);
      if (!chasing && b.repath > 1) b.wander = this.world.randomOpenPos(ch.pos, 10, 45);
    }

    // attack: play the archetype's move, land the hit on its impact frame
    const victim = b.target === 'player' ? this.player?.ch : b.target?.ch;
    if (chasing && dist < ch.combat.range && b.attackCd <= 0 && victim && samePlane(ch, victim) && !ch.attacking) {
      const mv = ch.startAttack();
      b.attackCd = mv.duration + (ally && b.frenzy ? 0.1 : rand(0.25, 0.7));
      // face the target for the swing
      ch.yaw = Math.atan2(dx, dz);
      for (const at of mv.hits) {
        this.pendingHits.push({ at: this.time + at, owner: 'bot', bot: b, target: b.target, damage: mv.damage, range: mv.range });
      }
      if (b.target !== 'player') this.botReact(b.target, mv.hits[0], false, b);   // the other one may cover up
    }
  }

  // Resolve scheduled melee impacts (player, bots, clones).
  processHits() {
    // take the blows that are due first: resolving one can cancel others
    // (a stagger removes the victim's own queued hits)
    const due = [];
    for (let i = this.pendingHits.length - 1; i >= 0; i--) {
      if (this.pendingHits[i].at <= this.time) due.push(this.pendingHits.splice(i, 1)[0]);
    }
    for (const h of due) {
      if (h.cancelled) continue;
      if (h.owner === 'player') { this.resolvePlayerHit(h); continue; }
      const att = h.owner === 'bot' ? h.bot : h.clone;
      if (!att || !att.ch.alive) continue;
      if (h.owner === 'bot' && h.target === 'player') {
        if (!this.player?.ch.alive) continue;
        const d = att.ch.pos.distanceTo(this.player.ch.pos);
        const striking = att.hunter && this.director.phase === 'strike';
        if (d < h.range + 0.6 && samePlane(att.ch, this.player.ch)) {
          if (this.playerGuard(att)) continue;              // the guard took it (block.js)
          this.damagePlayer(h.damage * (striking ? CONFIG.HUNTER_DAMAGE : 0.3), att);
        }
        continue;
      }
      const tgt = h.target;
      if (!tgt || !tgt.ch?.alive || tgt.held) continue;
      const d = att.ch.pos.distanceTo(tgt.ch.pos);
      if (d > h.range + 0.6 || !samePlane(att.ch, tgt.ch)) continue;
      if (this.botBlocksBot(tgt, att)) continue;
      // a hypnotised bot fights for you: harder than it fought for itself, and its kills are yours
      const mine = h.owner === 'clone' || att.allyUntil > this.time;
      tgt.hp -= h.damage * (h.owner === 'bot' && mine ? (att.frenzy ? 2.4 : 1.5) : 1);
      tgt.ch.hitReaction();
      this.hitFx(tgt.ch.pos.x, 1.4 + tgt.ch.altitude, tgt.ch.pos.z, 0.8);
      if (tgt.hp <= 0) this.killBot(tgt, mine ? { byPlayer: true } : { byBot: att });
      else if (mine || Math.random() < 0.5) this.bam(tgt.ch.pos.x, 1.5 + tgt.ch.altitude, tgt.ch.pos.z, 'hit', 0.75);
    }
  }

  // tint: the colour of a 'slam' (telekinetic purple unless something else did it)
  // noCam: no kill-cam for this one (the move it's part of has its own shot)
  killBot(b, opts = {}) {
    const { byPlayer = false, byBot = null, cause = 'attack', silent = false, tint = null, noCam = false, force = false } = opts;
    if (!b.ch.alive) return;
    // Time Stop: they're dead, but they won't fall until time starts again
    if (this.stop && !this.stop.releasing && !force && !silent) { this.doom(b, { ...opts, byPlayer: true }); return; }
    if (b.swirl) { b.swirl.parent?.remove(b.swirl); b.swirl = null; }   // (its material is shared: keep it out of the body's disposal)
    b.ch.alive = false;

    const px = b.ch.pos.x, py = b.ch.altitude + 1.2, pz = b.ch.pos.z;
    if (!silent) {
      const col = b.power.color;
      if (cause === 'shatter') {
        // the block bursts: shards, frost puff, a cold shockwave — nothing left behind
        this.fx.emit(px, py, pz, { count: 26, shape: 'shard', color: FXC.ice, color2: FXC.iceDeep, speed: 10, life: 0.9, size: 1.9, gravity: -16, spin: 10 });
        this.fx.emit(px, py, pz, { count: 9, shape: 'puff', color: FXC.frost, color2: FXC.frostDeep, speed: 3.5, life: 0.7, size: 2.2, gravity: 0.5, drag: 3 });
        this.fx.burst(px, py, pz, { color: FXC.ice, size: 2.2 });
        this.fx.ring(px, pz, { color: FXC.ice, maxR: 4.5, dur: 0.5 });
        this.fx.addShake(0.25);
        this.sfxAt('shatter', px, pz, byPlayer);
      }
      else if (cause === 'fire') {
        this.fx.emit(px, py, pz, { count: 16, shape: 'flame', color: FXC.fireHot, color2: FXC.fireDeep, speed: 5, life: 0.6, size: 2.2, gravity: 5 });
        this.fx.emit(px, py + 0.4, pz, { count: 6, shape: 'puff', color: FXC.smoke, color2: FXC.smokeDark, speed: 2, life: 1.0, size: 1.8, gravity: 2.5, drag: 2, grow: 2.2 });
      } else if (cause === 'slam') {
        this.fx.emit(px, 0.4, pz, { count: 12, shape: 'puff', color: FXC.dust, color2: FXC.dustDeep, speed: 6, life: 0.7, size: 2.0, gravity: 0, drag: 3.5, spread: 1.3 });
        this.fx.emit(px, py, pz, { count: 10, shape: 'spark', color: tint ?? FXC.tk, color2: tint != null ? deep(tint) : FXC.tkDeep, speed: 8, life: 0.5, size: 1.3 });
        this.fx.burst(px, py, pz, { color: tint ?? FXC.tk, size: 2.4 });
        this.sfxAt('slam', px, pz, byPlayer);
      } else {
        this.fx.emit(px, py, pz, { count: 14, shape: 'spark', color: col, color2: deep(col), speed: 8, life: 0.55, size: 1.4, spin: 6 });
        this.fx.emit(px, py, pz, { count: 7, shape: 'puff', color: FXC.white, color2: col, speed: 3, life: 0.6, size: 1.9, gravity: 0.5, drag: 3 });
        this.fx.burst(px, py, pz, { color: col, size: 2.0 });
      }
      this.fx.ring(px, pz, { color: col, maxR: 3, dur: 0.4 });
      this.vfx.kill(px, py, pz, col, cause, byPlayer, tint);
      this.sfxAt('kill', px, pz, byPlayer);
      const word = cause === 'fire' ? 'fire' : cause === 'shatter' ? 'shatter' : cause === 'slam' ? 'slam' : cause === 'squish' ? 'squish' : 'kill';
      this.bam(px, py + 0.4, pz, word, byPlayer ? 1 : 0.8);
    }

    if (byPlayer && this.player) {
      const bounty = this.director.bet * rand(CONFIG.KILL_VALUE_MIN, CONFIG.KILL_VALUE_MAX) *
        (1 + Math.min(2, b.score / 200));
      const gain = this.director.earn(bounty, 'kill');
      this.player.kills++;
      this.atmos.flash(px, py + 0.4, pz, b.power.color, 10, 0.35, 12);
      if (!silent && !noCam && cause !== 'fire' && b.ch.pos.distanceTo(this.player.ch.pos) < 12 && this.state === 'playing') {
        if (this.cam.kill(b.ch)) this.hitstop(0.22, 0.09);
        this.atmos.kickFringe(0.025);
      }
      if (gain > 0) {
        const s = this.project(this._v1.set(px, py, pz));
        if (s) this.ui.popup(s.x, s.y, '+' + this.platform.format(gain), true);
      }
      SFX.coin();
      this.ui.killfeed(`<b>You</b> ⚡ eliminated <b>${b.ch.name}</b>`, true);
      if (this.player.absorbUntil > now() && b.power.id !== this.playerMainPower().id) {
        this.setPlayerPower(b.power);
        this.ui.announce(`ABSORBED ${b.power.name.toUpperCase()}`, { dur: 1800 });
        SFX.pickup();
      }
    } else if (byBot) {
      byBot.score += 2 + b.score * 0.25;
      if (Math.random() < 0.5 || b.ch.pos.distanceTo(this.camPos) < 70) {
        this.ui.killfeed(`<b>${byBot.ch.name}</b> ⚔ <b>${b.ch.name}</b>`);
      }
    }

    if (b.hunter) {
      // the director quietly hands the job to someone else
      const hi = this.hunters.indexOf(b);
      if (hi >= 0) this.hunters.splice(hi, 1);
      if (this.director.phase === 'strike') this.hunterRefill = Math.min(this.hunterRefill || 9, rand(1, 2));
    }

    const idx = this.bots.indexOf(b);
    if (idx >= 0) this.bots.splice(idx, 1);
    if (silent || cause === 'shatter') {
      // shattered heroes vanish with their ice block; no corpse to second-guess
      b.ch.dispose();
    } else {
      // fall over and lie there a moment before vanishing
      const attacker = byPlayer ? this.player?.ch : byBot?.ch;
      const air = b.ch.altitude > 0.3;
      b.ch.die(air ? 'fly' : this.deathKindFor(b.ch, attacker, cause));
      b.ch.vel.set(0, 0, 0);
      // the body is thrown the way the blow went, and falls if it was in the air
      let nx = 0, nz = 0;
      if (attacker) { const dx = b.ch.pos.x - attacker.pos.x, dz = b.ch.pos.z - attacker.pos.z, d = Math.hypot(dx, dz) || 1; nx = dx / d; nz = dz / d; }
      const body = this.makeCorpse(b.ch, nx, nz, cause === 'slam' || cause === 'fire' ? 6.5 : 3.5);
      body.vx += b.kbx || 0; body.vz += b.kbz || 0;
      this.corpses.push(body);
    }
    this.pendingRespawns.push(rand(1.5, 4));
  }

  // Which death clip fits: flung/burned/shattered bodies fly back; melee
  // from the front knocks you onto your back, from behind onto your face.
  deathKindFor(victim, attacker, cause) {
    if (cause === 'slam' || cause === 'fire' || cause === 'shatter') return 'fly';
    if (!attacker) return 'back';
    const dx = attacker.pos.x - victim.pos.x, dz = attacker.pos.z - victim.pos.z;
    const facing = dx * Math.sin(victim.yaw) + dz * Math.cos(victim.yaw);
    return facing >= 0 ? 'back' : 'forward';
  }

  // ================= ROUND FLOW =================

  // DROP IN: ask the server for the round first (sdk.play takes the stake
  // and fixes the payout), then play it out.
  async startRound(power, stake) {
    if (this.state !== 'menu' || this.roundStarting) return;
    this.roundStarting = true;
    this.ui.setPlayBusy(true);
    this.ui.menuNotice('');
    let round;
    try {
      round = await this.platform.play(stake);
    } catch (e) {
      this.roundStarting = false;
      this.ui.setPlayBusy(false);
      if (e.kind === 'retry') this.ui.menuNotice(e.message, true);
      else this.platformFailed(e);
      return;
    }
    this.roundStarting = false;
    this.ui.setPlayBusy(false);
    this.director.startRound(round.stake, round.payout);
    this.shownTotal = 0;

    if (this.player) this.player.ch.dispose();
    const ch = new Character(this.scene, { name: 'YOU', isPlayer: true, power });
    // the hero from the lobby, on the mark they were standing on
    const stage = this.show.ready && this.show.staged ? this.show : null;
    const p = stage ? { x: stage.pos.x, z: stage.pos.z } : this.world.randomOpenPos(this.focusPos, 5, 40);
    ch.pos.set(p.x, 0, p.z);
    if (stage) ch.yaw = stage.yaw;
    this.leaveMenu();
    this.player = {
      ch, powerMain: power, secondPower: null,
      switchesLeft: CONFIG.SWITCHES_PER_GAME,
      cds: {}, flying: false,
      speedUntil: 0, invisUntil: 0, disguiseUntil: 0, xrayUntil: 0,
      absorbUntil: 0, twoUntil: 0, enlargeUntil: 0, meteor: null, ambushUntil: 0,
      fireballArmed: false, flameUntil: 0,
      invulnUntil: now() + 2, adrenalineReady: now(),
      kills: 0, tokens: 0,
      prevAlt: 0,
      tk: null,
    };
    ch.hp = CONFIG.PLAYER_HP;

    this.state = 'playing';
    this.clearHunters();
    this.camYaw = ch.yaw + Math.PI;
    this.camPitch = 0.42;
    // no cut into the round: the lens glides from the lobby view down onto
    // the hero's shoulder in one move
    this.cam.begin();
    this.ui.showHUD(this.controls.isTouch);
    this.ui.setSwitches(this.player.switchesLeft);
    this.ui.setTotal(0, 0);
    this.ui.setHP(1);
    this.controls.setEnabled(true);
    this.ui.announce(power.name.toUpperCase(), { dur: 1800, icon: power.id });
    this.atmos.impactFrame(power.color);          // the studio gives way to the street in a flash
    this.fx.ring(p.x, p.z, { color: power.color, maxR: 6, dur: 0.7, burst: true });
    this.fx.emit(p.x, 1, p.z, { count: 18, shape: 'spark', color: power.color, color2: deep(power.color), speed: 7, life: 0.8, size: 1.4, spin: 5 });
    this.poof(p.x, 0.5, p.z, FXC.white, power.color, 8);
    this.vfx.dropIn(p.x, p.z, power.color);
    SFX.whoosh();
  }

  playerMainPower() { return this.player.powerMain; }

  playerHidden() {
    if (!this.player) return false;
    return this.player.invisUntil > now() || (!!this.player.ch.propMesh && this.player.super?.id !== 'shapeshift');   // (nobody mistakes a car doing sixty for scenery)
  }

  setPlayerPower(power) {
    this.player.powerMain = power;
    this.player.ch.setPower(power);
    if (power.id !== 'flight') this.player.flying = false;
    if (power.id !== 'telekinesis') this.cancelTelekinesis(true);
  }

  openSwitch() {
    if (this.state !== 'playing') return;
    if (this.ui.switchOpen) { this.ui.closeSwitch(); return; }
    this.ui.openSwitch(this.player.powerMain.id, this.player.switchesLeft);
  }

  doSwitch(power) {
    if (this.state !== 'playing' || !power) return;
    if (this.player.switchesLeft <= 0) return;
    this.player.switchesLeft--;
    this.ui.setSwitches(this.player.switchesLeft);
    this.setPlayerPower(power);
    const p = this.player.ch.pos;
    this.fx.ring(p.x, p.z, { color: power.color, maxR: 5, dur: 0.5 });
    this.fx.emit(p.x, 1.4, p.z, { count: 14, shape: 'spark', color: power.color, color2: deep(power.color), speed: 6, life: 0.7, size: 1.3, spin: 5 });
    this.poof(p.x, 1.0, p.z, FXC.white, power.color, 7);
    this.vfx.switchPower(p.x, p.z, power.color);
    this.ui.announce(power.name.toUpperCase(), { dur: 1500, icon: power.id });
    SFX.morph();
  }

  // ================= PLAYER COMBAT =================

  // who a swing is aimed at: the nearest hero roughly in front
  victimAhead(ch, reach) {
    let best = null, bd = reach;
    const fx = Math.sin(ch.yaw), fz = Math.cos(ch.yaw);
    for (const b of this.bots) {
      if (!b.ch.alive || b.held || !samePlane(b.ch, ch)) continue;
      const dx = b.ch.pos.x - ch.pos.x, dz = b.ch.pos.z - ch.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < bd && (dx * fx + dz * fz) / (d || 1) > 0.3) { bd = d; best = b; }
    }
    return best;
  }

  // a beat of slow motion (hit-stop) that ramps back to full speed
  hitstop(scale, sec) {
    this.timescale = Math.min(this.timescale, scale);
    this.slowmoUntil = Math.max(this.slowmoUntil, performance.now() / 1000 + sec);
  }

  launchFireball() {
    const P = this.player, ch = P.ch;
    P.fireballArmed = false;
    SFX.fireball();
    const dir = this._v1.set(Math.sin(ch.yaw), 0, Math.cos(ch.yaw)).clone();
    const start = ch.pos.clone().setY(1.4 + ch.feetY);
    this.projectiles = this.projectiles || [];
    this.projectiles.push({ pos: start, dir, speed: 26, life: 2.2, r: 0 });
    this.fx.addShake(0.3);
    this.cam.fireball();
    this.vfx.fireballLaunch(start.x, start.y, start.z);
  }

  updateProjectiles(dt) {
    if (!this.projectiles) return;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;
      pr.pos.addScaledVector(pr.dir, pr.speed * dt);
      this.vfx.fireball(pr, dt);
      this.fx.emit(pr.pos.x, pr.pos.y, pr.pos.z, { count: 3, shape: 'flame', color: FXC.fireHot, color2: FXC.fireDeep, speed: 2, life: 0.4, size: 2.6, gravity: 3, jitter: 0.3 });
      this.fx.emit(pr.pos.x, pr.pos.y, pr.pos.z, { count: 1, shape: 'dot', color: FXC.white, color2: FXC.fireHot, speed: 0.5, life: 0.12, size: 3.6, gravity: 0 });
      if (Math.random() < 0.4) this.fx.emit(pr.pos.x, pr.pos.y + 0.2, pr.pos.z, { count: 1, shape: 'puff', color: FXC.smoke, color2: FXC.smokeDark, speed: 0.6, life: 0.7, size: 1.3, gravity: 1.5, drag: 2, grow: 2 });
      const fromBot = pr.owner === 'bot';
      if (fromBot && pr.homing && this.player?.ch.alive) {
        // hunters' fireballs curve toward the player so a dodge isn't free
        const P = this.player.ch;
        const to = this._v1.set(P.pos.x, P.feetY + 1.1, P.pos.z).sub(pr.pos).normalize();
        pr.dir.lerp(to, Math.min(1, pr.homing * dt)).normalize();
      }
      const hitWall = this.world.isBlocked(pr.pos.x, pr.pos.z, 0.5) && this.world.solidHeightAt(pr.pos.x, pr.pos.z, 0.5) > pr.pos.y;
      let hitBot = false;
      if (!fromBot) {
        for (const b of this.bots) {
          if (b.ch.alive && !b.held && chestDist(b.ch, pr.pos) < 1.6) { hitBot = true; break; }
        }
      }
      const hitPlayer = fromBot && this.player?.ch.alive && chestDist(this.player.ch, pr.pos) < 1.8;
      if (pr.life <= 0 || hitWall || hitBot || hitPlayer) {
        this.sfxAt('explosion', pr.pos.x, pr.pos.z, !fromBot);
        this.fx.addShake(0.8);
        this.atmos.flash(pr.pos.x, pr.pos.y + 1, pr.pos.z, FXC.fireHot, 34, 0.6, 26);
        if (this.state === 'playing' && this.player?.ch.alive) { this.cam.explosion(pr.pos.x, pr.pos.z); this.atmos.kickFringe(0.03); }
        this.explosionFx(pr.pos.x, pr.pos.y, pr.pos.z);
        this.bam(pr.pos.x, pr.pos.y + 0.5, pr.pos.z, 'boom', 1.2);
        for (const b of [...this.bots]) {
          if (b.ch.alive && b !== pr.bot && chestDist(b.ch, pr.pos) < 7.5) {
            this.killBot(b, fromBot ? { byBot: pr.bot, cause: 'fire' } : { byPlayer: true, cause: 'fire' });
          }
        }
        if (!fromBot) this.hitProps(pr.pos.x, pr.pos.z, 6, 400, 'blast');
        if (fromBot && this.player?.ch.alive) {
          const dP = chestDist(this.player.ch, pr.pos);
          if (dP < 6) this.damagePlayer(dP < 2.5 ? 999 : 60, pr.bot);
        }
        this.projectiles.splice(i, 1);
      }
    }
  }

  // ================= POWERS =================

  powerDown() {
    if (this.state !== 'playing' || !this.player?.ch.alive) return;
    const P = this.player;
    if (P.super || P.meteor?.carry) return;
    const powers = [P.powerMain];
    if (P.twoUntil > now() && P.secondPower) powers.push(P.secondPower);
    for (const pw of powers) {
      if (pw.id === 'telekinesis') this.startTelekinesis(pw);
      else this.activatePower(pw);
    }
  }

  powerUp() {
    if (!this.player) return;
    if (this.player.tk && this.player.tk.phase !== 'thrown') this.releaseTelekinesis();
  }

  activatePower(power) {
    const P = this.player, ch = P.ch;
    const t = now();
    if ((P.cds[power.id] || 0) > t) return;
    if (ch.propMesh && power.id !== 'shapeshift') this.revealDisguise();   // using a power blows the cover

    const px = ch.pos.x, pz = ch.pos.z, py = 1.2 + ch.altitude;
    let used = true;
    // power-specific body language; quick buffs play only if you stand still
    ch.cast(power.id, false, { free: QUICK_CASTS.has(power.id) });

    switch (power.id) {
      case 'flight': {
        P.flying = !P.flying;
        if (P.flying) {
          SFX.whoosh();
          this.fx.ring(px, pz, { color: FXC.sky, maxR: 4, dur: 0.5 });
          this.dustRing(px, pz, FXC.sky, FXC.skyDeep, 10, 5);
          this.vfx.takeoff(px, pz);
        }
        break;
      }
      case 'speed': {
        P.speedUntil = t + 3;
        SFX.whoosh();
        this.fx.ring(px, pz, { color: FXC.speed, maxR: 5, dur: 0.45 });
        this.fx.emit(px, 1, pz, { count: 10, shape: 'streak', color: FXC.speed, color2: FXC.speedDeep, speed: 9, life: 0.35, size: 1.3, gravity: 0, drag: 2, spread: 1.2 });
        this.vfx.speedStart(ch);
        break;
      }
      case 'invisibility': {
        P.invisUntil = t + 5;
        SFX.invis();
        this.poof(px, py, pz, FXC.invis, FXC.invisDeep, 12);
        this.vfx.invisibility(px, py, pz);
        for (const b of this.bots) if (b.target === 'player' && !(b.hunter && this.director.phase === 'strike')) b.target = null;
        break;
      }
      case 'pyro': {
        P.flameUntil = t + 1.6;
        SFX.flame();
        break;
      }
      case 'cryo': {
        SFX.freeze();
        this.fx.ring(px, pz, { color: FXC.ice, maxR: 10, dur: 0.8, burst: true });
        this.fx.emit(px, 0.8, pz, { count: 22, shape: 'shard', color: FXC.ice, color2: FXC.iceDeep, speed: 13, life: 0.75, size: 1.25, gravity: -4, spread: 1.3, spin: 8 });
        this.dustRing(px, pz, FXC.frost, FXC.frostDeep, 12, 9, 1.4);
        this.vfx.cryo(px, py, pz);
        this.fx.addShake(0.3);
        for (const b of this.bots) {
          if (b.ch.alive && !b.held && b.ch.pos.distanceTo(ch.pos) < 10 && Math.abs(b.ch.altitude - ch.altitude) < 4) {
            b.ch.freeze(4.5);
            b.ch.vel.set(0, 0, 0);
          }
        }
        this.hitProps(px, pz, 10, 0, 'ice');
        break;
      }
      case 'teleport': {
        const dirYaw = ch.yaw;
        let bx = Math.sin(dirYaw), bz = Math.cos(dirYaw);
        let dist = 14, nx = px, nz = pz;
        for (; dist >= 4; dist -= 2) {
          const tx = px + bx * dist, tz = pz + bz * dist;
          if (!this.world.isBlocked(tx, tz, 0.9)) { nx = tx; nz = tz; break; }
        }
        if (nx === px && nz === pz) { used = false; break; }
        SFX.teleport();
        this.poof(px, py, pz, FXC.tele, FXC.teleDeep, 11);
        this.fx.emit(px, py, pz, { count: 8, shape: 'spark', color: FXC.tele, color2: FXC.teleDeep, speed: 6, life: 0.4, size: 1.2 });
        ch.pos.set(nx, 0, nz);
        this.poof(nx, py, nz, FXC.tele, FXC.teleDeep, 11);
        this.fx.burst(nx, py, nz, { color: FXC.tele, size: 2.2 });
        this.fx.ring(nx, nz, { color: FXC.tele, maxR: 4, dur: 0.45 });
        this.vfx.teleport(px, py, pz, nx, py, nz);
        break;
      }
      case 'xray': {
        P.xrayUntil = t + 6;
        this.world.setXray(true);
        this.collectibles.setXray(true);
        SFX.xray();
        this.vfx.xray(px, py, pz);
        this.ui.flash();
        break;
      }
      case 'shapeshift': {
        // become scenery: nobody notices a bin until it moves
        if (ch.propMesh || P.flying || P.tk) { used = false; break; }
        P.disguiseUntil = t + 90;   // safety cap; moving ends it sooner
        SFX.morph();
        this.poof(px, py, pz, FXC.pink, FXC.pinkDeep, 14);
        this.fx.emit(px, py, pz, { count: 8, shape: 'spark', color: FXC.pink, color2: FXC.pinkDeep, speed: 5, life: 0.5, size: 1.2, spin: 6 });
        this.vfx.shapeshift(px, py, pz);
        ch.setOpacity(1);
        const pitch = CONFIG.BLOCK + CONFIG.ROAD;
        const kind = pick(this.world.themeAt(Math.round(px / pitch), Math.round(pz / pitch)) === 'suburb'
          ? ['bin', 'mailbox', 'bush', 'hydrant', 'tree', 'bench']
          : ['bin', 'bench', 'hydrant', 'lamppost', 'car']);
        ch.disguiseAsProp(this.world.makePropMesh(kind));
        ch.vel.set(0, 0, 0);
        for (const b of this.bots) if (b.target === 'player') b.target = null;
        break;
      }
      case 'duplication': {
        SFX.dupe();
        for (let i = 0; i < 2; i++) {
          const cch = new Character(this.scene, { name: 'YOU', power: P.powerMain, paletteSeed: ch.paletteSeed });
          cch.pos.set(px + rand(-2, 2), 0, pz + rand(-2, 2));
          this.poof(cch.pos.x, 1.0, cch.pos.z, FXC.dupe, FXC.dupeDeep, 9);
          this.clones.push({
            ch: cch, until: t + 10, attackCd: 0, target: null, repath: 0,
          });
        }
        this.fx.ring(px, pz, { color: FXC.dupe, maxR: 5, dur: 0.5 });
        this.vfx.duplicate(px, py, pz, this.clones.slice(-2).map((c) => c.ch.pos));
        break;
      }
      default: {
        // the second wave (powers2.js, living.js): each says whether it found something to do
        used = this['power_' + power.id]?.(P, ch) === true;
        if (!used) { ch.stopCast(); this.ui.announce('NO ONE IN REACH', { dur: 800 }); SFX.click?.(); }
        break;
      }
    }

    if (used) {
      P.cds[power.id] = t + power.cooldown;
      this.cam.power(power.id);
      const L = { cryo: [FXC.ice, 22, 0.7, 20], teleport: [FXC.tele, 16, 0.45, 14], speed: [FXC.speed, 10, 0.35, 12],
        flight: [FXC.sky, 10, 0.4, 12], invisibility: [FXC.invis, 8, 0.4, 10], xray: [0xd0ff5c, 10, 0.5, 14],
        shapeshift: [FXC.pink, 10, 0.4, 10], duplication: [FXC.dupe, 12, 0.5, 12],
        chrono: [0x4d7dff, 14, 0.5, 14], gravity: [0x8b3dff, 12, 0.5, 14], animation: [0x5fe04a, 12, 0.5, 12] }[power.id];
      if (L) this.atmos.flash(ch.pos.x, ch.altitude + 1.6, ch.pos.z, L[0], L[1], L[2], L[3]);
      if (power.id === 'teleport' || power.id === 'speed') this.atmos.kickFringe(0.03);
    }
  }

  // ---------------- telekinesis (hold to channel) ----------------

  startTelekinesis(power) {
    const P = this.player;
    const t = now();
    if (P.tk || (P.cds[power.id] || 0) > t) return;
    const ch = P.ch;
    if (ch.propMesh) this.revealDisguise();

    // nearest bot or liftable prop in range
    let kind = null, bot = null, prop = null, bestD = CONFIG.TK_RANGE;
    for (const b of this.bots) {
      if (!b.ch.alive || b.held || b.ch.frozen) continue;
      const d = b.ch.pos.distanceTo(ch.pos);
      if (d < bestD) { bot = b; bestD = d; kind = 'bot'; }
    }
    for (const { l, d } of this.world.liftablesNear(ch.pos, CONFIG.TK_RANGE)) {
      if (d < bestD) { prop = l; bot = null; bestD = d; kind = 'prop'; }
    }

    if (!kind) {
      // fizzle — nothing to grab
      this.fx.emit(ch.pos.x, 1.6, ch.pos.z, { count: 5, shape: 'spark', color: FXC.tk, color2: FXC.tkDeep, speed: 2, life: 0.4, size: 1.1 });
      return;
    }

    P.tk = { kind, bot, prop, phase: 'lift', y: 0, auraT: 0 };
    ch.cast('telekinesis', true);   // held channel pose until the fling / release
    if (bot) { bot.held = true; bot.ch.vel.set(0, 0, 0); bot.ch.setHeld(true); }
    if (prop) { prop.busy = true; prop.baseRot = prop.mesh.rotation.y; }
    SFX.tk();
    this.cam.telekinesis(() => (P.tk ? this.tkTargetPos(P.tk) : null), () => !!P.tk && P.tk.phase !== 'thrown');
    const pos = kind === 'bot' ? bot.ch.pos : prop.mesh.position;
    this.fx.ring(pos.x, pos.z, { color: TK_COLOR, maxR: 3.5, dur: 0.5 });
  }

  tkTargetPos(tk) {
    if (tk.kind === 'bot') {
      const c = tk.bot.ch;
      return { x: c.pos.x, y: c.altitude, z: c.pos.z };
    }
    const m = tk.prop.mesh.position;
    return { x: m.x, y: m.y, z: m.z };
  }

  tkSetPos(tk, x, y, z) {
    if (tk.kind === 'bot') {
      tk.bot.ch.pos.x = x; tk.bot.ch.pos.z = z;
      tk.bot.ch.altitude = y;
    } else {
      tk.prop.mesh.position.set(x, y, z);
    }
  }

  updateTelekinesis(dt) {
    const P = this.player;
    const tk = P?.tk;
    if (!tk) return;

    // target died / vanished mid-channel
    if ((tk.kind === 'bot' && !tk.bot.ch.alive) || (tk.kind === 'prop' && !tk.prop.alive)) {
      P.tk = null;
      P.cds['telekinesis'] = now() + 1.5;
      return;
    }

    const ch = P.ch;
    const pos = this.tkTargetPos(tk);

    // purple channel aura
    tk.auraT += dt;
    this.vfx.telekinesis(ch, pos, dt);
    this.fx.emit(pos.x, pos.y + 1.2, pos.z, { count: 1, shape: 'spark', color: FXC.tk, color2: FXC.tkDeep, speed: 1.6, life: 0.5, size: 1.2, gravity: 2, jitter: 0.7, spin: 5 });
    if (tk.auraT > 0.3) {
      tk.auraT = 0;
      this.fx.ring(pos.x, pos.z, { color: TK_COLOR, maxR: 2.2, dur: 0.4 });
    }

    // spin the victim slowly while held
    if (tk.kind === 'bot') tk.bot.ch.yaw += dt * 5;
    else tk.prop.mesh.rotation.y = tk.prop.baseRot + (tk.prop.mesh.rotation.y - tk.prop.baseRot) + dt * 3;

    const LIFT_H = 3.0;
    if (tk.phase === 'lift') {
      const ny = Math.min(LIFT_H, pos.y + dt * 6);
      this.tkSetPos(tk, pos.x, ny, pos.z);
      if (ny >= LIFT_H - 0.01) tk.phase = 'pull';
    } else if (tk.phase === 'pull') {
      const dx = ch.pos.x - pos.x, dz = ch.pos.z - pos.z;
      const d = Math.hypot(dx, dz);
      const bobY = LIFT_H + Math.sin(this.time * 5) * 0.25;
      if (d > 3.6) {
        const step = CONFIG.TK_PULL_SPEED * dt;
        this.tkSetPos(tk, pos.x + (dx / d) * step, bobY, pos.z + (dz / d) * step);
      } else {
        // in range — hurl it the way the hero faces (steer while holding to aim)
        const aim = ch.yaw;
        const vel = new THREE.Vector3(Math.sin(aim) * CONFIG.TK_THROW_SPEED, 1.5, Math.cos(aim) * CONFIG.TK_THROW_SPEED);
        this.thrown.push({ kind: tk.kind, bot: tk.bot, prop: tk.prop, vel, mode: 'throw', spin: rand(3, 7) });
        P.cds['telekinesis'] = now() + this.playerMainPower().cooldown;
        P.tk = null;
        ch.stopCast();
        ch.startAttack();   // hurl with a throw motion
        SFX.whoosh();
        this.cam.fling();
        this.fx.addShake(0.35);
        this.fx.emit(pos.x, bobY + 1, pos.z, { count: 12, shape: 'spark', color: FXC.tk, color2: FXC.tkDeep, speed: 6, life: 0.5, size: 1.4, spin: 6 });
        this.fx.burst(pos.x, bobY + 1, pos.z, { color: FXC.tk, size: 1.8 });
        this.vfx.tkThrow(pos.x, bobY + 1, pos.z);
      }
    }
  }

  releaseTelekinesis() {
    const P = this.player;
    const tk = P?.tk;
    if (!tk) return;
    // dropped early: the grip just cuts out and gravity takes over
    this.thrown.push({ kind: tk.kind, bot: tk.bot, prop: tk.prop, vel: new THREE.Vector3(0, 0, 0), mode: 'drop', spin: 0 });
    P.cds['telekinesis'] = now() + 1.5;
    P.tk = null;
    P.ch.stopCast();
    SFX.invis();
    this.cam.release('tk');
  }

  cancelTelekinesis(silent = false) {
    const P = this.player;
    if (!P?.tk) return;
    if (silent) {
      const tk = P.tk;
      if (tk.kind === 'bot' && tk.bot.ch.alive) { tk.bot.held = false; tk.bot.ch.altitude = 0; tk.bot.ch.setHeld(false); }
      if (tk.kind === 'prop' && tk.prop.alive) { tk.prop.busy = false; tk.prop.mesh.position.y = tk.prop.baseY || 0; }
      P.tk = null;
      P.ch.stopCast();
    } else {
      this.releaseTelekinesis();
    }
  }

  updateThrown(dt) {
    for (let i = this.thrown.length - 1; i >= 0; i--) {
      const th = this.thrown[i];
      const alive = th.kind === 'bot' ? th.bot.ch.alive : th.prop.alive;
      if (!alive) { this.thrown.splice(i, 1); continue; }

      const pos = th.kind === 'bot'
        ? { x: th.bot.ch.pos.x, y: th.bot.ch.altitude, z: th.bot.ch.pos.z }
        : th.prop.mesh.position;

      th.vel.y -= 26 * dt;
      const nx = pos.x + th.vel.x * dt;
      const ny = pos.y + th.vel.y * dt;
      const nz = pos.z + th.vel.z * dt;
      if (th.kind === 'bot') {
        th.bot.ch.pos.x = nx; th.bot.ch.pos.z = nz;
        th.bot.ch.altitude = Math.max(0, ny);
        th.bot.ch.yaw += th.spin * dt;
      } else {
        th.prop.mesh.position.set(nx, Math.max(0, ny), nz);
        th.prop.mesh.rotation.x += th.spin * dt * 0.5;
      }

      if (th.mode === 'throw') {
        // trailing sparkle
        this.fx.emit(nx, Math.max(0.5, ny) + 1, nz, { count: 1, shape: 'streak', color: FXC.tk, color2: FXC.tkDeep, speed: 1.5, life: 0.3, size: 1.3 });
        this.vfx.thrown(th, nx, Math.max(0, ny), nz);
        // mow down anyone in the flight path
        for (const other of [...this.bots]) {
          if (!other.ch.alive || other.held) continue;
          if (th.kind === 'bot' && other === th.bot) continue;
          const dd = Math.hypot(other.ch.pos.x - nx, other.ch.pos.z - nz);
          const hitR = th.kind === 'prop' ? 2.3 : 1.9;
          if (dd < hitR && Math.abs(other.ch.altitude - ny) < 3.2) {
            this.killBot(other, { byPlayer: true, cause: 'slam' });
          }
        }
      }

      const hitWall = this.world.isBlocked(nx, nz, 0.4) && this.world.buildingHeightAt(nx, nz) > ny;
      const hitGround = ny <= 0.15;

      if (hitWall || hitGround) {
        if (th.mode === 'throw') {
          this.fx.ring(nx, nz, { color: TK_COLOR, maxR: 4.5, dur: 0.5 });
          this.fx.addShake(0.4);
          if (th.kind === 'bot') {
            th.bot.held = false;
            this.killBot(th.bot, { byPlayer: true, cause: 'slam' });
          } else {
            SFX.slam();
            this.vfx.slam(nx, nz);
            this.fx.emit(nx, Math.max(0.5, ny), nz, { count: 12, shape: 'puff', color: FXC.dust, color2: FXC.dustDeep, speed: 6, life: 0.7, size: 1.9, gravity: 0, drag: 3, spread: 1.3 });
            this.fx.emit(nx, Math.max(0.5, ny), nz, { count: 10, shape: 'shard', color: 0xb8bec6, color2: 0x5d636c, speed: 9, life: 0.7, size: 1.1, gravity: -16, spin: 10 });
            const heavy = th.prop.type === 'car';
            th.prop.hp = 0; th.prop.mesh.position.set(nx, Math.max(0, ny), nz);
            this.breakProp(th.prop, 'thrown');                       // it breaks (and pays) like any other prop
            this.hitProps(nx, nz, heavy ? 3.4 : 2.4, heavy ? 320 : 120, 'thrown');
          }
        } else {
          // soft drop: it just lands where the grip failed
          if (th.kind === 'bot') {
            th.bot.held = false;
            th.bot.ch.altitude = 0;
            th.bot.ch.setHeld(false);
            th.bot.repath = 1.5;
            this.fx.emit(nx, 0.4, nz, { count: 5, shape: 'puff', color: FXC.dust, color2: FXC.dustDeep, speed: 3, life: 0.45, size: 1.3, gravity: 0, drag: 3 });
          } else {
            th.prop.mesh.position.y = this.world.groundHeightAt(nx, nz);
            th.prop.mesh.rotation.x = 0;
            th.prop.busy = false;
          }
        }
        this.thrown.splice(i, 1);
      }
    }
  }

  revealDisguise(ambush = false) {
    const P = this.player, ch = P.ch;
    if (!ch.propMesh && !ch.disguise) return;
    P.disguiseUntil = 0;
    ch.undisguise();
    this.poof(ch.pos.x, 1.2, ch.pos.z, FXC.pink, FXC.pinkDeep, 10);
    SFX.morph();
    // bursting out of a disguise at someone drops them in one blow
    if (ambush) P.ambushUntil = now() + 1.2;
  }

  superheroLanding(carry = null) {
    const P = this.player, ch = P.ch;
    ch.landing();
    SFX.landing();
    this.fx.addShake(1.1);
    this.cam.landing();
    this.hitstop(0.3, 0.28);
    this.atmos.flash(ch.pos.x, 1.5, ch.pos.z, FXC.gold, 34, 0.8, 24);
    this.atmos.kickFringe(0.045);
    this.vfx.landing(ch.pos.x, ch.pos.z);
    if (!this.atmos.grade) this.ui.flash();   // the impact frame does this properly when the post chain runs
    this.fx.ring(ch.pos.x, ch.pos.z, { color: FXC.gold, maxR: 9, dur: 0.7, burst: true });
    this.fx.ring(ch.pos.x, ch.pos.z, { color: FXC.white, maxR: 5, dur: 0.5 });
    this.dustRing(ch.pos.x, ch.pos.z, FXC.dust, FXC.dustDeep, 18, 10);
    this.fx.emit(ch.pos.x, 0.6, ch.pos.z, { count: 12, shape: 'shard', color: 0xb8bec6, color2: 0x5d636c, speed: 11, life: 0.8, size: 1.2, gravity: -18, spin: 10 });
    this.fx.burst(ch.pos.x, 1.0, ch.pos.z, { color: FXC.gold, size: 3.4, dur: 0.26 });
    this.bam(ch.pos.x, 1.6, ch.pos.z, 'boom', 1.3);
    if (carry?.ch.alive) {
      // the one you carried takes the whole of it
      carry.held = false; carry.ch.altitude = 0; carry.ch.setHeld(false);
      this.energy.scar(ch.pos.x, this.world.groundHeightAt(ch.pos.x, ch.pos.z), ch.pos.z, { kind: 'crater', size: 9, dur: 9, heat: 3 });
      this.killBot(carry, { byPlayer: true, cause: 'slam' });
    }
    const R = carry ? 5.5 : CONFIG.LANDING_RADIUS;
    for (const b of [...this.bots]) {
      if (b.ch.alive && !b.held && b.ch.pos.distanceTo(ch.pos) < R && samePlane(b.ch, ch)) this.killBot(b, { byPlayer: true });
    }
    this.hitProps(ch.pos.x, ch.pos.z, R * 0.8, 400, 'slam');
  }

  // ================= PICKUPS =================

  applyItem(it) {
    const P = this.player, t = now();
    SFX.pickup();
    this.vfx.item(it.x, it.z, (it.kind === 'pill' ? PILL_COLORS : POTION_COLORS)[it.def.id] ?? FXC.gold);
    this.ui.announce(it.def.name.toUpperCase(), { dur: 1800, buff: it.def.id });
    if (it.kind === 'pill') {
      if (it.def.id === 'absorb') P.absorbUntil = t + it.def.duration;
      else if (it.def.id === 'twopower') {
        P.twoUntil = t + it.def.duration;
        const others = POWERS.filter((p) => p.id !== P.powerMain.id);
        P.secondPower = pick(others);
        this.ui.announce(`TWO POWERS: ${P.secondPower.name.toUpperCase()}`, { dur: 2200, icon: P.secondPower.id });
      } else if (it.def.id === 'extraswitch') {
        P.switchesLeft++;
        this.ui.setSwitches(P.switchesLeft);
      }
    } else {
      SFX.potion();
      if (it.def.id === 'enlarge') {
        P.enlargeUntil = t + it.def.duration;
        P.ch.scaleTarget = 2.3;
        SFX.grow();
        this.vfx.enlarge(P.ch.pos.x, P.ch.pos.z);
        this.fx.addShake(0.4);
      } else if (it.def.id === 'fireball') {
        P.fireballArmed = true;
        this.ui.announce('☄ FIREBALL ARMED — ATTACK TO LAUNCH', { dur: 2600 });
      } else if (it.def.id === 'landing') {
        // straight up, a beat to steer, then down like a meteor onto whatever you aim at
        P.meteor = { phase: 'up', t: 0, ringT: 0 };
        this.cancelTelekinesis(true);
        this.ui.announce('SUPERHERO LANDING — STEER YOUR DROP', { dur: 2200 });
        SFX.whoosh();
        this.fx.ring(P.ch.pos.x, P.ch.pos.z, { color: FXC.gold, maxR: 4, dur: 0.4 });
        this.dustRing(P.ch.pos.x, P.ch.pos.z, FXC.dust, FXC.dustDeep, 10, 5);
        this.vfx.meteorLaunch(P.ch.pos.x, P.ch.pos.z);
      }
    }
  }

  // ================= DAMAGE / DEATH =================

  damagePlayer(amount, byBot) {
    const P = this.player;
    if (!P || !P.ch.alive || this.state !== 'playing') return;
    const t = now();
    if (t < P.invulnUntil) return;

    P.ch.hp -= amount;
    P.ch.hitReaction();
    SFX.hurt();
    this.cam.hurt(byBot ? byBot.ch.pos.x : P.ch.pos.x + rand(-1, 1), byBot ? byBot.ch.pos.z : P.ch.pos.z + rand(-1, 1));
    this.fx.addShake(0.3);
    this.fx.emit(P.ch.pos.x, 1.4 + P.ch.altitude, P.ch.pos.z, { count: 6, shape: 'spark', color: FXC.hurt, color2: FXC.hurtDeep, speed: 4, life: 0.4, size: 1.2 });
    this.fx.burst(P.ch.pos.x, 1.4 + P.ch.altitude, P.ch.pos.z, { color: FXC.hurt, size: 1.4 });
    this.vfx.hurt(P.ch.pos.x, 1.4 + P.ch.altitude, P.ch.pos.z);
    if (P.ch.propMesh && !P.super) this.revealDisguise();   // a bin that says "oof" is no longer a bin
    if (P.ch.hp > 0) this.bam(P.ch.pos.x, 1.6 + P.ch.altitude, P.ch.pos.z, 'hurt');

    if (P.ch.hp <= 0) {
      if (byBot?.hunter && this.director.phase === 'strike') {
        this.bam(P.ch.pos.x, 1.6 + P.ch.altitude, P.ch.pos.z, 'kill', 1.4);
        this.playerDeath(byBot);
        return;
      }
      // The house never lets a random mob end your run: you always slip away.
      P.ch.hp = 1;
      if (t > P.adrenalineReady) {
        P.adrenalineReady = t + CONFIG.ADRENALINE_COOLDOWN;
        P.invulnUntil = t + 1.6;
        P.speedUntil = Math.max(P.speedUntil, t + 1.6);
        this.slowmoUntil = performance.now() / 1000 + 0.7;
        this.timescale = 0.35;
        this.ui.announce('ADRENALINE RUSH', { dur: 1400 });
        this.cam.adrenaline();
        this.vfx.adrenaline(P.ch.pos.x, 1.3 + P.ch.altitude, P.ch.pos.z);
        this.ui.flash();
        SFX.whoosh();
        if (byBot) { byBot.target = null; byBot.repath = 4; }
      } else {
        P.invulnUntil = t + 0.9;
      }
    }
  }

  // ================= THE HUNT =================
  // The director never announces itself. As the total nears the target a
  // couple of nearby bots are told to hang around the player; when it lands,
  // they attack like any aggressive bot would — only tougher, faster, and
  // not fooled by disguises. If the player keeps slipping away the pressure
  // escalates (fireballs, enlarged reinforcements, finally blinking in).

  // A spot near the player but out of the camera's view.
  hiddenSpotNear(p, minR, maxR) {
    for (let i = 0; i < 8; i++) {
      // behind the camera: the lens looks along +viewYaw, so step back along it
      const ang = (this.state === 'playing' ? this.cam.viewYaw : this.camYaw) + rand(-1.3, 1.3);
      const r = rand(minR, maxR);
      const x = p.x - Math.sin(ang) * r, z = p.z - Math.cos(ang) * r;
      if (!this.world.isBlocked(x, z, 0.9)) return { x, z };
    }
    return this.world.randomOpenPos(p, minR, maxR);
  }

  assignHunters(n) {
    if (!this.player) return;
    const pp = this.player.ch.pos;
    const counter = counterPowerFor(this.player.powerMain.id);
    const cands = this.bots
      .filter((b) => b.ch.alive && !b.hunter && !b.held)
      .map((b) => ({ b, d: b.ch.pos.distanceTo(pp) - (b.power.id === counter.id ? 12 : 0) }))
      .filter((c) => c.d < 70)
      .sort((a, b) => a.d - b.d);
    while (this.hunters.length < n) {
      let b = cands.shift()?.b;
      if (!b) {
        const s = this.hiddenSpotNear(pp, 22, 40);
        b = this.spawnBot({ pos: s });
        if (Math.random() < 0.6) { b.power = counter; b.ch.setPower(counter); }
      }
      b.hunter = true;
      b.aggressive = true;
      b.stalkCd = 0;
      b.farT = 0;
      b.target = null;
      this.hunters.push(b);
    }
  }

  beginStrike() {
    this.strikeT = 0;
    this.hunterFireCd = 1.5;
    this.assignHunters(CONFIG.HUNTER_COUNT);
    for (const b of this.hunters) this.armHunter(b);
  }

  armHunter(b) {
    b.hp = Math.max(b.hp, CONFIG.HUNTER_HP);
    b.target = 'player';
    b.attackCd = Math.min(b.attackCd, 0.3);
    if (this.strikeT > CONFIG.HUNTER_GIANT_AT) b.ch.scaleTarget = 2.0;
  }

  relocateHunter(b, blink) {
    const p = this.player.ch.pos;
    const s = blink ? this.world.randomOpenPos(p, 3, 6) : this.hiddenSpotNear(p, 14, 22);
    if (blink) {
      this.poof(b.ch.pos.x, 1.1, b.ch.pos.z, FXC.tele, FXC.teleDeep, 8);
      SFX.teleport();
    }
    const ox = b.ch.pos.x, oz = b.ch.pos.z;
    b.ch.pos.set(s.x, 0, s.z);
    b.ch.altitude = this.player.ch.altitude > 2 ? this.player.ch.altitude : 0;
    if (blink) { this.poof(s.x, 1.1, s.z, FXC.tele, FXC.teleDeep, 8); this.vfx.blink(ox, oz, s.x, s.z); }
  }

  updateHunt(dt) {
    if (this.director.phase !== 'strike' || !this.player?.ch.alive) return;
    this.strikeT += dt;
    const P = this.player, pp = P.ch.pos;

    // keep the pressure on: replace fallen hunters, add muscle over time
    this.hunters = this.hunters.filter((b) => b.ch.alive);
    const want = CONFIG.HUNTER_COUNT + (this.strikeT > CONFIG.HUNTER_GIANT_AT ? 2 : 0);
    if (this.hunters.length < want) {
      this.hunterRefill -= dt;
      if (this.hunterRefill <= 0) {
        this.hunterRefill = 1.5;
        const before = this.hunters.length;
        this.assignHunters(Math.min(want, before + 1));
        for (const b of this.hunters.slice(before)) this.armHunter(b);
      }
    }
    if (this.strikeT > CONFIG.HUNTER_GIANT_AT) {
      for (const b of this.hunters) if (b.ch.scaleTarget < 2) b.ch.scaleTarget = 2.0;
    }

    // ranged pressure once the chase drags on
    if (this.strikeT > CONFIG.HUNTER_FIREBALL_AT) {
      this.hunterFireCd -= dt;
      if (this.hunterFireCd <= 0) {
        const shooter = this.hunters.find((b) => {
          const d = b.ch.pos.distanceTo(pp);
          return d > 4 && d < 30 && !b.ch.attacking && !b.held && !this.stop && !(b.allyUntil > this.time) && !(b.dazeUntil > this.time);
        });
        if (shooter) {
          this.hunterFireCd = rand(2.2, 3.5);
          this.botFireball(shooter);
        }
      }
    }
  }

  botFireball(b) {
    const P = this.player;
    const from = b.ch.pos.clone().setY(1.4 + b.ch.feetY);
    const to = P.ch.pos.clone().setY(1.2 + P.ch.feetY);
    const dir = to.sub(from).normalize();
    b.ch.yaw = Math.atan2(dir.x, dir.z);
    b.ch.cast('pyro');
    SFX.fireball();
    this.projectiles = this.projectiles || [];
    this.projectiles.push({ pos: from, dir, speed: 22, life: 2.4, r: 0, owner: 'bot', bot: b, homing: 2.2 });
  }

  clearHunters() {
    for (const b of this.bots) {
      if (b.hunter) { b.hunter = false; b.hp = Math.min(b.hp, 100); b.ch.scaleTarget = 1; b.target = null; }
    }
    this.hunters = [];
    this.strikeT = 0;
    this.hunterRefill = 0;
  }

  playerDeath(killer) {
    const P = this.player;
    this.cancelTelekinesis(true);
    this.cancelSuper();
    P.ch.alive = false;
    P.blocking = false; P.blockHeld = false; P.ch.guard(false);
    P.ch.vel.set(0, 0, 0);
    P.ch.flying = false;
    P.meteor = null; P.ch.dive = false;
    P.ch.die(P.ch.altitude > 0.3 ? 'fly' : this.deathKindFor(P.ch, killer?.ch, 'attack'));
    P.body = this.makeCorpse(P.ch);
    P.assist = null; P.hop = null; P.ch.rootScale = 1;
    this.state = 'dying';
    this.deathT = 0;
    this.deathKiller = killer;
    this.controls.setEnabled(false);
    this.ui.closeSwitch();
    this.timescale = 0.3;
    this.slowmoUntil = performance.now() / 1000 + 2.0;
    SFX.death();
    this.fx.addShake(1.2);
    if (!this.atmos.grade) this.ui.flash();
    const c = P.ch.pos;
    const kc = killer ? killer.power.color : FXC.hurt;
    this.fx.emit(c.x, 1.4 + P.ch.altitude, c.z, { count: 22, shape: 'spark', color: kc, color2: deep(kc), speed: 9, life: 1.0, size: 1.6, spin: 6 });
    this.fx.emit(c.x, 1.2 + P.ch.altitude, c.z, { count: 10, shape: 'puff', color: FXC.white, color2: kc, speed: 3.5, life: 0.9, size: 2.2, gravity: 0.5, drag: 3 });
    this.fx.burst(c.x, 1.4 + P.ch.altitude, c.z, { color: FXC.hurt, size: 3, dur: 0.3 });
    this.fx.ring(c.x, c.z, { color: FXC.hurt, maxR: 7, dur: 0.8, burst: true });
    this.vfx.death(c.x, 1.3 + P.ch.altitude, c.z);
    this.world.setXray(false);
    this.collectibles.setXray(false);
  }

  // What the HUD shows, and what Ragency is told, in one place.
  syncTotal() {
    const shown = this.director.shown;
    if (shown === this.shownTotal) return;
    const up = shown > this.shownTotal;
    this.shownTotal = shown;
    this.ui.setTotal(shown, this.director.mult, up);
    this.platform.showWin(shown);
  }

  async finishRound() {
    if (this.state === 'results') return;
    // A run only ends once the total has reached the round's payout (only
    // the hunters, who strike after that, can finish you). Guard it anyway,
    // so what the player sees always matches what the server pays.
    if (!this.director.targetReached) {
      this.platform.log('warn', 'round_ended_short', { shown: this.director.shown, payout: this.director.target });
      this.director.addWinnings(this.director.target);
    }
    this.syncTotal();
    const payout = this.director.endRound();
    const win = payout >= this.director.bet;
    const rows = this.leaderboardRows();
    const place = rows.find((r) => r.me)?.rank ?? this.bots.length + 1;
    if (win) SFX.cashout();
    this.ui.showResults({
      payout,
      mult: this.director.mult,
      kills: this.player.kills,
      tokens: this.player.tokens,
      place,
      killerName: this.deathKiller?.ch.name,
      killerPower: this.deathKiller?.power.name,
      win,
    });
    this.state = 'results';
    await this.collectRound();
  }

  // Report the played-out round and collect it: the server pays the win.
  // A failed collect keeps the results up with a retry (safe to repeat).
  async collectRound() {
    this.ui.setResultsCollecting();
    try {
      const r = await this.platform.finish({ score: this.player?.kills ?? 0 });
      this.ui.setResultsCollected(r ? r.balance : this.platform.balance);
    } catch (e) {
      if (e.kind === 'retry') this.ui.setResultsCollectFailed(e.message, () => this.collectRound());
      else this.platformFailed(e);
    }
  }

  backToMenu() {
    this.cancelTelekinesis(true);
    this.cancelSuper();
    this.resetLiving(true);
    this.clearSpires();
    this.world.clearSmashes();
    this.geysers.length = 0;
    for (const th of this.thrown) {
      if (th.kind === 'bot' && th.bot.ch.alive) { th.bot.held = false; th.bot.ch.altitude = 0; th.bot.ch.setHeld(false); }
      if (th.kind === 'prop' && th.prop.alive) { th.prop.busy = false; th.prop.mesh.position.y = th.prop.baseY || 0; }
    }
    this.thrown = [];
    this.pendingHits = [];
    for (const c of this.corpses) c.ch.dispose();
    this.corpses = [];
    if (this.player) { this.player.ch.dispose(); this.player = null; }
    this.clearHunters();
    for (const c of this.clones) c.ch.dispose();
    this.clones = [];
    this.state = 'menu';
    this.attractBot = null;
    this.attractTimer = 0;
    this.ui.showMenu();
    this.enterMenu();
  }

  // Height a flyer needs to clear whatever is under it and just ahead of it
  // (0 when the way is open). dx/dz is the horizontal heading, any length.
  flightCeiling(ch, dx, dz) {
    const d = Math.hypot(dx, dz);
    const ux = d > 0.05 ? dx / d : Math.sin(ch.yaw), uz = d > 0.05 ? dz / d : Math.cos(ch.yaw);
    const px = -uz, pz = ux;   // sideways, to sample a little wider than a point
    let h = 0;
    const steps = d > 0.05 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.2];
    for (const s of steps) {
      const ax = ch.pos.x + ux * s * CONFIG.FLIGHT_LOOKAHEAD, az = ch.pos.z + uz * s * CONFIG.FLIGHT_LOOKAHEAD;
      for (const side of [-0.9, 0, 0.9]) {
        h = Math.max(h, this.world.buildingHeightAt(ax + px * side, az + pz * side));
      }
    }
    return h > 0 ? h + CONFIG.FLIGHT_CLEARANCE : 0;
  }

  // ================= PLAYER UPDATE =================

  updatePlayer(dt, input) {
    const P = this.player, ch = P.ch;
    if (!ch.alive) return;
    const t = now();
    this.updateBlock(dt);

    // camera-relative movement: W/S along the view axis, joystick strafes
    const speedBoost = (P.speedUntil > t ? 2.4 : 1) * (P.enlargeUntil > t ? 1.2 : 1);
    const flySpeed = P.meteor ? 1.6 : P.flying ? 1.35 : 1;
    const spd = CONFIG.PLAYER_SPEED * speedBoost * flySpeed;
    const sin = Math.sin(this.camYaw), cos = Math.cos(this.camYaw);
    const mx = -input.moveX * cos + input.moveZ * sin;
    const mz = input.moveX * sin + input.moveZ * cos;
    const wants = Math.hypot(mx, mz) > 0.05;

    // Attacks, casts, flinches and landings move the body themselves (root
    // motion), so steering is held back until they reach their cancel point.
    const gate = ch.motionGate(wants);
    let allow = gate.scale;
    if (P.tk || P.super?.plant) allow = 0;                // channelling telekinesis / a finisher: planted
    else if (P.flameUntil > t) allow = Math.min(allow, 0.35);   // pouring flame: a slow walk
    if (P.blocking) allow = Math.min(allow, CONFIG.BLOCK_MOVE);  // covering up: a walk
    P.moveK = P.moveK ?? 1;
    P.moveK += (allow - P.moveK) * Math.min(1, dt * (allow < P.moveK ? 18 : 8));
    const moving = wants && P.moveK > 0.05;
    // where the player is steering (not while backpedalling, which faces ahead)
    const backpedal = !input.free && input.moveZ < -0.2 && Math.abs(input.moveX) < 0.5;
    P.moveDir = wants && !backpedal ? Math.atan2(mx, mz) : null;
    // the raw stick, for anything that drives itself (the Road Rage car)
    const st = P.steer || (P.steer = {});
    st.x = mx; st.z = mz; st.on = wants; st.back = backpedal;

    // a disguised prop that moves is just a hero again
    if (ch.propMesh && moving && !P.super) this.revealDisguise();

    ch.vel.set(mx * spd * P.moveK, 0, mz * spd * P.moveK);
    ch.pos.x += ch.vel.x * dt;
    ch.pos.z += ch.vel.z * dt;
    // backpedalling keeps you facing the camera and plays the backward clips
    // (a controller stick turns the hero to run any way, as in most action games)
    const backward = backpedal;
    ch.backward = backward && moving && gate.turn;
    if ((gate.aim || (P.flameUntil > t && !gate.turn)) && wants) {
      // holding telekinesis / pouring flame: planted, but steering turns the
      // hero to aim (quickly for telekinesis, a slow sweep for the flame)
      let dy = Math.atan2(mx, mz) - ch.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      ch.yaw += dy * Math.min(1, dt * (gate.aim ? 6 : 2.5));
    } else if (!gate.turn) {
      // mid-swing / mid-cast: committed to the direction the move started in
    } else if (moving) {
      const targetYaw = backward ? this.camYaw : Math.atan2(mx, mz);
      let dy = targetYaw - ch.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      ch.yaw += dy * Math.min(1, dt * 10);
    } else if (input.turn) {
      // turning in place rotates the hero with the camera
      let dy = this.camYaw - ch.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      ch.yaw += dy * Math.min(1, dt * 6);
    }
    this.blockFace(dt, moving, mx, mz);

    // altitude / flight
    P.prevAlt = ch.altitude;
    // flying pose while flight is on, and while gliding back down after it ends
    ch.flying = (P.flying && P.powerMain.id === 'flight') || (ch.flying && ch.altitude > 0.4);
    ch.bank += ((input.turn * 0.9 + input.look * 6) - ch.bank) * Math.min(1, dt * 4);
    if (P.meteor) {
      const m = P.meteor;
      m.t += dt;
      this.vfx.meteor(ch, m.phase, dt);
      ch.flying = true;   // float pose on the way up, prone dive on the way down
      const apex = m.apex ?? CONFIG.METEOR_APEX, upT = m.carry ? 0.55 : CONFIG.METEOR_UP_TIME, hangT = m.carry ? 0.5 : CONFIG.METEOR_HANG_TIME;
      if (m.phase === 'up') {
        ch.altitude = Math.min(apex, ch.altitude + dt * apex / upT);
        if (m.t >= upT) { m.phase = 'hang'; m.t = 0; }
      } else if (m.phase === 'hang') {
        ch.altitude = apex + Math.sin(m.t * 6) * 0.15;
        if (m.t >= hangT) { m.phase = 'down'; m.t = 0; ch.dive = true; SFX.whoosh(); }
      } else {
        ch.altitude -= dt * CONFIG.METEOR_FALL_SPEED;
        this.fx.emitDir(ch.pos.x, ch.altitude + 1, ch.pos.z, this._v1.set(0, 1, 0), { count: 3, shape: 'flame', color: FXC.fireHot, color2: FXC.fireDeep, speed: 6, life: 0.4, size: 2.4, cone: 0.25, jitter: 0.3 });
        this.fx.emitDir(ch.pos.x, ch.altitude + 1, ch.pos.z, this._v1.set(0, 1, 0), { count: 1, shape: 'streak', color: FXC.gold, color2: FXC.goldDeep, speed: 10, life: 0.3, size: 1.4, cone: 0.1, jitter: 0.5 });
        if (ch.altitude <= 0) {
          ch.altitude = 0;
          ch.dive = false;
          P.meteor = null;
          this.superheroLanding(m.carry);
        }
      }
      if (m.carry) this.carryVictim(m, ch);
      // pulse the impact zone on the ground under you while you steer
      if (P.meteor && m.phase !== 'up') {
        m.ringT -= dt;
        if (m.ringT <= 0) { m.ringT = 0.22; this.fx.ring(ch.pos.x, ch.pos.z, { color: 0xffd166, maxR: m.carry ? 5.5 : CONFIG.LANDING_RADIUS, dur: 0.3 }); }
      }
    } else if (P.flying && P.powerMain.id === 'flight') {
      // cruise at the flight deck, but climb over anything taller in the way and
      // settle back down once it's behind you
      const want = Math.max(CONFIG.FLIGHT_DECK, this.flightCeiling(ch, mx, mz));
      if (ch.altitude < want) ch.altitude = Math.min(want, ch.altitude + dt * CONFIG.FLIGHT_CLIMB);
      else ch.altitude = Math.max(want, ch.altitude - dt * CONFIG.FLIGHT_DESCEND);
      if (moving) this.vfx.flying(ch);
      if (Math.random() < 0.6) {
        this.fx.emitDir(ch.pos.x, ch.altitude + 0.4, ch.pos.z, this._v1.set(-mx, 0, -mz),
          { count: 1, shape: 'streak', color: FXC.sky, color2: FXC.skyDeep, speed: 6, life: 0.35, size: 1.3, cone: 0.15, jitter: 0.35 });
      }
    } else if (ch.altitude > 0) {
      ch.altitude = Math.max(0, ch.altitude - dt * 16);
      if (ch.altitude === 0 && P.prevAlt > 3.5) {
        this.fx.ring(ch.pos.x, ch.pos.z, { color: FXC.white, maxR: 3, dur: 0.4 }); this.dustRing(ch.pos.x, ch.pos.z, FXC.dust, FXC.dustDeep, 8, 4); this.fx.addShake(0.3); SFX.punch();
      }
    }
    this.updateMelee(dt);
    this.world.resolve(ch.pos, 0.6 * ch.curScale, ch.altitude);

    // speed streaks
    if (P.speedUntil > t && moving) {
      this.vfx.speeding(ch, dt);
      this.fx.emitDir(ch.pos.x, 0.9, ch.pos.z, this._v1.set(-mx, 0.05, -mz),
        { count: 1, shape: 'streak', color: FXC.speed, color2: FXC.speedDeep, speed: 8, life: 0.3, size: 1.5, cone: 0.1, jitter: 0.5 });
      if (Math.random() < 0.35) this.fx.emit(ch.pos.x, 0.3, ch.pos.z, { count: 1, shape: 'puff', color: FXC.dust, color2: FXC.dustDeep, speed: 0.5, life: 0.4, size: 1.1, gravity: 0, drag: 3 });
    }

    // flame cone (pyrokinesis channel)
    if (P.flameUntil > t) {
      const fxd = this._v1.set(Math.sin(ch.yaw), 0.05, Math.cos(ch.yaw));
      this.vfx.flame(ch, fxd, dt);
      this.fx.emitDir(ch.pos.x + fxd.x, 1.3 + ch.altitude, ch.pos.z + fxd.z, fxd,
        { count: 6, shape: 'flame', color: FXC.fireHot, color2: FXC.fireDeep, speed: 15, life: 0.5, size: 2.6, cone: 0.22, gravity: 3 });
      this.fx.emitDir(ch.pos.x + fxd.x, 1.3 + ch.altitude, ch.pos.z + fxd.z, fxd,
        { count: 2, shape: 'flame', color: FXC.white, color2: FXC.fire, speed: 12, life: 0.3, size: 1.8, cone: 0.15 });
      if (Math.random() < 0.3) this.fx.emitDir(ch.pos.x + fxd.x * 3, 1.8 + ch.altitude, ch.pos.z + fxd.z * 3, fxd,
        { count: 1, shape: 'puff', color: FXC.smoke, color2: FXC.smokeDark, speed: 5, life: 0.8, size: 1.6, cone: 0.3, gravity: 2, drag: 2, grow: 2.2 });
      for (const b of [...this.bots]) {
        if (!b.ch.alive || b.held) continue;
        const dx = b.ch.pos.x - ch.pos.x, dz = b.ch.pos.z - ch.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 8.5 && (dx * fxd.x + dz * fxd.z) / (d || 1) > 0.72 && samePlane(b.ch, ch)) {
          this.killBot(b, { byPlayer: true, cause: 'fire' });
        }
      }
      // ...and whatever on the street will burn (or melt)
      for (const d of [2.2, 4.6, 7]) this.hitProps(ch.pos.x + fxd.x * d, ch.pos.z + fxd.z * d, 1.5, 150 * dt, 'fire');
    }

    // timed effects wearing off
    ch.setOpacity(P.invisUntil > t ? 0.15 : 1);
    if (P.disguiseUntil > 0 && P.disguiseUntil < t && (ch.disguise || ch.propMesh)) this.revealDisguise();
    if (P.xrayUntil > 0 && P.xrayUntil < t) {
      P.xrayUntil = 0;
      this.world.setXray(false);
      this.collectibles.setXray(false);
    }
    if (P.enlargeUntil > 0 && P.enlargeUntil < t) { P.enlargeUntil = 0; ch.scaleTarget = 1; }
    if (P.twoUntil > 0 && P.twoUntil < t) { P.twoUntil = 0; P.secondPower = null; }

    // hp regen
    ch.hp = Math.min(ch.maxHp, ch.hp + CONFIG.HP_REGEN * dt);

    // pickups
    const reach = 1.7 * ch.curScale;
    const got = this.collectibles.collectTokens(ch.pos.x, ch.pos.z, reach);
    if (got > 0) {
      P.tokens += got;
      this.vfx.token(ch.pos.x, ch.pos.z);
      const gain = this.director.earn(got * this.director.bet * CONFIG.TOKEN_VALUE, 'token');
      SFX.coin();
      if (gain > 0) {
        const s = this.project(this._v1.set(ch.pos.x, 1.5, ch.pos.z));
        if (s) this.ui.popup(s.x, s.y, '+' + this.platform.format(gain));
      }
    }
    const item = this.collectibles.collectItem(ch.pos.x, ch.pos.z, reach + 0.4);
    if (item) this.applyItem(item);

    // giant crush: walking over bots while enlarged
    if (ch.curScale > 1.5) {
      for (const b of [...this.bots]) {
        if (b.ch.alive && !b.held && b.ch.curScale < 1.5 && b.ch.pos.distanceTo(ch.pos) < 1.9 * ch.curScale && samePlane(b.ch, ch)) {
          this.killBot(b, { byPlayer: true, cause: 'squish' });
          this.fx.addShake(0.3);
        }
      }
      if (ch.vel.lengthSq() > 1) this.hitProps(ch.pos.x, ch.pos.z, 1.3 * ch.curScale, 900 * dt, 'stomp');
    }

    ch.update(dt, this.time);
    if (ch.rootMoved) this.world.resolve(ch.pos, 0.6 * ch.curScale, ch.altitude);
  }

  updateClones(dt) {
    const t = now();
    for (let i = this.clones.length - 1; i >= 0; i--) {
      const c = this.clones[i];
      if (t > c.until) {
        this.poof(c.ch.pos.x, 1.0, c.ch.pos.z, FXC.dupe, FXC.dupeDeep, 8);
        c.ch.dispose();
        this.clones.splice(i, 1);
        continue;
      }
      c.repath -= dt;
      c.attackCd -= dt;
      if (c.mob && this.mobThink(c, dt)) continue;          // the Mob finisher's copies think for themselves
      if (!c.mob && (c.repath <= 0 || !c.target?.ch.alive)) {
        c.repath = 1;
        let best = null, bestD = 26;
        for (const b of this.bots) {
          if (!b.ch.alive || b.held) continue;
          const d = c.ch.pos.distanceTo(b.ch.pos);
          if (d < bestD) { best = b; bestD = d; }
        }
        c.target = best;
      }
      if (c.target) {
        const dx = c.target.ch.pos.x - c.ch.pos.x, dz = c.target.ch.pos.z - c.ch.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > (c.mob ? 2.1 : 1.8)) {
          const gate = c.ch.motionGate(true), sp = (c.mob ? 12 : 8.5) * gate.scale;
          c.ch.vel.set((dx / d) * sp, 0, (dz / d) * sp);
          c.ch.pos.x += c.ch.vel.x * dt;
          c.ch.pos.z += c.ch.vel.z * dt;
          if (gate.turn) c.ch.yaw = Math.atan2(dx, dz);
          this.world.resolve(c.ch.pos, 0.55, 0);
        } else if (c.attackCd <= 0 && !c.ch.attacking) {
          const mv = c.ch.startAttack();
          c.attackCd = mv.duration + 0.3;
          for (const at of mv.hits) {
            this.pendingHits.push({ at: this.time + at, owner: 'clone', clone: c, target: c.target, damage: mv.damage * 0.8, range: mv.range });
          }
        }
      } else {
        c.ch.vel.set(0, 0, 0);
      }
      c.ch.update(dt, this.time);
      if (c.ch.rootMoved) this.world.resolve(c.ch.pos, 0.55, 0);
    }
  }

  // ================= CAMERA =================

  updateCameraPlay(dt, input) {
    this.cam.update(dt, input);
  }

  updateCameraMenu(dt) {
    this.attractTimer -= dt;
    if (this.attractTimer <= 0 || !this.attractBot?.ch.alive) {
      this.attractTimer = rand(7, 11);
      const candidates = this.bots.filter((b) => b.ch.alive);
      this.attractBot = candidates.length ? pick(candidates) : null;
      this.attractAngle = rand(0, Math.PI * 2);
    }
    if (!this.attractBot) return;
    this.attractAngle += dt * 0.1;
    const p = this.attractBot.ch.pos;
    // a slow, low documentary orbit round whoever is out on the streets
    const r = 10.5;
    this._v2.set(
      p.x + Math.cos(this.attractAngle) * r,
      2.6 + Math.sin(this.time * 0.23) * 1.6 + this.attractBot.ch.altitude,
      p.z + Math.sin(this.attractAngle) * r
    );
    safeLerp(this.camPos, this._v2, Math.min(1, dt * 1.2));
    safeLerp(this.camTarget, this._v2.set(p.x, this.attractBot.ch.altitude + 1.5, p.z), Math.min(1, dt * 2.5));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
    this.camera.fov += (this.baseFov - this.camera.fov) * Math.min(1, dt);
    this.camera.updateProjectionMatrix();
  }

  updateCameraDeath(dt) {
    this.deathT += dt;
    this.cam.updateDeath(Math.min(dt, 0.05), this.deathT);
  }

  // Name tags are world-sized sprites. With the lens this close they'd fill the
  // frame, so under ~18 m they hold a fixed on-screen size, and your own tag
  // only shows once the camera pulls well back (the ring marks you up close).
  updateLabels() {
    const cp = this.camera.position;
    const one = (ch, mine) => {
      const l = ch?.label;
      if (!l) return;
      const d = Math.hypot(ch.pos.x - cp.x, ch.altitude + ch.heightM - cp.y, ch.pos.z - cp.z);
      let k = Math.min(1, d / 18);
      if (mine) k *= clamp((d - 8) / 5, 0, 1);
      l.scale.set(3.4 * k + 1e-4, 0.85 * k + 1e-4, 1);
    };
    for (const b of this.bots) one(b.ch, false);
    for (const c of this.clones) one(c.ch, true);
    if (this.player) one(this.player.ch, true);
  }

  // ================= LEADERBOARD =================

  leaderboardRows() {
    const entries = this.bots
      .map((b) => ({ name: b.ch.name, score: b.score * this.director.bet * 0.02 + b.score, me: false }));
    if (this.player && this.state !== 'menu') {
      entries.push({ name: 'You', score: this.director.shown, me: true });
    }
    entries.sort((a, b) => b.score - a.score);
    const rows = entries.slice(0, 6).map((e, i) => ({ ...e, rank: i + 1 }));
    const meIdx = entries.findIndex((e) => e.me);
    if (meIdx >= 6) rows.push({ ...entries[meIdx], rank: meIdx + 1 });
    return rows.length ? rows : [];
  }

  // ================= MAIN UPDATE =================

  update(rawDt) {
    // (never negative: the first frame's timestamp can precede the loop's start)
    const dt = Math.max(0, Math.min(rawDt, 0.05)) * this.timescale * (performance.now() / 1000 < this.pauseUntil ? 0.05 : 1);
    this.time += dt;
    this.rawDt = Math.max(0, Math.min(rawDt, 0.05));

    if (this.timescale < 1 && performance.now() / 1000 > this.slowmoUntil && this.state !== 'dying') {
      this.timescale = Math.min(1, this.timescale + rawDt * 2);
    }

    // stream the world around the action
    this.world.update(this.focusPos, dt);

    // (the lobby is a studio: the city and everyone in it are put away and wait)
    const lobby = this.state === 'menu';
    // (turned, dazed, lofted, stopped...: powers2.js answers for those before the bot thinks for itself)
    if (!lobby) for (const b of [...this.bots]) { b.allied = 0; if (!this.botOverride(b, dt)) this.updateBot(b, dt); }
    const stopped = !!this.stop && !this.stop.releasing;     // Time Stop: nothing of theirs moves
    for (let i = this.pendingRespawns.length - 1; i >= 0 && !lobby; i--) {
      this.pendingRespawns[i] -= dt;
      if (this.pendingRespawns[i] <= 0) {
        this.pendingRespawns.splice(i, 1);
        if (this.bots.length < CONFIG.BOT_COUNT + (this.director.phase === 'strike' ? 2 : 0)) this.spawnBot({});
      }
    }
    if (Math.random() < dt * 2 && this.bots.length) {
      const b = pick(this.bots);
      b.score += rand(0.5, 4);
    }

    if (!lobby) this.collectibles.update(dt, this.time);
    if (!stopped) this.updateProjectiles(dt);
    this.updateThrown(dt);
    this.processHits();
    if (!stopped) this.updateCorpses(dt);
    this.updateSpires(dt);
    this.fx.update(dt);
    this.energy.q = this.atmos.lite ? 0.6 : 1;
    this.energy.update(dt);
    this.bams.update(dt);

    const input = this.controls.poll();

    if (this.state === 'playing') {
      this.updatePlayer(dt, input);
      this.updateTelekinesis(dt);
      this.updateSuper(dt);
      this.updateClones(dt);
      this.updateProps(dt);
      this.updatePowers2(dt);
      this.updateLiving(dt);

      // the director decides when your story ends
      const ev = this.director.update(dt);
      if (ev === 'stalk') this.assignHunters(CONFIG.HUNTER_COUNT);
      else if (ev === 'strike') this.beginStrike();
      else if (ev === 'idle') this.ui.announce('SURVIVAL BONUS', { dur: 1600 });
      this.syncTotal();
      this.updateHunt(dt);

      // (Foresight's vision: the world all but stops, but the lens still moves at its own speed)
      this.updateCameraPlay(this.fore?.phase === 'vision' ? this.rawDt : dt, input);

      // HUD
      const P = this.player, t = now();
      this.ui.setHP(P.ch.hp / P.ch.maxHp);
      const main = P.powerMain;
      const cdLeft = Math.max(0, (P.cds[main.id] || 0) - t);
      this.ui.setPowerButton(main, cdLeft / main.cooldown);
      const sup = SUPERS[main.id];
      this.ui.setSuperButton(main, sup, Math.max(0, (P.cds['super:' + main.id] || 0) - t) / sup.cooldown);
      this.lbTimer -= dt;
      if (this.lbTimer <= 0) {
        this.lbTimer = 0.5;
        this.ui.leaderboard(this.leaderboardRows());
        const buffs = [];
        if (P.absorbUntil > t) buffs.push({ buff: 'absorb', label: Math.ceil(P.absorbUntil - t) + 's' });
        if (P.twoUntil > t && P.secondPower) buffs.push({ icon: P.secondPower.id, label: Math.ceil(P.twoUntil - t) + 's' });
        if (P.enlargeUntil > t) buffs.push({ buff: 'enlarge', label: Math.ceil(P.enlargeUntil - t) + 's' });
        if (P.fireballArmed) buffs.push({ buff: 'fireball', label: 'armed' });
        if (P.invisUntil > t) buffs.push({ icon: 'invisibility', label: Math.ceil(P.invisUntil - t) + 's' });
        if (P.super?.id === 'shapeshift') buffs.push({ icon: 'shapeshift', label: 'driving' });
        else if (P.ch.propMesh) buffs.push({ icon: 'shapeshift', label: 'hidden' });
        if (P.tk) buffs.push({ icon: 'telekinesis', label: 'hold' });
        if (this.stop && !this.stop.releasing) buffs.push({ icon: 'chrono', label: Math.max(1, Math.ceil(this.stop.until - this.time)) + 's' });
        if (this.fore) buffs.push({ icon: 'chrono', label: 'foresight' });
        const turned = this.bots.reduce((n, b) => n + (b.allyUntil > this.time ? 1 : 0), 0);
        if (turned) buffs.push({ icon: 'hypnosis', label: '×' + turned });
        if (this.living.length) buffs.push({ icon: 'animation', label: '×' + this.living.length });
        this.ui.setBuffs(buffs);
      }
    } else if (this.state === 'menu') {
      this.updateMenu(dt);
    } else if (this.state === 'results') {
      this.updateCameraMenu(dt);
    } else if (this.state === 'dying') {
      this.updateCameraDeath(rawDt);
      if (this.player.body) this.stepBody(this.player.body, dt);
      this.player.ch.update(dt, this.time);
      if (this.deathT > 3.0) {
        this.timescale = 1;
        this.finishRound();
      }
    }

    // letterbox in for the big moments
    const cine = this.state === 'dying' ? 1 : this.state === 'playing' ? this.cam.cinematic : 0;
    this.ui.setCinematic(cine > 0.35);
    const P = this.player;
    this.atmos.update(dt, { sprint: this.state === 'playing' && P ? this.cam.sprintK : 0 });
    this.atmos.measure(rawDt, this.state === 'playing');
    if (this.state === 'playing' && P && P.flameUntil > now()) {
      // the flame lights up the street around it
      const f = 0.75 + Math.random() * 0.25;
      this.atmos.flash(P.ch.pos.x + Math.sin(P.ch.yaw) * 3, P.ch.altitude + 1.6, P.ch.pos.z + Math.cos(P.ch.yaw) * 3, FXC.fireHot, 16 * f, 0.12, 14);
    }

    this.updateLabels();
    toonify(this.scene, this.camera, this.renderer);
    this.atmos.render();
  }

  project(v) {
    this._v2.copy(v).project(this.camera);
    if (this._v2.z > 1) return null;
    return {
      x: (this._v2.x * 0.5 + 0.5) * this.canvas.clientWidth,
      y: (-this._v2.y * 0.5 + 0.5) * this.canvas.clientHeight,
    };
  }
}

// the larger systems live in their own files and are methods of Game
Object.assign(Game.prototype, combatMethods, superMethods, propMethods, menuMethods, blockMethods, power2Methods, livingMethods);
