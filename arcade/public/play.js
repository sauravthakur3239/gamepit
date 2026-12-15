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
let gameUrl = '',
  gameOrigin = '',
  fullBleed = false;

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
  gameOrigin = url.origin;
  // the game draws under the notch and home bar itself; it gets the inset sizes from sendInsets()
  fullBleed = g.fullBleed === true;
  document.documentElement.classList.toggle('full-bleed', fullBleed);
  snap();

  if (/^#[0-9a-f]{3,8}$/i.test(g.accent || '')) document.documentElement.style.setProperty('--accent', g.accent);
  $('gTitle').textContent = g.title;
  document.title = `${g.title} · ARCADE`;

  const shown = Date.now();
  iframe.addEventListener('load', sendInsets); // every load: restart reloads the game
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
const insets = () => ({ t: inset('--sat'), r: inset('--sar'), b: inset('--sab'), l: inset('--sal') });
function snap() {
  const m = 10,
    w = btn.offsetWidth,
    h = btn.offsetHeight;
  const sa = insets();
  const strip = pos.side === 'left' ? sa.l : sa.r;
  const minY = m + sa.t,
    maxY = innerHeight - h - m - sa.b;
  let y = Math.min(maxY, Math.max(minY, pos.y * innerHeight));
  // a full-screen game on a phone held sideways: sit in the empty strip beside the notch, off the game's HUD,
  // and stay out of the strip's middle, where the notch / Dynamic Island is
  if (fullBleed && strip >= w + 6) {
    const x = (strip - w) / 2;
    const notchTop = innerHeight * 0.3 - h,
      notchBottom = innerHeight * 0.7;
    if (y > notchTop && y < notchBottom) y = y + h / 2 < innerHeight / 2 ? notchTop : notchBottom;
    place(pos.side === 'left' ? x : innerWidth - w - x, y);
    return;
  }
  place(pos.side === 'left' ? m + sa.l : innerWidth - w - m - sa.r, y);
}
// A game can offer to show the ☰ in its own HUD (JetStrike puts it in its touch button bar), since
// the floating button can land on the game's controls. The game asks with 'arcade:menu-request',
// then says while its own button is on screen ('arcade:menu-button', hidden) and asks to open the menu.
// Only the loaded game's own window and origin are listened to.
function showButton(on) {
  btn.style.display = on ? '' : 'none';
}
addEventListener('message', (e) => {
  if (!gameOrigin || e.origin !== gameOrigin || e.source !== iframe.contentWindow) return;
  const type = e.data?.type;
  if (type === 'arcade:menu-request') iframe.contentWindow.postMessage({ type: 'arcade:menu-ok' }, gameOrigin);
  else if (type === 'arcade:menu-button') showButton(!e.data.hidden);
  else if (type === 'arcade:open-menu') openMenu();
});
iframe.addEventListener('load', () => showButton(true)); // a (re)loaded game starts without its own button

// browsers don't reliably pass the notch sizes into a frame, so a full-screen game is told them
function sendInsets() {
  if (fullBleed && gameOrigin && iframe.contentWindow)
    iframe.contentWindow.postMessage({ type: 'arcade:safe-area', ...insets() }, gameOrigin);
}
// read the safe-area sizes through custom properties (env() can't be read from JS directly)
document.documentElement.style.cssText +=
  ';--sat:env(safe-area-inset-top);--sar:env(safe-area-inset-right);--sab:env(safe-area-inset-bottom);--sal:env(safe-area-inset-left)';
snap();
addEventListener('resize', () => {
  snap();
  sendInsets();
});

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
