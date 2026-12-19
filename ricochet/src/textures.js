// Procedural canvas textures, so the game needs no image downloads.
import * as THREE from 'three';

function canvas(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Small deterministic random generator so textures look the same every visit.
function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

function speckle(g, size, n, alpha, seed, light = false) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const v = light ? 255 : 0;
    g.fillStyle = `rgba(${v},${v},${v},${r() * alpha})`;
    const s = 1 + r() * 3;
    g.fillRect(r() * size, r() * size, s, s);
  }
}

// Brushed steel panel with seams and rivets: this is the "bounces bullets" look.
export function metalTexture() {
  return canvas(256, (g, S) => {
    g.fillStyle = '#c8d3dc';
    g.fillRect(0, 0, S, S);
    const r = rng(7);
    for (let y = 0; y < S; y += 2) {
      g.fillStyle = `rgba(255,255,255,${r() * 0.08})`;
      g.fillRect(0, y, S, 1);
    }
    g.strokeStyle = 'rgba(40,60,80,0.55)';
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, S - 3, S - 3);
    g.beginPath();
    g.moveTo(S / 2, 0);
    g.lineTo(S / 2, S);
    g.stroke();
    g.fillStyle = 'rgba(40,60,80,0.6)';
    for (const x of [10, S / 2 - 10, S / 2 + 10, S - 10]) {
      for (const y of [10, S / 2, S - 10]) {
        g.beginPath();
        g.arc(x, y, 3.2, 0, Math.PI * 2);
        g.fill();
      }
    }
    speckle(g, S, 300, 0.15, 3);
  });
}

export function concreteTexture() {
  return canvas(256, (g, S) => {
    g.fillStyle = '#b9ada0';
    g.fillRect(0, 0, S, S);
    speckle(g, S, 2500, 0.18, 11);
    speckle(g, S, 800, 0.15, 12, true);
    g.strokeStyle = 'rgba(60,50,40,0.35)';
    g.lineWidth = 2;
    g.strokeRect(1, 1, S - 2, S - 2);
  });
}

export function crateTexture() {
  return canvas(128, (g, S) => {
    g.fillStyle = '#a8743f';
    g.fillRect(0, 0, S, S);
    const r = rng(5);
    for (let y = 0; y < S; y += 16) {
      g.fillStyle = `rgba(0,0,0,${0.1 + r() * 0.12})`;
      g.fillRect(0, y, S, 2);
    }
    g.strokeStyle = 'rgba(50,28,10,0.7)';
    g.lineWidth = 8;
    g.strokeRect(4, 4, S - 8, S - 8);
    g.beginPath();
    g.moveTo(6, 6);
    g.lineTo(S - 6, S - 6);
    g.stroke();
  });
}

export function groundTexture(color = '#6f6a62') {
  return canvas(256, (g, S) => {
    g.fillStyle = color;
    g.fillRect(0, 0, S, S);
    speckle(g, S, 4000, 0.2, 21);
    speckle(g, S, 1500, 0.08, 22, true);
    g.fillStyle = 'rgba(0,0,0,0.12)';
    g.fillRect(0, 0, S, 2);
    g.fillRect(0, 0, 2, S);
  });
}

// Lit windows for background buildings.
export function windowsTexture() {
  return canvas(128, (g, S) => {
    g.fillStyle = '#1d2430';
    g.fillRect(0, 0, S, S);
    const r = rng(31);
    for (let y = 3; y < S; y += 16) {
      for (let x = 5; x < S; x += 16) {
        const lit = r() < 0.3;
        g.fillStyle = lit ? `rgba(255,${190 + r() * 50},${110 + r() * 60},0.9)` : 'rgba(90,110,140,0.3)';
        g.fillRect(x, y, 9, 10);
      }
    }
  });
}

export function hazardTexture() {
  return canvas(64, (g, S) => {
    g.fillStyle = '#ffb020';
    g.fillRect(0, 0, S, S);
    g.fillStyle = '#1b1b1b';
    for (let i = -S; i < S * 2; i += 22) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + 11, 0);
      g.lineTo(i + 11 - S, S);
      g.lineTo(i - S, S);
      g.fill();
    }
  });
}

