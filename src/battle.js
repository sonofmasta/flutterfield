// ---------------------------------------------------------------------------
// Flutterfield — side-by-side 2D duel theatre
// ---------------------------------------------------------------------------
import {
  SPECIES_BY_ID, RARITIES, getMoves, computeDamage, catchChance, QUIPS, formatQuip,
  clamp, pick, mulberry32, getStats,
} from './data.js';
import { drawButterfly, renderPortrait, drawSparkle } from './art.js';
import { addCaught, grantVictory, recordDefeat, state, COLLECTION_MAX } from './state.js';
import { cleanDuelName, escapeHtml } from './duelLinks.js';
import { sfx } from './audio.js';

const MOVE_META = {
  signature: 'Signature',
  bash: 'Attack',
  dazzle: 'Status',
  sip: 'Restore',
};

export class Battle {
  constructor(root, { player, wild, hooks = {}, friendly = false, opponentName = '', live = null }) {
    this.root = root;
    this.hooks = hooks;
    this.friendly = Boolean(friendly);
    this.live = live || null;
    this.opponentName = cleanDuelName(opponentName) || 'A friend';
    this.playerBf = player;
    this.wild = wild;
    this.liveOwnMove = null;
    this.liveGuestMove = null;
    this.playerSpecies = SPECIES_BY_ID[player.speciesId];
    this.enemySpecies = SPECIES_BY_ID[wild.speciesId];
    this.playerRarity = RARITIES[this.playerSpecies.rarity];
    this.enemyRarity = RARITIES[this.enemySpecies.rarity];

    this.player = {
      name: this.playerSpecies.name, level: player.level,
      stats: getStats(player), hp: 0, maxHp: 0,
      moves: getMoves(player), atkStage: 0, defStage: 0, healUsed: false,
      isPlayer: true, seed: player.seed, speciesId: player.speciesId, bf: player,
    };
    this.enemy = {
      name: this.enemySpecies.name, level: wild.level,
      stats: wild.stats, hp: 0, maxHp: 0,
      moves: getMoves(wild), atkStage: 0, defStage: 0, healUsed: false,
      isPlayer: false, seed: wild.seed, speciesId: wild.speciesId, bf: wild,
    };
    this.player.maxHp = this.player.stats.hp; this.player.hp = this.player.maxHp;
    this.enemy.maxHp = this.enemy.stats.hp; this.enemy.hp = this.enemy.maxHp;

    this.round = 1;
    this.busy = true;
    this.closed = false;
    this.removedWild = false;
    this.time = 0;
    this.raf = 0;
    this.particles = [];
    this.petals = [];
    this.shake = 0;
    this.lunge = { player: { x: 0, y: 0 }, enemy: { x: 0, y: 0 } };
    this.anims = { playerLunge: null, enemyLunge: null, flashPlayer: 0, flashEnemy: 0, faint: null, healGlow: null, starSwirl: null };
    this.flapPhase = Math.random() * 6;
    this.keyHandler = (e) => this._onKey(e);
    this.resizeHandler = () => this._layout();
    this.sleeps = new Set();
  }

