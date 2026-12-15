// Game feel: camera shake, pooled particles (sparks, dust, exhaust), the crash flash and the money counter.
import * as THREE from 'three';
import { clamp } from './util.js';

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// ---------- camera shake ----------
// trauma 0..1 decays over time; the offset grows with its square, so small knocks stay small
let trauma = 0,
  shakeT = 0;
export function shake(amount) {
  if (reduceMotion.matches) return;
  trauma = clamp(trauma + amount, 0, 1);
}
// call after the camera has been placed for this frame
export function applyShake(camera, dt) {
  if (trauma <= 0) return;
  shakeT += dt;
  const k = trauma * trauma;
  const n = (f, p) => Math.sin(shakeT * f + p) * 0.6 + Math.sin(shakeT * f * 2.3 + p * 1.7) * 0.4;
  camera.position.x += n(37, 0) * 0.35 * k;
  camera.position.y += n(41, 2) * 0.25 * k;
  camera.position.z += n(43, 4) * 0.35 * k;
  camera.rotateZ(n(29, 1) * 0.03 * k);
  camera.rotateX(n(31, 3) * 0.015 * k);
  trauma = Math.max(0, trauma - dt * 1.4);
}

// ---------- screen flashes ----------
export function hitFlash(strength) {
  const f = document.getElementById('hitFlash');
  f.style.transition = 'none';
  f.style.opacity = String(clamp(strength, 0, 0.9));
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      f.style.transition = 'opacity 0.55s ease-out';
      f.style.opacity = '0';
    }),
  );
}
let vigCache = -1;
export function speedVignette(k) {
  const v = Math.round((0.6 + k * 0.4) * 50) / 50;
  if (v === vigCache) return;
  vigCache = v;
  document.getElementById('vignette').style.opacity = String(v);
}

// ---------- particles ----------
function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.4, 'rgba(255,255,255,0.6)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class Particles {
  constructor(scene, n, opts) {
    this.n = n;
    this.next = 0;
    this.alive = 0;
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 4);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n);
    this.rgb = new Float32Array(n * 3);
    this.gravity = opts.gravity;
    this.drag = opts.drag;
    this.grow = opts.grow || 0;
    this.pos.fill(0);
    for (let i = 0; i < n; i++) this.pos[i * 3 + 1] = -9999;
    const g = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.posAttr);
    g.setAttribute('color', this.colAttr);
    this.mat = new THREE.PointsMaterial({
      size: opts.size,
      map: dotTexture(),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      sizeAttenuation: true,
      toneMapped: !opts.hot,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }
  emit(x, y, z, vx, vy, vz, life, r, g, b) {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.life[i] = this.max[i] = life;
    this.rgb[i * 3] = r;
    this.rgb[i * 3 + 1] = g;
    this.rgb[i * 3 + 2] = b;
    this.alive = this.n;
  }
  update(dt) {
    if (!this.alive) return;
    let any = 0;
    const drag = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const j = i * 3;
      if (this.life[i] <= 0) {
        this.pos[j + 1] = -9999;
        this.col[i * 4 + 3] = 0;
        continue;
      }
      any++;
      this.vel[j + 1] -= this.gravity * dt;
      this.vel[j] *= drag;
      this.vel[j + 1] *= drag;
      this.vel[j + 2] *= drag;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      const a = this.life[i] / this.max[i];
      this.col[i * 4] = this.rgb[j];
      this.col[i * 4 + 1] = this.rgb[j + 1];
      this.col[i * 4 + 2] = this.rgb[j + 2];
      this.col[i * 4 + 3] = this.grow ? a * a * 0.55 : a;
    }
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    if (!any) this.alive = 0;
  }
}

let sparks = null,
  smoke = null;
