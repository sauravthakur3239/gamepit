// Unified full-bleed player: /play?g=<game id>[&room=<code>]
// Keeps every game inside a single shell with instant switching, safe-area inset forwarding,
// fullscreen toggle, share/copy link, and slow-load recovery.
// Only games listed in games.json can be loaded here.
//
// Messages to the game:   { type: 'arcade:safe-area', t, r, b, l }   notch and home-bar sizes in CSS px
//                         { type: 'arcade:menu', open }              this menu opened / closed: pause if you can
// Messages from the game: { type: 'arcade:paused' }                  answer to the above: it did pause
//                         arcade:menu-request / menu-button / open-menu   for a game that draws its own menu button
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const iframe = $('game'),
  loader = $('loader'),
  loaderBg = $('loaderBg'),
  loadBar = $('loadBar'),
  menu = $('menu'),
  btn = $('menuBtn');
const CATALOG_CACHE_KEY = 'arcade.catalog';
const RECENT_KEY = 'arcade.recent';
const CATALOG_TTL_MS = 5 * 60 * 1000;

let catalog = null,
  activeGame = null,
  activeRoom = null,
  gameUrl = '',
  gameOrigin = '',
  fullBleed = false,
  loadStart = 0,
  slowTimer = 0,
  revealTimer = 0,
  insetTimers = [],
  loadingGame = false,
  shareResetTimer = 0;

function clearLoadTimers() {
  clearTimeout(slowTimer);
  clearTimeout(revealTimer);
  for (const t of insetTimers) clearTimeout(t);
  insetTimers = [];
}

const isSafeColor = (c) => /^#[0-9a-f]{3,8}$/i.test(c || '');

function readCachedCatalog() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(CATALOG_CACHE_KEY) || 'null');
    if (raw && raw.catalog && Array.isArray(raw.catalog.games)) return raw;
  } catch {
    /* ignore corrupt cache */
  }
  return null;
}

function saveCachedCatalog(cat) {
  try {
    sessionStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify({ at: Date.now(), catalog: cat }));
  } catch {
    /* sessionStorage unavailable */
  }
}

function recordRecent(id) {
  if (!id) return;
  try {
    const prev = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    const list = Array.isArray(prev) ? prev.filter((x) => typeof x === 'string' && x !== id) : [];
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...list].slice(0, 4)));
  } catch {
    /* storage unavailable */
  }
}

function fail(msg, directUrl = '') {
  clearLoadTimers();
  if (!activeGame) showButton(false);
  const err = $('err');
  err.hidden = false;
  const parts = [msg, ' '];
  if (directUrl) {
    const retry = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Retry' });
    retry.onclick = () => launchGame(activeGame, activeRoom);
    parts.push(retry, ' · ');
    parts.push(Object.assign(document.createElement('a'), { href: directUrl, textContent: 'Open directly' }), ' · ');
  }
  parts.push(Object.assign(document.createElement('a'), { href: '/', textContent: 'Back to Arcade' }));
  err.replaceChildren(...parts);
  loadBar.hidden = true;
}

function resetLoader(g) {
  clearLoadTimers();
  $('err').hidden = true;
  loadBar.hidden = false;
  loadBar.classList.remove('done', 'loading');
  requestAnimationFrame(() => loadBar.classList.add('loading'));
  loader.classList.remove('done');
  $('gPitch').textContent = g?.pitch || '';
  const art = g?.images?.[0] || '';
  if (art) {
    loaderBg.style.backgroundImage = `url("${art}")`;
    loaderBg.classList.add('ready');
  } else {
    loaderBg.classList.remove('ready');
  }
  loadStart = Date.now();
  loadingGame = true;
  slowTimer = setTimeout(() => {
    if (!loadingGame) return;
    const name = g?.title || 'Game';
    fail(
      navigator.onLine === false ? `You are offline. ${name} needs a connection.` : `${name} is slow to load.`,
      gameUrl,
    );
  }, 10000);
}

// Loads a page into the frame without adding to the browser's history. Setting iframe.src would add an entry each
// time, and then Back (or Exit) would only step the frame back to the previous game.
let framed = false;
function loadFrame(url) {
  if (framed) iframe.contentWindow.location.replace(url);
  else iframe.src = url;
  framed = true;
}

