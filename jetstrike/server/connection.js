// Per-socket protocol handling shared by the Node server (server.js) and the
// Cloudflare Durable Object (worker/index.js). `ws` only needs send(), close()
// and readyState, which both Node's `ws` package and Workers' WebSocket have.

export const roomCode = (s) =>
  String(s || 'MAIN')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8) || 'MAIN';

// rooms: {
//   get(code)          -> existing Room or null
//   create(code, msg)  -> new Room, or null if the server can't take another room
//   code?              -> force every join on this socket into this room (Durable Object = one room)
// }
export function createConnection(ws, rooms) {
  let room = null,
    player = null;
  const conn = { ws, lastSeen: Date.now(), closed: false };
  const joinTimer = setTimeout(() => {
    if (!player) safeClose(ws);
  }, 15000);
  // token bucket: ~120 msgs/sec sustained, bursts of 240
  let tokens = 240,
    lastRefill = Date.now();

  let left = false;
  // still this socket's player? (not taken over by a reconnect, not kicked)
  const mine = () => player && room && room.players.get(player.id) === player && player.ws === ws;

  conn.message = (data) => {
    const now = Date.now();
    conn.lastSeen = now;
    tokens = Math.min(240, tokens + (now - lastRefill) * 0.12);
    lastRefill = now;
    // Every incoming frame costs a slice of the free plan's daily requests, even ones we drop,
    // so a client far over the limit (a real one sends ~35/s) is disconnected, not just ignored.
    if (--tokens < 0) {
      if (tokens < -120) safeClose(ws);
      return;
    }
    if (typeof data !== 'string' || data.length > 4096) {
      tokens -= 20;
      return;
    }
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    try {
      if (msg.t === 'join' && !player) {
        const code = rooms.code || roomCode(msg.room);
        room = rooms.get(code);
        const back = room && room.byToken(msg.rk);
        if (back) {
          clearTimeout(joinTimer);
          player = back;
          room.resume(player, ws);
          console.log(`[room ${code}] ${player.name} reconnected`);
          return;
        }
        room = room || rooms.create(code, msg);
        if (!room) {
          send(ws, { t: 'full' });
          safeClose(ws);
          return;
        }
        player = room.addPlayer({ name: msg.name, color: msg.color, ws });
        if (!player) {
          send(ws, { t: 'full' });
          safeClose(ws);
          return;
        }
        clearTimeout(joinTimer);
        room.welcome(player);
        room.push({ t: 'chat', id: 0, m: `${player.name} joined` });
        console.log(`[room ${code}] ${player.name} joined (${room.humans().length} humans)`);
        return;
      }
      if (msg.t === 'ping') {
        send(ws, { t: 'pong', c: msg.c });
        const r = +msg.r;
        if (player && Number.isFinite(r)) player.rtt = Math.max(0, Math.min(1, r / 1000)); // seconds
        return;
      }
      if (msg.t === 'leave') {
        left = true;
        return;
      }
      if (mine()) room.handle(player, msg);
    } catch (err) {
      console.error('message error', err);
    }
  };

  conn.close = () => {
    if (conn.closed) return;
    conn.closed = true;
    clearTimeout(joinTimer);
    if (!mine()) return;
    // said goodbye (menu / closed the game): leave now. Otherwise the connection dropped:
    // keep the slot a little while so the same player can reconnect.
    if (left) {
      console.log(`[room ${room.code}] ${player.name} left`);
      room.removePlayer(player.id);
    } else {
      console.log(`[room ${room.code}] ${player.name} dropped`);
      room.dropPlayer(player);
    }
  };

  return conn;
}

function send(ws, obj) {
  try {
    ws.send(JSON.stringify(obj));
  } catch {
    /* socket already gone */
  }
}
export function safeClose(ws) {
  try {
    ws.close();
  } catch {
    /* already closed */
  }
}
