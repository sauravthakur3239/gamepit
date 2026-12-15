// Visual effects only: nothing here touches the game data.
//   insert-coin intro · particle logo you can smash · starfield · click explosions · custom cursor
//   magnetic buttons · holo card tilt · scroll-reactive ticker · score HUD · scramble text · Konami code
// Everything moves with transform/opacity or canvas, in ONE requestAnimationFrame loop that stops while the tab is hidden.
export const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const $ = (id) => document.getElementById(id);
const NEON = ['#ff2e88', '#29f0ff', '#ffe66d', '#8a5cff', '#7dff9b'];
const pointer = { x: innerWidth / 2, y: innerHeight * 0.4, active: false };

// ================================================================== small text effects
const GLYPHS = '!<>-_\\/[]{}=+*^?#%&$ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export function scramble(el, ms = 700) {
  const node = [...el.childNodes].reverse().find((n) => n.nodeType === 3 && n.textContent.trim());
  if (!node || reduced) return;
  const final = node.__final || (node.__final = node.textContent);
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    const done = Math.floor(final.length * k);
    node.textContent =
      final.slice(0, done) +
      [...final.slice(done)].map((c) => (c === ' ' ? ' ' : GLYPHS[(Math.random() * GLYPHS.length) | 0])).join('');
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function typeOut(el, perChar = 16) {
  const text = el.textContent;
  if (reduced || !text) return;
  el.textContent = '';
  const caret = document.createElement('span');
  caret.className = 'caret';
  let i = 0;
  const tick = () => {
    el.textContent = text.slice(0, i);
    el.append(caret);
    if (i++ < text.length) setTimeout(tick, perChar);
    else setTimeout(() => caret.remove(), 2500);
  };
  tick();
}
function countUp(el) {
  const to = +el.dataset.count,
    w = +el.dataset.pad || 1,
    t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / 1200);
    el.textContent = String(Math.round(to * (1 - Math.pow(1 - k, 3)))).padStart(w, '0');
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
let toastTimer = 0;
export function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('show');
  void t.offsetWidth;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
export function glitchOnce(el) {
  if (!el || reduced) return;
  el.classList.remove('glitching');
  void el.offsetWidth;
  el.classList.add('glitching');
  setTimeout(() => el.classList.remove('glitching'), 420);
}
export function popIn(nodes) {
  if (reduced) return;
  nodes.forEach((n, i) => {
    n.style.setProperty('--i', i);
    n.classList.add('pop');
  });
}

// ================================================================== score HUD
const score = { now: 0, shown: 0, hi: +(localStorage.getItem('arcade.hi') || 0), beatHi: false };
export function addScore(n) {
  score.now += n;
  if (score.now > score.hi) {
    if (!score.beatHi && score.hi > 500) {
      score.beatHi = true;
      toast('NEW HI-SCORE!');
    }
    score.hi = score.now;
  }
}
setInterval(() => localStorage.setItem('arcade.hi', String(Math.floor(score.hi))), 3000);

// ================================================================== intro screen
function boot() {
  const el = $('boot');
  if (reduced || sessionStorage.getItem('arcade.booted')) return Promise.resolve();
  sessionStorage.setItem('arcade.booted', '1');
  el.hidden = false;
  return new Promise((resolve) => {
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      el.classList.add('off');
      setTimeout(() => {
        el.hidden = true;
      }, 700);
      removeEventListener('keydown', close);
      el.removeEventListener('pointerdown', close);
      resolve();
    };
    setTimeout(() => {
      $('bootCredit').textContent = 'CREDIT 01';
      el.classList.add('coin');
      burst(innerWidth / 2, innerHeight / 2, 50);
    }, 650);
    setTimeout(close, 1500);
    addEventListener('keydown', close);
    el.addEventListener('pointerdown', close);
  });
}

