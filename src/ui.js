import { CONFIG } from './config.js';
import { POWERS } from './powers.js';
import { buffIcon, powerIcon, LOCK_ICON } from './icons.js';
import { SFX } from './audio.js';
import { SUPERS } from './supers.js';

const $ = (id) => document.getElementById(id);
const hex = (c) => '#' + c.toString(16).padStart(6, '0');
// a darker cut of a colour (k = how much of it is kept), for the name's drop shadow
const shade = (c, k) => (Math.round(((c >> 16) & 255) * k) << 16) | (Math.round(((c >> 8) & 255) * k) << 8) | Math.round((c & 255) * k);

export class UI {
  // platform: the Rollerz connection (src/rollerz.js). The UI reads the
  // balance, the stakes and the currency format from it; it never keeps
  // money of its own.
  constructor(platform) {
    this.platform = platform;
    this.fmt = (v) => platform.format(v);
    this.menu = $('menu');
    this.hud = $('hud');
    this.results = $('results');
    this.switchOverlay = $('switch-overlay');
    this.cine = $('cine');
    this.cineOn = false;

    this.onPlay = null;
    this.onPowerChange = null;   // (power, dir) the hero on the menu changed; dir is -1 / +1 / 0
    this.onSwitchPick = null;
    this.onResultsDone = null;

    this.powerIndex = 0;
    this.bet = null;          // the stake picked (minor units), one of platform.amounts
    this.amounts = [];
    this.playBusy = false;
    this.rareUnlocked = new Set();
    this.announceTimer = null;

    this.buildMenu();
    this.buildSwitchOverlay();

    $('results-btn').addEventListener('click', () => {
      SFX.click();
      if (this.onResultsRetry) { const retry = this.onResultsRetry; this.onResultsRetry = null; retry(); return; }
      this.onResultsDone?.();
    });
    $('sound-btn').addEventListener('click', () => {
      SFX.unlock();
      SFX.setEnabled(!SFX.enabled);
      $('sound-btn').classList.toggle('off', !SFX.enabled);
      SFX.click();
    });
    $('sound-btn').classList.toggle('off', !SFX.enabled);
  }

  // ---------- MENU ----------
  // The menu is one hero at a time: prev / next (buttons, arrow keys, a swipe,
  // the roster strip) pick who, the stake tiles pick how much, DROP IN goes.
  buildMenu() {
    $('play-btn').addEventListener('click', () => this.tryPlay());
    $('hero-prev').addEventListener('click', () => this.stepPower(-1));
    $('hero-next').addEventListener('click', () => this.stepPower(1));

    const grid = $('power-grid');
    this.cells = POWERS.map((pw, i) => {
      const cell = document.createElement('button');
      cell.className = 'pg-cell' + (pw.rare ? ' rare' : '');
      cell.style.setProperty('--pcolor', hex(pw.color));
      cell.setAttribute('aria-label', pw.name);
      cell.addEventListener('click', () => this.pickPower(i));
      grid.appendChild(cell);
      return cell;
    });

    // keyboard: arrows (or A / D) change hero, up / down the stake, Enter or Space drops in
    window.addEventListener('keydown', (e) => {
      if (!this.menuOpen || e.repeat && (e.code === 'Enter' || e.code === 'Space')) return;
      const k = e.code;
      if (k === 'ArrowLeft' || k === 'KeyA') this.stepPower(-1);
      else if (k === 'ArrowRight' || k === 'KeyD') this.stepPower(1);
      else if (k === 'ArrowUp' || k === 'KeyW') this.stepBet(1);
      else if (k === 'ArrowDown' || k === 'KeyS') this.stepBet(-1);
      else if (k === 'Enter' || k === 'Space') this.tryPlay();
      else return;
      e.preventDefault();
    });
    // a click leaves focus on the button it hit; Enter / Space would then press it again
    this.menu.addEventListener('pointerup', () => document.activeElement?.blur?.());

    // touch: swipe across the hero to change them
    let sx = null, sy = 0, sid = null;
    window.addEventListener('pointerdown', (e) => { if (this.menuOpen && e.target.id === 'gl') { sx = e.clientX; sy = e.clientY; sid = e.pointerId; } });
    window.addEventListener('pointerup', (e) => {
      if (sx === null || e.pointerId !== sid) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      sx = null;
      if (this.menuOpen && Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.4) this.stepPower(dx < 0 ? 1 : -1);
    });
    window.addEventListener('pointercancel', () => { sx = null; });

    this.renderHero(0);
    this.setPlayBusy(true, 'CONNECTING…');
  }

