// Low-poly models built from vertex-coloured primitives:
// 4 bike silhouettes (rat, sport, nitro, cop) with spinning spoked wheels, steering forks & brake/nitro FX,
// articulated riders (elbows, knees, head look, weapons), traffic variants, pickups, and biome props.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WEAPONS } from './sim/data.js';
import { softGlowTexture } from './shadow.js';

const _c = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

function finish(g, color) {
  if (g.index) {
    const ni = g.toNonIndexed();
    g.dispose();
    g = ni;
  }
  if (g.attributes.uv) g.deleteAttribute('uv');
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

const box = (w, h, d, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) =>
  place(finish(new THREE.BoxGeometry(w, h, d), color), x, y, z, rx, ry, rz);
const cyl = (rt, rb, h, seg, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) =>
  place(finish(new THREE.CylinderGeometry(rt, rb, h, seg), color), x, y, z, rx, ry, rz);
const cone = (r, h, seg, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) =>
  place(finish(new THREE.ConeGeometry(r, h, seg), color), x, y, z, rx, ry, rz);
const ico = (r, color, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) =>
  place(finish(new THREE.IcosahedronGeometry(r, 0), color), x, y, z, 0, 0, 0, sx, sy, sz);
const dodec = (r, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  place(finish(new THREE.DodecahedronGeometry(r, 0), color), x, y, z, rx, ry, rz, sx, sy, sz);
const carWheel = (r, w, color, x, y, z) => cyl(r, r, w, 12, color, x, y, z, 0, 0, Math.PI / 2);

export const merge = (parts) => {
  const out = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return out;
};

export function disposeGeoMap(map) {
  if (!map) return;
  for (const k in map) {
    const g = map[k];
    if (g && typeof g.dispose === 'function') g.dispose();
  }
}

export const vcMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
const paintCache = new Map();
export function paintMat(hex) {
  let m = paintCache.get(hex);
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color: hex, vertexColors: true, flatShading: true });
    paintCache.set(hex, m);
  }
  return m;
}

const DARK = '#1b1c20';
const METAL = '#889098';
const CHROME = '#bcc4ce';
const TYRE = '#131417';

// ---------- shared spinning spoked wheels ----------
const wheelGeoCache = {};
function spokedWheelGeo(r, w, goldRim = false) {
  const key = `${r}|${w}|${goldRim}`;
  if (wheelGeoCache[key]) return wheelGeoCache[key];
  const parts = [];
  const seg = 12;
  const treadR = r - 0.042;
  const treadLen = (2 * Math.PI * treadR) / seg + 0.015;
  const rimR = r - 0.088;
  const rimLen = (2 * Math.PI * rimR) / seg + 0.01;
  const rimCol = goldRim ? '#d4a638' : CHROME;
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const cy = Math.cos(a),
      sz = Math.sin(a);
    parts.push(box(w, 0.084, treadLen, TYRE, 0, cy * treadR, sz * treadR, a, 0, 0));
    parts.push(box(w * 0.64, 0.028, rimLen, rimCol, 0, cy * rimR, sz * rimR, a, 0, 0));
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI;
    parts.push(box(0.036, rimR * 2, 0.026, '#9ca4ae', 0, 0, 0, a, 0, 0));
  }
  parts.push(cyl(0.075, 0.075, w + 0.02, 8, '#383c42', 0, 0, 0, 0, 0, Math.PI / 2));
  // perforated brake rotor on right side
  parts.push(cyl(r * 0.48, r * 0.48, 0.016, 10, '#cfd6de', -w * 0.52, 0, 0, 0, 0, Math.PI / 2));
  return (wheelGeoCache[key] = merge(parts));
}