  // ---- DOM shell -----------------------------------------------------------
  open() {
    const enemyRankClass = `rarity-${this.wild.rarity}`;
    const headingKicker = this.live ? 'Live Duel' : this.friendly ? 'Friend Duel' : 'Meadow Duel';
    const headingStrong = this.live
      ? `${escapeHtml(this.opponentName)} vs ${escapeHtml(this.live.ownName || 'You')}`
      : this.friendly ? `${escapeHtml(this.opponentName)}'s Challenge` : 'Side-by-Side Showdown';
    this.root.innerHTML = `
      <div class="battle-screen ${enemyRankClass}" role="dialog" aria-modal="true" aria-label="${this.enemySpecies.name} duel">
        <canvas class="battle-canvas" id="battle-canvas"></canvas>
        <div class="battle-vignette"></div>
        <header class="battle-topbar">
          <div class="battle-heading">
            <span class="battle-kicker">${headingKicker}</span>
            <strong>${headingStrong}</strong>
          </div>
          <div class="battle-round">Turn <span id="battle-round">1</span></div>
        </header>
        <div class="battle-hud-layer">
          <div class="battle-hud hud-player">
            <div class="hud-badges"><span class="rarity-badge rarity-${this.playerSpecies.rarity}">${this.playerRarity.name}</span><span class="hud-lv">Lv. ${this.player.level}</span></div>
            <div class="hud-name">${this.player.name}</div>
            <div class="hp-track"><div class="hp-fill" id="hp-player"></div></div>
            <div class="hud-sub"><span id="hp-player-text"></span><span class="hud-tags" id="tags-player"></span></div>
          </div>
          <div class="battle-vs" aria-hidden="true"><span>VS</span></div>
          <div class="battle-hud hud-enemy">
            <div class="hud-badges"><span class="rarity-badge rarity-${this.wild.rarity}">${this.wild.calmed ? 'Calmed' : this.enemyRarity.name}</span><span class="hud-lv">Lv. ${this.enemy.level}</span></div>
            <div class="hud-name">${this.enemy.name}</div>
            <div class="hp-track"><div class="hp-fill" id="hp-enemy"></div></div>
            <div class="hud-sub"><span id="hp-enemy-text"></span><span class="hud-tags" id="tags-enemy"></span></div>
          </div>
        </div>
        <div class="battle-floaters" id="battle-floaters"></div>
        <div class="battle-bottom">
          <div class="battle-commentary-row">
            <div class="battle-commentary" id="battle-commentary" aria-live="polite">
              <span class="commentary-icon">✦</span><span id="battle-commentary-text">The meadow holds its breath…</span>
            </div>
            <button class="flee-btn" id="flee-btn" type="button" title="Flee this duel">Flee</button>
          </div>
          <div class="battle-commands" id="battle-commands"></div>
        </div>
        <div class="battle-overlay" id="battle-overlay" hidden></div>
      </div>`;
    this.el = this.root.querySelector('.battle-screen');
    this.canvas = this.root.querySelector('#battle-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.overlay = this.root.querySelector('#battle-overlay');
    this.commentaryEl = this.root.querySelector('#battle-commentary-text');
    this.commandsEl = this.root.querySelector('#battle-commands');
    this.floatersEl = this.root.querySelector('#battle-floaters');
    this.hpPlayerEl = this.root.querySelector('#hp-player');
    this.hpEnemyEl = this.root.querySelector('#hp-enemy');
    this.rendererMoves();
    this._bindBattleEvents();
    this._layout(true);
    this._updateHud();
    sfx.open();
    sfx.whoosh();
    this._loop = this._loop.bind(this);
    this.raf = requestAnimationFrame(this._loop);
    this._intro();
  }

  _bindBattleEvents() {
    this.root.querySelector('#flee-btn').addEventListener('click', () => {
      if (this.busy || this.closed) return;
      if (this.live) this.live.send?.({ type: 'forfeit' });
      sfx.close();
      this._finish({ outcome: 'flee' });
    });
    this.commandsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.move-btn');
      if (!btn || btn.disabled || this.busy || this.closed) return;
      this._onPlayerMove(Number(btn.dataset.move));
    });
    window.addEventListener('keydown', this.keyHandler);
    window.addEventListener('resize', this.resizeHandler);
  }

  _onKey(e) {
    if (this.closed || this.busy) return;
    if (e.code.startsWith('Digit')) {
      const n = Number(e.code.slice(5)) - 1;
      if (n >= 0 && n < 4) { e.preventDefault(); this._onPlayerMove(n); }
    }
  }

  rendererMoves() {
    const icons = ['✦', '💥', '✨', '🍯'];
    this.commandsEl.innerHTML = this.player.moves.map((m, i) => {
      let tag;
      if (m.kind === 'attack') tag = `${MOVE_META[m.id] || 'Attack'} · ${m.power} power · ${Math.round(m.acc * 100)}%`;
      else if (m.kind === 'status') tag = `Status · ${Math.round(m.acc * 100)}% · lowers Attack`;
      else tag = `Restore · +${Math.round((m.heal || 0.34) * 100)}% HP · once`;
      return `<button class="move-btn move-${m.kind}" data-move="${i}" type="button" title="${m.desc}">
        <span class="move-icon">${m.icon || icons[i]}</span>
        <span class="move-text"><strong>${m.name}</strong><small>${tag}</small></span>
        <span class="move-key">${i + 1}</span>
      </button>`;
    }).join('');
    this.moveButtons = [...this.commandsEl.querySelectorAll('.move-btn')];
  }

  _layout(first = false) {
    const w = window.innerWidth, h = window.innerHeight;
    this.W = w; this.H = h;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    }
    this.dpr = dpr;
    const compact = w < 760;
    this.stage = {
      horizon: h * (compact ? 0.47 : 0.5),
      ground: h * (compact ? 0.585 : 0.605),
      size: clamp(Math.min(w * (compact ? 0.31 : 0.28), h * 0.37), 126, 355),
      player: { x: w * (compact ? 0.25 : 0.275), y: h * (compact ? 0.4 : 0.425) },
      enemy: { x: w * (compact ? 0.75 : 0.725), y: h * (compact ? 0.4 : 0.425) },
    };
    // static decorative flowers framing the duel ring (kept away from the fighters)
    this.stageFlowers = [];
    const rnd = mulberry32(55901);
    const colors = ['#fff7e6', '#ffd447', '#ff8fb5', '#879cff', '#ff6b52', '#b293ff'];
    for (let i = 0; i < 16; i += 1) {
      const side = i % 2 === 0 ? 1 : -1;
      const xf = 0.5 + side * (0.255 + rnd() * 0.205);
      const yf = this.stage.ground / h + (rnd() * 0.06 - 0.01);
      this.stageFlowers.push({ x: xf * w, y: yf * h, s: 0.6 + rnd() * 0.5, color: colors[Math.floor(rnd() * colors.length)], ph: rnd() * 6, layer: 0 });
    }
    for (let i = 0; i < 7; i += 1) {
      const side = i % 2 === 0 ? 1 : -1;
      const xf = side === 1 ? 0.8 + rnd() * 0.2 : rnd() * 0.2;
      const yf = 0.73 + rnd() * 0.075;
      this.stageFlowers.push({ x: xf * w, y: yf * h, s: 0.62 + rnd() * 0.45, color: colors[Math.floor(rnd() * colors.length)], ph: rnd() * 6, layer: 1 });
    }
    this.stageFlowers.sort((a, b) => a.y - b.y);
    if (first) {
      for (let i = 0; i < 22; i += 1) {
        this.petals.push({
          x: rnd() * w, y: rnd() * h * 0.8, vx: 12 + rnd() * 26, vy: 8 + rnd() * 18,
          r: 4 + rnd() * 6, rot: rnd() * 6, vr: (rnd() - 0.5) * 1.6, ph: rnd() * 6,
          color: rnd() > 0.5 ? 'rgba(255,225,235,.75)' : 'rgba(255,246,224,.8)',
        });
      }
    }
  }

  // ---- helpers -------------------------------------------------------------
  sleep(ms) {
    return new Promise((resolve) => {
      const id = setTimeout(() => { this.sleeps.delete(id); resolve(); }, ms);
      this.sleeps.add(id);
    });
  }

  say(text, mood = '') {
    this.commentaryEl.textContent = text;
    const box = this.root.querySelector('.battle-commentary');
    box?.classList.remove('pop');
    // restart animation
    void box?.offsetWidth;
    box?.classList.add('pop');
    box.dataset.mood = mood;
  }

  setBusy(busy) {
    this.busy = busy;
    if (this.moveButtons) this.moveButtons.forEach((b) => { b.disabled = busy; });
    const flee = this.root.querySelector('#flee-btn');
    if (flee) flee.disabled = busy;
  }

  _hpPct(unit) { return clamp(unit.hp / unit.maxHp, 0, 1) * 100; }

  _updateHud() {
    if (!this.el) return;
    const pPct = this._hpPct(this.player), ePct = this._hpPct(this.enemy);
    this.hpPlayerEl.style.width = `${pPct}%`;
    this.hpEnemyEl.style.width = `${ePct}%`;
    this.hpPlayerEl.dataset.state = pPct < 28 ? 'low' : pPct < 55 ? 'mid' : 'ok';
    this.hpEnemyEl.dataset.state = ePct < 28 ? 'low' : ePct < 55 ? 'mid' : 'ok';
    this.root.querySelector('#hp-player-text').textContent = `${Math.max(0, Math.ceil(this.player.hp))} / ${this.player.maxHp}`;
    this.root.querySelector('#hp-enemy-text').textContent = `${Math.max(0, Math.ceil(this.enemy.hp))} / ${this.enemy.maxHp}`;
    this.root.querySelector('#battle-round').textContent = this.round;
    this.root.querySelector('#tags-player').innerHTML = this._tags(this.player);
    this.root.querySelector('#tags-enemy').innerHTML = this._tags(this.enemy);
  }

  _tags(unit) {
    let html = '';
    if (unit.atkStage < 0) html += `<span class="stage-tag down">ATK ▼${Math.abs(unit.atkStage)}</span>`;
    if (unit.atkStage > 0) html += `<span class="stage-tag up">ATK ▲${unit.atkStage}</span>`;
    if (unit.defStage < 0) html += `<span class="stage-tag down">DEF ▼${Math.abs(unit.defStage)}</span>`;
    if (unit.defStage > 0) html += `<span class="stage-tag up">DEF ▲${unit.defStage}</span>`;
    return html;
  }

  floater(text, side, cls = '') {
    const s = this.stage;
    const pos = side === 'player' ? s.player : s.enemy;
    const el = document.createElement('div');
    el.className = `battle-floater ${cls}`;
    el.textContent = text;
    el.style.left = `${(pos.x / this.W) * 100 + (Math.random() - 0.5) * 4}%`;
    el.style.top = `${(pos.y / this.H) * 100 - 12}%`;
    this.floatersEl.appendChild(el);
    setTimeout(() => el.remove(), 1150);
  }

  spawnBurst(side, kind, color = '#ffd76e', count = 16) {
    const s = this.stage;
    const pos = side === 'player' ? s.player : s.enemy;
    const palette = [color, '#ffffff', '#ffe6a6'];
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const sp = kind === 'heal' ? 40 + Math.random() * 100 : 80 + Math.random() * 280;
      this.particles.push({
        x: pos.x + (Math.random() - 0.5) * s.size * 0.4,
        y: pos.y + (Math.random() - 0.5) * s.size * 0.4,
        vx: Math.cos(a) * sp * (kind === 'heal' ? 0.5 : 1),
        vy: kind === 'heal' ? -(50 + Math.random() * 150) : Math.sin(a) * sp - 40,
        life: 0, maxLife: 0.55 + Math.random() * 0.5,
        size: 6 + Math.random() * 10, color: palette[i % palette.length],
        shape: kind === 'status' ? 'star' : (i % 3 === 0 ? 'star' : (i % 3 === 1 ? 'dot' : 'petal')),
        rot: Math.random() * 6, vr: (Math.random() - 0.5) * 10, gravity: kind === 'heal' ? -30 : 520,
      });
    }
  }

  // ---- flow ----------------------------------------------------------------
  async _intro() {
    this.setBusy(true);
    this.say(this.live
      ? `Live duel! ${this.player.name} vs ${escapeHtml(this.opponentName)}'s ${this.enemy.name}.`
      : formatQuip(pick(QUIPS.start), { a: this.player.name, d: this.enemy.name }), 'intro');
    await this.sleep(950);
    if (this.closed) return;
    this.say(this.live
      ? 'Choose your move — your friend is choosing too!'
      : `Go, ${this.player.name}! Choose your move below.`, 'player');
    this.setBusy(false);
  }

  _onPlayerMove(index) {
    if (this.busy || this.closed) return;
    const move = this.player.moves[index];
    if (!move) return;
    if (this.live) { this._onLiveMove(index); return; }
    this._takeTurn(index);
  }

  _onLiveMove(index) {
    if (!this.live || this.closed || this.liveOwnMove != null) return;
    this.liveOwnMove = index;
    this.setBusy(true);
    this.say(`Move locked in — waiting for ${escapeHtml(this.opponentName)}…`, 'info');
    if (this.live.isHost) {
      this._maybeResolveLiveTurn();
    } else {
      this.live.send?.({ type: 'move', index });
    }
  }

  _maybeResolveLiveTurn() {
    if (!this.live?.isHost || this.closed) return;
    if (this.liveOwnMove == null || this.liveGuestMove == null) return;
    const hostMove = this.liveOwnMove;
    const guestMove = this.liveGuestMove;
    this.liveOwnMove = null;
    this.liveGuestMove = null;
    const seed = (Math.floor(Math.random() * 0x7fffffff) + 1) >>> 0;
    this.live.send?.({ type: 'turn', hostMove, guestMove, seed });
    this._runLiveTurn(hostMove, guestMove, seed);
  }

  async _runLiveTurn(playerMoveIndex, enemyMoveIndex, seed) {
    if (this.closed) return;
    this.setBusy(true);
    const playerMove = this.player.moves[playerMoveIndex];
    const enemyMove = this.enemy.moves[enemyMoveIndex];
    if (!playerMove || !enemyMove) return;
    const pSpd = this.player.stats.spd;
    const eSpd = this.enemy.stats.spd;
    const playerFirst = pSpd === eSpd
      ? Boolean(this.live?.isHost)
      : pSpd > eSpd;
    const order = playerFirst
      ? [{ a: this.player, d: this.enemy, move: playerMove }, { a: this.enemy, d: this.player, move: enemyMove }]
      : [{ a: this.enemy, d: this.player, move: enemyMove }, { a: this.player, d: this.enemy, move: playerMove }];
    const rng = mulberry32(seed);
    for (const step of order) {
      if (this.closed) return;
      const ended = await this._executeMove(step.a, step.d, step.move, rng);
      if (ended) return;
    }
    this.liveOwnMove = null;
    this.liveGuestMove = null;
    this.round += 1;
    this._updateHud();
    this.say('Choose your next move — your friend is choosing too!', 'player');
    this.setBusy(false);
  }

  /** Incoming live-duel DataChannel messages (turn plans, opponent moves, forfeits). */
  handleLiveMessage(msg) {
    if (this.closed || !this.live || !msg) return;
    if (msg.type === 'move' && this.live.isHost) {
      if (this.overlay && !this.overlay.hidden) return;
      const idx = Number(msg.index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= this.enemy.moves.length) return;
      this.liveGuestMove = idx;
      this._maybeResolveLiveTurn();
      return;
    }
    if (msg.type === 'turn' && !this.live.isHost) {
      if (this.overlay && !this.overlay.hidden) return;
      const guestMove = Number(msg.guestMove);
      const hostMove = Number(msg.hostMove);
      const seed = Number(msg.seed);
      if (!Number.isInteger(guestMove) || !Number.isInteger(hostMove) || !Number.isFinite(seed)) return;
      if (guestMove < 0 || guestMove >= this.player.moves.length || hostMove < 0 || hostMove >= this.enemy.moves.length) return;
      this.liveOwnMove = null;
      this._runLiveTurn(guestMove, hostMove, seed >>> 0);
      return;
    }
    if (msg.type === 'forfeit') {
      this._showLiveInterrupted(`${this.opponentName} left the live duel.`);
    }
  }

  handleLiveDisconnect() {
    this._showLiveInterrupted(`Connection to ${this.opponentName} was lost.`);
  }

  _showLiveInterrupted(message) {
    if (this.closed || (this.overlay && !this.overlay.hidden)) return;
    this.setBusy(true);
    this.overlay.hidden = false;
    this.overlay.innerHTML = `
      <div class="duel-card defeat-card">
        <div class="duel-ribbon">Duel ended</div>
        <h2>Friend disconnected</h2>
        <p class="duel-sub">${escapeHtml(message)}</p>
        <div class="duel-actions"><button class="btn btn-primary" id="duel-done-btn" type="button">Back to the meadow</button></div>
      </div>`;
    this.overlay.querySelector('#duel-done-btn').addEventListener('click', () => {
      sfx.click();
      this._finish({ outcome: 'flee' });
    });
  }

  _chooseEnemyMove() {
    const e = this.enemy, p = this.player;
    const hpPct = e.hp / e.maxHp;
    if (hpPct < 0.4 && !e.healUsed) return e.moves[3];
    if (p.atkStage > -2 && Math.random() < 0.16) return e.moves[2];
    const sig = e.moves[0], bash = e.moves[1];
    const r = Math.random();
    if (r < 0.6) return sig;
    return bash;
  }

  async _takeTurn(playerMoveIndex) {
    this.setBusy(true);
    const playerMove = this.player.moves[playerMoveIndex];
    const enemyMove = this._chooseEnemyMove();
    const playerFirst = this.player.stats.spd >= this.enemy.stats.spd;
    const order = playerFirst
      ? [{ a: this.player, d: this.enemy, move: playerMove }, { a: this.enemy, d: this.player, move: enemyMove }]
      : [{ a: this.enemy, d: this.player, move: enemyMove }, { a: this.player, d: this.enemy, move: playerMove }];

    for (const step of order) {
      if (this.closed) return;
      const ended = await this._executeMove(step.a, step.d, step.move);
      if (ended) return;
    }
    this.round += 1;
    this._updateHud();
    this.say('Your move — what will it be?', 'player');
    this.setBusy(false);
  }

  /** Returns true if the battle ended. */
  async _executeMove(attacker, defender, move, rng = null) {
    const attackerSide = attacker.isPlayer ? 'player' : 'enemy';
    const defenderSide = defender.isPlayer ? 'player' : 'enemy';
    this.say(`${attacker.name} used ${move.name}!`, attackerSide);

    // Begin lunge / cast animation
    this.anims[`${attackerSide}Lunge`] = { t: 0, dur: 0.68, hitAt: 0.26 };
    if (attacker.isPlayer) sfx.whoosh();
    await this.sleep(move.kind === 'attack' ? 240 : 360);
    if (this.closed) return true;

    if (move.kind === 'attack') {
      const res = computeDamage(attacker.bf, defender.bf, move, { atk: attacker.atkStage, def: attacker.defStage }, { atk: defender.atkStage, def: defender.defStage }, rng || Math.random);
      if (res.missed) {
        sfx.miss();
        this.anims[`${defenderSide}Dodge`] = 0.45;
        if (res.dodged) {
          this.floater('Dodged!', defenderSide, 'miss');
          this.say(formatQuip(pick(QUIPS.dodge), { a: attacker.name, d: defender.name, move: move.name }), 'miss');
        } else {
          this.floater('Miss!', defenderSide, 'miss');
          this.say(formatQuip(pick(QUIPS.miss), { a: attacker.name, d: defender.name, move: move.name }), 'miss');
        }
        await this.sleep(700);
        return false;
      }
      this._impact(attackerSide, defender, defenderSide, res, move);
      await this.sleep(res.crit ? 1080 : 900);
      if (this.closed) return true;
      if (defender.hp <= 0) {
        await this._faint(defender, defenderSide);
        await this._finishFromFaint(defender);
        return true;
      }
      return false;
    }

    if (move.kind === 'status') {
      await this.sleep(180);
      if ((rng || Math.random)() > move.acc) {
        sfx.miss();
        this.floater('Miss!', defenderSide, 'miss');
        this.say(formatQuip(pick(QUIPS.miss), { a: attacker.name, d: defender.name, move: move.name }), 'miss');
        await this.sleep(700);
        return false;
      }
      if (defender.atkStage <= -2) {
        this.say(formatQuip(pick(QUIPS.statusFail), { a: attacker.name, d: defender.name }), 'status');
        sfx.sparkle();
        await this.sleep(750);
        return false;
      }
      defender.atkStage = Math.max(-2, defender.atkStage - 1);
      this._updateHud();
      sfx.status();
      this.floater('ATK ▼', defenderSide, 'status');
      this.anims.starSwirl = { side: defenderSide, t: 0, dur: 0.9 };
      this.spawnBurst(defenderSide, 'status', '#c9b3ff', 18);
      this.say(formatQuip(pick(QUIPS.status), { a: attacker.name, d: defender.name }), 'status');
      await this.sleep(900);
      return false;
    }

    // heal
    if (attacker.healUsed) {
      sfx.click();
      this.say(formatQuip(pick(QUIPS.healUsed), { a: attacker.name }), 'info');
      await this.sleep(700);
      return false;
    }
    if (attacker.hp >= attacker.maxHp) {
      this.say(formatQuip(pick(QUIPS.healFull), { a: attacker.name }), 'info');
      await this.sleep(700);
      return false;
    }
    attacker.healUsed = true;
    const healed = Math.min(attacker.maxHp - attacker.hp, Math.round(attacker.maxHp * move.heal));
    attacker.hp += healed;
    this.anims.flashAttacker = { side: attackerSide, t: 0, color: '#9be28a' };
    this.anims[`${attackerSide}Lunge`] = null;
    sfx.heal();
    this.spawnBurst(attackerSide, 'heal', '#a8ef96', 20);
    this.floater(`+${healed}`, attackerSide, 'heal');
    this._updateHud();
    this.say(formatQuip(pick(QUIPS.heal), { a: attacker.name }), 'heal');
    await this.sleep(900);
    return false;
  }

  _impact(attackerSide, defender, defenderSide, res, move) {
    defender.hp = Math.max(0, defender.hp - res.damage);
    this._updateHud();
    this.anims[`flash${defenderSide === 'player' ? 'Player' : 'Enemy'}`] = 0.36;
    this.shake = res.crit ? 0.55 : 0.28;
    const target = this.stage[defenderSide];
    const dir = defenderSide === 'player' ? -1 : 1;
    this.anims[`${defenderSide}Knock`] = { t: 0, dir };
    this.floater(`-${res.damage}`, defenderSide, res.crit ? 'crit' : 'damage');
    if (res.crit) {
      sfx.hit(true);
      this.spawnBurst(defenderSide, 'hit', this.enemyRarity.border, 26);
      this.floater('CRITICAL!', defenderSide, 'crit-label');
      this._flash('#fff3cf');
    } else {
      sfx.hit(false);
      this.spawnBurst(defenderSide, 'hit', '#ffe0a1', 14);
    }
    const tpl = res.crit ? pick(QUIPS.crit) : pick(QUIPS.hit);
    this.say(formatQuip(tpl, { a: attackerSide === 'player' ? this.player.name : this.enemy.name, d: defender.name, move: move.name }), res.crit ? 'crit' : 'hit');
  }

  _flash(color) {
    const f = document.createElement('div');
    f.className = 'battle-flash';
    f.style.background = color;
    this.el.appendChild(f);
    setTimeout(() => f.remove(), 280);
  }

  async _faint(unit, side) {
    this.anims.faint = { side, t: 0, dur: 0.9 };
    sfx.dust();
    this.say(`${unit.name} can't battle on!`, side === 'player' ? 'enemy' : 'player');
    await this.sleep(950);
  }

  async _finishFromFaint(fainted) {
    if (this.closed) return;
    const playerWon = fainted === this.enemy;
    if (this.friendly) {
      if (playerWon) {
        const rewards = grantVictory(this.player.bf, this.wild);
        this.rewards = rewards;
        sfx.victory();
        this.spawnBurst('player', 'status', '#ffe08a', 30);
        this.spawnBurst('enemy', 'status', '#ffe08a', 14);
        this.say(formatQuip(pick(QUIPS.win), {}), 'win');
        await this.sleep(650);
        if (this.closed) return;
        this._showFriendlyVictory(rewards);
      } else {
        recordDefeat(this.player.bf);
        sfx.defeat();
        this.say(formatQuip(pick(QUIPS.lose), {}), 'lose');
        await this.sleep(650);
        if (this.closed) return;
        this._showDefeat();
      }
      return;
    }
    if (playerWon) {
      this.wild.calmed = true;
      const rewards = grantVictory(this.player.bf, this.wild);
      this.rewards = rewards;
      sfx.victory();
      this.spawnBurst('player', 'status', '#ffe08a', 30);
      this.spawnBurst('enemy', 'status', '#ffe08a', 14);
      this.say(formatQuip(pick(QUIPS.win), {}), 'win');
      await this.sleep(650);
      if (this.closed) return;
      this._showVictory(rewards);
    } else {
      recordDefeat(this.player.bf);
      sfx.defeat();
      this.say(formatQuip(pick(QUIPS.lose), {}), 'lose');
      await this.sleep(650);
      if (this.closed) return;
      this._showDefeat();
    }
  }

  _showFriendlyVictory(rewards) {
    const lvlText = rewards.levelUps > 0
      ? `<div class="reward-levelup">✨ Level up! ${this.player.name} reached <b>Lv. ${rewards.newLevel}</b></div>`
      : '';
    const owner = escapeHtml(this.opponentName);
    this.setBusy(true);
    this.overlay.hidden = false;
    this.overlay.innerHTML = `
      <div class="duel-card victory-card rarity-${this.wild.rarity}">
        <div class="duel-ribbon">Victory</div>
        <div class="duel-sparkles" aria-hidden="true">✦ ✧ ✦</div>
        <h2>${this.live ? 'Live duel won!' : 'Friend duel won!'}</h2>
        <p class="duel-sub">${this.live
          ? `You beat ${owner} in a real-time live duel!`
          : `You bested ${owner}'s ${this.enemy.name} in a friendly showdown.`}</p>
        <div class="duel-rewards">
          <div class="reward-chip"><span class="reward-ico">🍯</span><div><small>Nectar</small><strong>+${rewards.nectarGain}</strong></div></div>
          <div class="reward-chip"><span class="reward-ico">⚡</span><div><small>Experience</small><strong>+${rewards.xpGain} XP</strong></div></div>
          <div class="reward-chip"><span class="reward-ico">💛</span><div><small>Bond</small><strong>+${rewards.bondGain}</strong></div></div>
        </div>
        ${lvlText}
        <div class="duel-actions">
          <button class="btn btn-primary" id="duel-return-btn" type="button">Back to the meadow</button>
        </div>
        <p class="duel-fine">${this.live
          ? `Live duel — ${owner} controlled their critter in real time.`
          : `Friendly duel — ${owner}'s critter stayed safely in their own meadow.`}</p>
      </div>`;
    this.overlay.querySelector('#duel-return-btn').addEventListener('click', () => {
      sfx.click();
      this._finish({ outcome: 'win', wildRemoved: false, caught: false });
    });
  }

  // ---- overlays ------------------------------------------------------------
  _showVictory(rewards) {
    const chance = catchChance(this.wild, true);
    const atCap = state.collection.length >= COLLECTION_MAX;
    const lvlText = rewards.levelUps > 0
      ? `<div class="reward-levelup">✨ Level up! ${this.player.name} reached <b>Lv. ${rewards.newLevel}</b></div>`
      : '';
    const vKind = this.enemySpecies.kind;
    const vTitle = vKind === 'snail' ? 'What a find!' : vKind === 'dragonfly' ? 'What a zinger!' : vKind === 'bee' ? 'What a buzz!' : 'What a flutter!';
    this.setBusy(true);
    this.overlay.hidden = false;
    this.overlay.innerHTML = `
      <div class="duel-card victory-card rarity-${this.wild.rarity}">
        <div class="duel-ribbon">Victory</div>
        <div class="duel-sparkles" aria-hidden="true">✦ ✧ ✦</div>
        <h2>${vTitle}</h2>
        <p class="duel-sub">${this.enemy.name} is worn out and <b>calmed</b>. Calmed critters are much easier to catch.</p>
        <div class="duel-rewards">
          <div class="reward-chip"><span class="reward-ico">🍯</span><div><small>Nectar</small><strong>+${rewards.nectarGain}</strong></div></div>
          <div class="reward-chip"><span class="reward-ico">⚡</span><div><small>Experience</small><strong>+${rewards.xpGain} XP</strong></div></div>
          <div class="reward-chip"><span class="reward-ico">💛</span><div><small>Bond</small><strong>+${rewards.bondGain}</strong></div></div>
        </div>
        ${lvlText}
        <div class="duel-actions">
          <button class="btn btn-primary btn-catch-duel" id="duel-catch-btn" type="button" ${atCap ? 'disabled' : ''}>
            <span class="btn-ico">${atCap ? '🪹' : this.enemySpecies.art.icon}</span>
            <span><strong>${atCap ? `Collection full (${COLLECTION_MAX}/${COLLECTION_MAX})` : `Catch ${this.enemy.name}`}</strong><small>${atCap ? 'Release a critter from your Aviary, then catch it out in the meadow' : `${Math.round(chance * 100)}% chance · calmed bonus applied`}</small></span>
          </button>
          <button class="btn btn-ghost" id="duel-return-btn" type="button">Return to the meadow</button>
        </div>
        <p class="duel-fine">${atCap
          ? `Your collection is at its ${COLLECTION_MAX}-critter limit. ${this.enemy.name} will stay in the meadow, calmed — release someone from the Aviary and come back to catch it.`
          : `If you leave now, ${this.enemy.name} stays in the meadow — still calmed and extra catchable.`}</p>
      </div>`;
    if (!atCap) this.overlay.querySelector('#duel-catch-btn').addEventListener('click', () => this._attemptCatch());
    this.overlay.querySelector('#duel-return-btn').addEventListener('click', () => {
      sfx.click();
      this._finish({ outcome: 'win', wildRemoved: false, caught: false });
    });
  }

  async _attemptCatch() {
    if (this.closed || this.overlay.dataset.catching === '1') return;
    const btnCheck = this.overlay.querySelector('#duel-catch-btn');
    if (btnCheck && btnCheck.disabled) return;
    this.overlay.dataset.catching = '1';
    const btn = this.overlay.querySelector('#duel-catch-btn');
    if (btn) { btn.disabled = true; btn.innerHTML = `<span class="btn-ico net-spin">${this.enemySpecies.art.icon}</span><span><strong>Swinging the net…</strong><small>Hold your breath</small></span>`; }
    sfx.whoosh();
    await this.sleep(950);
    if (this.closed) return;
    if (state.collection.length >= COLLECTION_MAX) { this._showCollectionFull(); return; }
    const chance = catchChance(this.wild, true);
    const success = Math.random() < chance;
    if (success) {
      const res = addCaught(this.wild);
      if (res.full) { this._showCollectionFull(); return; }
      sfx.catchSuccess();
      this.hooks.onWildRemoved?.(this.wild.id, 'caught');
      this.removedWild = true;
      this._showCatchResult(true, res);
    } else {
      sfx.catchFail();
      this.hooks.onWildRemoved?.(this.wild.id, 'fled');
      this.removedWild = true;
      this._showCatchResult(false, null);
    }
  }

  _showCollectionFull() {
    this.overlay.dataset.catching = '0';
    this.overlay.innerHTML = `
      <div class="duel-card catch-card miss-card cap-modal">
        <div class="duel-ribbon">🪹 Aviary full · ${state.collection.length}/${COLLECTION_MAX}</div>
        <h2>No room in the aviary!</h2>
        <p class="duel-sub">${this.enemy.name} is still resting in the meadow, calm and happy — but your collection has reached its <b>${COLLECTION_MAX}-critter limit</b>. Release a critter from your Aviary, then come back and catch it.</p>
        <div class="duel-actions"><button class="btn btn-primary" id="duel-full-btn" type="button">Back to the meadow</button></div>
      </div>`;
    this.overlay.querySelector('#duel-full-btn').addEventListener('click', () => {
      sfx.click();
      this._finish({ outcome: 'win', wildRemoved: false, caught: false });
    });
  }

  _showCatchResult(success, res) {
    this.overlay.dataset.catching = '0';
    const kind = this.enemySpecies.kind;
    const caughtLine = kind === 'snail'
      ? 'It cozied straight into your dock.'
      : kind === 'dragonfly'
        ? 'It zipped straight into your dock.'
        : kind === 'bee'
          ? 'It buzzed straight into your dock.'
          : 'It fluttered straight into your dock.';
    const escapedLine = kind === 'snail'
      ? `${this.enemy.name} tucked into its shell and slipped away into the damp grass. It will wander back later.`
      : kind === 'dragonfly'
        ? `${this.enemy.name} darted off across the pond in a blur of glassy wings. It will return later.`
        : kind === 'bee'
          ? `${this.enemy.name} buzzed off over the flower drift in a blur of tiny wings. It will return later.`
          : `${this.enemy.name} gave one indignant flick of its wings and fluttered off over the flowers. There are plenty more in the meadow.`;
    this.overlay.innerHTML = success ? `
      <div class="duel-card catch-card rarity-${this.wild.rarity}">
        <canvas class="duel-portrait" id="duel-portrait" width="260" height="220"></canvas>
        <div class="duel-ribbon">Caught!</div>
        <h2>${this.enemy.name} joins your collection</h2>
        <p class="duel-sub">${res.inDock ? caughtLine : 'Your dock is full, so it settled into your aviary. You can swap it in any time.'}</p>
        <div class="duel-rewards">
          <div class="reward-chip"><span class="reward-ico">${this.enemySpecies.art.icon}</span><div><small>Rarity</small><strong>${this.enemyRarity.name}</strong></div></div>
          <div class="reward-chip"><span class="reward-ico">📖</span><div><small>Field guide</small><strong>${state.stats.caught} caught</strong></div></div>
          <div class="reward-chip"><span class="reward-ico">⚡</span><div><small>Energy</small><strong>${res.butterfly.energy} / 100</strong></div></div>
        </div>
        <div class="duel-actions"><button class="btn btn-primary" id="duel-done-btn" type="button">Back to the meadow</button></div>
      </div>` : `
      <div class="duel-card catch-card miss-card">
        <div class="duel-ribbon">So close!</div>
        <h2>It slipped the net!</h2>
        <p class="duel-sub">${escapedLine}</p>
        <div class="duel-actions"><button class="btn btn-primary" id="duel-done-btn" type="button">Back to the meadow</button></div>
      </div>`;
    if (success) {
      const c = this.overlay.querySelector('#duel-portrait');
      if (c) renderPortrait(c, this.wild, { width: 260, height: 220, fill: 0.86, sparkles: this.enemyRarity.sparkle > 0 ? this.enemyRarity.sparkle * 5 : 0, time: 1.3 });
    }
    this.overlay.querySelector('#duel-done-btn').addEventListener('click', () => {
      sfx.click();
      this._finish({ outcome: 'win', wildRemoved: this.removedWild, caught: success });
    });
  }

  _showDefeat() {
    this.setBusy(true);
    this.overlay.hidden = false;
    const foe = this.friendly
      ? `${escapeHtml(this.opponentName)}'s ${this.enemy.name}`
      : this.enemy.name;
    const defeatTitle = this.live ? 'Live duel lost!' : 'Oh, dear!';
    const defeatSub = this.live
      ? `${this.player.name} needs a breather. ${foe} outplayed you in real time.`
      : `${this.player.name} needs a breather. ${foe} was just too tough this time.`;
    this.overlay.innerHTML = `
      <div class="duel-card defeat-card">
        <div class="duel-ribbon">Defeated</div>
        <h2>${defeatTitle}</h2>
        <p class="duel-sub">${defeatSub}</p>
        <div class="duel-tip"><span>💡</span><p>Tip: rarer critters are stronger. Feed your dock nectar to restore energy, level up in easier duels, or come back with a rarer friend. Remember you can release unwanted adults to stay under the ${COLLECTION_MAX}-critter limit.</p></div>
        <div class="duel-actions"><button class="btn btn-primary" id="duel-done-btn" type="button">Back to the meadow</button></div>
      </div>`;
    this.overlay.querySelector('#duel-done-btn').addEventListener('click', () => {
      sfx.click();
      this._finish({ outcome: 'lose', wildRemoved: false, caught: false });
    });
  }

  _finish(result) {
    if (this.closed) return;
    this.closed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.keyHandler);
    window.removeEventListener('resize', this.resizeHandler);
    for (const id of this.sleeps) clearTimeout(id);
    this.sleeps.clear();
    this.root.innerHTML = '';
    this.hooks.onExit?.(result);
  }

  // ---- animation loop ------------------------------------------------------
  _loop(now) {
    if (this.closed) return;
    const t = now / 1000;
    const dt = Math.min(0.05, Math.max(0.001, t - (this._lastT || t)));
    this._lastT = t;
    this.time += dt;
    this._update(dt);
    this._draw();
    this.raf = requestAnimationFrame(this._loop);
  }

  _update(dt) {
    this.shake = Math.max(0, this.shake - dt * 1.6);
    for (const side of ['player', 'enemy']) {
      const key = `${side}Lunge`;
      const a = this.anims[key];
      if (a) {
        a.t += dt;
        const p = clamp(a.t / a.dur, 0, 1);
        const dir = side === 'player' ? 1 : -1;
        // quick lunge out, slower recovery
        let amt;
        if (p < 0.32) amt = Math.sin((p / 0.32) * Math.PI * 0.5);
        else amt = Math.cos(((p - 0.32) / 0.68) * Math.PI * 0.5);
        const dist = this.stage.size * 0.52 * amt;
        this.lunge[side].x = dir * dist;
        this.lunge[side].y = -Math.abs(Math.sin(p * Math.PI)) * 20;
        if (p >= 1) { this.anims[key] = null; this.lunge[side].x = 0; this.lunge[side].y = 0; }
      }
    }
    // knockback / dodge
    for (const side of ['player', 'enemy']) {
      const k = this.anims[`${side}Knock`];
      if (k) {
        k.t += dt;
        const p = clamp(k.t / 0.42, 0, 1);
        const amt = Math.sin(p * Math.PI) * (1 - p * 0.3);
        const dir = side === 'player' ? -1 : 1;
        this.lungeOffset = this.lungeOffset || { player: { x: 0, y: 0 }, enemy: { x: 0, y: 0 } };
        this.lungeOffset[side].x = k.dir * this.stage.size * 0.2 * amt;
        this.lungeOffset[side].y = -Math.sin(p * Math.PI) * 12;
        if (p >= 1) { this.anims[`${side}Knock`] = null; this.lungeOffset[side].x = 0; this.lungeOffset[side].y = 0; }
      }
      const d = this.anims[`${side}Dodge`];
      if (d > 0) {
        this.anims[`${side}Dodge`] = Math.max(0, d - dt);
        const p = 1 - this.anims[`${side}Dodge`] / 0.45;
        const l = this.lungeOffset || (this.lungeOffset = { player: { x: 0, y: 0 }, enemy: { x: 0, y: 0 } });
        l[side].x = (side === 'player' ? -1 : 1) * Math.sin(p * Math.PI) * this.stage.size * 0.22;
        l[side].y = -Math.sin(p * Math.PI) * 38;
      }
    }
    this.anims.flashPlayer = Math.max(0, this.anims.flashPlayer - dt);
    this.anims.flashEnemy = Math.max(0, this.anims.flashEnemy - dt);
    if (this.anims.starSwirl) {
      this.anims.starSwirl.t += dt;
      if (this.anims.starSwirl.t >= this.anims.starSwirl.dur) this.anims.starSwirl = null;
    }
    if (this.anims.flashAttacker) {
      this.anims.flashAttacker.t += dt;
      if (this.anims.flashAttacker.t > 0.5) this.anims.flashAttacker = null;
    }
    if (this.anims.faint) {
      this.anims.faint.t += dt;
    }
    // particles
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) { this.particles.splice(i, 1); continue; }
      p.vy += p.gravity * dt;
      p.vx *= 1 - dt * 1.2;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
    // petals
    for (const p of this.petals) {
      p.x += (p.vx + Math.sin(this.time * 1.2 + p.ph) * 18) * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      if (p.x > this.W + 20) p.x = -20;
      if (p.y > this.H + 20) { p.y = -10; p.x = Math.random() * this.W; }
    }
  }

  _draw() {
    const ctx = this.ctx, W = this.W, H = this.H, t = this.time, s = this.stage;
    const dpr = this.dpr || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // ----- sky
    const sky = ctx.createLinearGradient(0, 0, 0, s.horizon + H * 0.08);
    sky.addColorStop(0, '#5aa7dd');
    sky.addColorStop(0.45, '#96cfec');
    sky.addColorStop(0.8, '#e8e5d5');
    sky.addColorStop(1, '#ffdcb4');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, s.horizon + H * 0.1);

    // sun glow
    const sunX = W * 0.79, sunY = H * 0.16;
    const sun = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, Math.max(W, H) * 0.3);
    sun.addColorStop(0, 'rgba(255,248,222,.95)');
    sun.addColorStop(0.08, 'rgba(255,240,205,.8)');
    sun.addColorStop(0.3, 'rgba(255,225,178,.28)');
    sun.addColorStop(1, 'rgba(255,220,170,0)');
    ctx.fillStyle = sun; ctx.fillRect(0, 0, W, H * 0.65);
    ctx.beginPath(); ctx.arc(sunX, sunY, 38, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,249,226,.92)'; ctx.fill();

    // clouds
    const cloudDefs = [[0.12, 0.18, 1.05, 0.18], [0.36, 0.1, 0.78, 0.13], [0.58, 0.26, 0.95, 0.15], [0.9, 0.32, 0.85, 0.14], [0.24, 0.36, 0.65, 0.1]];
    for (let i = 0; i < cloudDefs.length; i += 1) {
      const [fx, fy, fs, fa] = cloudDefs[i];
      const cx = ((fx + t * 0.004 * (1 + i * 0.22)) % 1.2 - 0.1) * W;
      const cy = fy * H + Math.sin(t * 0.2 + i) * 4;
      this._drawCloud(ctx, cx, cy, fs * W * 0.08, fa);
    }

    // distant mountains
    this._drawRidge(ctx, s.horizon + H * 0.01, H * 0.12, '#9ebfb8', 0.55, 0.004, 0.2);
    this._drawRidge(ctx, s.horizon + H * 0.035, H * 0.09, '#7fae8d', 0.75, 0.007, 1.7);

    // meadow
    const meadow = ctx.createLinearGradient(0, s.horizon, 0, H);
    meadow.addColorStop(0, '#a7c977');
    meadow.addColorStop(0.28, '#7fb35e');
    meadow.addColorStop(0.65, '#58954d');
    meadow.addColorStop(1, '#3e7941');
    ctx.fillStyle = meadow;
    ctx.beginPath();
    ctx.moveTo(0, s.horizon + H * 0.05);
    ctx.bezierCurveTo(W * 0.22, s.horizon - H * 0.015, W * 0.42, s.horizon + H * 0.055, W * 0.6, s.horizon + H * 0.035);
    ctx.bezierCurveTo(W * 0.78, s.horizon + H * 0.015, W * 0.9, s.horizon - H * 0.01, W, s.horizon + H * 0.035);
    ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();

    // soft light shaft
    const shaft = ctx.createLinearGradient(W * 0.72, 0, W * 0.45, H);
    shaft.addColorStop(0, 'rgba(255,236,190,.24)'); shaft.addColorStop(0.7, 'rgba(255,236,190,0)');
    ctx.fillStyle = shaft; ctx.beginPath();
    ctx.moveTo(W * 0.72, 0); ctx.lineTo(W * 0.86, 0); ctx.lineTo(W * 0.5, H); ctx.lineTo(W * 0.3, H); ctx.closePath(); ctx.fill();

    // terrain stripes / path
    ctx.save();
    ctx.globalAlpha = 0.18;
    for (let i = 0; i < 5; i += 1) {
      const yy = s.horizon + (i + 1) * (H - s.horizon) * 0.13;
      ctx.beginPath();
      ctx.ellipse(W * (0.2 + (i % 2) * 0.55), yy, W * 0.35, H * 0.035, -0.04, 0, Math.PI * 2);
      ctx.fillStyle = i % 2 ? '#c7dc8e' : '#3f7d45'; ctx.fill();
    }
    ctx.restore();

    // duel ring
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(W / 2, s.ground + H * 0.012, W * 0.37, H * 0.088, 0, 0, Math.PI * 2);
    const ringGrad = ctx.createRadialGradient(W / 2, s.ground, 10, W / 2, s.ground, W * 0.37);
    ringGrad.addColorStop(0, 'rgba(232,215,162,.42)');
    ringGrad.addColorStop(0.72, 'rgba(214,197,137,.3)');
    ringGrad.addColorStop(0.88, 'rgba(244,229,180,.35)');
    ringGrad.addColorStop(1, 'rgba(244,229,180,0)');
    ctx.fillStyle = ringGrad; ctx.fill();
    ctx.strokeStyle = 'rgba(255,246,214,.34)'; ctx.lineWidth = 2.5; ctx.setLineDash([4, 14]); ctx.stroke();
    ctx.restore();

    // mid-ground flowers framing the ring
    for (const f of this.stageFlowers) {
      if (f.layer !== 0) continue;
      this._drawStageFlower(ctx, f.x, f.y, f.s * s.size * 0.058, f.color, f.ph, t);
    }

    // shadows & ground rings under the butterflies
    const posP = { x: s.player.x + this.lunge.player.x + (this.lungeOffset?.player.x || 0), y: s.player.y + this.lunge.player.y + (this.lungeOffset?.player.y || 0) };
    const posE = { x: s.enemy.x + this.lunge.enemy.x + (this.lungeOffset?.enemy.x || 0), y: s.enemy.y + this.lunge.enemy.y + (this.lungeOffset?.enemy.y || 0) };
    this._drawGroundRing(ctx, posP.x, s.ground + H * 0.006, s.size * 0.33, this.playerRarity.color, t, 0);
    this._drawGroundRing(ctx, posE.x, s.ground + H * 0.006, s.size * 0.33, this.enemyRarity.color, t, 1.9);

    // characters layer (with screen shake)
    ctx.save();
    if (this.shake > 0) {
      const sh = this.shake * 18;
      ctx.translate((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh);
    }

    // particles behind? draw after butterflies for sparkle on top
    const playerFlap = 0.28 + 0.72 * (0.5 + 0.5 * Math.sin(t * 5.4 + this.flapPhase));
    const enemySpeed = this.enemySpecies.art.shape === 'birdwing' ? 4.6 : 5.2;
    const enemyFlap = 0.28 + 0.72 * (0.5 + 0.5 * Math.sin(t * enemySpeed + 1.7));

    this._drawFighter(ctx, 'player', posP, playerFlap, t);
    this._drawFighter(ctx, 'enemy', posE, enemyFlap, t);

    // particles
    for (const p of this.particles) {
      const a = 1 - p.life / p.maxLife;
      ctx.save();
      ctx.globalAlpha = clamp(a, 0, 1);
      if (p.shape === 'star') {
        this._star(ctx, p.x, p.y, p.size * (0.6 + a * 0.6), p.color, p.rot);
      } else if (p.shape === 'petal') {
        ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.ellipse(0, 0, p.size * 0.8, p.size * 0.42, 0, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.size * 0.5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    // star swirl status effect
    if (this.anims.starSwirl) {
      const sw = this.anims.starSwirl;
      const target = sw.side === 'player' ? posP : posE;
      const p = sw.t / sw.dur;
      for (let i = 0; i < 5; i += 1) {
        const ang = t * 6 + (i / 5) * Math.PI * 2;
        const rad = s.size * 0.42;
        this._star(ctx, target.x + Math.cos(ang) * rad, target.y - s.size * 0.12 + Math.sin(ang) * rad * 0.32, 11 * Math.sin(Math.PI * clamp(p, 0.05, 0.95)), '#ffe38a', ang);
      }
    }

    ctx.restore();

    // floating petals in foreground
    for (const p of this.petals) {
      ctx.save();
      ctx.globalAlpha = 0.65;
      ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r * 0.48, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    // foreground flowers in the lower corners, peeking around the UI
    for (const f of this.stageFlowers) {
      if (f.layer !== 1) continue;
      this._drawStageFlower(ctx, f.x, f.y, f.s * s.size * 0.072, f.color, f.ph, t);
    }

    // soft bottom fade to seat the command panel
    const fade = ctx.createLinearGradient(0, H * 0.74, 0, H);
    fade.addColorStop(0, 'rgba(18,36,24,0)'); fade.addColorStop(1, 'rgba(14,30,20,.62)');
    ctx.fillStyle = fade; ctx.fillRect(0, H * 0.74, W, H * 0.26);
  }

  _drawCloud(ctx, x, y, r, alpha) {
    ctx.save(); ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(255,248,238,.9)';
    ctx.beginPath();
    ctx.arc(x - r * 0.9, y + r * 0.15, r * 0.55, 0, Math.PI * 2);
    ctx.arc(x - r * 0.35, y - r * 0.12, r * 0.72, 0, Math.PI * 2);
    ctx.arc(x + r * 0.35, y - r * 0.2, r * 0.62, 0, Math.PI * 2);
    ctx.arc(x + r * 0.95, y + r * 0.12, r * 0.5, 0, Math.PI * 2);
    ctx.arc(x + r * 0.1, y + r * 0.3, r * 0.85, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawRidge(ctx, baseY, amp, color, alpha, freq, phase) {
    ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(0, this.H);
    for (let x = 0; x <= this.W + 10; x += 14) {
      const y = baseY - (Math.sin(x * freq + phase) * 0.5 + Math.sin(x * freq * 2.3 + phase * 2.1) * 0.3 + 0.55) * amp;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(this.W, this.H); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  _drawStageFlower(ctx, x, y, r, color, ph, t) {
    const sway = Math.sin(t * 1.5 + ph) * r * 0.12;
    const h = r * 5.2;
    ctx.save();
    ctx.strokeStyle = 'rgba(50,104,58,.85)'; ctx.lineWidth = Math.max(1.4, r * 0.28); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y + h); ctx.quadraticCurveTo(x + sway * 0.4, y + h * 0.5, x + sway, y); ctx.stroke();
    ctx.fillStyle = 'rgba(72,128,68,.8)';
    ctx.beginPath(); ctx.ellipse(x - r * 0.9, y + h * 0.62, r * 1.1, r * 0.36, -0.5, 0, Math.PI * 2); ctx.fill();
    const cx = x + sway, cy = y;
    ctx.fillStyle = color;
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2 + ph;
      ctx.beginPath(); ctx.ellipse(cx + Math.cos(a) * r * 0.82, cy + Math.sin(a) * r * 0.62, r * 0.72, r * 0.42, a, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = color === '#ffd447' ? '#c9791a' : '#ffd447';
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.42, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  _drawGroundRing(ctx, x, y, r, color, t, phase) {
    ctx.save();
    const pulse = 0.5 + 0.5 * Math.sin(t * 2 + phase);
    ctx.translate(x, y);
    ctx.scale(1, 0.3);
    const g = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r);
    g.addColorStop(0, 'rgba(255,240,190,.16)');
    g.addColorStop(0.8, hexA(color, 0.2 + pulse * 0.08));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = hexA(color, 0.55 + pulse * 0.2); ctx.lineWidth = 3; ctx.setLineDash([10, 9]); ctx.lineDashOffset = -t * 14;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    // shadow directly under butterfly
    ctx.save();
    const sg = ctx.createRadialGradient(x, y, 2, x, y, r * 0.78);
    sg.addColorStop(0, 'rgba(22,44,26,.36)'); sg.addColorStop(1, 'rgba(22,44,26,0)');
    ctx.translate(x, y); ctx.scale(1, 0.3);
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  _drawFighter(ctx, side, pos, flap, t) {
    const unit = side === 'player' ? this.player : this.enemy;
    const rarity = side === 'player' ? this.playerRarity : this.enemyRarity;
    const faint = this.anims.faint;
    if (faint && faint.side === side && faint.t > faint.dur) return;
    const size = this.stage.size * 1.02;
    const bob = Math.sin(t * 2.2 + (side === 'player' ? 0 : 1.7)) * size * 0.018;
    ctx.save();
    ctx.translate(pos.x, pos.y + bob);
    let alpha = 1, scale = 1;
    if (faint && faint.side === side) {
      const p = clamp(faint.t / faint.dur, 0, 1);
      ctx.rotate(p * 0.9 * (side === 'player' ? -1 : 1));
      ctx.translate(0, p * size * 0.35);
      alpha = 1 - p * p;
      scale = 1 - p * 0.22;
    }
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;

    const flash = this.anims[`flash${side === 'player' ? 'Player' : 'Enemy'}`] || 0;
    if (flash > 0) {
      // white-hot hit flash behind the wings
      const fg = ctx.createRadialGradient(0, 0, 4, 0, 0, size * 0.62);
      fg.addColorStop(0, `rgba(255,255,255,${clamp(flash * 3.2, 0, 0.95)})`);
      fg.addColorStop(0.5, `rgba(255,220,150,${clamp(flash * 1.6, 0, 0.55)})`);
      fg.addColorStop(1, 'rgba(255,220,150,0)');
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(0, 0, size * 0.62, 0, Math.PI * 2); ctx.fill();
    }
    if (this.anims.flashAttacker && this.anims.flashAttacker.side === side) {
      const fa = this.anims.flashAttacker;
      const a = 1 - fa.t / 0.5;
      const fg = ctx.createRadialGradient(0, 0, 4, 0, 0, size * 0.7);
      fg.addColorStop(0, `rgba(170,255,170,${0.42 * a})`); fg.addColorStop(1, 'rgba(170,255,170,0)');
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(0, 0, size * 0.7, 0, Math.PI * 2); ctx.fill();
    }

    const flip = side === 'enemy' ? -1 : 1;
    // a little lean while lunging
    ctx.rotate(flip * clamp(this.lunge[side].x / (this.stage.size || 1), -0.6, 0.6) * 0.12);
    drawButterfly(ctx, 0, 0, size, { speciesId: unit.speciesId, seed: unit.seed }, {
      flapX: flap,
      sparkles: rarity.sparkle > 0 ? rarity.sparkle * 4 : 0,
      time: t,
      glow: rarity.sparkle > 0,
      fill: 0.9,
    });
    if (flash > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = clamp(flash * 2.4, 0, 0.85);
      // cheap tint: soft white radial over the butterfly
      const tg = ctx.createRadialGradient(0, 0, 2, 0, 0, size * 0.46);
      tg.addColorStop(0, 'rgba(255,255,255,.85)'); tg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = tg; ctx.beginPath(); ctx.arc(0, 0, size * 0.46, 0, Math.PI * 2); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
  }

  _star(ctx, x, y, r, color, rot = 0) {
    if (r <= 0) return;
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = r * 1.2;
    ctx.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const a = (i * Math.PI) / 4, rr = i % 2 === 0 ? r : r * 0.26;
      const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}

function hexA(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
