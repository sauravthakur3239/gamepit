// AI traffic: cars, vans and box trucks that follow lanes, go round roundabouts, keep their distance
// (intelligent driver model) and brake for the player. Spawned around the player only.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { boxHit } from './world/scenery.js';
import { clamp, TAU } from './util.js';

const TYPES = {
  car: {
    L: 4.4,
    W: 1.8,
    a: 1.7,
    speed: 1,
    max: 40,
    colors: [
      '#b8262e',
      '#1f4b8f',
      '#e9e9e6',
      '#2b2d31',
      '#8b9097',
      '#3d6b3a',
      '#c9a227',
      '#6e2b5a',
      '#d06a26',
      '#9fb6c9',
    ],
  },
  van: { L: 5.3, W: 2.0, a: 1.3, speed: 0.95, max: 12, colors: ['#f2f2f0', '#e3e5e8', '#c7cdd4', '#2f5d8c', '#c33'] },
  truck: { L: 9.2, W: 2.5, a: 0.8, speed: 0.86, max: 10, colors: ['#f3f3ef', '#e9e2d0', '#dce6ee', '#f0e6c8'] },
};

function vc(g, hex) {
  g = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(hex),
    n = g.attributes.position.count,
    a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a[i * 3] = c.r;
    a[i * 3 + 1] = c.g;
    a[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}
const B = (w, h, l, x, y, z, hex) => vc(new THREE.BoxGeometry(w, h, l).translate(x, y, z), hex);
// extrude a 2D side profile (z, y) along vehicle width x for realistic sloped windshields & curves
function profile(pts, width, hex, bevel = 0.06) {
  const sh = new THREE.Shape();
  sh.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
  sh.closePath();
  const depth = Math.max(0.05, width - bevel * 2);
  const g = new THREE.ExtrudeGeometry(sh, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 4,
  });
  // Extrude builds along +Z with shape (X, Y). Map shape X -> vehicle Z, extrude Z -> vehicle X.
  g.translate(0, 0, -depth / 2);
  g.rotateY(-Math.PI / 2);
  return vc(g, hex);
}
function wheels(track, zs, r = 0.34, w = 0.24) {
  const out = [];
  for (const z of zs)
    for (const s of [1, -1]) {
      out.push(vc(new THREE.CylinderGeometry(r, r, w, 14).rotateZ(Math.PI / 2).translate(s * track, r, z), '#151618'));
      out.push(
        vc(
          new THREE.CylinderGeometry(r * 0.62, r * 0.62, w + 0.025, 10).rotateZ(Math.PI / 2).translate(s * track, r, z),
          '#aeb4bc',
        ),
      );
      out.push(
        vc(
          new THREE.CylinderGeometry(r * 0.22, r * 0.22, w + 0.04, 8).rotateZ(Math.PI / 2).translate(s * track, r, z),
          '#3a3f46',
        ),
      );
    }
  return out;
}
const GLASS = '#192633';
const TRIM = '#22262b';
const CHROME = '#cdd3da';

