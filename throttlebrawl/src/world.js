// Draws a track: road and terrain in 300 m chunks built ahead of the camera and dropped behind it,
// instanced biome scenery, 3D guardrails, utility wires, start/finish gantries, and unclipped sky/horizon.
import * as THREE from 'three';
import { SEG, ROAD_HALF, SHOULDER, CH } from './sim/data.js';
import { propGeos, vcMat, merge, disposeGeoMap } from './models.js';
import { softGlowTexture } from './shadow.js';
import { mulberry32, noise2, clamp, lerp } from './sim/util.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _c = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

const BACK_SEGS = 16; // extend 80 m behind z = 0 so rearview mirror never sees a void edge
const MAX_TERRAIN_VERTS = 22000;
const _tPos = new Float32Array(MAX_TERRAIN_VERTS * 3);
const _tCol = new Float32Array(MAX_TERRAIN_VERTS * 3);
const _tNor = new Float32Array(MAX_TERRAIN_VERTS * 3);

const ROAD_HAZARDS = new Set(['ramp', 'oil', 'gravel', 'cone', 'barrel', 'crate']);
const SLOPE_ALIGNED = new Set(['ramp', 'oil', 'gravel']);
const DESTRUCTIBLES = new Set(['cone', 'barrel', 'crate']);

function roadTexture(def) {
  const id = def.id;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  const base =
    id === 'city'
      ? '#2d2f35'
      : id === 'timber'
        ? '#393c42'
        : id === 'canyon'
          ? '#4b4440'
          : id === 'flats'
            ? '#424347'
            : '#46484e';
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 512);

  const rnd = mulberry32(def.seed + 7);
  // tarmac aggregate grain
  for (let i = 0; i < 4200; i++) {
    const v = (id === 'city' ? 34 : 44) + Math.floor(rnd() * 48);
    g.fillStyle = `rgba(${v},${v},${v + 4},0.42)`;
    g.fillRect(rnd() * 256, rnd() * 512, 1 + rnd() * 2.4, 1 + rnd() * 2.4);
  }
  // subtle tyre wear tracks in all 4 lanes
  g.fillStyle = 'rgba(14,14,18,0.24)';
  for (const x of [32, 80, 176, 224]) g.fillRect(x - 10, 0, 20, 512);

  // tar repair cracks/patches (fewer in city)
  const patches = id === 'city' ? 5 : 12;
  g.strokeStyle = 'rgba(18,18,22,0.45)';
  g.lineWidth = 2;
  for (let i = 0; i < patches; i++) {
    let x = 20 + rnd() * 216;
    let y = rnd() * 512;
    g.beginPath();
    g.moveTo(x, y);
    for (let s = 0; s < 4; s++) {
      x += (rnd() - 0.5) * 28;
      y += 14 + rnd() * 22;
      g.lineTo(x, y);
    }
    g.stroke();
  }

  // biome edge dust / grit feathering
  if (id === 'canyon' || id === 'flats' || id === 'coast') {
    const grdL = g.createLinearGradient(0, 0, 18, 0);
    grdL.addColorStop(0, id === 'canyon' ? 'rgba(190,130,84,0.35)' : 'rgba(160,145,112,0.28)');
    grdL.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grdL;
    g.fillRect(0, 0, 18, 512);
    const grdR = g.createLinearGradient(256, 0, 238, 0);
    grdR.addColorStop(0, id === 'canyon' ? 'rgba(190,130,84,0.35)' : 'rgba(160,145,112,0.28)');
    grdR.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grdR;
    g.fillRect(238, 0, 18, 512);
  }

  const px = (m) => ((m + ROAD_HALF) / (ROAD_HALF * 2)) * 256;
  // outer white shoulder lines
  g.fillStyle = '#e9e6da';
  g.fillRect(px(-6.75), 0, 5, 512);
  g.fillRect(px(6.75) - 5, 0, 5, 512);
  // dashed lane dividers
  for (const m of [-3.5, 3.5]) {
    g.fillRect(px(m) - 2.5, 0, 5, 190);
    g.fillRect(px(m) - 2.5, 256, 5, 190);
  }
  // double yellow centreline
  g.fillStyle = '#eab923';
  g.fillRect(px(0) - 6.5, 0, 4.5, 512);
  g.fillRect(px(0) + 2, 0, 4.5, 512);

  // subtle city crosswalk bars
  if (id === 'city') {
    g.fillStyle = 'rgba(235,235,240,0.45)';
    for (let x = 18; x < 242; x += 24) {
      if (Math.abs(x - 128) < 12) continue;
      g.fillRect(x, 22, 13, 34);
    }
  }

  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function checkerTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 16;
  const g = c.getContext('2d');
  for (let x = 0; x < 16; x++) {
    for (let y = 0; y < 4; y++) {
      g.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4';
      g.fillRect(x * 4, y * 4, 4, 4);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function bannerTexture(text, bg, fg) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 64);
  g.fillStyle = '#ff5a1f';
  g.fillRect(0, 0, 512, 8);
  g.fillRect(0, 56, 512, 8);
  g.fillStyle = fg;
  g.font = 'italic 800 38px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 33);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function worldPt(t, z, x, h, v) {
  if (z < 0) {
    v.set(-x, h, z);
    return v;
  }
  return t.toWorld(z, x, h, v);
}

