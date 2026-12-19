// Sculpted PBR motorcycles & articulated riders + low-poly vertex-coloured traffic & biome props:
// 4 bike silhouettes (rat, sport, nitro, cop) with rounded profiled tires, alloy spokes, USD forks,
// curved fairings, clear windscreens, sculpted tanks/tails & chrome exhausts;
// anatomical athletic racers & police moto-officers with full-face helmets, glossy curved visors,
// aero speed-humps, shoulder armor, knee sliders & riding boots; plus procedural PMREM env maps.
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

// Smooth-shaded geometry finalizer (preserves vertex normals for silky PBR reflections!)
function smoothFinish(g, color) {
  if (!g.attributes.normal) g.computeVertexNormals();
  if (g.index) {
    const ni = g.toNonIndexed();
    g.dispose();
    g = ni;
  }
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (!g.attributes.normal) g.computeVertexNormals();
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

// Smooth sculpted PBR primitives
const sBox = (w, h, d, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) =>
  place(smoothFinish(new THREE.BoxGeometry(w, h, d), color), x, y, z, rx, ry, rz);
const sCyl = (rt, rb, h, seg, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, open = false) =>
  place(smoothFinish(new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), color), x, y, z, rx, ry, rz);
const sSph = (r, wSeg, hSeg, color, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) =>
  place(smoothFinish(new THREE.SphereGeometry(r, wSeg, hSeg), color), x, y, z, rx, ry, rz, sx, sy, sz);
const sCap = (r, len, capSeg, radSeg, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  place(smoothFinish(new THREE.CapsuleGeometry(r, len, capSeg, radSeg), color), x, y, z, rx, ry, rz, sx, sy, sz);
const sTorus = (r, tube, radSeg, tubSeg, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) =>
  place(smoothFinish(new THREE.TorusGeometry(r, tube, radSeg, tubSeg), color), x, y, z, rx, ry, rz);
const sLathe = (pts, seg, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
  const vecs = pts.map(([r, py]) => new THREE.Vector2(Math.max(0.001, r), py));
  const g = new THREE.LatheGeometry(vecs, seg);
  g.computeVertexNormals();
  return place(smoothFinish(g, color), x, y, z, rx, ry, rz, sx, sy, sz);
};
const sExtrude = (shapePts, depth, bevel, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
  const sh = new THREE.Shape();
  sh.moveTo(shapePts[0][0], shapePts[0][1]);
  for (let i = 1; i < shapePts.length; i++) {
    const p = shapePts[i];
    if (p.length === 4) sh.quadraticCurveTo(p[0], p[1], p[2], p[3]);
    else sh.lineTo(p[0], p[1]);
  }
  sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 8,
  });
  g.translate(0, 0, -depth * 0.5);
  g.computeVertexNormals();
  return place(smoothFinish(g, color), x, y, z, rx, ry, rz);
};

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

// Low-poly materials for traffic & roadside props (untouched for crisp arcade look + speed)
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

// Procedural PBR environment reflection map (PMREM over a compact sky/sun or studio scene)
export function createEnvMap(renderer, opts = {}) {
  const envScene = new THREE.Scene();
  const isStudio = !!opts.studio;
  const isDusk = !!opts.dusk;
  const skyTop = new THREE.Color(opts.skyTop || (isStudio ? '#3a4660' : '#3a74c4'));
  const skyBot = new THREE.Color(opts.skyBot || (isStudio ? '#1b202b' : '#cfe2f5'));
  const ground = new THREE.Color(opts.ground || (isStudio ? '#181a22' : '#4a5248'));
  const sunCol = new THREE.Color(opts.sun || (isStudio ? '#fff4dc' : '#fff7e0'));

  const domeGeo = new THREE.SphereGeometry(20, 20, 14);
  const pos = domeGeo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const ny = pos.getY(i) / 20;
    if (ny >= 0) tmp.copy(skyBot).lerp(skyTop, Math.pow(ny, 0.55));
    else tmp.copy(skyBot).lerp(ground, Math.min(1, Math.pow(-ny, 0.45) * 1.15));
    cols[i * 3] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  domeGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const domeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  const tempGeos = [domeGeo];
  const tempMats = [domeMat];

  const addPanel = (w, h, color, intensity, x, y, z) => {
    const g = new THREE.PlaneGeometry(w, h);
    const col = new THREE.Color(color).multiplyScalar(intensity);
    const m = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
    tempGeos.push(g);
    tempMats.push(m);
  };

  if (isStudio) {
    // crisp overhead softbox + warm key + cool rim strips for glossy showroom bikes
    addPanel(14, 5, '#ffffff', 1.85, 0, 12, 2);
    addPanel(8, 5, '#ffe8c2', 2.2, 10, 6, 8);
    addPanel(9, 4, '#8ab8ff', 1.5, -11, 5, -7);
    addPanel(16, 2.2, '#dde6f5', 1.0, 0, 2.5, -13);
  } else {
    const sd = opts.sunDir || new THREE.Vector3(0.45, 0.65, 0.55);
    const nsd = sd.clone().normalize();
    const sunG = new THREE.CircleGeometry(isDusk ? 2.4 : 2.8, 16);
    const sunM = new THREE.MeshBasicMaterial({
      color: sunCol.clone().multiplyScalar(isDusk ? 2.6 : 3.2),
      side: THREE.DoubleSide,
    });
    const sunMesh = new THREE.Mesh(sunG, sunM);
    sunMesh.position.copy(nsd).multiplyScalar(17);
    sunMesh.lookAt(0, 0, 0);
    envScene.add(sunMesh);
    tempGeos.push(sunG);
    tempMats.push(sunM);

    // soft horizon cloud highlights so curved helmets & visors get natural gleaming bands
    addPanel(14, 3.2, isDusk ? '#ff9d70' : '#f4f8ff', isDusk ? 1.15 : 1.35, -9, 7, 10);
    addPanel(12, 2.5, isDusk ? '#6882c8' : '#e4f0ff', isDusk ? 0.95 : 1.15, 11, 6, -9);
    addPanel(10, 2.2, isDusk ? '#c86894' : '#ffffff', isDusk ? 0.9 : 1.0, 0, 14, -4);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromScene(envScene, 0.025);
  pmrem.dispose();
  for (const g of tempGeos) g.dispose();
  for (const m of tempMats) m.dispose();
  return rt;
}

// Shared PBR materials for sculpted bikes, helmets, visors, chrome, rubber, leather & cops
const bikeTrimMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  metalness: 0.36,
  roughness: 0.42,
  envMapIntensity: 0.95,
});
const riderSuitMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  metalness: 0.08,
  roughness: 0.56,
  envMapIntensity: 0.62,
});
const visorMat = new THREE.MeshPhysicalMaterial({
  color: '#0b111b',
  metalness: 0.18,
  roughness: 0.05,
  clearcoat: 1.0,
  clearcoatRoughness: 0.04,
  reflectivity: 1.0,
  envMapIntensity: 1.65,
});
const copVisorMat = new THREE.MeshPhysicalMaterial({
  color: '#101824',
  metalness: 0.22,
  roughness: 0.06,
  clearcoat: 1.0,
  clearcoatRoughness: 0.04,
  envMapIntensity: 1.6,
});
const screenMat = new THREE.MeshPhysicalMaterial({
  color: '#16283a',
  metalness: 0.08,
  roughness: 0.07,
  transparent: true,
  opacity: 0.64,
  clearcoat: 1.0,
  clearcoatRoughness: 0.04,
  envMapIntensity: 1.4,
  side: THREE.DoubleSide,
});
const copScreenMat = new THREE.MeshPhysicalMaterial({
  color: '#a8d0ee',
  metalness: 0.04,
  roughness: 0.07,
  transparent: true,
  opacity: 0.5,
  clearcoat: 1.0,
  clearcoatRoughness: 0.04,
  envMapIntensity: 1.35,
  side: THREE.DoubleSide,
});
const tireMat = new THREE.MeshStandardMaterial({
  color: '#16171b',
  metalness: 0.04,
  roughness: 0.85,
  envMapIntensity: 0.35,
});
const chromeMat = new THREE.MeshStandardMaterial({
  color: '#e0e7ef',
  metalness: 0.94,
  roughness: 0.15,
  envMapIntensity: 1.3,
});
const wheelMetalMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  metalness: 0.84,
  roughness: 0.22,
  envMapIntensity: 1.25,
});
const riderTrimMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  metalness: 0.14,
  roughness: 0.44,
  envMapIntensity: 0.8,
});
const bikePaintCache = new Map();
function bikePaintMat(hex) {
  let m = bikePaintCache.get(hex);
  if (!m) {
    m = new THREE.MeshPhysicalMaterial({
      color: hex,
      vertexColors: true,
      metalness: 0.34,
      roughness: 0.24,
      clearcoat: 0.88,
      clearcoatRoughness: 0.13,
      envMapIntensity: 1.15,
    });
    bikePaintCache.set(hex, m);
  }
  return m;
}
const helmetCache = new Map();
function helmetPaintMat(hex) {
  let m = helmetCache.get(hex);
  if (!m) {
    m = new THREE.MeshPhysicalMaterial({
      color: hex,
      vertexColors: true,
      metalness: 0.14,
      roughness: 0.2,
      clearcoat: 0.95,
      clearcoatRoughness: 0.1,
      envMapIntensity: 1.15,
    });
    helmetCache.set(hex, m);
  }
  return m;
}
const jacketCache = new Map();
function jacketMat(hex) {
  let m = jacketCache.get(hex);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color: hex,
      vertexColors: true,
      metalness: 0.06,
      roughness: 0.54,
      envMapIntensity: 0.65,
    });
    jacketCache.set(hex, m);
  }
  return m;
}

