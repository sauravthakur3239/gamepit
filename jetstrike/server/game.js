import {
  WEAPONS,
  PRIMARY_POOL,
  SPAWN_LOADOUTS,
  GRENADES,
  NADE_TYPES,
  STUN_MOVE,
  MELEE,
  HAZARD_DPS,
  makeSlot,
  projLife,
  startNades,
} from '../shared/weapons.js';
import { muzzle, angleDiff } from '../shared/weapons-util.js';
import {
  PW,
  PH,
  HEAD,
  MAX_HP,
  FUEL_MAX,
  stepBody,
  segBox,
  segTiles,
  stepBouncer,
  stepDisc,
  lineOfSight,
  solidPx,
  bodyInHazard,
} from '../shared/physics.js';
import { getMap, MAP_LIST } from '../shared/maps.js';
import { BotBrain } from './bot.js';
import { BUILD } from '../shared/version.js';

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const TICK_RATE = 60;
const DT = 1 / TICK_RATE;
// Lag compensation: a human's shots are checked against where enemies were on that player's
// screen (their ping + the client's 100 ms smoothing delay), capped so nobody gets hit far behind cover.
const CLIENT_INTERP = 0.1,
  MAX_REWIND = 0.3,
  HIST_LEN = Math.ceil((MAX_REWIND + 0.05) * TICK_RATE);
const COLORS = [
  '#e74c3c',
  '#3498db',
  '#2ecc71',
  '#f1c40f',
  '#9b59b6',
  '#e67e22',
  '#1abc9c',
  '#ff6fb5',
  '#ecf0f1',
  '#95a5a6',
  '#c0392b',
  '#2980b9',
];
const TEAM_COLORS = [
  ['#e74c3c', '#ff7b6b', '#c0392b', '#ff9f43', '#d35454', '#ff6f91'],
  ['#3498db', '#5dade2', '#2e86de', '#48dbfb', '#4a69bd', '#22a6b3'],
];
const BOT_NAMES = ['Rook', 'Viper', 'Ace', 'Bolt', 'Nova', 'Grit', 'Jinx', 'Moss', 'Echo', 'Flint', 'Kite', 'Rex'];
const MAX_PLAYERS = 12;
const RESPAWN_TIME = 3;
const SPAWN_PROTECT = 2;
const MAX_MOVE_SPEED = 1500; // px/s allowed from client reports (includes knockback)
const MOVE_BANK_MAX = MAX_MOVE_SPEED * 0.4; // px of movement a client can bank (absorbs late/bunched state messages)
const MAX_ACT_AGE = 0.1; // s: oldest a batched action may claim to be
const ACTIONS = new Set(['fire', 'gren', 'melee', 'reload', 'swap', 'pickup']); // may ride inside a state update
const FIRE_SLACK = 0.25; // s of fire-rate credit, so network jitter never eats legit shots
const MELEE_SLACK = 0.2; // same, for melee swings
const END_TIME = 15; // s between matches: final-kill replay, results and the map vote
const REJOIN_GRACE = 20; // s a dropped player's slot (and score) is kept for a reconnect
const AFK_KICK = 300; // s without any input before a human is removed (keeps idle tabs from running rooms all night)
const fin = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : d);
const newToken = () =>
  globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36);

export class Room {
  constructor(code, opts, onEmpty) {
    this.code = code;
    this.build = opts.build || BUILD;
    this.map = getMap(opts.map);
    this.mode = opts.mode === 'tdm' ? 'tdm' : 'ffa';
    this.difficulty = ['easy', 'normal', 'hard'].includes(opts.difficulty) ? opts.difficulty : 'normal';
    this.botCount = Math.max(0, Math.min(11, opts.bots | 0));
    this.matchLength = Math.max(60, Math.min(1200, (fin(opts.minutes, 0) || 6) * 60));
    this.killLimit = Math.max(5, Math.min(200, fin(opts.killLimit, 0) || (this.mode === 'tdm' ? 40 : 25)));
    this.onEmpty = onEmpty;
    this.players = new Map();
    this.projs = [];
    this.pickups = [];
    this.events = [];
    this.teamScores = [0, 0];
    this.nextId = 1;
    this.nextPk = 1;
    this.nextKey = 1;
    this.now = 0;
    this.tickN = 0;
    this.state = 'playing';
    this.timeLeft = this.matchLength;
    this.endAt = 0;
    this.winTeam = -1;
    this.voteOpts = [];
    this.votes = new Map();
    this.initPickups();
    this.syncBots();
    // Fixed-step loop driven by the real clock: setInterval alone drifts (Node rounds
    // 16.67ms down, giving ~62 ticks/s), so wake often and run however many ticks are due.
    this.lastTime = performance.now();
    this.acc = 0;
    this.timer = setInterval(() => {
      const t = performance.now();
      this.acc = Math.min(this.acc + (t - this.lastTime) / 1000, DT * 6); // cap catch-up after a stall
      this.lastTime = t;
      while (this.acc >= DT && !this.destroyed) {
        this.acc -= DT;
        try {
          this.tick();
        } catch (err) {
          this.events = [];
          const t = Date.now();
          if (!(t - this.errAt < 5000)) {
            this.errAt = t;
            console.error(`[room ${this.code}] tick error`, err);
          }
        }
      }
    }, 4);
  }

  info() {
    const bots = [...this.players.values()].filter((p) => p.bot).length;
    return {
      code: this.code,
      map: this.map.name,
      mapId: this.map.id,
      mode: this.mode,
      difficulty: this.difficulty,
      humans: this.humans().length,
      bots,
      players: this.players.size,
    };
  }

  // ---------------------------------------------------------------- players
  humans() {
    return [...this.players.values()].filter((p) => !p.bot);
  }
  isEnemy(a, b) {
    return a !== b && (this.mode !== 'tdm' || a.team !== b.team);
  }
  isEnemyTeam(owner, ownerTeam, target) {
    if (owner) return this.isEnemy(owner, target);
    return this.mode !== 'tdm' || ownerTeam < 0 || ownerTeam !== target.team;
  }

  pickColor(want, team) {
    const used = new Set([...this.players.values()].map((p) => p.color));
    const pool = team >= 0 ? TEAM_COLORS[team] : COLORS;
    if (team < 0 && want && COLORS.includes(want) && !used.has(want)) return want;
    return pool.find((c) => !used.has(c)) || pool[Math.floor(Math.random() * pool.length)];
  }

  teamCounts() {
    const c = [0, 0];
    for (const p of this.players.values()) if (p.team >= 0) c[p.team]++;
    return c;
  }