// ================================================================== particle logo
function particleLogo(title) {
  const intro = $('intro'),
    canvas = $('logoCanvas'),
    space = intro.querySelector('.logo-space');
  const ctx = canvas.getContext('2d');
  let w = 0,
    h = 0,
    dpr = 1,
    parts = [],
    buckets = [],
    size = 4,
    visible = true,
    started = false;
  let glitch = { until: 0, y0: 0, y1: 0, dx: 0, next: performance.now() + 3500 };

  function build() {
    const old = parts;
    dpr = Math.min(devicePixelRatio || 1, 1.5);
    w = intro.clientWidth;
    h = intro.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const ir = intro.getBoundingClientRect(),
      sr = space.getBoundingClientRect();
    const box = { x: sr.left - ir.left, y: sr.top - ir.top, w: sr.width, h: sr.height };
    const gap = w < 600 ? 4 : w > 1500 ? 6 : 5;
    size = Math.max(2, gap - 1);
    // draw the word once, off screen, and sample its pixels
    const off = document.createElement('canvas');
    off.width = Math.ceil(w);
    off.height = Math.ceil(h);
    const o = off.getContext('2d');
    const font = (px) => `${px}px Bungee, Impact, "Arial Black", sans-serif`;
    o.font = font(100);
    const fit = Math.min(((box.w * 0.98) / o.measureText(title).width) * 100, box.h * 0.95);
    o.font = font(fit);
    o.textAlign = 'center';
    o.textBaseline = 'middle';
    const cy = box.y + box.h / 2;
    const grad = o.createLinearGradient(0, cy - fit / 2, 0, cy + fit / 2);
    grad.addColorStop(0, '#fff3a8');
    grad.addColorStop(0.35, '#ffb03a');
    grad.addColorStop(0.65, '#ff2e88');
    grad.addColorStop(1, '#8a5cff');
    o.fillStyle = grad;
    o.fillText(title, box.x + box.w / 2, cy + fit * 0.04);
    const data = o.getImageData(0, 0, off.width, off.height).data;
    const map = new Map();
    parts = [];
    for (let y = 0; y < off.height; y += gap) {
      for (let x = 0; x < off.width; x += gap) {
        const i = (y * off.width + x) * 4;
        if (data[i + 3] < 140) continue;
        const q = (v) => Math.min(255, Math.round(v / 20) * 20);
        const col = `rgb(${q(data[i])},${q(data[i + 1])},${q(data[i + 2])})`;
        const prev = old[parts.length];
        const p = {
          tx: x,
          ty: y,
          x: prev ? prev.x : rand(0, w),
          y: prev ? prev.y : rand(-h * 0.2, h * 1.2),
          vx: 0,
          vy: 0,
          k: rand(0.035, 0.075),
          ph: Math.random() * 6.28,
        };
        if (!started && !prev) {
          const a = rand(0, 6.28),
            r = rand(w * 0.3, w * 0.8);
          p.x = w / 2 + Math.cos(a) * r;
          p.y = h / 2 + Math.sin(a) * r;
        }
        parts.push(p);
        if (!map.has(col)) map.set(col, []);
        map.get(col).push(p);
      }
    }
    buckets = [...map.entries()];
    if (reduced) {
      parts.forEach((p) => {
        p.x = p.tx;
        p.y = p.ty;
      });
      draw(0);
    }
  }

  function blast(x, y, power = 1) {
    for (const p of parts) {
      const dx = p.x - x,
        dy = p.y - y,
        d = Math.hypot(dx, dy) || 1;
      if (d < 260 * power) {
        const f = (1 - d / (260 * power)) * 22 * power;
        p.vx += (dx / d) * f + rand(-3, 3);
        p.vy += (dy / d) * f + rand(-3, 3);
      }
    }
  }

  function draw(t) {
    ctx.clearRect(0, 0, w, h);
    const ir = intro.getBoundingClientRect();
    const mx = pointer.x - ir.left,
      my = pointer.y - ir.top,
      R = w < 600 ? 70 : 110;
    const glitching = t < glitch.until;
    if (!reduced && t > glitch.next) {
      // every few seconds a slice of the logo jumps sideways
      glitch = { until: t + 160, y0: rand(h * 0.25, h * 0.55), y1: 0, dx: rand(-26, 26), next: t + rand(2500, 5000) };
      glitch.y1 = glitch.y0 + rand(8, 40);
    }
    for (const [col, list] of buckets) {
      ctx.fillStyle = col;
      for (const p of list) {
        if (!reduced) {
          // spring home, get pushed by the pointer
          p.vx += (p.tx - p.x) * p.k;
          p.vy += (p.ty - p.y) * p.k;
          if (pointer.active) {
            const dx = p.x - mx,
              dy = p.y - my,
              d2 = dx * dx + dy * dy;
            if (d2 < R * R) {
              const d = Math.sqrt(d2) || 1,
                f = (1 - d / R) * 5;
              p.vx += (dx / d) * f;
              p.vy += (dy / d) * f;
            }
          }
          p.vx *= 0.84;
          p.vy *= 0.84;
          p.x += p.vx;
          p.y += p.vy;
        }
        let x = p.x,
          y = p.y + (reduced ? 0 : Math.sin(t * 0.002 + p.tx * 0.02) * 1.2);
        if (glitching && y > glitch.y0 && y < glitch.y1) x += glitch.dx;
        ctx.fillRect(x, y, size, size);
      }
    }
    if (glitching) {
      // colour-split ghost of the glitched slice
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = 'rgba(41,240,255,.35)';
      for (const p of parts) if (p.y > glitch.y0 && p.y < glitch.y1) ctx.fillRect(p.x + glitch.dx + 6, p.y, size, size);
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  let rt = 0;
  addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(build, 150);
  });
  if ('IntersectionObserver' in window)
    new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
    }).observe(intro);
  intro.addEventListener('pointerdown', (e) => {
    if (e.target.closest('a,button')) return;
    const r = intro.getBoundingClientRect();
    blast(e.clientX - r.left, e.clientY - r.top, 1.2);
    burst(e.clientX, e.clientY, 40);
    addScore(100);
  });
  return {
    build,
    start() {
      started = true;
    },
    frame(t) {
      if (visible && started && !reduced) draw(t);
    },
  };
}