function bodyGeometry(type) {
  if (type === 'car')
    return mergeGeometries([
      // sculpted sedan/fastback body silhouette
      profile(
        [
          [-2.08, 0.32],
          [2.04, 0.32],
          [2.16, 0.56],
          [2.06, 0.84],
          [1.06, 0.94],
          [0.34, 1.4],
          [-0.9, 1.4],
          [-1.56, 0.96],
          [-2.14, 0.86],
          [-2.16, 0.44],
        ],
        1.78,
        '#ffffff',
        0.07,
      ),
      // dark tinted greenhouse inset slightly inside roof/pillars for realistic glass band
      profile(
        [
          [0.98, 0.94],
          [0.32, 1.36],
          [-0.86, 1.36],
          [-1.46, 0.96],
        ],
        1.82,
        GLASS,
        0.02,
      ),
      // bumpers, lower sill skirt, grille & side mirrors
      B(1.86, 0.2, 0.26, 0, 0.4, 2.13, TRIM),
      B(1.86, 0.22, 0.24, 0, 0.42, -2.12, TRIM),
      B(1.84, 0.14, 3.2, 0, 0.3, 0, TRIM),
      B(1.06, 0.22, 0.08, 0, 0.62, 2.18, TRIM),
      B(1.02, 0.04, 0.04, 0, 0.68, 2.22, CHROME),
      B(0.24, 0.11, 0.16, 0.97, 0.98, 0.72, '#ffffff'),
      B(0.24, 0.11, 0.16, -0.97, 0.98, 0.72, '#ffffff'),
      // dark wheel-well arches
      B(0.18, 0.42, 0.88, 0.86, 0.46, 1.34, '#111214'),
      B(0.18, 0.42, 0.88, -0.86, 0.46, 1.34, '#111214'),
      B(0.18, 0.42, 0.88, 0.86, 0.46, -1.34, '#111214'),
      B(0.18, 0.42, 0.88, -0.86, 0.46, -1.34, '#111214'),
      ...wheels(0.82, [1.34, -1.34], 0.34, 0.24),
    ]);
  if (type === 'van')
    return mergeGeometries([
      profile(
        [
          [-2.58, 0.4],
          [2.5, 0.4],
          [2.6, 0.72],
          [2.46, 1.18],
          [1.88, 1.36],
          [1.18, 2.14],
          [-2.42, 2.16],
          [-2.6, 1.98],
          [-2.62, 0.56],
        ],
        1.98,
        '#ffffff',
        0.07,
      ),
      // angled front windshield + front door windows
      profile(
        [
          [1.86, 1.35],
          [1.22, 2.02],
          [0.72, 2.02],
          [0.72, 1.35],
        ],
        2.02,
        GLASS,
        0.02,
      ),
      // bumpers, lower cladding, grille & mirrors
      B(2.04, 0.28, 0.28, 0, 0.46, 2.58, TRIM),
      B(2.04, 0.26, 0.26, 0, 0.46, -2.56, TRIM),
      B(2.04, 0.2, 4.4, 0, 0.42, -0.05, TRIM),
      B(1.24, 0.38, 0.08, 0, 0.88, 2.6, TRIM),
      B(1.18, 0.05, 0.04, 0, 0.96, 2.64, CHROME),
      B(0.24, 0.32, 0.14, 1.1, 1.56, 1.48, TRIM),
      B(0.24, 0.32, 0.14, -1.1, 1.56, 1.48, TRIM),
      ...wheels(0.92, [1.74, -1.68], 0.36, 0.26),
    ]);
  return mergeGeometries([
    // contoured box-truck cab with roof deflector fairing
    profile(
      [
        [2.52, 0.85],
        [4.52, 0.85],
        [4.58, 1.65],
        [4.46, 2.86],
        [3.88, 3.0],
        [2.52, 3.0],
      ],
      2.38,
      '#ffffff',
      0.06,
    ),
    // wind fairing blending cab into cargo box
    profile(
      [
        [2.52, 2.98],
        [3.82, 2.98],
        [2.82, 3.58],
        [2.52, 3.58],
      ],
      2.32,
      '#ffffff',
      0.03,
    ),
    B(2.26, 0.86, 0.12, 0, 2.34, 4.54, GLASS),
    B(0.08, 0.68, 1.1, 1.21, 2.34, 3.85, GLASS),
    B(0.08, 0.68, 1.1, -1.21, 2.34, 3.85, GLASS),
    B(1.62, 0.66, 0.08, 0, 1.38, 4.58, TRIM),
    B(1.52, 0.06, 0.04, 0, 1.52, 4.62, CHROME),
    B(1.52, 0.06, 0.04, 0, 1.3, 4.62, CHROME),
    B(2.44, 0.36, 0.26, 0, 0.84, 4.54, TRIM),
    B(0.24, 0.44, 0.18, 1.36, 2.3, 4.3, TRIM),
    B(0.24, 0.44, 0.18, -1.36, 2.3, 4.3, TRIM),
    // cargo box with edge trim & chassis rails
    B(2.5, 2.86, 6.72, 0, 2.24, -1.04, '#f2f2ef'),
    B(2.54, 0.12, 6.74, 0, 0.88, -1.04, TRIM),
    B(2.54, 0.08, 6.74, 0, 3.66, -1.04, '#d8dce2'),
    B(1.06, 0.32, 8.6, 0, 0.78, -0.05, '#1d2024'),
    B(0.5, 0.4, 1.3, 0.85, 0.84, 1.1, '#9aa1a9'), // fuel tank
    B(2.38, 0.16, 0.14, 0, 0.72, -4.46, TRIM), // rear underrun bumper
    B(0.08, 0.12, 3.8, 1.16, 0.84, 0.1, '#c8cdd4'), // side guards
    B(0.08, 0.12, 3.8, -1.16, 0.84, 0.1, '#c8cdd4'),
    ...wheels(1.0, [3.4, -2.15, -3.35], 0.48, 0.34),
  ]);
}
function headLightGeometry(type) {
  const t = TYPES[type],
    f = t.L / 2 + 0.02,
    x = t.W / 2 - 0.3;
  const hy = type === 'truck' ? 1.05 : type === 'van' ? 0.92 : 0.68;
  return mergeGeometries([B(0.4, 0.14, 0.06, x, hy, f, '#fff6dd'), B(0.4, 0.14, 0.06, -x, hy, f, '#fff6dd')]);
}
function tailLightGeometry(type) {
  const t = TYPES[type],
    r = -t.L / 2 - 0.02,
    x = t.W / 2 - 0.3;
  const ty = type === 'truck' ? 0.92 : type === 'van' ? 0.96 : 0.76;
  const parts = [B(0.36, 0.15, 0.06, x, ty, r, '#ff2015'), B(0.36, 0.15, 0.06, -x, ty, r, '#ff2015')];
  if (type === 'car') parts.push(B(0.56, 0.05, 0.05, 0, 0.94, r + 0.56, '#ff2a1e')); // high center brake bar
  return mergeGeometries(parts);
}

