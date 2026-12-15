// Small helpers shared by every module: maths, seeded random numbers, noise and a spatial hash.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const TAU = Math.PI * 2;
export const wrapAngle = (a) => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};
export const angleDiff = (a, b) => wrapAngle(a - b);

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// value noise
function hash2(x, y) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function noise2(x, y) {
  const xi = Math.floor(x),
    yi = Math.floor(y);
  const xf = x - xi,
    yf = y - yi;
  const u = xf * xf * (3 - 2 * xf),
    v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi),
    b = hash2(xi + 1, yi),
    c = hash2(xi, yi + 1),
    d = hash2(xi + 1, yi + 1);
  return lerp(lerp(a, b, u), lerp(c, d, u), v) * 2 - 1;
}
export function fbm(x, y, oct = 4) {
  let s = 0,
    amp = 1,
    f = 1,
    norm = 0;
  for (let i = 0; i < oct; i++) {
    s += noise2(x * f + i * 17.3, y * f - i * 9.1) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return s / norm;
}

// Grid hash for anything with a position. Items are stored in every cell their radius touches.
export class SpatialHash {
  constructor(cell = 32) {
    this.cell = cell;
    this.map = new Map();
  }
  key(cx, cz) {
    return (cx * 73856093) ^ (cz * 19349663);
  }
  insert(item, x, z, r = 0) {
    const c = this.cell;
    const x0 = Math.floor((x - r) / c),
      x1 = Math.floor((x + r) / c);
    const z0 = Math.floor((z - r) / c),
      z1 = Math.floor((z + r) / c);
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        const k = this.key(cx, cz);
        let list = this.map.get(k);
        if (!list) this.map.set(k, (list = []));
        list.push(item);
      }
  }
  // calls fn(item) for items in cells around (x, z) within r; items may repeat if they span cells
  query(x, z, r, fn) {
    const c = this.cell;
    const x0 = Math.floor((x - r) / c),
      x1 = Math.floor((x + r) / c);
    const z0 = Math.floor((z - r) / c),
      z1 = Math.floor((z + r) / c);
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        const list = this.map.get(this.key(cx, cz));
        if (list) for (let i = 0; i < list.length; i++) fn(list[i]);
      }
  }
}

export function fmtMoney(v) {
  const s = Math.round(Math.abs(v)).toLocaleString('en-US');
  return (v < 0 ? '-€' : '€') + s;
}
export function fmtDist(m) {
  return m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m';
}
// game time is in minutes since day 1 00:00
export function fmtClock(min) {
  const m = Math.floor(min) % 1440;
  const h = Math.floor(m / 60),
    mm = m % 60;
  return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}
export function fmtDuration(min) {
  min = Math.max(0, Math.round(min));
  const h = Math.floor(min / 60),
    m = min % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}
