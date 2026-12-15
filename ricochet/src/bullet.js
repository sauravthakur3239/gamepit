// A detailed rifle bullet (spitzer boat-tail with a copper jacket) and the textures for impact marks.
import * as THREE from 'three';

// Bullet size in metres. A real 7.62 mm round is 29 x 7.8 mm; this one is about 3x that so it reads
// on screen, with the same proportions.
export const BULLET_LEN = 0.09;
export const BULLET_R = 0.0122;

// Profile from the base (y = 0) to the tip (y = BULLET_LEN), as [radius, y].
function profile() {
  const R = BULLET_R,
    L = BULLET_LEN;
  const pts = [];
  const bands = {}; // v ranges (0-1 along the point list) for texturing
  pts.push([0, 0]);
  pts.push([R * 0.74, 0]);
  pts.push([R * 0.78, 0.0015]); // rounded base edge
  pts.push([R, 0.016]); // boat tail
  bands.bearing0 = pts.length - 1;
  pts.push([R, 0.026]);
  pts.push([R * 0.955, 0.0275]); // cannelure groove
  pts.push([R * 0.955, 0.0315]);
  pts.push([R, 0.033]);
  pts.push([R, 0.043]); // end of bearing surface
  bands.bearing1 = pts.length - 1;
  // tangent ogive to a small rounded tip
  const Lo = L - 0.043;
  const rho = (R * R + Lo * Lo) / (2 * R);
  const N = 16;
  for (let i = 1; i <= N; i++) {
    const x = (i / N) * Lo * 0.985;
    const r = Math.sqrt(rho * rho - x * x) + R - rho;
    pts.push([Math.max(r, 0.0006), 0.043 + x]);
  }
  pts.push([0.0003, L - 0.0002]);
  pts.push([0, L]);
  return { pts: pts.map(([r, y]) => new THREE.Vector2(r, y)), bands };
}

// Copper jacket texture: brushed streaks, a darker cannelure, and six rifling engravings
// across the bearing surface (they are what make the spin visible).
function jacketTexture(bands, count) {
  const W = 256,
    H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#e0925e';
  g.fillRect(0, 0, W, H);
  // fine machining streaks around the circumference (horizontal in u)
  for (let i = 0; i < 260; i++) {
    const y = Math.random() * H;
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,220,190' : '120,60,30'},${0.05 + Math.random() * 0.08})`;
    g.fillRect(0, y, W, 1);
  }
  const vy = (idx) => H - (idx / (count - 1)) * H; // canvas y for a profile point (v = 0 at the base)
  const b0 = vy(bands.bearing0),
    b1 = vy(bands.bearing1);
  // cannelure: points bearing0+2 .. bearing0+3
  g.fillStyle = 'rgba(70,35,20,0.55)';
  g.fillRect(0, vy(bands.bearing0 + 3), W, vy(bands.bearing0 + 2) - vy(bands.bearing0 + 3) + 1);
  // rifling engravings: slightly slanted bright-edged grooves
  for (let k = 0; k < 6; k++) {
    const x0 = (k / 6) * W;
    g.save();
    g.beginPath();
    g.rect(0, b1, W, b0 - b1);
    g.clip();
    // a groove with a lit edge, twisting only slightly (1 turn in ~30 calibres)
    for (const [dx, col, w] of [
      [0, 'rgba(70,32,16,0.6)', 5],
      [5, 'rgba(255,214,180,0.45)', 2],
    ]) {
      g.strokeStyle = col;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x0 + dx, b0);
      g.lineTo(x0 + dx + 5, b1);
      g.stroke();
    }
    g.restore();
  }
  // slight tarnish towards the tip
  const grad = g.createLinearGradient(0, 0, 0, b1);
  grad.addColorStop(0, 'rgba(90,40,20,0.25)');
  grad.addColorStop(1, 'rgba(90,40,20,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, b1);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function makeBulletMesh() {
  const { pts, bands } = profile();
  const geo = new THREE.LatheGeometry(pts, 28);
  geo.rotateX(Math.PI / 2); // nose along +z, so Object3D.lookAt points it forward
  const mat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: jacketTexture(bands, pts.length),
    metalness: 1,
    roughness: 0.3,
    envMapIntensity: 1.2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.z = -BULLET_LEN / 2; // the group's origin is the bullet's middle
  return mesh;
}

// The faint cone of disturbed air streaming off the bullet.
export function makeWake() {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.5)');
  grad.addColorStop(1, 'rgba(255,255,255,1)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 128);
  const len = 0.34;
  const geo = new THREE.ConeGeometry(BULLET_R * 3.2, len, 20, 1, true);
  geo.translate(0, -len / 2, 0);
  geo.rotateX(Math.PI / 2); // apex at the bullet's nose, opening backwards
  const m = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      color: '#dfe8ef',
      alphaMap: new THREE.CanvasTexture(c),
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  m.position.z = BULLET_LEN * 0.05;
  return m;
}

