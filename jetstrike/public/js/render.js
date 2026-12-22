// World rendering. Pure canvas 2D vector art, no image assets.
// Static geometry (back walls, tiles, props) is baked into 512px chunk canvases
// once and reused every frame; only animated things are drawn live.
import { TILE, PW, PH } from '/shared/physics.js';
import { WEAPONS, GRENADES } from '/shared/weapons.js';

const CHUNK = 16; // tiles per chunk side
const CPX = CHUNK * TILE; // chunk size in world px
const MAX_CHUNKS = 24;

const FONT_NUM = "'Big Shoulders Display', 'Barlow Semi Condensed', system-ui, sans-serif",
  FONT_UI = "'Barlow Semi Condensed', system-ui, sans-serif";

export const hash = (x, y) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const shadeCache = new Map();
const rgbaCache = new Map();
function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function shade(hex, f) {
  const key = hex + '|' + f;
  let out = shadeCache.get(key);
  if (out) return out;
  let [r, g, b] = rgb(hex);
  if (f < 0) {
    r *= 1 + f;
    g *= 1 + f;
    b *= 1 + f;
  } else {
    r += (255 - r) * f;
    g += (255 - g) * f;
    b += (255 - b) * f;
  }
  out = `rgb(${r | 0},${g | 0},${b | 0})`;
  if (shadeCache.size > 400) shadeCache.clear();
  shadeCache.set(key, out);
  return out;
}
export function rgba(hex, a) {
  const key = hex + '|' + a;
  let out = rgbaCache.get(key);
  if (out) return out;
  const [r, g, b] = rgb(hex);
  out = `rgba(${r},${g},${b},${a})`;
  if (rgbaCache.size > 400) rgbaCache.clear();
  rgbaCache.set(key, out);
  return out;
}
let INK = null; // when set, every gun shape is filled with this colour (outline pass)
function R(ctx, x, y, w, h, c) {
  ctx.fillStyle = INK || c;
  ctx.fillRect(x, y, w, h);
}
function circle(ctx, x, y, r, c) {
  ctx.fillStyle = INK || c;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

// ------------------------------------------------------------ glow sprites (cached)
const glowCache = new Map();
export function glowSprite(color) {
  let c = glowCache.get(color);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, rgba(color, 1));
    gr.addColorStop(0.3, rgba(color, 0.55));
    gr.addColorStop(1, rgba(color, 0));
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    glowCache.set(color, c);
  }
  return c;
}
export function drawGlow(ctx, x, y, r, color, alpha = 1) {
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * alpha;
  ctx.drawImage(glowSprite(color), x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = prev;
}

// ------------------------------------------------------------ props
function buildProps(map) {
  const th = map.theme,
    style = th.props,
    props = [],
    lights = [];
  const T = map.tiles,
    w = map.w,
    h = map.h;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 1 : T[y * w + x]);
  const air = (x, y) => at(x, y) === 0;
  const bgAt = (x, y) => map.bg[y * w + x] === 1;
  const nearPickup = (px, py) =>
    [...map.weapons, ...map.health, ...map.spawns].some((p) => Math.abs(p.x - px) < 40 && Math.abs(p.y - py) < 50);
  const add = (type, x, y, bw, bh, extra) =>
    props.push({ type, x, y, x0: x - bw / 2, y0: y - bh, x1: x + bw / 2, y1: y + 6, ...extra });
  for (let ty = 1; ty < h - 1; ty++) {
    for (let tx = 1; tx < w - 1; tx++) {
      const v = at(tx, ty);
      const r = hash(tx * 3 + 11, ty * 7 + 5),
        r2 = hash(tx + 99, ty + 17);
      const px = tx * TILE + TILE / 2,
        top = ty * TILE;
      if (v === 1 && air(tx, ty - 1)) {
        const clear = (n) => {
          for (let k = 1; k <= n; k++) if (!air(tx, ty - k)) return false;
          return true;
        };
        const street = th.urban && ty >= h - 4;
        if (nearPickup(px, top)) {
          if (r < 0.5 && style !== 'city') add('tuft', px, top, 20, 10, { s: r2 });
          continue;
        }
        if (style === 'meadow' || style === 'sky') {
          if (r < (style === 'sky' ? 0.07 : 0.12) && clear(4) && !bgAt(tx, ty - 1))
            add('tree', px, top, 90, 120, { s: r2 });
          else if (r < 0.45) add('tuft', px, top, 20, 10, { s: r2 });
          else if (r < 0.53) add('bush', px, top, 40, 22, { s: r2 });
          else if (r < 0.58) add('rock', px, top, 26, 14, { s: r2 });
          else if (r < 0.66) add('flowers', px, top, 20, 10, { s: r2 });
        } else if (style === 'snow') {
          if (r < 0.13 && clear(4) && !bgAt(tx, ty - 1)) add('pine', px, top, 60, 120, { s: r2 });
          else if (r < 0.3) add('mound', px, top, 34, 10, { s: r2 });
          else if (r < 0.37) add('snowrock', px, top, 28, 18, { s: r2 });
        } else if (style === 'foundry') {
          if (r < 0.08 && clear(2)) add('barrel', px, top, 22, 30, { s: r2 });
          else if (r < 0.14 && clear(2)) add('crate', px, top, 30, 30, { s: r2 });
          else if (r < 0.2) add('vent', px, top, 26, 12, { s: r2 });
        } else if (style === 'city') {
          if (street) {
            if (tx % 13 === 6 && clear(4)) {
              add('streetlamp', px, top, 40, 130, { s: r2 });
              lights.push({ x: px + 14, y: top - 118, r: 120, color: '#ffd28a', kind: 'steady' });
            }
          } else if (!bgAt(tx, ty - 1)) {
            if (r < 0.12 && clear(2)) add('ac', px, top, 30, 24, { s: r2 });
            else if (r < 0.18 && clear(4)) {
              add('antenna', px, top, 14, 100, { s: r2 });
              lights.push({ x: px, y: top - 96, r: 26, color: '#ff3b3b', kind: 'blink', s: r2 });
            } else if (r < 0.24) add('vent', px, top, 26, 12, { s: r2 });
          }
        }
      }
      // underside decorations
      if (v === 1 && air(tx, ty + 1)) {
        const r3 = hash(tx * 5 + 1, ty * 3 + 2);
        if (style === 'sky' && r3 < 0.35 && !bgAt(tx, ty + 1))
          props.push({
            type: 'vine',
            x: px,
            y: top + TILE,
            len: 1 + (Math.floor(r3 * 8) % 3),
            x0: px - 10,
            y0: top + TILE - 4,
            x1: px + 10,
            y1: top + TILE + 100,
            s: r3,
          });
        if (style === 'snow' && r3 < 0.3 && !bgAt(tx, ty + 1))
          props.push({
            type: 'icicle',
            x: px,
            y: top + TILE,
            x0: px - 8,
            y0: top + TILE - 2,
            x1: px + 8,
            y1: top + TILE + 30,
            s: r3,
          });
        if ((style === 'foundry' || bgAt(tx, ty + 1)) && r3 < 0.1 && air(tx, ty + 2) && air(tx, ty + 3)) {
          props.push({
            type: 'lamp',
            x: px,
            y: top + TILE,
            x0: px - 14,
            y0: top + TILE,
            x1: px + 14,
            y1: top + TILE + 50,
            s: r3,
          });
          lights.push({
            x: px,
            y: top + TILE + 40,
            r: 150,
            color: style === 'city' ? '#bfe9ff' : '#ffb35c',
            kind: 'flicker',
            s: r3,
          });
        }
      }
      // neon signs on building walls
      if (style === 'city' && v === 1 && ty < h - 4 && (air(tx + 1, ty) || air(tx - 1, ty)) && !bgAt(tx, ty)) {
        const r4 = hash(tx * 13, ty * 29);
        if (r4 < 0.07 && ty % 3 === 0) {
          const side = air(tx + 1, ty) ? 1 : -1;
          const color = th.accents[Math.floor(r4 * 1000) % th.accents.length];
          const nx = px + side * (TILE / 2 + 2);
          const bx = side > 0 ? nx : nx - 52;
          props.push({
            type: 'neon',
            x: nx,
            y: top,
            side,
            color,
            x0: bx - 4,
            y0: top,
            x1: bx + 56,
            y1: top + 34,
            s: r4,
          });
          lights.push({ x: px + side * 26, y: top + 20, r: 110, color, kind: 'neon', s: r4 });
        }
      }
    }
  }
  // vertical pipes on cave back walls
  if (style === 'foundry') {
    for (let tx = 3; tx < w - 3; tx++) {
      if (hash(tx, 777) > 0.06) continue;
      let ty = 1;
      while (ty < h - 1) {
        while (ty < h - 1 && !(map.bg[ty * w + tx] && at(tx, ty) !== 1)) ty++;
        const y0 = ty;
        while (ty < h - 1 && map.bg[ty * w + tx] && at(tx, ty) !== 1) ty++;
        if (ty - y0 >= 3)
          props.push({
            type: 'pipe',
            x: tx * TILE + 16,
            y: y0 * TILE,
            len: (ty - y0) * TILE,
            x0: tx * TILE,
            y0: y0 * TILE,
            x1: tx * TILE + 32,
            y1: ty * TILE,
            back: true,
          });
      }
    }
  }
  return { props, lights };
}