const DARK = '#1a1c22';
const CHROME = '#cdd5de';
const TYRE = '#131417';

// ---------- shared spinning rounded-profile wheels with cast alloy spokes & brake rotors ----------
const wheelGeoCache = {};
function spokedWheelGeo(r, w, goldRim = false) {
  const key = `${r}|${w}|${goldRim}`;
  if (wheelGeoCache[key]) return wheelGeoCache[key];

  const tube = w * 0.52;
  const torusR = r - tube;
  const tire = place(
    smoothFinish(new THREE.TorusGeometry(torusR, tube, 10, 24), '#17191e'),
    0,
    0,
    0,
    0,
    Math.PI / 2,
    0,
  );

  const metalParts = [];
  const rimR = r - tube * 1.62;
  const rimCol = goldRim ? '#d8a63c' : '#cbd3dc';
  // machined rim lip rings on both sides
  metalParts.push(
    sTorus(rimR, 0.022, 7, 24, rimCol, w * 0.3, 0, 0, 0, Math.PI / 2, 0),
    sTorus(rimR, 0.022, 7, 24, rimCol, -w * 0.3, 0, 0, 0, Math.PI / 2, 0),
    sCyl(rimR, rimR, w * 0.62, 20, '#2a2e36', 0, 0, 0, 0, 0, Math.PI / 2, true),
  );
  // 5-split Y-spokes for realistic sportbike alloy look
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    for (const s of [-0.14, 0.14]) {
      const ang = a + s;
      const len = rimR - 0.05;
      metalParts.push(
        sBox(
          0.032,
          len,
          0.022,
          rimCol,
          0,
          Math.cos(ang) * (0.05 + len * 0.5),
          Math.sin(ang) * (0.05 + len * 0.5),
          ang,
          0,
          0,
        ),
      );
    }
  }
  // central hub & axle caps
  metalParts.push(
    sCyl(0.068, 0.068, w * 0.92, 12, '#343942', 0, 0, 0, 0, 0, Math.PI / 2),
    sCyl(0.032, 0.032, w + 0.04, 8, '#b8c0ca', 0, 0, 0, 0, 0, Math.PI / 2),
  );
  // floating disc brake rotor + inner anodized carrier
  const rotorR = r * 0.52;
  metalParts.push(
    sCyl(rotorR, rotorR, 0.012, 16, '#cfd7e0', -w * 0.48, 0, 0, 0, 0, Math.PI / 2),
    sCyl(rotorR * 0.62, rotorR * 0.62, 0.018, 12, '#2d3138', -w * 0.48, 0, 0, 0, 0, Math.PI / 2),
  );

  return (wheelGeoCache[key] = {
    tire,
    metal: merge(metalParts),
  });
}