  get menuOpen() {
    return !this.menu.classList.contains('hidden') && $('fatal').classList.contains('hidden') && this.results.classList.contains('hidden');
  }
  get power() { return POWERS[this.powerIndex]; }
  isLocked(pw) { return !!pw.rare && !this.rareUnlocked.has(pw.id); }

  stepPower(d) {
    const btn = $(d < 0 ? 'hero-prev' : 'hero-next');
    btn.classList.add('tap'); clearTimeout(btn._tap); btn._tap = setTimeout(() => btn.classList.remove('tap'), 110);
    this.pickPower((this.powerIndex + d + POWERS.length) % POWERS.length, d);
  }
  pickPower(i, dir = null) {
    if (i === this.powerIndex) return;
    const d = dir ?? (i > this.powerIndex ? 1 : -1);
    this.powerIndex = i;
    SFX.unlock(); SFX.click();
    this.renderHero(d);
    this.onPowerChange?.(this.power, d);
  }

  tryPlay() {
    SFX.unlock();
    if (!this.menuOpen || this.isLocked(this.power) || this.playBusy || this.bet == null) return;
    SFX.click();
    this.onPlay?.(this.power, this.bet);
  }

  // The stakes the session offers (minor units), as stake tiles.
  setPlayAmounts(amounts, defaultAmount) {
    this.amounts = amounts.slice();
    if (!this.amounts.includes(this.bet)) this.bet = defaultAmount ?? this.amounts[0] ?? null;
    const betWrap = $('bet-options');
    betWrap.innerHTML = '';
    for (const a of this.amounts) {
      const chip = document.createElement('button');
      chip.className = 'bet-chip';
      chip.textContent = this.fmt(a).replace(/[.,]00(?=\D*$)/, '');   // whole amounts read cleaner without the cents
      chip.dataset.amount = String(a);
      chip.addEventListener('click', () => { SFX.click(); this.setBet(a); });
      betWrap.appendChild(chip);
    }
    this.setPlayBusy(false);
    this.setBet(this.bet);
  }

  setBet(a) {
    this.bet = a;
    for (const c of $('bet-options').children) c.classList.toggle('on', Number(c.dataset.amount) === a);
    this.renderPlay();
  }
  // up / down through the stakes the balance covers
  stepBet(d) {
    const ok = this.amounts.filter((a) => a <= this.platform.balance);
    if (!ok.length) return;
    const i = ok.indexOf(this.bet);
    const n = ok[Math.max(0, Math.min(ok.length - 1, (i < 0 ? 0 : i) + d))];
    if (n !== this.bet) { SFX.click(); this.setBet(n); }
  }

  // DROP IN while a play request is out (or before the session is open)
  setPlayBusy(busy, label = 'DROPPING IN…') {
    this.playBusy = busy;
    this.busyLabel = label;
    $('play-btn').disabled = busy;
    this.renderPlay();
  }

  // the button says what it will do: the stake it spends, and how to press it
  renderPlay() {
    const btn = $('play-btn'), locked = this.isLocked(this.power);
    btn.classList.toggle('locked', locked && !this.playBusy);
    $('play-label').textContent = this.playBusy ? this.busyLabel : locked ? 'LOCKED' : 'DROP IN';
    const how = this.padOn ? this.padLabels?.start : this.isTouchMenu ? '' : 'ENTER';
    $('play-sub').textContent = this.playBusy ? '' : locked ? 'RARE HERO · BACK NEXT ROUND' : [this.bet != null ? this.fmt(this.bet) : '', how].filter(Boolean).join('  ·  ');
  }