function drawProp(ctx, p, th) {
  const s = p.s ?? 0.5;
  switch (p.type) {
    case 'tree': {
      const hgt = 70 + s * 40;
      R(ctx, p.x - 4, p.y - hgt * 0.55, 8, hgt * 0.55 + 2, '#5b3d24');
      const g1 = shade(th.grass, -0.25),
        g2 = shade(th.grass, -0.1),
        g3 = th.grass;
      circle(ctx, p.x, p.y - hgt * 0.62, 26 + s * 8, g1);
      circle(ctx, p.x - 16, p.y - hgt * 0.72, 18 + s * 6, g2);
      circle(ctx, p.x + 14, p.y - hgt * 0.8, 20 + s * 5, g2);
      circle(ctx, p.x - 4, p.y - hgt * 0.92, 18, g3);
      circle(ctx, p.x + 6, p.y - hgt * 0.95, 7, shade(th.grass, 0.25));
      break;
    }
    case 'pine': {
      const hgt = 80 + s * 40;
      R(ctx, p.x - 4, p.y - 18, 8, 20, '#4a3424');
      for (let i = 0; i < 4; i++) {
        const yb = p.y - 12 - i * hgt * 0.22,
          wd = 34 - i * 7;
        ctx.fillStyle = shade('#2f5d4a', i * 0.06);
        ctx.beginPath();
        ctx.moveTo(p.x - wd, yb);
        ctx.lineTo(p.x + wd, yb);
        ctx.lineTo(p.x, yb - hgt * 0.32);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#f4f8fc';
        ctx.beginPath();
        ctx.moveTo(p.x - wd * 0.45, yb - hgt * 0.17);
        ctx.lineTo(p.x + wd * 0.45, yb - hgt * 0.17);
        ctx.lineTo(p.x, yb - hgt * 0.32);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'tuft':
      ctx.strokeStyle = shade(th.grass, s > 0.5 ? 0.1 : -0.15);
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = -2; i <= 2; i++) {
        ctx.moveTo(p.x + i * 4, p.y + 1);
        ctx.lineTo(p.x + i * 5 + (s - 0.5) * 6, p.y - 6 - (((i + 5) * s * 7) % 6));
      }
      ctx.stroke();
      break;
    case 'bush':
      circle(ctx, p.x - 10, p.y - 6, 10, shade(th.grass, -0.2));
      circle(ctx, p.x + 9, p.y - 7, 11, shade(th.grass, -0.12));
      circle(ctx, p.x, p.y - 12, 11, th.grass);
      break;
    case 'rock':
      ctx.fillStyle = '#7d7f86';
      ctx.beginPath();
      ctx.moveTo(p.x - 13, p.y + 1);
      ctx.lineTo(p.x - 8, p.y - 10);
      ctx.lineTo(p.x + 5, p.y - 13);
      ctx.lineTo(p.x + 13, p.y + 1);
      ctx.fill();
      R(ctx, p.x - 6, p.y - 9, 8, 3, '#9a9ca3');
      break;
    case 'flowers':
      for (let i = 0; i < 4; i++) {
        const fx = p.x - 8 + i * 5,
          fy = p.y - 5 - (i % 2) * 3;
        R(ctx, fx, fy, 1.5, 6, '#3d7a2c');
        circle(ctx, fx + 0.7, fy, 2.4, ['#ffd23f', '#ff6fb5', '#fff', '#b28dff'][(i + Math.floor(s * 4)) % 4]);
      }
      break;
    case 'mound':
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + 1, 17, 7, 0, Math.PI, 0);
      ctx.fill();
      break;
    case 'snowrock':
      ctx.fillStyle = '#5f6b7a';
      ctx.beginPath();
      ctx.moveTo(p.x - 14, p.y + 1);
      ctx.lineTo(p.x - 6, p.y - 16);
      ctx.lineTo(p.x + 8, p.y - 12);
      ctx.lineTo(p.x + 14, p.y + 1);
      ctx.fill();
      ctx.fillStyle = '#f4f8fc';
      ctx.beginPath();
      ctx.moveTo(p.x - 8, p.y - 12);
      ctx.lineTo(p.x - 6, p.y - 16);
      ctx.lineTo(p.x + 8, p.y - 12);
      ctx.lineTo(p.x + 2, p.y - 10);
      ctx.fill();
      break;
    case 'vine': {
      ctx.strokeStyle = '#4f8f3a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      const L = 24 + p.len * 22;
      for (let k = 0; k <= L; k += 6) ctx.lineTo(p.x + Math.sin(k * 0.25 + s * 6) * 4, p.y + k);
      ctx.stroke();
      for (let k = 8; k < L; k += 12) circle(ctx, p.x + Math.sin(k * 0.25 + s * 6) * 4 + 3, p.y + k, 3, '#6fbf4e');
      break;
    }
    case 'icicle':
      ctx.fillStyle = 'rgba(220,240,255,0.9)';
      ctx.beginPath();
      ctx.moveTo(p.x - 5, p.y);
      ctx.lineTo(p.x + 5, p.y);
      ctx.lineTo(p.x + (s - 0.5) * 4, p.y + 12 + s * 16);
      ctx.fill();
      break;
    case 'barrel':
      R(ctx, p.x - 10, p.y - 28, 20, 28, s > 0.5 ? '#8a3b1e' : '#3f5f7a');
      R(ctx, p.x - 10, p.y - 22, 20, 3, '#222');
      R(ctx, p.x - 10, p.y - 9, 20, 3, '#222');
      R(ctx, p.x - 7, p.y - 28, 4, 28, 'rgba(255,255,255,0.12)');
      break;
    case 'crate':
      R(ctx, p.x - 15, p.y - 28, 30, 28, '#7a5a34');
      ctx.strokeStyle = '#4e3a22';
      ctx.lineWidth = 3;
      ctx.strokeRect(p.x - 13.5, p.y - 26.5, 27, 25);
      ctx.beginPath();
      ctx.moveTo(p.x - 13, p.y - 26);
      ctx.lineTo(p.x + 13, p.y - 2);
      ctx.stroke();
      break;
    case 'vent':
      R(ctx, p.x - 12, p.y - 10, 24, 10, '#555b63');
      for (let i = 0; i < 4; i++) R(ctx, p.x - 10 + i * 6, p.y - 8, 3, 7, '#2c3036');
      break;
    case 'lamp':
      R(ctx, p.x - 1, p.y, 2, 26, '#333');
      ctx.fillStyle = '#3a3a3a';
      ctx.beginPath();
      ctx.moveTo(p.x - 12, p.y + 38);
      ctx.lineTo(p.x + 12, p.y + 38);
      ctx.lineTo(p.x + 5, p.y + 26);
      ctx.lineTo(p.x - 5, p.y + 26);
      ctx.fill();
      circle(ctx, p.x, p.y + 39, 4, '#fff4d0');
      break;
    case 'pipe':
      R(ctx, p.x - 7, p.y, 14, p.len, '#3b3431');
      R(ctx, p.x - 4, p.y, 4, p.len, '#4c4440');
      for (let k = 40; k < p.len; k += 96) R(ctx, p.x - 9, p.y + k, 18, 6, '#2a2422');
      break;
    case 'ac':
      R(ctx, p.x - 15, p.y - 22, 30, 22, '#8a90a6');
      R(ctx, p.x - 15, p.y - 22, 30, 3, '#a8aec4');
      circle(ctx, p.x, p.y - 11, 7, '#3d4155');
      ctx.strokeStyle = '#8a90a6';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.x - 6, p.y - 11);
      ctx.lineTo(p.x + 6, p.y - 11);
      ctx.moveTo(p.x, p.y - 17);
      ctx.lineTo(p.x, p.y - 5);
      ctx.stroke();
      break;
    case 'antenna':
      ctx.strokeStyle = '#6a7090';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x, p.y - 96);
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.x - 10, p.y - 70);
      ctx.lineTo(p.x + 10, p.y - 70);
      ctx.moveTo(p.x - 7, p.y - 50);
      ctx.lineTo(p.x + 7, p.y - 50);
      ctx.stroke();
      break;
    case 'streetlamp':
      R(ctx, p.x - 3, p.y - 120, 6, 120, '#3d4155');
      R(ctx, p.x - 3, p.y - 122, 22, 5, '#3d4155');
      R(ctx, p.x + 8, p.y - 118, 14, 4, '#fff0c8');
      break;
    case 'neon': {
      const bx = p.side > 0 ? p.x : p.x - 52;
      R(ctx, bx, p.y + 4, 52, 26, '#141225');
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 3;
      ctx.strokeRect(bx + 3, p.y + 7, 46, 20);
      ctx.fillStyle = p.color;
      for (let i = 0; i < 3; i++) ctx.fillRect(bx + 9 + i * 13, p.y + 12, 8, 10 - (i % 2) * 4);
      break;
    }
  }
}

