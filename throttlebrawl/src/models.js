// Low-poly models built from boxes and cylinders with vertex colours: bikes, riders, traffic and roadside props.
// Static parts are merged into one geometry each so a bike costs a handful of draw calls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WEAPONS } from './sim/data.js';

const _c = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

function finish(g, color) {
  if (g.index) g = g.toNonIndexed();
  g.deleteAttribute('uv');
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  _c.set(color);
  for (let i = 0; i < n; i++) {
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
function place(g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
  g.applyMatrix4(_m);
  return g;
}
const box = (w, h, d, color, x, y, z, rx, ry, rz) =>
  place(finish(new THREE.BoxGeometry(w, h, d), color), x, y, z, rx, ry, rz);
const cyl = (rt, rb, h, seg, color, x, y, z, rx, ry, rz) =>
  place(finish(new THREE.CylinderGeometry(rt, rb, h, seg), color), x, y, z, rx, ry, rz);
const cone = (r, h, seg, color, x, y, z) => place(finish(new THREE.ConeGeometry(r, h, seg), color), x, y, z);
const ico = (r, color, x, y, z, sx = 1, sy = 1, sz = 1) =>
  place(finish(new THREE.IcosahedronGeometry(r, 0), color), x, y, z, 0, 0, 0, sx, sy, sz);
const wheel = (r, w, color, x, y, z) => cyl(r, r, w, 10, color, x, y, z, 0, 0, Math.PI / 2);
export const merge = (parts) => mergeGeometries(parts);

export const vcMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
const paintCache = new Map();
export function paintMat(hex) {
  let m = paintCache.get(hex);
  if (!m)
    paintCache.set(hex, (m = new THREE.MeshLambertMaterial({ color: hex, vertexColors: true, flatShading: true })));
  return m;
}

// ---------- bikes ----------
const DARK = '#1b1c20',
  METAL = '#7d848c',
  TYRE = '#121214';
let bikeGeo = null;
function bikeGeos() {
  if (bikeGeo) return bikeGeo;
  const frame = merge([
    wheel(0.33, 0.14, TYRE, 0, 0.33, 0.74),
    wheel(0.34, 0.18, TYRE, 0, 0.34, -0.7),
    wheel(0.16, 0.16, METAL, 0, 0.33, 0.74),
    wheel(0.17, 0.2, METAL, 0, 0.34, -0.7),
    box(0.36, 0.34, 0.55, '#2a2b30', 0, 0.48, 0.02),
    box(0.3, 0.12, 0.6, DARK, 0, 0.8, -0.32),
    box(0.07, 0.7, 0.07, METAL, 0.1, 0.62, 0.66, -0.35),
    box(0.07, 0.7, 0.07, METAL, -0.1, 0.62, 0.66, -0.35),
    box(0.74, 0.05, 0.05, DARK, 0, 1.0, 0.5),
    box(0.1, 0.1, 0.75, METAL, -0.2, 0.38, -0.45, 0.15),
    box(0.06, 0.06, 0.6, METAL, 0, 0.42, -0.42, -0.2),
    box(0.16, 0.1, 0.05, '#fff6c8', 0, 0.98, 0.93),
    box(0.16, 0.06, 0.04, '#ff2a2a', 0, 0.9, -0.92),
    box(0.5, 0.05, 0.1, METAL, 0, 0.38, -0.05),
  ]);
  const paint = merge([
    box(0.34, 0.24, 0.5, '#fff', 0, 0.86, 0.18),
    box(0.44, 0.38, 0.26, '#fff', 0, 0.92, 0.78, -0.4),
    box(0.3, 0.14, 0.45, '#fff', 0, 0.84, -0.66, 0.15),
    box(0.2, 0.06, 0.35, '#fff', 0, 0.66, 0.74),
  ]);
  bikeGeo = { frame, paint };
  return bikeGeo;
}

// ---------- riders ----------
let riderGeo = null;
function riderGeos() {
  if (riderGeo) return riderGeo;
  riderGeo = {
    torso: merge([box(0.44, 0.6, 0.28, '#fff', 0, 0.3, 0), box(0.46, 0.08, 0.3, '#333', 0, 0.02, 0)]),
    head: merge([
      box(0.3, 0.32, 0.34, '#fff', 0, 0.82, 0.02),
      box(0.26, 0.12, 0.05, '#101418', 0, 0.84, 0.19),
      box(0.12, 0.1, 0.12, '#222', 0, 0.62, 0),
    ]),
    arm: merge([box(0.13, 0.13, 0.5, '#fff', 0, 0, 0.25), box(0.14, 0.14, 0.14, '#1a1a1a', 0, 0, 0.56)]),
    leg: merge([box(0.16, 0.66, 0.16, '#2c3a52', 0, -0.33, 0), box(0.17, 0.14, 0.26, '#141414', 0, -0.7, 0.06)]),
  };
  return riderGeo;
}

const weaponGeoCache = {};
function weaponGeo(id) {
  if (weaponGeoCache[id]) return weaponGeoCache[id];
  const w = WEAPONS[id];
  let g;
  if (id === 'chain') {
    const links = [];
    for (let i = 0; i < 7; i++)
      links.push(box(0.06, 0.06, 0.13, i % 2 ? '#c3ccd6' : w.color, 0, -i * 0.015, 0.1 + i * 0.12));
    g = merge(links);
  } else if (id === 'pipe') g = cyl(0.04, 0.04, 0.9, 6, w.color, 0, 0, 0.5, Math.PI / 2);
  else if (id === 'baton')
    g = merge([box(0.06, 0.06, 0.65, w.color, 0, 0, 0.38), box(0.08, 0.14, 0.05, '#333', 0, -0.05, 0.12)]);
  else g = merge([box(0.06, 0.06, 0.3, '#5a3a1a', 0, 0, 0.18), box(0.1, 0.1, 0.55, w.color, 0, 0, 0.6)]);
  return (weaponGeoCache[id] = g);
}

// A racer model: bike root (lean pivot) and a rider that can be detached from it when thrown off.
export class BikeModel {
  constructor({ paint, jacket, helmet, cop = false }) {
    const bg = bikeGeos(),
      rg = riderGeos();
    this.root = new THREE.Group();
    this.lean = new THREE.Group();
    this.root.add(this.lean);
    this.root.rotation.order = 'YXZ';
    this.lean.add(new THREE.Mesh(bg.frame, vcMat), new THREE.Mesh(bg.paint, paintMat(paint)));
    if (cop) {
      this.lightR = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 0.1, 0.1),
        new THREE.MeshBasicMaterial({ color: '#ff2030' }),
      );
      this.lightB = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 0.1, 0.1),
        new THREE.MeshBasicMaterial({ color: '#2a6bff' }),
      );
      this.lightR.position.set(0.14, 1.05, -0.85);
      this.lightB.position.set(-0.14, 1.05, -0.85);
      this.lean.add(this.lightR, this.lightB);
    }
    const jm = paintMat(jacket);
    const rider = (this.rider = new THREE.Group());
    rider.rotation.order = 'YXZ';
    this.torso = new THREE.Group();
    this.torso.add(new THREE.Mesh(rg.torso, jm), new THREE.Mesh(rg.head, paintMat(helmet)));
    rider.add(this.torso);
    this.armL = new THREE.Group();
    this.armR = new THREE.Group();
    this.armL.position.set(0.27, 0.54, 0);
    this.armR.position.set(-0.27, 0.54, 0);
    this.armL.add(new THREE.Mesh(rg.arm, jm));
    this.armR.add(new THREE.Mesh(rg.arm, jm));
    this.torso.add(this.armL, this.armR);
    this.legL = new THREE.Group();
    this.legR = new THREE.Group();
    this.legL.position.set(0.13, 0.02, 0);
    this.legR.position.set(-0.13, 0.02, 0);
    this.legL.add(new THREE.Mesh(rg.leg, vcMat));
    this.legR.add(new THREE.Mesh(rg.leg, vcMat));
    rider.add(this.legL, this.legR);
    this.weaponMesh = null;
    this.weaponId = null;
    this.mount();
  }
  mount() {
    this.lean.add(this.rider);
    this.rider.position.set(0, 0.8, -0.22);
    this.rider.rotation.set(0, 0, 0);
    this.mounted = true;
  }
  dismount(scene) {
    scene.add(this.rider);
    this.mounted = false;
  }
  setWeapon(id) {
    if (id === this.weaponId) return;
    if (this.weaponMesh) this.weaponMesh.parent.remove(this.weaponMesh);
    this.weaponMesh = null;
    this.weaponId = id;
    if (id) {
      this.weaponMesh = new THREE.Mesh(weaponGeo(id), vcMat);
      this.weaponMesh.position.set(0, 0, 0.58);
      this.armR.add(this.weaponMesh);
    }
  }
  // hand the weapon to the arm that swings
  weaponTo(side) {
    if (!this.weaponMesh) return;
    const arm = side > 0 ? this.armR : this.armL;
    if (this.weaponMesh.parent !== arm) arm.add(this.weaponMesh);
  }
  // pose: 'ride' with attack phase, 'fly', 'lie', 'run', 'stand'
  pose(kind, t, atk) {
    const { torso, armL, armR, legL, legR } = this;
    torso.rotation.set(0.62, 0, 0);
    armL.rotation.set(-0.1, 0.12, 0);
    armR.rotation.set(-0.1, -0.12, 0);
    legL.rotation.set(-0.5, 0, 0.18);
    legR.rotation.set(-0.5, 0, -0.18);
    if (kind === 'ride' && atk) {
      const side = atk.side; // +1 right, -1 left
      const arm = side > 0 ? armR : armL;
      const p = atk.t / atk.time;
      const s = -side; // local x sign of that side
      if (atk.kind === 'kick') {
        const k = p < 0.35 ? p / 0.35 : p < 0.6 ? 1 : 1 - (p - 0.6) / 0.4;
        const leg = side > 0 ? legR : legL;
        leg.rotation.set(-0.5 + k * 0.5, 0, s * (0.18 + k * 1.25));
        torso.rotation.z = -s * k * 0.25;
      } else if (atk.kind === 'swing') {
        this.weaponTo(side);
        // wind up high, then sweep out and down
        let rx, ry;
        if (p < 0.35) {
          const k = p / 0.35;
          rx = -0.1 - k * 1.7;
          ry = s * (0.12 + k * 0.5);
        } else if (p < 0.6) {
          const k = (p - 0.35) / 0.25;
          rx = -1.8 + k * 2.3;
          ry = s * (0.62 + k * 1.0);
        } else {
          const k = (p - 0.6) / 0.4;
          rx = 0.5 - k * 0.6;
          ry = s * (1.62 - k * 1.5);
        }
        arm.rotation.set(rx, ry, 0);
        torso.rotation.y = s * Math.sin(p * Math.PI) * 0.35;
      } else {
        const k = p < 0.4 ? p / 0.4 : 1 - (p - 0.4) / 0.6;
        arm.rotation.set(-0.35 * k - 0.1 * (1 - k), s * (0.12 + k * 1.45), 0);
        torso.rotation.y = s * k * 0.3;
      }
    } else if (kind === 'fly') {
      armL.rotation.set(-2.2, 0.6, 0);
      armR.rotation.set(-2.2, -0.6, 0);
      legL.rotation.set(-0.3, 0, 0.5);
      legR.rotation.set(0.4, 0, -0.5);
      torso.rotation.x = 0.1;
    } else if (kind === 'lie') {
      torso.rotation.x = 0;
      armL.rotation.set(-0.6, 1.2, 0);
      armR.rotation.set(-0.4, -1.4, 0);
      legL.rotation.set(0, 0, 0.25);
      legR.rotation.set(0.2, 0, -0.2);
    } else if (kind === 'run' || kind === 'stand') {
      const sw = kind === 'run' ? Math.sin(t * 13) : 0;
      torso.rotation.x = kind === 'run' ? 0.25 : 0.05;
      armL.rotation.set(0.9 + sw * 0.9, 0.15, 0);
      armR.rotation.set(0.9 - sw * 0.9, -0.15, 0);
      legL.rotation.set(sw * 0.9, 0, 0.05);
      legR.rotation.set(-sw * 0.9, 0, -0.05);
    }
  }
}

