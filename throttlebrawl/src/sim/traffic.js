// Civilian traffic as a pure function of race time: every lane runs at one speed, so cars never meet
// each other, and every machine in an online race sees the same cars without sending a byte.
// Cars keep their lane and do not brake for anybody. That is your problem.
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

export class TrafficSim {
  // perKm: cars per km of road, both directions together
  constructor(track, seed, perKm) {
    const rnd = mulberry32(seed);
    this.zmin = -200;
    this.zmax = track.end + 200;
    this.period = this.zmax - this.zmin;
    this.cars = [];
    for (const lane of LANES) {
      const v = lane.v * (0.92 + rnd() * 0.16);
      const n = Math.max(2, Math.round((perKm * this.period * lane.share) / 1000));
      const gap = this.period / n;
      for (let k = 0; k < n; k++) {
        const z0 = this.zmin + (k + 0.15 + rnd() * 0.5) * gap;
        // nothing parked on the starting grid
        if (z0 < 170 && z0 > -60) continue;
        let type = KINDS[Math.floor(rnd() * KINDS.length)];
        if (type === 'truck' && !lane.trucks) type = 'sedan';
        const size = CAR_TYPES[type];
        this.cars.push({
          id: this.cars.length,
          type,
          paint: Math.floor(rnd() * 8),
          len: size.len,
          wid: size.wid,
          z0,
          x: lane.x + (rnd() - 0.5) * 0.3,
          v,
          z: z0,
          honk: 0,
        });
      }
    }
  }

  update(time, dt = 0) {
    const P = this.period,
      zmin = this.zmin;
    for (const c of this.cars) {
      const u = (c.z0 - zmin + c.v * time) % P;
      c.z = zmin + (u < 0 ? u + P : u);
      if (c.honk > 0) c.honk -= dt;
    }
  }
}