// ================================================================== background stars
function starfield(canvas) {
  const ctx = canvas.getContext('2d');
  const colors = ['255,214,150', '150,240,255', '255,140,200', '255,255,255'];
  let w = 0,
    h = 0,
    list = [];
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = innerWidth;
    h = innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    list = Array.from({ length: Math.round(Math.min(130, (w * h) / 10000)) }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      z: rand(0.2, 1),
      c: colors[(Math.random() * colors.length) | 0],
      p: Math.random() * 6.28,
    }));
  }
  resize();
  addEventListener('resize', resize);
  return (t, mx, my, sy, speed) => {
    ctx.clearRect(0, 0, w, h);
    for (const s of list) {
      s.y -= s.z * (0.15 + Math.min(12, Math.abs(speed)) * 0.25); // stars streak when you scroll fast
      if (s.y < -10) {
        s.y = h + 10;
        s.x = Math.random() * w;
      }
      const x = s.x + mx * s.z * 24,
        m = h + 20;
      const y = ((((s.y - sy * s.z * 0.12 + my * s.z * 16 + 10) % m) + m) % m) - 10;
      const a = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 0.002 + s.p))) * s.z;
      ctx.fillStyle = `rgba(${s.c},${a.toFixed(3)})`;
      const len = Math.min(30, Math.abs(speed) * s.z * 2);
      ctx.fillRect(x, y, s.z * 1.8, s.z * 1.8 + len);
    }
  };
}

// ================================================================== click explosions (pixel confetti)
const sparks = [];
let fxCtx = null,
  fxW = 0,
  fxH = 0;
