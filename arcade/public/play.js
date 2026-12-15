// Fullscreen player for the installed app: /play?g=<game id>[&room=<code>]
// The installed app (home-screen icon) can't open another site fullscreen: iPhone shows it in a
// browser sheet with a toolbar. So the game is loaded in a full-window frame on this page instead.
// Only games listed in games.json can be loaded here.
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const iframe = $('game'),
  loader = $('loader'),
  menu = $('menu'),
  btn = $('menuBtn');
let gameUrl = '';

function fail(msg) {
  $('err').hidden = false;
  $('err').replaceChildren(
    msg,
    ' ',
    Object.assign(document.createElement('a'), { href: '/', textContent: 'Back to the arcade' }),
  );
  loader.querySelector('.bar').hidden = true;
}

async function start() {
  let catalog;
  try {
    catalog = await (await fetch('/games.json', { cache: 'no-cache' })).json();
  } catch {
    return fail('Could not load the game list.');
  }
  const g = (catalog.games || []).find((x) => x.id === params.get('g'));
  if (!g) return fail('That game was not found.');
  let url;
  try {
    url = new URL(g.url);
  } catch {
    return fail('That game has a broken link.');
  }
  if (!/^https?:$/.test(url.protocol)) return fail('That game has a broken link.');
  const room = params.get('room');
  if (room && /^[A-Za-z0-9_-]{1,16}$/.test(room)) url.searchParams.set(g.joinParam || 'room', room);
  gameUrl = url.href;

  if (/^#[0-9a-f]{3,8}$/i.test(g.accent || '')) document.documentElement.style.setProperty('--accent', g.accent);
  $('gTitle').textContent = g.title;
  document.title = `${g.title} · ARCADE`;

  const shown = Date.now();
  iframe.addEventListener(
    'load',
    () => {
      setTimeout(
        () => {
          loader.classList.add('done');
          iframe.focus();
        },
        Math.max(0, 900 - (Date.now() - shown)),
      );
    },
    { once: true },
  );
  iframe.src = gameUrl;
}

// ------------------------------------------------------------------ menu
function openMenu() {
  menu.hidden = false;
  $('resume').focus();
}
function closeMenu() {
  menu.hidden = true;
  iframe.focus();
}
$('resume').onclick = closeMenu;
$('restart').onclick = () => {
  if (!gameUrl) return;
  loader.classList.remove('done');
  iframe.src = 'about:blank';
  setTimeout(() => {
    iframe.src = gameUrl;
  }, 50);
  closeMenu();
};
$('exit').onclick = (e) => {
  // go back if we came from the arcade (keeps its scroll position), else load it
  if (document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1) {
    e.preventDefault();
    history.back();
  }
};
menu.addEventListener('pointerdown', (e) => {
  if (e.target === menu) closeMenu();
});
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !menu.hidden) closeMenu();
});

// ------------------------------------------------------------------ draggable button
// It snaps to the nearest left/right edge and remembers where you left it.
const KEY = 'arcade.menuBtn';
let pos = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || null;
  } catch {
    return null;
  }
})() || { side: 'left', y: 0.12 };
function inset(name) {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
}
function place(x, y) {
  btn.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}
function snap() {
  const m = 10,
    w = btn.offsetWidth,
    h = btn.offsetHeight;
  const sa = { t: inset('--sat'), r: inset('--sar'), b: inset('--sab'), l: inset('--sal') };
  const x = pos.side === 'left' ? m + sa.l : innerWidth - w - m - sa.r;
  const minY = m + sa.t,
    maxY = innerHeight - h - m - sa.b;
  place(x, Math.min(maxY, Math.max(minY, pos.y * innerHeight)));
}
// read the safe-area sizes through custom properties (env() can't be read from JS directly)
document.documentElement.style.cssText +=
  ';--sat:env(safe-area-inset-top);--sar:env(safe-area-inset-right);--sab:env(safe-area-inset-bottom);--sal:env(safe-area-inset-left)';
snap();
addEventListener('resize', snap);

let drag = null;
btn.addEventListener('pointerdown', (e) => {
  btn.setPointerCapture(e.pointerId);
  const r = btn.getBoundingClientRect();
  drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY, moved: false };
  btn.classList.remove('settle');
});
btn.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 8) return;
  drag.moved = true;
  btn.classList.add('dragging');
  place(e.clientX - drag.dx, e.clientY - drag.dy);
});
const end = (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const moved = drag.moved;
  drag = null;
  btn.classList.remove('dragging');
  if (!moved) {
    if (e.type === 'pointerup') openMenu();
    return;
  }
  pos = { side: e.clientX < innerWidth / 2 ? 'left' : 'right', y: (e.clientY - btn.offsetHeight / 2) / innerHeight };
  try {
    localStorage.setItem(KEY, JSON.stringify(pos));
  } catch {
    /* storage unavailable (private mode) */
  }
  btn.classList.add('settle');
  snap();
};
btn.addEventListener('pointerup', end);
btn.addEventListener('pointercancel', end);
btn.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    openMenu();
  }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
start();
