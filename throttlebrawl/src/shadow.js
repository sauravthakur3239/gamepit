// Soft blob shadows and shared radial glow texture: zero shadow-map overhead.
import * as THREE from 'three';

let shadowTex = null;
let sharedMat = null;
let glowTex = null;
const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

function getShadowTexture() {
  if (shadowTex) return shadowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 6, 64, 64, 62);
  grd.addColorStop(0, 'rgba(0,0,0,0.68)');
  grd.addColorStop(0.45, 'rgba(0,0,0,0.44)');
  grd.addColorStop(0.78, 'rgba(0,0,0,0.16)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  shadowTex = new THREE.CanvasTexture(c);
  shadowTex.colorSpace = THREE.SRGBColorSpace;
  return shadowTex;
}

export function softGlowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.28, 'rgba(255,255,255,0.65)');
  grd.addColorStop(0.65, 'rgba(255,255,255,0.18)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

export function blobShadow(w, l, ownMat = false) {
  const tex = getShadowTexture();
  let mMat;
  if (ownMat) {
    mMat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
  } else {
    if (!sharedMat) {
      sharedMat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
    }
    mMat = sharedMat;
  }
  const m = new THREE.Mesh(geo, mMat);
  m.scale.set(w, 1, l);
  m.position.y = 0.04;
  m.renderOrder = 1;
  m.userData.baseW = w;
  m.userData.baseL = l;
  m.userData.ownMat = ownMat;
  return m;
}
