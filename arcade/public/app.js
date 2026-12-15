// Builds the page from games.json and keeps the "live" numbers fresh from /api/live.
const $ = (id) => document.getElementById(id);
const POLL_MS = 20000;
const HERO_MS = 7000; // how long each game stays in the banner
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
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
// Opened from the home-screen icon? Then games load in /play (fullscreen inside the app):
// a link to another site would open in a browser sheet with a toolbar instead.
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const playUrl = (g) => (standalone ? `/play?g=${encodeURIComponent(g.id)}` : safeUrl(g.url));
const joinLink = (g, code) =>
  standalone ? `/play?g=${encodeURIComponent(g.id)}&room=${encodeURIComponent(code)}` : joinUrl(g, code);
const accent = (g) => (/^#[0-9a-f]{3,8}$/i.test(g.accent || '') ? g.accent : '#ffc83d');

function logoParts(g) {
  if (Array.isArray(g.logo) && g.logo.length === 2) return [g.logo[0], el('b', {}, g.logo[1])];
  return g.title;
}
function tags(g, max = 3) {
  return el(
    'div.meta',
    {},
    (g.tags || []).slice(0, max).map((t) => el('span.tag', {}, t)),
  );
}
function liveLine(g) {
  const L = live[g.id];
  if (!g.live) return null;
  if (!L) return el('p.live-note', {}, el('span.dot.idle'), 'Live status unavailable');
  if (L.playing > 0) return el('p.live-note', {}, el('span.dot'), `${plural(L.playing, 'player')} online now`);
  return el('p.live-note', {}, el('span.dot.idle'), 'Nobody online yet, start a match');
}

// ------------------------------------------------------------------ hero banner
// Each game gets a full-bleed background that slowly zooms; the banner moves on every HERO_MS,
// or straight away when you hover / focus / tap one of the tiles along its bottom edge.
const hero = { games: [], i: 0, timer: 0, paused: false };

function renderHero() {
  const featured = catalog.games.find((g) => g.featured);
  hero.games = [featured, ...catalog.games.filter((g) => g !== featured)].filter((g) => g?.images?.length);
  $('heroBg').replaceChildren(
    ...hero.games.map((g) => el('div.slide', {}, el('img', { src: g.images[0], alt: '', loading: 'eager' }))),
  );
  $('heroTiles').replaceChildren(
    ...hero.games.map((g, i) => {
      const b = el(
        'button.tile',
        { type: 'button', style: `--accent:${accent(g)}`, 'aria-label': `Show ${g.title}` },
        el('img', { src: g.images[1] || g.images[0], alt: '' }),
        el('span.tile-name', {}, g.title),
        el('span.tile-bar', { 'aria-hidden': 'true' }, el('i')),
      );
      const pick = () => showHero(i);
      b.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && pick());
      b.addEventListener('focus', pick);
      b.addEventListener('click', pick);
      return b;
    }),
  );
  const tiles = $('heroTiles');
  tiles.addEventListener('pointerenter', () => pauseHero(true));
  tiles.addEventListener('pointerleave', () => pauseHero(false));
  showHero(0);
}

function heroContent(g) {
  const L = live[g.id];
  const best = (L?.rooms || []).filter((r) => r.humans > 0).sort((a, b) => b.humans - a.humans)[0];
  return [
    el(
      'p.eyebrow',
      {},
      g.featured ? '★ Featured' : 'Now showing',
      isNew(g) ? el('span.new', {}, 'NEW') : null,
      g.players ? el('span.sep', {}, g.players) : null,
    ),
    el('h2.hero-title', {}, logoParts(g)),
    el('p.hero-desc', {}, g.description || g.pitch),
    el(
      'div.actions',
      {},
      el('a.btn.big', { href: playUrl(g) }, '▶  Play now'),
      best
        ? el('a.btn.ghost', { href: joinLink(g, best.code) }, `Join ${best.code} (${plural(best.humans, 'player')})`)
        : null,
    ),
    // games without live counts get an empty line in its place, so every game's text is the same height
    liveLine(g) || el('p.live-note', { 'aria-hidden': 'true' }, '\u00a0'),
  ].filter(Boolean);
}

function showHero(i, animate = true) {
  const g = hero.games[i];
  if (!g) return;
  const changed = i !== hero.i || animate === 'first';
  hero.i = i;
  $('hero').style.setProperty('--accent', accent(g));
  [...$('heroBg').children].forEach((s, k) => s.classList.toggle('on', k === i));
  [...$('heroTiles').children].forEach((t, k) => {
    t.classList.toggle('on', k === i);
    t.setAttribute('aria-pressed', String(k === i));
  });
  const box = $('heroContent');
  if (changed || !box.childElementCount) {
    box.classList.remove('enter');
    void box.offsetWidth; // restart the slide-in animation
    box.classList.add('enter');
  }
  box.replaceChildren(...heroContent(g));
  restartBar();
  schedule();
}
// the active tile's bar fills up while that game is showing
function restartBar() {
  const bar = $('heroTiles').querySelector('.tile.on .tile-bar i');
  if (!bar) return;
  bar.style.animation = 'none';
  void bar.offsetWidth;
  bar.style.animation = '';
}
function schedule() {
  clearTimeout(hero.timer);
  if (hero.paused || reduced || hero.games.length < 2) return;
  hero.timer = setTimeout(() => showHero((hero.i + 1) % hero.games.length), HERO_MS);
}
function pauseHero(p) {
  hero.paused = p;
  $('hero').classList.toggle('paused', p);
  if (!p) restartBar();
  schedule();
}

