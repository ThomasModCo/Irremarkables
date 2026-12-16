import { CONFIG } from './config.js';
import { POWERS } from './powers.js';
import { buffIcon, powerIcon, LOCK_ICON } from './icons.js';
import { SFX } from './audio.js';

const $ = (id) => document.getElementById(id);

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
      SFX.setEnabled(!SFX.enabled);
      $('sound-btn').classList.toggle('off', !SFX.enabled);
      SFX.click();
    });
    $('sound-btn').classList.toggle('off', !SFX.enabled);
  }

  // ---------- MENU ----------
  buildMenu() {
    $('play-btn').addEventListener('click', () => {
      SFX.unlock();
      const power = POWERS[this.powerIndex];
      if (power.rare && !this.rareUnlocked.has(power.id)) return;
      if (this.playBusy || this.bet == null) return;
      SFX.click();
      this.onPlay?.(power, this.bet);
    });
    this.renderPowerGrid();
    this.setPlayBusy(true, 'CONNECTING…');
  }

  // The stakes the session offers (minor units), as stake chips.
  // letterbox bars for the camera's big moments (landing, kill cam, death)
  setCinematic(on) {
    if (on === this.cineOn || !this.cine) return;
    this.cineOn = on;
    this.cine.classList.toggle('on', on);
  }

  setPlayAmounts(amounts, defaultAmount) {
    this.amounts = amounts.slice();
    if (!this.amounts.includes(this.bet)) this.bet = defaultAmount ?? this.amounts[0] ?? null;
    const betWrap = $('bet-options');
    betWrap.innerHTML = '';
    for (const a of this.amounts) {
      const chip = document.createElement('button');
      chip.className = 'bet-chip' + (a === this.bet ? ' on' : '');
      chip.textContent = this.fmt(a);
      chip.dataset.amount = String(a);
      chip.addEventListener('click', () => {
        SFX.click();
        this.bet = a;
        betWrap.querySelectorAll('.bet-chip').forEach((c) => c.classList.toggle('on', c === chip));
      });
      betWrap.appendChild(chip);
    }
    this.setPlayBusy(false);
  }

  // DROP IN while a play request is out (or before the session is open)
  setPlayBusy(busy, label = 'DROPPING IN…') {
    this.playBusy = busy;
    const btn = $('play-btn');
    btn.disabled = busy;
    btn.textContent = busy ? label : 'DROP IN';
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

  renderPowerGrid() {
    // if the current pick got locked by the rotation, hop to the first open power
    let p = POWERS[this.powerIndex];
    if (p.rare && !this.rareUnlocked.has(p.id)) {
      this.powerIndex = POWERS.findIndex((pw) => !pw.rare || this.rareUnlocked.has(pw.id));
      p = POWERS[this.powerIndex];
    }
    const grid = $('power-grid');
    grid.innerHTML = '';
    POWERS.forEach((pw, i) => {
      const locked = pw.rare && !this.rareUnlocked.has(pw.id);
      const cell = document.createElement('div');
      cell.className = 'pg-cell'
        + (i === this.powerIndex ? ' on' : '')
        + (pw.rare ? ' rare' : '')
        + (locked ? ' locked' : '');
      cell.style.setProperty('--pcolor', '#' + pw.color.toString(16).padStart(6, '0'));
      cell.innerHTML = `<div class="em">${powerIcon(pw.id)}${locked ? LOCK_ICON : ''}</div><div class="nm">${pw.name}</div>`;
      cell.addEventListener('click', () => {
        SFX.click();
        if (locked) {
          $('power-desc').innerHTML = `<b>${pw.name}</b> — RARE power, not in this lobby rotation. Check back after your next round.`;
          return;
        }
        this.powerIndex = i;
        this.renderPowerGrid();
      });
      grid.appendChild(cell);
    });
    $('power-desc').innerHTML = `<b>${p.name}</b> — ${p.desc}`;
  }

  showMenu() {
    this.rollRarePowers();
    this.renderPowerGrid();
    const balance = this.platform.balance;
    $('wallet-value').textContent = this.fmt(balance);
    // grey out stakes the balance can't cover
    const chips = [...$('bet-options').children];
    for (const chip of chips) {
      const affordable = Number(chip.dataset.amount) <= balance;
      chip.style.opacity = affordable ? 1 : 0.3;
      chip.style.pointerEvents = affordable ? 'auto' : 'none';
    }
    if (this.bet != null && this.bet > balance) {
      const ok = this.amounts.filter((a) => a <= balance);
      this.bet = ok.length ? ok[ok.length - 1] : this.bet;
      chips.forEach((c) => c.classList.toggle('on', Number(c.dataset.amount) === this.bet));
    }
    if (this.platform.connected && !this.amounts.some((a) => a <= balance)) {
      this.menuNotice('Your balance is too low for the smallest stake.', true);
    }
    this.menu.classList.remove('hidden');
    this.hud.classList.add('hidden');
    this.results.classList.add('hidden');
  }

  showHUD(isTouch) {
    this.menu.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.results.classList.add('hidden');
    this.isTouch = isTouch;
    $('keys-hint').style.display = isTouch && !this.padOn ? 'none' : '';
    $('attack-btn').style.display = isTouch ? '' : 'none';
    $('killfeed').innerHTML = '';
  }

  // controller in use: show its buttons (PlayStation or Xbox names) instead of the keys
  setPadMode(on, L) {
    this.padOn = on;
    const hint = $('keys-hint');
    if (!this.keyHint) this.keyHint = hint.innerHTML;
    if (on) {
      hint.textContent = `LEFT STICK move \u00b7 RIGHT STICK camera \u00b7 ${L.attack} attack \u00b7 ${L.power} or ${L.ok} power (hold for telekinesis) \u00b7 ${L.super} finisher \u00b7 ${L.switch} switch \u00b7 ${L.recenter} recenter camera`;
    } else {
      hint.innerHTML = this.keyHint;
    }
    if (!this.hud.classList.contains('hidden')) hint.style.display = this.isTouch && !on ? 'none' : '';
    $('pad-hint').textContent = `${L.ok} choose \u00b7 ${L.back} back \u00b7 ${L.bet} bet \u00b7 ${L.start} drop in`;
    $('pad-hint').classList.toggle('hidden', !on);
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