export function initFx(scene) {
  sparks = new Particles(scene, 240, { size: 0.55, additive: false, hot: true, gravity: 13, drag: 1.1 });
  smoke = new Particles(scene, 260, { size: 2.6, additive: false, gravity: -0.6, drag: 1.6, grow: 1 });
}
export function updateFx(dt) {
  if (!sparks) return;
  sparks.update(dt);
  smoke.update(dt);
}
const rnd = (a) => (Math.random() * 2 - 1) * a;
// a crash: sparks spray out of the impact point, plus a puff of grit
export function burstSparks(x, y, z, strength) {
  if (!sparks) return;
  const n = Math.round(clamp(10 + strength * 6, 10, 70));
  for (let i = 0; i < n; i++) {
    const s = 3 + Math.random() * (4 + strength);
    const hot = Math.random();
    sparks.emit(
      x + rnd(0.6),
      y + rnd(0.4),
      z + rnd(0.6),
      rnd(1) * s,
      Math.random() * s * 1.2 + 2.5,
      rnd(1) * s,
      0.45 + Math.random() * 0.6,
      1,
      0.42 + hot * 0.45,
      0.08 + hot * 0.25,
    );
  }
  for (let i = 0; i < Math.min(12, 3 + strength); i++)
    smoke.emit(
      x + rnd(1),
      y,
      z + rnd(1),
      rnd(1.5),
      0.8 + Math.random(),
      rnd(1.5),
      0.9 + Math.random() * 0.6,
      0.26,
      0.23,
      0.19,
    );
}
// dust kicked up by tyres off the road
export function dust(x, y, z, vx, vz) {
  if (!smoke) return;
  smoke.emit(
    x + rnd(0.5),
    y + 0.3,
    z + rnd(0.5),
    vx * 0.2 + rnd(0.8),
    0.6 + Math.random() * 0.6,
    vz * 0.2 + rnd(0.8),
    1 + Math.random() * 0.8,
    0.36,
    0.28,
    0.17,
  );
}
// a dark puff from the exhaust stack
export function exhaust(x, y, z, vx, vz, k = 1) {
  if (!smoke) return;
  for (let i = 0; i < 3; i++)
    smoke.emit(
      x + rnd(0.15),
      y,
      z + rnd(0.15),
      vx * 0.6 + rnd(0.3),
      1.6 + Math.random() * k,
      vz * 0.6 + rnd(0.3),
      0.7 + Math.random() * 0.5,
      0.05,
      0.05,
      0.055,
    );
}

// ---------- money counter ----------
// the HUD shows money rolling to the new amount, with the change floating out beneath it
let shown = null,
  target = null,
  fmt = null,
  flashT = 0;
export function moneySnap(v) {
  shown = target = v;
}
export function moneyTick(v, dt, format) {
  fmt = format;
  const el = document.getElementById('money');
  if (shown === null) moneySnap(v);
  if (v !== target) {
    const d = v - target;
    target = v;
    const box = document.getElementById('moneyFx');
    const f = document.createElement('span');
    f.className = 'mdelta ' + (d > 0 ? 'good' : 'bad');
    f.textContent = (d > 0 ? '+' : '−') + fmt(Math.abs(d));
    box.appendChild(f);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => f.remove(), 1600);
    el.classList.toggle('up', d > 0);
    el.classList.toggle('down', d < 0);
    flashT = 0.9;
    if (reduceMotion.matches) shown = v;
  }
  if (shown !== target) {
    shown += (target - shown) * (1 - Math.exp(-dt * 5));
    if (Math.abs(target - shown) < 1) shown = target;
  }
  if (flashT > 0) {
    flashT -= dt;
    if (flashT <= 0) el.classList.remove('up', 'down');
  }
  return fmt(Math.round(shown));
}

// count a number up in an element, e.g. the waybill total
export function countUp(el, to, ms, format, done) {
  if (reduceMotion.matches || ms <= 0) {
    el.textContent = format(to);
    done && done();
    return () => {};
  }
  const t0 = performance.now();
  let raf = 0;
  const step = (now) => {
    const k = clamp((now - t0) / ms, 0, 1);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = format(Math.round(to * e));
    if (k < 1) raf = requestAnimationFrame(step);
    else done && done();
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}

export const motionReduced = () => reduceMotion.matches;
