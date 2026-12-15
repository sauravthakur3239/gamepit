// Route-finding for bots. With a jetpack a player can go up, down and sideways through any
// space their body fits, so the map is a grid of tiles a body fits in (this tile and the one
// above it are open, and it is not acid/lava). A breadth-first "distance to goal" field over that
// grid tells a bot which neighbouring tile is one step closer, from anywhere on the map.
// Fields are cached per map and goal tile (goals repeat: spawns, pickups, a few chase spots).
import { TILE } from '../shared/physics.js';

const CACHE_MAX = 96;
const cache = new Map(); // `${mapId}:${goalCell}` -> Int16Array of steps (-1 = unreachable)
const grids = new Map(); // mapId -> Uint8Array (1 = a body fits)

function grid(map) {
  let g = grids.get(map.id);
  if (g) return g;
  const { w, h, tiles } = map;
  g = new Uint8Array(w * h);
  const solid = (x, y) => x < 0 || y < 0 || x >= w || y >= h || tiles[y * w + x] === 1;
  for (let y = 1; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!solid(x, y) && !solid(x, y - 1) && tiles[y * w + x] !== 3) g[y * w + x] = 1;
    }
  grids.set(map.id, g);
  return g;
}

// nearest open cell to a pixel position (the body centre can sit a little into a tile row)
function cellNear(map, g, px, py) {
  const tx = Math.floor(px / TILE),
    ty = Math.floor(py / TILE);
  for (const [dx, dy] of [
    [0, 0],
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
    [-1, -1],
    [1, -1],
    [0, -2],
    [-1, 1],
    [1, 1],
    [0, 2],
  ]) {
    const x = tx + dx,
      y = ty + dy;
    if (x >= 0 && y >= 0 && x < map.w && y < map.h && g[y * map.w + x]) return y * map.w + x;
  }
  return -1;
}

function field(map, g, goal) {
  const key = map.id + ':' + goal;
  let f = cache.get(key);
  if (f) {
    cache.delete(key);
    cache.set(key, f);
    return f;
  } // keep recently used at the end
  const { w } = map,
    n = g.length;
  f = new Int16Array(n).fill(-1);
  const q = new Int32Array(n);
  let head = 0,
    tail = 0;
  f[goal] = 0;
  q[tail++] = goal;
  while (head < tail) {
    const c = q[head++],
      d = f[c] + 1,
      x = c % w;
    if (x > 0 && g[c - 1] && f[c - 1] < 0) {
      f[c - 1] = d;
      q[tail++] = c - 1;
    }
    if (x < w - 1 && g[c + 1] && f[c + 1] < 0) {
      f[c + 1] = d;
      q[tail++] = c + 1;
    }
    if (c >= w && g[c - w] && f[c - w] < 0) {
      f[c - w] = d;
      q[tail++] = c - w;
    }
    if (c + w < n && g[c + w] && f[c + w] < 0) {
      f[c + w] = d;
      q[tail++] = c + w;
    }
  }
  cache.set(key, f);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return f;
}

// Where to head next on the way from (x, y) to (gx, gy): a point a few tiles along the route,
// or null when there is no route (or we are already there).
export function nextWaypoint(map, x, y, gx, gy, look = 3) {
  const g = grid(map);
  const goal = cellNear(map, g, gx, gy),
    from = cellNear(map, g, x, y);
  if (goal < 0 || from < 0) return null;
  const f = field(map, g, goal);
  if (f[from] < 0) return null;
  const w = map.w;
  let c = from,
    lastStep = 0;
  for (let i = 0; i < look && f[c] > 0; i++) {
    // prefer to keep going the same way (straighter paths, less zig-zag on diagonals)
    const steps = [lastStep, -1, 1, -w, w];
    let next = -1;
    for (const s of steps) {
      if (!s) continue;
      const n = c + s;
      if ((s === -1 && c % w === 0) || (s === 1 && c % w === w - 1)) continue;
      if (n >= 0 && n < f.length && f[n] >= 0 && f[n] === f[c] - 1) {
        next = n;
        lastStep = s;
        break;
      }
    }
    if (next < 0) break;
    c = next;
  }
  if (c === from) return null;
  return { x: (c % w) * TILE + TILE / 2, y: Math.floor(c / w) * TILE + TILE / 2, steps: f[from] };
}

export function routeSteps(map, x, y, gx, gy) {
  const g = grid(map);
  const goal = cellNear(map, g, gx, gy),
    from = cellNear(map, g, x, y);
  if (goal < 0 || from < 0) return -1;
  return field(map, g, goal)[from];
}

// Distance to the nearest place a body can stand (open tile with solid ground or a platform
// under it, not acid/lava): where a bot low on fuel over a pit should head.
const landing = new Map(); // mapId -> Int16Array
function landingField(map, g) {
  let f = landing.get(map.id);
  if (f) return f;
  const { w, tiles } = map,
    n = g.length;
  f = new Int16Array(n).fill(-1);
  const q = new Int32Array(n);
  let head = 0,
    tail = 0;
  for (let c = 0; c < n - w; c++) {
    const below = tiles[c + w];
    if (g[c] && (below === 1 || below === 2)) {
      f[c] = 0;
      q[tail++] = c;
    }
  }
  while (head < tail) {
    const c = q[head++],
      d = f[c] + 1,
      x = c % w;
    for (const nb of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) {
      if (nb >= 0 && nb < n && g[nb] && f[nb] < 0) {
        f[nb] = d;
        q[tail++] = nb;
      }
    }
  }
  landing.set(map.id, f);
  return f;
}

export function landingWaypoint(map, x, y, look = 3) {
  const g = grid(map),
    f = landingField(map, g);
  const from = cellNear(map, g, x, y);
  if (from < 0 || f[from] <= 0) return null;
  const w = map.w;
  let c = from;
  for (let i = 0; i < look && f[c] > 0; i++) {
    let next = -1;
    // prefer sideways and down: those cost no fuel
    for (const s of [w, -1, 1, -w]) {
      const nb = c + s;
      if ((s === -1 && c % w === 0) || (s === 1 && c % w === w - 1)) continue;
      if (nb >= 0 && nb < f.length && f[nb] >= 0 && f[nb] === f[c] - 1) {
        next = nb;
        break;
      }
    }
    if (next < 0) break;
    c = next;
  }
  return { x: (c % w) * TILE + TILE / 2, y: Math.floor(c / w) * TILE + TILE / 2 };
}