// ------------------------------------------------------------ backdrop layers
function makeLayer(style, theme, which) {
  const W = 2400,
    H = 600;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const col = which === 0 ? theme.far : theme.near;
  const rnd = (i) => hash(i * 17 + which * 1013, 91);
  g.fillStyle = col;
  if (style === 'city') {
    let x = 0,
      i = 0;
    while (x < W) {
      const bw = 70 + rnd(i) * 120,
        bh = (which === 0 ? 160 : 90) + rnd(i + 50) * (which === 0 ? 280 : 220);
      g.fillStyle = col;
      g.fillRect(x, H - bh, bw, bh);
      if (rnd(i + 7) < 0.3) g.fillRect(x + bw / 2 - 2, H - bh - 40, 4, 40);
      const wc = theme.accents ? theme.accents[i % theme.accents.length] : '#ffe9a0';
      for (let wy = H - bh + 14; wy < H - 10; wy += 22)
        for (let wx = x + 10; wx < x + bw - 14; wx += 18) {
          if (hash(wx | 0, wy | 0) < (which === 0 ? 0.22 : 0.3)) {
            g.fillStyle = hash(wy, wx) < 0.8 ? 'rgba(255,225,140,0.55)' : rgba(wc, 0.6);
            g.fillRect(wx, wy, 8, 10);
          }
        }
      x += bw + 6 + rnd(i + 3) * 30;
      i++;
    }
  } else if (style === 'islands') {
    for (let i = 0; i < 9; i++) {
      const ix = rnd(i) * W,
        iy = (which === 0 ? 180 : 300) + rnd(i + 20) * 200,
        iw = (which === 0 ? 120 : 200) + rnd(i + 40) * 160;
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(ix - iw / 2, iy);
      g.lineTo(ix + iw / 2, iy);
      g.lineTo(ix + iw * 0.15, iy + iw * 0.55);
      g.lineTo(ix - iw * 0.1, iy + iw * 0.45);
      g.closePath();
      g.fill();
      g.fillStyle = shade(col, 0.15);
      g.fillRect(ix - iw / 2, iy - 6, iw, 8);
      for (let k = 0; k < 3; k++) {
        g.fillStyle = shade(col, -0.05);
        g.beginPath();
        g.arc(ix - iw / 3 + (k * iw) / 3, iy - 14, 10 + rnd(i * 3 + k) * 12, 0, Math.PI * 2);
        g.fill();
      }
    }
  } else if (style === 'peaks' || style === 'mountains') {
    g.beginPath();
    g.moveTo(0, H);
    let x = 0,
      i = 0;
    const pts = [];
    while (x <= W + 200) {
      const y =
        (which === 0 ? 0.25 : 0.45) * H + rnd(i) * (which === 0 ? 0.35 : 0.3) * H * (style === 'peaks' ? 1.2 : 1);
      pts.push([x, y]);
      x += (style === 'peaks' ? 90 : 120) + rnd(i * 7) * 180;
      i++;
    }
    pts[pts.length - 1][1] = pts[0][1];
    for (const [px, py] of pts) g.lineTo(px * (W / pts[pts.length - 1][0]), py);
    g.lineTo(W, H);
    g.closePath();
    g.fill();
    if (style === 'peaks') {
      g.fillStyle = 'rgba(255,255,255,0.75)';
      const sx = W / pts[pts.length - 1][0];
      for (let k = 1; k < pts.length - 1; k++) {
        const [px, py] = pts[k];
        if (py < pts[k - 1][1] && py < pts[k + 1][1]) {
          g.beginPath();
          g.moveTo(px * sx, py);
          g.lineTo((px + (pts[k + 1][0] - px) * 0.28) * sx, py + (pts[k + 1][1] - py) * 0.28);
          g.lineTo(px * sx, py + 18);
          g.lineTo((px + (pts[k - 1][0] - px) * 0.28) * sx, py + (pts[k - 1][1] - py) * 0.28);
          g.closePath();
          g.fill();
        }
      }
    }
  } else if (style === 'cave') {
    for (let i = 0; i < 40; i++) {
      const x = rnd(i) * W,
        len = 40 + rnd(i + 9) * 160;
      g.beginPath();
      g.moveTo(x - 20, 0);
      g.lineTo(x + 20, 0);
      g.lineTo(x, len);
      g.fill();
    }
  }
  return c;
}

// ------------------------------------------------------------ world renderer
export class WorldRenderer {
  constructor(map) {
    this.map = map;
    this.th = map.theme;
    const { props, lights } = buildProps(map);
    this.props = props;
    this.lights = lights;
    this.chunks = new Map();
    this.res = 0;
    this.layers = [makeLayer(this.th.backdrop, this.th, 0), makeLayer(this.th.backdrop, this.th, 1)];
    this.sky = document.createElement('canvas');
    this.sky.width = 4;
    this.sky.height = 256;
    const sg = this.sky.getContext('2d');
    const sgr = sg.createLinearGradient(0, 0, 0, 256);
    sgr.addColorStop(0, this.th.sky[0]);
    sgr.addColorStop(0.6, this.th.sky[1]);
    sgr.addColorStop(1, this.th.sky[2]);
    sg.fillStyle = sgr;
    sg.fillRect(0, 0, 4, 256);
    this.gradH = 0;
    this.hazeGrad = null;
    this.magmaGrad = null;
    this.decals = [];
    this.stars = [];
    for (let i = 0; i < 110; i++) this.stars.push([hash(i, 1), hash(i, 2) * 0.65, hash(i, 3), i % 5]);
    this.clouds = [];
    for (let i = 0; i < 10; i++) this.clouds.push([hash(i, 9) * 3000, 0.08 + hash(i, 10) * 0.4, 60 + hash(i, 11) * 90]);
    this.weather = [];
    for (let i = 0; i < 80; i++) {
      this.weather.push({
        x: hash(i, 41),
        y: hash(i, 42),
        s: 0.4 + hash(i, 43) * 0.9,
        p: hash(i, 44) * Math.PI * 2,
        v: 0.6 + hash(i, 45) * 0.8,
      });
    }
    this.birds = [];
    for (let i = 0; i < 6; i++) {
      this.birds.push({
        x: hash(i, 61),
        y: 0.14 + hash(i, 62) * 0.28,
        spd: 12 + hash(i, 63) * 16,
        phase: hash(i, 64) * 6.28,
        sz: 4 + hash(i, 65) * 4,
      });
    }
    this.hazardTiles = [];
    this.hazardSurface = [];
    for (let i = 0; i < map.tiles.length; i++) {
      if (map.tiles[i] === 3) {
        this.hazardTiles.push(i);
        const tx = i % map.w,
          ty = (i / map.w) | 0;
        if (ty > 0 && map.tiles[i - map.w] !== 3 && tx % 2 === 0)
          this.hazardSurface.push({ x: tx * TILE + 16, y: ty * TILE, tx });
      }
    }
  }

  setScale(scale) {
    const r = Math.min(1.25, Math.max(0.5, Math.ceil(scale * 4) / 4));
    if (r !== this.res) {
      this.res = r;
      this.chunks.clear();
    }
  }

  dispose() {
    this.chunks.clear();
    this.layers = [];
    this.sky = null;
    this.hazeGrad = null;
    this.magmaGrad = null;
  }

