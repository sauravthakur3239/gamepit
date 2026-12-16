// The road as a list of 5 m segments: curvature, height and the world position of each one.
// Everything on the road lives in track coordinates (z = metres along the road, x = metres right of centre),
// and is turned into world space only for drawing.
import { SEG } from './data.js';
import { mulberry32, clamp, smoothstep, lerp } from './util.js';

const RUNOFF = 260; // segments after the finish line

export class Track {
  constructor(def, level) {
    this.def = def;
    this.level = level;
    this.length = Math.round((def.baseLen + (level - 1) * 1400) / 100) * 100;
    const N = (this.N = Math.ceil(this.length / SEG) + RUNOFF);
    const rnd = mulberry32(def.seed * 7919 + level * 104729);

    // curvature (1/m, positive = right-hand bend)
    const curve = (this.curve = new Float32Array(N + 1));
    const twist = def.twist * (0.85 + level * 0.06);
    let heading = 0;
    let i = 60; // start straight
    const finishSeg = Math.floor(this.length / SEG);
    while (i < N) {
      const straight = rnd() < def.straight;
      let k = 0;
      let len = 15 + Math.floor(rnd() * 55);
      if (!straight) {
        k = twist * (0.3 + 0.7 * rnd());
        // keep the road heading roughly forward so it never folds back over itself
        let dir = rnd() < 0.5 ? -1 : 1;
        if (heading > 0.35) dir = 1;
        else if (heading < -0.35) dir = -1;
        k *= dir;
        len = Math.min(len, Math.floor(0.6 / (Math.abs(k) * SEG * 0.7)) + 8);
      }
      for (let j = 0; j < len && i + j <= N; j++) {
        const e = Math.min(1, j / (len * 0.3), (len - j) / (len * 0.3));
        const s = i + j;
        // straight run into and past the finish line
        const calm = smoothstep(20, 45, Math.abs(s - finishSeg));
        curve[s] = k * smoothstep(0, 1, e) * calm;
        heading -= curve[s] * SEG;
      }
      i += len;
    }

    // height: smooth hills between random control points, plus short humps that throw you in the air
    const y = (this.y = new Float32Array(N + 1));
    const pts = [];
    for (let s = 0; s <= N + 120; s += 40 + Math.floor(rnd() * 60)) pts.push([s, (rnd() * 2 - 1) * def.hills * 0.5]);
    pts[0][1] = 0;
    let p = 0;
    for (let s = 0; s <= N; s++) {
      while (pts[p + 1][0] < s) p++;
      const [s0, h0] = pts[p],
        [s1, h1] = pts[p + 1];
      const t = (s - s0) / (s1 - s0);
      y[s] = lerp(h0, h1, (1 - Math.cos(t * Math.PI)) / 2) * smoothstep(0, 80, s);
    }
    const bumps = Math.round(def.bumps * (this.length / 1000) * (0.8 + level * 0.1));
    this.bumps = [];
    for (let b = 0; b < bumps; b++) {
      const c = 120 + Math.floor(rnd() * (finishSeg - 200));
      const L = 7 + Math.floor(rnd() * 4);
      const h = 2.2 + rnd() * 2;
      this.bumps.push(c);
      for (let s = 0; s <= L; s++) y[c + s] += h * 0.5 * (1 - Math.cos((2 * Math.PI * s) / L));
    }
    this.minY = Infinity;
    for (let s = 0; s <= N; s++) this.minY = Math.min(this.minY, y[s]);
    // node slopes for smooth linear slopeAt(z) interpolation (no 5 m pitch snapping)
    const slope = (this.slope = new Float32Array(N + 1));
    for (let s = 0; s <= N; s++) {
      const a = Math.max(0, s - 1),
        b = Math.min(N, s + 1);
      slope[s] = (y[b] - y[a]) / ((b - a) * SEG);
    }

    // centre line in world space
    const px = (this.px = new Float32Array(N + 1));
    const pz = (this.pz = new Float32Array(N + 1));
    const yaw = (this.yaw = new Float32Array(N + 1));
    for (let s = 0; s < N; s++) {
      const ym = yaw[s] - curve[s] * SEG * 0.5;
      yaw[s + 1] = yaw[s] - curve[s] * SEG;
      px[s + 1] = px[s] + Math.sin(ym) * SEG;
      pz[s + 1] = pz[s] + Math.cos(ym) * SEG;
    }
    this.end = N * SEG - 1;
  }

  seg(z) {
    return clamp(Math.floor(z / SEG), 0, this.N - 1);
  }
  heightAt(z) {
    const f = clamp(z / SEG, 0, this.N - 0.001);
    const i = f | 0;
    return lerp(this.y[i], this.y[i + 1], f - i);
  }
  slopeAt(z) {
    const f = clamp(z / SEG, 0, this.N - 0.001);
    const i = f | 0;
    return lerp(this.slope[i], this.slope[i + 1], f - i);
  }
  curveAt(z) {
    const f = clamp(z / SEG, 0, this.N - 0.001);
    const i = f | 0;
    return lerp(this.curve[i], this.curve[i + 1], f - i);
  }
  sampleAt(z, out) {
    const f = clamp(z / SEG, 0, this.N - 0.001);
    const i = f | 0;
    const t = f - i;
    out.y = lerp(this.y[i], this.y[i + 1], t);
    out.slope = lerp(this.slope[i], this.slope[i + 1], t);
    out.curve = lerp(this.curve[i], this.curve[i + 1], t);
    return out;
  }
  yawAt(z) {
    const f = clamp(z / SEG, 0, this.N - 0.001);
    const i = f | 0;
    return lerp(this.yaw[i], this.yaw[i + 1], f - i);
  }
  // sharpest bend in the next `dist` metres
  maxCurve(z, dist) {
    let m = 0;
    const a = this.seg(z),
      b = Math.min(this.N - 1, a + Math.ceil(dist / SEG));
    for (let i = a; i <= b; i += 2) m = Math.max(m, Math.abs(this.curve[i]));
    return m;
  }
  // sharpest upcoming bend with signed curvature and distance ahead (for HUD alerts)
  turnAhead(z, lookDist = 95) {
    const a = this.seg(z),
      b = Math.min(this.N - 1, a + Math.ceil(lookDist / SEG));
    let bestC = 0,
      bestAbs = 0,
      bestI = b;
    for (let i = a; i <= b; i++) {
      const ac = Math.abs(this.curve[i]);
      if (ac > bestAbs) {
        bestAbs = ac;
        bestC = this.curve[i];
        bestI = i;
      }
    }
    return { curve: bestC, dist: Math.max(0, bestI * SEG - z) };
  }
  // world position of track point (z, x) lifted h metres, written into v (a THREE.Vector3)
  toWorld(z, x, h, v) {
    const f = clamp(z / SEG, 0, this.N - 0.001);
    const i = f | 0,
      t = f - i;
    const yw = lerp(this.yaw[i], this.yaw[i + 1], t);
    const cx = lerp(this.px[i], this.px[i + 1], t),
      cz = lerp(this.pz[i], this.pz[i + 1], t);
    v.x = cx - Math.cos(yw) * x;
    v.z = cz + Math.sin(yw) * x;
    v.y = lerp(this.y[i], this.y[i + 1], t) + h;
    return v;
  }
}
