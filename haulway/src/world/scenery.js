// Everything beside the road: towns, villages, trees, lamps, yards (warehouse, fuel station), wind turbines,
// signs and speed cameras. Also registers the solid things the truck can hit.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32, SpatialHash, clamp, TAU } from '../util.js';
import { PLAY_HALF, ISLAND_R, CITY_ZONE } from './mapdata.js';
import { ROAD_LIFT } from './network.js';
import { yardBays, yardToWorld } from './roads.js';
import { addTiled } from './tiles.js';

// ---------- colliders ----------
export class Colliders {
  constructor() {
    this.hash = new SpatialHash(24);
    this.list = [];
  }
  circle(x, z, r, tag) {
    const c = { t: 'c', x, z, r, tag };
    this.list.push(c);
    this.hash.insert(c, x, z, r);
    return c;
  }
  // box centred at x,z, rotated by a (rotation.y), half sizes hx (local x) and hz (local z)
  box(x, z, a, hx, hz, tag) {
    const c = { t: 'b', x, z, hx, hz, ca: Math.cos(a), sa: Math.sin(a), tag };
    this.list.push(c);
    this.hash.insert(c, x, z, Math.hypot(hx, hz));
    return c;
  }
  // push a circle (x,z,r) out of everything; returns { nx, nz, depth, tag } of the deepest contact or null
  resolve(x, z, r) {
    let best = null;
    const seen = new Set();
    this.hash.query(x, z, r + 2, (c) => {
      if (seen.has(c)) return;
      seen.add(c);
      const hit = c.t === 'c' ? circleHit(x, z, r, c) : boxHit(x, z, r, c);
      if (hit && (!best || hit.depth > best.depth)) {
        best = hit;
        best.tag = c.tag;
        best.c = c;
      }
    });
    return best;
  }
  overlaps(x, z, r, tag = null) {
    let any = false;
    this.hash.query(x, z, r + 2, (c) => {
      if (!any && (!tag || c.tag === tag) && (c.t === 'c' ? circleHit(x, z, r, c) : boxHit(x, z, r, c))) any = true;
    });
    return any;
  }
}
function circleHit(x, z, r, c) {
  const dx = x - c.x,
    dz = z - c.z,
    d = Math.hypot(dx, dz),
    rr = r + c.r;
  if (d >= rr) return null;
  return d > 1e-6 ? { nx: dx / d, nz: dz / d, depth: rr - d } : { nx: 1, nz: 0, depth: rr };
}
export function boxHit(x, z, r, c) {
  // to local: local x axis = (cos a, -sin a), local z axis = (sin a, cos a)
  const dx = x - c.x,
    dz = z - c.z;
  const lx = dx * c.ca - dz * c.sa,
    lz = dx * c.sa + dz * c.ca;
  const qx = clamp(lx, -c.hx, c.hx),
    qz = clamp(lz, -c.hz, c.hz);
  let ox = lx - qx,
    oz = lz - qz,
    d = Math.hypot(ox, oz),
    depth,
    nlx,
    nlz;
  if (d > 1e-6) {
    if (d >= r) return null;
    depth = r - d;
    nlx = ox / d;
    nlz = oz / d;
  } else {
    // centre inside the box: push out along the shallowest side
    const px = c.hx - Math.abs(lx),
      pz = c.hz - Math.abs(lz);
    if (px < pz) {
      nlx = Math.sign(lx) || 1;
      nlz = 0;
      depth = px + r;
    } else {
      nlx = 0;
      nlz = Math.sign(lz) || 1;
      depth = pz + r;
    }
  }
  return { nx: nlx * c.ca + nlz * c.sa, nz: -nlx * c.sa + nlz * c.ca, depth };
}

