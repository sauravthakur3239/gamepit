// Terrain: rolling hills, flat ground around towns, mountains at the edge of the map,
// and the ground pressed down under every road so the asphalt always sits on top.
import * as THREE from 'three';
import { NODES, WORLD_HALF } from './mapdata.js';
import { fbm, smoothstep, lerp, clamp } from '../util.js';

export function naturalHeight(x, z) {
  let h = fbm(x / 1100 + 3.1, z / 1100 - 7.4, 4) * 55 + fbm(x / 260, z / 260, 3) * 6 + 20;
  const e = Math.max(Math.abs(x), Math.abs(z));
  if (e > 2850) {
    const t = (e - 2850) / 450;
    h += t * t * 160 + fbm(x / 150, z / 150, 3) * 30 * clamp(t, 0, 1);
  }
  return h;
}

// height before roads are cut in: towns and junctions are flattened
export function makeBaseHeight() {
  const flats = NODES.map((n) => ({
    x: n.x,
    z: n.z,
    y: naturalHeight(n.x, n.z),
    r0: n.city ? 270 : 110,
    r1: n.city ? 500 : 260,
  }));
  return function base(x, z) {
    let h = naturalHeight(x, z);
    for (const f of flats) {
      const dx = x - f.x,
        dz = z - f.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > f.r1 * f.r1) continue;
      h = lerp(f.y, h, smoothstep(f.r0, f.r1, Math.sqrt(d2)));
    }
    return h;
  };
}

export class Terrain {
  constructor(base, net, quality) {
    this.net = net;
    const N = quality >= 2 ? 400 : quality === 1 ? 320 : 256;
    this.N = N;
    this.size = WORLD_HALF * 2;
    this.cell = this.size / N;
    const V = N + 1;
    const h = (this.h = new Float32Array(V * V));
    for (let j = 0; j < V; j++) {
      for (let i = 0; i < V; i++) {
        const x = -WORLD_HALF + i * this.cell,
          z = -WORLD_HALF + j * this.cell;
        let y = base(x, z);
        const r = net.nearestRoad(x, z, 80);
        if (r) {
          const hw = r.edge.halfW;
          const t = smoothstep(hw + 1.5, hw + 70, r.dist);
          y = lerp(r.y - 0.3, y, t);
        }
        // ring and yard ground sits just under their slabs
        for (const n of net.nodes) {
          if (n.kind === 'ring') {
            const d = Math.hypot(x - n.x, z - n.z);
            if (d < n.R + 30) y = lerp(n.y - 0.3, y, smoothstep(n.R + 2, n.R + 30, d));
          } else {
            const lx = Math.abs((x - n.cx) * n.vx + (z - n.cz) * n.vz) - n.hw;
            const lz = Math.abs((x - n.cx) * n.ux + (z - n.cz) * n.uz) - n.hd;
            const d = Math.max(lx, lz);
            if (d < 30) y = lerp(n.y - 0.3, y, smoothstep(2, 30, d));
          }
        }
        h[j * V + i] = y;
      }
    }
    this.mesh = this.buildMesh();
  }

  // bilinear height of the ground mesh
  height(x, z) {
    const V = this.N + 1;
    const fx = clamp((x + WORLD_HALF) / this.cell, 0, this.N - 1e-4),
      fz = clamp((z + WORLD_HALF) / this.cell, 0, this.N - 1e-4);
    const i = Math.floor(fx),
      j = Math.floor(fz),
      u = fx - i,
      v = fz - j;
    const h = this.h;
    // match the triangle split used by the mesh (diagonal from (i+1,j) to (i,j+1))
    const a = h[j * V + i],
      b = h[j * V + i + 1],
      c = h[(j + 1) * V + i],
      d = h[(j + 1) * V + i + 1];
    if (u + v <= 1) return a + (b - a) * u + (c - a) * v;
    return d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }

  // terrain as a grid of tiles (so off-screen tiles are skipped); normals come straight from the height grid
  buildMesh() {
    const N = this.N,
      V = N + 1,
      cell = this.cell,
      h = this.h;
    const col = new Float32Array(V * V * 3),
      nor = new Float32Array(V * V * 3);
    const grassA = new THREE.Color('#5c8a3a'),
      grassB = new THREE.Color('#7f9a45'),
      field = new THREE.Color('#a99a4e');
    const rock = new THREE.Color('#7a7368'),
      snow = new THREE.Color('#eef2f5'),
      dirt = new THREE.Color('#6e6040');
    const c = new THREE.Color(),
      n = new THREE.Vector3();
    for (let j = 0; j < V; j++) {
      for (let i = 0; i < V; i++) {
        const k = j * V + i;
        const x = -WORLD_HALF + i * cell,
          z = -WORLD_HALF + j * cell,
          y = h[k];
        const hl = h[j * V + Math.max(0, i - 1)],
          hr = h[j * V + Math.min(N, i + 1)];
        const hu = h[Math.max(0, j - 1) * V + i],
          hd = h[Math.min(N, j + 1) * V + i];
        n.set(-(hr - hl) / (2 * cell), 1, -(hd - hu) / (2 * cell)).normalize();
        nor[k * 3] = n.x;
        nor[k * 3 + 1] = n.y;
        nor[k * 3 + 2] = n.z;
        const slope = Math.hypot(hr - hl, hd - hu) / (2 * cell);
        const n1 = fbm(x / 300, z / 300, 2),
          n2 = fbm(x / 90 + 5, z / 90, 2);
        c.copy(grassA).lerp(grassB, clamp(n1 * 0.8 + 0.5, 0, 1));
        const fieldMask = smoothstep(0.25, 0.32, fbm(x / 520 - 9, z / 520 + 4, 2));
        if (fieldMask > 0) {
          const stripe = Math.sin((x * 0.7 + z * 0.3) / 6) > 0 ? 1 : 0.9;
          c.lerp(n2 > 0 ? field : dirt.clone().lerp(grassB, 0.4), fieldMask * 0.75 * stripe);
        }
        c.lerp(rock, smoothstep(0.35, 0.7, slope));
        c.lerp(snow, smoothstep(150, 210, y + n2 * 20));
        col[k * 3] = c.r;
        col[k * 3 + 1] = c.g;
        col[k * 3 + 2] = c.b;
      }
    }
    const group = new THREE.Group();
    group.name = 'terrain';
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, map: grassTexture() });
    const T = Math.ceil(N / 8);
    for (let tj = 0; tj < N; tj += T)
      for (let ti = 0; ti < N; ti += T) {
        const w = Math.min(T, N - ti),
          d = Math.min(T, N - tj),
          vw = w + 1;
        const cnt = vw * (d + 1);
        const pos = new Float32Array(cnt * 3),
          cl = new Float32Array(cnt * 3),
          nl = new Float32Array(cnt * 3),
          uv = new Float32Array(cnt * 2);
        for (let b = 0; b <= d; b++)
          for (let a = 0; a <= w; a++) {
            const k = (tj + b) * V + (ti + a),
              o = b * vw + a;
            const x = -WORLD_HALF + (ti + a) * cell,
              z = -WORLD_HALF + (tj + b) * cell;
            pos[o * 3] = x;
            pos[o * 3 + 1] = h[k];
            pos[o * 3 + 2] = z;
            for (let q = 0; q < 3; q++) {
              cl[o * 3 + q] = col[k * 3 + q];
              nl[o * 3 + q] = nor[k * 3 + q];
            }
            uv[o * 2] = x / 24;
            uv[o * 2 + 1] = z / 24;
          }
        const idx = [];
        for (let b = 0; b < d; b++)
          for (let a = 0; a < w; a++) {
            const p = b * vw + a,
              q = p + 1,
              r = p + vw,
              s2 = r + 1;
            idx.push(p, r, q, q, r, s2);
          }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(nl, 3));
        g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
        g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        g.setIndex(idx);
        g.computeBoundingSphere();
        const m = new THREE.Mesh(g, mat);
        m.receiveShadow = true;
        group.add(m);
      }
    return group;
  }
}

function grassTexture() {
  const s = 128,
    cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#d8d8d8';
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 2600; i++) {
    const v = 190 + Math.random() * 65;
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 2, 1 + Math.random() * 3);
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
