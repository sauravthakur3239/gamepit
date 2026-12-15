// Builds the page from games.json and keeps the "live" numbers fresh from /api/live.
// All the motion lives in fx.js; this file only turns data into elements.
import * as fx from './fx.js';
const $ = (id) => document.getElementById(id);
const POLL_MS = 20000;
let catalog = null,
  live = {},
  filter = 'All';

// tiny DOM helper: el('div.card', {attrs}, children...) — text is always set as text, never HTML
function el(spec, attrs = {}, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const n = document.createElement(tag);
  if (cls.length) n.className = cls.join(' ');
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'style') n.style.cssText = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) n.append(k);
  return n;
}
const safeUrl = (u) => {
  try {
    const x = new URL(u, location.href);
    return /^https?:$/.test(x.protocol) ? x.href : '#';
  } catch {
    return '#';
  }
};
const joinUrl = (g, code) => {
  const u = new URL(safeUrl(g.url));
  u.searchParams.set(g.joinParam || 'room', code);
  return u.href;
};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const isNew = (g) => g.added && Date.now() - Date.parse(g.added) < 30 * 864e5;
const pad = (n, w = 2) => String(n).padStart(w, '0');
// Opened from the home-screen icon? Then games load in /play (fullscreen inside the app):
// a link to another site would open in a browser sheet with a toolbar instead.
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const playUrl = (g) => (standalone ? `/play?g=${encodeURIComponent(g.id)}` : safeUrl(g.url));
const joinLink = (g, code) =>
  standalone ? `/play?g=${encodeURIComponent(g.id)}&room=${encodeURIComponent(code)}` : joinUrl(g, code);