// Matte composite armor micro-grain with subtle panel seams and wear for tactical operators.
export function armorTexture() {
  return canvas(256, (g, S) => {
    g.fillStyle = '#dde3ea';
    g.fillRect(0, 0, S, S);
    // faint tactical weave micro-grid
    g.strokeStyle = 'rgba(20,30,40,0.08)';
    g.lineWidth = 1;
    for (let y = 0; y < S; y += 8) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(S, y);
      g.stroke();
    }
    for (let x = 0; x < S; x += 8) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, S);
      g.stroke();
    }
    speckle(g, S, 1600, 0.1, 41);
    speckle(g, S, 600, 0.08, 42, true);
    // subtle brushed streaks
    const r = rng(43);
    for (let i = 0; i < 80; i++) {
      g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.09)' : 'rgba(20,30,40,0.05)';
      g.fillRect(r() * S, r() * S, 10 + r() * 28, 1);
    }
    // panel seam lines
    g.strokeStyle = 'rgba(30,38,48,0.28)';
    g.lineWidth = 2;
    g.strokeRect(4, 4, S - 8, S - 8);
    g.beginPath();
    g.moveTo(0, S * 0.5);
    g.lineTo(S, S * 0.5);
    g.stroke();
    // slight edge highlights
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.lineWidth = 1;
    g.strokeRect(6, 6, S - 12, S - 12);
  });
}

// Ripstop ballistic fabric texture for tactical operator sleeves, trousers, and vest backing.
export function fabricTexture() {
  return canvas(128, (g, S) => {
    g.fillStyle = '#d2d8df';
    g.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 6) {
      g.fillStyle = y % 12 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(20,28,36,0.1)';
      g.fillRect(0, y, S, 1);
    }
    for (let x = 0; x < S; x += 6) {
      g.fillStyle = x % 12 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(20,28,36,0.08)';
      g.fillRect(x, 0, 1, S);
    }
    speckle(g, S, 800, 0.1, 53);
  });
}

// Brushed steel ballistic shield face with seams, bolts, and a subtle hazard band.
export function shieldTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  const W = 256;
  const H = 512;
  // metallic gradient across the face
  const grad = g.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#6a7c8c');
  grad.addColorStop(0.2, '#99b0c2');
  grad.addColorStop(0.5, '#b6cad8');
  grad.addColorStop(0.8, '#8fa6b8');
  grad.addColorStop(1, '#5e7080');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  // horizontal brushed grain
  const r = rng(67);
  for (let y = 0; y < H; y += 2) {
    g.fillStyle = `rgba(255,255,255,${r() * 0.06})`;
    g.fillRect(0, y, W, 1);
  }
  speckle(g, Math.min(W, H), 500, 0.12, 68);
  // outer perimeter frame & panel seams
  g.strokeStyle = 'rgba(22,34,46,0.65)';
  g.lineWidth = 6;
  g.strokeRect(8, 8, W - 16, H - 16);
  g.lineWidth = 3;
  for (const y of [96, 174, 340, 444]) {
    g.beginPath();
    g.moveTo(10, y);
    g.lineTo(W - 10, y);
    g.stroke();
  }
  // vertical stiffening ribs
  g.fillStyle = 'rgba(18,28,38,0.18)';
  g.fillRect(42, 180, 12, 256);
  g.fillRect(W - 54, 180, 12, 256);
  // subtle warning chevron stripe along the lower band
  g.save();
  g.beginPath();
  g.rect(14, 448, W - 28, 44);
  g.clip();
  g.fillStyle = 'rgba(235,165,45,0.65)';
  g.fillRect(14, 448, W - 28, 44);
  g.fillStyle = 'rgba(24,30,36,0.85)';
  for (let x = -40; x < W + 40; x += 28) {
    g.beginPath();
    g.moveTo(x, 448);
    g.lineTo(x + 14, 448);
    g.lineTo(x - 10, 492);
    g.lineTo(x - 24, 492);
    g.fill();
  }
  g.restore();
  // rivets around outer frame
  for (const x of [22, W - 22]) {
    for (let y = 28; y <= H - 28; y += 56) {
      g.fillStyle = 'rgba(20,30,40,0.75)';
      g.beginPath();
      g.arc(x, y, 4.5, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(230,245,255,0.45)';
      g.beginPath();
      g.arc(x - 1.2, y - 1.2, 1.8, 0, Math.PI * 2);
      g.fill();
    }
  }
  // subtle tactical cross mark below viewport
  g.fillStyle = 'rgba(255,255,255,0.22)';
  g.fillRect(W / 2 - 22, 232, 44, 6);
  g.fillRect(W / 2 - 3, 213, 6, 44);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
