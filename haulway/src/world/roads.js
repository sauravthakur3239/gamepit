// Road, roundabout and yard meshes.
import * as THREE from 'three';
import { ROAD_LIFT } from './network.js';
import { ISLAND_R } from './mapdata.js';
import { addTiled } from './tiles.js';

const DASH = 12; // texture repeats every 12 m along the road

function asphaltCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#3b3d40';
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < w * h * 0.08; i++) {
    const v = 45 + Math.random() * 30;
    ctx.fillStyle = `rgb(${v},${v},${v + 2})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 1, 1);
  }
  return { cv, ctx };
}

// one texture per road type: u across the road (0 = left edge), v along it
function roadTexture(halfW, lanes) {
  const W = 256,
    H = 512,
    { cv, ctx } = asphaltCanvas(W, H);
  const px = (m) => ((m + halfW) / (2 * halfW)) * W;
  const line = (m, width, dashed, color = '#e9e9e2') => {
    ctx.fillStyle = color;
    const x = px(m) - ((width / (2 * halfW)) * W) / 2,
      lw = Math.max(2, (width / (2 * halfW)) * W);
    if (dashed) ctx.fillRect(x, 0, lw, H * (4.5 / DASH));
    else ctx.fillRect(x, 0, lw, H);
  };
  // wear in the wheel tracks
  ctx.fillStyle = 'rgba(20,20,22,0.18)';
  for (const off of lanes)
    for (const s of [-1, 1]) for (const w of [-0.9, 0.9]) ctx.fillRect(px(s * off + w) - 6, 0, 12, H);
  const edge = halfW - 0.45;
  line(-edge, 0.2, false);
  line(edge, 0.2, false);
  if (lanes.length > 1) {
    line(-0.18, 0.15, false);
    line(0.18, 0.15, false);
    const mid = (lanes[0] + lanes[1]) / 2;
    line(-mid, 0.15, true);
    line(mid, 0.15, true);
  } else {
    line(0, 0.15, true);
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function plainAsphalt() {
  const { cv } = asphaltCanvas(128, 128);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function roadMaterial(tex) {
  return new THREE.MeshLambertMaterial({
    map: tex,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
}

export function buildRoads(net, scene) {
  const group = new THREE.Group();
  group.name = 'roads';
  const kinds = {};
  for (const e of net.edges) (kinds[e.kind === 'spur' ? 'local' : e.kind] ||= []).push(e);
  const skirtMat = new THREE.MeshLambertMaterial({ color: '#4b4a44', side: THREE.DoubleSide });
  const skirtPos = [];
  for (const kind in kinds) {
    const list = kinds[kind];
    const pos = [],
      uv = [],
      idx = [];
    for (const e of list) {
      const base = pos.length / 3,
        hw = e.halfW;
      for (let i = 0; i < e.n; i++) {
        const rx = -e.tz[i],
          rz = e.tx[i],
          y = e.y[i] + ROAD_LIFT;
        pos.push(e.x[i] - rx * hw, y, e.z[i] - rz * hw, e.x[i] + rx * hw, y, e.z[i] + rz * hw);
        uv.push(0, e.s[i] / DASH, 1, e.s[i] / DASH);
        if (i) {
          const a = base + (i - 1) * 2;
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          // skirts down both edges hide any gap to the terrain
          for (const side of [-1, 1]) {
            const x0 = e.x[i - 1] + side * -e.tz[i - 1] * hw,
              z0 = e.z[i - 1] + side * e.tx[i - 1] * hw,
              y0 = e.y[i - 1] + ROAD_LIFT;
            const x1 = e.x[i] + side * rx * hw,
              z1 = e.z[i] + side * rz * hw,
              y1 = y;
            if (side > 0)
              skirtPos.push(x0, y0, z0, x0, y0 - 1.6, z0, x1, y1, z1, x1, y1, z1, x0, y0 - 1.6, z0, x1, y1 - 1.6, z1);
            else
              skirtPos.push(x0, y0, z0, x1, y1, z1, x0, y0 - 1.6, z0, x1, y1, z1, x1, y1 - 1.6, z1, x0, y0 - 1.6, z0);
          }
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const e0 = list[0];
    addTiled(group, g, roadMaterial(roadTexture(e0.halfW, e0.lanes)), 400);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(skirtPos, 3));
  sg.computeVertexNormals();
  addTiled(group, sg, skirtMat, 400, { receive: false });

  // roundabouts
  const asphalt = plainAsphalt();
  asphalt.repeat.set(6, 6);
  const ringMat = new THREE.MeshLambertMaterial({
    map: asphalt,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  const lineMat = new THREE.MeshBasicMaterial({
    color: '#d9d9d2',
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -6,
  });
  const curbMat = new THREE.MeshLambertMaterial({ color: '#b9b6ad' });
  const islandMat = new THREE.MeshLambertMaterial({ color: '#4f7f34' });
  const flowerMat = new THREE.MeshLambertMaterial({ color: '#c94f7c' });
  for (const n of net.nodes) {
    if (n.kind !== 'ring') continue;
    const y = n.y + ROAD_LIFT;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(n.R, 48).rotateX(-Math.PI / 2), ringMat);
    disc.position.set(n.x, y - 0.01, n.z);
    disc.receiveShadow = true;
    group.add(disc);
    const inner = new THREE.Mesh(
      new THREE.RingGeometry(ISLAND_R + 0.6, ISLAND_R + 0.8, 48).rotateX(-Math.PI / 2),
      lineMat,
    );
    inner.position.set(n.x, y + 0.005, n.z);
    group.add(inner);
    const curb = new THREE.Mesh(new THREE.CylinderGeometry(ISLAND_R, ISLAND_R + 0.2, 0.35, 40), curbMat);
    curb.position.set(n.x, y + 0.17, n.z);
    group.add(curb);
    const grass = new THREE.Mesh(new THREE.CylinderGeometry(ISLAND_R - 0.4, ISLAND_R - 0.4, 0.5, 40), islandMat);
    grass.position.set(n.x, y + 0.2, n.z);
    grass.receiveShadow = true;
    group.add(grass);
    const bed = new THREE.Mesh(new THREE.CylinderGeometry(3, 3.6, 0.9, 20), flowerMat);
    bed.position.set(n.x, y + 0.5, n.z);
    group.add(bed);
  }

  // yards
  for (const n of net.nodes) {
    if (n.kind !== 'yard') continue;
    const tex = yardTexture(n);
    const mat = new THREE.MeshLambertMaterial({
      map: tex,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    const slab = new THREE.Mesh(new THREE.PlaneGeometry(n.hw * 2, n.hd * 2).rotateX(-Math.PI / 2), mat);
    slab.position.set(n.cx, n.y + ROAD_LIFT, n.cz);
    slab.rotation.y = Math.atan2(n.ux, n.uz);
    slab.receiveShadow = true;
    group.add(slab);
  }
  scene.add(group);
  return group;
}

// Yard layout in local metres: lx across (−hw..hw), lz from the gate (−hd) to the warehouse (+hd).
export function yardBays(n) {
  const bays = [];
  const count = 6,
    bw = 4.6,
    gap = 6.6,
    len = 17;
  for (let k = 0; k < count; k++) {
    const lx = (k - (count - 1) / 2) * gap - 8;
    bays.push({ lx, lz: n.hd - 1 - len / 2, w: bw, l: len });
  }
  return bays;
}
export function yardToWorld(n, lx, lz) {
  return { x: n.cx + n.vx * lx + n.ux * lz, z: n.cz + n.vz * lx + n.uz * lz };
}

function yardTexture(n) {
  const ppm = 8,
    W = n.hw * 2 * ppm,
    H = n.hd * 2 * ppm;
  const { cv, ctx } = asphaltCanvas(W, H);
  // canvas x = lx (but mirrored because the plane is rotated), canvas y = lz
  const X = (lx) => (n.hw - lx) * ppm,
    Y = (lz) => (lz + n.hd) * ppm;
  ctx.strokeStyle = '#e6e2d0';
  ctx.lineWidth = 0.18 * ppm;
  const drawGroundText = (text, x, y, size, color) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI); // readable when driving in from the gate toward the warehouse
    ctx.fillStyle = color;
    ctx.font = `bold ${size * ppm}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };
  yardBays(n).forEach((b, i) => {
    ctx.strokeRect(X(b.lx + b.w / 2), Y(b.lz - b.l / 2), b.w * ppm, b.l * ppm);
    drawGroundText(String(i + 1), X(b.lx), Y(b.lz - b.l / 2 - 2.2), 2.8, 'rgba(230,226,208,0.88)');
  });
  // fuel lane markings on the right side near the gate
  ctx.strokeStyle = '#f0c419';
  ctx.setLineDash([1.5 * ppm, 1 * ppm]);
  ctx.strokeRect(X(n.hw - 4), Y(-n.hd + 10), 14 * ppm, 22 * ppm);
  ctx.setLineDash([]);
  drawGroundText('FUEL', X(n.hw - 11), Y(-n.hd + 7.2), 2.2, '#f0c419');
  // subtle lane arrows inside the gate pointing into the yard apron
  ctx.fillStyle = 'rgba(230,226,208,0.45)';
  const ax = X(0),
    ay = Y(-n.hd + 5);
  ctx.beginPath();
  ctx.moveTo(ax, ay + 4 * ppm);
  ctx.lineTo(ax - 2.2 * ppm, ay + 1 * ppm);
  ctx.lineTo(ax + 2.2 * ppm, ay + 1 * ppm);
  ctx.closePath();
  ctx.fill();
  // edge band
  ctx.strokeStyle = '#7a776c';
  ctx.lineWidth = 0.6 * ppm;
  ctx.strokeRect(0, 0, W, H);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