  addPlayer({ name, color, ws, bot }) {
    if (this.players.size >= MAX_PLAYERS) {
      const b = [...this.players.values()].find((p) => p.bot);
      if (!b || bot) return null;
      this.removePlayer(b.id, true);
    }
    const id = this.nextId++;
    let team = -1;
    if (this.mode === 'tdm') {
      const c = this.teamCounts();
      team = c[0] < c[1] ? 0 : c[1] < c[0] ? 1 : bot ? id % 2 : 0;
    }
    // strip control characters from names
    const clean =
      String(name || 'Player')
        .replace(/[\u0000-\u001f<>]/g, '') // eslint-disable-line no-control-regex
        .trim()
        .slice(0, 16) || 'Player';
    const p = {
      id,
      name: clean,
      team,
      color: this.pickColor(color, team),
      ws,
      bot: !!bot,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      fuel: FUEL_MAX,
      onGround: false,
      jetting: false,
      groundTime: 0,
      aim: 0,
      alive: false,
      hp: MAX_HP,
      kills: 0,
      deaths: 0,
      dmg: 0, // match stats for the results screen: damage dealt, headshot kills, best run without dying
      heads: 0,
      run: 0,
      best: 0,
      life: 0,
      slots: [null, makeSlot('pistol')],
      cur: 1,
      nades: { frag: 0, sticky: 0, emp: 0 },
      stunUntil: 0,
      lastFire: -9,
      reloadAt: 0,
      reloading: false,
      meleeAt: 0,
      lastHurt: -9,
      respawnAt: this.now + (bot ? 1.5 : 0.5),
      protUntil: 0,
      rtt: 0,
      hist: [],
      spawnAt: this.now,
      lastStateAt: this.now,
      hazardAcc: 0,
      lastAttacker: null,
      lastAttackAt: -99,
      burstN: 0,
      moveBank: 0,
      fireT: new WeakMap(),
      activeAt: this.now,
      token: bot ? null : newToken(),
      dropAt: 0,
    };
    if (bot) p.brain = new BotBrain(p, this);
    this.players.set(id, p);
    this.balanceTeams();
    this.sendRoster();
    return p;
  }

  // a human whose connection dropped without saying goodbye: hide them from the world but keep
  // their slot and score for REJOIN_GRACE seconds, so a phone switching networks can come back
  dropPlayer(p) {
    if (!this.players.has(p.id) || p.bot) return;
    p.ws = null;
    p.dropAt = this.now;
    if (p.alive) {
      p.alive = false;
      this.push({ t: 'gone', id: p.id });
    }
    p.respawnAt = Infinity;
    if (this.votes.delete(p.id) && this.state === 'ended') this.push({ t: 'vote', ...this.voteSummary() });
  }

  // reconnect with the token from 'welcome': same player, same score, fresh spawn in a moment
  resume(p, ws) {
    const old = p.ws;
    p.ws = ws;
    p.dropAt = 0;
    p.activeAt = this.now;
    if (old && old !== ws) {
      try {
        old.close();
      } catch {
        /* gone */
      }
    }
    if (p.alive) {
      p.alive = false;
      this.push({ t: 'gone', id: p.id });
    }
    p.respawnAt = this.now + 1;
    this.welcome(p);
    this.push({ t: 'chat', id: 0, m: `${p.name} reconnected` });
  }

  byToken(token) {
    if (typeof token !== 'string' || !token) return null;
    for (const p of this.players.values()) if (p.token === token) return p;
    return null;
  }

  kick(p, why) {
    this.send(p, { t: 'kick', m: why });
    const ws = p.ws;
    this.removePlayer(p.id);
    if (ws) {
      try {
        ws.close();
      } catch {
        /* gone */
      }
    }
  }

  removePlayer(id, silent) {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    const hadVote = this.votes.delete(id);
    if (!silent) this.push({ t: 'chat', id: 0, m: `${p.name} left the game` });
    if (!p.bot && this.humans().length === 0) {
      this.destroy();
      return;
    }
    if (!p.bot) this.syncBots();
    this.balanceTeams();
    this.sendRoster();
    if (hadVote && this.state === 'ended') this.push({ t: 'vote', ...this.voteSummary() });
  }

  // keep TDM teams within one player of each other by moving bots
  balanceTeams() {
    if (this.mode !== 'tdm') return;
    for (let guard = 0; guard < 12; guard++) {
      const c = this.teamCounts();
      if (Math.abs(c[0] - c[1]) <= 1) return;
      const big = c[0] > c[1] ? 0 : 1;
      const bot = [...this.players.values()].find((p) => p.bot && p.team === big);
      if (!bot) return;
      bot.team = 1 - big;
      bot.color = this.pickColor(null, bot.team);
      if (bot.alive) {
        bot.alive = false;
        bot.respawnAt = this.now + 1;
        this.push({ t: 'gone', id: bot.id });
      }
    }
  }

  syncBots() {
    const bots = [...this.players.values()].filter((p) => p.bot);
    for (let i = bots.length; i < this.botCount; i++) {
      const used = new Set([...this.players.values()].map((p) => p.name));
      const name = BOT_NAMES.find((n) => !used.has(n + ' [BOT]')) || 'Bot';
      if (!this.addPlayer({ name: name + ' [BOT]', bot: true })) break;
    }
  }

  destroy() {
    this.destroyed = true;
    clearInterval(this.timer);
    this.onEmpty?.(this.code);
  }