function fxResize() {
  const c = $('fx'),
    dpr = Math.min(devicePixelRatio || 1, 2);
  fxW = innerWidth;
  fxH = innerHeight;
  c.width = fxW * dpr;
  c.height = fxH * dpr;
  fxCtx = c.getContext('2d');
  fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
export function burst(x, y, n = 24) {
  if (reduced) return;
  for (let i = 0; i < n && sparks.length < 500; i++) {
    const a = rand(0, 6.28),
      v = rand(2, 9);
    sparks.push({
      x,
      y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v - 2,
      life: 1,
      d: rand(0.012, 0.03),
      s: rand(2, 5),
      c: NEON[(Math.random() * NEON.length) | 0],
    });
  }
}
function drawSparks() {
  if (!fxCtx) return;
  fxCtx.clearRect(0, 0, fxW, fxH);
  for (let i = sparks.length - 1; i >= 0; i--) {
    const p = sparks[i];
    p.vy += 0.22;
    p.vx *= 0.98;
    p.x += p.vx;
    p.y += p.vy;
    p.life -= p.d;
    if (p.life <= 0 || p.y > fxH + 20) {
      sparks.splice(i, 1);
      continue;
    }
    fxCtx.globalAlpha = p.life;
    fxCtx.fillStyle = p.c;
    fxCtx.fillRect(p.x, p.y, p.s, p.s);
  }
  fxCtx.globalAlpha = 1;
}

// ================================================================== cards, buttons, cursor
function cardTilt(root) {
  root.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const card = e.target.closest('.card:not(.soon)');
    if (!card) return;
    const r = card.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width,
      py = (e.clientY - r.top) / r.height;
    card.classList.add('tilting');
    const s = card.style;
    s.setProperty('--ry', `${((px - 0.5) * 16).toFixed(2)}deg`);
    s.setProperty('--rx', `${((0.5 - py) * 12).toFixed(2)}deg`);
    s.setProperty('--gx', `${(px * 100).toFixed(1)}%`);
    s.setProperty('--gy', `${(py * 100).toFixed(1)}%`);
    s.setProperty('--hx', `${(px * 100).toFixed(1)}%`);
    s.setProperty('--hy', `${(py * 100).toFixed(1)}%`);
  });
  root.addEventListener('pointerout', (e) => {
    const card = e.target.closest('.card');
    if (!card || card.contains(e.relatedTarget)) return;
    card.classList.remove('tilting');
    card.style.setProperty('--rx', '0deg');
    card.style.setProperty('--ry', '0deg');
  });
}
let magnet = null;
function magnetic(e) {
  const m = e.target.closest?.('.magnetic');
  if (magnet && magnet !== m) {
    magnet.style.translate = '';
    magnet.classList.remove('pulled');
  }
  magnet = m;
  if (!m) return;
  const r = m.getBoundingClientRect();
  m.classList.add('pulled');
  m.style.translate = `${((e.clientX - (r.left + r.width / 2)) * 0.28).toFixed(1)}px ${((e.clientY - (r.top + r.height / 2)) * 0.38).toFixed(1)}px`;
}

// ================================================================== Konami code
function konami() {
  const code = [
    'ArrowUp',
    'ArrowUp',
    'ArrowDown',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'ArrowLeft',
    'ArrowRight',
    'b',
    'a',
  ];
  let at = 0;
  addEventListener('keydown', (e) => {
    at = e.key === code[at] || e.key.toLowerCase() === code[at] ? at + 1 : e.key === code[0] ? 1 : 0;
    if (at < code.length) return;
    at = 0;
    document.body.classList.add('party');
    setTimeout(() => document.body.classList.remove('party'), 7000);
    addScore(30000);
    toast('CHEAT ACTIVATED · +30000');
    for (let i = 0; i < 8; i++) setTimeout(() => burst(rand(0, innerWidth), rand(0, innerHeight * 0.7), 60), i * 120);
  });
}

// ================================================================== footer "CONTINUE?" countdown
function countdown() {
  const el = $('countdown');
  let n = 9,
    timer = 0;
  const tick = () => {
    if (n < 0) {
      el.textContent = 'INSERT COIN';
      el.classList.add('blink');
      n = 9;
      timer = setTimeout(tick, 2600);
      return;
    }
    el.classList.remove('blink');
    el.textContent = String(n--);
    timer = setTimeout(tick, 900);
  };
  new IntersectionObserver(([e]) => {
    clearTimeout(timer);
    if (e.isIntersecting && !reduced) tick();
  }).observe(el.closest('footer'));
}

// ================================================================== reveal on scroll
function reveals() {
  const els = document.querySelectorAll('.reveal:not(.in)');
  if (!('IntersectionObserver' in window)) {
    els.forEach((e) => e.classList.add('in'));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('in');
        io.unobserve(e.target);
        e.target.querySelectorAll('.scramble').forEach((h) => scramble(h, 900));
        glitchOnce(e.target.querySelector('.glitch'));
      }
    },
    { rootMargin: '0px 0px -10% 0px', threshold: 0.06 },
  );
  els.forEach((e) => io.observe(e));
}

