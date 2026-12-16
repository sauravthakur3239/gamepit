// Soft blob shadows: one textured quad under each vehicle instead of real shadow maps.
import * as THREE from 'three';

let mat = null;
const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

export function blobShadow(w, l) {
  if (!mat) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
    grd.addColorStop(0, 'rgba(0,0,0,0.55)');
    grd.addColorStop(0.6, 'rgba(0,0,0,0.3)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    mat = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(c),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
  }
  const m = new THREE.Mesh(geo, mat);
  m.scale.set(w, 1, l);
  m.position.y = 0.04;
  m.renderOrder = 1;
  return m;
}