  roster() {
    return [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      team: p.team,
      bot: p.bot,
      kills: p.kills,
      deaths: p.deaths,
    }));
  }
  // final table: the roster plus each player's match stats
  standings() {
    return [...this.players.values()]
      .map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        team: p.team,
        bot: p.bot,
        kills: p.kills,
        deaths: p.deaths,
        dmg: p.dmg,
        heads: p.heads,
        best: p.best,
      }))
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  }
  sendRoster() {
    this.push({ t: 'roster', players: this.roster(), ts: this.teamScores });
  }

  pickVoteOptions() {
    const all = MAP_LIST.map((m) => m.id);
    const others = all.filter((id) => id !== this.map.id);
    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [others[i], others[j]] = [others[j], others[i]];
    }
    const opts = others.slice(0, 2);
    if (all.includes(this.map.id)) opts.push(this.map.id);
    while (opts.length < Math.min(3, all.length)) {
      const next = all.find((id) => !opts.includes(id));
      if (!next) break;
      opts.push(next);
    }
    return opts;
  }

  voteSummary() {
    const counts = this.voteOpts.map((id) => {
      let n = 0;
      for (const v of this.votes.values()) if (v === id) n++;
      return n;
    });
    return { opts: this.voteOpts, counts, current: this.map.id };
  }

  welcome(p) {
    const msg = {
      t: 'welcome',
      id: p.id,
      rk: p.token,
      v: this.build,
      room: this.code,
      map: this.map.id,
      mode: this.mode,
      difficulty: this.difficulty,
      players: this.roster(),
      pickups: this.pickups.map((pk) => this.pkInfo(pk)),
      state: this.state,
      timeLeft: this.timeLeft,
      killLimit: this.killLimit,
      ts: this.teamScores,
    };
    if (this.state === 'ended') {
      msg.standings = this.standings();
      msg.winTeam = this.winTeam;
      msg.next = Math.max(0, this.endAt - this.now);
      msg.vote = this.voteSummary();
    }
    this.send(p, msg);
  }

  // ---------------------------------------------------------------- pickups
  initPickups() {
    this.pickups = [];
    for (const s of this.map.weapons)
      this.pickups.push({
        id: this.nextPk++,
        x: s.x,
        y: s.y,
        type: 'wpn',
        weapon: this.randWeapon(),
        active: true,
        respawnAt: 0,
      });
    for (const s of this.map.health)
      this.pickups.push({ id: this.nextPk++, x: s.x, y: s.y, type: 'hp', active: true, respawnAt: 0 });
  }
  randWeapon() {
    return PRIMARY_POOL[Math.floor(Math.random() * PRIMARY_POOL.length)];
  }
  pkInfo(pk) {
    return { id: pk.id, x: pk.x, y: pk.y, type: pk.type, weapon: pk.weapon, active: pk.active, temp: !!pk.temp };
  }

  tryPickup(p, manual) {
    if (!p.alive) return;
    let best = null,
      bd = 52 * 52,
      healed = false;
    for (const pk of this.pickups) {
      if (!pk.active) continue;
      const d = (pk.x - p.x) ** 2 + (pk.y - p.y) ** 2;
      if (d > bd) continue;
      if (pk.type === 'hp') {
        if (healed || p.hp >= MAX_HP) continue; // one health pack per pickup pass
        healed = true;
        p.hp = Math.min(MAX_HP, p.hp + 60);
        this.consume(pk, 20);
        this.push({ t: 'heal', id: p.id, hp: p.hp });
        continue;
      }
      const auto = !p.slots[0] || (p.slots[0].mag <= 0 && p.slots[0].reserve === 0);
      if (manual || auto) {
        best = pk;
        bd = d;
      }
    }
    if (best) {
      const old = p.slots[0];
      p.slots[0] = best.ammo ? { ...best.ammo } : makeSlot(best.weapon);
      p.cur = 0;
      p.reloading = false;
      p.burstN = 0;
      this.push({ t: 'got', id: p.id, w: best.weapon });
      if (old && manual && (old.mag > 0 || old.reserve !== 0)) {
        if (best.temp) {
          best.weapon = old.id;
          best.ammo = { ...old };
          best.expire = this.now + 20;
          this.push({ t: 'pk', pk: this.pkInfo(best) });
        } else {
          this.consume(best, 15);
          this.dropWeapon(old, best.x, best.y);
        }
      } else this.consume(best, 15);
      this.sendInv(p);
    }
  }

  consume(pk, respawn) {
    if (pk.temp) {
      this.pickups = this.pickups.filter((o) => o !== pk);
      this.push({ t: 'pkdel', id: pk.id });
      return;
    }
    pk.active = false;
    pk.respawnAt = this.now + respawn;
    this.push({ t: 'pk', pk: this.pkInfo(pk) });
  }

  dropWeapon(slot, x, y) {
    if (!slot || slot.id === 'pistol') return;
    if (slot.mag <= 0 && slot.reserve === 0) return;
    if (this.pickups.filter((p) => p.temp).length > 16) return;
    const pk = {
      id: this.nextPk++,
      x,
      y,
      type: 'wpn',
      weapon: slot.id,
      active: true,
      temp: true,
      ammo: { ...slot },
      expire: this.now + 20,
    };
    this.pickups.push(pk);
    this.push({ t: 'pk', pk: this.pkInfo(pk) });
  }

  // ---------------------------------------------------------------- spawning
  spawnPoint(p) {
    const others = [...this.players.values()].filter((o) => o.alive && o !== p);
    let best = null,
      bestScore = -Infinity;
    for (const s of this.map.spawns) {
      let md = 1e9,
        mate = 1e9;
      for (const e of others) {
        const d = Math.hypot(e.x - s.x, e.y - s.y);
        if (this.isEnemy(p, e)) md = Math.min(md, d);
        else mate = Math.min(mate, d);
      }
      let score = Math.min(md, 1600) + Math.random() * 300;
      // an enemy with a clear line to the spawn point can shoot you the moment protection ends
      for (const e of others) {
        if (
          this.isEnemy(p, e) &&
          Math.hypot(e.x - s.x, e.y - s.y) < 1100 &&
          lineOfSight(this.map, e.x, e.y - 8, s.x, s.y - 8)
        ) {
          score -= 700;
          break;
        }
      }
      if (this.mode === 'tdm' && mate < 900) score += 250;
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return best;
  }

  respawn(p) {
    const s = this.spawnPoint(p);
    p.x = s.x;
    p.y = s.y;
    p.vx = 0;
    p.vy = 0;
    p.fuel = FUEL_MAX;
    p.alive = true;
    p.hp = MAX_HP;
    p.life++;
    p.spawnAt = this.now;
    p.hist.length = 0;
    p.slots = [makeSlot(SPAWN_LOADOUTS[Math.floor(Math.random() * SPAWN_LOADOUTS.length)]), makeSlot('pistol')];
    p.cur = 0;
    p.nades = startNades();
    p.stunUntil = 0;
    p.reloading = false;
    p.burstN = 0;
    p.protUntil = this.now + SPAWN_PROTECT;
    p.lastHurt = -9;
    p.hazardAcc = 0;
    p.lastStateAt = this.now;
    p.lastAttacker = null;
    p.moveBank = 100;
    this.push({ t: 'spawn', id: p.id, x: p.x, y: p.y, life: p.life });
    this.sendInv(p);
    p.brain?.reset();
  }

  sendInv(p) {
    this.send(p, { t: 'inv', slots: p.slots, cur: p.cur, n: p.nades, life: p.life, hp: p.hp });
  }

  // ---------------------------------------------------------------- messages
  handle(p, msg) {
    switch (msg.t) {
      case 'state': {
        if (!p.alive || msg.l !== p.life) return;
        let nx = +msg.x,
          ny = +msg.y;
        if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
        // speed check: movement comes out of a bank that refills at MAX_MOVE_SPEED in real time,
        // so bunched messages can't add up to a teleport, and the path must not cross a wall
        p.moveBank = Math.min(MOVE_BANK_MAX, p.moveBank + MAX_MOVE_SPEED * Math.max(0, this.now - p.lastStateAt));
        p.lastStateAt = this.now;
        const dx = nx - p.x,
          dy = ny - p.y,
          d = Math.hypot(dx, dy),
          maxD = p.moveBank;
        if (d > maxD) {
          nx = p.x + (dx / d) * maxD;
          ny = p.y + (dy / d) * maxD;
        }
        nx = Math.max(0, Math.min(this.map.pw, nx));
        ny = Math.max(0, Math.min(this.map.ph, ny));
        if (!solidPx(this.map, nx, ny) && this.pathClear(p.x, p.y, nx, ny)) {
          const moved = Math.hypot(nx - p.x, ny - p.y);
          p.moveBank = Math.max(0, p.moveBank - moved);
          if (moved > 1) p.activeAt = this.now;
          p.x = nx;
          p.y = ny;
        }
        const vmax = 1200; // knockback included; client velocity only feeds throw inheritance and bots' leading
        p.vx = Math.max(-vmax, Math.min(vmax, +msg.vx || 0));
        p.vy = Math.max(-vmax, Math.min(vmax, +msg.vy || 0));
        if (Number.isFinite(+msg.a)) {
          const a = wrapAngle(+msg.a);
          if (Math.abs(angleDiff(a, p.aim)) > 0.02) p.activeAt = this.now;
          p.aim = a;
        }
        p.jetting = !!msg.j && this.now >= p.stunUntil;
        p.onGround = !!msg.g;
        p.jetA = Number.isFinite(+msg.ja) ? Math.max(-Math.PI, Math.min(Math.PI, +msg.ja)) : -Math.PI / 2;
        p.fuel = Math.max(0, Math.min(FUEL_MAX, +msg.fu || 0));
        // actions since the last update, in the order they happened (one message instead of one each:
        // every incoming message counts toward the free plan's daily requests)
        if (Array.isArray(msg.q))
          for (const act of msg.q.slice(0, 24)) if (act && ACTIONS.has(act.t)) this.handle(p, act);
        break;
      }
      case 'fire':
        p.activeAt = this.now;
        this.fire(p, msg);
        break;
      case 'reload':
        this.startReload(p);
        break;
      case 'swap': {
        if (!p.alive) return;
        const want = msg.c === 0 || msg.c === 1 ? msg.c : 1 - p.cur;
        if (p.slots[want]) {
          p.cur = want;
          p.reloading = false;
          p.burstN = 0;
        }
        break;
      }
      case 'gren':
        p.activeAt = this.now;
        this.throwGrenade(p, msg);
        break;
      case 'melee':
        p.activeAt = this.now;
        this.melee(p, msg);
        break;
      case 'pickup':
        if (this.state === 'playing') this.tryPickup(p, true);
        break;
      case 'vote': {
        if (this.state !== 'ended' || p.bot) return;
        const mapId = String(msg.map || '');
        if (!this.voteOpts.includes(mapId)) return;
        p.activeAt = this.now;
        if (this.votes.get(p.id) === mapId) return;
        this.votes.set(p.id, mapId);
        this.push({ t: 'vote', ...this.voteSummary() });
        break;
      }
      case 'chat': {
        // strip control characters from chat
        const m = String(msg.m || '')
          .replace(/[\u0000-\u001f]/g, '') // eslint-disable-line no-control-regex
          .slice(0, 120)
          .trim();
        if (m && this.now - (p.lastChat || -9) > 0.6) {
          p.lastChat = this.now;
          p.activeAt = this.now;
          this.push({ t: 'chat', id: p.id, m });
        }
        break;
      }
    }
  }

  // straight path, or either L-shaped path (so rounding a corner between two reports is fine)
  pathClear(x0, y0, x1, y1) {
    const m = this.map,
      free = (ax, ay, bx, by) => segTiles(m, ax, ay, bx, by) < 0;
    return (
      free(x0, y0, x1, y1) ||
      (free(x0, y0, x1, y0) && free(x1, y0, x1, y1)) ||
      (free(x0, y0, x0, y1) && free(x0, y1, x1, y1))
    );
  }

  startReload(p) {
    const s = p.slots[p.cur];
    if (!s || p.reloading || !p.alive) return;
    const w = WEAPONS[s.id];
    if (s.mag >= w.mag || s.reserve === 0) return;
    p.reloading = true;
    p.reloadAt = this.now + w.reload * 0.88;
  }

  finishReload(p) {
    p.reloading = false;
    const s = p.slots[p.cur];
    if (!s) return;
    const w = WEAPONS[s.id];
    const need = w.mag - s.mag;
    if (s.reserve < 0) s.mag = w.mag;
    else {
      const take = Math.min(need, s.reserve);
      s.mag += take;
      s.reserve -= take;
    }
  }

  fire(p, msg) {
    if (!p.alive || this.state !== 'playing') return;
    const s = p.slots[p.cur];
    if (!s || s.id !== msg.w) return;
    const w = WEAPONS[s.id];
    if (p.reloading) {
      if (p.reloadAt - this.now > 0.12) return;
      this.finishReload(p);
    }
    // Shots arrive batched inside state updates (several per update for a minigun or flamer), each
    // saying how many ms before the update it was fired: judge the fire rate on that time, not arrival.
    const t = Math.max(p.lastFire, this.now - Math.max(0, Math.min(MAX_ACT_AGE, (+msg.o || 0) / 1000)));
    if (w.burst && t - p.lastFire > w.burstDelay * 0.7) p.burstN = 0;
    // This per-weapon bank holds the *average* to the real rate (burst pauses included), so early
    // shots or swap tricks can't out-fire it. There is deliberately no minimum gap between two shots:
    // a late packet delivers several updates at once, and the shots inside them are all legitimate.
    const ft = p.fireT.get(s) ?? -9;
    if (t < ft) return;
    if (s.mag <= 0) return;
    if (w.burst) p.burstN = p.burstN >= w.burst ? 1 : p.burstN + 1;
    p.fireT.set(s, Math.max(ft, t - FIRE_SLACK) + 1 / w.rate + (w.burst && p.burstN >= w.burst ? w.burstDelay : 0));
    s.mag--;
    p.lastFire = t;
    p.protUntil = 0;
    let a = +msg.a;
    if (!Number.isFinite(a)) a = p.aim;
    let ox = +msg.x,
      oy = +msg.y;
    const m = muzzle(p.x, p.y, a, s.id);
    if (!Number.isFinite(ox) || !Number.isFinite(oy) || Math.hypot(ox - m.x, oy - m.y) > 90) {
      ox = m.x;
      oy = m.y;
    }
    if (solidPx(this.map, ox, oy) || !lineOfSight(this.map, p.x, p.y - 8, ox, oy)) {
      ox = p.x;
      oy = p.y - 8;
    }
    const seq = msg.s | 0;
    const key = p.id + ':' + seq;

    if (w.kind === 'rail') {
      const ex = ox + Math.cos(a) * w.range,
        ey = oy + Math.sin(a) * w.range;
      const tt = segTiles(this.map, ox, oy, ex, ey);
      const t = tt < 0 ? 1 : tt;
      const x1 = ox + (ex - ox) * t,
        y1 = oy + (ey - oy) * t;
      const rw = this.rewindFor(p);
      for (const o of this.players.values()) {
        if (!o.alive || !this.isEnemy(p, o)) continue;
        const at = this.posAt(o, this.now - rw);
        if (!at) continue;
        const ht = segBox(ox, oy, x1, y1, at.x - PW / 2 - 3, at.y - PH / 2 - 3, at.x + PW / 2 + 3, at.y + PH / 2 + 3);
        if (ht >= 0) {
          const hy = oy + (y1 - oy) * ht;
          const head = hy < at.y - PH / 2 + HEAD;
          this.damage(o, w.dmg * (head ? 1.4 : 1), p, s.id, ox + (x1 - ox) * ht, hy, head);
        }
      }
      this.push({
        t: 'rail',
        o: p.id,
        x0: Math.round(ox),
        y0: Math.round(oy),
        x1: Math.round(x1),
        y1: Math.round(y1),
        s: seq,
      });
      return;
    }

    let angles = Array.isArray(msg.as) ? msg.as.slice(0, w.pellets).map(Number) : null;
    if (
      !angles ||
      angles.length !== w.pellets ||
      angles.some((v) => !Number.isFinite(v) || Math.abs(angleDiff(v, a)) > w.spread + 0.05)
    ) {
      angles = [];
      for (let i = 0; i < w.pellets; i++) angles.push(a + (Math.random() * 2 - 1) * w.spread);
    } else if (w.pellets >= 4) {
      // a real random pattern has a spread near spread/sqrt(3); a near-zero one is a modified client
      const d = angles.map((v) => angleDiff(v, a)),
        mean = d.reduce((x, y) => x + y, 0) / d.length;
      const sd = Math.sqrt(d.reduce((x, y) => x + (y - mean) ** 2, 0) / d.length);
      if (sd < w.spread * 0.2) for (let i = 0; i < w.pellets; i++) angles[i] = a + (Math.random() * 2 - 1) * w.spread;
    }
    const life = projLife(w);
    for (const ang of angles) {
      const b = {
        key,
        type: w.kind,
        owner: p.id,
        team: p.team,
        w: s.id,
        x: ox,
        y: oy,
        vx: Math.cos(ang) * w.speed,
        vy: Math.sin(ang) * w.speed,
        life,
        dmg: w.dmg,
        hits: w.kind === 'flame' ? new Set() : null,
        bounces: 0,
        rw: this.rewindFor(p),
      };
      if (w.kind === 'lobber') {
        b.vx += p.vx * 0.3;
        b.vy += p.vy * 0.3;
      }
      this.projs.push(b);
    }
    const ev = {
      t: 'f',
      o: p.id,
      w: s.id,
      x: Math.round(ox),
      y: Math.round(oy),
      as: angles.map((v) => +v.toFixed(3)),
      s: seq,
    };
    if (w.kind === 'lobber') {
      ev.vx = Math.round(p.vx * 0.3);
      ev.vy = Math.round(p.vy * 0.3);
    }
    this.push(ev);
  }

  throwGrenade(p, msg) {
    const type = NADE_TYPES.includes(msg.n) ? msg.n : 'frag';
    if (!p.alive || p.nades[type] <= 0 || this.state !== 'playing') return;
    p.nades[type]--;
    p.protUntil = 0;
    const G = GRENADES[type];
    let a = +msg.a;
    if (!Number.isFinite(a)) a = p.aim;
    const seq = msg.s | 0;
    const g = {
      key: p.id + ':' + seq,
      type: 'grenade',
      nade: type,
      owner: p.id,
      team: p.team,
      w: type,
      x: p.x,
      y: p.y - 10,
      vx: Math.cos(a) * G.speed + p.vx * 0.4,
      vy: Math.sin(a) * G.speed + p.vy * 0.4,
      life: G.fuse,
    };
    if (solidPx(this.map, g.x, g.y)) g.y = p.y;
    this.projs.push(g);
    this.push({
      t: 'g',
      o: p.id,
      n: type,
      x: Math.round(g.x),
      y: Math.round(g.y),
      vx: Math.round(g.vx),
      vy: Math.round(g.vy),
      s: seq,
    });
  }

  // award a random throwable on kills, up to each type's cap
  giveNade(p) {
    const opts = NADE_TYPES.filter((t) => p.nades[t] < GRENADES[t].max);
    if (!opts.length) return;
    const t = opts[Math.floor(Math.random() * opts.length)];
    p.nades[t]++;
    this.send(p, { t: 'nade+', n: t, all: p.nades });
  }

  melee(p, msg) {
    if (!p.alive || this.state !== 'playing' || this.now < p.meleeAt) return;
    // like fire(): the average is held to the cooldown, but one swing arriving early still counts
    p.meleeAt = Math.max(p.meleeAt, this.now - MELEE_SLACK) + MELEE.cooldown;
    p.protUntil = 0;
    let a = +msg.a;
    if (!Number.isFinite(a)) a = p.aim;
    const fx = p.x + Math.cos(a) * 28,
      fy = p.y + Math.sin(a) * 28;
    this.push({ t: 'm', o: p.id, a: +a.toFixed(2) });
    const rw = this.rewindFor(p);
    for (const o of this.players.values()) {
      if (!o.alive || !this.isEnemy(p, o)) continue;
      const at = this.posAt(o, this.now - rw);
      if (!at) continue;
      if (
        Math.abs(at.x - fx) < MELEE.range &&
        Math.abs(at.y - fy) < MELEE.range + 6 &&
        (lineOfSight(this.map, p.x, p.y - 8, at.x, at.y - 8) || lineOfSight(this.map, p.x, p.y - 8, at.x, at.y + 8))
      ) {
        this.damage(o, MELEE.dmg, p, 'melee', o.x, o.y - 6, false);
        this.impulse(o, Math.cos(a) * 380, -200);
      }
    }
  }

  // ---------------------------------------------------------------- combat
  damage(o, amount, attacker, weapon, x, y, head) {
    if (!o.alive || this.now < o.protUntil || this.state !== 'playing') return;
    if (attacker && attacker !== o && !this.isEnemy(attacker, o)) return; // no friendly fire
    amount = Math.round(amount);
    if (amount <= 0) return;
    if (attacker && attacker !== o) attacker.dmg += Math.min(amount, Math.ceil(o.hp)); // overkill doesn't count
    o.hp -= amount;
    o.lastHurt = this.now;
    if (attacker && attacker !== o) {
      o.lastAttacker = attacker.id;
      o.lastAttackAt = this.now;
    }
    o.brain?.onHurt(attacker);
    this.push({
      t: 'hit',
      id: o.id,
      by: attacker?.id ?? 0,
      d: amount,
      x: Math.round(x),
      y: Math.round(y),
      h: head ? 1 : 0,
      hp: Math.max(0, Math.ceil(o.hp)),
    });
    if (o.hp <= 0) this.kill(o, attacker, weapon, head);
  }

  kill(o, attacker, weapon, head) {
    o.alive = false;
    o.hp = 0;
    o.deaths++;
    o.run = 0;
    o.respawnAt = this.now + RESPAWN_TIME;
    o.reloading = false;
    if (attacker && attacker !== o) {
      attacker.kills++;
      if (head) attacker.heads++;
      // a rocket can still score after its owner died: that kill doesn't start a new run
      if (attacker.alive) attacker.best = Math.max(attacker.best, ++attacker.run);
      if (attacker.alive) this.giveNade(attacker);
      if (this.mode === 'tdm') this.teamScores[attacker.team]++;
    } else if (attacker === o || (!attacker && weapon === 'hazard')) {
      o.kills = Math.max(0, o.kills - 1);
      if (this.mode === 'tdm' && o.team >= 0) this.teamScores[o.team] = Math.max(0, this.teamScores[o.team] - 1);
    }
    this.dropWeapon(o.slots[0], o.x, o.y);
    this.push({
      t: 'kill',
      k: attacker?.id ?? 0,
      v: o.id,
      w: weapon,
      h: head ? 1 : 0,
      kk: attacker?.kills ?? 0,
      vd: o.deaths,
      vk: o.kills,
      ts: this.teamScores,
    });
    const final = attacker && attacker !== o ? { k: attacker.id, v: o.id, w: weapon, h: head ? 1 : 0 } : null;
    if (this.mode === 'tdm') {
      if (this.teamScores.some((s) => s >= this.killLimit)) this.endMatch(final);
    } else if (attacker && attacker.kills >= this.killLimit) this.endMatch(final);
  }

  impulse(o, vx, vy) {
    if (o.bot) {
      o.vx += vx;
      o.vy += vy;
    } else this.send(o, { t: 'imp', vx: Math.round(vx), vy: Math.round(vy) });
  }

  explode(x, y, radius, dmg, owner, weapon, key, knock = 1, ownerTeam = -1) {
    this.push({ t: 'boom', x: Math.round(x), y: Math.round(y), r: radius, k: key, w: weapon });
    const ey = solidPx(this.map, x, y - 4) ? y : y - 4;
    for (const o of this.players.values()) {
      if (!o.alive) continue;
      const cx = Math.max(o.x - PW / 2, Math.min(x, o.x + PW / 2));
      const cy = Math.max(o.y - PH / 2, Math.min(y, o.y + PH / 2));
      const d = Math.hypot(cx - x, cy - y);
      if (d > radius) continue;
      if (!lineOfSight(this.map, x, ey, o.x, o.y) && !lineOfSight(this.map, x, ey, o.x, o.y - PH / 2 + 4)) continue;
      const f = 1 - d / radius;
      const self = o === owner;
      if (!self && !this.isEnemyTeam(owner, ownerTeam, o)) continue;
      this.damage(o, dmg * (0.25 + 0.75 * f) * (self ? 0.5 : 1), owner, weapon, o.x, o.y, false);
      const ang = Math.atan2(o.y - y, o.x - x);
      this.impulse(o, Math.cos(ang) * 700 * f * knock, (Math.sin(ang) * 700 * f - 250 * f) * knock);
    }
  }

  // EMP: light damage, kills jetpacks and slows everyone caught (owner included, at half duration)
  empBlast(x, y, owner, key, ownerTeam = -1) {
    const G = GRENADES.emp;
    this.push({ t: 'boom', x: Math.round(x), y: Math.round(y), r: G.radius, k: key, w: 'emp' });
    const ey = solidPx(this.map, x, y - 4) ? y : y - 4;
    for (const o of this.players.values()) {
      if (!o.alive) continue;
      const d = Math.hypot(o.x - x, o.y - y);
      if (d > G.radius + PH / 2) continue;
      const self = o === owner;
      if (!self && !this.isEnemyTeam(owner, ownerTeam, o)) continue;
      if (this.now < o.protUntil) continue;
      if (!lineOfSight(this.map, x, ey, o.x, o.y) && !lineOfSight(this.map, x, ey, o.x, o.y - PH / 2 + 4)) continue;
      const dur = G.stun * (self ? 0.5 : 1);
      o.stunUntil = Math.max(o.stunUntil, this.now + dur);
      if (!o.bot) this.send(o, { t: 'stun', d: dur });
      this.damage(o, G.dmg * (self ? 0.5 : 1) * (1 - (0.5 * d) / G.radius), owner, 'emp', o.x, o.y, false);
    }
  }

  // how far back in time to check this shooter's hits (seconds); bots see the present
  rewindFor(p) {
    return !p || p.bot ? 0 : Math.min(MAX_REWIND, p.rtt + CLIENT_INTERP);
  }

  // where player o was at time t (from the per-tick history); null if they had not spawned yet
  posAt(o, t) {
    if (t >= this.now - 1e-6 || !o.hist.length) return { x: o.x, y: o.y };
    if (t < o.spawnAt) return null;
    const h = o.hist;
    for (let i = h.length - 3; i >= 0; i -= 3) {
      if (h[i] <= t) {
        if (i + 3 >= h.length) return { x: h[i + 1], y: h[i + 2] };
        const k = (t - h[i]) / (h[i + 3] - h[i] || 1);
        return { x: h[i + 1] + (h[i + 4] - h[i + 1]) * k, y: h[i + 2] + (h[i + 5] - h[i + 2]) * k };
      }
    }
    return { x: h[1], y: h[2] }; // older than we keep: use the oldest known spot
  }

  // first enemy body the segment touches (t in 0..1), or null. b.rw = lag-compensation rewind.
  segHit(b, x1, y1, pad) {
    let hitP = null,
      ht = 2,
      hy = 0;
    const owner = this.players.get(b.owner);
    for (const o of this.players.values()) {
      if (!o.alive || o.id === b.owner || (b.hits && b.hits.has(o.id))) continue;
      if (!this.isEnemyTeam(owner, b.team ?? -1, o)) continue;
      const at = b.rw ? this.posAt(o, this.now - b.rw) : o;
      if (!at) continue;
      const t = segBox(
        b.x,
        b.y,
        x1,
        y1,
        at.x - PW / 2 - pad,
        at.y - PH / 2 - pad,
        at.x + PW / 2 + pad,
        at.y + PH / 2 + pad,
      );
      if (t >= 0 && t < ht) {
        ht = t;
        hitP = o;
        hy = at.y;
      }
    }
    return hitP ? { o: hitP, t: ht, y: hy } : null;
  }

  stepProjectiles() {
    const keep = [];
    for (const b of this.projs) {
      b.life -= DT;
      const owner = this.players.get(b.owner);
      const bTeam = b.team ?? -1;
      if (b.type === 'grenade' && b.nade === 'sticky') {
        if (b.stickTo) {
          const o = this.players.get(b.stickTo);
          if (o && o.alive) {
            b.x = o.x + b.sx;
            b.y = o.y + b.sy;
          } else {
            b.stickTo = 0;
            b.vx = 0;
            b.vy = 0;
          }
        } else if (!b.stuck) {
          const ox = b.x,
            oy = b.y;
          b.vy += 1500 * 0.8 * DT;
          const x1 = b.x + b.vx * DT,
            y1 = b.y + b.vy * DT;
          const hit = this.segHit({ ...b, x: ox, y: oy }, x1, y1, 3);
          const tt = segTiles(this.map, ox, oy, x1, y1);
          if (hit && (tt < 0 || hit.t <= tt)) {
            const hx = ox + (x1 - ox) * hit.t,
              hy = oy + (y1 - oy) * hit.t;
            b.stickTo = hit.o.id;
            b.sx = Math.max(-10, Math.min(10, hx - hit.o.x));
            b.sy = Math.max(-18, Math.min(14, hy - hit.o.y));
            b.vx = 0;
            b.vy = 0;
            this.push({ t: 'stick', k: b.key, id: b.stickTo, x: Math.round(b.sx), y: Math.round(b.sy) });
          } else if (tt >= 0) {
            b.x = ox + (x1 - ox) * tt;
            b.y = oy + (y1 - oy) * tt;
            b.stuck = true;
            b.vx = 0;
            b.vy = 0;
            this.push({ t: 'stick', k: b.key, id: 0, x: Math.round(b.x), y: Math.round(b.y) });
          } else {
            b.x = x1;
            b.y = y1;
          }
        }
        if (b.life <= 0) {
          const G = GRENADES.sticky;
          this.explode(b.x, b.y, G.radius, G.dmg, owner, 'sticky', b.key, 1, bTeam);
          continue;
        }
        keep.push(b);
        continue;
      }
      if (b.type === 'grenade' || b.type === 'lobber') {
        const ox = b.x,
          oy = b.y;
        stepBouncer(b, DT, this.map);
        const W = b.type === 'lobber' ? WEAPONS.lobber : GRENADES[b.nade];
        const contact = b.type === 'lobber' && this.segHit({ ...b, x: ox, y: oy }, b.x, b.y, 4);
        if (b.life <= 0 || contact) {
          if (b.nade === 'emp') this.empBlast(b.x, b.y, owner, b.key, bTeam);
          else this.explode(b.x, b.y, W.radius, W.dmg, owner, b.w, b.key, 1, bTeam);
          continue;
        }
        keep.push(b);
        continue;
      }
      if (b.type === 'disc') {
        const ox = b.x,
          oy = b.y;
        b.bounces += stepDisc(b, DT, this.map);
        const hit = this.segHit({ ...b, x: ox, y: oy }, b.x, b.y, 3);
        if (hit) {
          this.damage(hit.o, b.dmg, owner, b.w, hit.o.x, hit.o.y - 6, false);
          this.push({ t: 'rm', k: b.key });
          continue;
        }
        if (b.life > 0 && b.bounces <= WEAPONS.ripper.bounces) keep.push(b);
        continue;
      }
      if (b.type === 'flame') {
        b.vy -= 300 * DT;
        b.vx *= 0.985;
        b.vy *= 0.985;
      }
      if (b.type === 'rocket' && Math.hypot(b.vx, b.vy) < WEAPONS.rocket.maxSpeed) {
        b.vx *= 1.012;
        b.vy *= 1.012;
      }
      const x1 = b.x + b.vx * DT,
        y1 = b.y + b.vy * DT;
      const tt = segTiles(this.map, b.x, b.y, x1, y1);
      const hit = this.segHit(b, x1, y1, b.type === 'flame' ? 8 : b.type === 'plasma' ? 5 : 2);
      if (hit && (tt < 0 || hit.t <= tt)) {
        const hx = b.x + (x1 - b.x) * hit.t,
          hy = b.y + (y1 - b.y) * hit.t;
        if (b.type === 'rocket') {
          this.explode(hx, hy, WEAPONS.rocket.radius, b.dmg, owner, 'rocket', b.key, 1, bTeam);
          continue;
        }
        if (b.type === 'plasma') {
          this.damage(hit.o, b.dmg * 0.6, owner, 'plasma', hx, hy, false);
          this.explode(hx, hy, WEAPONS.plasma.radius, b.dmg * 0.5, owner, 'plasma', b.key, 0.3, bTeam);
          continue;
        }
        const head = b.type === 'bullet' && hy < hit.y - PH / 2 + HEAD;
        const mult = head ? (b.w === 'sniper' ? 1.5 : b.w === 'dmr' ? 1.6 : 1.35) : 1;
        this.damage(hit.o, b.dmg * mult, owner, b.w, hx, hy, head);
        if (b.type === 'flame') {
          b.hits.add(hit.o.id);
          b.x = x1;
          b.y = y1;
          if (b.life > 0) keep.push(b);
        }
        continue;
      }
      if (tt >= 0) {
        const hx = b.x + (x1 - b.x) * tt - b.vx * 0.004,
          hy = b.y + (y1 - b.y) * tt - b.vy * 0.004;
        if (b.type === 'rocket') this.explode(hx, hy, WEAPONS.rocket.radius, b.dmg, owner, 'rocket', b.key, 1, bTeam);
        if (b.type === 'plasma')
          this.explode(hx, hy, WEAPONS.plasma.radius, b.dmg * 0.5, owner, 'plasma', b.key, 0.3, bTeam);
        continue;
      }
      b.x = x1;
      b.y = y1;
      if (b.life > 0 && b.x > 0 && b.y > 0 && b.x < this.map.pw && b.y < this.map.ph) keep.push(b);
      else if (b.type === 'rocket')
        this.explode(b.x, b.y, WEAPONS.rocket.radius, b.dmg, owner, 'rocket', b.key, 1, bTeam);
    }
    this.projs = this.state === 'playing' ? keep : []; // the match may have ended on one of these hits
  }

  // ---------------------------------------------------------------- match
  // final: the kill that decided it ({ k, v, w, h }), which clients replay in slow motion; null on time
  endMatch(final = null) {
    if (this.state !== 'playing') return;
    this.state = 'ended';
    this.endAt = this.now + END_TIME;
    this.projs = [];
    const standings = this.standings();
    let winTeam = -1;
    if (this.mode === 'tdm')
      winTeam = this.teamScores[0] > this.teamScores[1] ? 0 : this.teamScores[1] > this.teamScores[0] ? 1 : -1;
    this.winTeam = winTeam;
    this.voteOpts = this.pickVoteOptions();
    this.votes.clear();
    this.push({
      t: 'end',
      standings,
      next: END_TIME,
      ts: this.teamScores,
      winTeam,
      vote: this.voteSummary(),
      fk: final || undefined,
    });
  }

  resetMatch() {
    let nextMap = this.map.id;
    if (this.voteOpts.length) {
      const { opts, counts } = this.voteSummary();
      const max = Math.max(...counts);
      if (max > 0) {
        const leaders = opts.filter((_, i) => counts[i] === max);
        nextMap = leaders[Math.floor(Math.random() * leaders.length)];
      } else {
        const rotate = opts.filter((id) => id !== this.map.id);
        nextMap = rotate.length ? rotate[Math.floor(Math.random() * rotate.length)] : opts[0];
      }
    }
    this.map = getMap(nextMap);
    this.votes.clear();
    this.voteOpts = [];
    this.projs = [];
    this.state = 'playing';
    this.timeLeft = this.matchLength;
    this.teamScores = [0, 0];
    for (const p of this.players.values()) {
      p.kills = p.deaths = p.dmg = p.heads = p.run = p.best = 0;
      p.alive = false;
      p.respawnAt = this.now + 0.2;
    }
    this.initPickups();
    this.push({
      t: 'start',
      map: this.map.id,
      pickups: this.pickups.map((pk) => this.pkInfo(pk)),
      timeLeft: this.timeLeft,
    });
    this.sendRoster();
  }

  // ---------------------------------------------------------------- loop
  tick() {
    this.now += DT;
    this.tickN++;
    if (this.state === 'playing') {
      this.timeLeft -= DT;
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        this.endMatch();
      }
    } else if (this.now >= this.endAt) this.resetMatch();

    if (this.tickN % 60 === 0) {
      for (const p of [...this.players.values()]) {
        if (p.bot || !this.players.has(p.id)) continue;
        if (!p.ws) {
          if (this.now - p.dropAt > REJOIN_GRACE) this.removePlayer(p.id);
        } else if (this.now - p.activeAt > AFK_KICK) this.kick(p, 'You were removed for being idle.');
      }
      if (this.destroyed) return;
    }
    for (const p of this.players.values()) {
      if (!p.alive) {
        if (this.state === 'playing' && this.now >= p.respawnAt && (p.bot || p.ws)) this.respawn(p);
        continue;
      }
      if (p.bot) this.botStep(p);
      if (p.reloading && this.now >= p.reloadAt) this.finishReload(p);
      if (p.hp < MAX_HP && this.now - p.lastHurt > 4) p.hp = Math.min(MAX_HP, p.hp + 14 * DT);
      // hazards (acid / lava)
      if (this.state === 'playing' && bodyInHazard(this.map, p.x, p.y)) {
        p.hazardAcc += HAZARD_DPS * DT;
        if (p.hazardAcc >= 10) {
          p.hazardAcc -= 10;
          let credit = p.lastAttacker && this.now - p.lastAttackAt < 6 ? this.players.get(p.lastAttacker) : null;
          if (credit && !this.isEnemy(credit, p)) credit = null; // teams may have been rebalanced since
          this.damage(p, 10, credit || null, 'hazard', p.x, p.y + 10, false);
        }
      } else p.hazardAcc = 0;
      if (this.tickN % 6 === 0 && this.state === 'playing') this.tryPickup(p, false);
    }

    for (const pk of this.pickups) {
      if (!pk.active && !pk.temp && this.now >= pk.respawnAt) {
        pk.active = true;
        if (pk.type === 'wpn') pk.weapon = this.randWeapon();
        this.push({ t: 'pk', pk: this.pkInfo(pk) });
      }
    }
    if (this.tickN % 30 === 0) {
      const expired = this.pickups.filter((pk) => pk.temp && this.now > pk.expire);
      if (expired.length) {
        this.pickups = this.pickups.filter((pk) => !expired.includes(pk));
        for (const pk of expired) this.push({ t: 'pkdel', id: pk.id });
      }
    }

    for (const p of this.players.values()) {
      if (!p.alive) continue;
      p.hist.push(this.now, p.x, p.y);
      if (p.hist.length > HIST_LEN * 3) p.hist.splice(0, 3);
    }
    if (this.state === 'playing') this.stepProjectiles();
    if (this.tickN % 2 === 0) {
      this.snapshot();
      this.flush();
    } // events ride along with snapshots: half the frames
  }

  botStep(p) {
    const inp = p.brain.think(DT);
    if (this.now < p.stunUntil) {
      inp.jet = false;
      inp.mx *= STUN_MOVE;
    }
    stepBody(p, inp, DT, this.map);
    p.aim = inp.aim;
    const s = p.slots[p.cur];
    if (inp.fire && s) {
      const w = WEAPONS[s.id];
      if (s.mag <= 0) {
        if (s.reserve === 0) {
          p.cur = 1;
          p.burstN = 0;
        } else this.startReload(p);
      } else if (!p.reloading) {
        let gap = 1 / w.rate;
        if (w.burst && p.burstN >= w.burst) gap = w.burstDelay + 1 / w.rate;
        if (this.now - p.lastFire >= gap) {
          const a = w.kind === 'lobber' ? p.aim - 0.18 * Math.sign(Math.cos(p.aim)) : p.aim;
          const m = muzzle(p.x, p.y, a, s.id);
          this.fire(p, { w: s.id, x: m.x, y: m.y, a, s: this.nextKey++ });
        }
      }
    }
    if (inp.grenade) {
      const have = NADE_TYPES.filter((t) => p.nades[t] > 0);
      if (have.length)
        this.throwGrenade(p, {
          n: have[Math.floor(Math.random() * have.length)],
          a: p.aim - 0.25 * Math.sign(Math.cos(p.aim)),
          s: this.nextKey++,
        });
    }
    if (inp.melee) this.melee(p, { a: p.aim });
    if (inp.pickup) this.tryPickup(p, true);
    if (p.y > this.map.ph - 40) p.y = this.map.ph - 40;
  }

  snapshot() {
    const ps = [];
    for (const p of this.players.values()) {
      const s = p.slots[p.cur];
      const flags =
        (p.alive ? 1 : 0) |
        (p.jetting ? 2 : 0) |
        (this.now < p.protUntil ? 4 : 0) |
        (p.reloading ? 8 : 0) |
        (p.onGround ? 16 : 0) |
        (this.now < p.stunUntil ? 32 : 0);
      // Kept small: this goes to every player 30 times a second. Whole-pixel positions, aim to
      // 0.01 rad, and ammo/grenades only for humans (each client reads only its own).
      const ammo = !p.bot && s;
      ps.push([
        p.id,
        Math.round(p.x),
        Math.round(p.y),
        Math.round(p.vx),
        Math.round(p.vy),
        Math.round(wrapAngle(p.aim) * 100) / 100,
        flags,
        Math.ceil(p.hp),
        s ? s.id : '',
        ammo ? s.mag : 0,
        ammo ? s.reserve : 0,
        p.bot ? 0 : [p.nades.frag, p.nades.sticky, p.nades.emp],
        Math.round((p.jetA ?? -Math.PI / 2) * 100) / 100,
      ]);
    }
    this.push({ t: 's', ps, tl: Math.ceil(this.timeLeft) });
  }

  push(ev) {
    this.events.push(ev);
  }

  flush() {
    if (!this.events.length) return;
    const data = JSON.stringify({ t: 'ev', e: this.events });
    this.events = [];
    for (const p of this.players.values()) {
      if (p.bot || !p.ws || p.ws.readyState !== 1 || p.ws.bufferedAmount > 1 << 20) continue; // Workers sockets have no bufferedAmount
      try {
        p.ws.send(data);
      } catch {
        /* that socket is closing; the others still get this tick */
      }
    }
  }

  send(p, obj) {
    if (!p.bot && p.ws && p.ws.readyState === 1) {
      try {
        p.ws.send(JSON.stringify(obj));
      } catch {
        /* closing */
      }
    }
  }
}
