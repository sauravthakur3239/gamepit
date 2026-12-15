// Splits big merged meshes into map tiles so the renderer can skip what is off screen or far away.
import * as THREE from 'three';

export function splitByTiles(geo, tile) {
  if (geo.index) geo = geo.toNonIndexed();
  const pos = geo.attributes.position;
  const names = Object.keys(geo.attributes);
  const buckets = new Map();
  for (let t = 0; t < pos.count; t += 3) {
    const cx = (pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2)) / 3;
    const cz = (pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2)) / 3;
    const key = Math.floor(cx / tile) + ',' + Math.floor(cz / tile);
    let b = buckets.get(key);
    if (!b) {
      b = {};
      for (const n of names) b[n] = [];
      buckets.set(key, b);
    }
    for (const n of names) {
      const a = geo.attributes[n],
        s = a.itemSize,
        arr = a.array,
        out = b[n];
      for (let k = t * s; k < (t + 3) * s; k++) out.push(arr[k]);
    }
  }
  const out = [];
  for (const b of buckets.values()) {
    const g = new THREE.BufferGeometry();
    for (const n of names) g.setAttribute(n, new THREE.Float32BufferAttribute(b[n], geo.attributes[n].itemSize));
    g.computeBoundingSphere();
    out.push(g);
  }
  return out;
}

// add a merged geometry to a group as tiled meshes
export function addTiled(group, geo, mat, tile = 400, { cast = false, receive = true } = {}) {
  for (const g of splitByTiles(geo, tile)) {
    const m = new THREE.Mesh(g, mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    group.add(m);
  }
}