function renderSwitcher() {
  const games = catalog?.games || [];
  if (games.length < 2) return;
  $('switchLabel').hidden = false;
  const grid = $('switchGrid');
  grid.hidden = false;
  grid.replaceChildren(
    ...games.map((g) => {
      const a = document.createElement('a');
      a.className = 'switch-item' + (activeGame && g.id === activeGame.id ? ' active' : '');
      a.href = `/play?g=${encodeURIComponent(g.id)}`;
      if (isSafeColor(g.accent)) a.style.setProperty('--item-accent', g.accent);
      if (g.images?.[0]) {
        const img = document.createElement('img');
        img.src = g.images[0];
        img.alt = '';
        img.loading = 'eager';
        img.decoding = 'async';
        a.append(img);
      }
      const label = document.createElement('span');
      label.className = 'switch-item-label';
      label.textContent = g.title;
      a.append(label);
      a.onclick = (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        if (activeGame && g.id === activeGame.id) {
          closeMenu();
          return;
        }
        history.replaceState(null, '', a.href);
        closeMenu();
        launchGame(g, null);
      };
      return a;
    }),
  );
}

function launchGame(g, room) {
  let url;
  try {
    url = new URL(g.url);
  } catch {
    return fail('That game has a broken link.');
  }
  if (!/^https?:$/.test(url.protocol)) return fail('That game has a broken link.');
  activeRoom = room && /^[A-Za-z0-9_-]{1,16}$/.test(room) ? room : null;
  if (activeRoom) url.searchParams.set(g.joinParam || 'room', activeRoom);

  activeGame = g;
  recordRecent(g.id);
  gameUrl = url.href;
  gameOrigin = url.origin;
  fullBleed = g.fullBleed === true;
  document.documentElement.classList.toggle('full-bleed', fullBleed);
  snap();

  const color = isSafeColor(g.accent) ? g.accent : '#ff2e88';
  document.documentElement.style.setProperty('--accent', color);
  $('gTitle').textContent = g.title;
  document.title = `${g.title} · ARCADE`;
  iframe.title = g.title;
  $('openTab').href = gameUrl;
  renderSwitcher();

  showButton(true);
  resetLoader(g);
  loadFrame(gameUrl);
}

// Handles every load: first launch, restart, and in-place game switching.
iframe.addEventListener('load', () => {
  if (!loadingGame) {
    // the game loaded itself again (it does that once when an update catches it halfway): repeat what it was told
    if (!framed) return;
    sendInsets();
    if (!menu.hidden) tellMenu(true);
    return;
  }
  loadingGame = false;
  clearLoadTimers();
  showButton(true);
  sendInsets();
  insetTimers = [setTimeout(sendInsets, 250), setTimeout(sendInsets, 1000)];
  loadBar.classList.remove('loading');
  loadBar.classList.add('done');
  const wait = Math.max(0, 350 - (Date.now() - loadStart));
  revealTimer = setTimeout(() => {
    loader.classList.add('done');
    if (menu.hidden) iframe.focus();
    else tellMenu(true); // opened while the game was still loading
  }, wait);
});

async function fetchCatalog() {
  const res = await fetch('/games.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const fresh = await res.json();
  saveCachedCatalog(fresh);
  return fresh;
}

async function start() {
  const targetId = params.get('g');
  const room = params.get('room');
  const cached = readCachedCatalog();
  const cachedGame = cached?.catalog?.games?.find((x) => x.id === targetId);

  if (cachedGame) {
    catalog = cached.catalog;
    launchGame(cachedGame, room);
    if (Date.now() - (cached.at || 0) > CATALOG_TTL_MS) {
      fetchCatalog()
        .then((fresh) => {
          catalog = fresh;
          renderSwitcher();
        })
        .catch(() => {});
    }
    return;
  }

  try {
    catalog = await fetchCatalog();
  } catch {
    return fail('Could not load the game list.');
  }
  const g = (catalog.games || []).find((x) => x.id === targetId);
  if (!g) return fail('That game was not found.');
  launchGame(g, room);
}

// ------------------------------------------------------------------ menu + quick actions
// Solo games pause while the menu is open and say so; an online match can't, so it keeps running.
function tellMenu(open) {
  if (gameOrigin) iframe.contentWindow?.postMessage({ type: 'arcade:menu', open }, gameOrigin);
}
function openMenu() {
  if (!menu.hidden) return;
  $('menuNote').textContent = 'The game keeps running behind this menu.';
  menu.hidden = false;
  iframe.inert = true; // Tab stays inside the menu
  btn.inert = true;
  tellMenu(true);
  $('resume').focus();
}
function closeMenu() {
  if (menu.hidden) return;
  menu.hidden = true;
  iframe.inert = false;
  btn.inert = false;
  tellMenu(false);
  iframe.focus();
}
$('resume').onclick = closeMenu;
$('restart').onclick = () => {
  if (!activeGame || !gameUrl) return;
  closeMenu();
  resetLoader(activeGame);
  loadFrame(gameUrl);
};
// Exit goes back to the arcade page this game was opened from, which returns scrolled to the same place. A game can add
// history entries of its own, so look that page up rather than counting on Back. Without the API it is a plain link.
$('exit').onclick = (e) => {
  const nav = window.navigation;
  const here = nav?.currentEntry?.index ?? 0;
  const home = nav
    ?.entries()
    .slice(0, Math.max(0, here))
    .reverse()
    .find((x) => x.url && new URL(x.url).pathname === '/');
  if (!home) return;
  e.preventDefault();
  const leave = () => (location.href = '/');
  const went = nav.traverseTo(home.key);
  went.committed.catch(leave);
  went.finished.catch(() => {});
};
menu.addEventListener('pointerdown', (e) => {
  if (e.target === menu) closeMenu();
});
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !menu.hidden) closeMenu();
});

