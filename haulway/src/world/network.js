// Road network: turns the map data into smooth roads (sampled every 3 m), lanes for traffic,
// roundabout paths, and answers "which road am I on" and "how do I get there".
import * as THREE from 'three';
import { NODES, LINKS, ROAD, RING_R, SPUR_LEN, YARD_W, YARD_D, CITY_ZONE, CITY_LIMIT } from './mapdata.js';
import { mulberry32, SpatialHash, clamp, TAU, wrapAngle } from '../util.js';

const STEP = 3; // metres between road samples
const MAX_GRADE = 0.065; // steepest road slope
export const ROAD_LIFT = 0.12; // road surface above its profile line (keeps it clear of the terrain)

export class Network {
  constructor(baseHeight) {
    this.base = baseHeight;
    this.nodes = NODES.map((n) => ({ ...n, kind: 'ring', R: RING_R, y: baseHeight(n.x, n.z), mouths: [], adj: [] }));
    this.edges = [];
    this.hash = new SpatialHash(40);
    this.laneCache = new Map();
    this.transCache = new Map();
    for (const [a, b, kind] of LINKS) this.addEdge(a, b, kind);
    this.placeMouths();
    for (const e of this.edges) this.buildEdge(e);
    for (const e of this.edges) for (let i = 0; i < e.n; i++) this.hash.insert(e.id * 4096 + i, e.x[i], e.z[i]);
  }

  addEdge(a, b, kind) {
    const e = { id: this.edges.length, a, b, kind, ...ROAD[kind] };
    this.edges.push(e);
    const A = this.nodes[a],
      B = this.nodes[b];
    A.mouths.push({ edge: e, end: 0, angle: Math.atan2(B.z - A.z, B.x - A.x) });
    if (B.kind === 'ring') B.mouths.push({ edge: e, end: 1, angle: Math.atan2(A.z - B.z, A.x - B.x) });
    A.adj.push({ edge: e, to: b });
    B.adj.push({ edge: e, to: a });
    return e;
  }

  // Spread the roads leaving each roundabout so their mouths don't overlap, and fit a yard spur into the widest gap.
  placeMouths() {
    const ringNodes = this.nodes.filter((n) => n.kind === 'ring');
    for (const n of ringNodes) {
      if (n.city) {
        const ms = [...n.mouths].sort((p, q) => p.angle - q.angle);
        let best = -1,
          at = 0;
        for (let i = 0; i < ms.length; i++) {
          const a1 = ms[i].angle,
            a2 = i === ms.length - 1 ? ms[0].angle + TAU : ms[i + 1].angle;
          if (a2 - a1 > best) {
            best = a2 - a1;
            at = a1 + (a2 - a1) / 2;
          }
        }
        n.spurAngle = wrapAngle(at);
      }
      // relax: keep at least 62° between neighbouring mouths (spur included)
      const tmp = n.mouths.map((m) => ({ m, angle: m.angle }));
      if (n.city) tmp.push({ spur: true, angle: n.spurAngle });
      const minGap = (62 * Math.PI) / 180;
      for (let it = 0; it < 300; it++) {
        tmp.sort((p, q) => p.angle - q.angle);
        let moved = false;
        for (let i = 0; i < tmp.length; i++) {
          const p = tmp[i],
            q = tmp[(i + 1) % tmp.length];
          let gap = q.angle - p.angle;
          if (i === tmp.length - 1) gap += TAU;
          if (gap < minGap) {
            const d = (minGap - gap) / 2 + 1e-4;
            p.angle -= d;
            q.angle += d;
            moved = true;
          }
        }
        for (const t of tmp) t.angle = wrapAngle(t.angle);
        if (!moved) break;
      }
      for (const t of tmp) {
        if (t.spur) n.spurAngle = t.angle;
        else t.m.angle = t.angle;
      }
    }
    // yards on spurs
    for (const n of ringNodes) {
      if (!n.city) continue;
      const dx = Math.cos(n.spurAngle),
        dz = Math.sin(n.spurAngle);
      const gx = n.x + dx * (n.R + SPUR_LEN),
        gz = n.z + dz * (n.R + SPUR_LEN);
      const yard = {
        id: this.nodes.length,
        kind: 'yard',
        city: n.id,
        name: n.name,
        x: gx,
        z: gz,
        y: n.y,
        adj: [],
        mouths: [],
        cx: gx + (dx * YARD_D) / 2,
        cz: gz + (dz * YARD_D) / 2,
        ux: dx,
        uz: dz, // depth axis: from the gate into the yard
        vx: -dz,
        vz: dx, // width axis
        hw: YARD_W / 2,
        hd: YARD_D / 2,
      };
      this.nodes.push(yard);
      n.yard = yard;
      const e = this.addEdge(n.id, yard.id, 'spur');
      n.mouths[n.mouths.length - 1].angle = n.spurAngle;
      e.yard = yard;
    }
    for (const n of ringNodes) n.mouths.sort((p, q) => p.angle - q.angle);
  }

