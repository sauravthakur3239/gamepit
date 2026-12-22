// Builds the page from games.json and keeps the "live" numbers fresh from /api/live.
const $ = (id) => document.getElementById(id);
const POLL_MS = 20000;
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
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const isNew = (g) => g.added && Date.now() - Date.parse(g.added) < 30 * 864e5;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// Every game opens through the unified full-bleed /play player on both desktop, mobile, and installed app.
const playUrl = (g) => `/play?g=${encodeURIComponent(g.id)}`;
const joinLink = (g, code) => `/play?g=${encodeURIComponent(g.id)}&room=${encodeURIComponent(code)}`;
const accent = (g) => (/^#[0-9a-f]{3,8}$/i.test(g.accent || '') ? g.accent : '#ffc83d');

function logoParts(g) {
  if (Array.isArray(g.logo) && g.logo.length === 2)
    return [g.logo[0], document.createElement('wbr'), el('b', {}, g.logo[1])];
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
// Each game gets a full-bleed background that slowly zooms. The active tile's bar fills up in CSS, and the
// banner moves on when it is full, so the bar and the change can never drift apart. It also changes straight
// away when you hover / focus / tap one of the tiles along its bottom edge.
// "holds" are the reasons to stay on the current game: the pointer or keyboard is on the banner, or it is out of view.
const hero = { games: [], i: -1, holds: new Set() };

// Open the connection to a game's server as soon as someone reaches for its Play button.
const warmed = new Set();
function warm(e) {
  const href = e.target.closest?.('a[href^="/play"]')?.href;
  if (!href) return;
  const g = catalog.games.find((x) => x.id === new URL(href).searchParams.get('g'));
  if (!g || warmed.has(g.id)) return;
  warmed.add(g.id);
  document.head.append(el('link', { rel: 'preconnect', href: new URL(safeUrl(g.url)).origin }));
}

function renderHero() {
  const featured = catalog.games.find((g) => g.featured);
  hero.games = [featured, ...catalog.games.filter((g) => g !== featured)].filter((g) => g?.images?.length);
  $('heroBg').replaceChildren(
    ...hero.games.map((g, i) =>
      el(
        'div.slide',
        {},
        el('img', {
          src: g.images[0],
          alt: '',
          loading: i === 0 ? 'eager' : 'lazy',
          decoding: 'async',
          fetchpriority: i === 0 ? 'high' : 'low',
        }),
      ),
    ),
  );
  $('heroTiles').replaceChildren(
    ...hero.games.map((g, i) => {
      const b = el(
        'button.tile',
        { type: 'button', 'data-id': g.id, style: `--accent:${accent(g)}`, 'aria-label': `Show ${g.title}` },
        el('img', { src: g.images[1] || g.images[0], alt: '', decoding: 'async' }),
        el('span.tile-live', { hidden: true }, el('span.dot'), el('span.cnt')),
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
  const heroEl = $('hero');
  // Never swap the game under someone's pointer or keyboard focus: they may be about to press Play.
  for (const box of [$('heroTiles'), $('heroContent')]) {
    box.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && holdHero('pointer', true));
    box.addEventListener('pointerleave', () => holdHero('pointer', false));
  }
  heroEl.addEventListener('focusin', (e) => holdHero('focus', e.target.matches(':focus-visible')));
  heroEl.addEventListener('focusout', (e) => heroEl.contains(e.relatedTarget) || holdHero('focus', false));
  $('heroTiles').addEventListener('animationend', (e) => {
    if (e.animationName === 'fill') showHero((hero.i + 1) % hero.games.length);
  });
  if ('IntersectionObserver' in window)
    new IntersectionObserver(([e]) => holdHero('offscreen', !e.isIntersecting)).observe(heroEl);
  // Swipe left/right across the banner on phones
  let swipeX = null;
  heroEl.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target.closest('a, button')) return;
      swipeX = e.clientX;
    },
    { passive: true },
  );
  heroEl.addEventListener(
    'pointerup',
    (e) => {
      if (swipeX === null) return;
      const dx = e.clientX - swipeX;
      swipeX = null;
      if (Math.abs(dx) < 50 || hero.games.length < 2) return;
      showHero((hero.i + (dx < 0 ? 1 : -1) + hero.games.length) % hero.games.length, true);
    },
    { passive: true },
  );
  heroEl.addEventListener('pointercancel', () => (swipeX = null));
  addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select') || hero.games.length < 2) return;
    if (e.key === 'ArrowRight') showHero((hero.i + 1) % hero.games.length, true);
    else if (e.key === 'ArrowLeft') showHero((hero.i - 1 + hero.games.length) % hero.games.length, true);
  });
  showHero(0);
}