// ================================================================== start everything
export async function init({ title }) {
  const hud = $('hud'),
    intro = $('intro'),
    ticker = $('ticker'),
    cursor = $('cursor');
  fxResize();
  addEventListener('resize', fxResize);
  const logo = particleLogo(title);
  // the logo needs its font before it can be drawn; never wait more than 1.2 s for it
  const fontReady = Promise.race([
    document.fonts?.load('100px Bungee').catch(() => {}),
    new Promise((r) => setTimeout(r, 1200)),
  ]);
  await Promise.all([boot(), fontReady]);
  logo.build();
  logo.start();
  document.body.classList.add('ready');
  typeOut($('tagline'));
  document.querySelectorAll('[data-count]').forEach(countUp);
  reveals();
  countdown();
  konami();

  // pointer: cursor, magnetic buttons, spotlight
  if (fine && !reduced) {
    document.body.classList.add('custom-cursor');
    cardTilt($('grid'));
  }
  addEventListener(
    'pointermove',
    (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
      if (e.pointerType !== 'mouse') return;
      cursor.classList.toggle('hover', !!e.target.closest?.('a,button'));
      cursor.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
      cursor.classList.remove('gone');
      if (!reduced) magnetic(e);
    },
    { passive: true },
  );
  document.addEventListener('pointerleave', () => {
    pointer.active = false;
    cursor.classList.add('gone');
  });
  document.addEventListener('pointerenter', () => cursor.classList.remove('gone'));
  addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch') pointer.active = false;
  });
  addEventListener('pointerdown', (e) => {
    cursor.classList.add('click');
    setTimeout(() => cursor.classList.remove('click'), 160);
    if (!intro.contains(e.target)) {
      burst(e.clientX, e.clientY, 16);
      addScore(10);
    }
  });

  $('hiScore').textContent = String(Math.floor(score.hi)).padStart(6, '0');
  if (reduced) return;
  const stars = starfield($('stars'));
  let mx = 0,
    my = 0,
    lastY = scrollY,
    vel = 0,
    dir = 1,
    tx = 0,
    runW = 0,
    last = performance.now(),
    raf = 0;
  const measure = () => {
    runW = ticker.firstElementChild?.offsetWidth || 0;
  };
  measure();
  addEventListener('resize', measure);
  document.fonts?.ready.then(measure);

  const frame = (t) => {
    const dt = Math.min(50, t - last) / 16.67;
    last = t;
    // scroll speed drives the stars, the ticker and the score
    const y = scrollY,
      dy = Math.max(-60, Math.min(60, y - lastY));
    lastY = y; // a jump (anchor link) is not a speed
    vel = lerp(vel, dy, 0.15);
    if (Math.abs(dy) > 0.5) {
      dir = Math.sign(dy);
      addScore(Math.abs(dy) * 0.6);
    }
    mx = lerp(mx, (pointer.x / innerWidth) * 2 - 1, 0.05);
    my = lerp(my, (pointer.y / innerHeight) * 2 - 1, 0.05);
    stars(t, mx, my, y, vel);
    logo.frame(t);
    drawSparks();
    intro.style.setProperty('--mx', mx.toFixed(3));
    intro.style.setProperty('--my', my.toFixed(3));
    intro.style.setProperty('--sy', Math.min(1, y / innerHeight).toFixed(3));
    hud.classList.toggle('scrolled', y > 20);
    if (runW) {
      tx -= (1.1 + Math.min(18, Math.abs(vel) * 0.6)) * dir * dt;
      if (tx <= -runW) tx += runW;
      else if (tx > 0) tx -= runW;
      ticker.style.transform = `translate3d(${tx.toFixed(1)}px,0,0) skewX(${Math.max(-14, Math.min(14, -vel * 0.5)).toFixed(2)}deg)`;
    }
    // roll the score digits towards the real score
    if (Math.floor(score.shown) !== Math.floor(score.now)) {
      score.shown = Math.abs(score.now - score.shown) < 1 ? score.now : lerp(score.shown, score.now, 0.2);
      $('score').textContent = String(Math.floor(score.shown)).padStart(6, '0');
      $('hiScore').textContent = String(Math.floor(score.hi)).padStart(6, '0');
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(raf);
    if (!document.hidden) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  });
}
