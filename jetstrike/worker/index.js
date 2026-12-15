// Cloudflare Workers entry point.
//   /             static files (public/ + shared/, copied to .cf-assets by scripts/build-assets.mjs)
//   /ws?room=CODE WebSocket, routed to that room's Durable Object (one object = one room)
//   /api/rooms    open-room list, kept by a single lobby Durable Object
// The game simulation itself is the same server/game.js the Node server runs.
import { DurableObject } from 'cloudflare:workers';
import { Room } from '../server/game.js';
import { createConnection, roomCode, safeClose } from '../server/connection.js';
import { MAP_LIST } from '../shared/maps.js';
import { BUILD } from './build.gen.js'; // written by scripts/build-assets.mjs before every build

const IDLE_KICK_MS = 20000; // no messages for this long = dead connection (closed laptop, lost Wi-Fi)
const WATCH_MS = 5000; // how often a room checks for dead connections
const REPORT_MS = 20000; // a room re-tells the lobby it is alive at least this often (and at once when it changes)
const LOBBY_TTL_MS = 60000; // lobby forgets rooms that stop reporting

const lobby = (env) => env.LOBBY.get(env.LOBBY.idFromName('lobby'));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      const code = roomCode(url.searchParams.get('room'));
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
    }
    if (url.pathname === '/api/rooms') {
      let rooms = [];
      try {
        rooms = await lobby(env).list();
      } catch (err) {
        console.error('lobby list failed', err);
      }
      return Response.json({ maps: MAP_LIST, lan: [], rooms }, { headers: { 'Cache-Control': 'no-store' } });
    }
    return new Response('Not found', { status: 404 });
  },
};

// One game room. Lives in memory while anyone is connected; the Room's own 60 Hz loop runs inside it.
export class JetRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.room = null;
    this.conns = new Set();
    this.watchdog = null;
  }

  async fetch(request) {
    const code = roomCode(new URL(request.url).searchParams.get('room'));
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const conn = createConnection(server, {
      code,
      get: () => this.room,
      create: (c, msg) => this.createRoom(c, msg),
    });
    this.conns.add(conn);
    const done = () => {
      if (!this.conns.delete(conn)) return;
      conn.close();
      safeClose(server);
      this.maybeStop();
    };
    server.addEventListener('message', (e) => conn.message(typeof e.data === 'string' ? e.data : null)); // the game only sends text
    server.addEventListener('close', done);
    server.addEventListener('error', done);
    conn.done = done;
    this.startWatchdog();
    return new Response(null, { status: 101, webSocket: client });
  }

  createRoom(code, msg) {
    this.room = new Room(
      code,
      {
        map: msg.map,
        bots: msg.bots,
        minutes: msg.minutes,
        killLimit: msg.killLimit,
        mode: msg.mode,
        difficulty: msg.difficulty,
        build: BUILD,
      },
      () => {
        this.room = null;
        this.lastReport = null; // a room re-created soon after must report at once
        console.log(`[room ${code}] closed`);
        lobby(this.env)
          .remove(code)
          .catch(() => {});
      },
    );
    console.log(
      `[room ${code}] created  map=${this.room.map.id} mode=${this.room.mode} bots=${this.room.botCount} (${this.room.difficulty})`,
    );
    this.report();
    return this.room;
  }

  // Every lobby call is a billed request, so only send when the room's listing changed
  // (players joined/left, new map...) or as a keep-alive every REPORT_MS.
  report() {
    if (!this.room) return;
    const info = this.room.info(),
      key = JSON.stringify(info),
      now = Date.now();
    if (key === this.lastReport && now - this.lastReportAt < REPORT_MS) return;
    this.lastReport = key;
    this.lastReportAt = now;
    lobby(this.env)
      .report(info)
      .catch(() => {});
  }

  startWatchdog() {
    if (this.watchdog) return;
    this.watchdog = setInterval(() => {
      const now = Date.now();
      for (const c of [...this.conns]) if (now - c.lastSeen > IDLE_KICK_MS) c.done();
      this.report();
    }, WATCH_MS);
  }

  maybeStop() {
    if (this.conns.size || this.room) return;
    clearInterval(this.watchdog);
    this.watchdog = null;
  }
}

// Remembers which rooms are open, for the menu's "Open rooms" list. In-memory only:
// rooms re-report every few seconds, so nothing is lost if this object restarts.
export class JetLobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.rooms = new Map();
  }
  report(info) {
    if (info && typeof info.code === 'string') this.rooms.set(info.code, { info, at: Date.now() });
  }
  remove(code) {
    this.rooms.delete(code);
  }
  list() {
    const now = Date.now(),
      out = [];
    for (const [code, r] of this.rooms) {
      if (now - r.at > LOBBY_TTL_MS) this.rooms.delete(code);
      else out.push(r.info);
    }
    return out;
  }
}