function updateTileBadges() {
  for (const b of $('heroTiles').children) {
    const id = b.dataset.id;
    const n = live[id]?.playing || 0;
    const pill = b.querySelector('.tile-live');
    if (!pill) continue;
    pill.hidden = n <= 0;
    if (n > 0) pill.querySelector('.cnt').textContent = String(n);
  }
}

function heroContent(g) {
  const L = live[g.id];
  const best = (L?.rooms || []).filter((r) => r.humans > 0).sort((a, b) => b.humans - a.humans)[0];
  const idx = hero.games.indexOf(g) + 1;
  const nav =
    hero.games.length > 1
      ? el(
          'div.hero-nav',
          {},
          el('span', {}, `${String(idx).padStart(2, '0')} / ${String(hero.games.length).padStart(2, '0')}`),
          el('button', { type: 'button', 'data-k': 'prev', 'aria-label': 'Previous game' }, '‹'),
          el('button', { type: 'button', 'data-k': 'next', 'aria-label': 'Next game' }, '›'),
        )
      : null;
  if (nav) {
    const [prevBtn, nextBtn] = nav.querySelectorAll('button');
    prevBtn.onclick = () => showHero((hero.i - 1 + hero.games.length) % hero.games.length, true);
    nextBtn.onclick = () => showHero((hero.i + 1) % hero.games.length, true);
  }
  return [
    el(
      'div.hero-meta-row',
      {},
      el(
        'p.eyebrow',
        {},
        g.featured ? '★ Featured' : 'Now showing',
        isNew(g) ? el('span.new', {}, 'NEW') : null,
        g.players ? el('span.sep', {}, g.players) : null,
      ),
      nav,
    ),
    el('h2.hero-title', {}, logoParts(g)),
    el('p.hero-desc', {}, g.description || g.pitch),
    g.tags?.length
      ? el(
          'div.meta.hero-tags',
          {},
          g.tags.slice(0, 3).map((t) => el('span.tag', {}, t)),
        )
      : null,
    el(
      'div.actions',
      {},
      el('a.btn.big', { href: playUrl(g), 'data-k': 'play' }, '▶  Play now'),
      best
        ? el(
            'a.btn.ghost',
            { href: joinLink(g, best.code), 'data-k': 'join' },
            `Join ${best.code} (${plural(best.humans, 'player')})`,
          )
        : null,
    ),
    // games without live counts get an empty line in its place, so every game's text is the same height
    liveLine(g) || el('p.live-note', { 'aria-hidden': 'true' }, '\u00a0'),
  ].filter(Boolean);
}

// Redraws the banner text, keeping keyboard focus on the same control.
function fillHero(g) {
  const box = $('heroContent');
  const key = box.contains(document.activeElement) ? document.activeElement.dataset.k : '';
  box.replaceChildren(...heroContent(g));
  if (key) (box.querySelector(`[data-k="${key}"]`) || box.querySelector('a')).focus({ preventScroll: true });
}