// ---------- geometry helpers ----------
// Accumulates rotated boxes into one geometry, with world-scaled UVs so textures tile by metres.
class BoxBatch {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = [];
  }
  // base centre (x, y0, z), rotation a, size w (local x) × h × d (local z); uvScale [u per m, v per m]; color
  add(x, y0, z, a, w, h, d, color, uvs = [1 / 8, 1 / 7], faces = 'walls') {
    const ca = Math.cos(a),
      sa = Math.sin(a);
    const P = (lx, ly, lz) => [x + lx * ca + lz * sa, y0 + ly, z - lx * sa + lz * ca];
    const N = (nx, nz) => [nx * ca + nz * sa, 0, -nx * sa + nz * ca];
    const hw = w / 2,
      hd = d / 2;
    const quad = (p0, p1, p2, p3, n, uw, vh) => {
      // p0 bottom-left, p1 bottom-right, p2 top-right, p3 top-left (seen from outside)
      for (const [p, u, v] of [
        [p0, 0, 0],
        [p1, uw, 0],
        [p2, uw, vh],
        [p0, 0, 0],
        [p2, uw, vh],
        [p3, 0, vh],
      ]) {
        this.pos.push(...p);
        this.nor.push(...n);
        this.uv.push(u, v);
        this.col.push(color.r, color.g, color.b);
      }
    };
    if (faces === 'walls' || faces === 'all') {
      const [su, sv] = uvs;
      quad(P(-hw, 0, hd), P(hw, 0, hd), P(hw, h, hd), P(-hw, h, hd), N(0, 1), w * su, h * sv);
      quad(P(hw, 0, -hd), P(-hw, 0, -hd), P(-hw, h, -hd), P(hw, h, -hd), N(0, -1), w * su, h * sv);
      quad(P(hw, 0, hd), P(hw, 0, -hd), P(hw, h, -hd), P(hw, h, hd), N(1, 0), d * su, h * sv);
      quad(P(-hw, 0, -hd), P(-hw, 0, hd), P(-hw, h, hd), P(-hw, h, -hd), N(-1, 0), d * su, h * sv);
    }
    if (faces === 'top' || faces === 'all') {
      quad(P(-hw, h, hd), P(hw, h, hd), P(hw, h, -hd), P(-hw, h, -hd), [0, 1, 0], 1, 1);
    }
  }
  // gable roof on top of a box (ridge along local x)
  roof(x, y0, z, a, w, d, rh, color) {
    const ca = Math.cos(a),
      sa = Math.sin(a);
    const P = (lx, ly, lz) => [x + lx * ca + lz * sa, y0 + ly, z - lx * sa + lz * ca];
    const hw = w / 2 + 0.4,
      hd = d / 2 + 0.5;
    const tri = (a1, b1, c1) => {
      const ux = b1[0] - a1[0],
        uy = b1[1] - a1[1],
        uz = b1[2] - a1[2],
        vx = c1[0] - a1[0],
        vy = c1[1] - a1[1],
        vz = c1[2] - a1[2];
      let nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      for (const p of [a1, b1, c1]) {
        this.pos.push(...p);
        this.nor.push(nx / l, ny / l, nz / l);
        this.uv.push(0, 0);
        this.col.push(color.r, color.g, color.b);
      }
    };
    const A = P(-hw, 0, hd),
      B = P(hw, 0, hd),
      C = P(hw, rh, 0),
      D = P(-hw, rh, 0),
      E = P(hw, 0, -hd),
      F = P(-hw, 0, -hd);
    tri(A, B, C);
    tri(A, C, D);
    tri(E, F, D);
    tri(E, D, C);
    tri(B, E, C);
    tri(F, A, D);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}

function canvasTex(w, h, draw, repeat = true) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// facade: 2 windows across (8 m) × 2 floors (7 m)
function facadeTextures(kind) {
  const rng = mulberry32(kind === 'house' ? 5 : 9);
  const day = canvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#f1efe9';
    ctx.fillRect(0, 0, w, h);
    for (let fy = 0; fy < 2; fy++)
      for (let fx = 0; fx < 2; fx++) {
        const x = fx * 64 + (kind === 'house' ? 18 : 10),
          y = fy * 64 + (kind === 'house' ? 16 : 12);
        const ww = kind === 'house' ? 26 : 44,
          wh = kind === 'house' ? 30 : 36;
        ctx.fillStyle = '#5d6b78';
        ctx.fillRect(x - 2, y - 2, ww + 4, wh + 4);
        ctx.fillStyle = '#2c3a48';
        ctx.fillRect(x, y, ww, wh);
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(x, y, ww * 0.45, wh);
      }
  });
  const night = canvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    for (let ty = 0; ty < 2; ty++)
      for (let tx = 0; tx < 2; tx++)
        for (let fy = 0; fy < 2; fy++)
          for (let fx = 0; fx < 2; fx++) {
            if (rng() < 0.55) continue;
            const x = tx * 128 + fx * 64 + (kind === 'house' ? 18 : 10),
              y = ty * 128 + fy * 64 + (kind === 'house' ? 16 : 12);
            const ww = kind === 'house' ? 26 : 44,
              wh = kind === 'house' ? 30 : 36;
            ctx.fillStyle = rng() < 0.7 ? '#ffd58a' : '#cfe3ff';
            ctx.fillRect(x, y, ww, wh);
          }
  });
  night.repeat.set(0.5, 0.5);
  return { day, night };
}