function smoothSlope(t, z) {
  if (z <= 0) return 0;
  const z0 = Math.max(0, z - 2);
  const z1 = Math.min(t.end, z + 2);
  const dz = z1 - z0;
  return dz > 0.01 ? (t.heightAt(z1) - t.heightAt(z0)) / dz : 0;
}

export class World {
  constructor(scene, track, layout, quality) {
    this.scene = scene;
    this.track = track;
    this.layout = layout;
    this.def = track.def;
    this.quality = quality;
    this.group = new THREE.Group();
    this.fixed = new THREE.Group();
    scene.add(this.group, this.fixed);

    const def = this.def;
    this.wallL = layout.wallL;
    this.wallR = layout.wallR;
    this.seaLevel = layout.seaLevel;

    this.roadTex = roadTexture(def);
    this.roadMat = new THREE.MeshLambertMaterial({ map: this.roadTex });
    this.props = propGeos(def);
    this.chunks = new Map();
    this.nChunks = layout.nChunks;
    this.placements = layout.placements;
    this._ownedMaterials = [];
    this._ownedTextures = [this.roadTex];

    // precompute smoothed curvature and safe inside-curve max terrain offset to prevent self-intersection
    const N = track.N;
    this.smoothCurve = new Float32Array(N + 1);
    this.maxInnerD = new Float32Array(N + 1);
    for (let s = 0; s <= N; s++) {
      let sum = 0,
        cnt = 0;
      for (let k = Math.max(0, s - 4); k <= Math.min(N, s + 4); k++) {
        sum += track.curve[k];
        cnt++;
      }
      const sc = sum / cnt;
      this.smoothCurve[s] = sc;
      const ac = Math.abs(sc);
      this.maxInnerD[s] = ac > 0.0015 ? Math.max(SHOULDER + 2, 0.72 / ac) : 1e6;
    }

    // precompute biome RGB colors cleanly without per-segment hex string roundtrips
    this.colDirtA = new THREE.Color(def.dirt);
    this.colDirtB = new THREE.Color(def.dirt).multiplyScalar(0.92);
    this.colGrassA = new THREE.Color(def.grass[0]);
    this.colGrassB = new THREE.Color(def.grass[1]);

    // city streetlamp ground glow material (additive)
    if (def.id === 'city') {
      this.lampPoolGeo = new THREE.PlaneGeometry(6.8, 6.8).rotateX(-Math.PI / 2);
      this.lampPoolMat = new THREE.MeshBasicMaterial({
        map: softGlowTexture(),
        color: '#ffdf88',
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      this._ownedMaterials.push(this.lampPoolMat);
    }

    this.wireMat = new THREE.LineBasicMaterial({ color: '#1b1d22', transparent: true, opacity: 0.75 });
    this._ownedMaterials.push(this.wireMat);

    const keep = quality === 0 ? 0.55 : quality === 1 ? 0.8 : 1;
    this.keep = (p) => !p.far || p.hash < keep;

    this.buildSky();
    this.buildLines();
  }

  bandColor(kind, d0, d1, s, side, h, out) {
    const alt = (n) => Math.floor((s + 100) / n) % 2;
    if (d1 <= 7.15 && kind === 'city') return out.set('#96969e');
    if (d1 <= 7.65) {
      if (kind === 'city') return out.set(alt(2) ? '#d6d6dc' : '#808088');
      return out.set(alt(1) ? '#f0efe8' : '#c8322a');
    }
    if (d1 <= SHOULDER) return out.copy(alt(4) ? this.colDirtA : this.colDirtB);
    if (kind === 'city') return out.set(d1 <= 14.1 ? (alt(2) ? '#9a99a2' : '#91909a') : '#4d4c52');
    if (kind === 'wall') {
      const w = side < 0 ? this.wallL : this.wallR;
      if (d0 >= w - 0.01) {
        const band = Math.floor(h / 5) % 3;
        return out.set(band === 0 ? '#b2613d' : band === 1 ? '#994d30' : '#c4744a');
      }
    }
    if (kind === 'sea' && d0 >= 11) return out.set(d0 > 34 ? '#c9b48a' : '#897862');
    if (d1 <= 40) return out.copy(alt(6) ? this.colGrassA : this.colGrassB);
    return out.copy(this.colGrassA);
  }

  offsets(side) {
    const kind = this.layout.sideKind(side);
    if (kind === 'city') return [ROAD_HALF, 7.12, 7.6, SHOULDER, 14, 38];
    const d = [ROAD_HALF, 7.55, SHOULDER];
    if (kind === 'wall') {
      const w = side < 0 ? this.wallL : this.wallR;
      d.push(w, w + 3, w + 7, w + 13, w + 22, w + 35, 72, 105, 138);
    } else if (kind === 'sea') {
      d.push(11, 15, 21, 29, 39, 52, 68, 88, 114);
    } else {
      d.push(12, 17, 24, 34, 46, 60, 76, 94, 116, 142);
    }
    return d;
  }

  terrainH(kind, d, s, side, roadY) {
    if (d <= ROAD_HALF + 0.01) return 0; // seamless join with road edge
    if (kind === 'city') {
      if (d <= 7.15) return 0.15;
      if (d <= 7.65) return 0.16;
      if (d <= SHOULDER) return 0.17;
      return 0.18;
    }
    if (d <= 7.6) return 0.015; // crisp slightly raised rumble strip
    if (d <= SHOULDER + 0.01) return -0.04;
    const cs = clamp(s, 0, this.track.N);
    return this.layout.profile(kind, d, cs, side, roadY);
  }

  // sample the exact terrain triangle surface at (side, d, z) so props never float
  terrainYAt(side, d, z) {
    const kind = this.layout.sideKind(side);
    if (kind === 'city') return 0.18;
    const offs = this.offsets(side);
    const s = clamp(Math.floor(z / SEG), 0, this.track.N - 1);
    const fz = clamp(z / SEG - s, 0, 1);
    let k = 0;
    while (k < offs.length - 2 && d > offs[k + 1]) k++;
    const da = offs[k],
      db = offs[k + 1];
    const fd = db > da ? clamp((d - da) / (db - da), 0, 1) : 0;
    const y0 = this.track.y[s],
      y1 = this.track.y[s + 1];
    const ha0 = this.terrainH(kind, da, s, side, y0);
    const hb0 = this.terrainH(kind, db, s, side, y0);
    const ha1 = this.terrainH(kind, da, s + 1, side, y1);
    const hb1 = this.terrainH(kind, db, s + 1, side, y1);
    return lerp(lerp(ha0, hb0, fd), lerp(ha1, hb1, fd), fz);
  }

  clampD(side, s, d) {
    if (d <= SHOULDER + 0.1) return d;
    const cs = clamp(s, 0, this.track.N);
    const sc = this.smoothCurve[cs];
    return side * sc > 0.0015 ? Math.min(d, this.maxInnerD[cs]) : d;
  }

  buildChunk(ci) {
    const t = this.track;
    const s0 = ci === 0 ? -BACK_SEGS : ci * CH;
    const s1 = Math.min(t.N, (ci + 1) * CH);
    const g = new THREE.Group();

    // 1. road ribbon (CCW winding facing +Y up + slope-aligned normals)
    {
      const rows = s1 - s0 + 1;
      const pos = new Float32Array(rows * 2 * 3);
      const uv = new Float32Array(rows * 2 * 2);
      const nor = new Float32Array(rows * 2 * 3);
      for (let r = 0; r < rows; r++) {
        const z = (s0 + r) * SEG;
        const sl = smoothSlope(t, z);
        const yw = z <= 0 ? 0 : t.yawAt(z);
        _n.set(-sl * Math.sin(yw), 1, -sl * Math.cos(yw)).normalize();
        for (let k = 0; k < 2; k++) {
          worldPt(t, z, k ? ROAD_HALF : -ROAD_HALF, 0, _v);
          const o = (r * 2 + k) * 3;
          pos[o] = _v.x;
          pos[o + 1] = _v.y;
          pos[o + 2] = _v.z;
          nor[o] = _n.x;
          nor[o + 1] = _n.y;
          nor[o + 2] = _n.z;
          uv[(r * 2 + k) * 2] = k;
          uv[(r * 2 + k) * 2 + 1] = z / 24;
        }
      }
      const idx = new Uint16Array((rows - 1) * 6);
      let ip = 0;
      for (let r = 0; r < rows - 1; r++) {
        const a = r * 2;
        idx[ip++] = a;
        idx[ip++] = a + 1;
        idx[ip++] = a + 2;
        idx[ip++] = a + 1;
        idx[ip++] = a + 3;
        idx[ip++] = a + 2;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      g.add(new THREE.Mesh(geo, this.roadMat));
    }

    // 2. terrain + 3D coast guardrail (written directly into pre-allocated typed arrays)
    {
      let ptr = 0;
      const pushTri = (a, b, c, col) => {
        if (ptr + 3 > MAX_TERRAIN_VERTS) return;
        _e1.subVectors(b, a);
        _e2.subVectors(c, a);
        _n.crossVectors(_e1, _e2).normalize();
        const o = ptr * 3;
        _tPos[o] = a.x;
        _tPos[o + 1] = a.y;
        _tPos[o + 2] = a.z;
        _tPos[o + 3] = b.x;
        _tPos[o + 4] = b.y;
        _tPos[o + 5] = b.z;
        _tPos[o + 6] = c.x;
        _tPos[o + 7] = c.y;
        _tPos[o + 8] = c.z;
        for (let k = 0; k < 3; k++) {
          const j = o + k * 3;
          _tCol[j] = col.r;
          _tCol[j + 1] = col.g;
          _tCol[j + 2] = col.b;
          _tNor[j] = _n.x;
          _tNor[j + 1] = _n.y;
          _tNor[j + 2] = _n.z;
        }
        ptr += 3;
      };

      const A = new THREE.Vector3(),
        B = new THREE.Vector3(),
        Cc = new THREE.Vector3(),
        D = new THREE.Vector3();
      const E = new THREE.Vector3(),
        F = new THREE.Vector3(),
        G = new THREE.Vector3(),
        H = new THREE.Vector3();

      for (const side of [-1, 1]) {
        const kind = this.layout.sideKind(side);
        const offs = this.offsets(side);
        for (let s = s0; s < s1; s++) {
          const z0 = s * SEG,
            z1 = (s + 1) * SEG;
          const y0 = s < 0 ? 0 : t.y[s],
            y1 = s + 1 < 0 ? 0 : t.y[s + 1];
          for (let k = 0; k < offs.length - 1; k++) {
            const da0 = this.clampD(side, s, offs[k]);
            const db0 = this.clampD(side, s, offs[k + 1]);
            const da1 = this.clampD(side, s + 1, offs[k]);
            const db1 = this.clampD(side, s + 1, offs[k + 1]);
            const ha0 = this.terrainH(kind, da0, s, side, y0);
            const hb0 = this.terrainH(kind, db0, s, side, y0);
            const ha1 = this.terrainH(kind, da1, s + 1, side, y1);
            const hb1 = this.terrainH(kind, db1, s + 1, side, y1);
            worldPt(t, z0, side * da0, ha0, A);
            worldPt(t, z0, side * db0, hb0, B);
            worldPt(t, z1, side * da1, ha1, Cc);
            worldPt(t, z1, side * db1, hb1, D);
            this.bandColor(kind, offs[k], offs[k + 1], s, side, (ha0 + hb0) * 0.5, _c);
            if (side > 0) {
              pushTri(A, B, Cc, _c);
              pushTri(Cc, B, D, _c);
            } else {
              pushTri(A, Cc, B, _c);
              pushTri(Cc, D, B, _c);
            }
          }

          // 3D W-beam steel guardrail + grounded posts along coast cliff
          if (kind === 'sea') {
            const d = this.wallL;
            const dOut = d + 0.14;
            worldPt(t, z0, -d, 0.42, A);
            worldPt(t, z0, -d, 0.78, B);
            worldPt(t, z1, -d, 0.42, Cc);
            worldPt(t, z1, -d, 0.78, D);
            worldPt(t, z0, -dOut, 0.42, E);
            worldPt(t, z0, -dOut, 0.78, F);
            worldPt(t, z1, -dOut, 0.42, G);
            worldPt(t, z1, -dOut, 0.78, H);
            _c.set('#ced2d8');
            pushTri(A, B, Cc, _c);
            pushTri(Cc, B, D, _c); // inner face (+x toward road)
            _c.set('#aeb3ba');
            pushTri(E, G, F, _c);
            pushTri(G, H, F, _c); // outer face (-x toward sea)
            _c.set('#e2e5ea');
            pushTri(B, F, D, _c);
            pushTri(D, F, H, _c); // top flange

            if (s % 2 === 0) {
              const pz0 = z0,
                pz1 = z0 + 0.16;
              const pd0 = d + 0.04,
                pd1 = d + 0.2;
              worldPt(t, pz0, -pd0, -0.35, A);
              worldPt(t, pz0, -pd0, 0.82, B);
              worldPt(t, pz1, -pd0, -0.35, Cc);
              worldPt(t, pz1, -pd0, 0.82, D);
              worldPt(t, pz0, -pd1, -0.35, E);
              worldPt(t, pz0, -pd1, 0.82, F);
              worldPt(t, pz1, -pd1, -0.35, G);
              worldPt(t, pz1, -pd1, 0.82, H);
              _c.set('#737880');
              pushTri(A, B, Cc, _c);
              pushTri(Cc, B, D, _c);
              pushTri(E, G, F, _c);
              pushTri(G, H, F, _c);
              pushTri(A, E, B, _c);
              pushTri(E, F, B, _c);
              pushTri(Cc, D, G, _c);
              pushTri(D, H, G, _c);
            }
          }
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(_tPos.slice(0, ptr * 3), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(_tCol.slice(0, ptr * 3), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(_tNor.slice(0, ptr * 3), 3));
      g.add(new THREE.Mesh(geo, vcMat));
    }

    // 3. instanced scenery + curve chevrons + utility wires + city lamp light pools
    const list = this.placements[ci] || [];
    const byType = new Map();
    const polesL = [],
      polesR = [];
    const lamps = [];

    for (const p of list) {
      if (p.hit || !this.keep(p) || !this.props[p.type]) continue;
      let arr = byType.get(p.type);
      if (!arr) byType.set(p.type, (arr = []));
      arr.push(p);
      if (p.type === 'pole') (p.x < 0 ? polesL : polesR).push(p);
      if (p.type === 'lamp') lamps.push(p);
    }

    // add curve chevron signs along sharp bends (outside edge, non-solid visual guide)
    if (this.def.id !== 'city') {
      const chevrons = [];
      for (let s = Math.max(20, ci * CH); s < s1; s += 4) {
        const k = t.curve[s];
        if (Math.abs(k) < this.def.twist * 0.62) continue;
        const outSide = k > 0 ? -1 : 1; // outside of turn
        if (this.layout.sideKind(outSide) === 'sea') continue;
        const d = 10.6;
        const z = s * SEG;
        chevrons.push({
          type: 'chevron',
          z,
          x: outSide * d,
          y: this.terrainYAt(outSide, d, z) - 0.08,
          rot: outSide > 0 ? -0.4 : 0.4,
          sx: 1,
          sy: 1,
          sz: 1,
        });
      }
      if (chevrons.length) byType.set('chevron', chevrons);
    }

    const destructibles = [];
    for (const [type, items] of byType) {
      const geo = this.props[type];
      if (!geo || !items.length) continue;
      const mesh = new THREE.InstancedMesh(geo, vcMat, items.length);
      const isRoad = ROAD_HAZARDS.has(type) || type === 'building';
      const pitchSlope = SLOPE_ALIGNED.has(type);
      const isDestructible = DESTRUCTIBLES.has(type);
      for (let i = 0; i < items.length; i++) {
        const p = items[i];
        let py = p.y;
        if (!isRoad && Math.abs(p.x) > ROAD_HALF && type !== 'chevron') {
          py = this.terrainYAt(p.x < 0 ? -1 : 1, Math.abs(p.x), p.z) - 0.08;
        }
        worldPt(t, p.z, p.x, py, _v);
        if (pitchSlope) {
          _e.set(-Math.atan(smoothSlope(t, p.z)), t.yawAt(p.z), 0, 'YXZ');
          _q.setFromEuler(_e);
          if (p.rot) {
            _q2.setFromAxisAngle(_up, p.rot);
            _q.multiply(_q2);
          }
        } else {
          _q.setFromAxisAngle(_up, t.yawAt(p.z) + p.rot);
        }
        _m.compose(_v, _q, _s.set(p.sx || 1, p.sy || 1, p.sz || 1));
        mesh.setMatrixAt(i, _m);
        if (p.color) mesh.setColorAt(i, _c.set(p.color));
        if (isDestructible) destructibles.push({ prop: p, mesh, idx: i, hidden: false });
      }
      mesh.computeBoundingSphere();
      g.add(mesh);
    }
    if (destructibles.length) g.userData.destructibles = destructibles;

    // city streetlamp warm ground pools (1 InstancedMesh draw call per chunk)
    if (lamps.length && this.lampPoolGeo) {
      const pools = new THREE.InstancedMesh(this.lampPoolGeo, this.lampPoolMat, lamps.length);
      for (let i = 0; i < lamps.length; i++) {
        const p = lamps[i];
        const side = p.x < 0 ? -1 : 1;
        worldPt(t, p.z, p.x - side * 1.6, 0.21, _v);
        _q.setFromAxisAngle(_up, t.yawAt(p.z));
        _m.compose(_v, _q, _s.set(1, 1, 1));
        pools.setMatrixAt(i, _m);
      }
      pools.computeBoundingSphere();
      g.add(pools);
    }

    // utility wires connecting consecutive poles in flats
    if (polesL.length > 1 || polesR.length > 1) {
      const segs = [];
      for (const sideList of [polesL, polesR]) {
        if (sideList.length < 2) continue;
        sideList.sort((a, b) => a.z - b.z);
        const side = sideList[0].x < 0 ? -1 : 1;
        for (let i = 0; i < sideList.length - 1; i++) {
          const a = sideList[i],
            b = sideList[i + 1];
          if (b.z - a.z > 85) continue;
          const ya = this.terrainYAt(side, Math.abs(a.x), a.z) + 8.35;
          const yb = this.terrainYAt(side, Math.abs(b.x), b.z) + 8.35;
          const yMid = (ya + yb) * 0.5 - 0.9;
          const ywa = t.yawAt(a.z) + a.rot;
          const ywb = t.yawAt(b.z) + b.rot;
          const zm = (a.z + b.z) * 0.5;
          const xm = (a.x + b.x) * 0.5;
          for (const off of [-0.95, 0.95]) {
            worldPt(t, a.z, a.x, ya, _v);
            _v.x += Math.cos(ywa) * off;
            _v.z -= Math.sin(ywa) * off;
            worldPt(t, b.z, b.x, yb, _v2);
            _v2.x += Math.cos(ywb) * off;
            _v2.z -= Math.sin(ywb) * off;
            worldPt(t, zm, xm, yMid, _v3);
            _v3.x += Math.cos((ywa + ywb) * 0.5) * off;
            _v3.z -= Math.sin((ywa + ywb) * 0.5) * off;
            segs.push(_v.x, _v.y, _v.z, _v3.x, _v3.y, _v3.z, _v3.x, _v3.y, _v3.z, _v2.x, _v2.y, _v2.z);
          }
        }
      }
      if (segs.length) {
        const wGeo = new THREE.BufferGeometry();
        wGeo.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
        g.add(new THREE.LineSegments(wGeo, this.wireMat));
      }
    }

    this.group.add(g);
    return g;
  }

  buildSky() {
    const def = this.def;
    // keep all sky/sun/cloud/ridge layers inside 390 m with depthTest: false + depthWrite: false
    // so they NEVER clip against Low/Med camera.far (620/760) or rearCam.far (420..650)!
    if (def.id === 'coast') {
      // place golden coastal sun over the ocean on the upper-left, away from top-right speed HUD
      this.sunDir = new THREE.Vector3(0.42, 0.24, 0.87).normalize();
    } else {
      this.sunDir = new THREE.Vector3(...def.sunDir).normalize();
    }

    // smooth sky dome with 3-stop gradient + soft baked solar corona (opaque renderOrder -4 so world occludes it)
    const sky = new THREE.SphereGeometry(390, 48, 24);
    const top = new THREE.Color(def.skyTop);
    const mid = new THREE.Color(def.skyTop).lerp(new THREE.Color(def.skyBot), 0.55);
    const bot = new THREE.Color(def.skyBot);
    const fog = new THREE.Color(def.fog);
    const sunCol = new THREE.Color(def.sun);
    const coronaCol = new THREE.Color(def.sun).lerp(new THREE.Color('#fffbe8'), 0.45);
    const pos = sky.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i),
        py = pos.getY(i),
        pz = pos.getZ(i);
      const y = py / 390;
      if (y > 0) {
        if (y < 0.35) _c.copy(bot).lerp(mid, y / 0.35);
        else _c.copy(mid).lerp(top, Math.pow((y - 0.35) / 0.65, 0.8));
        _v.set(px, py, pz).normalize();
        const sd = Math.max(0, _v.dot(this.sunDir));
        _c.lerp(sunCol, Math.pow(sd, 6) * 0.32);
        _c.lerp(coronaCol, Math.pow(sd, 44) * 0.72);
      } else {
        _c.copy(fog);
      }
      col[i * 3] = _c.r;
      col[i * 3 + 1] = _c.g;
      col[i * 3 + 2] = _c.b;
    }
    sky.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const skyMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      fog: false,
      depthTest: false,
      depthWrite: false,
    });
    this.sky = new THREE.Mesh(sky, skyMat);
    this.sky.renderOrder = -4;
    this.scene.add(this.sky);

    // sun disc (opaque renderOrder -3 so mountains/buildings always occlude it cleanly)
    const sunMat = new THREE.MeshBasicMaterial({
      color: coronaCol,
      fog: false,
      depthTest: false,
      depthWrite: false,
    });
    this.sun = new THREE.Mesh(new THREE.CircleGeometry(10.5, 24), sunMat);
    this.sun.renderOrder = -3;
    this.scene.add(this.sun);

    // drifting low-poly cloud puffs around upper horizon (opaque renderOrder -3 so buildings/ridges occlude!)
    const rnd = mulberry32(def.seed + 17);
    const cloudParts = [];
    const nClouds = def.id === 'city' ? 14 : 20;
    for (let i = 0; i < nClouds; i++) {
      const a = (i / nClouds) * Math.PI * 2 + rnd() * 0.25;
      const dist = 345;
      const h = 42 + rnd() * 58;
      const w = 22 + rnd() * 30;
      const b = new THREE.BoxGeometry(w, 5 + rnd() * 5, 10 + rnd() * 10);
      b.rotateY(-a);
      b.translate(Math.sin(a) * dist, h, Math.cos(a) * dist);
      cloudParts.push(b);
    }
    const cloudGeo = merge(cloudParts);
    const cloudCol = new THREE.Color(def.skyBot).lerp(
      new THREE.Color(def.id === 'city' ? '#9e6274' : '#ffffff'),
      def.id === 'city' ? 0.22 : 0.42,
    );
    const cloudMat = new THREE.MeshBasicMaterial({
      color: cloudCol,
      fog: false,
      depthTest: false,
      depthWrite: false,
    });
    this.clouds = new THREE.Mesh(cloudGeo, cloudMat);
    this.clouds.renderOrder = -3;
    this.scene.add(this.clouds);

    // dual-layer parallax horizon ridges
    const makeRidge = (radius, amp, baseSeed, color, renderOrder, isCity) => {
      const rrnd = mulberry32(baseSeed);
      const parts = [];
      if (isCity) {
        const count = 88;
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2;
          const h = 16 + rrnd() * rrnd() * amp;
          const b = new THREE.BoxGeometry(14 + rrnd() * 18, h, 14);
          b.translate(0, h / 2 - 14, 0);
          b.rotateY(a);
          b.translate(Math.sin(a) * radius, 0, Math.cos(a) * radius);
          parts.push(b);
        }
      } else {
        const n = 72;
        const pos2 = [];
        for (let i = 0; i < n; i++) {
          const a0 = (i / n) * Math.PI * 2;
          const a1 = ((i + 1) / n) * Math.PI * 2;
          const h0 = 8 + Math.abs(noise2(i * 0.35 + baseSeed * 0.01, 3)) * amp + rrnd() * 6;
          const h1 = 8 + Math.abs(noise2((i + 1) * 0.35 + baseSeed * 0.01, 3)) * amp + rrnd() * 6;
          const p = (a, h) => [Math.sin(a) * radius, h, Math.cos(a) * radius];
          pos2.push(...p(a0, -24), ...p(a1, -24), ...p(a0, h0), ...p(a0, h0), ...p(a1, -24), ...p(a1, h1));
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3));
        parts.push(geo);
      }
      const cleaned = [];
      for (const p of parts) {
        const g = p.index ? p.toNonIndexed() : p;
        if (g !== p) p.dispose();
        if (g.attributes.uv) g.deleteAttribute('uv');
        if (g.attributes.normal) g.deleteAttribute('normal');
        cleaned.push(g);
      }
      const merged = merge(cleaned);
      const mat = new THREE.MeshBasicMaterial({
        color,
        fog: false,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.renderOrder = renderOrder;
      return mesh;
    };

    const farTint = new THREE.Color(def.fog).lerp(
      new THREE.Color(def.id === 'canyon' ? '#9e5a3b' : def.id === 'city' ? '#3b3352' : '#58687a'),
      0.3,
    );
    const nearTint = new THREE.Color(def.fog).lerp(
      new THREE.Color(def.id === 'canyon' ? '#7a3c24' : def.id === 'city' ? '#241e36' : '#2e3c4c'),
      0.52,
    );
    const ampFar = def.id === 'coast' ? 28 : def.id === 'flats' ? 18 : def.id === 'city' ? 88 : 66;
    const ampNear = def.id === 'coast' ? 18 : def.id === 'flats' ? 10 : def.id === 'city' ? 62 : 42;
    this.ridgeFar = makeRidge(360, ampFar, def.seed, farTint, -2, def.id === 'city');
    this.ridgeNear = makeRidge(345, ampNear, def.seed + 99, nearTint, -1, def.id === 'city');
    this.scene.add(this.ridgeFar, this.ridgeNear);

    // the sea (tessellated with subtle depth-hue & shimmer bands)
    if (def.left === 'sea') {
      const t = this.track;
      let minX = Infinity,
        maxX = -Infinity,
        minZ = Infinity,
        maxZ = -Infinity;
      for (let s = 0; s <= t.N; s += 10) {
        minX = Math.min(minX, t.px[s]);
        maxX = Math.max(maxX, t.px[s]);
        minZ = Math.min(minZ, t.pz[s]);
        maxZ = Math.max(maxZ, t.pz[s]);
      }
      const w = maxX - minX + 3000;
      const d = maxZ - minZ + 3000;
      const seaGeo = new THREE.PlaneGeometry(w, d, 24, 40);
      const spos = seaGeo.attributes.position;
      const scol = new Float32Array(spos.count * 3);
      const deep = new THREE.Color('#235e7c');
      const crest = new THREE.Color('#3988a8');
      for (let i = 0; i < spos.count; i++) {
        const wave = 0.5 + 0.5 * Math.sin(spos.getX(i) * 0.03 + spos.getY(i) * 0.04);
        _c.copy(deep).lerp(crest, wave * 0.55);
        scol[i * 3] = _c.r;
        scol[i * 3 + 1] = _c.g;
        scol[i * 3 + 2] = _c.b;
      }
      seaGeo.setAttribute('color', new THREE.BufferAttribute(scol, 3));
      const seaMat = new THREE.MeshLambertMaterial({ vertexColors: true });
      const sea = new THREE.Mesh(seaGeo, seaMat);
      sea.rotation.x = -Math.PI / 2;
      sea.position.set((minX + maxX) / 2, this.seaLevel, (minZ + maxZ) / 2);
      this.scene.add(sea);
      this.sea = sea;
    }
  }

  buildLines() {
    const t = this.track;
    const checker = checkerTexture();
    const mat = new THREE.MeshLambertMaterial({
      map: checker,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this._ownedTextures.push(checker);
    this._ownedMaterials.push(mat);

    const strip = (z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF * 2, 2.2), mat);
      t.toWorld(z, 0, 0.035, m.position);
      m.rotation.order = 'YXZ';
      m.rotation.y = t.yawAt(z);
      m.rotation.x = -Math.PI / 2 - Math.atan(smoothSlope(t, z));
      this.fixed.add(m);
    };
    strip(t.length);
    strip(48);

    const postGeo = new THREE.BoxGeometry(0.65, 8.0, 0.65);
    postGeo.translate(0, 3.1, 0); // extends -0.9..+7.1 so posts never float on shoulders
    const postMat = new THREE.MeshLambertMaterial({ color: '#26282e' });
    this._ownedMaterials.push(postMat);

    // start gantry at z = 48 with signal housing
    const startTex = bannerTexture('THROTTLE BRAWL', '#18191e', '#f3efe6');
    const startBannerMat = new THREE.MeshLambertMaterial({ map: startTex });
    this._ownedTextures.push(startTex);
    this._ownedMaterials.push(startBannerMat);

    const startArch = new THREE.Group();
    const sa = new THREE.Mesh(postGeo, postMat);
    const sb = new THREE.Mesh(postGeo, postMat);
    sa.position.x = 10.0;
    sb.position.x = -10.0;
    const sBanner = new THREE.Mesh(new THREE.BoxGeometry(20.6, 1.5, 0.35), [
      postMat,
      postMat,
      postMat,
      postMat,
      startBannerMat,
      startBannerMat,
    ]);
    sBanner.position.y = 6.6;
    const lightBox = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.65, 0.45), postMat);
    lightBox.position.y = 5.55;
    startArch.add(sa, sb, sBanner, lightBox);
    t.toWorld(48, 0, 0, startArch.position);
    startArch.rotation.y = t.yawAt(48);
    this.fixed.add(startArch);

    // finish gantry at z = t.length
    const finArch = new THREE.Group();
    const fa = new THREE.Mesh(postGeo, postMat);
    const fb = new THREE.Mesh(postGeo, postMat);
    fa.position.x = 10.0;
    fb.position.x = -10.0;
    const fBanner = new THREE.Mesh(new THREE.BoxGeometry(20.6, 1.65, 0.35), [
      postMat,
      postMat,
      postMat,
      postMat,
      mat,
      mat,
    ]);
    fBanner.position.y = 6.6;
    finArch.add(fa, fb, fBanner);
    t.toWorld(t.length, 0, 0, finArch.position);
    finArch.rotation.y = t.yawAt(t.length);
    this.fixed.add(finArch);
  }