// Fullscreen toggle
const fsBtn = $('fsBtn');
const fsSupported = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement || null;
function syncFsLabel() {
  fsBtn.textContent = fsEl() ? '⛶ EXIT FULL' : '⛶ FULLSCREEN';
}
if (fsSupported) {
  fsBtn.hidden = false;
  syncFsLabel();
  fsBtn.onclick = async () => {
    try {
      if (fsEl()) {
        await (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
      } else {
        const el = document.documentElement;
        await (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el, { navigationUI: 'hide' });
      }
    } catch {
      /* browser declined fullscreen */
    }
    syncFsLabel();
  };
  document.addEventListener('fullscreenchange', syncFsLabel);
  document.addEventListener('webkitfullscreenchange', syncFsLabel);
}

// Share / copy link button
const shareBtn = $('shareBtn');
shareBtn.onclick = async () => {
  const url = location.href;
  const title = activeGame ? `${activeGame.title} · ARCADE` : 'ARCADE';
  const coarse = matchMedia('(pointer: coarse)').matches;
  try {
    if (coarse && navigator.share) {
      await navigator.share({ title, url });
      return;
    }
  } catch {
    /* fall back to clipboard */
  }
  let copied;
  try {
    await navigator.clipboard.writeText(url);
    copied = true;
  } catch {
    /* fallback copy for older contexts */
    const ta = document.createElement('textarea');
    ta.value = url;
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.append(ta);
    ta.select();
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    ta.remove();
  }
  shareBtn.textContent = copied ? '✓ COPIED!' : 'COPY FAILED';
  clearTimeout(shareResetTimer);
  shareResetTimer = setTimeout(() => {
    shareBtn.textContent = '⤴ COPY LINK';
  }, 1800);
};

// ------------------------------------------------------------------ safe-area probe
// Reading env(safe-area-inset-*) via computed padding works reliably across iOS & Android WebViews.
const saProbe = document.createElement('div');
saProbe.style.cssText =
  'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
  'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
document.documentElement.append(saProbe);
const insets = () => {
  const cs = getComputedStyle(saProbe);
  return {
    t: parseFloat(cs.paddingTop) || 0,
    r: parseFloat(cs.paddingRight) || 0,
    b: parseFloat(cs.paddingBottom) || 0,
    l: parseFloat(cs.paddingLeft) || 0,
  };
};

// ------------------------------------------------------------------ draggable button
const KEY = 'arcade.menuBtn';
let pos = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || null;
  } catch {
    return null;
  }
})() || { side: 'left', y: 0.48 };
function place(x, y) {
  btn.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}
function snap() {
  const m = 10,
    w = btn.offsetWidth,
    h = btn.offsetHeight;
  const sa = insets();
  const strip = pos.side === 'left' ? sa.l : sa.r;
  const minY = m + sa.t,
    maxY = innerHeight - h - m - sa.b;
  let y = Math.min(maxY, Math.max(minY, pos.y * innerHeight));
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
function showButton(on) {
  btn.style.display = on ? '' : 'none';
}
addEventListener('message', (e) => {
  if (!gameOrigin || e.origin !== gameOrigin || e.source !== iframe.contentWindow) return;
  const type = e.data?.type;
  if (type === 'arcade:menu-request') iframe.contentWindow.postMessage({ type: 'arcade:menu-ok' }, gameOrigin);
  else if (type === 'arcade:menu-button') showButton(!e.data.hidden);
  else if (type === 'arcade:open-menu') openMenu();
  else if (type === 'arcade:paused') $('menuNote').textContent = 'Your game is paused.';
});

function sendInsets() {
  if (fullBleed && gameOrigin && iframe.contentWindow)
    iframe.contentWindow.postMessage({ type: 'arcade:safe-area', ...insets() }, gameOrigin);
}
const onViewport = () => {
  snap();
  sendInsets();
};
snap();
addEventListener('resize', onViewport);
addEventListener('orientationchange', () => setTimeout(onViewport, 160));
window.visualViewport?.addEventListener('resize', onViewport);

let drag = null,
  lastDragEnd = 0;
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
  if (!moved) return;
  lastDragEnd = Date.now();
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
btn.addEventListener('click', () => {
  if (Date.now() - lastDragEnd < 250) return;
  openMenu();
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
start();
