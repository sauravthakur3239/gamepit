// Cloudflare Worker for online races. Static files in public/ are served before this code runs.
//   /ws?room=CODE[&pub=1]  WebSocket into that room's Durable Object (one object = one room)
//   /api/quick             a public room to join (an open one, or a fresh code)
//   /api/rooms             open public rooms, for the arcade's live player counts
// The race itself is the same src/sim code the browser runs: the room simulates the AI riders,
// police and every hit; each human's browser simulates its own bike and reports it.
import { DurableObject } from 'cloudflare:workers';
import { TRACKS, BIKES, LEVELS } from '../src/sim/data.js';
import { Track } from '../src/sim/track.js';
import { Layout } from '../src/sim/layout.js';
import { RaceSim, makeRoster, HELMETS } from '../src/sim/race.js';
import { PROTO, STATES, MAX_HUMANS, packRacer, unpackMotion, cleanName, roomCode, newCode } from '../src/sim/net.js';
import { clamp } from '../src/sim/util.js';

const TICK_MS = 50; // simulation step
const SNAP_EVERY = 2; // snapshot every 2nd tick = 10 per second
const PUBLIC_WAIT_MS = 20000; // public rooms start this long after the first rider arrives
const COUNTDOWN_MS = 4500;
const RESULTS_MS = 12000;
const AFTER_FIRST_MS = 60000; // the race ends this long after the first human crosses the line
const HELLO_MS = 5000; // a connection that never says who it is gets closed
const IDLE_KICK_MS = 150000; // silent this long = gone (a phone that is locked or in another app can come back)
const EMPTY_LOBBY_MS = 10 * 60000; // a private lobby nobody touches for this long is closed
const STALL_MS = 15000;
const COAST_MS = 1000; // no report for this long: the rider's bike rolls to a stop
const MAX_MSG = 2048; // characters
const MSG_RATE = 40; // messages a second, with bursts up to twice that
const TOP_SPEED = 130; // m/s, above anything a bike can do: the furthest a report may move a rider
const REPORT_MS = 20000;
const LOBBY_TTL_MS = 60000;

const lobby = (env) => env.LOBBY.get(env.LOBBY.idFromName('lobby'));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      const code = roomCode(url.searchParams.get('room'));
      if (!code) return new Response('Bad room code', { status: 400 });
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
    }
    if (url.pathname === '/api/quick') {
      const code = await lobby(env).quick();
      return Response.json({ code }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (url.pathname === '/api/rooms') {
      let rooms = [];
      try {
        rooms = await lobby(env).list();
      } catch (err) {
        console.error('lobby list failed', err);
      }
      return Response.json({ rooms }, { headers: { 'Cache-Control': 'no-store' } });
    }
    return new Response('Not found', { status: 404 });
  },
};

