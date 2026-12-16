// Draws a track: road and terrain in 300 m chunks that are built just ahead of the camera and dropped
// behind it, instanced scenery, sky, sun, distant hills, the sea and the start / finish lines.
// Also owns the list of solid roadside objects the riders can hit.
import * as THREE from 'three';
import { SEG, ROAD_HALF, SHOULDER, CH } from './sim/data.js';
import { propGeos, vcMat, merge } from './models.js';
import { mulberry32, noise2 } from './sim/util.js';

const _v = new THREE.Vector3();
const _c = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

function roadTexture(city) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = city ? '#36373b' : '#3f4044';
  g.fillRect(0, 0, 128, 256);
  const rnd = mulberry32(7);
  for (let i = 0; i < 2600; i++) {
    const v = 40 + rnd() * 50;
    g.fillStyle = `rgba(${v},${v},${v + 4},0.5)`;
    g.fillRect(rnd() * 128, rnd() * 256, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  // tyre wear in each lane
  g.fillStyle = 'rgba(20,20,24,0.25)';
  for (const x of [16, 40, 88, 112]) g.fillRect(x - 5, 0, 10, 256);
  const px = (m) => ((m + ROAD_HALF) / (ROAD_HALF * 2)) * 128;
  g.fillStyle = '#e9e6da';
  g.fillRect(px(-6.75), 0, 3, 256);
  g.fillRect(px(6.75) - 3, 0, 3, 256);
  for (const m of [-3.5, 3.5]) g.fillRect(px(m) - 1.5, 0, 3, 100);
  g.fillStyle = '#e8b923';
  g.fillRect(px(0) - 4, 0, 2.5, 256);
  g.fillRect(px(0) + 1.5, 0, 2.5, 256);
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
  for (let x = 0; x < 16; x++)
    for (let y = 0; y < 4; y++) {
      g.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4';
      g.fillRect(x * 4, y * 4, 4, 4);
    }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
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
    this.roadMat = new THREE.MeshLambertMaterial({ map: roadTexture(def.id === 'city') });
    this.props = propGeos(def);
    this.chunks = new Map();
    this.nChunks = layout.nChunks;
    this.placements = layout.placements;
    const keep = quality === 0 ? 0.55 : quality === 1 ? 0.8 : 1;
    this.keep = (p) => !p.far || p.hash < keep;
    this.buildSky();
    this.buildLines();
  }

  bandColor(kind, d0, d1, s, side, h) {
    const def = this.def;
    const alt = (n) => Math.floor(s / n) % 2;
    if (d1 <= 7.6) {
      if (def.id === 'city') return alt(2) ? '#d8d8d8' : '#6a6a70';
      return alt(2) ? '#f2f2f2' : '#c8302a';
    }
    if (d1 <= SHOULDER) return alt(4) ? def.dirt : shade(def.dirt, 0.92);
    if (kind === 'city') return d1 <= 14 ? (alt(2) ? '#9b9aa2' : '#92919a') : '#55545a';
    if (kind === 'wall') {
      const w = side < 0 ? this.wallL : this.wallR;
      if (d0 >= w - 0.01) return Math.floor(h / 6) % 2 ? '#b05f3c' : '#9a4d31';
    }
    if (kind === 'sea' && d0 >= 11) return d0 > 34 ? '#c9b48a' : '#8b7a63';
    if (d1 <= 40) return alt(6) ? def.grass[0] : def.grass[1];
    return def.grass[0];
  }

  offsets(side) {
    const kind = this.layout.sideKind(side);
    const d = [ROAD_HALF, 7.6, SHOULDER];
    if (kind === 'wall') {
      const w = side < 0 ? this.wallL : this.wallR;
      d.push(w, w + 3, w + 8, w + 16, w + 30, 80, 140);
    } else if (kind === 'sea') d.push(11, 16, 26, 42, 70, 120);
    else if (kind === 'city') d.push(14, 40);
    else d.push(13, 20, 32, 55, 95, 150);
    return d;
  }

  buildChunk(ci) {
    const t = this.track;
    const s0 = ci * CH,
      s1 = Math.min(t.N, s0 + CH);
    const g = new THREE.Group();
    // road
    {
      const rows = s1 - s0 + 1;
      const pos = new Float32Array(rows * 2 * 3),
        uv = new Float32Array(rows * 2 * 2),
        nor = new Float32Array(rows * 2 * 3);
      for (let r = 0; r < rows; r++) {
        const z = (s0 + r) * SEG;
        for (let k = 0; k < 2; k++) {
          t.toWorld(z, k ? ROAD_HALF : -ROAD_HALF, 0, _v);
          const o = (r * 2 + k) * 3;
          pos[o] = _v.x;
          pos[o + 1] = _v.y;
          pos[o + 2] = _v.z;
          nor[o + 1] = 1;
          uv[(r * 2 + k) * 2] = k;
          uv[(r * 2 + k) * 2 + 1] = z / 24;
        }
      }
      const idx = [];
      for (let r = 0; r < rows - 1; r++) {
        const a = r * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(idx);
      g.add(new THREE.Mesh(geo, this.roadMat));
    }
    // terrain, one flat-coloured quad per band per segment
    {
      const P = [],
        C = [];
      const push = (a, b, c, col) => {
        _c.set(col);
        for (const v of [a, b, c]) {
          P.push(v.x, v.y, v.z);
          C.push(_c.r, _c.g, _c.b);
        }
      };
      const A = new THREE.Vector3(),
        B = new THREE.Vector3(),
        Cc = new THREE.Vector3(),
        D = new THREE.Vector3();
      for (const side of [-1, 1]) {
        const kind = this.layout.sideKind(side);
        const offs = this.offsets(side);
        for (let s = s0; s < s1; s++) {
          const z0 = s * SEG,
            z1 = (s + 1) * SEG;
          const y0 = t.y[s],
            y1 = t.y[s + 1];
          for (let k = 0; k < offs.length - 1; k++) {
            const da = offs[k],
              db = offs[k + 1];
            const ha0 = this.layout.profile(kind, da, s, side, y0),
              hb0 = this.layout.profile(kind, db, s, side, y0);
            const ha1 = this.layout.profile(kind, da, s + 1, side, y1),
              hb1 = this.layout.profile(kind, db, s + 1, side, y1);
            t.toWorld(z0, side * da, ha0, A);
            t.toWorld(z0, side * db, hb0, B);
            t.toWorld(z1, side * da, ha1, Cc);
            t.toWorld(z1, side * db, hb1, D);
            const col = this.bandColor(kind, da, db, s, side, (ha0 + hb0) * 0.5);
            if (side > 0) {
              push(A, B, Cc, col);
              push(Cc, B, D, col);
            } else {
              push(A, Cc, B, col);
              push(Cc, D, B, col);
            }
          }
          // guardrail along the sea cliff
          if (kind === 'sea') {
            const d = this.wallL;
            t.toWorld(z0, -d, 0.35, A);
            t.toWorld(z0, -d, 0.85, B);
            t.toWorld(z1, -d, 0.35, Cc);
            t.toWorld(z1, -d, 0.85, D);
            push(A, B, Cc, '#c9ccd2');
            push(Cc, B, D, '#c9ccd2');
            push(A, Cc, B, '#aeb2b8');
            push(Cc, D, B, '#aeb2b8');
            if (s % 2 === 0) {
              t.toWorld(z0, -d - 0.1, 0, A);
              t.toWorld(z0, -d - 0.1, 0.8, B);
              t.toWorld(z0 + 0.25, -d - 0.1, 0, Cc);
              t.toWorld(z0 + 0.25, -d - 0.1, 0.8, D);
              push(A, B, Cc, '#7d8188');
              push(Cc, B, D, '#7d8188');
            }
          }
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
      geo.computeVertexNormals();
      g.add(new THREE.Mesh(geo, vcMat));
    }
    // scenery instances
    const list = this.placements[ci];
    const byType = new Map();
    for (const p of list) {
      if (!this.keep(p)) continue;
      if (!byType.has(p.type)) byType.set(p.type, []);
      byType.get(p.type).push(p);
    }
    for (const [type, items] of byType) {
      const mesh = new THREE.InstancedMesh(this.props[type], vcMat, items.length);
      items.forEach((p, i) => {
        t.toWorld(p.z, p.x, p.y, _v);
        _q.setFromAxisAngle(_up, t.yawAt(p.z) + p.rot);
        _m.compose(_v, _q, _s.set(p.sx, p.sy, p.sz));
        mesh.setMatrixAt(i, _m);
        if (p.color) mesh.setColorAt(i, _c.set(p.color));
      });
      mesh.computeBoundingSphere();
      g.add(mesh);
    }
    this.group.add(g);
    return g;
  }

  buildSky() {
    const def = this.def;
    const sky = new THREE.SphereGeometry(900, 24, 12);
    const top = new THREE.Color(def.skyTop),
      bot = new THREE.Color(def.skyBot),
      fog = new THREE.Color(def.fog);
    const pos = sky.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 900;
      const c = y > 0 ? bot.clone().lerp(top, Math.pow(y, 0.6)) : fog.clone();
      col.set([c.r, c.g, c.b], i * 3);
    }
    sky.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.sky = new THREE.Mesh(
      sky,
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }),
    );
    this.sky.renderOrder = -2;
    this.scene.add(this.sky);
    // sun
    this.sunDir = new THREE.Vector3(...def.sunDir).normalize();
    this.sun = new THREE.Mesh(
      new THREE.CircleGeometry(20, 24),
      new THREE.MeshBasicMaterial({ color: def.sun, fog: false, depthWrite: false }),
    );
    this.sun.renderOrder = -1;
    this.scene.add(this.sun);
    // distant ridge (or skyline) all around the horizon
    const rnd = mulberry32(def.seed);
    const parts = [];
    const ridgeCol = new THREE.Color(def.fog).lerp(new THREE.Color(def.id === 'canyon' ? '#8a4a30' : '#3c4a5a'), 0.38);
    if (def.id === 'city') {
      for (let i = 0; i < 90; i++) {
        const a = (i / 90) * Math.PI * 2;
        const h = 30 + rnd() * rnd() * 160;
        const b = new THREE.BoxGeometry(30 + rnd() * 40, h, 30);
        b.translate(0, h / 2 - 20, 0);
        b.rotateY(a);
        b.translate(Math.sin(a) * 820, 0, Math.cos(a) * 820);
        parts.push(b);
      }
    } else {
      const n = 72;
      const amp = def.id === 'coast' ? 50 : def.id === 'flats' ? 30 : 110;
      const pos2 = [];
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2,
          a1 = ((i + 1) / n) * Math.PI * 2;
        const h0 = 20 + Math.abs(noise2(i * 0.35, 3)) * amp + rnd() * 12;
        const h1 = 20 + Math.abs(noise2((i + 1) * 0.35, 3)) * amp + rnd() * 12;
        const R = 820;
        const p = (a, h) => [Math.sin(a) * R, h, Math.cos(a) * R];
        pos2.push(...p(a0, -40), ...p(a1, -40), ...p(a0, h0), ...p(a0, h0), ...p(a1, -40), ...p(a1, h1));
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3));
      parts.push(geo);
    }
    const ridge = merge(
      parts
        .map((p) => (p.index ? p.toNonIndexed() : p))
        .map((p) => (p.deleteAttribute('uv'), p.deleteAttribute('normal'), p)),
    );
    this.ridge = new THREE.Mesh(
      ridge,
      new THREE.MeshBasicMaterial({ color: ridgeCol, fog: false, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.ridge.renderOrder = -1;
    this.scene.add(this.ridge);
    // the sea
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
      const sea = new THREE.Mesh(
        new THREE.PlaneGeometry(maxX - minX + 3000, maxZ - minZ + 3000),
        new THREE.MeshLambertMaterial({ color: '#2f7393' }),
      );
      sea.rotation.x = -Math.PI / 2;
      sea.position.set((minX + maxX) / 2, this.seaLevel, (minZ + maxZ) / 2);
      this.scene.add(sea);
      this.sea = sea;
    }
  }

  buildLines() {
    const t = this.track;
    const checker = checkerTexture();
    const mat = new THREE.MeshLambertMaterial({ map: checker });
    const strip = (z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF * 2, 2.2), mat);
      t.toWorld(z, 0, 0.03, m.position);
      m.rotation.set(-Math.PI / 2, t.yawAt(z), 0, 'YXZ');
      this.fixed.add(m);
    };
    strip(t.length);
    strip(48);
    // finish arch
    const arch = new THREE.Group();
    const post = new THREE.BoxGeometry(0.6, 7, 0.6);
    post.translate(0, 3.5, 0);
    const pm = new THREE.MeshLambertMaterial({ color: '#2a2a2e' });
    const a = new THREE.Mesh(post, pm),
      b = new THREE.Mesh(post, pm);
    a.position.x = 10;
    b.position.x = -10;
    const banner = new THREE.Mesh(new THREE.BoxGeometry(20.6, 1.6, 0.3), [pm, pm, pm, pm, mat, mat]);
    banner.position.y = 6.6;
    checker.wrapS = THREE.RepeatWrapping;
    arch.add(a, b, banner);
    t.toWorld(t.length, 0, 0, arch.position);
    arch.rotation.y = t.yawAt(t.length);
    this.fixed.add(arch);
  }

  // keep chunks around the camera, drop the rest
  update(camZ, camPos) {
    const c = Math.floor(camZ / (CH * SEG));
    for (let i = c - 1; i <= c + 3; i++) {
      if (i < 0 || i >= this.nChunks || this.chunks.has(i)) continue;
      this.chunks.set(i, this.buildChunk(i));
    }
    for (const [i, g] of this.chunks) {
      if (i < c - 1 || i > c + 3) {
        this.group.remove(g);
        g.traverse((o) => {
          if (o.isMesh && o.geometry && !o.isInstancedMesh) o.geometry.dispose();
          if (o.isInstancedMesh) o.dispose();
        });
        this.chunks.delete(i);
      }
    }
    this.sky.position.copy(camPos);
    this.ridge.position.set(camPos.x, this.track.heightAt(camZ) - 10, camPos.z);
    this.sun.position.copy(camPos).addScaledVector(this.sunDir, 780);
    this.sun.lookAt(camPos);
  }

  dispose() {
    for (const [, g] of this.chunks)
      g.traverse((o) => {
        if (o.isMesh && !o.isInstancedMesh) o.geometry.dispose();
      });
    this.scene.remove(this.group, this.fixed, this.sky, this.sun, this.ridge);
    if (this.sea) this.scene.remove(this.sea);
  }
}

function shade(hex, k) {
  return '#' + _c.set(hex).multiplyScalar(k).getHexString();
}
