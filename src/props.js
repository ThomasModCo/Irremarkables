// Things to use your powers on.
//
//  * Street props break. Bins, benches, hydrants and cars (the same models the
//    world already uses) take damage from blows and powers, burst into debris
//    and pay a few coins. Cars go up in a fireball that catches anyone close;
//    a broken hydrant sprays for a while.
//  * Some finds need a particular power:
//      frozen hoard   coins locked in ice              fire melts it (pyro)
//      burning wreck  a car on fire                    ice puts it out (cryo)
//      rooftop hoard  coins on a tower roof            only a flyer gets there
//      buried cache   hidden until you can see it      x-ray shows it
//      vault          a safe too tough for fists       a finisher, an explosion, a
//                                                      landing, thrown cars or a giant
//
// Every payout goes through the round director (rtp.js), which only paces the
// on-screen total toward the payout the server already fixed for the round.
//
// These are methods of Game (installed onto its prototype by game.js).
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { FXC } from './fx.js';
import { SFX } from './audio.js';
import { makeTokenParts } from './collectibles.js';
import { rand, pick } from './utils.js';

const now = () => performance.now() / 1000;
const PITCH = CONFIG.BLOCK + CONFIG.ROAD;

// hp, payout (x the stake) and debris colours for each breakable street prop
const BREAK = {
  bin: { hp: 30, pay: 0.01, c: 0x5a6470, c2: 0x2e343c },
  bench: { hp: 55, pay: 0.014, c: 0x9a6b3f, c2: 0x5a3d22 },
  hydrant: { hp: 45, pay: 0.02, c: 0xc23a3a, c2: 0x7a1f1f },
  car: { hp: 150, pay: 0.05, c: 0xb8bec6, c2: 0x5d636c },
};
const PAY = { frozen: 0.12, wreck: 0.1, roofCoin: 0.02, buried: 0.1, vault: 0.22 };