export class Traffic {
  constructor(scene, net, quality) {
    this.net = net;
    this.cars = [];
    this.target = [14, 24, 34][quality];
    this.spawnTimer = 0;
    this.meshes = {};
    const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.28 });
    this.lightMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    for (const type in TYPES) {
      const body = new THREE.InstancedMesh(bodyGeometry(type), bodyMat, TYPES[type].max);
      const heads = new THREE.InstancedMesh(headLightGeometry(type), this.lightMat, TYPES[type].max);
      const tails = new THREE.InstancedMesh(tailLightGeometry(type), this.lightMat, TYPES[type].max);
      body.castShadow = true;
      body.count = heads.count = tails.count = 0;
      body.frustumCulled = heads.frustumCulled = tails.frustumCulled = false;
      scene.add(body, heads, tails);
      this.meshes[type] = { body, heads, tails };
    }
    this.edgesByLen = net.edges.filter((e) => e.kind !== 'spur');
    this.totalLen = this.edgesByLen.reduce((s, e) => s + e.len, 0);
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.eul = new THREE.Euler(0, 0, 0, 'YXZ');
    this.p = new THREE.Vector3();
    this.one = new THREE.Vector3(1, 1, 1);
    this.col = new THREE.Color();
    this.at = {}; // scratch point
  }

  clear() {
    for (const c of this.cars) this.unlink(c);
    this.cars = [];
  }

  randomEdge() {
    let r = Math.random() * this.totalLen;
    for (const e of this.edgesByLen) {
      if ((r -= e.len) <= 0) return e;
    }
    return this.edgesByLen[0];
  }

  // `seen(x, z, d)`: would the player watch a car appear there?
  spawn(px, pz, minD, maxD, seen) {
    for (let attempt = 0; attempt < 24; attempt++) {
      const e = this.randomEdge();
      const i = Math.floor(Math.random() * e.n);
      const d = Math.hypot(e.x[i] - px, e.z[i] - pz);
      if (d < minD || d > maxD || (seen && seen(e.x[i] - px, e.z[i] - pz, d))) continue;
      const dir = Math.random() < 0.5 ? 1 : -1;
      const laneIdx = Math.floor(Math.random() * e.lanes.length);
      const lane = this.net.lane(e, dir, laneIdx);
      const s = dir > 0 ? e.s[i] : e.len - e.s[i];
      if (s < 30 || s > lane.len - 30) continue;
      if (lane.cars.some((c) => Math.abs(c.s - s) < 40)) continue;
      const r = Math.random();
      const type =
        laneIdx === 0 && e.lanes.length > 1 ? (r < 0.85 ? 'car' : 'van') : r < 0.62 ? 'car' : r < 0.8 ? 'van' : 'truck';
      const T = TYPES[type];
      if (this.cars.filter((c) => c.type === type).length >= T.max) continue;
      const car = {
        type,
        T,
        path: lane,
        s,
        v: 0,
        lane: laneIdx,
        queue: [],
        factor: T.speed * (0.88 + Math.random() * 0.2),
        color: new THREE.Color(T.colors[Math.floor(Math.random() * T.colors.length)]),
        crashed: 0,
        x: 0,
        y: 0,
        z: 0,
        heading: 0,
      };
      car.v = Math.min(lane.vmax[Math.min(lane.n - 1, Math.round(s / 3))], 22) * car.factor;
      lane.cars.push(car);
      this.plan(car);
      this.cars.push(car);
      this.place(car);
      return car;
    }
    return null;
  }

  // choose where to go after the current lane: a roundabout transition, then the next lane
  plan(car) {
    if (car.queue.length || car.path.kind !== 'lane') return;
    const node = this.net.nodes[car.path.to];
    const options = node.adj.filter((a) => a.edge.kind !== 'spur' && a.edge !== car.path.edge);
    const pick = options.length
      ? options[Math.floor(Math.random() * options.length)]
      : node.adj.find((a) => a.edge === car.path.edge);
    const e = pick.edge,
      dir = e.a === node.id ? 1 : -1;
    const out = this.net.lane(e, dir, car.lane);
    car.queue.push(this.net.transition(node, car.path, out), out);
  }

  unlink(car) {
    const a = car.path.cars,
      k = a.indexOf(car);
    if (k >= 0) a.splice(k, 1);
  }

  pathPos(path, s, out) {
    s = clamp(s, 0, path.len);
    let lo = 0,
      hi = path.n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (path.s[m] <= s) lo = m;
      else hi = m;
    }
    const t = (s - path.s[lo]) / Math.max(1e-6, path.s[hi] - path.s[lo]);
    out.x = path.x[lo] + (path.x[hi] - path.x[lo]) * t;
    out.z = path.z[lo] + (path.z[hi] - path.z[lo]) * t;
    out.y = path.y[lo] + (path.y[hi] - path.y[lo]) * t;
    out.i = lo;
    return out;
  }

  place(car) {
    const a = this.pathPos(car.path, car.s, {});
    const b = this.lookPoint(car, car.s + 3);
    car.x = a.x;
    car.y = a.y;
    car.z = a.z;
    const dx = b.x - a.x,
      dz = b.z - a.z;
    if (dx * dx + dz * dz > 1e-4) car.heading = Math.atan2(dx, dz);
    car.pitch = Math.atan2(b.y - a.y, 3);
  }
  // a point s metres along the car's path, continuing into its queued paths
  lookPoint(car, s, out = {}) {
    let p = car.path,
      k = 0;
    while (s > p.len && k < car.queue.length) {
      s -= p.len;
      p = car.queue[k++];
    }
    return this.pathPos(p, s, out);
  }
  vmaxAt(car, s) {
    let p = car.path,
      k = 0;
    while (s > p.len && k < car.queue.length) {
      s -= p.len;
      p = car.queue[k++];
    }
    return p.vmax[this.pathPos(p, s, this.at).i];
  }

  // Who is on each roundabout: its cars, and the player's rig while it moves. Angles shrink as traffic goes round.
  roundabouts(circles, truck) {
    const rings = new Map();
    const add = (node, x, z, rest, len, v, car) => {
      if (!rings.has(node)) rings.set(node, []);
      rings
        .get(node)
        .push({ a: Math.atan2(z - node.z, x - node.x), x, z, rest, len, v, car, crossing: rest < 14 || car?.s < 12 });
    };
    for (const c of this.cars) if (c.path.kind === 'trans') add(c.path.node, c.x, c.z, c.path.len - c.s, c.T.L, c.v, c);
    if (Math.abs(truck.v) > 0.4)
      for (const [x, z] of circles) {
        const node = this.net.ringAt(x, z, 0);
        if (node) add(node, x, z, 1e9, 2.6, Math.abs(truck.v), null);
      }
    return rings;
  }

  // Distance to the point where a car about to enter a roundabout must wait, or null when the way is clear.
  giveWay(car, rings) {
    const next = car.queue[0];
    if (car.path.kind !== 'lane' || !next || next.kind !== 'trans') return null;
    const rest = car.path.len - car.s - car.T.L / 2; // from its front bumper to the edge of the ring
    if (rest > 32 || rest < -0.5 || (car.v * car.v) / (2 * Math.max(0.5, rest + 1)) > 5) return null;
    const on = rings.get(next.node);
    if (!on) return null;
    const { x, z } = next.node;
    const entry = Math.atan2(next.z[0] - z, next.x[0] - x);
    for (const o of on) {
      const r = Math.hypot(o.x - x, o.z - z);
      let arc = (((o.a - entry) % TAU) + TAU) % TAU;
      if (arc > TAU - 0.35) arc -= TAU; // only just past the entry
      const away = arc * r;
      if (away < 9 + o.v * 1.9 && o.rest > away - 2) return rest + 2.4;
    }
    return null;
  }

  update(dt, truck) {
    const px = truck.x,
      pz = truck.z;
    // spawn / despawn
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 0.4;
      for (let k = this.cars.length - 1; k >= 0; k--) {
        const c = this.cars[k];
        if (Math.hypot(c.x - px, c.z - pz) > 850) {
          this.unlink(c);
          this.cars.splice(k, 1);
        }
      }
      const first = this.cars.length === 0;
      // new cars appear behind the player, or far enough ahead to fade in with the haze
      const ahead = (dx, dz, d) => d < 560 && dx * truck.fwdX + dz * truck.fwdZ > d * 0.3;
      for (let k = 0; k < (first ? this.target : 2) && this.cars.length < this.target; k++)
        this.spawn(px, pz, first ? 70 : 280, 780, first ? null : ahead);
    }
    const circles = truck.circles();
    const rings = this.roundabouts(circles, truck);
    const tfx = truck.fwdX,
      tfz = truck.fwdZ;
    const at = this.at;
    const hits = [];
    for (const car of this.cars) {
      // leader on the same path or the next one
      let gap = 400,
        lv = 0;
      for (const o of car.path.cars) {
        if (o === car || o.s <= car.s) continue;
        const g = o.s - car.s - (o.T.L + car.T.L) / 2;
        if (g < gap) {
          gap = g;
          lv = o.v;
        }
      }
      if (gap > 200 && car.queue.length) {
        const rest = car.path.len - car.s;
        for (const o of car.queue[0].cars) {
          const g = rest + o.s - (o.T.L + car.T.L) / 2;
          if (g < gap) {
            gap = g;
            lv = o.v;
          }
        }
      }
      // roundabouts: wait for whoever is on the ring, then keep behind them
      const wait = this.giveWay(car, rings);
      if (wait !== null && wait < gap) {
        gap = wait;
        lv = 0;
      }
      if (car.path.kind === 'trans') {
        const { node } = car.path;
        const r = Math.hypot(car.x - node.x, car.z - node.z);
        const a = Math.atan2(car.z - node.z, car.x - node.x);
        const crossing = car.path.len - car.s < 14 || car.s < 12;
        for (const o of rings.get(node) || []) {
          if (o.car === car || (o.car && o.car.path === car.path)) continue;
          // side by side on the two rings is fine, unless one of them is just coming on or going off
          if (!crossing && !o.crossing && Math.abs(Math.hypot(o.x - node.x, o.z - node.z) - r) > 2.8) continue;
          const arc = ((((a - o.a) % TAU) + TAU) % TAU) * r;
          if (arc > 30 || arc > car.path.len - car.s + 4 || arc < 0.5) continue;
          const g = arc - (o.len + car.T.L) / 2;
          if (g < gap) {
            gap = g;
            lv = o.v;
          }
        }
      }
      // the player's rig, anywhere along the way this car is about to go
      const fx = Math.sin(car.heading),
        fz = Math.cos(car.heading);
      const dpx = px - car.x,
        dpz = pz - car.z;
      if (dpx * dpx + dpz * dpz < 90 * 90) {
        const reach = Math.min(70, 14 + car.v * 3.5);
        look: for (let ds = car.T.L / 2; ds < reach; ds += 2.5) {
          this.lookPoint(car, car.s + ds, at);
          for (const [cx, cz, r] of circles) {
            const near = car.T.W / 2 + r + 0.35;
            if ((cx - at.x) ** 2 + (cz - at.z) ** 2 > near * near) continue;
            const g = ds - car.T.L / 2 - 1;
            if (g < gap) {
              gap = g;
              lv = Math.max(0, truck.v * (tfx * fx + tfz * fz));
            }
            break look;
          }
        }
      }
      // desired speed: limit, curves ahead
      let v0 = Math.min(car.path.vmax[this.pathPos(car.path, car.s, at).i], 25) * car.factor;
      for (const ahead of [12, 30, 55]) {
        const va = this.vmaxAt(car, car.s + ahead) * car.factor;
        v0 = Math.min(v0, Math.sqrt(va * va + 2 * 2.0 * ahead));
      }
      const a = car.T.a,
        b = 2.6,
        s0 = 3.2,
        T = 1.3;
      const dv = car.v - lv;
      const sStar = s0 + Math.max(0, car.v * T + (car.v * dv) / (2 * Math.sqrt(a * b)));
      let acc = a * (1 - Math.pow(car.v / Math.max(v0, 0.1), 4) - Math.pow(sStar / Math.max(gap, 0.1), 2));
      acc = Math.max(acc, -9);
      if (car.crashed > 0) {
        car.crashed -= dt;
        acc = -8;
      }
      car.v = Math.max(0, car.v + acc * dt);
      car.braking = car.crashed > 0 || car.v < 1.5 || acc < -1.8;
      car.s += car.v * dt;
      // next path
      while (car.s >= car.path.len && car.queue.length) {
        car.s -= car.path.len;
        this.unlink(car);
        car.path = car.queue.shift();
        car.path.cars.push(car);
        this.plan(car);
      }
      if (car.s > car.path.len) car.s = car.path.len;
      this.place(car);

      // collision with the player
      if (dpx * dpx + dpz * dpz < 40 * 40) {
        const box = {
          x: car.x,
          z: car.z,
          hx: car.T.W / 2,
          hz: car.T.L / 2,
          ca: Math.cos(car.heading),
          sa: Math.sin(car.heading),
        };
        for (const [cx, cz, r, part, off] of circles) {
          const h = boxHit(cx, cz, r, box);
          if (h) {
            hits.push({ car, h, part, off });
            break;
          }
        }
      }
    }
    for (const { car, h, part, off } of hits) {
      const before = Math.abs(truck.v);
      // whoever was moving into the other one is to blame
      const mine = -truck.v * (tfx * h.nx + tfz * h.nz),
        theirs = car.v * (Math.sin(car.heading) * h.nx + Math.cos(car.heading) * h.nz);
      truck.applyHit(h.nx, h.nz, h.depth, part, off, true);
      if (car.crashed <= 0 && (before > 1.2 || theirs > 2))
        truck.events.push({
          type: 'hitcar',
          car,
          fault: mine > 1 && mine > theirs,
          impact: clamp(Math.max(before * 0.55, theirs * 0.4), 2, 10),
        });
      car.crashed = 5;
      car.v *= 0.3;
    }
  }

  draw(nightK) {
    const counts = { car: 0, van: 0, truck: 0 };
    for (const car of this.cars) {
      const M = this.meshes[car.type],
        k = counts[car.type]++;
      this.eul.set(-car.pitch, car.heading, 0);
      this.q.setFromEuler(this.eul);
      this.p.set(car.x, car.y, car.z);
      this.m4.compose(this.p, this.q, this.one);
      M.body.setMatrixAt(k, this.m4);
      M.heads.setMatrixAt(k, this.m4);
      M.tails.setMatrixAt(k, this.m4);
      M.body.setColorAt(k, car.color);
      this.col.setScalar(0.35 + nightK * 1.45);
      M.heads.setColorAt(k, this.col);
      this.col.setScalar(car.braking ? 2.4 : 0.3 + nightK * 0.85);
      M.tails.setColorAt(k, this.col);
    }
    for (const type in this.meshes) {
      const M = this.meshes[type];
      M.body.count = M.heads.count = M.tails.count = counts[type];
      M.body.instanceMatrix.needsUpdate =
        M.heads.instanceMatrix.needsUpdate =
        M.tails.instanceMatrix.needsUpdate =
          true;
      if (M.body.instanceColor) M.body.instanceColor.needsUpdate = true;
      if (M.heads.instanceColor) M.heads.instanceColor.needsUpdate = true;
      if (M.tails.instanceColor) M.tails.instanceColor.needsUpdate = true;
    }
  }
}