// ---------- shared bike indicator materials & geometries ----------
let sharedFxMats = null;
function bikeShared() {
  if (sharedFxMats) return sharedFxMats;
  const glow = softGlowTexture();
  sharedFxMats = {
    tailGeo: new THREE.BoxGeometry(0.16, 0.065, 0.05),
    tailDim: new THREE.MeshBasicMaterial({ color: '#9c1414' }),
    tailBright: new THREE.MeshBasicMaterial({ color: '#ff2b1c' }),
    headGeo: new THREE.BoxGeometry(0.18, 0.1, 0.04),
    headMat: new THREE.MeshBasicMaterial({ color: '#fff7d2' }),
    nitroGeo: new THREE.ConeGeometry(0.085, 0.65, 7).rotateX(-Math.PI / 2),
    nitroMat: new THREE.MeshBasicMaterial({
      color: '#54d2ff',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    nitroCoreGeo: new THREE.ConeGeometry(0.045, 0.42, 6).rotateX(-Math.PI / 2),
    nitroCoreMat: new THREE.MeshBasicMaterial({
      color: '#fff4c8',
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    copBulbGeo: new THREE.BoxGeometry(0.11, 0.1, 0.1),
    copRedMat: new THREE.MeshBasicMaterial({ color: '#ff2030' }),
    copBlueMat: new THREE.MeshBasicMaterial({ color: '#2b78ff' }),
    poolGeo: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    copPoolRed: new THREE.MeshBasicMaterial({
      map: glow,
      color: '#ff2438',
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    }),
    copPoolBlue: new THREE.MeshBasicMaterial({
      map: glow,
      color: '#2a75ff',
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    }),
    headPoolMat: new THREE.MeshBasicMaterial({
      map: glow,
      color: '#fff2be',
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    }),
  };
  return sharedFxMats;
}

// ---------- bikes (4 silhouette styles: rat, sport, nitro, cop) ----------
const bikeGeoCache = {};
function bikeGeos(style = 'sport') {
  if (bikeGeoCache[style]) return bikeGeoCache[style];
  const isRat = style === 'rat';
  const isSport = style === 'sport';
  const isNitro = style === 'nitro';
  const isCop = style === 'cop';
  const forkCol = isSport || isNitro ? '#d6a438' : CHROME;

  // static chassis + engine + exhaust + rear suspension
  const frameParts = [
    // crankcase + finned cylinder block + headers
    box(0.34, 0.28, 0.48, '#2b2d34', 0, 0.46, 0.02),
    box(0.38, 0.18, 0.32, '#444852', 0, 0.62, 0.12, 0.22),
    box(0.4, 0.03, 0.34, METAL, 0, 0.59, 0.12, 0.22),
    box(0.4, 0.03, 0.34, METAL, 0, 0.65, 0.13, 0.22),
    // frame rails & steering neck
    box(0.18, 0.08, 0.85, DARK, 0, 0.72, -0.05, 0.1),
    box(0.14, 0.16, 0.16, DARK, 0, 0.82, 0.48, -0.32),
    // rear swingarm & shock
    box(0.06, 0.08, 0.68, METAL, 0.13, 0.36, -0.36, -0.04),
    box(0.06, 0.08, 0.68, METAL, -0.13, 0.36, -0.36, -0.04),
    cyl(0.045, 0.045, 0.32, 6, isNitro ? '#34a7ff' : '#d84028', 0, 0.55, -0.32, 0.55),
    // footpegs at (±0.27, 0.38, -0.06)
    box(0.56, 0.045, 0.08, METAL, 0, 0.38, -0.06),
    // saddle
    box(0.3, 0.11, 0.58, DARK, 0, 0.8, -0.3, 0.05),
    box(0.24, 0.06, 0.24, '#24252b', 0, 0.76, -0.04, 0.3),
    // rear mudguard & plate
    box(0.2, 0.05, 0.34, DARK, 0, 0.7, -0.82, 0.45),
  ];

  // exhausts
  if (isRat) {
    frameParts.push(
      cyl(0.042, 0.048, 0.82, 7, '#686e76', -0.21, 0.42, -0.44, Math.PI / 2 - 0.16),
      cyl(0.03, 0.03, 0.06, 6, '#111', -0.21, 0.48, -0.86, Math.PI / 2 - 0.16),
    );
  } else {
    for (const sx of [-1, 1]) {
      frameParts.push(
        cyl(0.045, 0.052, 0.82, 7, isNitro ? '#8a98a8' : CHROME, sx * 0.21, 0.42, -0.45, Math.PI / 2 - 0.16),
        cyl(0.032, 0.032, 0.06, 6, '#111', sx * 0.21, 0.48, -0.87, Math.PI / 2 - 0.16),
      );
    }
  }

  // style-specific frame details
  if (isSport || isNitro) {
    frameParts.push(
      box(0.38, 0.18, 0.56, '#22242a', 0, 0.35, 0.1, -0.1), // belly pan
      box(0.32, 0.22, 0.14, '#1a2430', 0, 1.06, 0.58, -0.68), // frame-mounted tinted screen
    );
  }
  if (isNitro) {
    // visible metallic blue twin N2O cylinders beside tail
    for (const sx of [-1, 1]) {
      frameParts.push(
        cyl(0.055, 0.055, 0.36, 8, '#1fa8ff', sx * 0.17, 0.76, -0.62, Math.PI / 2 + 0.2),
        cyl(0.03, 0.03, 0.06, 6, '#e8c448', sx * 0.17, 0.8, -0.43, Math.PI / 2 + 0.2),
      );
    }
  }
  if (isCop) {
    frameParts.push(
      box(0.56, 0.05, 0.24, CHROME, 0, 0.44, 0.22), // crash bar
      box(0.44, 0.32, 0.05, '#b8d8f0', 0, 1.18, 0.55, -0.35), // tall police windscreen
      // dual saddlebags + side reflectors + rear strobe mast
      box(0.16, 0.28, 0.48, '#e6e8ec', 0.27, 0.66, -0.58),
      box(0.16, 0.28, 0.48, '#e6e8ec', -0.27, 0.66, -0.58),
      box(0.04, 0.06, 0.16, '#ff3322', 0.36, 0.68, -0.62),
      box(0.04, 0.06, 0.16, '#ff3322', -0.36, 0.68, -0.62),
      cyl(0.03, 0.035, 0.48, 6, DARK, 0, 1.04, -0.82),
      box(0.36, 0.11, 0.11, '#262830', 0, 1.24, -0.82), // dark strobe housing
    );
  }

  // painted bodywork
  const paintParts = [
    box(0.34, 0.24, 0.48, '#fff', 0, 0.86, 0.15, -0.05), // tank
    box(0.28, 0.14, 0.44, '#fff', 0, 0.85, -0.66, 0.18), // tail cowl
  ];
  if (isRat) {
    paintParts.push(box(0.3, 0.16, 0.26, '#fff', 0, 0.83, 0.22, 0.1));
  } else if (isSport) {
    paintParts.push(
      box(0.42, 0.34, 0.32, '#fff', 0, 0.88, 0.56, -0.38),
      box(0.42, 0.3, 0.42, '#fff', 0, 0.66, 0.22, -0.15),
    );
  } else if (isNitro) {
    paintParts.push(
      box(0.44, 0.3, 0.4, '#fff', 0, 0.88, 0.6, -0.44), // aero nose
      box(0.46, 0.3, 0.46, '#fff', 0, 0.66, 0.24, -0.15), // side fairings
      box(0.36, 0.06, 0.16, '#fff', 0, 0.96, -0.86, 0.25), // tail wing
    );
  } else if (isCop) {
    paintParts.push(
      box(0.5, 0.36, 0.34, '#fff', 0, 0.9, 0.56, -0.3),
      box(0.46, 0.26, 0.34, '#1b2a4a', 0, 0.64, 0.32, -0.1), // blue police lower fairing
      box(0.36, 0.06, 0.32, '#1b2a4a', 0, 0.96, 0.15), // tank stripe
    );
  }

  // steering fork group (pivots around (0, 0, 0.54) in bike space)
  const forkFrameParts = [
    cyl(0.032, 0.032, 0.68, 7, forkCol, 0.1, 0.62, 0.1, -0.32),
    cyl(0.032, 0.032, 0.68, 7, forkCol, -0.1, 0.62, 0.1, -0.32),
    box(0.28, 0.05, 0.09, DARK, 0, 0.92, -0.01),
    // handlebars with grips at (±0.34, 0.98, -0.04) relative to fork pivot (0,0,0.54)
    box(0.72, 0.042, 0.042, DARK, 0, 0.98, -0.04),
    box(0.14, 0.055, 0.055, '#111', 0.32, 0.98, -0.04),
    box(0.14, 0.055, 0.055, '#111', -0.32, 0.98, -0.04),
    // headlight bucket
    box(0.22, 0.15, 0.14, DARK, 0, 0.9, 0.16),
  ];
  const forkPaintParts = [box(0.18, 0.05, 0.36, '#fff', 0, 0.67, 0.2, 0.05)]; // front fender

  const wFront = spokedWheelGeo(0.33, 0.13, isNitro || isSport);
  const wRear = spokedWheelGeo(0.34, 0.17, isNitro || isSport);

  bikeGeoCache[style] = {
    frame: merge(frameParts),
    paint: merge(paintParts),
    forkFrame: merge(forkFrameParts),
    forkPaint: merge(forkPaintParts),
    wFront,
    wRear,
  };
  return bikeGeoCache[style];
}

// ---------- articulated rider parts ----------
let riderGeo = null;
function riderGeos() {
  if (riderGeo) return riderGeo;
  riderGeo = {
    torso: merge([
      box(0.42, 0.56, 0.26, '#fff', 0, 0.28, 0),
      box(0.44, 0.09, 0.28, '#28282c', 0, 0.04, 0), // belt
      box(0.1, 0.07, 0.04, CHROME, 0, 0.04, 0.15), // buckle
      box(0.46, 0.12, 0.28, '#fff', 0, 0.5, 0), // shoulder yoke
      box(0.14, 0.38, 0.03, '#e8e8e8', 0, 0.31, -0.135), // back racing stripe
    ]),
    head: merge([
      box(0.28, 0.28, 0.32, '#fff', 0, 0.16, 0.01),
      box(0.26, 0.1, 0.28, '#fff', 0, 0.31, 0.0), // helmet dome crown
      box(0.25, 0.12, 0.06, '#0d1218', 0, 0.18, 0.165), // tinted visor
      box(0.22, 0.025, 0.02, '#4a6a82', 0, 0.22, 0.19), // visor glint
      box(0.11, 0.1, 0.11, '#222', 0, 0.02, 0), // neck collar
    ]),
    upperArm: merge([
      box(0.13, 0.13, 0.28, '#fff', 0, 0, 0.135),
      box(0.145, 0.145, 0.08, '#282a30', 0, 0, 0.25), // elbow pad
    ]),
    foreArm: merge([
      box(0.115, 0.115, 0.24, '#fff', 0, 0, 0.12),
      box(0.13, 0.125, 0.13, '#18181c', 0, 0, 0.26), // leather glove / fist
    ]),
    thigh: merge([
      box(0.16, 0.35, 0.17, '#28364c', 0, -0.175, 0),
      box(0.175, 0.1, 0.19, '#1d2026', 0, -0.33, 0.02), // knee pad
    ]),
    shin: merge([
      box(0.14, 0.34, 0.15, '#243044', 0, -0.17, 0),
      box(0.16, 0.14, 0.26, '#141416', 0, -0.35, 0.05), // riding boot
    ]),
  };
  return riderGeo;
}

// ---------- weapons (grip centered at (0,0,0), extending +Z) ----------
const weaponGeoCache = {};
export function weaponGeo(id) {
  if (weaponGeoCache[id]) return weaponGeoCache[id];
  const w = WEAPONS[id] || {
    color: id === 'crowbar' ? '#c83228' : '#7b848e',
  };
  let g;
  if (id === 'chain') {
    const links = [];
    links.push(cyl(0.028, 0.028, 0.16, 6, '#1a1a1d', 0, 0, 0.04, Math.PI / 2));
    for (let i = 0; i < 7; i++) {
      links.push(box(0.065, 0.055, 0.12, i % 2 ? '#c4cdd6' : w.color, 0, -i * 0.012, 0.15 + i * 0.105));
    }
    g = merge(links);
  } else if (id === 'pipe') {
    g = merge([
      cyl(0.036, 0.036, 0.78, 8, w.color, 0, 0, 0.36, Math.PI / 2),
      cyl(0.046, 0.046, 0.14, 8, '#2a2e34', 0, 0, 0.04, Math.PI / 2), // grip wrap
      cyl(0.046, 0.046, 0.09, 8, '#8d9aa4', 0, 0, 0.76, Math.PI / 2), // coupler tip
    ]);
  } else if (id === 'baton') {
    g = merge([
      cyl(0.032, 0.032, 0.62, 8, w.color, 0, 0, 0.28, Math.PI / 2),
      box(0.045, 0.13, 0.045, '#2b2b30', 0, -0.06, 0.1), // tonfa side handle
      cyl(0.034, 0.034, 0.05, 8, CHROME, 0, 0, 0.59, Math.PI / 2),
    ]);
  } else if (id === 'crowbar') {
    g = merge([
      box(0.045, 0.045, 0.68, w.color, 0, 0, 0.32),
      box(0.045, 0.16, 0.05, '#c4cdd6', 0, 0.06, 0.68, 0.35), // hooked claw
      box(0.05, 0.05, 0.16, '#1c1d22', 0, 0, 0.04),
    ]);
  } else {
    // club
    g = merge([
      cyl(0.035, 0.028, 0.28, 8, '#30241c', 0, 0, 0.1, Math.PI / 2),
      cyl(0.058, 0.036, 0.5, 8, w.color, 0, 0, 0.48, Math.PI / 2),
      cyl(0.059, 0.059, 0.04, 8, '#e6d6b0', 0, 0, 0.69, Math.PI / 2),
    ]);
  }
  return (weaponGeoCache[id] = g);
}

// ---------- BikeModel ----------
export class BikeModel {
  constructor({ paint = '#c84a28', jacket = '#1d1f24', helmet = '#f2f2f2', cop = false, style = 'sport' } = {}) {
    const actualStyle = cop ? 'cop' : style || 'sport';
    this.style = actualStyle;
    const bg = bikeGeos(actualStyle);
    const rg = riderGeos();
    const sh = bikeShared();
    const pm = paintMat(paint);

    this.root = new THREE.Group();
    this.root.rotation.order = 'YXZ';
    this.lean = new THREE.Group();
    this.lean.rotation.order = 'YXZ';
    this.root.add(this.lean);

    // static chassis + bodywork
    this.lean.add(new THREE.Mesh(bg.frame, vcMat), new THREE.Mesh(bg.paint, pm));

    // steering fork + front wheel
    this.fork = new THREE.Group();
    this.fork.position.set(0, 0, 0.54);
    this.fork.add(new THREE.Mesh(bg.forkFrame, vcMat), new THREE.Mesh(bg.forkPaint, pm));
    this.wheelF = new THREE.Mesh(bg.wFront, vcMat);
    this.wheelF.position.set(0, 0.33, 0.2);
    this.fork.add(this.wheelF);

    // glowing headlight lens
    const headLens = new THREE.Mesh(sh.headGeo, sh.headMat);
    headLens.position.set(0, 0.9, 0.24);
    this.fork.add(headLens);
    this.lean.add(this.fork);

    // rear spinning wheel
    this.wheelR = new THREE.Mesh(bg.wRear, vcMat);
    this.wheelR.position.set(0, 0.34, -0.7);
    this.lean.add(this.wheelR);

    // dynamic brake / taillight
    this.tailMesh = new THREE.Mesh(sh.tailGeo, sh.tailDim);
    this.tailMesh.position.set(0, actualStyle === 'cop' ? 0.84 : 0.88, -0.94);
    this.lean.add(this.tailMesh);

    // twin nitro exhaust flames (hidden unless burning nitro)
    this.nitroL = new THREE.Group();
    this.nitroR = new THREE.Group();
    this.nitroL.add(new THREE.Mesh(sh.nitroGeo, sh.nitroMat), new THREE.Mesh(sh.nitroCoreGeo, sh.nitroCoreMat));
    this.nitroR.add(new THREE.Mesh(sh.nitroGeo, sh.nitroMat), new THREE.Mesh(sh.nitroCoreGeo, sh.nitroCoreMat));
    this.nitroL.position.set(0.21, 0.48, -0.9);
    this.nitroR.position.set(-0.21, 0.48, -0.9);
    this.nitroL.visible = false;
    this.nitroR.visible = false;
    this.lean.add(this.nitroL, this.nitroR);

    // subtle headlight ground pool (pivot at axle-center cancels wheelie/dive pitch so beam hugs tarmac)
    this.headPoolPivot = new THREE.Group();
    this.headPool = new THREE.Mesh(sh.poolGeo, sh.headPoolMat);
    this.headPool.scale.set(2.4, 1, 7.5);
    this.headPool.position.set(0, 0.05, 4.4);
    this.headPool.renderOrder = 2;
    this.headPool.visible = false;
    this.headPoolPivot.add(this.headPool);
    this.root.add(this.headPoolPivot);

    // police strobes & ground light pool (shared geometries & materials!)
    if (cop) {
      this.lightR = new THREE.Mesh(sh.copBulbGeo, sh.copRedMat);
      this.lightB = new THREE.Mesh(sh.copBulbGeo, sh.copBlueMat);
      this.lightR.position.set(0.11, 1.24, -0.82);
      this.lightB.position.set(-0.11, 1.24, -0.82);
      this.lean.add(this.lightR, this.lightB);

      this.copPool = new THREE.Mesh(sh.poolGeo, sh.copPoolRed);
      this.copPool.scale.set(5.5, 1, 8.0);
      this.copPool.position.set(0, 0.06, 0.4);
      this.copPool.renderOrder = 2;
      this.copPool.visible = false;
      this.root.add(this.copPool);
    }

    // articulated rider
    const jm = paintMat(jacket);
    const rider = (this.rider = new THREE.Group());
    rider.rotation.order = 'YXZ';
    this.torso = new THREE.Group();
    this.torso.rotation.order = 'YXZ';
    this.torso.add(new THREE.Mesh(rg.torso, jm));

    this.head = new THREE.Group();
    this.head.rotation.order = 'YXZ';
    this.head.position.set(0, 0.56, 0.02);
    this.head.add(new THREE.Mesh(rg.head, paintMat(helmet)));
    this.torso.add(this.head);
    rider.add(this.torso);

    this.armL = new THREE.Group();
    this.armR = new THREE.Group();
    this.armL.position.set(0.26, 0.52, 0.02);
    this.armR.position.set(-0.26, 0.52, 0.02);
    this.armL.add(new THREE.Mesh(rg.upperArm, jm));
    this.armR.add(new THREE.Mesh(rg.upperArm, jm));

    this.foreL = new THREE.Group();
    this.foreR = new THREE.Group();
    this.foreL.position.set(0, 0, 0.27);
    this.foreR.position.set(0, 0, 0.27);
    this.foreL.add(new THREE.Mesh(rg.foreArm, jm));
    this.foreR.add(new THREE.Mesh(rg.foreArm, jm));
    this.armL.add(this.foreL);
    this.armR.add(this.foreR);
    this.torso.add(this.armL, this.armR);

    this.legL = new THREE.Group();
    this.legR = new THREE.Group();
    this.legL.position.set(0.14, 0.02, 0);
    this.legR.position.set(-0.14, 0.02, 0);
    this.legL.add(new THREE.Mesh(rg.thigh, vcMat));
    this.legR.add(new THREE.Mesh(rg.thigh, vcMat));

    this.shinL = new THREE.Group();
    this.shinR = new THREE.Group();
    this.shinL.position.set(0, -0.34, 0);
    this.shinR.position.set(0, -0.34, 0);
    this.shinL.add(new THREE.Mesh(rg.shin, vcMat));
    this.shinR.add(new THREE.Mesh(rg.shin, vcMat));
    this.legL.add(this.shinL);
    this.legR.add(this.shinR);
    rider.add(this.legL, this.legR);

    this.weaponMesh = null;
    this.weaponId = null;
    this._wheelRot = 0;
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

  setBraking(on) {
    const sh = bikeShared();
    const target = on ? sh.tailBright : sh.tailDim;
    if (this.tailMesh.material !== target) this.tailMesh.material = target;
  }

  setNitro(on, t = 0) {
    this.nitroL.visible = on && this.style !== 'rat';
    this.nitroR.visible = on;
    if (on) {
      const f = 0.82 + Math.abs(Math.sin(t * 42)) * 0.45;
      this.nitroL.scale.set(1, 1, f);
      this.nitroR.scale.set(1, 1, f * (0.9 + Math.cos(t * 37) * 0.1));
    }
  }

  setWheels(v, dt, steer = 0) {
    this._wheelRot += (v * dt) / 0.335;
    this.wheelF.rotation.x = this._wheelRot;
    this.wheelR.rotation.x = this._wheelRot;
    this.fork.rotation.y = steer;
  }

  setCopLights(chase, t) {
    if (!this.lightR) return;
    const sh = bikeShared();
    if (!chase) {
      this.lightR.visible = false;
      this.lightB.visible = false;
      if (this.copPool) this.copPool.visible = false;
      return;
    }
    const ph = Math.floor(t * 9) % 2;
    this.lightR.visible = ph === 0;
    this.lightB.visible = ph === 1;
    if (this.copPool) {
      this.copPool.visible = true;
      this.copPool.material = ph === 0 ? sh.copPoolRed : sh.copPoolBlue;
    }
  }

  setWeapon(id) {
    if (id === this.weaponId) return;
    if (this.weaponMesh && this.weaponMesh.parent) this.weaponMesh.parent.remove(this.weaponMesh);
    this.weaponMesh = null;
    this.weaponId = id;
    if (id) {
      this.weaponMesh = new THREE.Mesh(weaponGeo(id), vcMat);
      this.weaponMesh.position.set(0, 0, 0.27);
      this.foreR.add(this.weaponMesh);
    }
  }

  // hand the weapon to the arm that swings
  weaponTo(side) {
    if (!this.weaponMesh) return;
    const fore = side > 0 ? this.foreR : this.foreL;
    if (this.weaponMesh.parent !== fore) fore.add(this.weaponMesh);
  }

  // pose: 'ride' with attack phase, 'fly', 'lie', 'run', 'mount', 'stand'
  pose(kind, t, atk, opts = null) {
    const { rider, torso, head, armL, armR, foreL, foreR, legL, legR, shinL, shinR } = this;
    const steer = opts?.steer || 0;
    const lean = opts?.lean || 0;
    const wheelie = opts?.wheelie || 0;
    const hitT = opts?.hitT || 0;
    const blockT = opts?.blockT || 0;
    const charge = opts?.charge || 0;
    const crouch = opts?.crouch || 0;

    // neutral riding baseline (hands land on grips, boots on pegs)
    torso.rotation.set(0.54 + crouch * 0.14 + wheelie * 0.12, 0, 0);
    head.rotation.set(-0.32 - crouch * 0.08, -steer * 0.32, 0);
    armL.rotation.set(0.1, 0.16, 0);
    armR.rotation.set(0.1, -0.16, 0);
    foreL.rotation.set(-0.36, 0, 0);
    foreR.rotation.set(-0.36, 0, 0);
    legL.rotation.set(-0.95, 0, 0.26);
    legR.rotation.set(-0.95, 0, -0.26);
    shinL.rotation.set(1.35, 0, 0);
    shinR.rotation.set(1.35, 0, 0);

    if (this.weaponMesh) {
      this.weaponMesh.rotation.set(0, 0, 0);
    }

    if (kind === 'ride') {
      // rider hangs off seat slightly into corner
      rider.position.set(-lean * 0.14, 0.8, -0.22);
      torso.rotation.z = lean * 0.18;

      // idle weapon or active hold-to-charge windup before release
      if (!atk && charge > 0.05) {
        const side = opts?.chargeSide || 1;
        const s = -side;
        const arm = side > 0 ? armR : armL;
        const fore = side > 0 ? foreR : foreL;
        const ch = Math.min(1, charge);
        if (this.weaponMesh) this.weaponTo(side);
        arm.rotation.set(-1.1 - ch * 0.6, s * (0.35 + ch * 0.25), 0);
        fore.rotation.set(-0.95 + ch * 0.15, 0, 0);
        torso.rotation.y = -s * (0.18 + ch * 0.22);
        head.rotation.y = s * 0.35;
      } else if (!atk && this.weaponMesh) {
        this.weaponTo(1);
        armR.rotation.set(0.18, -0.24, 0);
        foreR.rotation.set(-0.78, 0, 0);
        this.weaponMesh.rotation.set(-0.55, 0, 0);
      }

      if (blockT > 0) {
        // guard forearms raised across helmet/chest
        armL.rotation.set(-0.45, -0.28, 0.15);
        armR.rotation.set(-0.45, 0.28, -0.15);
        foreL.rotation.set(-1.35, 0, 0);
        foreR.rotation.set(-1.35, 0, 0);
        torso.rotation.x += 0.12;
      }

      if (atk) {
        const side = atk.side; // +1 right, -1 left
        const arm = side > 0 ? armR : armL;
        const fore = side > 0 ? foreR : foreL;
        const p = Math.min(1, atk.t / Math.max(0.01, atk.time));
        const s = -side; // world X sign (+1 left, -1 right)

        if (atk.kind === 'kick') {
          const k = p < 0.3 ? p / 0.3 : p < 0.62 ? 1 : 1 - (p - 0.62) / 0.38;
          const leg = side > 0 ? legR : legL;
          const shin = side > 0 ? shinR : shinL;
          leg.rotation.set(-0.45 + k * 0.35, 0, s * (0.26 + k * 1.18));
          shin.rotation.set(1.35 * (1 - k * 0.9), 0, 0);
          // counter-lean torso away from the kicking leg
          torso.rotation.z += s * k * 0.28;
          head.rotation.y = s * k * 0.5;
        } else if (atk.kind === 'swing') {
          this.weaponTo(side);
          const ch = charge > 0 ? Math.min(1, charge) : 0;
          if (ch > 0 && p < 0.38) {
            // heavy charged windup coil
            arm.rotation.set(-1.35 - ch * 0.35, s * 0.45, 0);
            fore.rotation.set(-0.85, 0, 0);
            torso.rotation.y = -s * (0.25 + ch * 0.2);
          } else if (p < 0.35) {
            const k = p / 0.35;
            arm.rotation.set(0.1 - k * 1.45, s * (0.16 + k * 0.35), 0);
            fore.rotation.set(-0.36 - k * 0.55, 0, 0);
            torso.rotation.y = -s * k * 0.22;
          } else if (p < 0.62) {
            const k = (p - 0.35) / 0.27;
            arm.rotation.set(-1.35 + k * 1.55, s * (0.51 + k * 0.95), 0);
            fore.rotation.set(-0.91 + k * 0.78, 0, 0);
            torso.rotation.y = s * (-0.22 + k * 0.58);
          } else {
            const k = (p - 0.62) / 0.38;
            arm.rotation.set(0.2 - k * 0.1, s * (1.46 - k * 1.3), 0);
            fore.rotation.set(-0.13 - k * 0.23, 0, 0);
            torso.rotation.y = s * (0.36 * (1 - k));
          }
          head.rotation.y = s * 0.45;
        } else {
          // punch: chamber elbow then snap straight out sideways
          if (p < 0.22) {
            const k = p / 0.22;
            arm.rotation.set(0.1 + k * 0.35, s * (0.16 + k * 0.3), 0);
            fore.rotation.set(-0.36 - k * 1.25, 0, 0);
            torso.rotation.y = -s * k * 0.15;
          } else if (p < 0.56) {
            const k = (p - 0.22) / 0.34;
            arm.rotation.set(0.45 - k * 0.42, s * (0.46 + k * 0.92), 0);
            fore.rotation.set(-1.61 + k * 1.48, 0, 0);
            torso.rotation.y = s * (-0.15 + k * 0.42);
          } else {
            const k = (p - 0.56) / 0.44;
            arm.rotation.set(0.03 + k * 0.07, s * (1.38 - k * 1.22), 0);
            fore.rotation.set(-0.13 - k * 0.23, 0, 0);
            torso.rotation.y = s * (0.27 * (1 - k));
          }
          head.rotation.y = s * 0.4;
        }
      }

      if (hitT > 0) {
        const rec = Math.sin((hitT / 0.3) * Math.PI);
        torso.rotation.x -= rec * 0.34;
        head.rotation.x -= rec * 0.42;
      }
    } else if (kind === 'fly') {
      const fl = Math.sin(t * 14);
      torso.rotation.set(0.15, fl * 0.2, 0);
      head.rotation.set(0.1, 0, 0);
      armL.rotation.set(-1.7 + fl * 0.45, 0.55, 0);
      armR.rotation.set(-1.7 - fl * 0.45, -0.55, 0);
      foreL.rotation.set(-0.4, 0, 0);
      foreR.rotation.set(-0.4, 0, 0);
      legL.rotation.set(-0.35 + fl * 0.4, 0, 0.45);
      legR.rotation.set(0.25 - fl * 0.4, 0, -0.45);
      shinL.rotation.set(0.55, 0, 0);
      shinR.rotation.set(0.65, 0, 0);
    } else if (kind === 'lie') {
      torso.rotation.set(0.05, 0, 0);
      head.rotation.set(0.15, 0.2, 0);
      armL.rotation.set(0.6, 1.05, 0);
      armR.rotation.set(0.5, -1.2, 0);
      foreL.rotation.set(-0.6, 0, 0);
      foreR.rotation.set(-0.7, 0, 0);
      legL.rotation.set(-0.1, 0, 0.28);
      legR.rotation.set(0.15, 0, -0.22);
      shinL.rotation.set(0.4, 0, 0);
      shinR.rotation.set(0.6, 0, 0);
    } else if (kind === 'run') {
      const sw = Math.sin(t * 13);
      torso.rotation.set(0.28, sw * 0.14, 0);
      head.rotation.set(-0.18, 0, 0);
      armL.rotation.set(0.95 + sw * 0.85, 0.14, 0);
      armR.rotation.set(0.95 - sw * 0.85, -0.14, 0);
      foreL.rotation.set(-1.35, 0, 0);
      foreR.rotation.set(-1.35, 0, 0);
      legL.rotation.set(sw * 0.85 - 0.15, 0, 0.06);
      legR.rotation.set(-sw * 0.85 - 0.15, 0, -0.06);
      shinL.rotation.set(Math.max(0.1, -sw * 0.9 + 0.45), 0, 0);
      shinR.rotation.set(Math.max(0.1, sw * 0.9 + 0.45), 0, 0);
    } else if (kind === 'mount') {
      const p = Math.min(1, Math.max(0, opts?.mountP || 0));
      torso.rotation.set(0.15 + p * 0.4, 0, 0);
      head.rotation.set(-0.15, 0, 0);
      armL.rotation.set(0.5 - p * 0.4, 0.2, 0);
      armR.rotation.set(0.5 - p * 0.4, -0.2, 0);
      foreL.rotation.set(-0.5, 0, 0);
      foreR.rotation.set(-0.5, 0, 0);
      legL.rotation.set(-0.9 * p, 0, 0.2 + (1 - p) * 0.7);
      legR.rotation.set(-0.9 * p, 0, -0.25);
      shinL.rotation.set(0.8 * p + 0.3, 0, 0);
      shinR.rotation.set(0.9 * p + 0.3, 0, 0);
    } else {
      // stand
      torso.rotation.set(0.06, 0, 0);
      head.rotation.set(0, 0, 0);
      armL.rotation.set(1.25, 0.12, 0);
      armR.rotation.set(1.25, -0.12, 0);
      foreL.rotation.set(-0.35, 0, 0);
      foreR.rotation.set(-0.35, 0, 0);
      legL.rotation.set(0, 0, 0.06);
      legR.rotation.set(0, 0, -0.06);
      shinL.rotation.set(0.08, 0, 0);
      shinR.rotation.set(0.08, 0, 0);
    }
  }
}

// ---------- traffic vehicles & variants ----------
const CAR_PAINTS = ['#c8c8c8', '#2d4f8a', '#8a1f1f', '#e8e2d0', '#2f5d3a', '#d9a21b', '#3b3b40', '#6a7f99'];
export const carPaint = (i) => paintMat(CAR_PAINTS[i % CAR_PAINTS.length]);

let carGeo = null;
let sharedCarMats = null;
export function carSharedMats() {
  if (sharedCarMats) return sharedCarMats;
  sharedCarMats = {
    tailDim: new THREE.MeshBasicMaterial({ color: '#a81212' }),
    tailBright: new THREE.MeshBasicMaterial({ color: '#ff3222' }),
    taxiMat: paintMat('#eab318'),
  };
  return sharedCarMats;
}

export function carGeos() {
  if (carGeo) return carGeo;
  const GL = '#1c2832',
    W = TYRE,
    BM = '#24262b';
  const wheels = (x, zf, zr, r = 0.34, w = 0.24) => [
    carWheel(r, w, W, x, r, zf),
    carWheel(r, w, W, -x, r, zf),
    carWheel(r, w, W, x, r, zr),
    carWheel(r, w, W, -x, r, zr),
    carWheel(r * 0.56, w + 0.02, '#9ea6b0', x, r, zf),
    carWheel(r * 0.56, w + 0.02, '#9ea6b0', -x, r, zf),
    carWheel(r * 0.56, w + 0.02, '#9ea6b0', x, r, zr),
    carWheel(r * 0.56, w + 0.02, '#9ea6b0', -x, r, zr),
  ];
  const headlights = (w, y, zf) => [
    box(0.32, 0.14, 0.05, '#fff6cc', w, y, zf),
    box(0.32, 0.14, 0.05, '#fff6cc', -w, y, zf),
    box(0.55, 0.16, 0.04, '#181a1e', 0, y - 0.03, zf - 0.01), // grille
  ];
  const tailGeo = (w, y, zr) =>
    merge([box(0.34, 0.12, 0.05, '#fff', w, y, zr), box(0.34, 0.12, 0.05, '#fff', -w, y, zr)]);

  const makeSedanDark = (taxi = false) => {
    const parts = [
      box(1.62, 0.36, 1.72, GL, 0, 1.16, -0.35),
      box(1.48, 0.36, 0.04, GL, 0, 1.1, 0.8, -0.52), // angled windshield
      box(1.48, 0.34, 0.04, GL, 0, 1.12, -1.4, 0.45), // rear window
      box(0.14, 0.08, 0.1, BM, 0.92, 0.98, 0.45), // side mirrors
      box(0.14, 0.08, 0.1, BM, -0.92, 0.98, 0.45),
      ...wheels(0.84, 1.4, -1.4),
      ...headlights(0.62, 0.72, 2.26),
      box(1.86, 0.18, 4.55, BM, 0, 0.36, 0),
    ];
    if (taxi) {
      parts.push(box(0.55, 0.16, 0.24, '#ffe57a', 0, 1.48, 0.15)); // taxi roof sign
      for (let i = 0; i < 6; i++) {
        parts.push(box(1.86, 0.08, 0.32, i % 2 ? '#18181c' : '#f2f2f2', 0, 0.72, -1.6 + i * 0.64));
      }
    }
    return merge(parts);
  };

  carGeo = {
    sedan: {
      len: 4.5,
      wid: 1.85,
      paint: merge([box(1.82, 0.58, 4.5, '#fff', 0, 0.62, 0), box(1.58, 0.48, 2.15, '#fff', 0, 1.14, -0.32)]),
      dark: makeSedanDark(false),
      tail: tailGeo(0.62, 0.72, -2.26),
    },
    taxi: {
      len: 4.5,
      wid: 1.85,
      paint: merge([box(1.82, 0.58, 4.5, '#fff', 0, 0.62, 0), box(1.58, 0.48, 2.15, '#fff', 0, 1.14, -0.32)]),
      dark: makeSedanDark(true),
      tail: tailGeo(0.62, 0.72, -2.26),
    },
    sports: {
      len: 4.5,
      wid: 1.88,
      paint: merge([
        box(1.86, 0.46, 4.5, '#fff', 0, 0.52, 0),
        box(1.52, 0.38, 1.9, '#fff', 0, 0.94, -0.25),
        box(1.76, 0.06, 0.26, '#fff', 0, 0.98, -2.02, 0.15), // rear wing
      ]),
      dark: merge([
        box(1.56, 0.3, 1.62, GL, 0, 0.96, -0.28),
        box(1.44, 0.3, 0.04, GL, 0, 0.93, 0.72, -0.62),
        box(0.08, 0.22, 0.12, BM, 0.68, 0.86, -2.0),
        box(0.08, 0.22, 0.12, BM, -0.68, 0.86, -2.0),
        ...wheels(0.86, 1.4, -1.4, 0.33),
        ...headlights(0.66, 0.58, 2.26),
        box(1.88, 0.15, 4.55, BM, 0, 0.3, 0),
      ]),
      tail: tailGeo(0.66, 0.6, -2.26),
    },
    van: {
      len: 5.2,
      wid: 2.0,
      paint: merge([box(2.0, 1.72, 5.2, '#fff', 0, 1.32, 0)]),
      dark: merge([
        // side window stopped before front face (z=1.55..2.52) to eliminate z-fighting
        box(2.03, 0.54, 0.96, GL, 0, 1.72, 2.04),
        box(1.88, 0.52, 0.04, GL, 0, 1.7, 2.61),
        box(1.84, 0.06, 3.0, '#3a3d42', 0, 2.21, -0.4), // roof rack
        ...wheels(0.92, 1.7, -1.7, 0.38),
        ...headlights(0.7, 0.8, 2.62),
        box(2.05, 0.24, 5.26, BM, 0, 0.42, 0),
      ]),
      tail: tailGeo(0.7, 0.8, -2.62),
    },
    bus: {
      len: 9.2,
      wid: 2.35,
      paint: merge([box(2.34, 2.4, 9.2, '#fff', 0, 1.65, 0), box(2.26, 0.14, 9.0, '#d8d8d8', 0, 2.86, 0)]),
      dark: merge([
        box(2.37, 0.78, 7.6, GL, 0, 1.98, 0.2),
        box(2.14, 0.92, 0.05, GL, 0, 1.95, 4.61),
        box(1.4, 0.22, 0.05, '#ffbb33', 0, 2.62, 4.61), // route header
        ...wheels(1.06, 2.9, -2.9, 0.45, 0.28),
        ...headlights(0.84, 0.88, 4.62),
        box(2.38, 0.32, 9.26, BM, 0, 0.45, 0),
      ]),
      tail: tailGeo(0.84, 0.88, -4.62),
    },
    pickup: {
      len: 5.0,
      wid: 1.95,
      paint: merge([
        box(1.95, 0.72, 5.0, '#fff', 0, 0.76, 0),
        box(1.84, 0.68, 1.75, '#fff', 0, 1.44, 0.65),
        box(0.12, 0.42, 2.2, '#fff', 0.91, 1.32, -1.35),
        box(0.12, 0.42, 2.2, '#fff', -0.91, 1.32, -1.35),
        box(1.88, 0.42, 0.12, '#fff', 0, 1.32, -2.44), // tailgate
      ]),
      dark: merge([
        box(1.87, 0.44, 1.4, GL, 0, 1.48, 0.58),
        box(1.76, 0.42, 0.05, GL, 0, 1.44, 1.54, -0.35), // angled windshield
        box(1.7, 0.06, 2.2, '#2a2a2e', 0, 1.13, -1.35),
        box(0.8, 0.35, 0.6, '#6a482c', -0.25, 1.32, -0.8), // cargo crate
        ...wheels(0.9, 1.6, -1.6, 0.4),
        ...headlights(0.66, 0.9, 2.51),
        box(1.98, 0.22, 5.06, BM, 0, 0.42, 0),
      ]),
      tail: tailGeo(0.66, 0.9, -2.51),
    },
    truck: {
      len: 12.5,
      wid: 2.5,
      paint: merge([box(2.4, 2.4, 2.3, '#fff', 0, 1.9, 5.0)]),
      dark: merge([
        box(2.5, 3.0, 9.6, '#dcd8cc', 0, 2.3, -1.3),
        // stopped before front face (z=5.15..6.10) so front windshield never z-fights
        box(2.43, 0.88, 0.92, GL, 0, 2.45, 5.62),
        box(2.18, 0.82, 0.05, GL, 0, 2.42, 6.16),
        cyl(0.08, 0.08, 2.4, 7, CHROME, 1.16, 2.4, 3.92), // exhaust stacks
        cyl(0.08, 0.08, 2.4, 7, CHROME, -1.16, 2.4, 3.92),
        box(0.2, 0.12, 0.12, '#ffaa22', 0.8, 3.16, 6.08), // cab roof markers
        box(0.2, 0.12, 0.12, '#ffaa22', 0, 3.16, 6.08),
        box(0.2, 0.12, 0.12, '#ffaa22', -0.8, 3.16, 6.08),
        ...wheels(1.05, 5.0, -4.6, 0.5, 0.3),
        carWheel(0.5, 0.3, W, 1.05, 0.5, -3.4),
        carWheel(0.5, 0.3, W, -1.05, 0.5, -3.4),
        box(2.42, 0.5, 12.2, BM, 0, 0.6, 0),
        ...headlights(0.9, 1.1, 6.17),
      ]),
      tail: tailGeo(0.9, 1.1, -6.12),
    },
    log: {
      len: 12.5,
      wid: 2.5,
      paint: merge([box(2.4, 2.4, 2.3, '#fff', 0, 1.9, 5.0)]),
      dark: merge([
        box(2.45, 0.3, 9.6, '#3a3228', 0, 1.05, -1.3), // flatbed
        // stacked timber logs
        cyl(0.36, 0.36, 9.2, 8, '#6f4b2b', 0.74, 1.52, -1.3, Math.PI / 2),
        cyl(0.36, 0.36, 9.2, 8, '#5f3f24', 0, 1.52, -1.3, Math.PI / 2),
        cyl(0.36, 0.36, 9.2, 8, '#6a4628', -0.74, 1.52, -1.3, Math.PI / 2),
        cyl(0.36, 0.36, 9.2, 8, '#7a5230', 0.38, 2.15, -1.3, Math.PI / 2),
        cyl(0.36, 0.36, 9.2, 8, '#644226', -0.38, 2.15, -1.3, Math.PI / 2),
        cyl(0.35, 0.35, 9.2, 8, '#754e2e', 0, 2.75, -1.3, Math.PI / 2),
        // log stakes
        box(0.1, 2.0, 0.14, '#c84a28', 1.18, 2.0, 1.5),
        box(0.1, 2.0, 0.14, '#c84a28', -1.18, 2.0, 1.5),
        box(0.1, 2.0, 0.14, '#c84a28', 1.18, 2.0, -4.1),
        box(0.1, 2.0, 0.14, '#c84a28', -1.18, 2.0, -4.1),
        box(2.43, 0.88, 0.92, GL, 0, 2.45, 5.62),
        box(2.18, 0.82, 0.05, GL, 0, 2.42, 6.16),
        cyl(0.08, 0.08, 2.4, 7, CHROME, 1.16, 2.4, 3.92),
        cyl(0.08, 0.08, 2.4, 7, CHROME, -1.16, 2.4, 3.92),
        ...wheels(1.05, 5.0, -4.6, 0.5, 0.3),
        carWheel(0.5, 0.3, W, 1.05, 0.5, -3.4),
        carWheel(0.5, 0.3, W, -1.05, 0.5, -3.4),
        box(2.42, 0.5, 12.2, BM, 0, 0.6, 0),
        ...headlights(0.9, 1.1, 6.17),
      ]),
      tail: tailGeo(0.9, 1.1, -6.12),
    },
  };
  return carGeo;
}

// ---------- roadside props, biome furniture, ramps, destructibles & hazards ----------
export function propGeos(def) {
  const g = {};
  const leaf = def.grass[0];
  const isCity = def.id === 'city';

  g.pine = merge([
    cyl(0.22, 0.34, 2.6, 6, '#563822', 0, 1.1, 0),
    cone(2.5, 3.5, 7, '#264d24', 0, 3.4, 0),
    cone(2.1, 3.2, 7, '#2e5d2a', 0, 5.2, 0),
    cone(1.6, 2.9, 7, '#386f32', 0, 6.9, 0),
    cone(1.0, 2.4, 7, '#43813a', 0, 8.4, 0),
  ]);

  g.tree = merge([
    cyl(0.24, 0.38, 3.8, 6, '#5a3d24', 0, 1.6, 0),
    ico(2.3, '#4c7b32', 0, 4.5, 0, 1.1, 0.85, 1.1),
    ico(1.7, '#5a8b3c', 1.1, 4.1, 0.6, 1.0, 0.8, 1.0),
    ico(1.6, '#436e2c', -1.0, 4.2, -0.5, 1.0, 0.85, 1.0),
  ]);

  const palm = [];
  for (let i = 0; i < 5; i++) {
    palm.push(cyl(0.2 - i * 0.02, 0.24 - i * 0.02, 1.6, 6, '#7a5a3a', i * 0.14, 0.6 + i * 1.45, 0));
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    palm.push(
      box(0.55, 0.08, 2.8, i % 2 ? '#3f8a3a' : '#4a9942', 0.6 + Math.sin(a) * 1.2, 7.2, Math.cos(a) * 1.2, 0.38, a, 0),
    );
  }
  palm.push(ico(0.32, '#5a3e24', 0.55, 6.85, 0.2), ico(0.3, '#4c321c', 0.72, 6.8, -0.2));
  g.palm = merge(palm);

  g.cactus = merge([
    cyl(0.32, 0.38, 3.7, 7, '#487638', 0, 1.65, 0),
    cyl(0.2, 0.2, 1.0, 6, '#487638', 0.62, 1.5, 0, 0, 0, Math.PI / 2),
    cyl(0.2, 0.2, 1.1, 6, '#4c7c3c', 0.95, 2.05, 0),
    cyl(0.18, 0.18, 0.8, 6, '#487638', -0.55, 2.0, 0, 0, 0, Math.PI / 2),
    cyl(0.18, 0.18, 0.9, 6, '#4c7c3c', -0.85, 2.45, 0),
  ]);

  const rockCol = def.id === 'canyon' ? '#a8573a' : isCity ? '#777' : '#85807a';
  const rockAlt = def.id === 'canyon' ? '#8c442c' : '#6d6964';
  g.rock = merge([
    dodec(1.25, rockCol, 0, 0.45, 0, 0.2, 0.4, 0, 1.25, 0.85, 1.05),
    dodec(0.85, rockAlt, 0.8, 0.25, 0.4, 0.4, 0.1, 0.2, 1.1, 0.75, 1.0),
  ]);

  g.shrub = merge([ico(1.05, leaf, 0, 0.55, 0, 1.35, 0.72, 1.3), ico(0.75, '#4c7432', 0.6, 0.4, 0.3, 1.1, 0.65, 1.1)]);

  g.pole = merge([
    cyl(0.14, 0.19, 9.4, 6, '#64482e', 0, 4.4, 0),
    box(2.4, 0.14, 0.14, '#5a4028', 0, 8.2, 0),
    cyl(0.05, 0.05, 0.2, 6, '#a8b8c8', 0.95, 8.35, 0),
    cyl(0.05, 0.05, 0.2, 6, '#a8b8c8', -0.95, 8.35, 0),
  ]);

  g.sign = merge([
    box(0.1, 2.8, 0.1, '#848890', -0.85, 1.2, 0),
    box(0.1, 2.8, 0.1, '#848890', 0.85, 1.2, 0),
    box(2.4, 1.35, 0.1, '#ebb824', 0, 2.65, 0),
    box(2.2, 1.15, 0.11, '#222226', 0, 2.65, 0),
    box(2.04, 1.0, 0.12, '#ebb824', 0, 2.65, 0),
    box(1.5, 0.2, 0.13, '#1d1d20', 0, 2.82, 0),
    box(1.0, 0.2, 0.13, '#1d1d20', 0, 2.48, 0),
  ]);

  g.chevron = merge([
    box(0.1, 2.4, 0.1, '#7c8088', 0, 1.0, 0),
    box(1.2, 1.5, 0.1, '#f0be20', 0, 2.15, 0),
    box(0.45, 0.18, 0.12, '#161618', -0.08, 2.42, 0, 0, 0, -0.65),
    box(0.45, 0.18, 0.12, '#161618', -0.08, 1.92, 0, 0, 0, 0.65),
  ]);

  g.fence = merge([
    box(0.14, 1.4, 0.14, '#7a5c3a', 0, 0.5, -2.5),
    box(0.14, 1.4, 0.14, '#7a5c3a', 0, 0.5, 0),
    box(0.06, 0.12, 5.0, '#8a6a44', 0, 0.96, 0),
    box(0.06, 0.12, 5.0, '#8a6a44', 0, 0.56, 0),
  ]);

  g.lamp = merge([
    cyl(0.1, 0.15, 7.2, 6, '#383b40', 0, 3.4, 0),
    box(0.1, 0.1, 1.6, '#383b40', -0.65, 6.95, 0, 0, Math.PI / 2, 0),
    box(0.58, 0.16, 0.34, '#fff4b8', -1.25, 6.86, 0),
  ]);

  g.barn = merge([
    box(8, 5.4, 12, '#9a2f24', 0, 2.4, 0),
    box(8.2, 0.28, 12.2, '#e8e0d0', 0, 5.0, 0),
    box(2.4, 3.2, 0.15, '#e8e0d0', 0, 1.6, 6.02),
    box(2.1, 2.9, 0.18, '#85241b', 0, 1.5, 6.04),
    place(finish(new THREE.CylinderGeometry(0.01, 5.8, 3, 4, 1), '#4a3a32'), 0, 6.5, 0, 0, Math.PI / 4, 0, 1, 1, 1.45),
    cyl(1.9, 1.9, 8.2, 8, '#b8b4aa', 6.4, 3.9, -2.0), // grain silo
    cone(2.05, 1.6, 8, '#7a8088', 6.4, 8.8, -2.0),
  ]);

  // city blocks: unit footprint, grounded with -0.25 skirt, dusk glowing windows + rooftop detail
  const bands = [box(1, 1.25, 1, isCity ? '#767c88' : '#fff', 0, 0.375, 0)];
  for (let i = 1; i < 8; i++) {
    const winCol = isCity ? (i % 2 === 1 ? '#fff4b8' : '#262d3a') : '#4a4f5a';
    bands.push(box(1.01, 0.045, 1.01, winCol, 0, i / 8, 0));
  }
  bands.push(box(1.02, 0.05, 1.02, '#24272c', 0, 0.025, 0));
  bands.push(box(0.45, 0.08, 0.45, '#3a3e46', 0.1, 1.04, 0.1)); // rooftop HVAC / penthouse
  g.building = merge(bands);

  // launch ramp (5.0m long x 3.0m wide x 0.95m high wedge along +Z, matching sim/layout.js)
  const rampA = Math.atan2(0.95, 5.0);
  g.ramp = merge([
    box(3.0, 0.12, 5.09, '#6e4e2e', 0, 0.435, 0, -rampA, 0, 0),
    box(2.8, 0.04, 0.72, '#f2c222', 0, 0.844, 1.915, -rampA, 0, 0),
    box(2.8, 0.04, 0.54, '#e83424', 0, 0.62, 0.737, -rampA, 0, 0),
    box(0.24, 0.9, 0.3, '#4a3620', -1.32, 0.45, 2.25),
    box(0.24, 0.9, 0.3, '#4a3620', 1.32, 0.45, 2.25),
    box(0.22, 0.56, 0.26, '#4a3620', -1.32, 0.28, 0.7),
    box(0.22, 0.56, 0.26, '#4a3620', 1.32, 0.28, 0.7),
  ]);

  // surface hazards & destructible props
  g.oil = cyl(1.25, 1.3, 0.025, 10, '#1c1426', 0, 0.02, 0, 0, 0, 0);
  g.gravel = merge([
    cyl(1.4, 1.45, 0.03, 9, def.dirt || '#a88c64', 0, 0.02, 0),
    dodec(0.14, '#7d684a', 0.5, 0.05, 0.4),
    dodec(0.12, '#9c825c', -0.6, 0.05, -0.3),
    dodec(0.11, '#6f5c42', 0.1, 0.05, -0.7),
  ]);
  g.cone = merge([
    box(0.55, 0.06, 0.55, '#1c1d22', 0, 0.03, 0),
    cone(0.22, 0.72, 8, '#ff5a18', 0, 0.4, 0),
    cyl(0.13, 0.16, 0.16, 8, '#f4f4f4', 0, 0.44, 0),
  ]);
  g.barrel = merge([
    cyl(0.38, 0.38, 0.95, 9, '#e65018', 0, 0.475, 0),
    cyl(0.4, 0.4, 0.24, 9, '#f2f2f2', 0, 0.5, 0),
    cyl(0.4, 0.4, 0.06, 9, '#222', 0, 0.92, 0),
  ]);
  g.crate = merge([
    box(0.86, 0.86, 0.86, '#9c6e3b', 0, 0.43, 0),
    box(0.9, 0.1, 0.9, '#78522a', 0, 0.8, 0),
    box(0.9, 0.1, 0.9, '#78522a', 0, 0.06, 0),
    box(0.9, 0.1, 0.14, '#78522a', 0, 0.43, 0, 0, 0, 0.78),
  ]);

  return g;
}
