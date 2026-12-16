// Where every roadside object, ramp, hazard, and destructible prop stands.
// Pure data shared by the browser (to draw them) and the race server (to collide with them).
import { SEG, CH, ROAD_HALF, SHOULDER, SOLID, DESTRUCTIBLE } from './data.js';
import { mulberry32, noise2, smoothstep, clamp, lerp } from './util.js';

const SOLID_HEIGHT = {
  fence: 1.2,
  rock: 1.7,
  sign: 3.2,
  cactus: 3.6,
  lamp: 7.0,
  pole: 9.0,
  palm: 7.5,
  tree: 6.0,
  pine: 8.0,
};

export class Layout {
  constructor(track) {
    this.track = track;
    this.def = track.def;
    this.wallL = this.def.wallL || 0;
    this.wallR = this.def.wallR || 0;
    this.seaLevel = track.minY - 26;
    this.nChunks = Math.ceil(track.N / CH);
    this._offsL = this.bandOffsets(-1);
    this._offsR = this.bandOffsets(1);
    this.placeScenery();
  }

  // terrain height relative to the road at distance d to one side
  sideKind(side) {
    return side < 0 ? this.def.left : this.def.right;
  }

  bandOffsets(side) {
    const kind = this.sideKind(side);
    const d = [ROAD_HALF, 7.6, SHOULDER];
    if (kind === 'wall') {
      const w = side < 0 ? this.wallL : this.wallR;
      d.push(w, w + 3, w + 8, w + 16, w + 30, 80, 140);
    } else if (kind === 'sea') d.push(11, 16, 26, 42, 70, 120);
    else if (kind === 'city') d.push(14, 40);
    else d.push(13, 20, 32, 55, 95, 150);
    return d;
  }