// ---------- impact marks ----------
function canvas(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// A bullet hole in concrete: dark core, chipped crater, cracks and a ring of dust.
export const holeTexture = () =>
  canvas(128, (g, S) => {
    const c = S / 2;
    let grad = g.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0, 'rgba(50,45,40,0.7)');
    grad.addColorStop(0.55, 'rgba(90,82,74,0.35)');
    grad.addColorStop(1, 'rgba(120,110,100,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(25,22,20,0.9)';
    g.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      let a = Math.random() * Math.PI * 2,
        r = 15,
        x = c + Math.cos(a) * r,
        y = c + Math.sin(a) * r;
      g.lineWidth = 2.6;
      g.beginPath();
      g.moveTo(x, y);
      const len = 16 + Math.random() * 30;
      for (let s = 0; s < 4; s++) {
        a += (Math.random() - 0.5) * 0.7;
        r += len / 4;
        x = c + Math.cos(a) * r;
        y = c + Math.sin(a) * r;
        g.lineTo(x, y);
        g.lineWidth *= 0.75;
      }
      g.stroke();
    }
    // chipped crater of freshly exposed (paler) concrete with a shadowed rim
    const rim = [];
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI * 2,
        r = 20 + Math.random() * 9;
      rim.push([c + Math.cos(a) * r, c + Math.sin(a) * r]);
    }
    rim[16] = rim[0];
    g.beginPath();
    rim.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x + 1.5, y + 2));
    g.fillStyle = 'rgba(40,36,32,0.8)';
    g.fill();
    g.beginPath();
    rim.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x, y));
    grad = g.createRadialGradient(c - 4, c - 4, 4, c, c, 28);
    grad.addColorStop(0, 'rgba(120,112,102,1)');
    grad.addColorStop(0.6, 'rgba(222,214,200,1)');
    grad.addColorStop(1, 'rgba(200,192,178,1)');
    g.fillStyle = grad;
    g.fill();
    grad = g.createRadialGradient(c, c, 0, c, c, 15);
    grad.addColorStop(0, 'rgba(8,8,8,1)');
    grad.addColorStop(0.7, 'rgba(25,22,20,1)');
    grad.addColorStop(1, 'rgba(60,55,50,0.9)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(c, c, 14, 0, Math.PI * 2);
    g.fill();
  });

// A gouge in steel where a bullet glanced off: a bright streak with dark burnt edges, stretched along x.
export const scrapeTexture = () =>
  canvas(128, (g, S) => {
    const c = S / 2;
    g.save();
    g.translate(c, c);
    g.scale(1, 0.32);
    let grad = g.createRadialGradient(0, 0, 0, 0, 0, c);
    grad.addColorStop(0, 'rgba(40,36,34,0.7)');
    grad.addColorStop(0.6, 'rgba(50,45,40,0.35)');
    grad.addColorStop(1, 'rgba(50,45,40,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, c, 0, Math.PI * 2);
    g.fill();
    grad = g.createRadialGradient(-8, 0, 0, -8, 0, c * 0.7);
    grad.addColorStop(0, 'rgba(255,252,245,1)');
    grad.addColorStop(0.5, 'rgba(225,228,232,0.9)');
    grad.addColorStop(1, 'rgba(200,205,210,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.ellipse(-6, 0, c * 0.7, c * 0.42, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
    // copper smear left by the jacket
    g.fillStyle = 'rgba(200,120,70,0.45)';
    g.beginPath();
    g.ellipse(c + 18, c, 14, 3.5, 0, 0, Math.PI * 2);
    g.fill();
  });

// A dent where a bullet stopped in steel: polished crater with a lead splash.
export const dentTexture = () =>
  canvas(96, (g, S) => {
    const c = S / 2;
    let grad = g.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0, 'rgba(70,70,74,0.9)');
    grad.addColorStop(0.3, 'rgba(235,238,240,0.95)');
    grad.addColorStop(0.5, 'rgba(90,88,86,0.6)');
    grad.addColorStop(1, 'rgba(60,58,56,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
    g.fillStyle = 'rgba(150,152,158,0.9)';
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2,
        r = 10 + Math.random() * 14;
      g.beginPath();
      g.arc(c + Math.cos(a) * r, c + Math.sin(a) * r, 1.5 + Math.random() * 2, 0, Math.PI * 2);
      g.fill();
    }
  });
