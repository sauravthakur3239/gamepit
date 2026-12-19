// AI traffic: cars, vans and box trucks that follow lanes, go round roundabouts, keep their distance
// (intelligent driver model) and brake for the player. Spawned around the player only.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { boxHit } from './world/scenery.js';
import { clamp } from './util.js';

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
function wheels(track, zs, r = 0.34) {
  const out = [];
  for (const z of zs)
    for (const s of [1, -1])
      out.push(
        vc(new THREE.CylinderGeometry(r, r, 0.26, 10).rotateZ(Math.PI / 2).translate(s * track, r, z), '#151515'),
      );
  return out;
}
const GLASS = '#1e2730';

function bodyGeometry(type) {
  if (type === 'car')
    return mergeGeometries([
      B(1.8, 0.62, 4.4, 0, 0.62, 0, '#ffffff'),
      B(1.62, 0.5, 2.2, 0, 1.18, -0.2, GLASS),
      B(1.5, 0.06, 1.9, 0, 1.45, -0.25, '#ffffff'),
      ...wheels(0.82, [1.35, -1.35]),
    ]);
  if (type === 'van')
    return mergeGeometries([
      B(2.0, 1.75, 4.0, 0, 1.3, -0.6, '#ffffff'),
      B(2.0, 0.9, 1.3, 0, 0.85, 2.0, '#ffffff'),
      B(1.86, 0.7, 0.9, 0, 1.75, 1.6, GLASS),
      ...wheels(0.9, [1.75, -1.7], 0.36),
    ]);
  return mergeGeometries([
    B(2.4, 2.3, 2.0, 0, 1.75, 3.5, '#ffffff'),
    B(2.3, 0.85, 0.1, 0, 2.3, 4.52, GLASS),
    B(2.5, 2.9, 6.6, 0, 2.15, -0.9, '#f4f4f4'),
    B(1.0, 0.3, 8.6, 0, 0.75, 0, '#222222'),
    ...wheels(1.0, [3.4, -2.2, -3.4], 0.48),
  ]);
}
function headLightGeometry(type) {
  const t = TYPES[type],
    f = t.L / 2 + 0.02,
    x = t.W / 2 - 0.3;
  const hy = type === 'truck' ? 1.1 : 0.75;
  return mergeGeometries([B(0.38, 0.14, 0.05, x, hy, f, '#fff6dd'), B(0.38, 0.14, 0.05, -x, hy, f, '#fff6dd')]);
}
function tailLightGeometry(type) {
  const t = TYPES[type],
    r = -t.L / 2 - 0.02,
    x = t.W / 2 - 0.3;
  return mergeGeometries([B(0.3, 0.16, 0.05, x, 0.8, r, '#ff2015'), B(0.3, 0.16, 0.05, -x, 0.8, r, '#ff2015')]);
}

export class Traffic {
  constructor(scene, net, quality) {
    this.net = net;
    this.cars = [];
    this.target = [14, 24, 34][quality];
    this.spawnTimer = 0;
    this.meshes = {};
    const bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true });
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

  spawn(px, pz, minD, maxD) {
    for (let attempt = 0; attempt < 24; attempt++) {
      const e = this.randomEdge();
      const i = Math.floor(Math.random() * e.n);
      const d = Math.hypot(e.x[i] - px, e.z[i] - pz);
      if (d < minD || d > maxD) continue;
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
  lookPoint(car, s) {
    let p = car.path,
      k = 0;
    while (s > p.len && k < car.queue.length) {
      s -= p.len;
      p = car.queue[k++];
    }
    return this.pathPos(p, s, {});
  }
  vmaxAt(car, s) {
    let p = car.path,
      k = 0;
    while (s > p.len && k < car.queue.length) {
      s -= p.len;
      p = car.queue[k++];
    }
    return p.vmax[this.pathPos(p, s, {}).i];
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
      for (let k = 0; k < (first ? this.target : 2) && this.cars.length < this.target; k++)
        this.spawn(px, pz, first ? 70 : 280, 780);
    }
    const circles = truck.circles();
    const tfx = truck.fwdX,
      tfz = truck.fwdZ;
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
      // the player's rig
      const fx = Math.sin(car.heading),
        fz = Math.cos(car.heading);
      const dpx = px - car.x,
        dpz = pz - car.z;
      if (dpx * dpx + dpz * dpz < 90 * 90) {
        for (const [cx, cz, r] of circles) {
          const dx = cx - car.x,
            dz = cz - car.z;
          const f = dx * fx + dz * fz,
            l = dx * -fz + dz * fx;
          if (f > 0 && f < 70 && Math.abs(l) < car.T.W / 2 + r + 0.5) {
            const g = f - r - car.T.L / 2;
            if (g < gap) {
              gap = g;
              lv = Math.max(0, truck.v * (tfx * fx + tfz * fz));
            }
          }
        }
      }
      // desired speed: limit, curves ahead
      let v0 = Math.min(car.path.vmax[this.pathPos(car.path, car.s, {}).i], 25) * car.factor;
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
      truck.applyHit(h.nx, h.nz, h.depth, part, off, true);
      if (car.crashed <= 0 && before > 1.2)
        truck.events.push({ type: 'hitcar', car, impact: clamp(before * 0.55, 2, 10) });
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
