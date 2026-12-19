import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './game.js';
import { createConnection } from './connection.js';
import { MAP_LIST } from '../shared/maps.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +process.env.PORT || 3000;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

const rooms = new Map();
function lanIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  return out;
}

function serveFile(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  let p;
  try {
    const url = new URL(req.url, 'http://x');
    p = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }
  if (p === '/api/rooms') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(
      JSON.stringify({
        maps: MAP_LIST,
        lan: lanIPs(),
        rooms: [...rooms.values()].map((r) => r.info()),
      }),
    );
    return;
  }
  let base = path.join(ROOT, 'public');
  if (p.startsWith('/shared/')) {
    base = path.join(ROOT, 'shared');
    p = p.slice('/shared'.length);
  }
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(base, p));
  const rel = path.relative(base, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    res.writeHead(403);
    res.end();
    return;
  }
  serveFile(res, file);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

const MAX_ROOMS = 50;
const roomsApi = {
  get: (code) => rooms.get(code) || null,
  create: (code, msg) => {
    if (rooms.size >= MAX_ROOMS) return null;
    const room = new Room(
      code,
      {
        map: msg.map,
        bots: msg.bots,
        minutes: msg.minutes,
        killLimit: msg.killLimit,
        mode: msg.mode,
        difficulty: msg.difficulty,
      },
      (c) => {
        rooms.delete(c);
        console.log(`[room ${c}] closed`);
      },
    );
    rooms.set(code, room);
    console.log(
      `[room ${code}] created  map=${room.map.id} mode=${room.mode} bots=${room.botCount} (${room.difficulty})`,
    );
    return room;
  },
};
wss.on('connection', (ws) => {
  const conn = createConnection(ws, roomsApi);
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });
  ws.on('message', (buf, isBinary) => conn.message(isBinary ? null : buf.toString()));
  ws.on('close', () => conn.close());
  ws.on('error', () => {});
});

// drop dead connections (closed laptops, lost Wi-Fi)
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 10000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  JETSTRIKE server running\n`);
  console.log(`  This PC:     http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || [])
      if (a.family === 'IPv4' && !a.internal) console.log(`  LAN friends: http://${a.address}:${PORT}`);
  }
  console.log('');
});