  // A short message under DROP IN (a retryable problem, a recovered round)
  menuNotice(text = '', isError = false) {
    const el = $('menu-status');
    el.textContent = text;
    el.classList.toggle('error', !!isError);
    el.classList.toggle('hidden', !text);
  }

  // A problem the game can't continue past: reload, back to the lobby, or stop.
  showFatal(message, { actionLabel = null, onAction = null } = {}) {
    $('fatal-text').textContent = message;
    const btn = $('fatal-btn');
    btn.classList.toggle('hidden', !actionLabel);
    btn.textContent = actionLabel || '';
    btn.onclick = onAction ? () => { SFX.click(); onAction(); } : null;
    $('fatal').classList.remove('hidden');
  }
  hideFatal() { $('fatal').classList.add('hidden'); }

  rollRarePowers() {
    // Rare powers are only sometimes on the menu — re-rolled every lobby visit.
    this.rareUnlocked.clear();
    for (const p of POWERS) {
      if (p.rare && Math.random() < 0.5) this.rareUnlocked.add(p.id);
    }
  }

  // Everything on the page that says who the current hero is. dir: which side
  // the new name slaps in from (0 = no animation).
  renderHero(dir = 0) {
    const pw = this.power, locked = this.isLocked(pw);
    const m = this.menu;
    m.style.setProperty('--hc', hex(pw.color));
    m.style.setProperty('--hc-deep', hex(shade(pw.color, 0.42)));
    $('hero-idx').textContent = String(this.powerIndex + 1).padStart(2, '0');
    $('hero-of').textContent = '/ ' + POWERS.length;
    $('hero-name').textContent = pw.name;
    $('power-desc').textContent = pw.desc;
    $('hero-rare').classList.toggle('hidden', !pw.rare || locked);
    $('hero-lock').classList.toggle('hidden', !locked);
    $('move-power').textContent = pw.use;
    $('move-super').textContent = SUPERS[pw.id].name;
    this.cells.forEach((cell, i) => {
      const p = POWERS[i], lk = this.isLocked(p);
      cell.classList.toggle('on', i === this.powerIndex);
      cell.classList.toggle('locked', lk);
      const key = p.id + (lk ? ':l' : '');
      if (cell.dataset.k !== key) { cell.dataset.k = key; cell.innerHTML = `<span class="em">${powerIcon(p.id)}</span>${lk ? LOCK_ICON : ''}`; }
    });
    if (dir) {
      const plate = $('hero-plate');
      plate.classList.remove('in-l', 'in-r');
      void plate.offsetWidth;
      plate.classList.add(dir > 0 ? 'in-r' : 'in-l');
    }
    this.renderPlay();
  }

  showMenu() {
    this.rollRarePowers();
    // if the current pick got locked by the rotation, hop to the first open hero
    if (this.isLocked(this.power)) this.powerIndex = POWERS.findIndex((pw) => !this.isLocked(pw));
    this.isTouchMenu = window.matchMedia('(pointer: coarse)').matches;
    this.menu.classList.toggle('touch', this.isTouchMenu);
    const balance = this.platform.balance;
    $('wallet-value').textContent = this.fmt(balance);
    // grey out stakes the balance can't cover
    for (const chip of $('bet-options').children) chip.classList.toggle('off', Number(chip.dataset.amount) > balance);
    if (this.bet != null && this.bet > balance) {
      const ok = this.amounts.filter((a) => a <= balance);
      if (ok.length) this.setBet(ok[ok.length - 1]);
    }
    if (this.platform.connected && !this.amounts.some((a) => a <= balance)) {
      this.menuNotice('Your balance is too low for the smallest stake.', true);
    }
    this.renderHero(0);
    this.menu.classList.remove('hidden');
    this.hud.classList.add('hidden');
    this.results.classList.add('hidden');
  }

  // letterbox bars for the camera's big moments (landing, kill cam, death)
  setCinematic(on) {
    if (on === this.cineOn || !this.cine) return;
    this.cineOn = on;
    this.cine.classList.toggle('on', on);
  }