  profile(kind, d, s, side, roadY) {
    const n = noise2(s * 0.025 + side * 41.3, d * 0.025);
    if (d <= ROAD_HALF) return 0;
    if (kind === 'city') {
      if (d < 7.6) return lerp(0, 0.14, (d - ROAD_HALF) / (7.6 - ROAD_HALF));
      return 0.18;
    }
    if (d <= SHOULDER) return lerp(0, -0.04, (d - ROAD_HALF) / (SHOULDER - ROAD_HALF));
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
      case 'flat':
        return -0.25 + n * 1.5 * smoothstep(20, 90, d);
      default:
        return smoothstep(10, 70, d) * (5 + n * 14) - 0.2 * (1 - smoothstep(10, 16, d));
    }
  }

  // exact world terrain Y matching world.js band triangulation
  groundY(z, x) {
    const t = this.track;
    const f = clamp(z / SEG, 0, t.N - 0.001);
    const s = f | 0;
    const tz = f - s;
    const d = Math.abs(x);
    if (d <= ROAD_HALF) return lerp(t.y[s], t.y[s + 1], tz);
    const side = x < 0 ? -1 : 1;
    const kind = this.sideKind(side);
    const offs = side < 0 ? this._offsL : this._offsR;
    let k = 0;
    while (k < offs.length - 2 && d > offs[k + 1]) k++;
    const da = offs[k],
      db = offs[k + 1];
    const tx = clamp((d - da) / (db - da), 0, 1);
    const y0 = t.y[s],
      y1 = t.y[s + 1];
    const yA = y0 + this.profile(kind, da, s, side, y0);
    const yB = y0 + this.profile(kind, db, s, side, y0);
    const yC = y1 + this.profile(kind, da, s + 1, side, y1);
    const yD = y1 + this.profile(kind, db, s + 1, side, y1);
    if (tx + tz <= 1) return yA + (yB - yA) * tx + (yC - yA) * tz;
    return yD + (yC - yD) * (1 - tx) + (yB - yD) * (1 - tz);
  }

  // height offset relative to track.heightAt(z) (for track.toWorld / prop placements)
  groundOffset(z, x) {
    return this.groundY(z, x) - this.track.heightAt(z);
  }

  placeScenery() {
    const t = this.track,
      def = this.def;
    const rnd = mulberry32(def.seed * 31 + t.level);
    const placements = (this.placements = Array.from({ length: this.nChunks }, () => []));
    this.solids = Array.from({ length: t.N }, () => null);
    this.ramps = [];
    this.rampsBySeg = Array.from({ length: t.N }, () => null);
    this.hazards = [];
    this.hazardsBySeg = Array.from({ length: t.N }, () => null);
    this.destructibles = [];
    this.destructiblesBySeg = Array.from({ length: t.N }, () => null);

    const add = (p) => {
      const s = clamp(Math.floor(p.z / SEG), 0, t.N - 1);
      placements[Math.min(this.nChunks - 1, Math.floor(s / CH))].push(p);
      const r = SOLID[p.type];
      if (r && Math.abs(p.x) < 40) {
        const sr = r * Math.max(p.sx, p.sz);
        const h = (SOLID_HEIGHT[p.type] || 2.5) * p.sy;
        (this.solids[s] ||= []).push({ z: p.z, x: p.x, r: sr, h });
      }
    };

    const startClear = 30 * SEG;
    const fenceUntil = { '-1': -1, 1: -1 };
    const fenceX = { '-1': 11.8, 1: 11.8 };

    for (let s = 0; s < t.N; s++) {
      const z = s * SEG;
      for (const side of [-1, 1]) {
        const kind = this.sideKind(side);
        const wall = side < 0 ? this.wallL : this.wallR;
        if (kind === 'city') {
          for (const [type, dens] of def.near) {
            if (type === 'lamp') continue;
            if (rnd() > dens * SEG * 0.1 * (z < startClear ? 0.3 : 1)) continue;
            const dd = 10.2 + rnd() * 2.1;
            const pz = z + rnd() * SEG;
            const px = side * dd;
            const sc = 0.85 + rnd() * 0.3;
            add({
              type,
              z: pz,
              x: px,
              y: this.groundOffset(pz, px) - 0.05,
              rot: type === 'sign' ? side * 0.45 : rnd() * 6.28,
              sx: sc,
              sy: sc,
              sz: sc,
            });
          }
          continue;
        }
        const maxNear = wall ? wall - 1 : 30;
        for (const [type, dens] of def.near) {
          if (kind === 'sea' && side < 0) continue;
          if (type === 'fence') {
            if (s < fenceUntil[side]) {
              const px = side * fenceX[side];
              const pz = z + SEG * 0.5;
              const py = this.groundOffset(pz, px) - 0.04;
              placements[Math.min(this.nChunks - 1, Math.floor(s / CH))].push({
                type: 'fence',
                z: pz,
                x: px,
                y: py,
                rot: 0,
                sx: 1,
                sy: 1,
                sz: 1,
              });
              (this.solids[s] ||= []).push(
                { z: z + 1.25, x: px, r: 0.48, h: 1.2 },
                { z: z + 3.75, x: px, r: 0.48, h: 1.2 },
              );
              continue;
            }
            if (rnd() > dens * SEG * 0.028 * (z < startClear ? 0.3 : 1)) continue;
            fenceX[side] = 11.4 + rnd() * 1.2;
            fenceUntil[side] = s + 4 + Math.floor(rnd() * 5);
            const px = side * fenceX[side];
            const pz = z + SEG * 0.5;
            const py = this.groundOffset(pz, px) - 0.04;
            placements[Math.min(this.nChunks - 1, Math.floor(s / CH))].push({
              type: 'fence',
              z: pz,
              x: px,
              y: py,
              rot: 0,
              sx: 1,
              sy: 1,
              sz: 1,
            });
            (this.solids[s] ||= []).push(
              { z: z + 1.25, x: px, r: 0.48, h: 1.2 },
              { z: z + 3.75, x: px, r: 0.48, h: 1.2 },
            );
            continue;
          }
          if (rnd() > dens * SEG * 0.1 * (z < startClear ? 0.3 : 1)) continue;
          const d = 11 + rnd() * Math.max(0.5, maxNear - 11);
          const sc = type === 'rock' ? 0.5 + rnd() * 0.7 : 0.8 + rnd() * 0.45;
          const pz = z + rnd() * SEG;
          const px = side * d;
          const embed = type === 'sign' || type === 'pole' ? 0.05 : 0.14;
          add({
            type,
            z: pz,
            x: px,
            y: this.groundOffset(pz, px) - embed,
            rot: type === 'sign' ? side * 0.5 : rnd() * 6.28,
            sx: sc,
            sy: sc,
            sz: sc,
          });
        }
        if (wall) continue;
        for (const [type, dens] of def.far) {
          if (rnd() > dens * SEG * 0.1) continue;
          const d = 32 + rnd() * 110;
          if (kind === 'sea' && side < 0) continue;
          const sc = 0.8 + rnd() * 0.6;
          const pz = z + rnd() * SEG;
          const px = side * d;
          add({
            type,
            z: pz,
            x: px,
            y: this.groundOffset(pz, px) - 0.16,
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
          const bx = side * (14.3 + depth / 2);
          add({
            type: 'building',
            z: zc,
            x: bx,
            y: this.groundOffset(zc, bx) - 0.04,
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
          const lz = s * SEG;
          const lx = side * 12.6;
          add({
            type: 'lamp',
            z: lz,
            x: lx,
            y: this.groundOffset(lz, lx) - 0.03,
            rot: side > 0 ? Math.PI : 0,
            sx: 1,
            sy: 1,
            sz: 1,
          });
        }
      }
    }

    // road launch ramps on gentle/straight sections
    const rampCount = Math.max(2, Math.round((t.length / 1700) * (def.id === 'flats' ? 1.5 : 1)));
    const rampLane = [-3.6, 0, 3.6];
    for (let i = 0; i < rampCount; i++) {
      const baseZ = 320 + ((t.length - 600) * (i + 0.5)) / rampCount;
      const rz = clamp(baseZ + (rnd() - 0.5) * 260, 260, t.length - 220);
      if (Math.abs(t.curveAt(rz)) > 0.0045) continue;
      const rx = rampLane[Math.floor(rnd() * rampLane.length)];
      const ramp = { id: this.ramps.length, z: rz, x: rx, len: 5.0, wid: 2.8, height: 0.95 };
      this.ramps.push(ramp);
      const rs = t.seg(rz);
      for (let k = Math.max(0, rs - 1); k <= Math.min(t.N - 1, rs + 1); k++) {
        (this.rampsBySeg[k] ||= []).push(ramp);
      }
      placements[Math.min(this.nChunks - 1, Math.floor(rs / CH))].push({
        type: 'ramp',
        z: rz,
        x: rx,
        y: 0,
        rot: 0,
        sx: 1,
        sy: 1,
        sz: 1,
      });
    }

    // surface hazards (oil slicks & loose gravel patches)
    const hazCount = Math.max(4, Math.round((t.length / 750) * (0.8 + t.level * 0.12)));
    for (let i = 0; i < hazCount; i++) {
      const hz = 240 + ((t.length - 420) * (i + rnd() * 0.8)) / hazCount;
      const isOil =
        def.id === 'city' ? rnd() < 0.72 : def.id === 'canyon' || def.id === 'flats' ? rnd() < 0.35 : rnd() < 0.5;
      const hkind = isOil ? 'oil' : 'gravel';
      const hx = isOil ? (rnd() * 2 - 1) * 4.8 : (rnd() < 0.5 ? -1 : 1) * (4.4 + rnd() * 2.2);
      const hr = isOil ? 1.35 : 1.75;
      const haz = { z: hz, x: hx, r: hr, kind: hkind };
      this.hazards.push(haz);
      const hs = t.seg(hz);
      for (let k = Math.max(0, hs - 1); k <= Math.min(t.N - 1, hs + 1); k++) {
        (this.hazardsBySeg[k] ||= []).push(haz);
      }
      placements[Math.min(this.nChunks - 1, Math.floor(hs / CH))].push({
        type: hkind,
        z: hz,
        x: hx,
        y: 0.015,
        rot: rnd() * 6.28,
        sx: hr,
        sy: 1,
        sz: hr,
      });
    }

    // destructible roadside / work-zone props (cones, barrels, crates)
    const propKinds = def.id === 'city' ? ['cone', 'barrel', 'cone'] : ['cone', 'barrel', 'crate'];
    const propClusters = Math.max(5, Math.round(t.length / 650));
    for (let i = 0; i < propClusters; i++) {
      const cz = 200 + ((t.length - 360) * (i + rnd() * 0.85)) / propClusters;
      const side = rnd() < 0.5 ? -1 : 1;
      const baseX = side * (6.3 + rnd() * 2.6);
      const pkind = propKinds[Math.floor(rnd() * propKinds.length)];
      const count = pkind === 'cone' ? 2 + Math.floor(rnd() * 2) : 1 + (rnd() < 0.4 ? 1 : 0);
      for (let c = 0; c < count; c++) {
        const pz = cz + c * 3.5;
        const px = clamp(baseX + (rnd() - 0.5) * 0.8, -SHOULDER + 0.4, SHOULDER - 0.4);
        const py = this.groundOffset(pz, px);
        const id = this.destructibles.length;
        const ps = t.seg(pz);
        const placement = {
          id,
          type: pkind,
          z: pz,
          x: px,
          y: py,
          rot: rnd() * 6.28,
          sx: 1,
          sy: 1,
          sz: 1,
          hit: false,
        };
        const prop = { id, kind: pkind, z: pz, x: px, r: DESTRUCTIBLE[pkind].r, hit: false, placement };
        this.destructibles.push(prop);
        for (let k = Math.max(0, ps - 1); k <= Math.min(t.N - 1, ps + 1); k++) {
          (this.destructiblesBySeg[k] ||= []).push(prop);
        }
        placements[Math.min(this.nChunks - 1, Math.floor(ps / CH))].push(placement);
      }
    }
  }

  // solid object hit by a rider at (z, x) with half-width r and height above ground airH, or null
  hitSolid(z, x, r = 0.35, airH = 0) {
    const s = this.track.seg(z);
    const sMin = Math.max(0, s - 1);
    const sMax = Math.min(this.track.N - 1, s + 1);
    for (let k = sMin; k <= sMax; k++) {
      const list = this.solids[k];
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (airH >= o.h) continue;
        if (Math.abs(o.z - z) < o.r + 0.6 && Math.abs(o.x - x) < o.r + r) return o;
      }
    }
    return null;
  }

  rampAt(z, x) {
    const list = this.rampsBySeg[this.track.seg(z)];
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (Math.abs(x - r.x) < r.wid * 0.5 + 0.25 && z >= r.z - r.len * 0.5 && z <= r.z + r.len * 0.5) return r;
    }
    return null;
  }

  hazardAt(z, x) {
    const list = this.hazardsBySeg[this.track.seg(z)];
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      const h = list[i];
      if (Math.abs(z - h.z) < h.r + 0.5 && Math.abs(x - h.x) < h.r + 0.35) return h;
    }
    return null;
  }

  destructibleAt(z, x, hitSet) {
    const list = this.destructiblesBySeg[this.track.seg(z)];
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (hitSet && hitSet.has(p.id)) continue;
      if (Math.abs(z - p.z) < p.r + 0.65 && Math.abs(x - p.x) < p.r + 0.4) return p;
    }
    return null;
  }
}

export function groundY(track, layout, z, x) {
  return layout ? layout.groundY(z, x) : track.heightAt(z);
}