function showHero(i, userNav = false) {
  const g = hero.games[i];
  if (!g) return;
  const changed = i !== hero.i;
  hero.i = i;
  const color = accent(g);
  document.documentElement.style.setProperty('--accent', color);
  $('hero').style.setProperty('--accent', color);
  [...$('heroBg').children].forEach((s, k) => s.classList.toggle('on', k === i));
  [...$('heroTiles').children].forEach((t, k) => {
    t.classList.toggle('on', k === i);
    t.setAttribute('aria-pressed', String(k === i));
  });
  // on phones the row of tiles scrolls sideways: keep the active one in sight without moving the page
  const row = $('heroTiles'),
    tile = row.children[i];
  if (row.scrollWidth > row.clientWidth)
    row.scrollTo({
      left: tile.offsetLeft - (row.clientWidth - tile.offsetWidth) / 2,
      behavior: reduced ? 'auto' : 'smooth',
    });
  const box = $('heroContent');
  box.setAttribute('aria-live', userNav ? 'polite' : 'off'); // read out only what someone asked for
  fillHero(g);
  if (changed) {
    box.classList.remove('enter');
    requestAnimationFrame(() => box.classList.add('enter'));
  }
}
function holdHero(why, on) {
  if (on) hero.holds.add(why);
  else hero.holds.delete(why);
  $('hero').classList.toggle('paused', hero.holds.size > 0);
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
  const dots = [...frame.querySelectorAll('.thumb-dots i')];
  if (imgs.length < 2) return;
  let i = 0,
    timer = 0;
  const show = (n) => {
    imgs[i].classList.remove('on');
    if (dots[i]) dots[i].classList.remove('on');
    i = n;
    imgs[i].classList.add('on');
    if (dots[i]) dots[i].classList.add('on');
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

const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
function attachTilt(card) {
  if (!finePointer || reduced) return;
  card.addEventListener('pointermove', (e) => {
    const r = card.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    card.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
    card.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
    card.style.setProperty('--rx', `${((0.5 - py) * 7).toFixed(2)}deg`);
    card.style.setProperty('--ry', `${((px - 0.5) * 7).toFixed(2)}deg`);
  });
  card.addEventListener('pointerleave', () => {
    card.style.removeProperty('--mx');
    card.style.removeProperty('--my');
    card.style.removeProperty('--rx');
    card.style.removeProperty('--ry');
  });
}

function renderGrid() {
  const games = catalog.games.filter((g) => filter === 'All' || (g.tags || []).includes(filter));
  const cards = games.map((g) => {
    const L = live[g.id];
    const imgs = (g.images || []).slice(0, 3);
    const card = el(
      'article.card',
      { 'data-id': g.id, style: `--accent:${accent(g)}` },
      el(
        'div.thumb',
        {},
        imgs.map((src, i) =>
          el('img', { src, alt: '', class: i ? '' : 'on', loading: i ? 'lazy' : 'eager', decoding: 'async' }),
        ),
        imgs.length > 1
          ? el(
              'span.thumb-dots',
              { 'aria-hidden': 'true' },
              imgs.map((_, i) => el(i === 0 ? 'i.on' : 'i')),
            )
          : null,
        el('span.play-orb', { 'aria-hidden': 'true' }, '▶'),
        L && L.playing > 0 ? el('span.badge.live-badge', {}, el('span.dot'), `${L.playing} playing`) : null,
        isNew(g) ? el('span.badge.new', {}, 'NEW') : null,
      ),
      el(
        'div.card-body',
        {},
        el('div.card-head', {}, el('h3', {}, g.title), g.players ? el('span.card-players', {}, g.players) : null),
        el('p', {}, g.pitch),
        el('div.row', {}, tags(g, 3), el('span.btn.sm', { 'aria-hidden': 'true' }, 'Play')),
      ),
      // covers the whole card, so a click anywhere on it starts the game
      el('a.card-link', { href: playUrl(g), 'aria-label': `Play ${g.title}` }),
    );
    slideshow(card, card.querySelector('.thumb'));
    attachTilt(card);
    return card;
  });
  for (let i = 0; i < (filter === 'All' ? catalog.comingSoon || 0 : 0); i++) {
    cards.push(
      el(
        'article.card.soon',
        {},
        el('div.soon-icon', { 'aria-hidden': 'true' }, '?'),
        el(
          'div.soon-copy',
          {},
          el('h3', {}, 'Next game coming soon'),
          el('p', {}, 'Something new is being built in the workshop.'),
        ),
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

function updateGridBadges() {
  for (const card of $('grid').children) {
    const id = card.dataset.id;
    if (!id) continue;
    const thumb = card.querySelector('.thumb');
    if (!thumb) continue;
    const n = live[id]?.playing || 0;
    let badge = thumb.querySelector('.badge.live-badge');
    if (n > 0) {
      if (!badge) {
        badge = el('span.badge.live-badge', {}, el('span.dot'), '');
        thumb.append(badge);
      }
      badge.lastChild.textContent = `${n} playing`;
    } else if (badge) {
      badge.remove();
    }
  }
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
    // refresh the numbers in place without tearing down active slideshows or replaying slide-ins
    if (hero.games[hero.i]) {
      $('heroContent').classList.remove('enter');
      fillHero(hero.games[hero.i]);
    }
    updateTileBadges();
    renderRooms();
    updateGridBadges();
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
    try {
      localStorage.setItem('arcade.installDismissed', String(Date.now()));
    } catch {
      /* storage unavailable (private mode) */
    }
  };
  let dismissedAt;
  try {
    dismissedAt = +(localStorage.getItem('arcade.installDismissed') || 0);
  } catch {
    dismissedAt = 0;
  }
  const snoozed = Date.now() - dismissedAt < 7 * 864e5;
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

function renderResume() {
  const pill = $('resumePill');
  if (!pill || !catalog?.games?.length) return;
  let recent = [];
  try {
    const parsed = JSON.parse(localStorage.getItem('arcade.recent') || '[]');
    if (Array.isArray(parsed)) recent = parsed;
  } catch {
    recent = [];
  }
  const g = recent.length ? catalog.games.find((x) => x.id === recent[0]) : null;
  if (!g) {
    pill.hidden = true;
    return;
  }
  pill.href = playUrl(g);
  pill.style.setProperty('--accent', accent(g));
  $('resumeText').textContent = `Resume ${g.title}`;
  pill.hidden = false;
}

async function start() {
  try {
    const res = await fetch('/games.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    catalog = await res.json();
    try {
      sessionStorage.setItem('arcade.catalog', JSON.stringify({ at: Date.now(), catalog }));
    } catch {
      /* sessionStorage unavailable */
    }
  } catch {
    try {
      const cached = JSON.parse(sessionStorage.getItem('arcade.catalog') || 'null');
      if (cached?.catalog && Array.isArray(cached.catalog.games)) catalog = cached.catalog;
    } catch {
      catalog = null;
    }
  }
  if (!catalog || !Array.isArray(catalog.games)) {
    const retry = el('button.btn.sm', { type: 'button' }, 'Retry');
    retry.onclick = () => location.reload();
    $('grid').replaceChildren(
      el(
        'article.card.soon',
        {},
        el('div.soon-icon', { 'aria-hidden': 'true' }, '!'),
        el(
          'div.soon-copy',
          {},
          el('h3', {}, 'Could not load the game list'),
          el('p', {}, 'Check your connection and try again.'),
        ),
        retry,
      ),
    );
    return;
  }
  const site = catalog.site || {};
  const title = site.title || 'ARCADE';
  $('siteTitle').textContent = title;
  $('introTitle').textContent = title;
  document.title = `${title} · free browser games`;
  $('footTag').textContent = site.tagline || '';
  for (const type of ['pointerover', 'pointerdown', 'focusin']) addEventListener(type, warm, { passive: true });
  renderResume();
  renderHero();
  renderRooms();
  renderChips();
  renderGrid();
  renderHud();
  setupInstall();
  addEventListener('pageshow', renderResume);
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
  document.addEventListener('visibilitychange', () => holdHero('hidden', document.hidden));
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  await refreshLive();
  setInterval(refreshLive, POLL_MS);
  document.addEventListener('visibilitychange', refreshLive);
}
start();