  showHUD(isTouch) {
    this.menu.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.results.classList.add('hidden');
    this.isTouch = isTouch;
    $('keys-hint').style.display = isTouch && !this.padOn ? 'none' : '';
    $('attack-btn').style.display = isTouch ? '' : 'none';
    $('block-btn').style.display = isTouch ? '' : 'none';
    $('killfeed').innerHTML = '';
  }

  // controller in use: show its buttons (PlayStation or Xbox names) instead of the keys
  setPadMode(on, L) {
    this.padOn = on;
    const hint = $('keys-hint');
    if (!this.keyHint) this.keyHint = hint.innerHTML;
    if (on) {
      hint.textContent = `LEFT STICK move \u00b7 RIGHT STICK camera \u00b7 ${L.attack} attack \u00b7 ${L.block} block (tap as a hit lands to parry) \u00b7 ${L.power} or ${L.ok} power (hold for telekinesis) \u00b7 ${L.super} finisher \u00b7 ${L.switch} switch \u00b7 ${L.recenter} recenter camera`;
    } else {
      hint.innerHTML = this.keyHint;
    }
    if (!this.hud.classList.contains('hidden')) hint.style.display = this.isTouch && !on ? 'none' : '';
    $('pad-hint').textContent = `D-PAD / RIGHT STICK hero \u00b7 ${L.bet} stake \u00b7 ${L.ok} or ${L.start} drop in`;
    $('pad-hint').classList.toggle('hidden', !on);
    this.padLabels = L;
    $('hint-power').textContent = on ? L.power : 'SPACE';
    $('hint-super').textContent = on ? L.super : 'F';
    this.renderPlay();
  }

  // ---------- HUD ----------
  setTotal(total, mult, bump = false) {
    const el = $('total-value');
    el.textContent = this.fmt(total);
    $('total-mult').textContent = mult.toFixed(2) + '×';
    if (bump) {
      el.classList.remove('bump');
      void el.offsetWidth;
      el.classList.add('bump');
    }
  }

  setHP(frac) {
    const f = $('hp-fill');
    f.style.width = Math.max(0, frac * 100) + '%';
    f.classList.toggle('low', frac < 0.35);
  }

  setPowerButton(power, cooldownFrac) {
    $('poweruse-icon').innerHTML = power ? powerIcon(power.id, '100%') : powerIcon('speed', '100%');
    const circ = $('cd-circle');
    circ.style.stroke = power ? '#' + power.color.toString(16).padStart(6, '0') : '#6ea8ff';
    circ.style.strokeDashoffset = String(289 * cooldownFrac);
    $('poweruse-btn').classList.toggle('oncd', cooldownFrac > 0.02);
  }

  // the finisher: same icon in gold, its move name underneath, its own cooldown
  setSuperButton(power, sup, cooldownFrac) {
    if (this.superFor !== power.id) {
      this.superFor = power.id;
      $('super-icon').innerHTML = powerIcon(power.id, '100%');
      $('super-name').textContent = sup.name.toUpperCase();
    }
    $('super-circle').style.strokeDashoffset = String(289 * cooldownFrac);
    const btn = $('super-btn');
    btn.classList.toggle('oncd', cooldownFrac > 0.02);
    btn.classList.toggle('ready', cooldownFrac <= 0.02);
  }

  setSwitches(n) { $('switch-count').textContent = n; }

  setBuffs(buffs) {
    $('buff-row').innerHTML = buffs
      .map((b) => `<span class="buff-chip">${b.icon ? powerIcon(b.icon) : b.buff ? buffIcon(b.buff) : b.emblem} ${b.label}</span>`)
      .join('');
  }

  leaderboard(rows) {
    $('leaderboard').innerHTML = rows
      .map((r) => `<div class="lb-row${r.me ? ' me' : ''}"><span class="lb-name">${r.rank}. ${r.name}</span><span>${this.fmt(r.score)}</span></div>`)
      .join('');
  }

  killfeed(text, mine = false) {
    const feed = $('killfeed');
    const row = document.createElement('div');
    row.className = 'kf-row' + (mine ? ' me' : '');
    row.innerHTML = text;
    feed.prepend(row);
    while (feed.children.length > 5) feed.lastChild.remove();
    setTimeout(() => row.remove(), 6000);
  }