// ------------------------------------------------------------------ live rooms list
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
      .map(({ g, r }) =>
        el(
          'div.room',
          { style: `--accent:${accent(g)}` },
          el(
            'div',
            {},
            el('b', {}, `${g.title} · ${r.code}`),
            el(
              'span',
              {},
              [
                r.map,
                r.mode ? r.mode.toUpperCase() : '',
                plural(r.humans, 'player') + (r.bots ? ` + ${plural(r.bots, 'bot')}` : ''),
              ]
                .filter(Boolean)
                .join(' · '),
            ),
          ),
          el('a.btn.sm', { href: joinLink(g, r.code), 'aria-label': `Join ${g.title} room ${r.code}` }, 'Join'),
        ),
      ),
  );
}

// ------------------------------------------------------------------ game grid
function renderChips() {
  const all = ['All', ...new Set(catalog.games.flatMap((g) => g.tags || []))];
  $('chips').hidden = catalog.games.length < 6; // filters only help once there are plenty of games
  $('chips').replaceChildren(
    ...all.map((t) => {
      const b = el('button.chip', { type: 'button', 'aria-pressed': String(t === filter) }, t);
      b.onclick = () => {
        filter = t;
        renderChips();
        renderGrid();
      };
      return b;
    }),
  );
}

// Hover (or keyboard focus) on a card flips through its screenshots; leaving puts the first one back.
function slideshow(card, frame, ms = 1100) {
  const imgs = [...frame.querySelectorAll('img')];
  if (imgs.length < 2) return;
  let i = 0,
    timer = 0;
  const show = (n) => {
    imgs[i].classList.remove('on');
    i = n;
    imgs[i].classList.add('on');
  };
  const start = () => {
    if (timer || reduced) return;
    show((i + 1) % imgs.length);
    timer = setInterval(() => show((i + 1) % imgs.length), ms);
  };
  const stop = () => {
    clearInterval(timer);
    timer = 0;
    show(0);
  };
  card.addEventListener('pointerenter', start);
  card.addEventListener('pointerleave', stop);
  card.addEventListener('focusin', start);
  card.addEventListener('focusout', stop);
}

function renderGrid() {
  const games = catalog.games.filter((g) => filter === 'All' || (g.tags || []).includes(filter));
  const cards = games.map((g) => {
    const L = live[g.id];
    const card = el(
      'article.card',
      { style: `--accent:${accent(g)}` },
      el(
        'div.thumb',
        {},
        (g.images || [])
          .slice(0, 3)
          .map((src, i) => el('img', { src, alt: '', class: i ? '' : 'on', loading: i ? 'lazy' : 'eager' })),
        el('span.play-orb', { 'aria-hidden': 'true' }, '▶'),
        L && L.playing > 0 ? el('span.badge', {}, el('span.dot'), `${L.playing} playing`) : null,
        isNew(g) ? el('span.badge.new', {}, 'NEW') : null,
      ),
      el(
        'div.card-body',
        {},
        el('h3', {}, g.title),
        el('p', {}, g.pitch),
        el(
          'div.row',
          {},
          tags(g, 2),
          el('a.btn.sm.stretch', { href: playUrl(g), 'aria-label': `Play ${g.title}` }, 'Play'),
        ),
      ),
    );
    slideshow(card, card.querySelector('.thumb'));
    return card;
  });
  for (let i = 0; i < (filter === 'All' ? catalog.comingSoon || 0 : 0); i++) {
    cards.push(
      el(
        'article.card.soon',
        {},
        el('div.soon-icon', { 'aria-hidden': 'true' }, '?'),
        el('h3', {}, 'Next game coming soon'),
        el('p', {}, 'Something new is being built.'),
      ),
    );
  }
  cards.forEach((c, i) => c.style.setProperty('--d', `${i * 90}ms`));
  $('grid').replaceChildren(...cards);
  revealOnScroll(cards);
}

// cards rise into place the first time they scroll into view
const io =
  'IntersectionObserver' in window && !reduced
    ? new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (!e.isIntersecting) continue;
            e.target.classList.add('in');
            io.unobserve(e.target);
          }
        },
        { threshold: 0.15 },
      )
    : null;
let revealed = false;
function revealOnScroll(nodes) {
  if (!io || revealed) return nodes.forEach((n) => n.classList.add('in'));
  nodes.forEach((n) => {
    n.classList.add('pre');
    io.observe(n);
  });
  revealed = true; // later re-renders (live updates, filters) appear without replaying the entrance
}

function renderHud() {
  const total = Object.values(live).reduce((n, L) => n + (L?.playing || 0), 0);
  $('livePill').hidden = !catalog.games.some((g) => g.live);
  $('liveText').textContent = `${total} online`;
  $('livePill')
    .querySelector('.dot')
    .classList.toggle('idle', total === 0);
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
    // refresh the numbers without replaying the slide-in (that only runs when the game changes)
    $('heroContent').classList.remove('enter');
    $('heroContent').replaceChildren(...heroContent(hero.games[hero.i]));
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
  };
  const close = () => {
    box.hidden = true;
    localStorage.setItem('arcade.installDismissed', String(Date.now()));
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
  $('footTag').textContent = site.tagline || '';
  renderHero();
  renderRooms();
  renderChips();
  renderGrid();
  renderHud();
  setupInstall();
  // a screenshot that fails to load (flaky mobile connection) gets one more try before giving up
  addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (img.tagName !== 'IMG' || img.dataset.retried) return;
      img.dataset.retried = '1';
      setTimeout(() => (img.src = `${img.src.split('?')[0]}?retry=1`), 800);
    },
    true,
  );
  // the banner keeps still while the tab is in the background
  document.addEventListener('visibilitychange', () => (document.hidden ? clearTimeout(hero.timer) : schedule()));
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  await refreshLive();
  setInterval(refreshLive, POLL_MS);
  document.addEventListener('visibilitychange', refreshLive);
}
start();