  mouthOf(node, edge) {
    return node.mouths.find((m) => m.edge === edge);
  }

  buildEdge(e) {
    const A = this.nodes[e.a],
      B = this.nodes[e.b];
    const mA = this.mouthOf(A, e);
    const dA = [Math.cos(mA.angle), Math.sin(mA.angle)];
    const P = (n, d, r) => new THREE.Vector3(n.x + d[0] * r, 0, n.z + d[1] * r);
    const pts = [];
    if (e.kind === 'spur') {
      pts.push(P(A, dA, A.R - 1.5), P(A, dA, A.R + 30), P(A, dA, A.R + SPUR_LEN - 30), P(A, dA, A.R + SPUR_LEN + 1));
    } else {
      const mB = this.mouthOf(B, e);
      const dB = [Math.cos(mB.angle), Math.sin(mB.angle)];
      const p1 = P(A, dA, A.R + 40),
        p2 = P(B, dB, B.R + 40);
      pts.push(P(A, dA, A.R - 1.5), p1);
      const D = p1.distanceTo(p2);
      const m = Math.max(0, Math.round(D / 420) - 1);
      const rng = mulberry32(e.id * 7919 + 13);
      const px = -(p2.z - p1.z) / D,
        pz = (p2.x - p1.x) / D;
      const amp = Math.min(85, D * 0.05);
      for (let k = 1; k <= m; k++) {
        const t = k / (m + 1),
          off = (rng() * 2 - 1) * amp;
        pts.push(new THREE.Vector3(p1.x + (p2.x - p1.x) * t + px * off, 0, p1.z + (p2.z - p1.z) * t + pz * off));
      }
      pts.push(p2, P(B, dB, B.R - 1.5));
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const approx = pts.reduce((s, p, i) => (i ? s + p.distanceTo(pts[i - 1]) : 0), 0);
    curve.arcLengthDivisions = Math.ceil(approx / 0.75);
    const len = curve.getLength();
    const N = Math.max(2, Math.ceil(len / STEP));
    const sp = curve.getSpacedPoints(N);
    const n = sp.length;
    e.n = n;
    e.x = new Float32Array(n);
    e.z = new Float32Array(n);
    e.y = new Float32Array(n);
    e.tx = new Float32Array(n);
    e.tz = new Float32Array(n);
    e.s = new Float32Array(n);
    e.curv = new Float32Array(n);
    e.lim = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      e.x[i] = sp[i].x;
      e.z[i] = sp[i].z;
    }
    let s = 0;
    for (let i = 0; i < n; i++) {
      if (i) s += Math.hypot(e.x[i] - e.x[i - 1], e.z[i] - e.z[i - 1]);
      e.s[i] = s;
      const i0 = Math.max(0, i - 1),
        i1 = Math.min(n - 1, i + 1);
      const tx = e.x[i1] - e.x[i0],
        tz = e.z[i1] - e.z[i0],
        tl = Math.hypot(tx, tz) || 1;
      e.tx[i] = tx / tl;
      e.tz[i] = tz / tl;
    }
    e.len = s;
    for (let i = 1; i < n - 1; i++) {
      const a1 = Math.atan2(e.tz[i - 1], e.tx[i - 1]),
        a2 = Math.atan2(e.tz[i + 1], e.tx[i + 1]);
      e.curv[i] = Math.abs(wrapAngle(a2 - a1)) / Math.max(0.1, e.s[i + 1] - e.s[i - 1]);
    }
    // heights: follow the terrain, smoothed, flat near the ends, with a maximum grade
    const y = e.y,
      yA = A.y,
      yB = B.y;
    for (let i = 0; i < n; i++) y[i] = this.base(e.x[i], e.z[i]);
    const pin = Math.min(Math.floor(n / 3), 14);
    const tmp = new Float32Array(n);
    for (let pass = 0; pass < 5; pass++) {
      for (let i = 0; i < pin; i++) {
        y[i] = yA;
        y[n - 1 - i] = yB;
      }
      const r = 14;
      for (let i = 0; i < n; i++) {
        let acc = 0,
          c = 0;
        for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) {
          acc += y[k];
          c++;
        }
        tmp[i] = acc / c;
      }
      y.set(tmp);
    }
    for (let i = 0; i < pin; i++) {
      y[i] = yA;
      y[n - 1 - i] = yB;
    }
    for (let i = 1; i < n; i++) {
      const g = MAX_GRADE * (e.s[i] - e.s[i - 1]);
      y[i] = clamp(y[i], y[i - 1] - g, y[i - 1] + g);
    }
    y[n - 1] = yB;
    for (let i = n - 2; i >= 0; i--) {
      const g = MAX_GRADE * (e.s[i + 1] - e.s[i]);
      y[i] = clamp(y[i], y[i + 1] - g, y[i + 1] + g);
    }
    // speed limits
    for (let i = 0; i < n; i++) {
      let lim = e.limit;
      for (const nd of [A, B]) {
        const c = nd.kind === 'yard' ? this.nodes[nd.city] : nd;
        if (c.city && Math.hypot(e.x[i] - c.x, e.z[i] - c.z) < CITY_ZONE) lim = Math.min(lim, CITY_LIMIT);
      }
      e.lim[i] = lim;
    }
  }

  // ---------- queries ----------

  // nearest road centre line within maxD: { edge, i, t, d (signed, + = right of A→B), dist, s, y }
  nearestRoad(x, z, maxD = 40) {
    let edge = null,
      bestI = 0,
      bestT = 0,
      bestD = maxD;
    this.hash.query(x, z, maxD, (key) => {
      const e = this.edges[key >> 12],
        i = key & 4095;
      if (i >= e.n - 1) return;
      const ax = e.x[i],
        az = e.z[i],
        bx = e.x[i + 1],
        bz = e.z[i + 1];
      const sx = bx - ax,
        sz = bz - az,
        l2 = sx * sx + sz * sz;
      const t = clamp(((x - ax) * sx + (z - az) * sz) / l2, 0, 1);
      const dist = Math.hypot(x - ax - sx * t, z - az - sz * t);
      if (dist < bestD) {
        bestD = dist;
        edge = e;
        bestI = i;
        bestT = t;
      }
    });
    if (!edge) return null;
    const e = edge,
      i = bestI,
      t = bestT;
    const sx = e.x[i + 1] - e.x[i],
      sz = e.z[i + 1] - e.z[i];
    const d = ((x - e.x[i] - sx * t) * -sz + (z - e.z[i] - sz * t) * sx) / Math.hypot(sx, sz); // right of (-tz, tx)
    return { edge, i, t, d, dist: bestD, s: e.s[i] + (e.s[i + 1] - e.s[i]) * t, y: e.y[i] + (e.y[i + 1] - e.y[i]) * t };
  }

  ringAt(x, z, pad = 0) {
    for (const n of this.nodes) {
      if (n.kind !== 'ring') continue;
      const dx = x - n.x,
        dz = z - n.z;
      if (dx * dx + dz * dz < (n.R + pad) * (n.R + pad)) return n;
    }
    return null;
  }

  yardAt(x, z, pad = 0) {
    for (const n of this.nodes) {
      if (n.kind !== 'yard') continue;
      const lx = (x - n.cx) * n.vx + (z - n.cz) * n.vz,
        lz = (x - n.cx) * n.ux + (z - n.cz) * n.uz;
      if (Math.abs(lx) < n.hw + pad && Math.abs(lz) < n.hd + pad) return n;
    }
    return null;
  }

  // Surface under a point: { y, kind: 'road'|'ring'|'yard'|null, road, limit }
  surface(x, z) {
    const yard = this.yardAt(x, z, 0.5);
    if (yard) return { y: yard.y + ROAD_LIFT, kind: 'yard', node: yard, limit: 30 };
    const ring = this.ringAt(x, z, 0.5);
    if (ring) return { y: ring.y + ROAD_LIFT, kind: 'ring', node: ring, limit: ring.city ? CITY_LIMIT : 70 };
    const r = this.nearestRoad(x, z, 12);
    if (r && Math.abs(r.d) < r.edge.halfW + 0.6)
      return { y: r.y + ROAD_LIFT, kind: 'road', road: r, limit: r.edge.lim[r.i] };
    return { y: null, kind: null, road: r };
  }

  // ---------- traffic lanes ----------

  // dir: +1 = A→B, -1 = B→A. lane 0 = inner (fast) lane.
  lane(edge, dir, laneIdx) {
    laneIdx = Math.min(laneIdx, edge.lanes.length - 1);
    const key = edge.id * 8 + (dir > 0 ? 0 : 4) + laneIdx;
    let L = this.laneCache.get(key);
    if (L) return L;
    const n = edge.n,
      off = edge.lanes[laneIdx];
    const x = new Float32Array(n),
      y = new Float32Array(n),
      z = new Float32Array(n),
      s = new Float32Array(n),
      vmax = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const i = dir > 0 ? k : n - 1 - k;
      const sgn = dir > 0 ? 1 : -1;
      x[k] = edge.x[i] + -edge.tz[i] * off * sgn;
      z[k] = edge.z[i] + edge.tx[i] * off * sgn;
      y[k] = edge.y[i] + ROAD_LIFT;
      const curveV = Math.sqrt(2.2 / Math.max(edge.curv[i], 1e-5));
      vmax[k] = Math.min(curveV, edge.lim[i] / 3.6);
    }
    for (let k = 1; k < n; k++) s[k] = s[k - 1] + Math.hypot(x[k] - x[k - 1], z[k] - z[k - 1]);
    L = {
      kind: 'lane',
      edge,
      dir,
      laneIdx,
      off,
      x,
      y,
      z,
      s,
      vmax,
      len: s[n - 1],
      n,
      from: dir > 0 ? edge.a : edge.b,
      to: dir > 0 ? edge.b : edge.a,
      cars: [],
    };
    this.laneCache.set(key, L);
    return L;
  }

  // Path around a roundabout from the end of one lane to the start of another (traffic drives anticlockwise on the map).
  transition(node, inLane, outLane) {
    const key =
      node.id +
      ':' +
      inLane.edge.id +
      ':' +
      inLane.dir +
      ':' +
      inLane.laneIdx +
      '>' +
      outLane.edge.id +
      ':' +
      outLane.dir +
      ':' +
      outLane.laneIdx;
    let T = this.transCache.get(key);
    if (T) return T;
    const ex = inLane.x[inLane.n - 1],
      ez = inLane.z[inLane.n - 1];
    const xx = outLane.x[0],
      xz = outLane.z[0];
    const rc = inLane.off > 3 || inLane.edge.lanes.length === 1 ? 19.5 : 14.5;
    const aE = Math.atan2(ez - node.z, ex - node.x),
      aX = Math.atan2(xz - node.z, xx - node.x);
    let sweep = (((aE - aX) % TAU) + TAU) % TAU;
    if (sweep < 0.5) sweep += TAU;
    const pts = [new THREE.Vector3(ex, 0, ez)];
    const a0 = aE - 0.22,
      a1 = aE - sweep + 0.22;
    const steps = Math.max(1, Math.ceil((a0 - a1) / 0.15));
    for (let k = 0; k <= steps; k++) {
      const a = a0 + (a1 - a0) * (k / steps);
      pts.push(new THREE.Vector3(node.x + Math.cos(a) * rc, 0, node.z + Math.sin(a) * rc));
    }
    pts.push(new THREE.Vector3(xx, 0, xz));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    curve.arcLengthDivisions = 400;
    const len = curve.getLength();
    const N = Math.max(4, Math.ceil(len / 2));
    const sp = curve.getSpacedPoints(N);
    const n = sp.length;
    const x = new Float32Array(n),
      y = new Float32Array(n),
      z = new Float32Array(n),
      s = new Float32Array(n),
      vmax = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      x[k] = sp[k].x;
      z[k] = sp[k].z;
      y[k] = node.y + ROAD_LIFT;
      if (k) s[k] = s[k - 1] + Math.hypot(x[k] - x[k - 1], z[k] - z[k - 1]);
      vmax[k] = Math.min(Math.sqrt(2.4 * rc), 30 / 3.6 + 2);
    }
    T = { kind: 'trans', node, x, y, z, s, vmax, len: s[n - 1], n, to: outLane.to, cars: [] };
    this.transCache.set(key, T);
    return T;
  }

  // ---------- routing ----------

  // Dijkstra from a set of start costs to a target node. Spurs are only used to reach or leave a yard.
  shortest(starts, target) {
    const dist = new Map(),
      prev = new Map(),
      done = new Set();
    for (const [id, c] of starts) dist.set(id, c);
    while (true) {
      let u = -1,
        du = Infinity;
      for (const [id, d] of dist)
        if (!done.has(id) && d < du) {
          du = d;
          u = id;
        }
      if (u < 0) return null;
      if (u === target) break;
      done.add(u);
      const U = this.nodes[u];
      for (const { edge, to } of U.adj) {
        const T = this.nodes[to];
        if (T.kind === 'yard' && to !== target) continue;
        const nd = du + edge.len + (T.kind === 'ring' ? 40 : 0);
        if (nd < (dist.get(to) ?? Infinity)) {
          dist.set(to, nd);
          prev.set(to, { from: u, edge });
        }
      }
    }
    const nodes = [target],
      edges = [];
    let c = target;
    while (prev.has(c)) {
      const p = prev.get(c);
      edges.unshift(p.edge);
      nodes.unshift(p.from);
      c = p.from;
    }
    return { nodes, edges, cost: dist.get(target) };
  }

  // Route from a position/heading to a node. Returns { nodes, edges, cost, start } where start describes the current road.
  route(x, z, heading, target) {
    const fx = Math.sin(heading),
      fz = Math.cos(heading);
    const yard = this.yardAt(x, z, 2);
    if (yard) return this.withStart(this.shortest([[yard.id, 0]], target), { node: yard });
    const ring = this.ringAt(x, z, 2);
    if (ring) return this.withStart(this.shortest([[ring.id, 0]], target), { node: ring });
    const r = this.nearestRoad(x, z, 60) || this.nearestRoad(x, z, 600);
    if (!r) return null;
    const e = r.edge;
    const along = fx * e.tx[r.i] + fz * e.tz[r.i]; // >0: facing towards B
    const uturn = e.kind === 'highway' ? 900 : 300;
    const starts = [
      [e.a, r.s + (along > 0.2 ? uturn : 0)],
      [e.b, e.len - r.s + (along < -0.2 ? uturn : 0)],
    ];
    if (this.nodes[e.a].kind === 'yard' && e.a !== target) starts.shift();
    if (this.nodes[e.b].kind === 'yard' && e.b !== target) starts.pop();
    const res = this.shortest(starts, target);
    if (!res) return null;
    // the first node of the result is the end of the current road we head for
    return this.withStart(res, { edge: e, s: r.s, toward: res.nodes[0] });
  }
  withStart(res, start) {
    if (res) res.start = start;
    return res;
  }

  // Which exit of a roundabout leads to outEdge when arriving on inEdge (1 = first exit).
  exitNumber(node, inEdge, outEdge) {
    const mi = this.mouthOf(node, inEdge),
      mo = this.mouthOf(node, outEdge);
    if (!mi || !mo) return null;
    const others = node.mouths
      .filter((m) => m !== mi)
      .map((m) => ({ m, d: (((mi.angle - m.angle) % TAU) + TAU) % TAU }));
    others.sort((p, q) => p.d - q.d);
    if (mo === mi) return { num: others.length + 1, count: others.length + 1, turn: TAU * 0.92, uturn: true };
    const idx = others.findIndex((o) => o.m === mo);
    const turn = (((mi.angle - mo.angle) % TAU) + TAU) % TAU; // ~π/2 right, ~π straight, ~3π/2 left
    return { num: idx + 1, count: others.length, turn };
  }

  // point on an edge at distance s (centre line)
  pointAt(e, s) {
    s = clamp(s, 0, e.len);
    let lo = 0,
      hi = e.n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (e.s[m] <= s) lo = m;
      else hi = m;
    }
    const t = (s - e.s[lo]) / Math.max(1e-6, e.s[hi] - e.s[lo]);
    return {
      x: e.x[lo] + (e.x[hi] - e.x[lo]) * t,
      z: e.z[lo] + (e.z[hi] - e.z[lo]) * t,
      y: e.y[lo] + (e.y[hi] - e.y[lo]) * t,
      i: lo,
      tx: e.tx[lo],
      tz: e.tz[lo],
    };
  }

  cityOf(node) {
    return node.kind === 'yard' ? this.nodes[node.city] : node;
  }
}