// ---------- traffic ----------
const CAR_PAINTS = ['#c8c8c8', '#2d4f8a', '#8a1f1f', '#e8e2d0', '#2f5d3a', '#d9a21b', '#3b3b40', '#6a7f99'];
export const carPaint = (i) => paintMat(CAR_PAINTS[i % CAR_PAINTS.length]);
let carGeo = null;
export function carGeos() {
  if (carGeo) return carGeo;
  const GL = '#1e2a33',
    W = TYRE;
  const wheels = (x, zf, zr, r = 0.34) => [
    wheel(r, 0.24, W, x, r, zf),
    wheel(r, 0.24, W, -x, r, zf),
    wheel(r, 0.24, W, x, r, zr),
    wheel(r, 0.24, W, -x, r, zr),
  ];
  const lights = (w, y, zf, zr) => [
    box(0.3, 0.14, 0.05, '#fff7cf', w, y, zf),
    box(0.3, 0.14, 0.05, '#fff7cf', -w, y, zf),
    box(0.3, 0.12, 0.05, '#e01818', w, y, zr),
    box(0.3, 0.12, 0.05, '#e01818', -w, y, zr),
  ];
  carGeo = {
    sedan: {
      len: 4.5,
      wid: 1.85,
      paint: merge([box(1.82, 0.62, 4.5, '#fff', 0, 0.62, 0), box(1.6, 0.5, 2.2, '#fff', 0, 1.16, -0.25)]),
      dark: merge([
        box(1.64, 0.36, 2.0, GL, 0, 1.17, -0.25),
        box(1.5, 0.34, 0.04, GL, 0, 1.12, 0.87, -0.5),
        ...wheels(0.85, 1.4, -1.4),
        ...lights(0.62, 0.72, 2.26, -2.26),
        box(1.86, 0.18, 4.55, '#26262a', 0, 0.36, 0),
      ]),
    },
    van: {
      len: 5.2,
      wid: 2.0,
      paint: merge([box(2.0, 1.7, 5.2, '#fff', 0, 1.3, 0)]),
      dark: merge([
        box(2.02, 0.55, 1.0, GL, 0, 1.7, 2.1),
        box(1.9, 0.5, 0.04, GL, 0, 1.68, 2.61),
        ...wheels(0.92, 1.7, -1.7, 0.38),
        ...lights(0.7, 0.8, 2.62, -2.62),
        box(2.04, 0.25, 5.25, '#26262a', 0, 0.42, 0),
      ]),
    },
    pickup: {
      len: 5.0,
      wid: 1.95,
      paint: merge([
        box(1.95, 0.75, 5.0, '#fff', 0, 0.75, 0),
        box(1.85, 0.7, 1.8, '#fff', 0, 1.45, 0.65),
        box(0.1, 0.4, 2.2, '#fff', 0.92, 1.3, -1.35),
        box(0.1, 0.4, 2.2, '#fff', -0.92, 1.3, -1.35),
      ]),
      dark: merge([
        box(1.87, 0.45, 1.6, GL, 0, 1.5, 0.65),
        box(1.7, 0.05, 2.2, '#2a2a2a', 0, 1.13, -1.35),
        ...wheels(0.9, 1.6, -1.6, 0.4),
        ...lights(0.66, 0.9, 2.51, -2.51),
      ]),
    },
    truck: {
      len: 12.5,
      wid: 2.5,
      paint: merge([box(2.4, 2.4, 2.3, '#fff', 0, 1.9, 5.0)]),
      dark: merge([
        box(2.5, 3.0, 9.6, '#d8d4c8', 0, 2.3, -1.3),
        box(2.42, 0.9, 1.0, GL, 0, 2.45, 5.7),
        box(2.2, 0.8, 0.05, GL, 0, 2.4, 6.16),
        ...wheels(1.05, 5.0, -4.6, 0.5),
        wheel(0.5, 0.3, W, 1.05, 0.5, -3.4),
        wheel(0.5, 0.3, W, -1.05, 0.5, -3.4),
        box(2.4, 0.5, 12.2, '#26262a', 0, 0.6, 0),
        ...lights(0.9, 1.1, 6.17, -6.12),
      ]),
    },
  };
  return carGeo;
}