export class RaceRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.players = new Map();
    this.nextId = 1;
    this.reset();
  }

  reset() {
    this.code = null;
    this.pub = false;
    this.phase = 'lobby';
    this.host = null;
    this.track = 0;
    this.level = 1;
    this.autoAt = 0;
    this.sim = null;
    this.lastReport = null;
    this.lastReportAt = 0;
    this.lastUsed = Date.now();
  }

  async fetch(request) {
    const url = new URL(request.url);
    const [client, ws] = Object.values(new WebSocketPair());
    ws.accept();
    if (!this.players.size) {
      this.reset();
      this.code = roomCode(url.searchParams.get('room'));
      this.pub = url.searchParams.get('pub') === '1';
      this.track = this.pub ? Math.floor(Math.random() * TRACKS.length) : 0;
    }
    if (this.players.size >= MAX_HUMANS) {
      ws.send(JSON.stringify({ t: 'full' }));
      ws.close(1000, 'full');
      return new Response(null, { status: 101, webSocket: client });
    }
    const p = {
      id: 'h' + this.nextId++,
      ws,
      name: 'Rider',
      bike: 0,
      helmet: null,
      last: Date.now(),
      since: Date.now(),
      budget: MSG_RATE * 2,
      budgetAt: Date.now(),
      lastState: 0,
      active: false,
      startX: 0,
      startZ: 0,
      joined: false,
    };
    this.players.set(p.id, p);
    const done = () => this.leave(p);
    ws.addEventListener('message', (e) => this.message(p, e.data));
    ws.addEventListener('close', done);
    ws.addEventListener('error', done);
    this.startLoop();
    return new Response(null, { status: 101, webSocket: client });
  }

  send(p, msg) {
    try {
      p.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
    } catch {
      /* socket already gone */
    }
  }
  broadcast(msg) {
    const s = JSON.stringify(msg);
    for (const p of this.players.values()) if (p.joined) this.send(p, s);
  }

  message(p, data) {
    if (!this.players.has(p.id)) return;
    const at = Date.now();
    p.last = at;
    p.budget = Math.min(MSG_RATE * 2, p.budget + ((at - p.budgetAt) / 1000) * MSG_RATE);
    p.budgetAt = at;
    if (p.budget < 1 || typeof data !== 'string' || data.length > MAX_MSG) return;
    p.budget--;
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (m.t !== 'ping' && m.t !== 's') this.lastUsed = at;
    switch (m.t) {
      case 'hi': {
        if (m.v !== PROTO) return this.send(p, { t: 'old' });
        if (p.joined) return;
        p.name = cleanName(m.name);
        p.bike = Math.max(0, Math.min(BIKES.length - 1, m.bike | 0));
        const used = new Set([...this.players.values()].map((o) => o.helmet));
        p.helmet = HELMETS.find((h) => !used.has(h)) || HELMETS[0];
        p.joined = true;
        // the same person coming back after a dropped connection takes the old one's place
        p.sid = typeof m.sid === 'string' ? m.sid.slice(0, 24) : '';
        for (const o of [...this.players.values()]) {
          if (o === p || !p.sid || o.sid !== p.sid) continue;
          if (this.host === o.id) this.host = p.id;
          this.leave(o);
          try {
            o.ws.close(1000, 'replaced');
          } catch {
            /* already closed */
          }
        }
        if (!this.host) this.host = p.id;
        if (this.pub && this.phase === 'lobby' && !this.autoAt) this.autoAt = Date.now() + PUBLIC_WAIT_MS;
        this.sendRoom();
        // arriving mid-race: watch it (never send stale sim during results)
        if (this.phase === 'race' && this.sim) this.send(p, this.goMsg());
        break;
      }
      case 'bike':
        if (!p.joined || this.phase !== 'lobby') return;
        p.bike = Math.max(0, Math.min(BIKES.length - 1, m.bike | 0));
        this.sendRoom();
        break;
      case 'cfg':
        if (p.id !== this.host || this.phase !== 'lobby') return;
        this.track = Math.max(0, Math.min(TRACKS.length - 1, m.track | 0));
        this.level = Math.max(1, Math.min(LEVELS, m.level | 0));
        this.sendRoom();
        break;
      case 'start':
        if (p.id === this.host && this.phase === 'lobby') this.startRace();
        break;
      case 's': {
        if (this.phase !== 'race' || !this.sim) return;
        const r = this.sim.byId.get(p.id);
        if (!r || !Array.isArray(m.d) || m.d.length < 21) return;
        const nums = m.d.map(Number);
        for (let i = 0; i < nums.length; i++) if (!Number.isFinite(nums[i])) return;
        const now = Date.now();
        const since = Math.max(0, now - p.lastState) / 1000;
        p.lastState = now;
        if (r.state === 'busted') return;
        // nobody gets further along the road than a bike could have carried them since the last report
        p.maxZ = Math.max(p.maxZ, Math.min(p.maxZ + since * TOP_SPEED, r.progress + since * TOP_SPEED + 60));
        const maxZ = Math.min(this.sim.track.end + 50, p.maxZ);
        nums[0] = clamp(nums[0], -60, maxZ);
        nums[1] = clamp(nums[1], -40, 40);
        nums[2] = clamp(nums[2], 0, 140);
        nums[3] = clamp(nums[3], -40, 40);
        nums[6] = clamp(nums[6] | 0, 0, STATES.length - 1);
        nums[7] = clamp(nums[7], -60, maxZ);
        nums[8] = clamp(nums[8], -40, 40);
        nums[9] = clamp(nums[9], -100, 300);
        nums[10] = clamp(nums[10], -100, 100);
        nums[11] = clamp(nums[11], -60, maxZ);
        nums[12] = clamp(nums[12], -40, 40);
        nums[15] = Math.max(r.dmg, Math.max(0, nums[15]));
        if (r.wrecked || nums[15] >= r.armor) {
          r.wrecked = true;
          if (nums[6] === 0) {
            nums[6] = STATES.indexOf('wreck');
            r.out = true;
          }
        }
        if (r.koLockAt && this.sim.time < r.koLockAt && nums[6] === 0) return;
        if (nums[6] !== 0) r.koLockAt = 0;
        const wasDown = !r.riding;
        const armed = r.weapon;
        const fin = unpackMotion(r, nums);
        if (!wasDown && !r.riding) {
          // came off by themselves: the weapon stays on the road, as in single player
          if (armed) this.sim.dropWeapon(r, r.bside || 1);
          this.sim.creditShove(r, r.bside || 1);
        }
        if (r.state === 'wreck') r.out = true;
        if (Math.abs(r.z - p.startZ) > 6 || r.v > 2 || Math.abs(r.x - p.startX) > 0.5 || !r.riding) p.active = true;
        // the report is a little old: move it on to now
        const at = typeof m.at === 'number' && Number.isFinite(m.at) ? m.at : now;
        const age = Math.max(0, Math.min(0.5, (now - at) / 1000));
        if (r.riding) {
          r.z += r.v * age;
          if (!r.air) r.yb = this.sim.track.heightAt(r.z);
        }
        if (wasDown && r.riding && r.health <= 0) {
          const cap = Math.max(r.maxHealth * 0.4, r.maxHealth * (1 - (r.injuries || 0) * 0.15));
          r.health = Math.round(cap);
        }
        if (fin && !r.finished && !r.wrecked && this.sim.started && r.z >= this.sim.track.length) {
          r.finished = true;
          const over = Math.max(0, r.z - this.sim.track.length);
          r.finishTime = Math.max(0, this.sim.time - Math.min(0.5, over / Math.max(10, r.v)));
          if (!this.firstFinish) this.firstFinish = now;
        }
        break;
      }
      case 'atk': {
        if (this.phase !== 'race' || !this.sim || !this.sim.started) return;
        const r = this.sim.byId.get(p.id);
        if (r) {
          p.active = true;
          this.sim.startAttack(r, m.side > 0 ? 1 : -1, !!m.kick, clamp(Number(m.charge) || 0, 0, 1));
        }
        break;
      }
      case 'ping':
        this.send(p, { t: 'pong', c: m.c, now: Date.now() });
        break;
    }
  }

  leave(p) {
    if (!this.players.delete(p.id)) return;
    const r = this.sim && this.sim.byId.get(p.id);
    if (r) {
      r.left = true;
      r.out = true;
    }
    if (this.host === p.id) this.host = [...this.players.values()].find((o) => o.joined)?.id || null;
    if (!this.players.size) {
      this.stopLoop();
      if (this.pub)
        lobby(this.env)
          .remove(this.code)
          .catch(() => {});
      this.reset();
      return;
    }
    this.sendRoom();
  }

  roomMsg() {
    return {
      t: 'room',
      code: this.code,
      pub: this.pub,
      host: this.host,
      phase: this.phase,
      track: this.track,
      level: this.level,
      startIn:
        this.phase === 'lobby' && this.autoAt
          ? Math.max(0, this.autoAt - Date.now())
          : this.phase === 'results' && this.pub
            ? Math.max(0, this.resultsUntil - Date.now()) + PUBLIC_WAIT_MS
            : 0,
      players: [...this.players.values()]
        .filter((p) => p.joined)
        .map((p) => ({ id: p.id, name: p.name, bike: p.bike, helmet: p.helmet })),
      now: Date.now(),
    };
  }
  sendRoom() {
    for (const p of this.players.values()) if (p.joined) this.send(p, { ...this.roomMsg(), you: p.id });
    this.report(true);
  }

  goMsg() {
    return { t: 'go', track: this.track, level: this.level, roster: this.roster, startAt: this.startAt };
  }

  startRace() {
    const humans = [...this.players.values()].filter((p) => p.joined);
    if (!humans.length) return;
    const seed = (Math.random() * 2 ** 31) >>> 0;
    const def = TRACKS[this.track];
    const track = new Track(def, this.level);
    const layout = new Layout(track);
    this.roster = makeRoster({
      level: this.level,
      seed,
      humans: humans.map((p) => ({ id: p.id, name: p.name, bike: p.bike, helmet: p.helmet })),
    });
    this.sim = new RaceSim(track, layout, this.roster, { authority: true, remote: (r) => r.kind === 'human' });
    this.startAt = Date.now() + COUNTDOWN_MS;
    this.phase = 'race';
    this.autoAt = 0;
    this.firstFinish = 0;
    this.ticks = 0;
    for (const p of humans) {
      const hr = this.sim.byId.get(p.id);
      p.lastState = this.startAt;
      p.active = false;
      p.startX = hr ? hr.x : 0;
      p.startZ = hr ? hr.z : 0;
      p.maxZ = p.startZ + 20;
    }
    this.lastTick = Date.now();
    this.broadcast(this.goMsg());
    this.sendRoom();
    console.log(`[room ${this.code}] race on ${def.name} L${this.level} with ${humans.length} riders`);
  }

  startLoop() {
    if (this.loop) return;
    this.loop = setInterval(() => this.tick(), TICK_MS);
  }
  stopLoop() {
    clearInterval(this.loop);
    this.loop = null;
  }

  tick() {
    const now = Date.now();
    let idleList = null;
    const unused = this.phase === 'lobby' && !this.pub && now - this.lastUsed > EMPTY_LOBBY_MS;
    for (const p of this.players.values()) {
      if (unused) this.send(p, { t: 'afk', idle: true });
      if (unused || now - p.last > IDLE_KICK_MS || (!p.joined && now - p.since > HELLO_MS)) (idleList ||= []).push(p);
    }
    if (idleList) {
      for (const p of idleList) {
        try {
          p.ws.close(1000, 'idle');
        } catch {
          /* already closed */
        }
        this.leave(p);
      }
      if (!this.players.size) return;
    }
    // keep the lobby's listing fresh in every phase (it forgets rooms after LOBBY_TTL_MS)
    if (now - (this.lastReportAt || 0) >= REPORT_MS) this.report(true);
    if (this.phase === 'lobby') {
      if (this.autoAt && now >= this.autoAt) this.startRace();
      return;
    }
    if (this.phase === 'results') {
      if (now >= this.resultsUntil) {
        this.phase = 'lobby';
        this.lastUsed = now;
        this.sim = null;
        this.roster = null;
        if (this.pub) this.autoAt = now + PUBLIC_WAIT_MS;
        this.sendRoom();
      }
      return;
    }
    // racing
    const sim = this.sim;
    const dt = Math.min(0.1, (now - this.lastTick) / 1000);
    this.lastTick = now;
    sim.started = now >= this.startAt;
    sim.time = Math.max(0, (now - this.startAt) / 1000);
    for (const h of sim.humans) {
      const p = this.players.get(h.id);
      if (!h.riding || !p || now - Math.max(p.lastState, this.startAt) < COAST_MS) continue;
      h.v = Math.max(0, h.v - 22 * dt);
      h.vx = 0;
    }
    for (let i = 0; i < 3; i++) sim.step(dt / 3, {}, false, i === 0, i === 2);
    this.flushEvents();
    if (++this.ticks % SNAP_EVERY === 0) this.broadcast({ t: 'snap', now, r: sim.racers.map(packRacer) });
    // a rider whose browser stopped reporting (tab hidden, phone locked) does not hold the race up
    const stalled = (h) => {
      const p = this.players.get(h.id);
      return !p || now - p.lastState > STALL_MS;
    };
    const allDone = sim.humans.every((h) => h.done || stalled(h));
    const late = this.firstFinish && now - this.firstFinish > AFTER_FIRST_MS;
    const timeout = sim.time > sim.track.length / 18 + 120;
    if (allDone || late || timeout) {
      this.phase = 'results';
      this.resultsUntil = now + RESULTS_MS;
      this.broadcast({ t: 'res', rows: sim.standings(), track: this.track, level: this.level });
      // a rider who never moved all race (a forgotten tab) would keep the room racing forever
      let afkList = null;
      for (const p of this.players.values()) {
        if (sim.byId.has(p.id) && !p.active) (afkList ||= []).push(p);
      }
      if (afkList) {
        for (const p of afkList) {
          this.send(p, { t: 'afk' });
          try {
            p.ws.close(1000, 'afk');
          } catch {
            /* already closed */
          }
          this.leave(p);
        }
      }
      if (this.players.size) this.sendRoom();
    }
  }

  // forward what other players need to hear about or act on
  flushEvents() {
    const out = [];
    for (const e of this.sim.events) {
      const a = e.r && e.r.id,
        o = e.o && e.o.id;
      switch (e.type) {
        case 'hit':
          out.push({
            k: 'hit',
            a,
            o,
            kind: e.kind,
            w: e.weapon,
            push: e.push,
            slow: e.slow,
            side: e.side,
            charge: Math.round((e.charge || 0) * 100) / 100,
            h: e.health,
            bikeDmg: Math.round((e.bikeDmg || 0) * 10) / 10,
            dmg: e.o ? Math.round(e.o.dmg) : 0,
            wrecked: !!e.wrecked,
          });
          break;
        case 'ko':
          out.push({ k: 'ko', a, o, steal: e.steal, side: e.side });
          break;
        case 'steal':
          out.push({ k: 'steal', a, o, w: e.weapon });
          break;
        case 'clash':
          out.push({
            k: 'clash',
            a,
            o,
            x: Math.round(e.x * 10) / 10,
            z: Math.round(e.z * 10) / 10,
            side: e.side || 1,
            sep: Math.round((e.sep || 2.6) * 100) / 100,
          });
          break;
        case 'block':
          out.push({
            k: 'block',
            a,
            o,
            side: e.side,
            dmg: Math.round(e.dmg),
            bikeDmg: Math.round((e.bikeDmg || 0) * 10) / 10,
            h: e.h,
            push: Math.round((e.push || 0) * 100) / 100,
            rPush: Math.round((e.rPush || 0) * 100) / 100,
            wrecked: !!e.wrecked,
          });
          break;
        case 'pickup':
          out.push({ k: 'pickup', a, w: e.weapon, i: e.id });
          break;
        case 'drop':
          out.push({
            k: 'drop',
            a,
            i: e.p.id,
            w: e.p.kind,
            x: Math.round(e.p.x * 100) / 100,
            z: Math.round(e.p.z * 100) / 100,
          });
          break;
        case 'copKo':
          out.push({ k: 'copKo', a, o, b: e.bounty });
          break;
        case 'busted':
        case 'cops':
          out.push({ k: e.type, a, o });
          break;
        case 'crash':
          if (!e.r.isHuman) out.push({ k: 'crash', a, kind: e.kind, sp: Math.round(e.speed) });
          break;
        case 'miss':
          if (e.r.isHuman) out.push({ k: 'miss', a });
          break;
      }
    }
    this.sim.events.length = 0;
    if (out.length) this.broadcast({ t: 'ev', e: out });
  }

  // lobby calls are billed requests: only when the listing changed, or as a keep-alive
  report(force = false) {
    // private rooms are nobody else's business (and each call counts against the daily limit)
    if (!this.code || !this.pub) return;
    const info = {
      code: this.code,
      pub: this.pub,
      humans: [...this.players.values()].filter((p) => p.joined).length,
      bots: this.sim ? this.sim.field.length - this.sim.humans.length : 0,
      map: TRACKS[this.track].name,
      mode: this.phase,
    };
    const key = JSON.stringify(info),
      now = Date.now();
    if (key === this.lastReport && now - this.lastReportAt < (force ? 2000 : REPORT_MS)) return;
    this.lastReport = key;
    this.lastReportAt = now;
    lobby(this.env)
      .report(info)
      .catch((err) => console.error('lobby report failed:', err.message));
  }
}

