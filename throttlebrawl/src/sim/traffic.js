// Civilian traffic as a pure function of race time: every lane runs at one speed, so cars never meet
// each other, and every machine in an online race sees the same cars without sending a byte.
// Per-lane sorted indices give O(log N) / O(1) spatial queries with zero allocations.
import { CAR_TYPES } from './data.js';
import { mulberry32 } from './util.js';

// x = lane centre, v = m/s along the track (negative = oncoming), share of the cars, trucks allowed
const LANES = [
  { x: 5.2, v: 17, share: 0.3, trucks: true },
  { x: 1.9, v: 24, share: 0.2, trucks: false },
  { x: -1.9, v: -25, share: 0.25, trucks: false },
  { x: -5.2, v: -18, share: 0.25, trucks: true },
];
const KINDS = ['sedan', 'sedan', 'sedan', 'van', 'pickup', 'truck'];

function firstGe(cars, lo, hi, targetZ) {
  let l = lo,
    r = hi;
  while (l <= r) {
    const m = (l + r) >>> 1;
    if (cars[m].z < targetZ) l = m + 1;
    else r = m - 1;
  }
  return l;
}

export class TrafficSim {
  // perKm: cars per km of road, both directions together
  constructor(track, seed, perKm) {
    const rnd = mulberry32(seed);
    const biome = track.def.id;
    this.zmin = -200;
    this.zmax = track.end + 200;
    this.period = this.zmax - this.zmin;
    this.cars = [];
    this.lanes = [];
    for (const lane of LANES) {
      const v = lane.v * (0.92 + rnd() * 0.16);
      const n = Math.max(2, Math.round((perKm * this.period * lane.share) / 1000));
      const gap = this.period / n;
      const laneCars = [];
      for (let k = 0; k < n; k++) {
        const z0 = this.zmin + (k + 0.15 + rnd() * 0.5) * gap;
        // nothing parked on the starting grid
        if (z0 < 170 && z0 > -60) continue;
        let type = KINDS[Math.floor(rnd() * KINDS.length)];
        if (type === 'truck' && !lane.trucks) type = 'sedan';
        let variant = null;
        if (type === 'sedan') {
          if (biome === 'city' && rnd() < 0.38) variant = 'taxi';
          else if (rnd() < 0.25) variant = 'sports';
        } else if (type === 'truck') {
          if (biome === 'timber' && rnd() < 0.6) variant = 'log';
          else if (rnd() < 0.28) variant = 'bus';
        }
        const size = CAR_TYPES[type];
        const car = {
          id: this.cars.length,
          type,
          variant,
          paint: Math.floor(rnd() * 8),
          len: size.len,
          wid: size.wid,
          z0,
          x: lane.x + (rnd() - 0.5) * 0.3,
          v,
          z: z0,
          honk: 0,
          braking: false,
        };
        this.cars.push(car);
        laneCars.push(car);
      }
      this.lanes.push({ x: lane.x, v, cars: laneCars, pivot: 0 });
    }
  }

  update(time, dt = 0, trackHonk = true) {
    const P = this.period,
      zmin = this.zmin;
    const lanes = this.lanes;
    for (let li = 0; li < lanes.length; li++) {
      const lane = lanes[li];
      const lc = lane.cars;
      const len = lc.length;
      if (!len) continue;
      const shift = lane.v * time;
      let prev = -Infinity;
      let pivot = 0;
      for (let i = 0; i < len; i++) {
        const c = lc[i];
        const u = (c.z0 - zmin + shift) % P;
        const cz = zmin + (u < 0 ? u + P : u);
        c.z = cz;
        c.braking = false;
        if (trackHonk && c.honk > 0) c.honk -= dt;
        if (cz < prev) pivot = i;
        prev = cz;
      }
      lane.pivot = pivot;
    }
  }

  // Zero-allocation iteration over all cars with z in [zMin, zMax].
  // Callback returns truthy to early-exit.
  forEachNear(zMin, zMax, fn) {
    const lanes = this.lanes;
    for (let li = 0; li < lanes.length; li++) {
      const lane = lanes[li];
      const lc = lane.cars;
      const len = lc.length;
      if (!len) continue;
      const p = lane.pivot;
      // segment A: [p .. len - 1]
      if (p < len && lc[len - 1].z >= zMin && lc[p].z <= zMax) {
        let i = firstGe(lc, p, len - 1, zMin);
        while (i < len && lc[i].z <= zMax) {
          if (fn(lc[i])) return true;
          i++;
        }
      }
      // segment B: [0 .. p - 1]
      if (p > 0 && lc[p - 1].z >= zMin && lc[0].z <= zMax) {
        let i = firstGe(lc, 0, p - 1, zMin);
        while (i < p && lc[i].z <= zMax) {
          if (fn(lc[i])) return true;
          i++;
        }
      }
    }
    return false;
  }
}