// ---------- roadside props (origin on the ground, +z along the road) ----------
export function propGeos(def) {
  const g = {};
  const leaf = def.grass[0];
  g.pine = merge([
    cyl(0.22, 0.3, 2.2, 6, '#5a3d24', 0, 1.1, 0),
    cone(2.4, 3.6, 7, '#2d5a2a', 0, 3.6, 0),
    cone(1.9, 3.2, 7, '#356a30', 0, 5.6, 0),
    cone(1.3, 2.8, 7, '#3f7a36', 0, 7.4, 0),
  ]);
  g.tree = merge([cyl(0.25, 0.35, 3.4, 6, '#5a3d24', 0, 1.7, 0), ico(2.6, '#4f7f35', 0, 4.6, 0, 1, 0.85, 1)]);
  const palm = [];
  for (let i = 0; i < 5; i++)
    palm.push(cyl(0.2 - i * 0.02, 0.24 - i * 0.02, 1.5, 6, '#7a5a3a', i * 0.12, 0.75 + i * 1.45, 0));
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    palm.push(box(0.5, 0.08, 2.6, '#3f8a3a', 0.6 + Math.sin(a) * 1.1, 7.2, Math.cos(a) * 1.1, 0.35, a, 0));
  }
  g.palm = merge(palm);
  g.cactus = merge([
    cyl(0.32, 0.36, 3.4, 7, '#4c7a3a', 0, 1.7, 0),
    cyl(0.2, 0.2, 1.0, 6, '#4c7a3a', 0.62, 1.5, 0, 0, 0, Math.PI / 2),
    cyl(0.2, 0.2, 1.1, 6, '#4c7a3a', 0.95, 2.05, 0),
    cyl(0.18, 0.18, 0.8, 6, '#4c7a3a', -0.55, 2.0, 0, 0, 0, Math.PI / 2),
    cyl(0.18, 0.18, 0.9, 6, '#4c7a3a', -0.85, 2.45, 0),
  ]);
  const rockCol = def.id === 'canyon' ? '#a8573a' : def.id === 'city' ? '#777' : '#8a8580';
  g.rock = place(finish(new THREE.DodecahedronGeometry(1.3, 0), rockCol), 0, 0.6, 0, 0, 0, 0, 1.2, 0.8, 1);
  g.shrub = ico(1.1, leaf, 0, 0.6, 0, 1.3, 0.7, 1.3);
  g.pole = merge([cyl(0.14, 0.18, 9, 6, '#6b4d32', 0, 4.5, 0), box(2.2, 0.14, 0.14, '#6b4d32', 0, 8.2, 0)]);
  g.sign = merge([
    box(0.1, 2.4, 0.1, '#888', -0.9, 1.2, 0),
    box(0.1, 2.4, 0.1, '#888', 0.9, 1.2, 0),
    box(2.4, 1.3, 0.1, '#e9c22a', 0, 2.6, 0),
    box(1.6, 0.25, 0.12, '#1d1d1d', 0, 2.75, 0),
    box(1.0, 0.25, 0.12, '#1d1d1d', 0, 2.4, 0),
  ]);
  g.fence = merge([
    box(0.12, 1.2, 0.12, '#7a5c3a', 0, 0.6, -2.5),
    box(0.06, 0.12, 5, '#8a6a44', 0, 0.95, 0),
    box(0.06, 0.12, 5, '#8a6a44', 0, 0.55, 0),
  ]);
  g.lamp = merge([
    cyl(0.1, 0.14, 7, 6, '#3a3d42', 0, 3.5, 0),
    box(0.1, 0.1, 1.6, '#3a3d42', 0, 6.95, 0, 0, Math.PI / 2, 0),
    box(0.5, 0.15, 0.3, '#ffe9a8', 0.75, 6.85, 0),
  ]);
  g.barn = merge([
    box(8, 5, 12, '#9a2f24', 0, 2.5, 0),
    box(8.2, 0.3, 12.2, '#e8e0d0', 0, 5.0, 0),
    place(finish(new THREE.CylinderGeometry(0.01, 5.8, 3, 4, 1), '#4a3a32'), 0, 6.5, 0, 0, Math.PI / 4, 0, 1, 1, 1.45),
  ]);
  // city blocks: unit footprint, scaled per instance; window bands read as floors
  const bands = [box(1, 1, 1, '#fff', 0, 0.5, 0)];
  for (let i = 1; i < 8; i++) bands.push(box(1.01, 0.045, 1.01, '#4a4f5a', 0, i / 8, 0));
  bands.push(box(1.02, 0.03, 1.02, '#2a2d33', 0, 0.015, 0));
  g.building = merge(bands);
  return g;
}