  // ---------- background (screen space)
  drawBackground(ctx, cam, W, H, t) {
    const th = this.th;
    if (this.sky) ctx.drawImage(this.sky, 0, 0, W, H);
    if (this.gradH !== H) {
      this.gradH = H;
      this.hazeGrad = ctx.createLinearGradient(0, H * 0.42, 0, H * 0.85);
      this.hazeGrad.addColorStop(0, rgba(th.sky[2], 0));
      this.hazeGrad.addColorStop(0.55, rgba(th.sky[2], 0.22));
      this.hazeGrad.addColorStop(1, rgba(th.sky[2], 0));
      this.magmaGrad = ctx.createLinearGradient(0, H * 0.82, 0, H);
      this.magmaGrad.addColorStop(0, 'rgba(255,90,25,0)');
      this.magmaGrad.addColorStop(1, 'rgba(255,90,25,0.16)');
    }
    const night = th.backdrop === 'city' || th.backdrop === 'mountains';
    if (night) {
      const starCols = ['#ffffff', '#ffffff', '#cfe6ff', '#ffe6c4', '#ffffff'];
      for (const [sx, sy, s, ci] of this.stars) {
        ctx.fillStyle = starCols[ci];
        ctx.globalAlpha = 0.25 + 0.5 * Math.abs(Math.sin(t * 0.7 + s * 20));
        const x = (((sx * W * 1.5 - cam.x * 0.02) % W) + W) % W;
        ctx.fillRect(x, sy * H, 1.2 + s * 1.6, 1.2 + s * 1.6);
      }
      ctx.globalAlpha = 1;
      if (th.backdrop === 'mountains') {
        const mx = W * 0.78 - cam.x * 0.01,
          my = H * 0.2,
          mr = H * 0.036;
        drawGlow(ctx, mx, my, H * 0.13, '#fff3d6', 0.38);
        circle(ctx, mx, my, mr, '#f7efd8');
        circle(ctx, mx + mr * 0.42, my - mr * 0.24, mr * 0.88, th.sky[0]);
      } else if (th.backdrop === 'city') {
        for (let i = 0; i < 6; i++) {
          const dir = i % 2 === 0 ? 1 : -1;
          const sx =
            ((((hash(i, 81) * W * 1.4 + t * (28 + i * 7) * dir - cam.x * 0.05) % (W + 160)) + W + 160) % (W + 160)) -
            80;
          const sy = H * (0.22 + hash(i, 82) * 0.34);
          ctx.fillStyle = dir > 0 ? '#ff5874' : '#6cf0ff';
          ctx.globalAlpha = 0.65;
          ctx.fillRect(sx, sy, 5, 1.6);
        }
        ctx.globalAlpha = 1;
      }
    } else if (th.backdrop !== 'cave') {
      drawGlow(ctx, W * 0.82, H * 0.16, H * 0.25, '#fffbe6', 0.7);
    }
    if (th.backdrop !== 'cave') {
      ctx.fillStyle = night ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.55)';
      for (const [cx, cy, r] of this.clouds) {
        const span = W + 600;
        const x = ((((cx - cam.x * 0.06 + t * 10) % span) + span) % span) - 300,
          y = cy * H;
        ctx.beginPath();
        ctx.ellipse(x, y, r * 1.8, r * 0.42, 0, 0, Math.PI * 2);
        ctx.ellipse(x + r * 0.6, y - r * 0.22, r, r * 0.42, 0, 0, Math.PI * 2);
        ctx.ellipse(x - r * 0.7, y - r * 0.1, r * 0.8, r * 0.3, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (th.props === 'meadow' || th.props === 'sky') {
      ctx.strokeStyle = th.props === 'meadow' ? 'rgba(25,28,45,0.55)' : 'rgba(55,80,115,0.45)';
      ctx.lineWidth = 1.6;
      for (const b of this.birds) {
        const span = W + 240;
        const bx = ((((b.x * span + t * b.spd - cam.x * 0.04) % span) + span) % span) - 120;
        const by = b.y * H + Math.sin(t * 1.4 + b.phase) * 6;
        const flap = Math.sin(t * 6.5 + b.phase) * b.sz * 0.45;
        ctx.beginPath();
        ctx.moveTo(bx - b.sz, by + flap);
        ctx.quadraticCurveTo(bx - b.sz * 0.4, by - Math.abs(flap) * 0.5 - 2, bx, by);
        ctx.quadraticCurveTo(bx + b.sz * 0.4, by - Math.abs(flap) * 0.5 - 2, bx + b.sz, by + flap);
        ctx.stroke();
      }
    }
    const factors = [0.12, 0.3];
    this.layers.forEach((L, i) => {
      const s = (H / 600) * 0.95,
        lw = L.width * s;
      const off = (((cam.x * factors[i] * (W / 1500)) % lw) + lw) % lw;
      const y = H - L.height * s + cam.y * factors[i] * 0.25 * (H / 900) * -1 + H * 0.12;
      for (let x = -off; x < W; x += lw) ctx.drawImage(L, x, y, lw + 1, L.height * s);
      if (y + L.height * s < H) {
        ctx.fillStyle = i === 0 ? this.th.far : this.th.near;
        ctx.fillRect(0, y + L.height * s - 1, W, H);
      }
      if (i === 0 && th.backdrop !== 'cave') {
        ctx.fillStyle = this.hazeGrad;
        ctx.fillRect(0, H * 0.42, W, H * 0.43);
      }
    });
    if (th.backdrop === 'cave') {
      ctx.fillStyle = this.magmaGrad;
      ctx.fillRect(0, H * 0.82, W, H * 0.18);
    }
    ctx.globalAlpha = 1;
  }

  drawWeather(ctx, cam, W, H, t, density = 1) {
    const style = this.th.props;
    const n = Math.floor(this.weather.length * Math.max(0.35, Math.min(1, density)));
    if (style === 'snow') {
      ctx.fillStyle = '#f4f8ff';
      for (let b = 0; b < 2; b++) {
        ctx.globalAlpha = b === 0 ? 0.35 : 0.65;
        ctx.beginPath();
        for (let i = b; i < n; i += 2) {
          const p = this.weather[i];
          const x = (((p.x * W - cam.x * 0.25 * p.s + Math.sin(t * 1.4 + p.p) * 18) % W) + W) % W;
          const y = (((p.y * H + t * 52 * p.v - cam.y * 0.2 * p.s) % H) + H) % H;
          const r = b === 0 ? 1.5 : 2.3;
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    } else if (style === 'foundry') {
      for (let i = 0; i < n; i++) {
        const p = this.weather[i];
        const x = (((p.x * W - cam.x * 0.28 * p.s + Math.sin(t * 2 + p.p) * 16) % W) + W) % W;
        const y = (((p.y * H - t * 44 * p.v - cam.y * 0.2 * p.s) % H) + H) % H;
        ctx.globalAlpha = (0.3 + 0.45 * Math.abs(Math.sin(t * 4 + p.p))) * p.s;
        ctx.fillStyle = i % 3 === 0 ? '#ffd27a' : '#ff7b2a';
        const r = 1.2 + p.s * 1.6;
        ctx.fillRect(x, y, r, r);
      }
    } else if (style === 'city') {
      ctx.strokeStyle = 'rgba(165,215,255,0.26)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const p = this.weather[i];
        const x = (((p.x * W - t * 140 * p.v - cam.x * 0.32) % W) + W) % W;
        const y = (((p.y * H + t * 560 * p.v - cam.y * 0.25) % H) + H) % H;
        ctx.moveTo(x, y);
        ctx.lineTo(x - 4 * p.s, y + 14 * p.s);
      }
      ctx.stroke();
    } else if (style === 'meadow') {
      ctx.fillStyle = '#ffe08c';
      const mn = Math.floor(n * 0.65);
      for (let b = 0; b < 2; b++) {
        ctx.globalAlpha = b === 0 ? 0.26 : 0.45;
        ctx.beginPath();
        for (let i = b; i < mn; i += 2) {
          const p = this.weather[i];
          const x = (((p.x * W + t * 18 * p.v - cam.x * 0.2) % W) + W) % W;
          const y = (((p.y * H + Math.sin(t * 1.1 + p.p) * 20 - cam.y * 0.15) % H) + H) % H;
          const r = b === 0 ? 1.5 : 2.1;
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    } else if (style === 'sky') {
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < Math.floor(n * 0.4); i++) {
        const p = this.weather[i];
        const x = ((((p.x * W + t * 130 * p.v - cam.x * 0.22) % (W + 120)) + W + 120) % (W + 120)) - 60;
        const y = (((p.y * H - cam.y * 0.15) % H) + H) % H;
        ctx.globalAlpha = 0.18 * p.s;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 26 * p.s, y);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------- static chunk baking
  chunk(cx, cy) {
    const key = cx + ',' + cy;
    let c = this.chunks.get(key);
    if (c) {
      this.chunks.delete(key);
      this.chunks.set(key, c);
      return c;
    }
    const res = this.res,
      size = Math.ceil(CPX * res);
    c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    g.scale(res, res);
    g.translate(-cx * CPX, -cy * CPX);
    const x0 = cx * CPX,
      y0 = cy * CPX;
    this.bakeBack(g, cx * CHUNK - 1, cy * CHUNK - 1, cx * CHUNK + CHUNK, cy * CHUNK + CHUNK);
    for (const p of this.props)
      if (p.back && p.x1 > x0 && p.x0 < x0 + CPX && p.y1 > y0 && p.y0 < y0 + CPX) drawProp(g, p, this.th);
    this.bakeTiles(g, cx * CHUNK - 1, cy * CHUNK - 1, cx * CHUNK + CHUNK, cy * CHUNK + CHUNK);
    for (const p of this.props)
      if (!p.back && p.x1 > x0 && p.x0 < x0 + CPX && p.y1 > y0 && p.y0 < y0 + CPX) drawProp(g, p, this.th);
    this.chunks.set(key, c);
    // never evict below what one frame shows (a scope on a tall screen can see 25+ chunks)
    if (this.chunks.size > Math.max(MAX_CHUNKS, this.chunkNeed || 0))
      this.chunks.delete(this.chunks.keys().next().value);
    return c;
  }

  bakeBack(g, tx0, ty0, tx1, ty1) {
    const map = this.map,
      th = this.th;
    for (let ty = Math.max(0, ty0); ty <= Math.min(map.h - 1, ty1); ty++)
      for (let tx = Math.max(0, tx0); tx <= Math.min(map.w - 1, tx1); tx++) {
        const i = ty * map.w + tx;
        if (!map.bg[i] || map.tiles[i] === 1) continue;
        const px = tx * TILE,
          py = ty * TILE,
          h = hash(tx, ty + 500);
        g.fillStyle = h < 0.5 ? th.back : shade(th.back, -0.08);
        g.fillRect(px, py, TILE + 0.5, TILE + 0.5);
        g.fillStyle = shade(th.back, -0.25);
        if (th.urban) {
          g.fillRect(px, py + TILE - 2, TILE, 2);
          if (tx % 4 === 0) g.fillRect(px, py, 2, TILE);
        } else {
          g.fillRect(px, py + (ty % 2 ? 0 : 16), TILE, 2);
          g.fillRect(px + (ty % 2 ? 8 : 24), py + (ty % 2 ? 0 : 16), 2, 16);
        }
        // ambient occlusion next to solid tiles
        g.fillStyle = 'rgba(0,0,0,0.28)';
        if (map.tiles[i - map.w] === 1) g.fillRect(px, py, TILE, 8);
        if (map.tiles[i - 1] === 1) g.fillRect(px, py, 6, TILE);
        if (map.tiles[i + 1] === 1) g.fillRect(px + TILE - 6, py, 6, TILE);
      }
  }

  bakeTiles(g, tx0, ty0, tx1, ty1) {
    const map = this.map,
      th = this.th,
      w = map.w,
      T = map.tiles;
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= map.h ? 1 : T[y * w + x]);
    const snow = th.props === 'snow',
      wood = th.props === 'sky' || th.props === 'snow' || th.props === 'foundry';
    for (let ty = Math.max(0, ty0); ty <= Math.min(map.h - 1, ty1); ty++) {
      for (let tx = Math.max(0, tx0); tx <= Math.min(w - 1, tx1); tx++) {
        const v = T[ty * w + tx];
        if (!v || v === 3) continue;
        const px = tx * TILE,
          py = ty * TILE,
          h = hash(tx, ty);
        if (v === 2) {
          if (wood) {
            R(g, px, py, TILE, 9, th.plat);
            R(g, px, py + 8, TILE, 3, th.platDark);
            g.fillStyle = shade(th.plat, -0.15);
            g.fillRect(px + ((h * 20) | 0), py + 3, 10, 1);
            if (tx % 2 === 0) R(g, px + 15, py, 2, 9, th.platDark);
          } else {
            R(g, px, py + 2, TILE, 10, th.platDark);
            R(g, px, py, TILE, 7, th.plat);
            R(g, px + 4, py + 2, 3, 3, th.platDark);
            R(g, px + TILE - 7, py + 2, 3, 3, th.platDark);
          }
          if (at(tx - 1, ty) !== 2) R(g, px + 2, py + 10, 4, 12, th.platDark);
          if (at(tx + 1, ty) !== 2) R(g, px + TILE - 6, py + 10, 4, 12, th.platDark);
          continue;
        }
        const up = at(tx, ty - 1) !== 1,
          dn = at(tx, ty + 1) !== 1,
          lf = at(tx - 1, ty) !== 1,
          rt = at(tx + 1, ty) !== 1;
        if (th.urban) {
          const street = ty >= map.h - 4;
          if (street) {
            R(g, px, py, TILE + 0.5, TILE + 0.5, ty === map.h - 4 ? '#2a2c38' : '#1d1f29');
            if (ty === map.h - 4 && tx % 3 === 0) R(g, px + 6, py + 14, 14, 3, '#c9b458');
          } else {
            R(g, px, py, TILE + 0.5, TILE + 0.5, h < 0.5 ? th.dirt : shade(th.dirt, -0.06));
            if (!up) {
              for (let k = 0; k < 2; k++) {
                const wh = hash(tx * 2 + k, ty * 5);
                R(
                  g,
                  px + 4 + k * 15,
                  py + 8,
                  10,
                  14,
                  wh < 0.35 ? 'rgba(255,220,140,0.85)' : wh < 0.45 ? rgba(th.accents[(tx + ty) % 4], 0.7) : '#151726',
                );
                R(g, px + 4 + k * 15, py + 21, 10, 2, '#5a6078');
              }
            }
          }
          if (up) {
            R(g, px, py, TILE, 7, th.grass);
            R(g, px, py + 7, TILE, 2, th.grassDark);
          }
          if (lf && !street) R(g, px, py, 3, TILE, th.dirtDark);
          if (rt && !street) R(g, px + TILE - 3, py, 3, TILE, th.dirtDark);
          if (dn && !street) R(g, px, py + TILE - 4, TILE, 4, th.dirtDark);
          continue;
        }
        g.fillStyle = h < 0.33 ? th.dirt : h < 0.66 ? shade(th.dirt, -0.06) : shade(th.dirt, 0.04);
        g.fillRect(px, py, TILE + 0.5, TILE + 0.5);
        if (h > 0.72) {
          g.fillStyle = th.dirtDark;
          g.fillRect(px + 6 + h * 12, py + 8 + h * 10, 5, 4);
        }
        if (h < 0.15) {
          g.fillStyle = shade(th.dirt, 0.12);
          g.fillRect(px + 14, py + 18, 7, 3);
        }
        if (th.props === 'foundry' && h > 0.4 && h < 0.46) {
          g.fillStyle = '#6b5f57';
          g.fillRect(px + 4, py + 4, 4, 4);
          g.fillRect(px + 24, py + 24, 4, 4);
        }
        g.fillStyle = th.dirtDark;
        if (dn) g.fillRect(px, py + TILE - 5, TILE, 5);
        if (lf) g.fillRect(px, py, 3, TILE);
        if (rt) g.fillRect(px + TILE - 3, py, 3, TILE);
        if (up) {
          if (snow) {
            R(g, px, py, TILE, 11, th.grass);
            R(g, px, py + 10, TILE, 2, th.grassDark);
            if (h > 0.5) {
              g.fillStyle = th.grass;
              g.beginPath();
              g.arc(px + 8 + h * 14, py + 11, 3, 0, Math.PI);
              g.fill();
            }
            if (lf) {
              g.fillStyle = th.grass;
              g.beginPath();
              g.arc(px + 2, py + 4, 5, 0, Math.PI * 2);
              g.fill();
            }
            if (rt) {
              g.fillStyle = th.grass;
              g.beginPath();
              g.arc(px + TILE - 2, py + 4, 5, 0, Math.PI * 2);
              g.fill();
            }
          } else if (th.props === 'foundry') {
            R(g, px, py, TILE, 6, th.grass);
            R(g, px, py + 6, TILE, 2, th.grassDark);
            R(g, px + 3, py + 2, 2, 2, th.grassDark);
            R(g, px + TILE - 5, py + 2, 2, 2, th.grassDark);
          } else {
            R(g, px, py, TILE, 9, th.grassDark);
            R(g, px, py, TILE, 6, th.grass);
            g.fillStyle = th.grass;
            g.fillRect(px + 4 + h * 8, py - 3, 3, 3);
            g.fillRect(px + 20 - h * 6, py - 2, 2, 2);
            g.fillStyle = th.grassDark;
            for (let k = 0; k < 4; k++) g.fillRect(px + k * 8 + h * 4, py + 8, 3, 2 + ((k + tx) % 3) * 2);
          }
        }
      }
    }
  }

  // ---------- world (world transform active)
  drawWorld(ctx, x0, y0, x1, y1, t) {
    const cx0 = Math.max(0, Math.floor(x0 / CPX)),
      cy0 = Math.max(0, Math.floor(y0 / CPX));
    const cx1 = Math.min(Math.ceil(this.map.pw / CPX) - 1, Math.floor(x1 / CPX)),
      cy1 = Math.min(Math.ceil(this.map.ph / CPX) - 1, Math.floor(y1 / CPX));
    this.chunkNeed = (cx1 - cx0 + 1) * (cy1 - cy0 + 1) + 6;
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++) ctx.drawImage(this.chunk(cx, cy), cx * CPX, cy * CPX, CPX + 0.6, CPX + 0.6);
    this.drawHazards(ctx, x0, y0, x1, y1, t);
    // decals
    for (const d of this.decals) {
      if (d.x < x0 - 80 || d.x > x1 + 80 || d.y < y0 - 80 || d.y > y1 + 80) continue;
      ctx.globalAlpha = Math.min(1, d.life / 4) * 0.8;
      if (d.img) ctx.drawImage(d.img, d.x - d.img.width / 2, d.y - d.img.height / 2);
      else {
        ctx.fillStyle = '#16110c';
        ctx.fillRect(d.x - 1.5, d.y - 1.5, 3, 3);
      }
    }
    ctx.globalAlpha = 1;
  }

  addDecal(type, x, y, r = 0) {
    const img = type === 'scorch' ? this.scorchMark(x, y, Math.min(64, r)) : null;
    if (type === 'scorch' && !img) return;
    this.decals.push({ type, x, y, img, life: type === 'scorch' ? 25 : 12 });
    if (this.decals.length > 160) this.decals.shift();
  }
  // Soot only lands on solid ground: the mark is cut to the tiles around the blast,
  // and a blast in open air leaves none (it used to hang in the sky as a dark oval).
  scorchMark(x, y, r) {
    const { w, h, tiles } = this.map,
      S = Math.ceil(r * 2),
      x0 = x - r,
      y0 = y - r;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(r, r, r * 0.15, r, r, r);
    gr.addColorStop(0, 'rgba(14,9,6,0.85)');
    gr.addColorStop(0.55, 'rgba(14,9,6,0.55)');
    gr.addColorStop(1, 'rgba(14,9,6,0)');
    g.fillStyle = gr;
    let any = false;
    for (let ty = Math.floor(y0 / TILE); ty <= Math.floor((y0 + S) / TILE); ty++)
      for (let tx = Math.floor(x0 / TILE); tx <= Math.floor((x0 + S) / TILE); tx++) {
        if (tx < 0 || ty < 0 || tx >= w || ty >= h || tiles[ty * w + tx] !== 1) continue;
        g.fillRect(Math.round(tx * TILE - x0), Math.round(ty * TILE - y0), TILE, TILE);
        any = true;
      }
    return any ? c : null;
  }
  updateDecals(dt) {
    for (const d of this.decals) d.life -= dt;
    if (this.decals.length && this.decals[0].life <= 0) this.decals = this.decals.filter((d) => d.life > 0);
  }

  drawHazards(ctx, x0, y0, x1, y1, t) {
    if (!this.hazardTiles.length) return;
    const map = this.map,
      th = this.th,
      w = map.w;
    const tx0 = Math.max(0, Math.floor(x0 / TILE)),
      tx1 = Math.min(w - 1, Math.floor(x1 / TILE));
    const ty0 = Math.max(0, Math.floor(y0 / TILE)),
      ty1 = Math.min(map.h - 1, Math.floor(y1 / TILE));
    for (let ty = ty0; ty <= ty1; ty++)
      for (let tx = tx0; tx <= tx1; tx++) {
        if (map.tiles[ty * w + tx] !== 3) continue;
        const px = tx * TILE,
          py = ty * TILE;
        const surface = map.tiles[(ty - 1) * w + tx] !== 3;
        R(ctx, px, py, TILE + 0.5, TILE + 0.5, surface ? th.hazard : th.hazardDeep);
        if (surface) {
          ctx.fillStyle = shade(th.hazard, 0.35);
          const a = Math.sin(t * 2.2 + tx * 0.7) * 3;
          ctx.fillRect(px, py + 2 + a, TILE + 0.5, 3);
          ctx.fillStyle = th.hazardDeep;
          ctx.fillRect(px, py + 18 + a * 0.5, TILE + 0.5, TILE - 18);
        } else if (hash(tx, ty) < 0.2) {
          circle(ctx, px + 16, py + 16 - ((t * 20 + hash(ty, tx) * 32) % 32), 3, rgba(th.hazard, 0.5));
        }
      }
  }

  drawLights(ctx, x0, y0, x1, y1, t) {
    ctx.globalCompositeOperation = 'lighter';
    for (const L of this.lights) {
      if (L.x < x0 - L.r || L.x > x1 + L.r || L.y < y0 - L.r || L.y > y1 + L.r) continue;
      let a = 0.35;
      if (L.kind === 'flicker')
        a = 0.3 + 0.06 * Math.sin(t * 9 + L.s * 40) + (Math.sin(t * 31 + L.s * 90) > 0.97 ? -0.2 : 0);
      else if (L.kind === 'neon') a = Math.sin(t * 0.7 + L.s * 50) > -0.92 || Math.sin(t * 23) > 0 ? 0.45 : 0.08;
      else if (L.kind === 'blink') {
        a = (t + L.s * 3) % 1.6 < 0.25 ? 0.9 : 0;
      }
      if (a > 0) drawGlow(ctx, L.x, L.y, L.r, L.color, a);
    }
    if (this.hazardSurface.length) {
      const th = this.th;
      for (const h of this.hazardSurface) {
        if (h.x < x0 - 70 || h.x > x1 + 70 || h.y < y0 - 70 || h.y > y1 + 70) continue;
        drawGlow(ctx, h.x, h.y, 70, th.hazard, 0.18 + 0.05 * Math.sin(t * 2 + h.tx));
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  minimap() {
    const map = this.map;
    const c = document.createElement('canvas');
    c.width = map.w;
    c.height = map.h;
    const g = c.getContext('2d');
    const img = g.createImageData(map.w, map.h);
    for (let i = 0; i < map.tiles.length; i++) {
      const v = map.tiles[i],
        o = i * 4;
      const col =
        v === 1
          ? [150, 150, 160, 210]
          : v === 2
            ? [200, 190, 120, 210]
            : v === 3
              ? [90, 220, 110, 220]
              : map.bg[i]
                ? [60, 60, 70, 140]
                : [0, 0, 0, 0];
      img.data[o] = col[0];
      img.data[o + 1] = col[1];
      img.data[o + 2] = col[2];
      img.data[o + 3] = col[3];
    }
    g.putImageData(img, 0, 0);
    return c;
  }
}

// A small picture of the whole map (menu and map vote), 4 px a tile
export function mapThumb(map) {
  const th = map.theme,
    P = 4,
    c = document.createElement('canvas');
  c.width = map.w * P;
  c.height = map.h * P;
  const g = c.getContext('2d'),
    sky = g.createLinearGradient(0, 0, 0, c.height);
  sky.addColorStop(0, th.sky[0]);
  sky.addColorStop(0.6, th.sky[1]);
  sky.addColorStop(1, th.sky[2]);
  g.fillStyle = sky;
  g.fillRect(0, 0, c.width, c.height);
  const at = (x, y) => (y < 0 ? 1 : map.tiles[y * map.w + x]),
    // more contrast than in play, so caves read at this size
    wall = shade(th.dirtDark, -0.45),
    rock = [shade(th.dirt, 0.1), shade(th.dirt, 0.04)];
  for (let y = 0; y < map.h; y++)
    for (let x = 0; x < map.w; x++) {
      const v = at(x, y),
        px = x * P,
        py = y * P;
      if (v !== 1 && map.bg[y * map.w + x]) R(g, px, py, P, P, wall);
      if (v === 1) {
        R(g, px, py, P, P, rock[hash(x, y) < 0.5 ? 0 : 1]);
        if (at(x, y - 1) !== 1) R(g, px, py, P, 2, th.grass);
      } else if (v === 2) R(g, px, py, P, 2, th.plat);
      else if (v === 3) R(g, px, py, P, P, at(x, y - 1) === 3 ? th.hazardDeep : th.hazard);
    }
  return c;
}

// ------------------------------------------------------------ guns
function gunShapes(ctx, wid, t) {
  const W = WEAPONS[wid] || WEAPONS.pistol;
  // base colours are lifted so dark guns stay readable on dark maps
  const c = shade(W.color, 0.28),
    d = shade(W.color, -0.15),
    l = shade(W.color, 0.6);
  switch (wid) {
    case 'pistol':
      R(ctx, 8, -4, 16, 6, c);
      R(ctx, 10, 1, 5, 7, d);
      R(ctx, 8, -4, 16, 2, l);
      break;
    case 'smg':
      R(ctx, 4, -4, 22, 8, c);
      R(ctx, 14, 3, 4, 11, d);
      R(ctx, 26, -2, 8, 3, d);
      R(ctx, 0, -2, 6, 4, d);
      R(ctx, 6, -4, 18, 2, l);
      break;
    case 'rifle':
      R(ctx, -4, -3, 10, 7, '#5b4630');
      R(ctx, 6, -4, 26, 8, c);
      R(ctx, 18, 3, 5, 10, d);
      R(ctx, 32, -2, 12, 3, d);
      R(ctx, 12, -7, 8, 3, d);
      R(ctx, 6, -4, 24, 2, l);
      break;
    case 'burst':
      R(ctx, -4, -3, 10, 7, d);
      R(ctx, 6, -5, 26, 9, c);
      R(ctx, 16, 3, 6, 9, d);
      R(ctx, 32, -2, 11, 3, d);
      R(ctx, 8, -8, 20, 2, d);
      R(ctx, 11, -3, 3, 3, '#9fd3ff');
      R(ctx, 6, -5, 26, 2, l);
      break;
    case 'shotgun':
      R(ctx, -4, -3, 12, 7, '#5b3a22');
      R(ctx, 8, -4, 30, 6, '#3a3f45');
      R(ctx, 16, 2, 14, 5, c);
      R(ctx, 38, -4, 4, 6, d);
      R(ctx, 8, -4, 30, 2, '#59606a');
      break;
    case 'dmr':
      R(ctx, -6, -3, 12, 7, '#6b4a2f');
      R(ctx, 6, -4, 30, 7, c);
      R(ctx, 36, -2, 14, 3, d);
      R(ctx, 14, -10, 12, 4, '#111');
      R(ctx, 14, -10, 2, 4, '#ffb03a');
      R(ctx, 18, 3, 5, 7, d);
      break;
    case 'sniper':
      R(ctx, -6, -3, 12, 7, '#3a3a2c');
      R(ctx, 6, -4, 30, 7, c);
      R(ctx, 36, -2, 20, 3, d);
      R(ctx, 14, -11, 16, 5, '#111');
      R(ctx, 14, -11, 3, 5, '#5bc0eb');
      R(ctx, 20, 3, 4, 6, d);
      break;
    case 'minigun': {
      R(ctx, 0, -7, 20, 14, c);
      R(ctx, 4, 6, 10, 8, d);
      const spin = (t * 40) % 3;
      for (let i = 0; i < 3; i++) R(ctx, 20, -6 + ((i + spin) % 3) * 4, 22, 3, i === 1 ? l : d);
      R(ctx, 40, -7, 4, 14, d);
      break;
    }
    case 'rail':
      R(ctx, 0, -5, 34, 10, c);
      R(ctx, 34, -3, 12, 6, d);
      ctx.fillStyle = INK || `rgba(110,220,255,${0.6 + 0.4 * Math.sin(t * 8)})`;
      for (let i = 0; i < 4; i++) ctx.fillRect(8 + i * 6, -6, 3, 12);
      R(ctx, 10, 5, 5, 6, d);
      break;
    case 'rocket':
      R(ctx, -10, -7, 48, 13, c);
      R(ctx, 38, -8, 5, 15, d);
      R(ctx, -12, -8, 4, 15, d);
      R(ctx, 8, 6, 5, 8, d);
      R(ctx, 12, -12, 8, 5, '#222');
      R(ctx, -10, -7, 48, 3, l);
      break;
    case 'lobber':
      R(ctx, -2, -4, 10, 8, d);
      R(ctx, 8, -8, 16, 16, c);
      R(ctx, 8, -3, 16, 2, d);
      R(ctx, 8, 2, 16, 2, d);
      R(ctx, 24, -6, 12, 12, c);
      R(ctx, 36, -6, 4, 12, d);
      R(ctx, 12, 7, 5, 7, d);
      break;
    case 'plasma': {
      R(ctx, 0, -5, 30, 10, c);
      R(ctx, 30, -3, 8, 6, '#c9a8ff');
      R(ctx, 8, 4, 5, 7, d);
      circle(ctx, 15, 0, 4.5, `rgba(200,140,255,${0.7 + 0.3 * Math.sin(t * 10)})`);
      break;
    }
    case 'ripper': {
      R(ctx, 0, -4, 24, 8, c);
      R(ctx, 8, 3, 5, 8, d);
      ctx.save();
      ctx.translate(32, 0);
      ctx.rotate(t * 14);
      circle(ctx, 0, 0, 8, '#cfd3d8');
      ctx.fillStyle = INK || '#cfd3d8';
      for (let i = 0; i < 8; i++) {
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(6, -2, 4, 4);
      }
      circle(ctx, 0, 0, 3, '#555');
      ctx.restore();
      break;
    }
    case 'flamer':
      R(ctx, 0, -4, 30, 8, c);
      R(ctx, 30, -2, 10, 4, d);
      R(ctx, 6, 3, 14, 9, '#b33');
      R(ctx, 6, 3, 14, 2, '#e66');
      ctx.fillStyle = INK || `rgba(90,170,255,${0.7 + 0.3 * Math.sin(t * 20)})`;
      ctx.fillRect(40, -1, 3, 2);
      break;
    default:
      R(ctx, 8, -4, 16, 6, c);
  }
}

export const GUN_SCALE = 1.2;
const ANIM_GUNS = new Set(['minigun', 'rail', 'plasma', 'ripper', 'flamer']);
const gunCache = new Map();
function drawGunUncached(ctx, wid, t) {
  ctx.save();
  ctx.scale(GUN_SCALE, GUN_SCALE);
  INK = 'rgba(8,10,14,0.9)';
  for (const [ox, oy] of [
    [-1.4, 0],
    [1.4, 0],
    [0, -1.4],
    [0, 1.4],
  ]) {
    ctx.translate(ox, oy);
    gunShapes(ctx, wid, t);
    ctx.translate(-ox, -oy);
  }
  INK = null;
  gunShapes(ctx, wid, t);
  ctx.restore();
}
// Gun with a dark outline so it reads against any background. Drawn at GUN_SCALE
// (muzzle() in shared/weapons-util.js uses the same factor).
export function drawGun(ctx, wid, t) {
  if (!ANIM_GUNS.has(wid)) {
    let sp = gunCache.get(wid);
    if (!sp) {
      sp = document.createElement('canvas');
      sp.width = 120;
      sp.height = 60;
      const g = sp.getContext('2d');
      g.translate(30, 30);
      drawGunUncached(g, wid, 0);
      gunCache.set(wid, sp);
    }
    ctx.drawImage(sp, -30, -30);
    return;
  }
  drawGunUncached(ctx, wid, t);
}

// ------------------------------------------------------------ soldiers
export function drawSoldier(ctx, s, t, isMe) {
  const facing = Math.cos(s.aim) >= 0 ? 1 : -1;
  const body = s.flash > 0 ? '#ffffff' : s.color;
  const dark = shade(s.color, -0.45),
    mid = s.flash > 0 ? '#eeeeee' : shade(s.color, -0.2);
  const hi = s.flash > 0 ? '#ffffff' : shade(s.color, 0.28);
  const bob = !s.dead && s.onGround && Math.abs(s.vx || 0) < 20 ? Math.sin(t * 3.5 + s.x) * 0.6 : 0;
  const lean = s.dead ? 0 : Math.max(-1, Math.min(1, (s.vx || 0) / 320)) * 0.08;
  ctx.save();
  ctx.translate(s.x, s.y + bob);
  if (s.onGround && !s.dead) {
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.beginPath();
    ctx.ellipse(0, 22 - bob, 13, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (s.rot) ctx.rotate(s.rot);
  else if (lean) ctx.rotate(lean);
  if (s.alpha !== undefined) ctx.globalAlpha = s.alpha;
  if (s.prot) ctx.globalAlpha = 0.45 + 0.35 * Math.sin(t * 20);

  const jx = -facing * 13;
  R(ctx, jx - 5, -14, 10, 20, '#4a4f57');
  R(ctx, jx - 5, -14, 10, 3, '#7b828d');
  R(ctx, jx - 5, -5, 10, 2, '#2d323a');
  R(ctx, jx - 4, 6, 3.5, 4, '#2b2f36');
  R(ctx, jx + 0.5, 6, 3.5, 4, '#2b2f36');
  R(ctx, jx - 1.5, -10, 3, 3, s.jet ? '#ff5a1f' : s.stun ? '#5fd0ff' : '#4fb3ff');
  if (s.jet) {
    // flame points opposite the thrust (jetA, default straight up -> flame straight down);
    // undo the body lean so the exhaust lines up with the actual flight direction
    const fl = 15 + Math.random() * 12;
    ctx.save();
    ctx.translate(jx, 9);
    ctx.rotate((s.jetA ?? -Math.PI / 2) + Math.PI / 2 - (s.rot ? 0 : lean));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawGlow(ctx, 0, 3, 18, '#ff9a2e', 0.55);
    ctx.restore();
    ctx.fillStyle = '#ff9d2e';
    ctx.beginPath();
    ctx.moveTo(-5, 0);
    ctx.lineTo(5, 0);
    ctx.lineTo((Math.random() - 0.5) * 3, fl);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fff6c0';
    ctx.beginPath();
    ctx.moveTo(-2.5, 0);
    ctx.lineTo(2.5, 0);
    ctx.lineTo(0, fl * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  ctx.lineCap = 'round';
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#2b2f36';
  const ph = s.phase || 0;
  let a1, a2;
  if (s.dead) {
    a1 = 0.9;
    a2 = -0.5;
  } else if (s.onGround && Math.abs(s.vx) > 20) {
    a1 = Math.sin(ph) * 0.7;
    a2 = -a1;
  } else if (!s.onGround) {
    a1 = 0.5 * -facing;
    a2 = 0.15 * -facing;
  } else {
    a1 = 0.08;
    a2 = -0.08;
  }
  for (const a of [a1, a2]) {
    ctx.beginPath();
    ctx.moveTo(0, 8);
    const kx = Math.sin(a) * 9,
      ky = 8 + Math.cos(a) * 8;
    ctx.lineTo(kx, ky);
    ctx.lineTo(kx + Math.sin(a * 0.4) * 6, 21);
    ctx.stroke();
    R(ctx, kx + Math.sin(a * 0.4) * 6 - 4 + facing * 2, 19, 8, 3, '#14171b');
  }

  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.roundRect(-9, -15, 18, 25, 5);
  ctx.fill();
  ctx.strokeStyle = 'rgba(8,10,14,0.85)';
  ctx.lineWidth = 2;
  ctx.stroke();
  R(ctx, -7, -14, 14, 3, hi);
  R(ctx, -9, 2, 18, 4, dark);
  R(ctx, facing > 0 ? 1 : -5, 2, 4, 4, '#cfd6df');
  ctx.fillStyle = mid;
  ctx.fillRect(facing > 0 ? -2 : -4, -13, 6, 15);
  R(ctx, facing > 0 ? 3 : -7, -6, 4, 6, dark);
  ctx.fillStyle = mid;
  ctx.beginPath();
  ctx.roundRect(-facing * 7 - 4, -14, 8, 7, 3);
  ctx.fill();
  ctx.strokeStyle = 'rgba(8,10,14,0.7)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = '#e0b48c';
  ctx.beginPath();
  ctx.arc(facing * 1, -22, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(8,10,14,0.85)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.arc(facing * 0.5, -24, 9.5, Math.PI, 0);
  ctx.fill();
  ctx.strokeStyle = hi;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(facing * 0.5, -24, 8.2, Math.PI * 1.15, Math.PI * 1.75);
  ctx.stroke();
  ctx.fillStyle = dark;
  ctx.fillRect(-10 + facing * 0.5, -25, 20, 3);
  ctx.fillStyle = '#15202b';
  ctx.beginPath();
  ctx.roundRect(facing > 0 ? 2 : -10, -24, 8, 5, 2);
  ctx.fill();
  const visorCol = s.dead ? '#555' : isMe || s.mate || !s.name ? 'rgba(126,232,255,0.95)' : 'rgba(255,158,100,0.95)';
  ctx.fillStyle = visorCol;
  ctx.fillRect(facing > 0 ? 5.5 : -9.5, -23, 3.5, 2.2);

  if (!s.dead) {
    if (s.meleeT > 0) {
      const k = s.meleeT / 0.25;
      ctx.save();
      ctx.translate(0, -8);
      ctx.rotate(s.aim);
      ctx.globalAlpha = (s.alpha ?? 1) * k * 0.85;
      ctx.strokeStyle = '#d4f3ff';
      ctx.lineWidth = 5 * k;
      ctx.beginPath();
      ctx.arc(0, 0, 36, -0.85, 0.85);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2 * k;
      ctx.beginPath();
      ctx.arc(0, 0, 38, -0.7, 0.7);
      ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.translate(0, -8);
    let a = s.aim;
    if (s.meleeT > 0) a += facing * Math.sin((1 - s.meleeT / 0.25) * Math.PI) * -1.4;
    ctx.rotate(a);
    if (facing < 0) ctx.scale(1, -1);
    if (s.recoil) ctx.translate(-s.recoil, 0);
    if (s.reloading) ctx.rotate(0.5 + Math.sin(t * 12) * 0.08);
    ctx.strokeStyle = 'rgba(8,10,14,0.85)';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(13, 2);
    ctx.stroke();
    ctx.strokeStyle = mid;
    ctx.lineWidth = 6;
    ctx.stroke();
    drawGun(ctx, s.w || 'pistol', t);
    ctx.fillStyle = '#e0b48c';
    ctx.beginPath();
    ctx.arc(13, 2.5, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(8,10,14,0.85)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  if (s.stun && !s.dead) {
    ctx.strokeStyle = 'rgba(120,210,255,0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      const a0 = t * 7 + k * 2.1;
      let x = s.x + Math.cos(a0) * 16,
        y = s.y + Math.sin(a0) * 22;
      ctx.moveTo(x, y);
      for (let j = 0; j < 3; j++) {
        x += (Math.random() - 0.5) * 14;
        y += (Math.random() - 0.5) * 14;
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }

  if (!isMe && !s.dead && s.name) {
    ctx.font = `700 12px ${FONT_UI}`;
    ctx.textAlign = 'center';
    if (s.reloading) {
      ctx.font = `700 10px ${FONT_UI}`;
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(8,10,14,0.8)';
      ctx.strokeText('Reloading', s.x, s.y - 58);
      ctx.fillStyle = '#ffd27a';
      ctx.fillText('Reloading', s.x, s.y - 58);
      ctx.font = `700 12px ${FONT_UI}`;
    }
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(8,10,14,0.8)';
    ctx.strokeText(s.name, s.x, s.y - 45);
    ctx.fillStyle = s.color;
    ctx.fillText(s.name, s.x, s.y - 45);
    if (s.lead) {
      // whoever is in front wears a small crown
      const cy = s.y - (s.reloading ? 69 : 58);
      ctx.fillStyle = '#ffd23f';
      ctx.strokeStyle = 'rgba(8,10,14,0.85)';
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(s.x - 8, cy);
      ctx.lineTo(s.x - 9, cy - 9);
      ctx.lineTo(s.x - 4, cy - 5);
      ctx.lineTo(s.x, cy - 11);
      ctx.lineTo(s.x + 4, cy - 5);
      ctx.lineTo(s.x + 9, cy - 9);
      ctx.lineTo(s.x + 8, cy);
      ctx.closePath();
      ctx.stroke();
      ctx.fill();
    }
    if (s.mate) {
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.moveTo(s.x - 5, s.y - 62);
      ctx.lineTo(s.x + 5, s.y - 62);
      ctx.lineTo(s.x, s.y - 56);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(8,12,18,0.75)';
    ctx.beginPath();
    ctx.roundRect(s.x - 17, s.y - 40, 34, 6, 3);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();
    R(
      ctx,
      s.x - 16,
      s.y - 39,
      (32 * Math.max(0, s.hp)) / 100,
      4,
      s.hp > 50 ? '#5ee06a' : s.hp > 25 ? '#f1c40f' : '#e74c3c',
    );
  }
}

// ------------------------------------------------------------ pickups
export function drawPickup(ctx, pk, t) {
  if (!pk.active) return;
  const bob = Math.sin(t * 3 + pk.id) * 3;
  const ring = (t * 0.9 + pk.id * 0.3) % 1;
  ctx.save();
  ctx.translate(pk.x, pk.y + bob);
  ctx.strokeStyle = pk.type === 'hp' ? `rgba(94,224,106,${(1 - ring) * 0.5})` : `rgba(255,209,102,${(1 - ring) * 0.5})`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(0, 14 - bob, 14 + ring * 14, 3.5 + ring * 3, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = pk.type === 'hp' ? 'rgba(94,224,106,0.3)' : 'rgba(255,209,102,0.3)';
  ctx.beginPath();
  ctx.ellipse(0, 14 - bob, 22, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  if (pk.type === 'hp') {
    R(ctx, -11, -11, 22, 22, '#f4f4f4');
    R(ctx, -11, -11, 22, 3, '#fff');
    ctx.strokeStyle = 'rgba(8,10,14,0.8)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-11, -11, 22, 22);
    R(ctx, -3, -8, 6, 16, '#e74c3c');
    R(ctx, -8, -3, 16, 6, '#e74c3c');
  } else {
    if (pk.temp) ctx.globalAlpha = 0.85 + 0.15 * Math.sin(t * 6);
    ctx.translate(-(WEAPONS[pk.weapon]?.len || 20) / 2 - 8, 0);
    drawGun(ctx, pk.weapon, t);
  }
  ctx.restore();
}
export function drawPickupGlow(ctx, pk, t) {
  if (!pk.active) return;
  drawGlow(ctx, pk.x, pk.y, 34, pk.type === 'hp' ? '#5ee06a' : '#ffd166', 0.22 + 0.08 * Math.sin(t * 4 + pk.id));
}

// ------------------------------------------------------------ projectiles
export function drawProjectile(ctx, b, t) {
  switch (b.type) {
    case 'bullet': {
      const len = b.w === 'sniper' || b.w === 'dmr' ? 0.032 : 0.015;
      ctx.strokeStyle = b.w === 'sniper' ? '#9be8ff' : '#ffb84d';
      ctx.lineWidth = b.w === 'sniper' ? 5 : 3.5;
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.moveTo(b.x - b.vx * len, b.y - b.vy * len);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.strokeStyle = b.w === 'sniper' ? '#ffffff' : '#ffe9a0';
      ctx.lineWidth = b.w === 'sniper' ? 2.5 : 1.8;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.moveTo(b.x - b.vx * len * 0.45, b.y - b.vy * len * 0.45);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      break;
    }
    case 'rocket':
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(Math.atan2(b.vy, b.vx));
      ctx.globalCompositeOperation = 'lighter';
      drawGlow(ctx, -18, 0, 14, '#ff9a2e', 0.7);
      ctx.globalCompositeOperation = 'source-over';
      R(ctx, -12, -3, 18, 6, '#6b7a3a');
      R(ctx, 6, -3, 5, 6, '#c33');
      R(ctx, -14, -5, 4, 10, '#444');
      ctx.fillStyle = '#ffcf5a';
      ctx.beginPath();
      ctx.moveTo(-14, -3);
      ctx.lineTo(-24 - Math.random() * 8, 0);
      ctx.lineTo(-14, 3);
      ctx.fill();
      ctx.restore();
      break;
    case 'grenade': {
      const G = GRENADES[b.nade || 'frag'];
      const fuseLeft = (b.life ?? 1.5) - 0.5;
      if (fuseLeft < 0.85) {
        const urgency = Math.max(0, Math.min(1, 1 - fuseLeft / 0.85));
        const pulse = 0.5 + 0.5 * Math.sin(t * (10 + urgency * 18));
        ctx.save();
        ctx.strokeStyle = rgba(G.light, 0.14 + urgency * 0.24 * pulse);
        ctx.lineWidth = 1.6;
        ctx.setLineDash([8, 8]);
        ctx.beginPath();
        ctx.arc(b.x, b.y, G.radius * (0.25 + 0.75 * urgency), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
      circle(ctx, b.x, b.y, 5.5, G.color);
      if (b.nade === 'sticky') {
        ctx.strokeStyle = '#ffd23f';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 5.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (b.nade === 'emp') {
        ctx.strokeStyle = `rgba(95,208,255,${0.5 + 0.5 * Math.sin(t * 20)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 8, 0, Math.PI * 2);
        ctx.stroke();
      }
      const blink = fuseLeft < 0.6 ? 14 : 5;
      ctx.fillStyle = (t * blink) % 1 < 0.5 ? G.light : '#300';
      ctx.fillRect(b.x - 1.5, b.y - 8, 3, 3);
      break;
    }
    case 'lobber':
      circle(ctx, b.x, b.y, 6, '#5d6b2a');
      R(ctx, b.x - 6, b.y - 1, 12, 2, '#3a4519');
      ctx.fillStyle = (t * 10) % 1 < 0.5 ? '#ffd23f' : '#553';
      ctx.fillRect(b.x - 1.5, b.y - 7, 3, 3);
      break;
    case 'plasma':
      drawGlow(ctx, b.x, b.y, 18, '#b26bff', 0.9);
      ctx.globalAlpha = 1;
      circle(ctx, b.x, b.y, 4.5, '#f2e6ff');
      break;
    case 'disc':
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.strokeStyle = 'rgba(230,240,255,0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 11.5, t * 20, t * 20 + Math.PI * 1.2);
      ctx.stroke();
      ctx.rotate(t * 30);
      circle(ctx, 0, 0, 8, '#cfd3d8');
      ctx.fillStyle = '#e6e9ee';
      for (let i = 0; i < 8; i++) {
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(6, -2, 4, 4);
      }
      circle(ctx, 0, 0, 3, '#555');
      ctx.restore();
      break;
    case 'flame': {
      const k = 1 - b.life / b.max;
      drawGlow(ctx, b.x, b.y, 10 + k * 26, k < 0.4 ? '#ffd27a' : '#ff6a1f', 0.75 * (1 - k));
      ctx.globalAlpha = 1;
      break;
    }
  }
}

// ------------------------------------------------------------ particles (batched)
export function drawParticles(ctx, parts) {
  for (const p of parts) {
    if (p.type === 'glow' || p.type === 'beam') continue;
    const k = p.life / p.max;
    if (p.type === 'smoke') {
      ctx.globalAlpha = (p.a ?? 0.35) * k;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (1.8 - k), 0, Math.PI * 2);
      ctx.fill();
    } else if (p.type === 'ring') {
      ctx.globalAlpha = k * 0.8;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 4 * k;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (1 - k) + 6, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.type === 'text') {
      ctx.globalAlpha = Math.min(1, k * 2);
      // damage numbers: condensed figures that pop in, with a dark outline instead of a drop shadow
      const pop = 1 + Math.max(0, k - 0.8) * 2.5;
      ctx.font = `800 ${Math.round(p.size * 1.3 * pop)}px ${FONT_NUM}`;
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    } else if (p.type === 'bolt') {
      ctx.globalAlpha = k;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      let x = p.x,
        y = p.y;
      for (let j = 0; j < 4; j++) {
        x += (Math.cos(p.a0) * p.size) / 4 + (Math.random() - 0.5) * 16;
        y += (Math.sin(p.a0) * p.size) / 4 + (Math.random() - 0.5) * 16;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    } else {
      ctx.globalAlpha = Math.min(1, k * 1.5);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
  }
  ctx.globalCompositeOperation = 'lighter';
  for (const p of parts) {
    const k = p.life / p.max;
    if (p.type === 'glow') drawGlow(ctx, p.x, p.y, p.size * (0.6 + k * 0.6), p.color, k);
    else if (p.type === 'beam') {
      // spawn: a column of light that narrows onto the player
      const w = p.size * k,
        top = p.y - 420;
      const g = ctx.createLinearGradient(0, top, 0, p.y + 10);
      g.addColorStop(0, rgba(p.color, 0));
      g.addColorStop(0.75, rgba(p.color, +(0.55 * k).toFixed(2)));
      g.addColorStop(1, rgba('#ffffff', +(0.9 * k).toFixed(2)));
      ctx.globalAlpha = 1;
      ctx.fillStyle = g;
      ctx.fillRect(p.x - w / 2, top, w, p.y + 10 - top);
      drawGlow(ctx, p.x, p.y - 10, 50 + 40 * k, p.color, k);
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

export function drawBeam(ctx, bm) {
  const k = bm.life / bm.max;
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = `rgba(90,200,255,${k * 0.35})`;
  ctx.lineWidth = 14 * k;
  ctx.beginPath();
  ctx.moveTo(bm.x0, bm.y0);
  ctx.lineTo(bm.x1, bm.y1);
  ctx.stroke();
  ctx.strokeStyle = `rgba(110,225,255,${k * 0.75})`;
  ctx.lineWidth = 5 * k;
  ctx.beginPath();
  ctx.moveTo(bm.x0, bm.y0);
  ctx.lineTo(bm.x1, bm.y1);
  ctx.stroke();
  const dx = bm.x1 - bm.x0,
    dy = bm.y1 - bm.y0,
    len = Math.hypot(dx, dy);
  const segs = Math.max(4, Math.min(20, Math.floor(len / 55)));
  const nx = len > 0 ? -dy / len : 0,
    ny = len > 0 ? dx / len : 0;
  ctx.strokeStyle = `rgba(240,252,255,${k})`;
  ctx.lineWidth = 2.2 * k;
  ctx.beginPath();
  ctx.moveTo(bm.x0, bm.y0);
  for (let i = 1; i < segs; i++) {
    const f = i / segs;
    const jitter = (hash(i + Math.round(bm.x0), Math.round(bm.y1 + k * 100)) - 0.5) * 14 * k;
    ctx.lineTo(bm.x0 + dx * f + nx * jitter, bm.y0 + dy * f + ny * jitter);
  }
  ctx.lineTo(bm.x1, bm.y1);
  ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';
}

export { PW, PH };
