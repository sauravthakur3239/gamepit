// Where every roadside object stands and which ones you crash into. Pure data, shared by the browser
// (to draw them) and the race server (to crash riders into them), so both agree on every tree.
import { SEG, CH, SOLID, SHOULDER } from './data.js';
import { mulberry32, noise2, smoothstep, clamp, lerp } from './util.js';

export class Layout {
  constructor(track) {
    this.track = track;
    this.def = track.def;
    this.wallL = this.def.wallL || 0;
    this.wallR = this.def.wallR || 0;
    this.seaLevel = track.minY - 26;
    this.nChunks = Math.ceil(track.N / CH);
    this.placeScenery();
  }

  // terrain height relative to the road at distance d to one side
  sideKind(side) {
    return side < 0 ? this.def.left : this.def.right;
  }
  profile(kind, d, s, side, roadY) {
    const n = noise2(s * 0.025 + side * 41.3, d * 0.025);
    if (d <= SHOULDER) return -0.04;
    switch (kind) {
      case 'wall': {
        const w = side < 0 ? this.wallL : this.wallR;
        if (d < w) return -0.06;
        return Math.min(70, (d - w) * 5) + Math.max(0, d - w - 2) * 0.4 * (1 + n);
      }
      case 'sea': {
        if (d < 11) return -0.05;
        return lerp(-0.6, this.seaLevel - 5 - roadY, smoothstep(11, 42, d)) + n * 2 * smoothstep(11, 30, d);
      }
      case 'city':
        return 0.18;
      case 'flat':
        return -0.25 + n * 1.5 * smoothstep(20, 90, d);
      default:
        return smoothstep(10, 70, d) * (5 + n * 14) - 0.2 * (1 - smoothstep(10, 16, d));
    }
  }
  placeScenery() {
    const t = this.track,
      def = this.def;
    const rnd = mulberry32(def.seed * 31 + t.level);
    const placements = (this.placements = Array.from({ length: this.nChunks }, () => []));
    this.solids = Array.from({ length: t.N }, () => null);
    const add = (p) => {
      const s = clamp(Math.floor(p.z / SEG), 0, t.N - 1);
      placements[Math.min(this.nChunks - 1, Math.floor(s / CH))].push(p);
      const r = SOLID[p.type];
      if (r && Math.abs(p.x) < 40) {
        (this.solids[s] ||= []).push({ z: p.z, x: p.x, r: r * Math.max(p.sx, p.sz) });
      }
    };
    const startClear = 30 * SEG;
    for (let s = 0; s < t.N; s++) {
      const z = s * SEG;
      for (const side of [-1, 1]) {
        const kind = this.sideKind(side);
        const wall = side < 0 ? this.wallL : this.wallR;
        if (kind === 'city') continue;
        const maxNear = wall ? wall - 1 : 30;
        for (const [type, dens] of def.near) {
          if (rnd() > dens * SEG * 0.1 * (z < startClear ? 0.3 : 1)) continue;
          const d = 11 + rnd() * (maxNear - 11);
          if (kind === 'sea' && side < 0) continue;
          const sc = type === 'rock' ? 0.5 + rnd() * 0.7 : 0.8 + rnd() * 0.45;
          const fence = type === 'fence';
          const sx = fence ? 1 : sc;
          const dd = fence ? 11.5 + rnd() * 1.5 : d;
          add({
            type,
            z: z + rnd() * SEG,
            x: side * dd,
            y: this.profile(kind, dd, s, side, t.y[s]) - 0.05,
            rot: fence ? 0 : type === 'sign' ? side * 0.5 : rnd() * 6.28,
            sx,
            sy: fence ? 1 : sc,
            sz: fence ? 1 : sc,
          });
        }
        if (wall) continue;
        for (const [type, dens] of def.far) {
          if (rnd() > dens * SEG * 0.1) continue;
          const d = 32 + rnd() * 110;
          if (kind === 'sea' && side < 0) continue;
          const sc = 0.8 + rnd() * 0.6;
          add({
            type,
            z: z + rnd() * SEG,
            x: side * d,
            y: this.profile(kind, d, s, side, t.y[s]) - 0.1,
            rot: rnd() * 6.28,
            sx: sc,
            sy: sc,
            sz: sc,
            far: true,
            hash: rnd(),
          });
        }
      }
    }
    // city blocks fill both sides
    if (def.left === 'city') {
      const pal = ['#8c8f99', '#a39b8c', '#6d7685', '#b8a48a', '#7c6f66', '#9aa3a8', '#5f6670', '#c2b8a3'];
      for (const side of [-1, 1]) {
        let z = 40;
        while (z < t.N * SEG) {
          const len = 12 + rnd() * 22;
          const depth = 12 + rnd() * 16;
          const h = 10 + rnd() * rnd() * 55;
          const zc = z + len / 2;
          add({
            type: 'building',
            z: zc,
            x: side * (14.3 + depth / 2),
            y: 0,
            rot: 0,
            sx: depth,
            sy: h,
            sz: len,
            color: pal[Math.floor(rnd() * pal.length)],
          });
          z += len + (rnd() < 0.2 ? 6 : 0.6);
        }
      }
      // lamps on the kerb
      for (let s = 4; s < t.N; s += 9) {
        for (const side of [-1, 1]) {
          const d = 12.6;
          add({ type: 'lamp', z: s * SEG, x: side * d, y: 0.18, rot: side > 0 ? Math.PI : 0, sx: 1, sy: 1, sz: 1 });
        }
      }
    }
  }

  // solid object hit by a rider at (z, x) with half-width r, or null
  hitSolid(z, x, r = 0.35) {
    const s = this.track.seg(z);
    for (let k = s - 1; k <= s + 1; k++) {
      const list = this.solids[k];
      if (!list) continue;
      for (const o of list) {
        if (Math.abs(o.z - z) < o.r + 0.6 && Math.abs(o.x - x) < o.r + r) return o;
      }
    }
    return null;
  }
}