  // keep c-2 .. c+3 chunks active (at most 1 chunk built per frame after initial frame)
  update(camZ, camPos) {
    const c = Math.floor(camZ / (CH * SEG));
    const initial = this.chunks.size === 0;
    let built = 0;

    // prioritize closest missing chunks ahead first, then behind
    for (let d = 0; d <= 3; d++) {
      for (const i of d === 0 ? [c] : [c + d, c - d]) {
        if (i < c - 2 || i > c + 3 || i < 0 || i >= this.nChunks || this.chunks.has(i)) continue;
        this.chunks.set(i, this.buildChunk(i));
        built++;
        if (!initial && built >= 1) break;
      }
      if (!initial && built >= 1) break;
    }

    for (const [i, g] of this.chunks) {
      if (i < c - 2 || i > c + 3) {
        this.group.remove(g);
        g.traverse((o) => {
          if (o.isInstancedMesh) {
            o.dispose();
          } else if ((o.isMesh || o.isLineSegments) && o.geometry) {
            o.geometry.dispose();
          }
        });
        this.chunks.delete(i);
      }
    }

    // hide destructible prop instances as soon as sim marks prop.hit = true
    for (const [, g] of this.chunks) {
      const dests = g.userData.destructibles;
      if (!dests) continue;
      for (let i = 0; i < dests.length; i++) {
        const d = dests[i];
        if (!d.hidden && d.prop.hit) {
          _m.makeScale(0, 0, 0);
          d.mesh.setMatrixAt(d.idx, _m);
          d.mesh.instanceMatrix.needsUpdate = true;
          d.hidden = true;
        }
      }
    }

    this.sky.position.copy(camPos);
    const baseY = this.track.heightAt(Math.max(0, camZ)) - 6;
    this.ridgeFar.position.set(camPos.x, baseY, camPos.z);
    this.ridgeNear.position.set(camPos.x, baseY - 2, camPos.z);
    this.clouds.position.set(camPos.x, baseY, camPos.z);
    this.clouds.rotation.y += 0.00025;
    this.sun.position.copy(camPos).addScaledVector(this.sunDir, 375);
    this.sun.lookAt(camPos);
  }

  dispose() {
    for (const [, g] of this.chunks) {
      this.group.remove(g);
      g.traverse((o) => {
        if (o.isInstancedMesh) {
          o.dispose();
        } else if ((o.isMesh || o.isLineSegments) && o.geometry) {
          o.geometry.dispose();
        }
      });
    }
    this.chunks.clear();

    const fixedGeos = new Set();
    this.fixed.traverse((o) => {
      if (o.isMesh && o.geometry) fixedGeos.add(o.geometry);
    });
    for (const g of fixedGeos) g.dispose();

    disposeGeoMap(this.props);
    if (this.lampPoolGeo) this.lampPoolGeo.dispose();
    this.roadMat.dispose();
    for (const m of this._ownedMaterials) m.dispose();
    for (const t of this._ownedTextures) t.dispose();

    for (const mesh of [this.sky, this.sun, this.clouds, this.ridgeFar, this.ridgeNear, this.sea]) {
      if (!mesh) continue;
      this.scene.remove(mesh);
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) mesh.material.dispose();
    }
    this.scene.remove(this.group, this.fixed);
  }
}