// Knows which public rooms exist, for quick matchmaking and the arcade. The list is stored, because
// Cloudflare unloads this object between calls and a forgotten room would split people who want to race.
export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.rooms = new Map();
    ctx.blockConcurrencyWhile(async () => {
      this.rooms = new Map((await ctx.storage.get('rooms')) || []);
    });
  }
  store() {
    this.ctx.storage.put('rooms', [...this.rooms]);
  }
  prune() {
    const now = Date.now();
    for (const [code, r] of this.rooms) if (now - r.at > LOBBY_TTL_MS) this.rooms.delete(code);
  }
  report(info) {
    if (!info || typeof info.code !== 'string') return;
    this.prune();
    this.rooms.set(info.code, { info, at: Date.now() });
    this.store();
  }
  remove(code) {
    if (this.rooms.delete(code)) this.store();
  }
  // an open public room waiting to start (fullest first), else a fresh code
  quick() {
    this.prune();
    let best = null;
    for (const { info } of this.rooms.values()) {
      if (!info.pub || info.mode !== 'lobby' || info.humans >= MAX_HUMANS) continue;
      if (!best || info.humans > best.humans) best = info;
    }
    if (best) return best.code;
    let code;
    do code = newCode();
    while (this.rooms.has(code));
    // hold the code for a moment so two quick players land together
    this.rooms.set(code, {
      info: { code, pub: true, humans: 0, bots: 0, map: '', mode: 'lobby' },
      at: Date.now() - 45000,
    });
    this.store();
    return code;
  }
  list() {
    this.prune();
    return [...this.rooms.values()].map((r) => r.info).filter((i) => i.pub && i.humans > 0);
  }
}