  popup(x, y, text, big = false) {
    const el = document.createElement('div');
    el.className = 'pop' + (big ? ' big' : '');
    el.textContent = text;
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    this.hud.appendChild(el);
    setTimeout(() => el.remove(), 1000);
  }

  announce(text, { danger = false, dur = 2200, icon = null, buff = null } = {}) {
    const el = $('announce');
    el.textContent = text;
    if (icon) el.innerHTML = powerIcon(icon) + '<span>' + el.innerHTML + '</span>';
    else if (buff) el.innerHTML = buffIcon(buff) + '<span>' + el.innerHTML + '</span>';
    el.classList.remove('hidden');
    el.classList.toggle('danger', danger);
    clearTimeout(this.announceTimer);
    this.announceTimer = setTimeout(() => el.classList.add('hidden'), dur);
  }


  flash() {
    const el = $('flash');
    el.classList.remove('go');
    void el.offsetWidth;
    el.classList.add('go');
  }

  // ---------- SWITCH ----------
  buildSwitchOverlay() {
    $('switch-btn').addEventListener('click', () => this.onSwitchOpen?.());
    $('switch-cancel').addEventListener('click', () => { SFX.click(); this.closeSwitch(); });
  }

  openSwitch(currentId, switchesLeft, free = false) {
    SFX.click();
    $('switch-left-label').innerHTML = free ? '<span>FREE</span>' : `<span>${switchesLeft} LEFT</span>`;
    const grid = $('switch-grid');
    grid.innerHTML = '';
    for (const p of POWERS) {
      const cell = document.createElement('div');
      const disabled = p.id === currentId || (!free && switchesLeft <= 0);
      cell.className = 'switch-cell' + (p.id === currentId ? ' current' : '') + (disabled ? ' disabled' : '');
      cell.innerHTML = `<div class="em">${powerIcon(p.id)}</div><div class="nm">${p.name}</div>`;
      cell.addEventListener('click', () => {
        if (disabled) return;
        SFX.click();
        this.closeSwitch();
        this.onSwitchPick?.(p);
      });
      grid.appendChild(cell);
    }
    this.switchOverlay.classList.remove('hidden');
  }

  closeSwitch() { this.switchOverlay.classList.add('hidden'); }
  get switchOpen() { return !this.switchOverlay.classList.contains('hidden'); }

  // ---------- RESULTS ----------
  // The round's win is shown straight away; DONE stays locked until the
  // server has paid it (collect), with a retry if that fails.
  showResults({ payout, mult, kills, tokens, place, killerName, killerPower, win }) {
    $('results-title').textContent = win ? 'CASHED OUT' : 'ELIMINATED';
    $('results-title').classList.toggle('win', win);
    $('results-killer').textContent = killerName
      ? `taken down by ${killerName} (${killerPower})`
      : '';
    $('results-payout').textContent = this.fmt(payout);
    $('results-mult').textContent = mult.toFixed(2) + '× your stake';
    $('results-stats').innerHTML =
      `<div><b>${kills}</b>KILLS</div><div><b>${tokens}</b>TOKENS</div><div><b>#${place}</b>PLACE</div>`;
    this.results.classList.remove('hidden');
  }
  setResultsCollecting() {
    const btn = $('results-btn');
    btn.disabled = true;
    btn.textContent = 'COLLECTING…';
    $('results-note').textContent = '';
  }
  setResultsCollected(balance) {
    const btn = $('results-btn');
    btn.disabled = false;
    btn.textContent = 'BACK TO LOBBY';
    btn.onclick = null;
    $('results-note').textContent = 'Balance ' + this.fmt(balance);
  }
  // collect failed but can be retried: the button retries it
  setResultsCollectFailed(message, retry) {
    const btn = $('results-btn');
    btn.disabled = false;
    btn.textContent = 'RETRY COLLECT';
    $('results-note').textContent = message;
    this.onResultsRetry = retry;
  }

}