const accent = (g) => (/^#[0-9a-f]{3,8}$/i.test(g.accent || '') ? g.accent : '#ff2e88');

function logoParts(g) {
  if (Array.isArray(g.logo) && g.logo.length === 2) return [g.logo[0], el('b', {}, g.logo[1])];
  return g.title;
}
function tags(g, withPlayers = true) {
  return el(
    'div.meta',
    {},
    withPlayers && g.players ? el('span.tag.players', {}, g.players) : null,
    (g.tags || []).map((t) => el('span.tag', {}, t)),
  );
}
function liveLine(g) {
  const L = live[g.id];
  if (!g.live) return null;
  if (!L) return el('span.live-note', {}, el('span.dot.idle'), 'Live status unavailable');
  if (L.playing > 0) return el('span.live-note', {}, el('span.dot'), `${plural(L.playing, 'player')} online now`);
  return el('span.live-note', {}, el('span.dot.idle'), 'Nobody online yet, start a match');
}

// ------------------------------------------------------------------ featured game: a glowing arcade screen
let featTimer = null;
function renderFeatured() {
  const g = catalog.games.find((x) => x.featured) || catalog.games[0];
  const box = $('featured');
  if (!g) {
    box.hidden = true;
    return;
  }
  box.style.setProperty('--accent', accent(g));
  const imgs = (g.images || []).map((src, i) =>
    el('img', { src, alt: i ? '' : `${g.title} gameplay`, class: i ? '' : 'on', loading: 'lazy' }),
  );
  const L = live[g.id];
  const best = (L?.rooms || []).filter((r) => r.humans > 0).sort((a, b) => b.humans - a.humans)[0];
  box.replaceChildren(
    el(
      'div.screen',
      {},
      el(
        'div.screen-glass',
        {},
        imgs,
        el('span.screen-badge.px', {}, L && L.playing > 0 ? `● ${L.playing} PLAYING` : '● ATTRACT MODE'),
        el('span.screen-corner.px', {}, 'P1 READY'),
      ),
    ),
    el(
      'div.feat-info',
      {},
      el('p.px.kicker', {}, '★ FEATURED GAME', isNew(g) ? el('span.new-chip', {}, 'NEW') : null),
      el('h2.glitch', { 'data-text': (g.logo || [g.title]).join('').toUpperCase() }, logoParts(g)),
      el('p.desc', {}, g.description || g.pitch),
      tags(g),
      el(
        'div.actions',
        {},
        el('a.btn.neon.magnetic', { href: playUrl(g) }, el('span.px', {}, '▶ PLAY NOW')),
        best
          ? el(
              'a.btn.ghost.magnetic',
              { href: joinLink(g, best.code) },
              `Join ${best.code} (${plural(best.humans, 'player')})`,
            )
          : null,
      ),
      liveLine(g),
    ),
  );
  clearInterval(featTimer);
  if (imgs.length > 1 && !fx.reduced) {
    let i = 0;
    featTimer = setInterval(() => {
      imgs[i].classList.remove('on');
      i = (i + 1) % imgs.length;
      imgs[i].classList.add('on');
      fx.glitchOnce(box.querySelector('.screen'));
    }, 5000);
  }
}

// ------------------------------------------------------------------ live rooms strip
function renderRooms() {
  const items = [];
  for (const g of catalog.games) {
    for (const r of live[g.id]?.rooms || []) if (r.humans > 0) items.push({ g, r });
  }
  items.sort((a, b) => b.r.humans - a.r.humans);
  $('roomsWrap').hidden = items.length === 0;
  $('roomsHint').textContent = items.length ? 'Open matches you can jump into' : '';
  $('rooms').replaceChildren(
    ...items
      .slice(0, 12)
      .map(({ g, r }, i) =>
        el(
          'div.room',
          { style: `--accent:${accent(g)};--i:${i}` },
          el(
            'div',
            {},
            el('b', {}, `${g.title} · ${r.code}`),
            el('span', {}, [r.map, r.mode ? r.mode.toUpperCase() : ''].filter(Boolean).join(' · ')),
            el(
              'span.counts',
              {},
              el('span.who', {}, plural(r.humans, 'player')),
              r.bots ? ` + ${plural(r.bots, 'bot')}` : '',
            ),
          ),
          el(
            'a.btn.neon.sm',
            { href: joinLink(g, r.code), 'aria-label': `Join ${g.title} room ${r.code}` },
            el('span.px', {}, 'JOIN'),
          ),
        ),
      ),
  );
}

// ------------------------------------------------------------------ game grid: holographic cards
function renderChips() {
  const all = ['All', ...new Set(catalog.games.flatMap((g) => g.tags || []))];
  $('chips').hidden = catalog.games.length < 3; // filters only help once there are a few games
  $('chips').replaceChildren(
    ...all.map((t) => {
      const b = el('button.chip', { type: 'button', 'aria-pressed': String(t === filter) }, t);
      b.onclick = () => {
        filter = t;
        renderChips();
        renderGrid(true);
      };
      return b;
    }),
  );
}
function renderGrid(animate = false) {
  const games = catalog.games.filter((g) => filter === 'All' || (g.tags || []).includes(filter));
  const cards = games.map((g, i) => {
    const L = live[g.id];
    const num = catalog.games.indexOf(g) + 1;
    const imgs = (g.images || []).slice(0, 2).map((src) => el('img', { src, alt: '', loading: 'lazy' }));
    return el(
      'article.card',
      { style: `--accent:${accent(g)};--i:${i}` },
      el(
        'div.thumb',
        {},
        imgs,
        L && L.playing > 0 ? el('span.badge', {}, el('span.dot'), `${L.playing} playing`) : null,
        isNew(g) ? el('span.badge.new.px', {}, 'NEW') : null,
        el('span.num', { 'aria-hidden': 'true' }, pad(num)),
      ),
      el('div.holo', { 'aria-hidden': 'true' }),
      el(
        'div.card-body',
        {},
        el('h3', {}, g.title),
        el('p', {}, g.pitch),
        tags(g, false),
        el(
          'div.row',
          {},
          el('span.players', {}, g.players || ''),
          el('a.btn.play.stretch', { href: playUrl(g), 'aria-label': `Play ${g.title}` }, el('span.px', {}, 'PLAY ▶')),
        ),
      ),
    );
  });
  for (let i = 0; i < (filter === 'All' ? catalog.comingSoon || 0 : 0); i++) {
    cards.push(
      el(
        'article.card.soon',
        { style: `--i:${cards.length}` },
        el(
          'div',
          {},
          el('div.soon-icon.px', { 'aria-hidden': 'true' }, '?'),
          el('h3', {}, 'Next game loading', el('span.soon-dots')),
          el('p', {}, 'Something new is being built. Check back soon.'),
          el('div.loadbar', { 'aria-hidden': 'true' }, el('i')),
        ),
      ),
    );
  }
  $('grid').replaceChildren(...cards);
  $('gameCount').textContent = pad(catalog.games.length);
  if (animate) fx.popIn(cards);
}

function renderHud() {
  const total = Object.values(live).reduce((n, L) => n + (L?.playing || 0), 0);
  const anyLive = catalog.games.some((g) => g.live);
  $('livePill').hidden = !anyLive;
  $('liveText').textContent = pad(total, 3);
  $('livePill')
    .querySelector('.dot')
    .classList.toggle('idle', total === 0);
}

function renderTicker() {
  const words = [
    ...catalog.games.map((g) => g.title.toUpperCase()),
    'NO INSTALLS',
    'NO ACCOUNTS',
    '100% FREE',
    'PLAY ANYWHERE',
  ];
  const run = () => words.map((w, i) => [el('span', { class: i % 2 ? 'solid' : '' }, w), el('em', {}, '✦')]);
  $('ticker').replaceChildren(el('div.ticker-run', {}, run()), el('div.ticker-run', {}, run()));
}

function renderCounters() {
  $('counters').replaceChildren(
    el(
      'div.counter',
      {},
      el('b', { 'data-count': catalog.games.length, 'data-pad': 2 }, '00'),
      el('span.px', {}, 'GAMES'),
    ),
    el('div.counter', {}, el('b', {}, '0'), el('span.px', {}, 'INSTALLS')),
    el('div.counter', {}, el('b', {}, '∞'), el('span.px', {}, 'FREE PLAYS')),
  );
}

function renderAll() {
  renderFeatured();
  renderRooms();
  renderChips();
  renderGrid();
  renderHud();
}

async function refreshLive() {
  if (document.hidden) return;
  try {
    const res = await fetch('/api/live', { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    const next = data.games || {};
    if (JSON.stringify(next) === JSON.stringify(live)) return; // nothing changed: leave the page alone
    live = next;
    renderFeatured();
    renderRooms();
    renderGrid();
    renderHud();
  } catch (err) {
    console.warn('live status unavailable', err);
  }
}

// ------------------------------------------------------------------ "add to home screen"
function shareIcon() {
  const ns = 'http://www.w3.org/2000/svg',
    svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'share-ico');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M12 3v12M7.5 7.5 12 3l4.5 4.5M6 11H5v10h14V11h-1');
  svg.append(path);
  return svg;
}
function setupInstall() {
  if (standalone) {
    document.body.classList.add('standalone');
    return;
  }
  const box = $('install'),
    again = $('installAgain');
  const ua = navigator.userAgent;
  const iOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let deferred = null;
  const show = () => {
    box.hidden = false;
    requestAnimationFrame(() => requestAnimationFrame(() => box.classList.add('show')));
  };
  const close = () => {
    box.classList.remove('show');
    localStorage.setItem('arcade.installDismissed', String(Date.now()));
    setTimeout(() => {
      box.hidden = true;
    }, 500);
  };
  const snoozed = Date.now() - +(localStorage.getItem('arcade.installDismissed') || 0) < 7 * 864e5;
  $('installClose').onclick = close;
  if (iOS) {
    $('installHow').replaceChildren(
      'Tap ',
      shareIcon(),
      ' Share, then ',
      el('b', {}, 'Add to Home Screen'),
      '. Games open fullscreen.',
    );
    again.hidden = false;
    again.onclick = show;
    if (!snoozed) setTimeout(show, 3500);
  } else {
    addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferred = e;
      $('installBtn').hidden = false;
      again.hidden = false;
      again.onclick = show;
      $('installHow').textContent = 'Games open fullscreen, no browser bars.';
      if (!snoozed) setTimeout(show, 2500);
    });
    $('installBtn').onclick = async () => {
      if (!deferred) return;
      deferred.prompt();
      await deferred.userChoice.catch(() => {});
      deferred = null;
      close();
    };
    addEventListener('appinstalled', () => {
      close();
      again.hidden = true;
    });
  }
}

async function start() {
  catalog = await (await fetch('/games.json', { cache: 'no-cache' })).json();
  const site = catalog.site || {};
  const title = site.title || 'ARCADE';
  $('siteTitle').textContent = title;
  $('introTitle').textContent = title;
  document.title = `${title} · free browser games`;
  $('tagline').textContent = site.tagline || '';
  $('footTag').textContent = site.tagline || '';
  renderTicker();
  renderCounters();
  renderAll();
  setupInstall();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  fx.init({ title });
  await refreshLive();
  setInterval(refreshLive, POLL_MS);
  document.addEventListener('visibilitychange', refreshLive);
}
start();
