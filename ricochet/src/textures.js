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