// ---------- shared bike indicator materials & geometries ----------
let sharedFxMats = null;
function bikeShared() {
  if (sharedFxMats) return sharedFxMats;
  const glow = softGlowTexture();
  sharedFxMats = {
    tailGeo: new THREE.BoxGeometry(0.145, 0.036, 0.028),
    tailDim: new THREE.MeshBasicMaterial({ color: '#8f1010' }),
    tailBright: new THREE.MeshBasicMaterial({ color: '#ff2b1c' }),
    headGeo: new THREE.CylinderGeometry(0.064, 0.064, 0.04, 14).rotateX(Math.PI / 2),
    twinHeadGeo: new THREE.BoxGeometry(0.095, 0.038, 0.032),
    headMat: new THREE.MeshBasicMaterial({ color: '#fff8dc' }),
    nitroGeo: new THREE.ConeGeometry(0.085, 0.68, 8).rotateX(-Math.PI / 2),
    nitroMat: new THREE.MeshBasicMaterial({
      color: '#54d2ff',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    nitroCoreGeo: new THREE.ConeGeometry(0.045, 0.44, 7).rotateX(-Math.PI / 2),
    nitroCoreMat: new THREE.MeshBasicMaterial({
      color: '#fff4c8',
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    copBulbGeo: new THREE.SphereGeometry(0.068, 10, 8),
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

// ---------- sculpted bikes (4 silhouette styles: rat, sport, nitro, cop) ----------
const bikeGeoCache = {};
function bikeGeos(style = 'sport') {
  if (bikeGeoCache[style]) return bikeGeoCache[style];
  const isRat = style === 'rat';
  const isSport = style === 'sport';
  const isNitro = style === 'nitro';
  const isCop = style === 'cop';
  const useGoldFork = isSport || isNitro;

  // static chassis + engine + swingarm + exhausts
  const frameParts = [
    // crankcase & sculpted cylinder block
    sCap(0.145, 0.26, 4, 10, '#2a2d35', 0, 0.45, 0.02, Math.PI / 2, 0, 0, 1.15, 1.0, 0.92),
    sBox(0.32, 0.2, 0.3, '#3c414b', 0, 0.62, 0.14, 0.24),
    // cooling fins / valve covers
    sBox(0.36, 0.026, 0.32, '#8b94a0', 0, 0.58, 0.13, 0.24),
    sBox(0.36, 0.026, 0.32, '#8b94a0', 0, 0.64, 0.14, 0.24),
    sBox(0.36, 0.026, 0.32, '#8b94a0', 0, 0.7, 0.16, 0.24),
    // clutch cover dome on right & stator cover on left
    sCyl(0.095, 0.105, 0.055, 12, '#626974', -0.175, 0.44, -0.02, 0, 0, Math.PI / 2),
    sCyl(0.08, 0.088, 0.05, 12, '#5a606a', 0.175, 0.44, 0.06, 0, 0, Math.PI / 2),
    // twin-spar aluminum / steel frame beams
    sBox(0.048, 0.095, 0.66, isRat ? '#2a2d33' : '#969fa9', 0.14, 0.72, 0.09, 0.18, 0.06, 0),
    sBox(0.048, 0.095, 0.66, isRat ? '#2a2d33' : '#969fa9', -0.14, 0.72, 0.09, 0.18, -0.06, 0),
    sCyl(0.06, 0.06, 0.16, 10, '#262930', 0, 0.84, 0.47, -0.32),
    // rear subframe struts
    sCyl(0.024, 0.024, 0.52, 8, '#363b44', 0.1, 0.74, -0.44, Math.PI / 2 - 0.36),
    sCyl(0.024, 0.024, 0.52, 8, '#363b44', -0.1, 0.74, -0.44, Math.PI / 2 - 0.36),
    // rear swingarm + rear brake caliper + monoshock coil
    sBox(0.052, 0.085, 0.7, isRat ? '#464b54' : '#8b94a0', 0.125, 0.36, -0.37, -0.04),
    sBox(0.052, 0.085, 0.7, isRat ? '#464b54' : '#8b94a0', -0.125, 0.36, -0.37, -0.04),
    sBox(0.058, 0.08, 0.095, '#d63a28', -0.1, 0.45, -0.57, 0.25), // rear brake caliper
    sCyl(0.042, 0.042, 0.3, 10, isNitro ? '#2aa8ff' : '#d84028', 0, 0.55, -0.33, 0.55),
    sCyl(0.022, 0.022, 0.34, 8, '#d4dce6', 0, 0.55, -0.33, 0.55),
    // rear axle / footpegs (aligned to (±0.27, 0.38, -0.06))
    sCyl(0.02, 0.02, 0.58, 8, '#7b838e', 0, 0.38, -0.06, 0, 0, Math.PI / 2),
    sBox(0.08, 0.026, 0.065, '#1e2026', 0.27, 0.38, -0.06),
    sBox(0.08, 0.026, 0.065, '#1e2026', -0.27, 0.38, -0.06),
    // contoured rider saddle + pillion step
    sCap(0.115, 0.34, 5, 10, '#18191e', 0, 0.785, -0.24, Math.PI / 2 + 0.06, 0, 0, 1.28, 0.58, 1.0),
    sCap(0.095, 0.16, 4, 8, '#22242b', 0, 0.855, -0.5, Math.PI / 2 + 0.12, 0, 0, 1.15, 0.55, 1.0),
    // license plate fender & rear hugger
    sExtrude(
      [
        [-0.08, 0],
        [0.08, 0],
        [0.055, -0.26],
        [-0.055, -0.26],
      ],
      0.03,
      0.008,
      DARK,
      0,
      0.78,
      -0.8,
      0.55,
      0,
      0,
    ),
    // radiator core up front
    sBox(0.32, 0.24, 0.06, '#3a3f47', 0, 0.56, 0.36, -0.3),
    // metallic fuel filler cap
    sCyl(0.048, 0.05, 0.022, 12, '#cfd7e0', 0, 0.995, 0.18, -0.06),
  ];

  const chromeParts = [];

  // exhaust headers & canisters
  if (isRat) {
    chromeParts.push(
      sCyl(0.028, 0.028, 0.38, 8, '#8a8f96', -0.17, 0.44, 0.12, 0.9),
      sCyl(0.038, 0.052, 0.62, 10, '#7c828a', -0.22, 0.42, -0.45, Math.PI / 2 - 0.16),
    );
    frameParts.push(sCyl(0.036, 0.036, 0.07, 10, '#141519', -0.22, 0.48, -0.77, Math.PI / 2 - 0.16));
  } else {
    for (const sx of [-1, 1]) {
      const exX = sx * 0.21;
      chromeParts.push(
        sCyl(0.024, 0.024, 0.42, 8, '#c8d0d8', sx * 0.15, 0.44, 0.12, 0.92),
        sCyl(0.032, 0.036, 0.34, 8, '#b8c2cc', sx * 0.19, 0.37, -0.12, Math.PI / 2 - 0.12),
        sCap(
          0.054,
          0.42,
          5,
          10,
          isNitro ? '#96a4b4' : '#d8e0e8',
          exX,
          0.46,
          -0.55,
          Math.PI / 2 - 0.22,
          0,
          0,
          0.88,
          1.12,
          1.0,
        ),
      );
      // dark beveled exhaust tip cap
      frameParts.push(sCyl(0.044, 0.048, 0.075, 10, '#181a20', exX, 0.51, -0.78, Math.PI / 2 - 0.22));
    }
  }

  // style-specific frame/aero details
  if (isSport || isNitro) {
    frameParts.push(
      // sculpted lower belly pan
      sCap(0.145, 0.38, 4, 10, '#22242c', 0, 0.33, 0.14, Math.PI / 2 - 0.06, 0, 0, 1.25, 0.65, 1.0),
      // dark dash / instrument bezel
      sBox(0.22, 0.09, 0.07, '#191b22', 0, 1.01, 0.53, -0.45),
      // compact fairing mirrors
      sBox(0.09, 0.042, 0.06, '#1a1c22', 0.29, 1.08, 0.52, 0, -0.25, 0.22),
      sBox(0.09, 0.042, 0.06, '#1a1c22', -0.29, 1.08, 0.52, 0, 0.25, -0.22),
      sCyl(0.014, 0.014, 0.14, 6, '#282b34', 0.22, 1.04, 0.54, 0, 0, -0.65),
      sCyl(0.014, 0.014, 0.14, 6, '#282b34', -0.22, 1.04, 0.54, 0, 0, 0.65),
    );
  }
  if (isNitro) {
    for (const sx of [-1, 1]) {
      frameParts.push(
        sCap(0.056, 0.26, 5, 10, '#169eff', sx * 0.175, 0.77, -0.63, Math.PI / 2 + 0.22),
        sCyl(0.026, 0.026, 0.07, 8, '#e8c448', sx * 0.175, 0.82, -0.44, Math.PI / 2 + 0.22),
        // mounting strap rings
        sTorus(0.057, 0.008, 6, 12, '#cfd6de', sx * 0.175, 0.78, -0.56, 0.22, 0, 0),
        sTorus(0.057, 0.008, 6, 12, '#cfd6de', sx * 0.175, 0.75, -0.7, 0.22, 0, 0),
      );
    }
  }
  if (isCop) {
    chromeParts.push(
      // highway crash bars
      sTorus(0.24, 0.022, 7, 14, '#e0e6ec', 0.14, 0.48, 0.22, 0, 0.35, 0),
      sTorus(0.24, 0.022, 7, 14, '#e0e6ec', -0.14, 0.48, 0.22, 0, -0.35, 0),
    );
    frameParts.push(
      // contoured police hard saddlebags
      sCap(0.115, 0.28, 5, 10, '#e8ebf0', 0.27, 0.66, -0.58, Math.PI / 2, 0, 0, 0.75, 1.0, 1.15),
      sCap(0.115, 0.28, 5, 10, '#e8ebf0', -0.27, 0.66, -0.58, Math.PI / 2, 0, 0, 0.75, 1.0, 1.15),
      // red side reflectors on saddlebags
      sBox(0.022, 0.05, 0.15, '#ff3322', 0.355, 0.68, -0.6),
      sBox(0.022, 0.05, 0.15, '#ff3322', -0.355, 0.68, -0.6),
      // rear strobe mast & sleek aero light bar
      sCyl(0.026, 0.032, 0.46, 8, DARK, 0, 1.04, -0.82),
      sCap(0.048, 0.26, 4, 8, '#242730', 0, 1.24, -0.82, 0, 0, Math.PI / 2),
      // police mirrors
      sCyl(0.012, 0.012, 0.18, 6, '#cfd6de', 0.28, 1.11, 0.48, 0, 0, -0.3),
      sCyl(0.012, 0.012, 0.18, 6, '#cfd6de', -0.28, 1.11, 0.48, 0, 0, 0.3),
      sBox(0.1, 0.06, 0.03, '#1e2026', 0.32, 1.19, 0.48),
      sBox(0.1, 0.06, 0.03, '#1e2026', -0.32, 1.19, 0.48),
    );
  }

  // sculpted painted bodywork (tank + tail cowl + style fairings)
  const paintParts = [
    // contoured fuel tank (wider front shoulders, tapers to knee recess at saddle)
    sSph(0.185, 14, 10, '#fff', 0, 0.86, 0.18, 1.05, 0.72, 1.38, -0.1, 0, 0),
    sSph(0.145, 12, 8, '#fff', 0, 0.82, 0.0, 0.82, 0.68, 1.05, 0.14, 0, 0),
    // swept aerodynamic tail cowl
    sLathe(
      [
        [0.01, -0.28],
        [0.095, -0.2],
        [0.145, -0.02],
        [0.13, 0.16],
        [0.075, 0.26],
      ],
      12,
      '#fff',
      0,
      0.86,
      -0.66,
      Math.PI / 2 - 0.18,
      0,
      0,
      1.05,
      1.0,
      0.55,
    ),
  ];

  let screenGeo = null;
  if (isRat) {
    // raw sculpted roadster tank cheeks + minimal flyscreen cowl
    paintParts.push(sSph(0.13, 10, 8, '#fff', 0, 0.85, 0.26, 1.08, 0.7, 0.95));
  } else if (isSport || isNitro) {
    // sleek sculpted aerodynamic nose fairing + twin angled side fairings
    paintParts.push(
      sSph(0.195, 16, 12, '#fff', 0, 0.88, 0.57, 0.9, 0.72, 1.28, -0.32, 0, 0),
      // twin sculpted side fairings wrapping radiator & frame
      sSph(0.165, 14, 10, '#fff', 0.12, 0.65, 0.28, 0.62, 1.02, 1.48, -0.18, 0.12, 0),
      sSph(0.165, 14, 10, '#fff', -0.12, 0.65, 0.28, 0.62, 1.02, 1.48, -0.18, -0.12, 0),
    );
    // aggressive center ram-air intake scoop in nose
    frameParts.push(sBox(0.09, 0.05, 0.08, '#14161c', 0, 0.83, 0.76, -0.25));
    if (isNitro) {
      // aggressive aero winglets + swept rear spoiler wing
      paintParts.push(
        sBox(0.15, 0.022, 0.11, '#fff', 0.22, 0.84, 0.6, 0.15, -0.25, -0.18),
        sBox(0.15, 0.022, 0.11, '#fff', -0.22, 0.84, 0.6, 0.15, 0.25, 0.18),
        sBox(0.36, 0.032, 0.12, '#fff', 0, 0.96, -0.88, 0.26),
        sBox(0.028, 0.095, 0.11, '#22242c', 0.15, 0.91, -0.85, 0.18),
        sBox(0.028, 0.095, 0.11, '#22242c', -0.15, 0.91, -0.85, 0.18),
      );
    }
    // curved smoked windscreen bubble centered on +Z front (theta=0 is +Z in CylinderGeometry!)
    screenGeo = place(
      new THREE.CylinderGeometry(0.145, 0.175, 0.34, 16, 1, true, -0.92, 1.84),
      0,
      1.045,
      0.56,
      -0.84,
      0,
      0,
      0.96,
      1.0,
      0.88,
    );
    screenGeo.computeVertexNormals();
  } else if (isCop) {
    // full sculpted touring batwing fairing + navy police lower panels
    paintParts.push(
      sSph(0.245, 14, 10, '#fff', 0, 0.92, 0.56, 1.06, 0.78, 1.0, -0.24, 0, 0),
      sSph(0.18, 12, 8, '#1b2d52', 0.13, 0.65, 0.32, 0.72, 0.95, 1.15, -0.12, 0.08, 0),
      sSph(0.18, 12, 8, '#1b2d52', -0.13, 0.65, 0.32, 0.72, 0.95, 1.15, -0.12, -0.08, 0),
      // crisp navy tank stripe
      sSph(0.14, 10, 8, '#1b2d52', 0, 0.945, 0.18, 0.68, 0.42, 1.25, -0.1, 0, 0),
    );
    // tall curved police windscreen centered on +Z front (theta=0 is +Z in CylinderGeometry!)
    screenGeo = place(
      new THREE.CylinderGeometry(0.23, 0.245, 0.38, 18, 1, true, -0.96, 1.92),
      0,
      1.2,
      0.53,
      -0.38,
      0,
      0,
      1.0,
      1.0,
      0.78,
    );
    screenGeo.computeVertexNormals();
  }

  // steering fork group (pivots around (0, 0, 0.54) in bike space)
  const forkFrameParts = [
    // lower dark/alloy fork sliders & front brake caliper
    sCyl(0.036, 0.034, 0.3, 10, '#2a2e36', 0.1, 0.46, 0.15, -0.32),
    sCyl(0.036, 0.034, 0.3, 10, '#2a2e36', -0.1, 0.46, 0.15, -0.32),
    sBox(0.06, 0.09, 0.1, '#d63a28', -0.095, 0.4, 0.08, -0.32), // front brake caliper
    // sculpted triple clamp bridges
    sCap(0.032, 0.22, 4, 8, '#262930', 0, 0.92, -0.01, 0, 0, Math.PI / 2),
    sCap(0.028, 0.22, 4, 8, '#262930', 0, 0.78, 0.035, 0, 0, Math.PI / 2),
    // tubular / clip-on handlebars + rubber grips + brake/clutch levers (grips at (±0.34, 0.98, -0.04))
    sCyl(0.018, 0.018, 0.72, 8, '#262930', 0, 0.98, -0.04, 0, 0, Math.PI / 2),
    sCyl(0.028, 0.028, 0.15, 10, '#121317', 0.32, 0.98, -0.04, 0, 0, Math.PI / 2),
    sCyl(0.028, 0.028, 0.15, 10, '#121317', -0.32, 0.98, -0.04, 0, 0, Math.PI / 2),
    sBox(0.11, 0.014, 0.018, '#b8c0ca', 0.3, 0.97, 0.015, 0, -0.12, 0),
    sBox(0.11, 0.014, 0.018, '#b8c0ca', -0.3, 0.97, 0.015, 0, 0.12, 0),
  ];
  const forkChromeParts = [
    sCyl(0.031, 0.031, 0.44, 10, useGoldFork ? '#d8a63c' : '#dce3eb', 0.1, 0.74, 0.06, -0.32),
    sCyl(0.031, 0.031, 0.44, 10, useGoldFork ? '#d8a63c' : '#dce3eb', -0.1, 0.74, 0.06, -0.32),
  ];
  if (isRat || isCop) {
    // classic sculpted chrome/black round headlight bucket positioned cleanly ahead of fairing
    const hz = isCop ? 0.23 : 0.17;
    forkFrameParts.push(sSph(0.1, 12, 10, '#1c1e24', 0, 0.9, hz, 1.0, 0.95, 0.85));
    forkChromeParts.push(sTorus(0.088, 0.012, 8, 16, '#dce3eb', 0, 0.9, hz + 0.05, 0, 0, 0));
  } else {
    forkFrameParts.push(sBox(0.24, 0.09, 0.1, '#1a1c22', 0, 0.9, 0.21));
  }

  // curved front wheel fender (solid rounded arch wrapping top of front tire)
  const forkPaintParts = [
    sCap(0.065, 0.22, 5, 10, '#fff', 0, 0.67, 0.19, Math.PI / 2 + 0.08, 0, 0, 1.32, 0.45, 1.0),
    sBox(0.036, 0.14, 0.14, '#fff', 0.088, 0.6, 0.15, -0.25),
    sBox(0.036, 0.14, 0.14, '#fff', -0.088, 0.6, 0.15, -0.25),
  ];

  const wFront = spokedWheelGeo(0.33, 0.13, useGoldFork);
  const wRear = spokedWheelGeo(0.34, 0.17, useGoldFork);

  bikeGeoCache[style] = {
    frame: merge(frameParts),
    paint: merge(paintParts),
    chrome: chromeParts.length ? merge(chromeParts) : null,
    forkFrame: merge(forkFrameParts),
    forkChrome: merge(forkChromeParts),
    forkMetalMat: wheelMetalMat,
    forkPaint: merge(forkPaintParts),
    screen: screenGeo,
    screenMat: isCop ? copScreenMat : screenMat,
    wFront,
    wRear,
    wheelMetalMat,
    twinHead: isSport || isNitro,
  };
  return bikeGeoCache[style];
}

// ---------- sculpted articulated rider & police moto-officer parts ----------
const riderGeoCache = {};
function riderGeos(isCop = false) {
  const key = isCop ? 'cop' : 'racer';
  if (riderGeoCache[key]) return riderGeoCache[key];

  // --- Anatomical Torso (base tinted by jacket color; trim un-tinted for crisp badges, stripes & armor!) ---
  const torsoBaseParts = [
    // sculpted V-tapered leather racing jacket torso
    sLathe(
      [
        [0.145, 0.02],
        [0.155, 0.1],
        [0.165, 0.22],
        [0.195, 0.36],
        [0.215, 0.45],
        [0.185, 0.51],
        [0.105, 0.545],
      ],
      16,
      '#fff',
      0,
      0,
      0,
      0,
      0,
      0,
      1.08,
      1.0,
      0.68,
    ),
    // rounded upper chest / pectoral contour
    sSph(0.145, 12, 8, '#fff', 0.065, 0.39, 0.045, 0.92, 0.78, 0.72),
    sSph(0.145, 12, 8, '#fff', -0.065, 0.39, 0.045, 0.92, 0.78, 0.72),
    // fitted jacket deltoid shoulder caps (blend seamlessly into upper arms)
    sSph(0.088, 12, 10, '#fff', 0.215, 0.47, 0.01, 1.0, 0.88, 1.05),
    sSph(0.088, 12, 10, '#fff', -0.215, 0.47, 0.01, 1.0, 0.88, 1.05),
  ];
  const torsoTrimParts = [
    // rounded pelvis / hip seat base
    sSph(0.14, 12, 10, isCop ? '#18243a' : '#23262e', 0, 0.015, 0, 1.32, 0.72, 0.92),
    // waist belt & metallic buckle
    sTorus(0.155, 0.024, 7, 16, '#1a1c22', 0, 0.06, 0, Math.PI / 2, 0, 0),
    sBox(0.08, 0.05, 0.032, '#cfd7e0', 0, 0.06, 0.155),
    // mandarin racing neck collar
    sTorus(0.095, 0.026, 8, 16, '#191b22', 0, 0.535, 0.005, Math.PI / 2, 0, 0),
    // subtle low-profile shoulder slider pads tucked cleanly over deltoids
    sSph(0.062, 10, 8, '#23262f', 0.238, 0.485, 0.01, 0.65, 0.78, 1.12),
    sSph(0.062, 10, 8, '#23262f', -0.238, 0.485, 0.01, 0.65, 0.78, 1.12),
    // front zipper & chest panel seam
    sBox(0.018, 0.42, 0.02, '#1d2026', 0, 0.29, 0.148),
  ];

  if (isCop) {
    // High-vis patrol officer stripes, epaulettes, chest badge & utility duty belt pouches
    torsoTrimParts.push(
      sBox(0.3, 0.065, 0.025, '#d8f028', 0, 0.41, -0.148),
      sBox(0.26, 0.055, 0.025, '#d8f028', 0, 0.24, -0.136),
      sBox(0.11, 0.048, 0.025, '#d8f028', 0.11, 0.41, 0.156),
      sBox(0.11, 0.048, 0.025, '#d8f028', -0.11, 0.41, 0.156),
      sBox(0.05, 0.06, 0.022, '#e4c860', 0.1, 0.355, 0.165),
      sBox(0.05, 0.09, 0.045, '#181a20', -0.12, 0.46, 0.135),
      sBox(0.075, 0.075, 0.055, '#181a20', 0.17, 0.07, 0.06),
      sBox(0.075, 0.075, 0.055, '#181a20', -0.17, 0.07, 0.06),
      sBox(0.09, 0.07, 0.05, '#181a20', 0.1, 0.07, -0.12),
      sBox(0.09, 0.07, 0.05, '#181a20', -0.1, 0.07, -0.12),
      sBox(0.09, 0.022, 0.055, '#e8e8ee', 0.19, 0.545, 0.01, 0, 0, -0.22),
      sBox(0.09, 0.022, 0.055, '#e8e8ee', -0.19, 0.545, 0.01, 0, 0, 0.22),
    );
  } else {
    // Sleek MotoGP aero speed-hump + contoured spine ridge + subtle stitched flex panels
    torsoBaseParts.push(sCap(0.084, 0.18, 6, 12, '#fff', 0, 0.38, -0.118, 0.2, 0, 0, 1.18, 1.0, 0.72));
    torsoTrimParts.push(
      sCap(0.028, 0.19, 5, 10, '#e6e8ee', 0, 0.38, -0.172, 0.2, 0, 0, 1.25, 1.0, 0.55),
      sCap(0.015, 0.22, 4, 8, '#1e2129', 0.092, 0.3, -0.122, 0.08, 0, -0.14, 1.0, 1.0, 0.55),
      sCap(0.015, 0.22, 4, 8, '#1e2129', -0.092, 0.3, -0.122, 0.08, 0, 0.14, 1.0, 1.0, 0.55),
      // contoured lower back flex accordion leather panel
      sCap(0.024, 0.16, 4, 8, '#20232b', 0, 0.16, -0.118, 0, 0, Math.PI / 2, 0.65, 1.0, 0.75),
      sCap(0.024, 0.14, 4, 8, '#20232b', 0, 0.115, -0.114, 0, 0, Math.PI / 2, 0.65, 1.0, 0.75),
    );
  }

  // --- Full-Face Aerodynamic Racing Helmet (base tinted by helmet color; trim un-tinted!) ---
  const headBaseParts = [
    // sculpted aerodynamic helmet shell
    sSph(0.148, 18, 14, '#fff', 0, 0.17, -0.004, 0.96, 1.04, 1.15),
    // contoured chin bar extending forward & slightly down
    sSph(0.105, 14, 10, '#fff', 0, 0.1, 0.078, 1.02, 0.72, 0.96, 0.18, 0, 0),
  ];
  const headTrimParts = [
    // balaclava / neck cylinder connecting cleanly into collar
    sCyl(0.082, 0.096, 0.11, 12, '#1c1e24', 0, 0.02, 0),
    // recessed chin air-intake vent
    sBox(0.085, 0.026, 0.032, '#16181e', 0, 0.098, 0.165, 0.12),
    // visor side pivot pods
    sCyl(0.028, 0.028, 0.022, 10, '#20232b', 0.14, 0.165, 0.028, 0, 0, Math.PI / 2),
    sCyl(0.028, 0.028, 0.022, 10, '#20232b', -0.14, 0.165, 0.028, 0, 0, Math.PI / 2),
    // visor brow rubber gasket trim
    place(
      smoothFinish(new THREE.SphereGeometry(0.151, 14, 4, Math.PI * 0.5 - 1.06, 2.12, 1.0, 0.1), '#181a20'),
      0,
      0.17,
      0.0,
      0,
      0,
      0,
      0.96,
      1.04,
      1.15,
    ),
    // helmet base neck trim ring
    sTorus(0.108, 0.018, 7, 16, '#181a20', 0, 0.055, -0.01, Math.PI / 2 + 0.08, 0, 0),
  ];

  if (isCop) {
    headTrimParts.push(
      sTorus(0.132, 0.014, 6, 18, '#1a2c50', 0, 0.245, -0.01, Math.PI / 2 - 0.1, 0, 0),
      sBox(0.05, 0.054, 0.024, '#e8c848', 0, 0.255, 0.136, -0.35),
      sBox(0.16, 0.032, 0.025, '#d8f028', 0, 0.15, -0.166),
      sBox(0.024, 0.045, 0.07, '#1a1c22', 0.148, 0.125, -0.02),
    );
  } else {
    headTrimParts.push(
      // sculpted curved rear aero spoiler (sleek MotoGP ducktail)
      sCap(0.018, 0.11, 4, 8, '#1a1d24', 0, 0.258, -0.148, 0, 0, Math.PI / 2, 0.75, 1.0, 1.9),
      // twin flush crown aero intake ducts
      sCap(0.014, 0.065, 4, 8, '#20232b', 0.052, 0.308, -0.005, Math.PI / 2 - 0.1, 0, 0, 1.15, 1.0, 0.6),
      sCap(0.014, 0.065, 4, 8, '#20232b', -0.052, 0.308, -0.005, Math.PI / 2 - 0.1, 0, 0, 1.15, 1.0, 0.6),
      // flush curved center racing stripe hugging helmet shell contour
      place(
        smoothFinish(new THREE.SphereGeometry(0.15, 12, 10, Math.PI * 1.5 - 0.18, 0.36, 0.12, 1.45), '#f0f2f6'),
        0,
        0.17,
        -0.004,
        0,
        0,
        0,
        0.96,
        1.04,
        1.15,
      ),
      place(
        smoothFinish(new THREE.SphereGeometry(0.15, 8, 6, Math.PI * 0.5 - 0.18, 0.36, 0.12, 0.86), '#f0f2f6'),
        0,
        0.17,
        -0.004,
        0,
        0,
        0,
        0.96,
        1.04,
        1.15,
      ),
    );
  }

  // Dedicated recessed curved glossy dark tinted visor (catches real sky/sun PBR specular reflections!)
  const visorGeo = place(
    new THREE.SphereGeometry(0.153, 18, 10, Math.PI * 0.5 - 1.04, 2.08, 1.08, 0.58),
    0,
    0.17,
    0.002,
    0,
    0,
    0,
    0.96,
    1.04,
    1.15,
  );
  visorGeo.computeVertexNormals();

  // --- Articulated Upper Arm (shoulder ball + tapered sleeve; elbow puck un-tinted!) ---
  const upperArmBaseParts = [
    sSph(0.072, 10, 8, '#fff', 0, 0, 0.015),
    sCap(0.066, 0.18, 4, 10, '#fff', 0, 0, 0.14, Math.PI / 2, 0, 0),
  ];
  const upperArmTrimParts = [sSph(0.062, 10, 8, '#1e2028', 0, 0, 0.268, 1.0, 0.96, 1.02)];

  // --- Articulated Forearm & Padded Racing Glove (gripping handlebar at z=0.27) ---
  const foreArmBaseParts = [sCap(0.054, 0.15, 4, 10, '#fff', 0, 0, 0.11, Math.PI / 2, 0, 0)];
  const foreArmTrimParts = [
    sCyl(0.062, 0.054, 0.07, 10, '#181a20', 0, 0, 0.185, Math.PI / 2, 0, 0),
    sSph(0.062, 10, 8, '#16181e', 0, -0.005, 0.262, 0.95, 0.88, 1.12),
    sBox(0.078, 0.022, 0.044, '#444a55', 0, 0.04, 0.258), // carbon knuckle protector
  ];

  // --- Articulated Thigh + Knee Slider Puck ---
  const legCol = isCop ? '#18243a' : '#26344c';
  const thighParts = [
    sSph(0.088, 10, 8, legCol, 0, 0, 0),
    sCyl(0.084, 0.068, 0.3, 12, legCol, 0, -0.17, 0),
    sBox(0.075, 0.14, 0.032, '#1a1c22', 0, -0.18, 0.07),
    sSph(0.074, 10, 8, '#1c1f26', 0, -0.335, 0.014, 1.0, 1.02, 1.08),
    sBox(0.066, 0.095, 0.026, '#e2e4ea', 0, -0.335, 0.086), // knee slider puck
  ];

  // --- Articulated Calf & Angled Motorcycle Riding Boot ---
  const bootCol = '#141519';
  const shinParts = [
    sCyl(0.068, 0.052, 0.28, 12, isCop ? '#181a20' : legCol, 0, -0.15, -0.006),
    sBox(0.062, 0.19, 0.03, bootCol, 0, -0.17, 0.056),
    sCyl(0.058, 0.058, 0.085, 10, bootCol, 0, -0.295, 0.0),
    sSph(0.066, 10, 8, bootCol, 0, -0.345, 0.062, 1.05, 0.78, 1.85),
    sBox(0.118, 0.024, 0.22, '#24262d', 0, -0.388, 0.065),
    sBox(0.048, 0.032, 0.05, '#b8c0ca', 0, -0.352, 0.165),
  ];

  riderGeoCache[key] = {
    torso: merge(torsoBaseParts),
    torsoTrim: merge(torsoTrimParts),
    head: merge(headBaseParts),
    headTrim: merge(headTrimParts),
    visor: visorGeo,
    visorMat: isCop ? copVisorMat : visorMat,
    upperArm: merge(upperArmBaseParts),
    upperArmTrim: merge(upperArmTrimParts),
    foreArm: merge(foreArmBaseParts),
    foreArmTrim: merge(foreArmTrimParts),
    thigh: merge(thighParts),
    shin: merge(shinParts),
  };
  return riderGeoCache[key];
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
    const rg = riderGeos(cop);
    const sh = bikeShared();
    const pm = bikePaintMat(paint);

    this.root = new THREE.Group();
    this.root.rotation.order = 'YXZ';
    this.lean = new THREE.Group();
    this.lean.rotation.order = 'YXZ';
    this.root.add(this.lean);

    // static chassis + sculpted clearcoat bodywork + chrome exhausts + curved windscreen
    this.lean.add(new THREE.Mesh(bg.frame, bikeTrimMat), new THREE.Mesh(bg.paint, pm));
    if (bg.chrome) this.lean.add(new THREE.Mesh(bg.chrome, chromeMat));
    if (bg.screen) this.lean.add(new THREE.Mesh(bg.screen, bg.screenMat));

    // steering fork + front wheel (rounded tire + alloy spokes)
    this.fork = new THREE.Group();
    this.fork.position.set(0, 0, 0.54);
    this.fork.add(
      new THREE.Mesh(bg.forkFrame, bikeTrimMat),
      new THREE.Mesh(bg.forkChrome, bg.forkMetalMat),
      new THREE.Mesh(bg.forkPaint, pm),
    );
    this.wheelF = new THREE.Group();
    this.wheelF.position.set(0, 0.33, 0.2);
    this.wheelF.add(new THREE.Mesh(bg.wFront.tire, tireMat), new THREE.Mesh(bg.wFront.metal, bg.wheelMetalMat));
    this.fork.add(this.wheelF);

    // crisp glowing headlight lens (twin angled sport projectors vs classic round lamp)
    if (bg.twinHead) {
      const hL = new THREE.Mesh(sh.twinHeadGeo, sh.headMat);
      const hR = new THREE.Mesh(sh.twinHeadGeo, sh.headMat);
      hL.position.set(0.072, 0.895, 0.27);
      hL.rotation.set(0.08, 0.18, -0.1);
      hR.position.set(-0.072, 0.895, 0.27);
      hR.rotation.set(0.08, -0.18, 0.1);
      this.fork.add(hL, hR);
    } else {
      const headLens = new THREE.Mesh(sh.headGeo, sh.headMat);
      headLens.position.set(0, 0.9, actualStyle === 'cop' ? 0.285 : 0.23);
      this.fork.add(headLens);
    }
    this.lean.add(this.fork);

    // rear spinning wheel (centered at (0, 0.34, -0.7) for exact wheelie pitch math in view.js!)
    this.wheelR = new THREE.Group();
    this.wheelR.position.set(0, 0.34, -0.7);
    this.wheelR.add(new THREE.Mesh(bg.wRear.tire, tireMat), new THREE.Mesh(bg.wRear.metal, bg.wheelMetalMat));
    this.lean.add(this.wheelR);

    // sleek flush-recessed brake / taillight bar
    this.tailMesh = new THREE.Mesh(sh.tailGeo, sh.tailDim);
    this.tailMesh.position.set(0, actualStyle === 'cop' ? 0.84 : 0.865, -0.925);
    this.tailMesh.rotation.x = 0.22;
    this.lean.add(this.tailMesh);

    // twin nitro exhaust flames (hidden unless burning nitro)
    this.nitroL = new THREE.Group();
    this.nitroR = new THREE.Group();
    this.nitroL.add(new THREE.Mesh(sh.nitroGeo, sh.nitroMat), new THREE.Mesh(sh.nitroCoreGeo, sh.nitroCoreMat));
    this.nitroR.add(new THREE.Mesh(sh.nitroGeo, sh.nitroMat), new THREE.Mesh(sh.nitroCoreGeo, sh.nitroCoreMat));
    this.nitroL.position.set(0.21, 0.51, -0.82);
    this.nitroR.position.set(-0.21, 0.51, -0.82);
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
      this.lightR.position.set(0.12, 1.24, -0.82);
      this.lightB.position.set(-0.12, 1.24, -0.82);
      this.lean.add(this.lightR, this.lightB);

      this.copPool = new THREE.Mesh(sh.poolGeo, sh.copPoolRed);
      this.copPool.scale.set(5.5, 1, 8.0);
      this.copPool.position.set(0, 0.06, 0.4);
      this.copPool.renderOrder = 2;
      this.copPool.visible = false;
      this.root.add(this.copPool);
    }

    // articulated sculpted rider / police officer (base meshes tinted by jacket/helmet; trim stays crisp & untinted!)
    const jm = jacketMat(jacket);
    const hm = helmetPaintMat(helmet);
    const rider = (this.rider = new THREE.Group());
    rider.rotation.order = 'YXZ';
    this.torso = new THREE.Group();
    this.torso.rotation.order = 'YXZ';
    this.torso.add(new THREE.Mesh(rg.torso, jm), new THREE.Mesh(rg.torsoTrim, riderTrimMat));

    this.head = new THREE.Group();
    this.head.rotation.order = 'YXZ';
    this.head.position.set(0, 0.56, 0.02);
    this.head.add(
      new THREE.Mesh(rg.head, hm),
      new THREE.Mesh(rg.headTrim, riderTrimMat),
      new THREE.Mesh(rg.visor, rg.visorMat),
    );
    this.torso.add(this.head);
    rider.add(this.torso);

    this.armL = new THREE.Group();
    this.armR = new THREE.Group();
    this.armL.position.set(0.26, 0.52, 0.02);
    this.armR.position.set(-0.26, 0.52, 0.02);
    this.armL.add(new THREE.Mesh(rg.upperArm, jm), new THREE.Mesh(rg.upperArmTrim, riderTrimMat));
    this.armR.add(new THREE.Mesh(rg.upperArm, jm), new THREE.Mesh(rg.upperArmTrim, riderTrimMat));

    this.foreL = new THREE.Group();
    this.foreR = new THREE.Group();
    this.foreL.position.set(0, 0, 0.27);
    this.foreR.position.set(0, 0, 0.27);
    this.foreL.add(new THREE.Mesh(rg.foreArm, jm), new THREE.Mesh(rg.foreArmTrim, riderTrimMat));
    this.foreR.add(new THREE.Mesh(rg.foreArm, jm), new THREE.Mesh(rg.foreArmTrim, riderTrimMat));
    this.armL.add(this.foreL);
    this.armR.add(this.foreR);
    this.torso.add(this.armL, this.armR);

    this.legL = new THREE.Group();
    this.legR = new THREE.Group();
    this.legL.position.set(0.14, 0.02, 0);
    this.legR.position.set(-0.14, 0.02, 0);
    this.legL.add(new THREE.Mesh(rg.thigh, riderSuitMat));
    this.legR.add(new THREE.Mesh(rg.thigh, riderSuitMat));

    this.shinL = new THREE.Group();
    this.shinR = new THREE.Group();
    this.shinL.position.set(0, -0.34, 0);
    this.shinR.position.set(0, -0.34, 0);
    this.shinL.add(new THREE.Mesh(rg.shin, riderSuitMat));
    this.shinR.add(new THREE.Mesh(rg.shin, riderSuitMat));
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