export const propMethods = {
  initProps() {
    this.specials = [];
    this.geysers = [];
    this.hintAt = 0;
    const w = this.world;
    w.onChunk = (chunk) => this.seedChunk(chunk);
    w.onChunkGone = (chunk) => this.unseedChunk(chunk);
    for (const chunk of w.chunks.values()) this.seedChunk(chunk);
  },

  coinMesh(tint = null) {
    const parts = this._coin || (this._coin = makeTokenParts());
    const m = new THREE.Mesh(parts.geo, tint ? parts.mat.clone() : parts.mat);
    if (tint) { m.material.color.set(tint); m.material.emissive?.set(tint); m.material.transparent = true; m.material.opacity = 0.85; }
    m.userData.shared = true;          // the coin geometry is one shared mesh
    m.userData.ownMat = !!tint;
    m.scale.setScalar(1.15);
    return m;
  },

  chunkAt(x, z) { return this.world.chunks.get(Math.round(x / PITCH) + ':' + Math.round(z / PITCH)); },

  // an open spot in a chunk, away from walls
  chunkSpot(chunk, tries = 10) {
    for (let i = 0; i < tries; i++) {
      const x = chunk.cx * PITCH + rand(-PITCH / 2 + 2, PITCH / 2 - 2), z = chunk.cz * PITCH + rand(-PITCH / 2 + 2, PITCH / 2 - 2);
      if (!this.world.isBlocked(x, z, 1.6)) return { x, z };
    }
    return null;
  },

  seedChunk(chunk) {
    if (chunk.specials) return;
    chunk.specials = [];
    for (const l of chunk.liftables) { const d = BREAK[l.type]; if (d) l.hp = d.hp; }
    const add = (s) => { s.chunk = chunk; s.alive = true; chunk.specials.push(s); this.specials.push(s); if (s.mesh) chunk.group.add(s.mesh); };
    const town = chunk.theme === 'downtown';

    if (Math.random() < 0.16) {
      // coins locked in a block of ice
      const p = this.chunkSpot(chunk);
      if (p) {
        const g = new THREE.Group(), gy = this.world.groundHeightAt(p.x, p.z);
        for (let i = 0; i < 5; i++) { const c = this.coinMesh(); c.position.set(rand(-0.45, 0.45), 0.45 + i * 0.28, rand(-0.45, 0.45)); c.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3)); g.add(c); }
        const geo = new THREE.IcosahedronGeometry(1, 0); geo.scale(1.15, 1.45, 1.15); geo.translate(0, 1.2, 0);
        const ice = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x9df2ff, transparent: true, opacity: 0.62, flatShading: true }));
        ice.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x1a3d66, transparent: true, opacity: 0.9 })));
        ice.userData.noOutline = true;
        g.add(ice);
        g.position.set(p.x, gy, p.z);
        g.rotation.y = rand(0, Math.PI);
        add({ type: 'frozen', x: p.x, z: p.z, y: gy, r: 1.3, hp: 100, mesh: g, ice });
      }
    }
    if (Math.random() < 0.14) {
      // a cache nobody can see without x-ray
      const p = this.chunkSpot(chunk);
      if (p) {
        const g = new THREE.Group(), gy = this.world.groundHeightAt(p.x, p.z);
        for (let i = 0; i < 6; i++) { const c = this.coinMesh(0xd0ff5c); const a = (i / 6) * Math.PI * 2; c.position.set(Math.sin(a) * 0.7, 0.9 + (i % 2) * 0.35, Math.cos(a) * 0.7); g.add(c); }
        g.position.set(p.x, gy, p.z);
        g.visible = false;
        add({ type: 'buried', x: p.x, z: p.z, y: gy, r: 1.2, mesh: g });
      }
    }
    if (Math.random() < (town ? 0.13 : 0.07)) {
      // a safe: steel boxes, a door, a dial. Fists do nothing to it.
      const p = this.chunkSpot(chunk);
      if (p) {
        const g = new THREE.Group(), gy = this.world.groundHeightAt(p.x, p.z);
        const mk = (w, h, d, x, y, z, c) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color: c })); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
        mk(1.7, 1.9, 1.7, 0, 1.05, 0, 0x7f8da6);                       // steel body
        mk(1.95, 0.16, 1.95, 0, 2.06, 0, 0x39424f);                    // cap and plinth
        mk(1.95, 0.14, 1.95, 0, 0.07, 0, 0x39424f);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) mk(0.2, 1.84, 0.2, sx * 0.8, 1.05, sz * 0.8, 0xffd166);   // gold corner posts
        // a door, dial and handle on two faces, so it's a safe whichever way you come at it
        for (const f of [1, -1]) {
          mk(1.2, 1.4, 0.1, 0, 1.05, f * 0.88, 0x5d6a80);
          const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.12, 14), new THREE.MeshLambertMaterial({ color: 0xffd166 }));
          dial.rotation.x = Math.PI / 2; dial.position.set(0.14, 1.15, f * 0.96); g.add(dial);
          mk(0.1, 0.56, 0.1, -0.4, 1.05, f * 0.96, 0xffd166);
        }
        g.position.set(p.x, gy, p.z);
        g.rotation.y = pick([0, 1, 2, 3]) * Math.PI / 2;
        const col = { x: p.x, z: p.z, hw: 0.95, hd: 0.95, h: 2.1, prop: true };
        this.world.extra.push(col);
        add({ type: 'vault', x: p.x, z: p.z, y: gy, r: 1.3, hp: 400, mesh: g, col });
      }
    }
    if (town && Math.random() < 0.4) {
      // coins on a roof: pick a tower a flyer can get over
      const roofs = chunk.colliders.filter((c) => c.h > 9 && c.h < 60 && c.hw > 3 && c.hd > 3);
      if (roofs.length) {
        const c = pick(roofs), g = new THREE.Group();
        const coins = [];
        for (let i = 0; i < 6; i++) { const m = this.coinMesh(); const a = (i / 6) * Math.PI * 2, r = Math.min(c.hw, c.hd) * 0.5; m.position.set(Math.sin(a) * r, 0, Math.cos(a) * r); g.add(m); coins.push({ m, x: c.x + Math.sin(a) * r, z: c.z + Math.cos(a) * r }); }
        g.position.set(c.x, c.h + 1.5, c.z);
        add({ type: 'roof', x: c.x, z: c.z, y: c.h + 1.5, r: 6, mesh: g, coins, beaconT: rand(0, 2) });
      }
    }
    if (Math.random() < 0.12) {
      // one of the parked cars is on fire
      const car = chunk.liftables.find((l) => l.type === 'car' && l.alive);
      if (car) { car.burning = true; add({ type: 'wreck', x: car.x, z: car.z, y: 0, r: 2.4, car, mesh: null }); }
    }
  },

  unseedChunk(chunk) {
    for (const s of [...(chunk.specials || [])]) this.removeSpecial(s);
  },

  removeSpecial(s) {
    s.alive = false;
    if (s.mesh) {
      s.mesh.parent?.remove(s.mesh);
      const coin = this._coin?.geo;
      s.mesh.traverse((o) => {
        if (o.geometry && o.geometry !== coin) o.geometry.dispose();
        if (o.userData.ownMat || (o.geometry && o.geometry !== coin && !o.userData.isOutline)) o.material?.dispose?.();
      });
    }
    if (s.col) { const i = this.world.extra.indexOf(s.col); if (i >= 0) this.world.extra.splice(i, 1); }
    const i = this.specials.indexOf(s); if (i >= 0) this.specials.splice(i, 1);
    const j = s.chunk?.specials.indexOf(s); if (j >= 0) s.chunk.specials.splice(j, 1);
  },

  // coins for the player (the director paces them toward the round's payout)
  payProp(x, y, z, mult, n = 8) {
    const gain = this.director.earn(this.director.bet * mult, 'token');
    this.fx.emit(x, y, z, { count: n, shape: 'spark', color: FXC.gold, color2: FXC.goldDeep, speed: 7, life: 0.7, size: 1.3, gravity: -9, spin: 8 });
    this.energy.halo(x, y, z, { color: FXC.gold, size: 3 + n * 0.12, dur: 0.3, hdr: 1.8 });
    this.energy.embers(x, y, z, { count: n, color: FXC.gold, speed: 4, life: 1.1, size: 0.09, lift: 1.4 });
    SFX.coin();
    if (gain > 0) {
      const s = this.project(this._v1.set(x, y + 0.6, z));
      if (s) this.ui.popup(s.x, s.y, '+' + this.platform.format(gain), mult >= 0.05);
    }
    if (this.player) this.player.tokens++;
  },

  // a short note over something that needs a different approach
  propHint(x, y, z, text) {
    if (this.time < this.hintAt) return;
    this.hintAt = this.time + 1.6;
    const s = this.project(this._v1.set(x, y, z));
    if (s) this.ui.popup(s.x, s.y, text);
  },

  // Damage whatever props stand within r of a point. kind says what did it:
  // melee, fire, ice, blast, slam, dash, beam, rift, stomp. True if anything was hit.
  hitProps(x, z, r, dmg, kind) {
    if (this.state !== 'playing') return false;
    let any = false;
    for (const { l, d } of this.world.liftablesNear({ x, z }, r + 2.5)) {
      if (d > r + l.radius * 0.6) continue;
      const def = BREAK[l.type];
      if (!def) continue;
      if (l.burning && kind === 'ice') { this.quenchWreck(l); any = true; continue; }
      if (dmg <= 0) continue;
      any = true;
      l.hp = (l.hp ?? def.hp) - dmg;
      const px = l.mesh.position.x, pz = l.mesh.position.z;
      if (l.hp <= 0) this.breakProp(l, kind);
      else {
        l.wobble = 0.3;
        if (dmg > 8 || Math.random() < 0.2) this.fx.emit(px, 1, pz, { count: dmg > 8 ? 4 : 1, shape: 'spark', color: def.c, color2: def.c2, speed: 5, life: 0.35, size: 1.0, gravity: -10 });
        if (kind === 'melee') { this.sfxAt('slam', px, pz, true); this.bam(px, 1.6, pz, 'hit', 0.8); }
      }
    }
    for (const s of [...this.specials]) {
      if (!s.alive || (s.type !== 'frozen' && s.type !== 'vault')) continue;
      if (Math.hypot(s.x - x, s.z - z) > r + s.r) continue;
      if (s.type === 'frozen') {
        if (kind !== 'fire' && kind !== 'blast' && kind !== 'beam') { if (kind === 'melee') { any = true; this.propHint(s.x, s.y + 2.8, s.z, 'FROZEN SOLID: NEEDS FIRE'); this.fx.emit(s.x, s.y + 1.2, s.z, { count: 3, shape: 'shard', color: FXC.ice, color2: FXC.iceDeep, speed: 4, life: 0.4, size: 0.9, gravity: -8 }); } continue; }
        any = true;
        s.hp -= dmg;
        this.fx.emit(s.x + rand(-0.6, 0.6), s.y + rand(0.5, 2), s.z + rand(-0.6, 0.6), { count: 1, shape: 'puff', color: FXC.white, color2: FXC.frostDeep, speed: 1.5, life: 0.6, size: 1.4, gravity: 3, drag: 2 });
        if (s.hp <= 0) {
          this.fx.emit(s.x, s.y + 1.2, s.z, { count: 16, shape: 'shard', color: FXC.ice, color2: FXC.iceDeep, speed: 9, life: 0.8, size: 1.4, gravity: -14, spin: 9 });
          this.poof(s.x, s.y + 1.2, s.z, FXC.white, FXC.frostDeep, 10);
          this.sfxAt('shatter', s.x, s.z, true);
          this.payProp(s.x, s.y + 1.3, s.z, PAY.frozen, 16);
          this.removeSpecial(s);
        } else s.ice.scale.setScalar(0.72 + 0.28 * (s.hp / 100));
      } else {
        if (dmg < 200 && kind !== 'stomp') {
          // fists, flames and thrown bins only ring it like a bell
          if (kind === 'melee' || kind === 'thrown') { any = true; this.propHint(s.x, s.y + 2.8, s.z, 'TOO TOUGH: NEEDS A FINISHER'); this.fx.emit(s.x, s.y + 1.2, s.z, { count: 4, shape: 'spark', color: FXC.white, color2: 0x9aa0a8, speed: 6, life: 0.3, size: 1.0 }); this.sfxAt('slam', s.x, s.z, true); }
          continue;
        }
        any = true;
        s.hp -= dmg;
        if (s.hp <= 0) {
          this.fx.emit(s.x, s.y + 1, s.z, { count: 18, shape: 'shard', color: 0x6b7a90, color2: 0x2f3745, speed: 11, life: 0.9, size: 1.5, gravity: -16, spin: 10 });
          this.poof(s.x, s.y + 1, s.z, FXC.dust, FXC.dustDeep, 12);
          this.fx.burst(s.x, s.y + 1.2, s.z, { color: FXC.gold, size: 3.4, dur: 0.26 });
          this.energy.pillar(s.x, s.z, { color: FXC.gold, height: 10, width: 2, dur: 0.7, y: s.y });
          this.energy.scar(s.x, s.y, s.z, { kind: 'crater', size: 4.5, dur: 7, heat: 2.5, color: FXC.gold });
          this.bam(s.x, s.y + 2.2, s.z, 'boom', 1.1);
          this.sfxAt('explosion', s.x, s.z, true);
          this.fx.addShake(0.5);
          this.payProp(s.x, s.y + 1.4, s.z, PAY.vault, 26);
          this.removeSpecial(s);
        } else {
          s.mesh.rotation.z = rand(-0.06, 0.06);
          this.fx.emit(s.x, s.y + 1, s.z, { count: 8, shape: 'spark', color: FXC.gold, color2: 0x9aa0a8, speed: 8, life: 0.4, size: 1.2 });
          this.bam(s.x, s.y + 2.2, s.z, 'slam', 0.9);
        }
      }
    }
    return any;
  },

  breakProp(l, kind) {
    const def = BREAK[l.type], x = l.mesh.position.x, z = l.mesh.position.z, y = Math.max(0.6, l.mesh.position.y + 0.6);
    const wasBurning = l.burning;
    l.burning = false;
    this.fx.emit(x, y, z, { count: l.type === 'car' ? 20 : 11, shape: 'shard', color: def.c, color2: def.c2, speed: 9, life: 0.8, size: l.type === 'car' ? 1.6 : 1.2, gravity: -16, spin: 10 });
    this.poof(x, y, z, FXC.dust, FXC.dustDeep, 8);
    this.fx.burst(x, y + 0.3, z, { color: FXC.white, size: l.type === 'car' ? 3 : 2, dur: 0.18 });
    this.sfxAt('slam', x, z, true);
    this.payProp(x, y + 0.4, z, def.pay * (wasBurning ? 0.5 : 1), l.type === 'car' ? 14 : 7);
    this.world.removeLiftable(l);
    const sp = this.specials.find((s) => s.car === l);
    if (sp) this.removeSpecial(sp);
    if (l.type === 'car') {
      // the tank goes up: anyone standing close goes with it
      this.explosionFx(x, 1.1, z);
      this.bam(x, 2.2, z, 'boom', 1.2);
      this.sfxAt('explosion', x, z, true);
      this.fx.addShake(0.6);
      this.atmos.flash(x, 2, z, FXC.fireHot, 30, 0.6, 22);
      // (no extra lens kick when it went up as part of a bigger move that has its own)
      if (!this.player?.super && kind !== 'slam' && kind !== 'blast' && this.time - (this.boomCamT ?? -9) > 0.6) { this.boomCamT = this.time; this.cam.explosion(x, z); }
      for (const b of [...this.bots]) if (b.ch.alive && !b.held && Math.hypot(b.ch.pos.x - x, b.ch.pos.z - z) < 4.6 && b.ch.altitude < 4) this.killBot(b, { byPlayer: true, cause: 'fire' });
    } else if (l.type === 'hydrant') {
      this.geysers.push({ x, z, until: this.time + 4.5, y: this.world.groundHeightAt(x, z) });
      this.fx.ring(x, z, { color: FXC.sky, maxR: 3, dur: 0.4 });
    }
  },

  quenchWreck(l) {
    l.burning = false;
    const x = l.mesh.position.x, z = l.mesh.position.z;
    for (let i = 0; i < 3; i++) this.poof(x + rand(-1, 1), 1.2 + i * 0.5, z + rand(-1, 1), FXC.white, FXC.frostDeep, 6);
    this.fx.emit(x, 1.2, z, { count: 10, shape: 'shard', color: FXC.ice, color2: FXC.iceDeep, speed: 6, life: 0.6, size: 1.1, gravity: -8, spin: 8 });
    this.energy.scar(x, this.world.groundHeightAt(x, z), z, { kind: 'frost', size: 6, dur: 5, heat: 2, color: 0x9fe8ff });
    this.sfxAt('shatter', x, z, true);
    this.payProp(x, 1.6, z, PAY.wreck, 16);
    const sp = this.specials.find((s) => s.car === l);
    if (sp) this.removeSpecial(sp);
  },

  // every frame of play
  updateProps(dt) {
    const P = this.player;
    if (!P) return;
    const ch = P.ch, t = now(), time = this.time;
    const xray = P.xrayUntil > t;
    for (const s of [...this.specials]) {
      if (!s.alive) continue;
      const d = Math.hypot(s.x - ch.pos.x, s.z - ch.pos.z);
      if (d > 70) continue;
      if (s.type === 'roof') {
        s.mesh.rotation.y += dt * 0.8;
        for (const c of s.coins) c.m.rotation.y += dt * 3;
        // a beacon, so the street knows there's something up there
        s.beaconT -= dt;
        if (s.beaconT <= 0) { s.beaconT = 2.6; this.energy.pillar(s.x, s.z, { color: FXC.gold, height: 9, width: 1.6, dur: 1.4, hdr: 1.2, y: s.y - 1.4 }); }
        if (d < 9 && Math.abs(ch.altitude + ch.groundY + 1 - s.y) < 2.6) {
          const ca = Math.cos(s.mesh.rotation.y), sa = Math.sin(s.mesh.rotation.y);
          for (let i = s.coins.length - 1; i >= 0; i--) {
            const m = s.coins[i].m, wx = s.x + m.position.x * ca + m.position.z * sa, wz = s.z - m.position.x * sa + m.position.z * ca;
            if (Math.hypot(wx - ch.pos.x, wz - ch.pos.z) < 2.3) { s.mesh.remove(m); s.coins.splice(i, 1); this.payProp(wx, s.y, wz, PAY.roofCoin, 5); }
          }
          if (!s.coins.length) this.removeSpecial(s);
        }
      } else if (s.type === 'buried') {
        s.mesh.visible = xray;
        if (xray) {
          s.mesh.rotation.y += dt * 1.5;
          if (d < 2.2 && ch.altitude < 2) { this.energy.pillar(s.x, s.z, { color: 0xd0ff5c, height: 7, width: 1.4, dur: 0.5, y: s.y }); this.payProp(s.x, s.y + 1.2, s.z, PAY.buried, 16); this.removeSpecial(s); }
        }
      } else if (s.type === 'vault') {
        // a glint now and then, so it catches the eye from across the street
        if (d < 45 && Math.random() < dt * 0.9) { this.fx.emit(s.x + rand(-0.9, 0.9), s.y + rand(0.6, 2.1), s.z + rand(-0.9, 0.9), { count: 1, shape: 'spark', color: FXC.gold, color2: FXC.white, speed: 0.6, life: 0.5, size: 1.3, gravity: 0, spin: 5 }); }
      } else if (s.type === 'frozen') {
        if (d < 40 && Math.random() < dt * 2) this.energy.embers(s.x + rand(-0.8, 0.8), s.y + rand(0.4, 2.4), s.z + rand(-0.8, 0.8), { count: 1, color: 0xdff6ff, speed: 0.4, life: 1.2, size: 0.08, lift: 0.4 });
      } else if (s.type === 'wreck') {
        const l = s.car;
        if (!l.alive || !l.burning) { this.removeSpecial(s); continue; }
        s.x = l.mesh.position.x; s.z = l.mesh.position.z;
        if (d < 45) {
          const y = l.mesh.position.y + 1.3;
          if (Math.random() < dt * 26) this.fx.emit(s.x + rand(-0.9, 0.9), y, s.z + rand(-0.9, 0.9), { count: 1, shape: 'flame', color: FXC.fireHot, color2: FXC.fireDeep, speed: 1.5, life: 0.55, size: 2.2, gravity: 6 });
          if (Math.random() < dt * 5) this.fx.emit(s.x, y + 0.8, s.z, { count: 1, shape: 'puff', color: FXC.smoke, color2: FXC.smokeDark, speed: 1, life: 1.2, size: 1.8, gravity: 3, drag: 1.5, grow: 2.2 });
          if (Math.random() < dt * 8) this.energy.embers(s.x, y, s.z, { count: 1, color: 0xff9a3a, speed: 1.5, life: 1.6, lift: 2.2 });
          if (Math.random() < dt * 9) this.energy.halo(s.x, y, s.z, { color: FXC.fire, size: rand(3, 4.2), dur: 0.2, hdr: 1.2, grow: 0.8 });
        }
      }
    }
    // props that were just hit shudder
    for (const { l } of this.world.liftablesNear(ch.pos, 22)) {
      if (l.wobble > 0) { l.wobble -= dt; l.mesh.rotation.z = l.wobble > 0 ? Math.sin(time * 60) * 0.07 * (l.wobble / 0.3) : 0; }
    }
    for (let i = this.geysers.length - 1; i >= 0; i--) {
      const g = this.geysers[i];
      if (time > g.until) { this.geysers.splice(i, 1); continue; }
      this.fx.emitDir(g.x, g.y + 0.3, g.z, this._v1.set(0, 1, 0), { count: 2, shape: 'streak', color: FXC.sky, color2: FXC.skyDeep, speed: 13, life: 0.55, size: 1.4, cone: 0.12, gravity: -14 });
      if (Math.random() < dt * 6) this.fx.emit(g.x, g.y + 3.5, g.z, { count: 1, shape: 'puff', color: FXC.white, color2: FXC.skyDeep, speed: 2, life: 0.6, size: 1.5, gravity: -3, drag: 2 });
    }
  },
};