// ---------- the scenery builder ----------
export function buildScenery(net, terrain, scene, quality) {
  const rng = mulberry32(20261215);
  const col = new Colliders();
  const group = new THREE.Group();
  group.name = 'scenery';
  const emissive = []; // materials that glow at night
  const ground = (x, z) => terrain.height(x, z);
  const nearRoad = (x, z, pad) => {
    const r = net.nearestRoad(x, z, pad + 10);
    return r && r.dist < r.edge.halfW + pad;
  };
  const nearRingOrYard = (x, z, pad) => net.ringAt(x, z, pad + 6) || net.yardAt(x, z, pad);

  const bWalls = new BoxBatch(),
    bRoofs = new BoxBatch(),
    hWalls = new BoxBatch(),
    hRoofs = new BoxBatch(),
    misc = new BoxBatch();
  const C = (hex) => new THREE.Color(hex);
  const buildingColors = ['#e8e0d0', '#d6d3cc', '#c9b79c', '#b5654a', '#9aa5ad', '#e2d6b5', '#cfc6b8'].map(C);
  const houseColors = ['#efe6d2', '#f2f0e6', '#e3cfa8', '#d8c3a5', '#c7d1c2'].map(C);
  const roofColors = ['#8e3b2c', '#6b4a3a', '#4c4f55', '#a2502f'].map(C);

  // --- yards: warehouse, office, fuel canopy, walls
  const yards = net.nodes.filter((n) => n.kind === 'yard');
  const signs = [];
  for (const y of yards) {
    const a = Math.atan2(y.ux, y.uz); // local +z (depth) = ux,uz ; local +x = -v
    const city = net.nodes[y.city];
    const at = (lx, lz) => yardToWorld(y, lx, lz);
    const base = y.y + ROAD_LIFT;
    // warehouse behind the bays
    const wh = at(-8, y.hd + 11);
    bWalls.add(wh.x, base - 0.5, wh.z, a, 50, 11.5, 22, C('#d9d6cf'), [1 / 8, 1 / 7]);
    bRoofs.add(wh.x, base - 0.5, wh.z, a, 50, 11.5, 22, C('#6d737a'), undefined, 'top');
    col.box(wh.x, wh.z, a, 25, 11, 'building');
    // dock doors
    for (const b of yardBays(y)) {
      const p = at(b.lx, y.hd - 0.05);
      misc.add(p.x, base, p.z, a, 3.6, 4.2, 0.3, C('#4a5866'), [1, 1], 'all');
    }
    signs.push({ yard: y, city, pos: at(-8, y.hd + 0.2), a, base });
    // office near the gate on the bay side
    const of = at(-y.hw + 9, -y.hd + 8);
    bWalls.add(of.x, base - 0.3, of.z, a, 12, 7, 10, C(city.color).lerp(C('#ffffff'), 0.65), [1 / 8, 1 / 7]);
    bRoofs.add(of.x, base - 0.3, of.z, a, 12, 7, 10, C('#555b62'), undefined, 'top');
    col.box(of.x, of.z, a, 6, 5, 'building');
    // fuel station
    const fc = at(y.hw - 11, -y.hd + 21);
    misc.add(fc.x, base + 5.2, fc.z, a, 16, 0.9, 24, C('#f4f4f0'), [1, 1], 'all');
    misc.add(fc.x, base + 5.0, fc.z, a, 16.2, 0.3, 24.2, C(city.color), [1, 1], 'all');
    for (const [px, pz] of [
      [-6.5, -10],
      [6.5, -10],
      [-6.5, 10],
      [6.5, 10],
    ]) {
      const p = at(y.hw - 11 + px, -y.hd + 21 + pz);
      misc.add(p.x, base, p.z, a, 0.5, 5.2, 0.5, C('#d8d8d8'), [1, 1], 'walls');
      col.circle(p.x, p.z, 0.35, 'pole');
    }
    for (const pz of [-4, 4]) {
      const p = at(y.hw - 11, -y.hd + 21 + pz);
      misc.add(p.x, base, p.z, a, 1.6, 0.25, 1.0, C('#9a9a9a'), [1, 1], 'all');
      misc.add(p.x, base + 0.25, p.z, a, 0.8, 1.8, 0.6, C('#e94b35'), [1, 1], 'all');
      col.box(p.x, p.z, a, 0.8, 0.5, 'pump');
    }
    // concrete barriers around the yard, with a gate opening
    const wallC = C('#a9a69c');
    const seg = (lx0, lz0, lx1, lz1) => {
      const p = at((lx0 + lx1) / 2, (lz0 + lz1) / 2);
      const len = Math.hypot(lx1 - lx0, lz1 - lz0);
      const along = lx0 === lx1; // along depth
      const w = along ? 0.6 : len,
        d = along ? len : 0.6;
      misc.add(p.x, base - 0.2, p.z, a, w, 1.2, d, wallC, [1, 1], 'all');
      col.box(p.x, p.z, a, w / 2, d / 2, 'wall');
    };
    seg(-y.hw, -y.hd, -y.hw, y.hd);
    seg(y.hw, -y.hd, y.hw, y.hd);
    seg(-y.hw, -y.hd, -9, -y.hd);
    seg(9, -y.hd, y.hw, -y.hd);
    // gaps either side of the warehouse
    seg(-y.hw, y.hd, -34, y.hd);
    seg(18, y.hd, y.hw, y.hd);
  }

  // --- city buildings
  const cities = net.nodes.filter((n) => n.kind === 'ring' && n.city);
  for (const c of cities) {
    const tries = quality >= 1 ? 900 : 500;
    for (let t = 0; t < tries; t++) {
      const ang = rng() * TAU,
        dist = 45 + Math.sqrt(rng()) * 230;
      const x = c.x + Math.cos(ang) * dist,
        z = c.z + Math.sin(ang) * dist;
      const w = 10 + rng() * 14,
        d = 10 + rng() * 12;
      const rad = Math.hypot(w, d) / 2;
      if (nearRoad(x, z, rad + 5) || nearRingOrYard(x, z, rad + 12)) continue;
      if (col.overlaps(x, z, rad + 3)) continue;
      const r = net.nearestRoad(x, z, 120);
      const a = r ? Math.atan2(r.edge.tx[r.i], r.edge.tz[r.i]) : rng() * TAU;
      const centre = 1 - dist / 280;
      const h = 6 + rng() * 9 + (rng() < 0.35 ? centre * centre * 40 : 0);
      const g = Math.min(ground(x - w / 3, z - d / 3), ground(x + w / 3, z + d / 3), ground(x, z)) - 0.5;
      const color = buildingColors[Math.floor(rng() * buildingColors.length)];
      bWalls.add(x, g, z, a, w, h + 0.5, d, color);
      bRoofs.add(x, g, z, a, w, h + 0.5, d, C('#5a5f66').lerp(color, 0.2), undefined, 'top');
      if (h > 16 && rng() < 0.6)
        bRoofs.add(x, g + h + 0.5, z, a, w * 0.3, 2.2, d * 0.3, C('#777d84'), undefined, 'all');
      col.box(x, z, a, w / 2, d / 2, 'building');
    }
  }

  // --- villages along the roads
  const villageCount = quality >= 1 ? 22 : 12;
  for (let v = 0, guard = 0; v < villageCount && guard < 400; guard++) {
    const e = net.edges[Math.floor(rng() * net.edges.length)];
    if (e.kind === 'spur') continue;
    const i = Math.floor(e.n * (0.2 + rng() * 0.6));
    const vx = e.x[i],
      vz = e.z[i];
    if (cities.some((c) => Math.hypot(c.x - vx, c.z - vz) < 600)) continue;
    v++;
    const houses = 4 + Math.floor(rng() * 6);
    for (let k = 0; k < houses; k++) {
      const side = rng() < 0.5 ? -1 : 1;
      const along = (rng() - 0.5) * 160;
      const j = clamp(i + Math.round(along / 3), 0, e.n - 1);
      const off = e.halfW + 14 + rng() * 40;
      const x = e.x[j] - e.tz[j] * off * side,
        z = e.z[j] + e.tx[j] * off * side;
      const w = 9 + rng() * 5,
        d = 7 + rng() * 3;
      if (nearRoad(x, z, 9) || col.overlaps(x, z, 8)) continue;
      const a = Math.atan2(e.tx[j], e.tz[j]) + Math.PI / 2;
      const g = Math.min(ground(x - 3, z - 3), ground(x + 3, z + 3), ground(x, z)) - 0.4;
      hWalls.add(x, g, z, a, w, 5.4, d, houseColors[Math.floor(rng() * houseColors.length)], [1 / 8, 1 / 7]);
      hRoofs.roof(x, g + 5.4, z, a, w, d, 3 + rng(), roofColors[Math.floor(rng() * roofColors.length)]);
      col.box(x, z, a, w / 2, d / 2, 'building');
      // a barn now and then
      if (rng() < 0.25) {
        const bx = x - e.tz[j] * 18 * side,
          bz = z + e.tx[j] * 18 * side;
        if (!nearRoad(bx, bz, 9) && !col.overlaps(bx, bz, 9)) {
          const bg = ground(bx, bz) - 0.4;
          hWalls.add(bx, bg, bz, a, 16, 6, 10, C('#8b3a2b'), [0, 0]);
          hRoofs.roof(bx, bg + 6, bz, a, 16, 10, 3.5, C('#4c4f55'));
          col.box(bx, bz, a, 8, 5, 'building');
        }
      }
    }
  }

  const fac = facadeTextures('city'),
    hfac = facadeTextures('house');
  const wallMat = new THREE.MeshLambertMaterial({
    map: fac.day,
    vertexColors: true,
    emissiveMap: fac.night,
    emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: 0,
  });
  const houseMat = new THREE.MeshLambertMaterial({
    map: hfac.day,
    vertexColors: true,
    emissiveMap: hfac.night,
    emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: 0,
  });
  emissive.push({ mat: wallMat, max: 0.9 }, { mat: houseMat, max: 0.8 });
  const plain = new THREE.MeshLambertMaterial({ vertexColors: true });
  for (const [batch, mat, shadow] of [
    [bWalls, wallMat, true],
    [bRoofs, plain, true],
    [hWalls, houseMat, true],
    [hRoofs, plain, true],
    [misc, plain, true],
  ]) {
    if (!batch.pos.length) continue;
    addTiled(group, batch.geometry(), mat, 300, { cast: shadow });
  }

  // --- yard signs (company names on the warehouse)
  for (const s of signs) {
    const tex = canvasTex(
      1024,
      160,
      (ctx, w, h) => {
        ctx.fillStyle = s.city.color;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 84px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(s.city.company.toUpperCase(), w / 2, h / 2 + 4, w - 40);
      },
      false,
    );
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 5.6),
      new THREE.MeshLambertMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0 }),
    );
    emissive.push({ mat: m.material, max: 0.6 });
    m.position.set(s.pos.x, s.base + 7.4, s.pos.z);
    m.rotation.y = s.a + Math.PI; // face back toward the gate
    // the warehouse front wall faces -depth; offset slightly towards the gate so it doesn't z-fight
    m.position.x -= s.yard.ux * 0.35;
    m.position.z -= s.yard.uz * 0.35;
    group.add(m);
  }

  // --- city name signs and speed limit signs on every road into a city
  const signGeo = new THREE.PlaneGeometry(4.2, 1.4);
  const postMat = new THREE.MeshLambertMaterial({ color: '#8d9399' });
  const postGeo = new THREE.CylinderGeometry(0.07, 0.07, 2.6, 6);
  const limitTex = {};
  const limitSign = (v) =>
    (limitTex[v] ||= canvasTex(
      128,
      128,
      (ctx) => {
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(64, 64, 62, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = '#d0262d';
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.arc(64, 64, 54, 0, TAU);
        ctx.stroke();
        ctx.fillStyle = '#111';
        ctx.font = 'bold 54px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(v), 64, 68);
      },
      false,
    ));
  const placeSign = (x, z, faceAngle, mat, geo, h = 2.4) => {
    const y = ground(x, z);
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(x, y + 1.3, z);
    group.add(post);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y + h, z);
    m.rotation.y = faceAngle;
    group.add(m);
  };
  for (const e of net.edges) {
    if (e.kind === 'spur') continue;
    for (const end of [0, 1]) {
      const nodeId = end === 0 ? e.a : e.b;
      const c = net.nodes[nodeId];
      if (!c.city) continue;
      // find the sample where the 50 zone begins, travelling towards the city
      let i = end === 0 ? e.n - 1 : 0;
      const step = end === 0 ? -1 : 1;
      while (i >= 0 && i < e.n && e.lim[i] > 50) i += step;
      if (i < 0 || i >= e.n) continue;
      const dirSign = end === 0 ? -1 : 1; // travel direction relative to A→B
      const tx = e.tx[i] * dirSign,
        tz = e.tz[i] * dirSign;
      const off = e.halfW + 1.5;
      const x = e.x[i] + -tz * off,
        z = e.z[i] + tx * off; // right side of travel
      const face = Math.atan2(-tx, -tz); // face the oncoming driver
      const nameTex = canvasTex(
        256,
        84,
        (ctx, w, h) => {
          ctx.fillStyle = '#f2c230';
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = '#111';
          ctx.lineWidth = 6;
          ctx.strokeRect(5, 5, w - 10, h - 10);
          ctx.fillStyle = '#111';
          ctx.font = 'bold 40px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(c.name, w / 2, h / 2 + 2, w - 24);
        },
        false,
      );
      placeSign(x, z, face, new THREE.MeshLambertMaterial({ map: nameTex }), signGeo, 2.6);
      const x2 = e.x[i] + -tz * off - tx * 6,
        z2 = e.z[i] + tx * off - tz * 6;
      placeSign(
        x2,
        z2,
        face,
        new THREE.MeshLambertMaterial({ map: limitSign(50), transparent: true }),
        new THREE.CircleGeometry(0.6, 24),
        2.4,
      );
      // the open-road limit for the other direction, leaving town
      const j = clamp(i - step * 4, 0, e.n - 1);
      const lx = e.x[j] - -tz * off,
        lz = e.z[j] - tx * off;
      placeSign(
        lx,
        lz,
        face + Math.PI,
        new THREE.MeshLambertMaterial({ map: limitSign(e.limit), transparent: true }),
        new THREE.CircleGeometry(0.6, 24),
        2.4,
      );
    }
  }

  // --- street lamps in towns
  const lampSpots = [];
  for (const e of net.edges) {
    for (let i = 4; i < e.n - 4; i += 14) {
      if (e.lim[i] > 50 && e.kind !== 'spur') continue;
      for (const side of [-1, 1]) {
        const off = e.halfW + 1.2;
        lampSpots.push({
          x: e.x[i] - e.tz[i] * off * side,
          z: e.z[i] + e.tx[i] * off * side,
          a: Math.atan2(e.tx[i], e.tz[i]) + (side > 0 ? -Math.PI / 2 : Math.PI / 2),
        });
      }
    }
  }
  for (const n of net.nodes)
    if (n.kind === 'yard')
      for (const [lx, lz] of [
        [-40, -6],
        [-40, 22],
        [18, -26],
        [18, 22],
      ]) {
        const p = yardToWorld(n, lx, lz);
        lampSpots.push({ ...p, a: 0, yardLamp: true });
      }
  const poleGeo = new THREE.CylinderGeometry(0.09, 0.14, 8, 6).translate(0, 4, 0);
  const headGeo = new THREE.BoxGeometry(0.4, 0.18, 1.3).translate(0, 7.9, -0.45);
  const poles = new THREE.InstancedMesh(poleGeo, postMat, lampSpots.length);
  const lampMat = new THREE.MeshLambertMaterial({ color: '#bbb', emissive: '#ffcf86', emissiveIntensity: 0 });
  emissive.push({ mat: lampMat, max: 2.5 });
  const heads = new THREE.InstancedMesh(headGeo, lampMat, lampSpots.length);
  const m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    up = new THREE.Vector3(0, 1, 0),
    one = new THREE.Vector3(1, 1, 1);
  lampSpots.forEach((l, k) => {
    m4.compose(new THREE.Vector3(l.x, ground(l.x, l.z) - 0.1, l.z), q.setFromAxisAngle(up, l.a), one);
    poles.setMatrixAt(k, m4);
    heads.setMatrixAt(k, m4);
    col.circle(l.x, l.z, 0.25, 'pole');
  });
  group.add(poles, heads);

  // --- wind turbines on the hills
  const turbines = [];
  const turbineMat = new THREE.MeshLambertMaterial({ color: '#f3f4f2' });
  const tower = new THREE.CylinderGeometry(1.1, 2, 70, 10).translate(0, 35, 0);
  const nacelle = new THREE.BoxGeometry(3, 3, 8).translate(0, 70, -1.5);
  const towerGeo = mergeGeometries([tower, nacelle]);
  const bladeGeo = new THREE.BoxGeometry(1.2, 30, 0.3).translate(0, 15, 0);
  const rotorGeo = mergeGeometries([0, 1, 2].map((k) => bladeGeo.clone().rotateZ((k * TAU) / 3)));
  for (let t = 0, guard = 0; t < 16 && guard < 2000; guard++) {
    const x = (rng() * 2 - 1) * 2600,
      z = (rng() * 2 - 1) * 2600;
    const y = ground(x, z);
    if (y < 45 || nearRoad(x, z, 60) || cities.some((c) => Math.hypot(c.x - x, c.z - z) < 450)) continue;
    if (turbines.some((o) => Math.hypot(o.x - x, o.z - z) < 160)) continue;
    const m = new THREE.Mesh(towerGeo, turbineMat);
    m.position.set(x, y - 1, z);
    m.rotation.y = 0.6;
    m.castShadow = true;
    const rotor = new THREE.Mesh(rotorGeo, turbineMat);
    rotor.position.set(x + Math.sin(0.6) * 2.7, y + 69, z + Math.cos(0.6) * 2.7);
    rotor.rotation.y = 0.6;
    rotor.rotation.z = rng() * TAU;
    rotor.castShadow = true;
    group.add(m, rotor);
    col.circle(x, z, 2.2, 'pole');
    turbines.push({ x, z, rotor, speed: 0.6 + rng() * 0.4 });
    t++;
  }

  // --- speed cameras where some highways slow down for a town, 70 m into the lower limit
  const cameras = [];
  const camMat = new THREE.MeshLambertMaterial({ color: '#d9a400' });
  net.edges
    .filter((e) => e.kind === 'highway')
    .forEach((e, k) => {
      if (k % 2) return;
      const slowdown = (dir) => {
        for (let i = dir > 0 ? 1 : e.n - 2; i > 0 && i < e.n - 1; i += dir)
          if (e.lim[i] < e.lim[i - dir]) {
            const at = e.s[i] + 70 * dir;
            while (i > 1 && i < e.n - 2 && (e.s[i] - at) * dir < 0) i += dir;
            return { i, dir };
          }
        return null;
      };
      const spot = slowdown(k % 4 === 0 ? 1 : -1) || slowdown(k % 4 === 0 ? -1 : 1);
      if (!spot) return;
      const { i, dir } = spot;
      const tx = e.tx[i] * dir,
        tz = e.tz[i] * dir;
      const off = e.halfW + 1.5;
      const x = e.x[i] + -tz * off,
        z = e.z[i] + tx * off;
      const y = ground(x, z);
      const pole = new THREE.Mesh(postGeo, postMat);
      pole.scale.y = 1.4;
      pole.position.set(x, y + 1.8, z);
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.7, 0.9), camMat);
      box.position.set(x, y + 3.6, z);
      box.rotation.y = Math.atan2(tx, tz);
      group.add(pole, box);
      col.circle(x, z, 0.25, 'pole');
      cameras.push({ x, z, tx, tz, limit: e.lim[i] });
    });

  // --- trees
  const treeCount = [2500, 4500, 7000][quality];
  const conifer = mergeGeometries(
    [
      new THREE.CylinderGeometry(0.18, 0.25, 2.4, 4, 1, true).translate(0, 1.2, 0),
      new THREE.ConeGeometry(2.2, 5, 6, 1, true).translate(0, 4.0, 0),
      new THREE.ConeGeometry(1.5, 4, 6, 1, true).translate(0, 6.6, 0),
    ].map((g, k) => colorize(g, k ? '#2f5a2e' : '#5a4030')),
  );
  const leafy = mergeGeometries(
    [
      new THREE.CylinderGeometry(0.22, 0.32, 3, 4, 1, true).translate(0, 1.5, 0),
      new THREE.IcosahedronGeometry(2.6, 0).translate(0, 4.6, 0),
      new THREE.IcosahedronGeometry(1.9, 0).translate(1.2, 5.6, 0.6),
    ].map((g, k) => colorize(g, k ? '#4f7a32' : '#5a4030')),
  );
  const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const tA = [],
    tB = [];
  for (let k = 0, guard = 0; k < treeCount && guard < treeCount * 8; guard++) {
    // clumps: pick a centre, scatter a few around it
    const cx = (rng() * 2 - 1) * (PLAY_HALF + 300),
      cz = (rng() * 2 - 1) * (PLAY_HALF + 300);
    const n = 1 + Math.floor(rng() * 7);
    for (let j = 0; j < n && k < treeCount; j++) {
      const x = cx + (rng() - 0.5) * 50,
        z = cz + (rng() - 0.5) * 50;
      const y = ground(x, z);
      if (y > 175) continue;
      if (nearRoad(x, z, 7) || nearRingOrYard(x, z, 14)) continue;
      const city = cities.find((c) => Math.hypot(c.x - x, c.z - z) < CITY_ZONE - 20);
      if (city && rng() < 0.85) continue;
      if (col.overlaps(x, z, 2.5)) continue;
      const s = 0.75 + rng() * 0.7;
      (y > 70 || rng() < 0.4 ? tA : tB).push([x, y - 0.2, z, s, rng() * TAU]);
      col.circle(x, z, 0.5 * s, 'tree');
      k++;
    }
  }
  // trees go into 500 m tiles; the game hides far tiles and only lets near ones cast shadows
  const treeTiles = [];
  const TT = 500;
  for (const [list, geo] of [
    [tA, conifer],
    [tB, leafy],
  ]) {
    const byTile = new Map();
    for (const t of list) {
      const key = Math.floor(t[0] / TT) + ',' + Math.floor(t[2] / TT);
      if (!byTile.has(key)) byTile.set(key, []);
      byTile.get(key).push(t);
    }
    const tint = new THREE.Color();
    for (const [key, items] of byTile) {
      const im = new THREE.InstancedMesh(geo, treeMat, items.length);
      items.forEach(([x, y, z, s, r], k) => {
        m4.compose(
          new THREE.Vector3(x, y, z),
          q.setFromAxisAngle(up, r),
          new THREE.Vector3(s, s * (0.9 + (k % 5) * 0.06), s),
        );
        im.setMatrixAt(k, m4);
        tint.setHSL(0.22 + (k % 7) * 0.012, 0.35, 0.42 + (k % 3) * 0.05).multiplyScalar(2.2);
        im.setColorAt(k, tint);
      });
      im.computeBoundingSphere();
      im.castShadow = false;
      im.receiveShadow = false;
      const [kx, kz] = key.split(',').map(Number);
      treeTiles.push({ mesh: im, x: (kx + 0.5) * TT, z: (kz + 0.5) * TT });
      group.add(im);
    }
  }

  // roundabout islands are solid
  for (const n of net.nodes) if (n.kind === 'ring') col.circle(n.x, n.z, ISLAND_R - 0.3, 'island');

  scene.add(group);
  return { group, colliders: col, emissive, turbines, cameras, treeTiles };
}

function colorize(g, hex) {
  if (g.index) g = g.toNonIndexed();
  const c = new THREE.Color(hex),
    n = g.attributes.position.count,
    arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
