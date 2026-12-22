import { fullscreen, safe, readSafeArea } from './compat.js'; // must stay first
import { load, save, loadJSON, session } from './store.js';
import { Input } from './input.js';
import { TouchControls } from './touch.js';
import { setupInstallTip } from './install.js';
import { controls, ASSIST, bindLabel, padFamily } from './controls.js';
import { setupControlsUI, openControls, closeControls, controlsOpen, controlsCapturing } from './controls-ui.js';
import { initAudio, play, setJet, setVolume, suspendAudio, resumeAudio, audio } from './audio.js';
import * as R from './render.js';
import { Tape, Replay } from './replay.js';
import { getMap, MAP_LIST } from '/shared/maps.js';
import { WEAPONS, GRENADES, NADE_TYPES, MELEE, STUN_MOVE, CAUSE_NAMES, projLife } from '/shared/weapons.js';
import { muzzle, angleDiff } from '/shared/weapons-util.js';
import { BUILD } from '/shared/version.js';
import {
  stepBody,
  newBody,
  stepBouncer,
  stepDisc,
  segTiles,
  segBox,
  solidPx,
  lineOfSight,
  PW,
  PH,
  FUEL_MAX,
  MAX_HP,
  TILE,
} from '/shared/physics.js';

const COLORS = [
  '#e74c3c',
  '#3498db',
  '#2ecc71',
  '#f1c40f',
  '#9b59b6',
  '#e67e22',
  '#1abc9c',
  '#ff6fb5',
  '#ecf0f1',
  '#95a5a6',
];
const TEAM_NAMES = ['Red', 'Blue'],
  TEAM_COL = ['#ff5a4e', '#4aa3ff'];
// HUD type and colour (flight-deck livery, matches style.css)
const FD = "'Big Shoulders Display', 'Barlow Semi Condensed', system-ui, sans-serif",
  FU = "'Barlow Semi Condensed', system-ui, sans-serif";
const HUD = {
  amber: '#ffb627',
  soft: '#ffd27a',
  thrust: '#ff6a1a',
  fuel: '#5fd0ff',
  red: '#ff4b3e',
  paint: '#eee8dc',
  muted: '#a3adba',
  dim: '#6f7a89',
  hp: (hp) => (hp > 50 ? '#5ee06a' : hp > 25 ? '#ffb627' : '#ff4b3e'),
};
// canvas text only uses a web font once it has loaded: ask for them up front
if (document.fonts)
  for (const f of [`900 20px ${FD}`, `600 14px ${FU}`, `700 14px ${FU}`]) document.fonts.load(f).catch(() => {});
// World pixels visible across the screen width. Smaller = more zoomed in (bigger characters).
const VIEW_W = 1150,
  SCOPE_W = 2100,
  STEP = 1 / 60,
  INTERP_MS = 100;
const $ = (id) => document.getElementById(id);

// =================================================================== SETTINGS
const settings = Object.assign(
  { shake: true, assist: true, stickFire: true, fps: false, quality: 'auto' },
  loadJSON('js_settings'),
);
const saveSettings = () => save('js_settings', JSON.stringify(settings));

// =================================================================== CANVAS + QUALITY
const canvas = $('game');
const ctx = canvas.getContext('2d', { alpha: false });
const input = new Input(canvas);
const touch = new TouchControls(input);
setupControlsUI(input);
// Locked mouse mode: Esc (or alt-tab) releases the mouse, so treat that like pressing Menu
input.onLockLost = () => {
  if (G && !G.paused && !G.chatOpen) setPaused(true);
};
setupInstallTip();
let dpr = 1,
  CW = 0,
  CH = 0;
// Auto quality: render resolution and particle budget adapt to frame time.
const quality = { res: 1, partMax: 550, lowSince: 0, highSince: 0 };
function resize() {
  const raw = window.devicePixelRatio || 1;
  const q = settings.quality;
  const base =
    q === 'high'
      ? Math.min(1.5, raw)
      : q === 'low'
        ? Math.min(0.85, raw)
        : q === 'saver'
          ? Math.min(1.0, raw)
          : Math.min(1.25, raw);
  dpr = Math.max(0.6, base * quality.res);
  const w = Math.floor(innerWidth * dpr),
    h = Math.floor(innerHeight * dpr);
  // iOS fires resize as its toolbars slide; re-assigning an unchanged size would still clear the canvas
  if (w !== canvas.width) canvas.width = w;
  if (h !== canvas.height) canvas.height = h;
  CW = w;
  CH = h;
  readSafeArea();
}
addEventListener('resize', resize);

function adaptQuality(frameMs) {
  const q = settings.quality;
  if (q === 'low' || q === 'saver') {
    if (quality.res !== 0.85 || quality.partMax !== 250) {
      quality.res = 0.85;
      quality.partMax = 250;
      resize();
    }
    return;
  }
  if (q === 'high') {
    if (quality.res !== 1 || quality.partMax !== 700) {
      quality.res = 1;
      quality.partMax = 700;
      resize();
    }
    return;
  }
  const now = performance.now();
  if (frameMs > 21) {
    quality.highSince = now;
    if (!quality.lowSince) quality.lowSince = now;
  } else if (frameMs < 13) quality.lowSince = 0;
  if (quality.lowSince && now - quality.lowSince > 1500 && quality.res > 0.6) {
    quality.res = Math.max(0.6, quality.res - 0.15);
    quality.partMax = Math.max(250, quality.partMax - 120);
    quality.lowSince = 0;
    resize();
  } else if (!quality.lowSince && frameMs < 11 && now - quality.highSince > 8000 && quality.res < 1) {
    quality.res = Math.min(1, quality.res + 0.1);
    quality.partMax = Math.min(550, quality.partMax + 100);
    quality.highSince = now;
    resize();
  }
}
adaptQuality(0);
if (CW === 0) resize();

// =================================================================== MENU
const prefs = {
  name: load('js_name') || 'Pilot' + Math.floor(Math.random() * 900 + 100),
  color: load('js_color') || COLORS[Math.floor(Math.random() * COLORS.length)],
};
$('name').value = prefs.name;
$('room').value = new URLSearchParams(location.search).get('room') || load('js_room') || '';
for (const m of MAP_LIST) $('map').add(new Option(m.name, m.id));
for (const id of ['map', 'mode', 'difficulty', 'bots', 'minutes', 'killLimit']) {
  const v = load('js_' + id);
  if (v !== null) $(id).value = v;
}
const showMapDesc = () => {
  const id = $('map').value;
  $('mapDesc').textContent = MAP_LIST.find((m) => m.id === id)?.desc || '';
  $('mapPreview').replaceChildren(R.mapThumb(getMap(id)));
};
$('map').onchange = showMapDesc;
showMapDesc();
$('mode').onchange = () => {
  if ($('mode').value === 'tdm' && +$('killLimit').value === 25) $('killLimit').value = 40;
  if ($('mode').value === 'ffa' && +$('killLimit').value === 40) $('killLimit').value = 25;
};
$('vol').value = audio.volume;
$('vol').oninput = (e) => setVolume(+e.target.value);
$('optQuality').value = settings.quality;
$('optQuality').onchange = (e) => {
  settings.quality = e.target.value;
  saveSettings();
  resize();
  adaptQuality(0);
};
$('optShake').checked = settings.shake;
$('optFps').checked = settings.fps;
$('optShake').onchange = (e) => {
  settings.shake = e.target.checked;
  saveSettings();
};
$('optFps').onchange = (e) => {
  settings.fps = e.target.checked;
  saveSettings();
};
function toggleFullscreen() {
  if (fullscreen.element()) fullscreen.exit().catch(() => {});
  else fullscreen.request().catch(() => {});
}
$('fsMenu').onclick = toggleFullscreen;
$('fsPause').onclick = toggleFullscreen;
// iPhones can't put a web page in fullscreen: hide the buttons instead of leaving dead ones
if (!fullscreen.supported) {
  $('fsMenu').classList.add('hidden');
  $('fsPause').classList.add('hidden');
}

function copyInvite(roomCode) {
  const code =
    (roomCode || $('room').value.trim() || 'MAIN')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 8) || 'MAIN';
  const url = `${location.origin}${location.pathname}?room=${code}`;
  // phones: open the native share sheet (WhatsApp, Messages, ...); elsewhere copy to the clipboard
  if (touch.active && navigator.share) {
    navigator.share({ title: 'JetStrike', text: `Join my JetStrike room ${code}!`, url }).catch(() => {});
    return;
  }
  const copied = navigator.clipboard?.writeText(url);
  if (!copied) {
    toast(`Share this link: ${url}`, 5000);
    return;
  }
  copied.then(
    () => toast(`Invite link copied: ${url}`, 2800, true),
    () => toast(`Share this link: ${url}`, 5000),
  );
}
$('copyInvite').onclick = () => copyInvite(G?.room);

function renderSwatches() {
  $('colors').innerHTML = '';
  for (const c of COLORS) {
    const d = document.createElement('button');
    d.className = 'sw' + (c === prefs.color ? ' on' : '');
    d.style.background = c;
    d.title = c;
    d.type = 'button';
    d.onclick = () => {
      prefs.color = c;
      renderSwatches();
    };
    $('colors').appendChild(d);
  }
}
renderSwatches();

async function refreshRooms() {
  if ($('menu').classList.contains('hidden') || document.hidden) return;
  try {
    const r = await (await fetch('/api/rooms')).json();
    $('rooms').innerHTML = r.rooms.length ? '<span class="lbl">Open rooms:</span>' : '';
    for (const rm of r.rooms) {
      const d = document.createElement('button');
      d.className = 'room';
      d.type = 'button';
      d.textContent = `${rm.code} · ${rm.map} · ${rm.mode === 'tdm' ? 'Teams' : 'FFA'} · ${rm.humans}👤 + ${rm.bots}🤖`;
      d.onclick = () => {
        $('room').value = rm.code;
        startGame();
      };
      $('rooms').appendChild(d);
    }
    const links = (r.lan || [])
      .map((ip) => `<code>${location.protocol}//${ip}${location.port ? ':' + location.port : ''}</code>`)
      .join(' ');
    $('share').innerHTML = links
      ? `<span>Friends on the same Wi-Fi/LAN open ${links} and enter the same room code.</span>`
      : '';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'mini';
    copyBtn.textContent = '🔗 Copy invite link';
    copyBtn.onclick = () => copyInvite();
    $('share').appendChild(copyBtn);
  } catch {
    /* offline */
  }
}
setInterval(refreshRooms, 10000);
refreshRooms();
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshRooms();
});

input.onPad = (id, on, wasInUse) => {
  $('padStatus').textContent = on ? `🎮 Controller connected: ${id.slice(0, 50)}` : '🎮 Controller disconnected.';
  $('padStatus').classList.toggle('on', on);
  // the controller someone was playing with died or unplugged: pause instead of leaving them standing there
  if (!on && wasInUse && G && G.joined && !G.paused) {
    setPaused(true);
    toast('Controller disconnected. Game paused.');
  }
};
$('play').onclick = () => startGame();
$('menu').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !['BUTTON', 'SUMMARY', 'SELECT'].includes(e.target.tagName)) startGame();
});
$('resume').onclick = () => setPaused(false);
for (const id of ['ctlMenu', 'ctlPause'])
  $(id).onclick = () =>
    openControls(null, () => {
      $(id).focus({ preventScroll: true });
      if (input.device === 'pad') $(id).classList.add('padfocus');
    });
$('leave').onclick = () => leaveGame();
input.menuOpen = true;

function toast(msg, ms = 3500, ok = false) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('ok', !!ok);
  t.classList.remove('hidden');
  clearTimeout(toast.h);
  toast.h = setTimeout(() => t.classList.add('hidden'), ms);
}

// --- gamepad navigation for whichever overlay is open
function overlayNav(root) {
  const nav = input.pollMenu();
  if (!Object.values(nav).some(Boolean)) return nav;
  const els = [...root.querySelectorAll('input, select, button, summary')].filter(
    (e) => e.offsetParent !== null && !e.disabled,
  );
  if (!els.length) return nav;
  let cur = els.indexOf(document.activeElement);
  const fresh = cur < 0;
  if (fresh) cur = Math.max(0, els.indexOf(root.querySelector('button.big')));
  const focus = (i) => {
    document.querySelectorAll('.padfocus').forEach((e) => e.classList.remove('padfocus'));
    const e = els[(i + els.length) % els.length];
    e.focus({ preventScroll: true });
    e.classList.add('padfocus');
    e.scrollIntoView({ block: 'nearest' });
  };
  if (fresh) {
    focus(cur);
    if (!nav.start) return nav;
  }
  const el = els[cur];
  if (nav.up) focus(cur - 1);
  else if (nav.down) focus(cur + 1);
  else if (nav.left || nav.right) {
    const d = nav.right ? 1 : -1;
    if (el.tagName === 'SELECT') {
      el.selectedIndex = (el.selectedIndex + d + el.options.length) % el.options.length;
      el.dispatchEvent(new Event('change'));
    } else if (el.type === 'number') {
      d > 0 ? el.stepUp() : el.stepDown();
    } else if (el.type === 'range') {
      el.value = +el.value + d * (+el.step || 1);
      el.dispatchEvent(new Event('input'));
    } else focus(cur + d);
  } else if (nav.confirm) {
    if (el.type === 'checkbox') {
      el.checked = !el.checked;
      el.dispatchEvent(new Event('change'));
    } else if (el.tagName === 'BUTTON' || el.tagName === 'SUMMARY') el.click();
    else focus(cur + 1);
  }
  return nav;
}

// =================================================================== GAME STATE
let G = null;

// rejoin: { room, rk, until, tries, wasPaused } when coming back after a dropped connection
function startGame(rejoin = null) {
  if (G) return;
  initAudio();
  resumeAudio();
  if (idle) {
    idle.world.dispose();
    idle = null;
  }
  let room;
  if (rejoin) room = rejoin.room;
  else {
    prefs.name = $('name').value.trim() || prefs.name;
    room =
      ($('room').value.trim() || 'MAIN')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 8) || 'MAIN';
    save('js_name', prefs.name);
    save('js_color', prefs.color);
    save('js_room', room);
    for (const id of ['map', 'mode', 'difficulty', 'bots', 'minutes', 'killLimit']) save('js_' + id, $(id).value);
  }
  G = {
    ws: null,
    outbox: [],
    rejoin,
    connectAt: performance.now(),
    rk: rejoin?.rk || null,
    id: null,
    map: null,
    world: null,
    mode: 'ffa',
    roster: new Map(),
    others: new Map(),
    projs: [],
    parts: [],
    beams: [],
    pickups: new Map(),
    corpses: [],
    dmgDirs: [],
    feed: [],
    chat: [],
    banners: [],
    timeLeft: 0,
    killLimit: 25,
    ts: [0, 0],
    state: 'playing',
    standings: null,
    endAt: 0,
    vote: null,
    myVote: null,
    cam: { x: 0, y: 0 },
    viewW: VIEW_W,
    shake: 0,
    kick: { x: 0, y: 0 },
    killMark: 0,
    ammoPop: 0,
    resultsAt: Infinity, // G.t when the results came up (after the final-kill replay)
    tape: new Tape(),
    final: null, // the deciding kill, waiting for its replay
    replay: null,
    runs: new Map(),
    firstKill: false,
    pointSaid: false,
    leadId: null,
    nemesis: null,
    hitMark: 0,
    hitHead: false,
    dmgFlash: 0,
    ping: 0,
    hazSurf: [],
    acc: 0,
    sendT: 0,
    lastPingAt: 0,
    lastBeepSec: -1,
    last: performance.now(),
    t: 0,
    paused: false,
    streak: 0,
    lastKillT: -9,
    room,
    joined: false,
    perf: { fps: 60, ms: 0, frames: 0, acc: 0 },
    me: Object.assign(newBody(0, 0), {
      alive: false,
      life: 0,
      hp: 100,
      hpTrail: 100,
      aim: 0,
      slots: [null, null],
      cur: 1,
      nades: { frag: 0, sticky: 0, emp: 0 },
      nadeSel: 'frag',
      reloadEnd: 0,
      nextFire: 0,
      lastFire: -9,
      burstLeft: 0,
      seq: 1,
      lastMelee: -9,
      meleeT: 0,
      recoil: 0,
      phase: 0,
      px: 0,
      py: 0,
      lastThrow: -9,
      lastSwap: -9,
      deathAt: 0,
      killer: null,
      fireBuf: 0,
      stunUntil: 0,
      wasGround: true,
      spawnT: -9,
      prot: false,
    }),
  };
  const g = G;
  const connect = () => {
    if (G !== g) return; // cancelled while waiting
    // room code in the URL lets Cloudflare route the socket to that room's Durable Object
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?room=${room}`);
    g.ws = ws;
    g.connectAt = performance.now();
    ws.onopen = () =>
      ws.send(
        JSON.stringify({
          t: 'join',
          name: prefs.name,
          color: prefs.color,
          room,
          map: $('map').value,
          bots: +$('bots').value,
          minutes: +$('minutes').value,
          killLimit: +$('killLimit').value,
          mode: $('mode').value,
          difficulty: $('difficulty').value,
          rk: g.rk || undefined,
        }),
      );
    ws.onmessage = (e) => {
      if (G !== g) return;
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      onMessage(m);
    };
    ws.onclose = () => onSocketClose(g, ws);
  };
  if (rejoin) setTimeout(connect, Math.min(2500, 300 * rejoin.tries));
  else connect();
  if (rejoin?.wasPaused) setPaused(true);
  $('menu').classList.add('hidden');
  document.body.classList.add('ingame');
  // phones: go fullscreen and lock landscape (must happen inside the PLAY tap; silently skipped where unsupported, e.g. iPhone Safari)
  if (!rejoin && touch.active && fullscreen.supported && !fullscreen.element()) {
    fullscreen
      .request()
      .then(() => screen.orientation?.lock?.('landscape')?.catch(() => {}))
      .catch(() => {});
  }
  input.menuOpen = false;
  input.reset();
  input.syncPad();
  document.querySelectorAll('.padfocus').forEach((e) => e.classList.remove('padfocus'));
  document.activeElement?.blur?.();
}

// The socket closed without us leaving: a phone switching networks, a server update...
// Come back as the same player (the server keeps the slot and score for ~20 s).
function onSocketClose(g, ws) {
  if (G !== g || g.ws !== ws) return;
  if (g.kicked) {
    leaveGame();
    toast(g.kicked, 6000);
    return;
  }
  const now = performance.now(),
    until = g.rejoin?.until ?? now + 20000;
  if ((g.joined || g.rejoin) && g.rk && now < until) {
    const rj = { room: g.room, rk: g.rk, until, tries: (g.rejoin?.tries || 0) + 1, wasPaused: g.paused };
    g.world?.dispose?.();
    setJet(false);
    showVoteBar(false);
    if (g.chatOpen) closeChat();
    G = null;
    startGame(rj);
    return;
  }
  const what = g.rejoin
    ? 'Could not reconnect to the server.'
    : g.joined
      ? 'Disconnected from the server.'
      : 'Could not connect to the server.';
  leaveGame();
  toast(what);
}

function leaveGame() {
  if (!G) return;
  const ws = G.ws;
  G.world?.dispose?.();
  G = null;
  setJet(false);
  suspendAudio();
  document.body.classList.remove('ingame');
  touch.setVisible(false);
  // say goodbye first, so the server frees the slot now instead of holding it for a reconnect
  try {
    if (ws.readyState === 1) ws.send('{"t":"leave"}');
  } catch {
    /* socket already closed */
  }
  try {
    ws.close();
  } catch {
    /* socket already closed */
  }
  setPaused(false);
  showVoteBar(false);
  $('menu').classList.remove('hidden');
  input.menuOpen = true;
  input.reset();
  input.syncPad();
  $('chatbox').classList.add('hidden');
  input.typing = false;
  refreshRooms();
}

// gamepad navigation on the Controls screen (paused while it waits for a button to rebind)
function controlsNav() {
  if (controlsCapturing()) return;
  const nav = overlayNav($('controls'));
  if (nav.back || nav.start) closeControls();
}

function setPaused(p) {
  if (G) G.paused = p;
  input.menuOpen = !!p || !G;
  input.syncPad();
  $('pause').classList.toggle('hidden', !p);
  document.querySelectorAll('.padfocus').forEach((e) => e.classList.remove('padfocus'));
  if (p) {
    $('resume').focus();
    if (input.device === 'pad') $('resume').classList.add('padfocus');
  } else {
    document.activeElement?.blur?.();
    // Resume was clicked: grab the mouse again right away in Locked mode
    if (G?.state === 'playing' && input.device === 'kbm' && controls.feel.mouseMode === 'locked') {
      input.setLockWanted(true);
      input.requestLock();
    }
  }
  if (G) {
    $('pauseRoom').textContent =
      `Room ${G.room} · ${G.mode === 'tdm' ? 'Team Deathmatch' : 'Free-for-all'} · ${G.map?.name ?? ''}. Friends join with this room code.`;
    showVoteBar(!p && resultsUp() && !!G.vote);
  }
}

const mapPics = new Map(); // drawn once per map, then moved into each rebuilt vote card
function mapPicture(id) {
  let c = mapPics.get(id);
  if (!c) {
    c = R.mapThumb(getMap(id));
    c.className = 'vc-map';
    mapPics.set(id, c);
  }
  return c;
}
function showVoteBar(on) {
  $('voteBar').classList.toggle('hidden', !on);
  document.body.classList.toggle('show-cursor', !!on);
  if (on) renderVoteBar();
}

function castVote(mapId) {
  if (!G || !resultsUp() || !G.vote || !G.vote.opts.includes(mapId)) return;
  if (G.myVote === mapId) return;
  G.myVote = mapId;
  send({ t: 'vote', map: mapId });
  play('beep');
  renderVoteBar();
}

function renderVoteBar() {
  if (!G || !G.vote) return;
  const { opts, counts, current } = G.vote;
  const total = counts.reduce((a, b) => a + b, 0);
  const wrap = $('voteCards');
  // rebuilt on every vote: remember which card a controller/keyboard had focused
  const focusIdx = [...wrap.children].indexOf(document.activeElement);
  const hadPad = focusIdx >= 0 && wrap.children[focusIdx].classList.contains('padfocus');
  wrap.innerHTML = '';
  opts.forEach((id, idx) => {
    const meta = MAP_LIST.find((m) => m.id === id) || { id, name: id, desc: '' };
    const cnt = counts[idx] || 0;
    const pct = total > 0 ? Math.round((cnt / total) * 100) : 0;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vote-card' + (G.myVote === id ? ' voted' : '');
    btn.onclick = () => castVote(id);
    btn.innerHTML = `
      <div class="vc-top">
        <span class="vc-title">${meta.name}</span>
        <span class="vc-badges">${id === current ? '<span class="vc-cur">CURRENT</span>' : ''}<span class="vc-key">${idx + 1}</span></span>
      </div>
      <div class="vc-desc">${meta.desc}</div>
      <div class="vc-foot"><span>${cnt} ${cnt === 1 ? 'vote' : 'votes'}</span><span>${total > 0 ? pct + '%' : ''}</span></div>
      <div class="vc-prog" style="width:${pct}%"></div>
    `;
    btn.prepend(mapPicture(id));
    wrap.appendChild(btn);
  });
  const again = wrap.children[focusIdx];
  if (again) {
    again.focus({ preventScroll: true });
    if (hadPad) again.classList.add('padfocus');
  }
}

function loadMap(id) {
  G.world?.dispose?.();
  G.map = getMap(id);
  G.theme = G.map.theme;
  G.world = new R.WorldRenderer(G.map);
  G.minimap = G.world.minimap();
  G.hazSurf = [];
  for (let i = G.map.w; i < G.map.tiles.length; i++)
    if (G.map.tiles[i] === 3 && G.map.tiles[i - G.map.w] !== 3) G.hazSurf.push(i);
  G.cam.x = G.map.pw / 2;
  G.cam.y = G.map.ph / 2;
}

function send(obj) {
  if (G && G.ws && G.ws.readyState === 1) G.ws.send(JSON.stringify(obj));
}
// Gameplay actions (shots, throws, melee, reload, swap, pickup) wait for the next position update
// (at most 1/30 s) and go out inside it, in order, each tagged with how long ago it happened.
function act(obj) {
  if (G && G.outbox.length < 24) G.outbox.push({ ...obj, at: performance.now() });
}

// =================================================================== NETWORK
function onMessage(m) {
  if (!G) return;
  switch (m.t) {
    case 'welcome': {
      // this tab is from an older deploy than the server: reload once to get matching code
      if (m.v && m.v !== BUILD && session.get('js_reloadFor') !== m.v) {
        session.set('js_reloadFor', m.v);
        location.reload();
        return;
      }
      if (G.rejoin) {
        toast('Reconnected.', 2000, true);
        G.rejoin = null;
      }
      G.id = m.id;
      G.joined = true;
      G.mode = m.mode;
      G.rk = m.rk || G.rk;
      input.reset();
      loadMap(m.map);
      G.timeLeft = m.timeLeft;
      G.killLimit = m.killLimit;
      G.state = m.state;
      G.room = m.room;
      G.ts = m.ts || [0, 0];
      setRoster(m.players);
      G.firstKill = m.players.some((p) => p.kills > 0);
      G.leadId = leader();
      for (const pk of m.pickups) G.pickups.set(pk.id, pk);
      if (m.state === 'ended') {
        G.standings = m.standings || null;
        G.winTeam = m.winTeam ?? -1;
        G.resultsAt = G.t - 1;
        G.endAt = G.t + (m.next ?? 0);
        if (m.vote) {
          G.vote = m.vote;
          showVoteBar(!G.paused);
        }
      }
      // an extra history entry, so Android's Back gesture pauses instead of leaving the match
      if (history.state?.jetstrike) history.replaceState({ jetstrike: 1 }, '', `?room=${m.room}`);
      else {
        history.replaceState(null, '', `?room=${m.room}`);
        history.pushState({ jetstrike: 1 }, '', `?room=${m.room}`);
      }
      break;
    }
    case 'pong':
      G.ping = Math.round(performance.now() - m.c);
      break;
    case 'kick':
      G.kicked = m.m || 'You were removed from the room.';
      break;
    case 'inv': {
      const me = G.me;
      me.slots = m.slots;
      me.cur = m.cur;
      me.nades = m.n;
      me.reloadEnd = 0;
      me.burstLeft = 0;
      if (!me.nades[me.nadeSel]) me.nadeSel = NADE_TYPES.find((t) => me.nades[t] > 0) || me.nadeSel;
      break;
    }
    case 'nade+':
      G.me.nades = m.all;
      floatText(G.me.x, G.me.y - 50, `+1 ${GRENADES[m.n].name}`, GRENADES[m.n].light, 13);
      break;
    case 'imp':
      G.me.vx += m.vx;
      G.me.vy += m.vy;
      break;
    case 'stun':
      G.me.stunUntil = G.t + m.d;
      banner('JETPACK JAMMED', '#5fd0ff', 1.2, 'small');
      input.rumble(0.3, 0.8, 300);
      break;
    case 'full':
      toast('That room is full, or the server is busy.');
      leaveGame();
      break;
    case 'ev':
      for (const e of m.e) {
        try {
          onEvent(e);
        } catch (err) {
          console.error('event', e?.t, err);
        }
      }
      break; // one bad event must not drop the rest
  }
}

function setRoster(list) {
  G.roster = new Map(list.map((p) => [p.id, p]));
  for (const id of G.others.keys()) if (!G.roster.has(id)) G.others.delete(id);
}
const nameOf = (id) => G.roster.get(id)?.name ?? '???';
const colorOf = (id) => G.roster.get(id)?.color ?? '#aaa';
const teamOf = (id) => G.roster.get(id)?.team ?? -1;
const isMate = (id) => G.mode === 'tdm' && id !== G.id && teamOf(id) === teamOf(G.id);
const isEnemyId = (id) => id !== G.id && !isMate(id);
function isEnemyOf(ownerId, id) {
  return G.mode !== 'tdm' || teamOf(ownerId) !== teamOf(id);
}
// offset from the listener: the player, or the camera while the final kill is replayed
function rel(x, y) {
  const ear = G.replay ? G.cam : G.me;
  return [x - ear.x, y - ear.y];
}
function sfx(name, x, y) {
  play(name, ...rel(x, y));
}
// effects also go on the tape, so the final-kill replay can run them again
function tapeFx(fn, ...args) {
  G.tape.fx.push({ t: G.t, fn, args });
}
function fx(fn, ...args) {
  fn(...args);
  tapeFx(fn, ...args);
}
function bodyPos(id) {
  if (id === G.id) return G.me.alive ? G.me : null;
  const o = G.others.get(id);
  return o && o.alive ? o : null;
}

function onEvent(e) {
  const me = G.me,
    now = performance.now();
  switch (e.t) {
    case 's': {
      G.timeLeft = e.tl;
      for (const a of e.ps) {
        const [id, x, y, vx, vy, aim, fl, hp, w, mag, res, nd, ja] = a;
        if (id === G.id) {
          me.hp = hp;
          me.prot = !!(fl & 4);
          const slot = me.slots[me.cur];
          if (slot && slot.id === w && G.t - me.lastFire > 0.7 && !me.reloadEnd && G.t - me.lastSwap > 0.7) {
            slot.mag = mag;
            slot.reserve = res;
          }
          if (G.t - me.lastThrow > 0.7 && Array.isArray(nd)) {
            me.nades.frag = nd[0];
            me.nades.sticky = nd[1];
            me.nades.emp = nd[2];
          }
          continue;
        }
        let o = G.others.get(id);
        if (!o) {
          o = {
            id,
            buf: [],
            phase: 0,
            meleeT: 0,
            recoil: 0,
            flash: 0,
            x,
            y,
            aim,
            vx: 0,
            vy: 0,
            onGround: true,
            wasGround: true,
            landV: 0,
          };
          G.others.set(id, o);
        }
        o.buf.push({
          t: now,
          x,
          y,
          vx,
          vy,
          aim,
          alive: !!(fl & 1),
          jet: !!(fl & 2),
          prot: !!(fl & 4),
          reloading: !!(fl & 8),
          ground: !!(fl & 16),
          stun: !!(fl & 32),
          hp,
          w,
          ja: Number.isFinite(ja) ? ja : -Math.PI / 2,
        });
        if (o.buf.length > 24) o.buf.shift();
      }
      break;
    }
    case 'f': {
      if (e.o === G.id) break;
      const W = WEAPONS[e.w];
      for (const a of e.as) spawnProj(e.w, e.x, e.y, a, e.o, e.o + ':' + e.s, e.vx || 0, e.vy || 0);
      fx(muzzleFx, e.x, e.y, e.as[0], e.w);
      const o = G.others.get(e.o);
      if (o) o.recoil = 4;
      if (W.kind !== 'flame' || Math.random() < 0.2) fx(sfx, W.snd, e.x, e.y);
      break;
    }
    case 'rail':
      if (e.o === G.id) break;
      fx(railFx, e.x0, e.y0, e.x1, e.y1);
      fx(sfx, 'rail', e.x0, e.y0);
      break;
    case 'g':
      if (e.o === G.id) break;
      G.projs.push({
        type: 'grenade',
        nade: e.n || 'frag',
        key: e.o + ':' + e.s,
        x: e.x,
        y: e.y,
        vx: e.vx,
        vy: e.vy,
        life: GRENADES[e.n || 'frag'].fuse + 0.5,
        owner: e.o,
      });
      play('throw', ...rel(e.x, e.y));
      break;
    case 'stick': {
      const b = G.projs.find((p) => p.key === e.k);
      if (!b) break;
      if (e.id) {
        b.stickTo = e.id;
        b.sx = e.x;
        b.sy = e.y;
      } else {
        b.x = e.x;
        b.y = e.y;
        b.stuck = true;
      }
      b.vx = b.vy = 0;
      play('bounce', ...rel(b.x, b.y));
      if (e.id === G.id) banner('STICKY ON YOU!', '#ffd23f', 1.4, 'mid');
      break;
    }
    case 'm': {
      if (e.o === G.id) break;
      const o = G.others.get(e.o);
      if (o) o.meleeT = 0.25;
      if (o) fx(sfx, 'melee', o.x, o.y);
      break;
    }
    case 'rm': {
      const i = G.projs.findIndex((p) => p.key === e.k);
      if (i >= 0) G.projs.splice(i, 1);
      break;
    }
    case 'boom': {
      const i = G.projs.findIndex((p) => p.key === e.k);
      if (i >= 0) G.projs.splice(i, 1);
      fx(e.w === 'emp' ? empFx : e.w === 'plasma' ? plasmaFx : explosionFx, e.x, e.y, e.r);
      break;
    }
    case 'hit': {
      fx(blood, e.x, e.y, Math.min(14, 4 + e.d / 6));
      const tgt = e.id === G.id ? null : G.others.get(e.id);
      if (tgt) tgt.flash = 0.08;
      if (e.by === G.id && e.id !== G.id) {
        G.hitMark = 0.18;
        G.hitHead = !!e.h;
        play(e.h ? 'head' : 'hitmark');
        floatText(e.x, e.y - 20, (e.h ? '✦' : '') + e.d, e.h ? '#ffd23f' : '#fff', e.h ? 18 : 14);
      }
      if (e.id === G.id) {
        me.hp = e.hp;
        G.dmgFlash = Math.min(1, G.dmgFlash + e.d / 60);
        addShake(4 + e.d / 10);
        play('hurt');
        input.rumble(0.5, 0.3, 120);
        const src = e.by && e.by !== G.id ? bodyPos(e.by) : null;
        if (src) {
          addKick(Math.atan2(me.y - src.y, me.x - src.x), 3 + e.d / 8);
          G.dmgDirs.push({ a: Math.atan2(src.y - me.y, src.x - me.x), t: G.t });
          if (G.dmgDirs.length > 6) G.dmgDirs.shift();
        }
      } else fx(sfx, 'hit', e.x, e.y);
      break;
    }
    case 'heal':
      if (e.id === G.id) {
        me.hp = e.hp;
        me.hpTrail = Math.max(me.hpTrail, e.hp);
        play('heal');
        floatText(me.x, me.y - 40, '+HP', '#5ee06a', 16);
      }
      break;
    case 'got':
      if (e.id === G.id) {
        play('pickup');
        banner(`Picked up ${WEAPONS[e.w].name}`, '#ffd166', 1.4, 'small');
      }
      break;
    case 'kill':
      onKill(e);
      break;
    case 'spawn': {
      if (e.id === G.id) {
        Object.assign(me, {
          x: e.x,
          y: e.y,
          px: e.x,
          py: e.y,
          vx: 0,
          vy: 0,
          fuel: FUEL_MAX,
          alive: true,
          life: e.life,
          hp: MAX_HP,
          hpTrail: MAX_HP,
          reloadEnd: 0,
          spawnT: G.t,
          stunUntil: 0,
          burstLeft: 0,
          prot: true,
        });
        G.cam.x = e.x;
        G.cam.y = e.y;
        play('spawn');
        part({ type: 'beam', x: e.x, y: e.y, life: 0.55, size: 46, color: '#8fd8ff' });
        for (let i = 0; i < 14; i++) {
          const a = Math.random() * Math.PI * 2;
          part({
            type: 'glow',
            x: e.x + Math.cos(a) * 20,
            y: e.y + Math.sin(a) * 28,
            vx: -Math.cos(a) * 60,
            vy: -Math.sin(a) * 60,
            life: 0.5,
            size: 10,
            color: '#8fd8ff',
          });
        }
      } else {
        const o = G.others.get(e.id);
        if (o) o.buf.length = 0;
      }
      break;
    }
    case 'gone': {
      const o = G.others.get(e.id);
      if (o) {
        o.buf.length = 0;
        o.alive = false;
      }
      break;
    }
    case 'pk':
      G.pickups.set(e.pk.id, e.pk);
      break;
    case 'pkdel':
      G.pickups.delete(e.id);
      break;
    case 'roster':
      setRoster(e.players);
      if (e.ts) G.ts = e.ts;
      break;
    case 'chat':
      G.chat.push({
        id: e.id,
        m: e.m,
        t: G.t,
        name: e.id ? nameOf(e.id) : '',
        color: e.id ? colorOf(e.id) : '#ffd166',
      });
      if (G.chat.length > 7) G.chat.shift();
      if (e.id) play('beep');
      break;
    case 'end':
      G.state = 'ended';
      G.resultsAt = Infinity;
      G.standings = e.standings;
      G.endAt = G.t + e.next;
      G.ts = e.ts || G.ts;
      G.winTeam = e.winTeam;
      G.projs.length = 0;
      G.myVote = null;
      if (e.vote) G.vote = e.vote;
      // let the last hit land, show it again, then the results
      if (e.fk && G.tape.covers(G.t) && !calmMotion.matches && !document.hidden && !G.paused)
        G.final = { ...e.fk, t: G.t, at: G.t + 0.65 };
      else showResults();
      break;
    case 'vote':
      G.vote = { opts: e.opts, counts: e.counts, current: e.current };
      if (resultsUp() && !G.paused) renderVoteBar();
      break;
    case 'start':
      G.state = 'playing';
      G.standings = null;
      G.timeLeft = e.timeLeft;
      G.ts = [0, 0];
      G.vote = null;
      G.myVote = null;
      G.final = G.replay = null;
      G.resultsAt = Infinity;
      G.tape.clear();
      G.runs.clear();
      G.firstKill = G.pointSaid = false;
      G.leadId = G.nemesis = null;
      G.streak = 0;
      G.lastKillT = -9;
      G.hitMark = 0;
      G.killMark = 0;
      G.lastBeepSec = -1;
      G.feed.length = 0;
      G.dmgDirs.length = 0;
      G.projs.length = 0;
      G.beams.length = 0;
      showVoteBar(false);
      if (e.map && e.map !== G.map?.id) {
        loadMap(e.map);
        G.parts.length = 0;
        banner(G.map.name.toUpperCase(), '#ffd166', 2.2, 'mid');
      }
      G.pickups = new Map(e.pickups.map((p) => [p.id, p]));
      me.alive = false;
      me.deathAt = 0;
      me.killer = null;
      G.corpses.length = 0;
      if (G.world?.decals) G.world.decals.length = 0;
      banner('FIGHT!', '#ffb03a', 1.6, 'big');
      break;
  }
}

function onKill(e) {
  const me = G.me,
    scored = !!e.k && e.k !== e.v,
    mine = scored && e.k === G.id,
    k = G.roster.get(e.k),
    v = G.roster.get(e.v);
  if (k) k.kills = e.kk;
  if (v) {
    v.deaths = e.vd;
    v.kills = e.vk;
  }
  if (e.ts) G.ts = e.ts;
  G.feed.push({ k: e.k, v: e.v, w: e.w, h: e.h, t: G.t });
  if (G.feed.length > 6) G.feed.shift();
  // kills since each player last died, for the callouts
  const ended = G.runs.get(e.v) || 0;
  G.runs.set(e.v, 0);
  if (scored) G.runs.set(e.k, (G.runs.get(e.k) || 0) + 1);
  const revenge = mine && G.nemesis === e.v;
  if (revenge) G.nemesis = null;

  const vb = e.v === G.id ? (me.alive ? me : null) : G.others.get(e.v);
  if (vb) fx(deathFx, vb.x, vb.y, vb.vx, vb.vy, vb.aim, colorOf(e.v));
  if (e.v === G.id) {
    const ko = scored ? G.others.get(e.k) : null;
    if (vb) tapeFx(sfx, 'die', vb.x, vb.y);
    me.alive = false;
    me.deathAt = G.t;
    me.killer = e.k;
    me.killW = e.w;
    me.killH = !!e.h;
    me.killerHp = ko?.alive ? (ko.buf[ko.buf.length - 1]?.hp ?? ko.hp) : 0;
    me.reloadEnd = 0;
    me.burstLeft = 0;
    me.stunUntil = 0;
    G.streak = 0;
    if (scored) G.nemesis = e.k;
    play('die');
    input.rumble(1, 0.6, 400);
    setJet(false);
  } else if (vb) {
    fx(sfx, 'die', vb.x, vb.y);
    vb.alive = false;
    vb.buf.length = 0;
  }
  if (mine) {
    G.streak = G.t - G.lastKillT < 4.5 ? G.streak + 1 : 1;
    G.lastKillT = G.t;
    const words = ['', '', 'DOUBLE KILL', 'TRIPLE KILL', 'MULTI KILL', 'RAMPAGE', 'UNSTOPPABLE'];
    G.killMark = 0.4;
    if (vb) {
      part({ type: 'ring', x: vb.x, y: vb.y - 20, life: 0.4, size: 70, color: e.h ? '#ffd23f' : HUD.amber });
      part({ type: 'glow', x: vb.x, y: vb.y - 20, life: 0.25, size: 80, color: colorOf(e.v) });
    }
    banner(`${e.h ? 'Headshot! ' : ''}Eliminated ${nameOf(e.v)}`, e.h ? '#ffd23f' : '#ff6b5b', 2);
    if (G.streak >= 2) banner(words[Math.min(G.streak, 6)], '#ffb03a', 2.2, 'big');
    play('kill');
  }
  callout(e, scored, mine, revenge, ended);
}

// The player or team in front, or null while it's level
function leader() {
  if (G.mode === 'tdm') return G.ts[0] === G.ts[1] ? null : G.ts[0] > G.ts[1] ? 0 : 1;
  let best = null,
    top = 0;
  for (const p of G.roster.values()) {
    if (p.kills > top) {
      top = p.kills;
      best = p.id;
    } else if (p.kills === top) best = null;
  }
  return best;
}
// One extra line per kill at most: what it meant for the match, most important first
function callout(e, scored, mine, revenge, ended) {
  const tdm = G.mode === 'tdm',
    us = tdm ? teamOf(G.id) : G.id,
    was = G.leadId,
    now = leader(),
    first = scored && !G.firstKill;
  if (scored) G.firstKill = true;
  if (now !== null) G.leadId = now;
  const top = tdm ? Math.max(...G.ts) : Math.max(0, ...[...G.roster.values()].map((p) => p.kills));
  const point = !G.pointSaid && top === G.killLimit - 1 && now !== null;
  if (point) G.pointSaid = true;
  const who = now === null ? '' : tdm ? `${TEAM_NAMES[now]} team` : nameOf(now);
  const say = (text, color, snd) => {
    banner(text, color, 2.2, 'small');
    if (snd) play(snd);
  };
  if (point)
    say(now === us ? 'Match point, one more to win' : `Match point for ${who}`, now === us ? '#ffd23f' : '#ff6b5b', 'lead'); // prettier-ignore
  else if (first) say(mine ? 'First blood' : `First blood to ${nameOf(e.k)}`, mine ? '#ffd23f' : HUD.soft, 'lead');
  else if (now !== null && now !== was && now === us)
    say(tdm ? 'Your team takes the lead' : 'You take the lead', '#ffd23f', 'lead'); // prettier-ignore
  else if (now !== null && now !== was && was === us) say(`${who} takes the lead`, '#ff6b5b', 'leadLost');
  else if (revenge) say('Revenge', HUD.soft);
  else if (mine && ended >= 4) say(`Ended a run of ${ended}`, HUD.soft);
  else if (mine && G.runs.get(G.id) % 5 === 0) say(`${G.runs.get(G.id)} kills without dying`, '#ffd23f', 'lead');
}

// =================================================================== FINAL KILL AND RESULTS
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
const resultsUp = () => G.state === 'ended' && G.t >= G.resultsAt;
function showResults() {
  G.final = G.replay = null;
  G.resultsAt = G.t;
  showVoteBar(!G.paused && !!G.vote);
  const won = G.mode === 'tdm' ? G.winTeam === teamOf(G.id) : G.standings?.[0]?.id === G.id;
  play(won ? 'win' : 'matchEnd');
}
function startReplay() {
  G.replay = new Replay(G.tape, G.final);
  G.final = null;
  // the clip brings its own effects
  G.parts.length = G.beams.length = G.corpses.length = G.banners.length = 0;
  G.shake = G.kick.x = G.kick.y = 0;
  aimReplay(1);
  play('replay');
}
// moves the clip on by real time dt; returns the (slowed) match time that passed
function stepReplay(dt) {
  const r = G.replay,
    wasSlow = r.slow,
    d = r.step(dt);
  for (const e of r.due()) e.fn(...e.args);
  if (r.slow && !wasSlow) play('slowmo');
  if (!r.killed && r.t >= r.kill.t) {
    r.killed = true;
    addShake(9);
    play('kill');
    if (r.pos.v) part({ type: 'ring', x: r.pos.v.x, y: r.pos.v.y - 10, life: 0.4, size: 110, color: HUD.amber });
  }
  for (const b of r.bodies) if (b.jet) jetFx(b.x, b.y, b.aim, 0.45 * d * 60, b.jetA);
  aimReplay(Math.min(1, dt * 8));
  return d;
}
// Camera: starts between the two of them and closes in on the victim. On a long shot it stays with the
// killer, then swings across quickly, so the clip never lingers on the empty space in between.
function aimReplay(f) {
  const r = G.replay,
    v = r.pos.v || r.pos.k || G.cam,
    k = r.pos.k || v,
    dist = Math.hypot(v.x - k.x, v.y - k.y),
    far = Math.max(0, Math.min(1, (dist - 650) / 350)),
    run = Math.max(0, Math.min(1, (r.t - r.from) / Math.max(0.1, r.kill.t - 0.4 - r.from))),
    p = run + (Math.max(0, Math.min(1, (run - 0.5) / 0.22)) - run) * far,
    from = 0.5 - 0.45 * far,
    to = 1 - Math.min(0.15, 90 / Math.max(1, dist)),
    mix = from + (to - from) * p * p * (3 - 2 * p);
  G.cam.x += (k.x + (v.x - k.x) * mix - G.cam.x) * f;
  G.cam.y += (k.y + (v.y - k.y) * mix - G.cam.y) * f;
  const want = r.t > r.kill.t - 0.42 ? 720 : Math.max(820, Math.min(VIEW_W, dist * 1.2 + 320));
  G.viewW += (want - G.viewW) * Math.min(1, f * 0.8);
}
// not in the first moments: people are still clicking away when the match ends
function skipReplay() {
  if (G?.replay && G.replay.age > 0.8 && !G.paused && !G.chatOpen) showResults();
}
addEventListener('pointerdown', skipReplay);
addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'Enter') skipReplay();
});

// =================================================================== FX
function addShake(v) {
  if (settings.shake) G.shake = Math.max(G.shake, v);
}
// a camera jolt in one direction (recoil, getting hit); it springs back on its own
function addKick(a, v) {
  if (!settings.shake) return;
  G.kick.x += Math.cos(a) * v;
  G.kick.y += Math.sin(a) * v;
}
function part(o) {
  if (G.parts.length >= quality.partMax) return;
  o.max = o.life;
  if (o.vx === undefined) o.vx = 0;
  if (o.vy === undefined) o.vy = 0;
  if (o.grav === undefined) o.grav = 0;
  if (o.drag === undefined) o.drag = 1;
  if (o.size === undefined) o.size = 3;
  if (o.type === undefined) o.type = 'sq';
  G.parts.push(o);
}
function sparks(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2,
      s = 80 + Math.random() * 260;
    part({
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life: 0.2 + Math.random() * 0.25,
      size: 2,
      color,
      grav: 600,
    });
  }
}
function blood(x, y, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2,
      s = 60 + Math.random() * 220;
    part({
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s - 80,
      life: 0.5 + Math.random() * 0.5,
      size: 2 + Math.random() * 3,
      color: Math.random() < 0.5 ? '#b3121e' : '#7a0b12',
      grav: 900,
      col: true,
    });
  }
}
function dust(x, y, n, spread = 1) {
  const c = G.theme.props === 'snow' ? '#ffffff' : G.theme.urban ? '#9a9cb0' : '#c8b8a0';
  for (let i = 0; i < n; i++)
    part({
      type: 'smoke',
      x: x + (Math.random() - 0.5) * 20 * spread,
      y,
      vx: (Math.random() - 0.5) * 120 * spread,
      vy: -20 - Math.random() * 40,
      drag: 0.92,
      life: 0.5 + Math.random() * 0.3,
      size: 5 + Math.random() * 4,
      color: c,
      a: 0.4,
    });
}
function gibs(x, y, color) {
  blood(x, y, 22);
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4,
      s = 200 + Math.random() * 300;
    part({
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life: 1 + Math.random() * 0.6,
      size: 4 + Math.random() * 3,
      color: i < 3 ? color : '#2b2f36',
      grav: 1100,
      col: true,
    });
  }
  for (let i = 0; i < 5; i++)
    part({
      type: 'smoke',
      x: x + (Math.random() - 0.5) * 20,
      y: y + (Math.random() - 0.5) * 30,
      vy: -30,
      life: 0.8,
      size: 10,
      color: '#555',
    });
}
function addCorpse(b, color) {
  G.corpses.push({
    x: b.x,
    y: b.y,
    vx: (b.vx || 0) * 0.5 + (Math.random() - 0.5) * 200,
    vy: Math.min(0, b.vy || 0) - 250,
    rot: 0,
    vr: (Math.random() < 0.5 ? -1 : 1) * (5 + Math.random() * 4),
    aim: b.aim || 0,
    color,
    t: 0,
    rest: false,
  });
  if (G.corpses.length > 10) G.corpses.shift();
}
function floatText(x, y, text, color, size) {
  part({ type: 'text', x, y, vy: -70, drag: 0.96, life: 0.9, text, color, size });
}
function muzzleFx(x, y, a, w) {
  const W = WEAPONS[w];
  if (W.kind === 'flame') return;
  const col = W.kind === 'plasma' ? '#c08bff' : W.kind === 'rail' ? '#8fe3ff' : '#ffcf6a';
  part({
    type: 'glow',
    x: x + Math.cos(a) * 6,
    y: y + Math.sin(a) * 6,
    life: 0.07,
    size: W.kind === 'rocket' ? 40 : 22 + W.shake * 3,
    color: col,
  });
  if (W.kind === 'bullet') {
    part({
      x: x - Math.cos(a) * 18,
      y: y - Math.sin(a) * 18,
      vx: -Math.cos(a) * 60 + (Math.random() - 0.5) * 80,
      vy: -160 - Math.random() * 80,
      life: 1.2,
      size: 2.5,
      color: '#d9b44a',
      grav: 1100,
      col: true,
      bounce: true,
    });
    part({
      type: 'smoke',
      x: x + Math.cos(a) * 6,
      y: y + Math.sin(a) * 6,
      vx: Math.cos(a) * 50 + (Math.random() - 0.5) * 30,
      vy: Math.sin(a) * 50 - 20,
      drag: 0.9,
      life: 0.28,
      size: 4,
      color: '#cfd6df',
      a: 0.28,
    });
  }
  if (W.kind === 'rocket' || W.kind === 'lobber')
    for (let i = 0; i < 6; i++)
      part({
        type: 'smoke',
        x: x - Math.cos(a) * 50,
        y: y - Math.sin(a) * 50,
        vx: -Math.cos(a) * 100 + (Math.random() - 0.5) * 60,
        vy: -Math.sin(a) * 100 + (Math.random() - 0.5) * 60,
        life: 0.6,
        size: 8,
        color: '#bbb',
      });
}
function explosionFx(x, y, r) {
  part({ type: 'glow', x, y, life: 0.22, size: r * 1.6, color: '#fff2c0' });
  part({ type: 'ring', x, y, life: 0.35, size: r * 1.2, color: '#ffd28a' });
  const n = quality.partMax >= 700 ? 1 : quality.partMax >= 500 ? 0.8 : 0.5;
  for (let i = 0; i < 22 * n; i++) {
    const a = Math.random() * Math.PI * 2,
      s = Math.random() * r * 3.2;
    part({
      type: 'glow',
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      drag: 0.9,
      life: 0.25 + Math.random() * 0.35,
      size: 16 + Math.random() * 20,
      color: Math.random() < 0.5 ? '#ff9a2e' : '#ff5a1f',
    });
  }
  for (let i = 0; i < 14 * n; i++) {
    const a = Math.random() * Math.PI * 2,
      s = Math.random() * r * 1.5;
    part({
      type: 'smoke',
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s - 40,
      drag: 0.94,
      life: 0.9 + Math.random() * 0.8,
      size: 12 + Math.random() * 12,
      color: '#444',
    });
  }
  for (let i = 0; i < 12 * n; i++) {
    const a = Math.random() * Math.PI * 2,
      s = 200 + Math.random() * 400;
    part({
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s - 150,
      life: 0.6 + Math.random() * 0.6,
      size: 3 + Math.random() * 3,
      color: G.theme.dirtDark,
      grav: 1200,
      col: true,
    });
  }
  if (!G.replay) G.world.addDecal('scorch', x, y, r * 0.55);
  const d = Math.hypot(...rel(x, y));
  addShake(Math.max(0, 18 - d / 40));
  if (d < 500 && !G.replay) input.rumble(Math.max(0.2, 1 - d / 500), 0.6, 300);
  play('boom', ...rel(x, y));
}
function plasmaFx(x, y, r) {
  part({ type: 'glow', x, y, life: 0.2, size: r * 1.6, color: '#c08bff' });
  part({ type: 'ring', x, y, life: 0.25, size: r, color: '#e3ccff' });
  for (let i = 0; i < 8; i++) {
    const a = Math.random() * Math.PI * 2,
      s = 100 + Math.random() * 200;
    part({
      type: 'glow',
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      drag: 0.9,
      life: 0.3,
      size: 8,
      color: '#b26bff',
    });
  }
  play('plasmahit', ...rel(x, y));
}
function railFx(x0, y0, x1, y1) {
  G.beams.push({ x0, y0, x1, y1, life: 0.35, max: 0.35 });
  sparks(x1, y1, '#9be8ff', 10);
}
function deathFx(x, y, vx, vy, aim, color) {
  gibs(x, y, color);
  addCorpse({ x, y, vx, vy, aim }, color);
}
function empFx(x, y, r) {
  part({ type: 'glow', x, y, life: 0.3, size: r * 1.4, color: '#5fd0ff' });
  part({ type: 'ring', x, y, life: 0.45, size: r * 1.3, color: '#bdeeff' });
  part({ type: 'ring', x, y, life: 0.3, size: r * 0.8, color: '#5fd0ff' });
  for (let i = 0; i < 12; i++)
    part({
      type: 'bolt',
      x,
      y,
      a0: Math.random() * Math.PI * 2,
      life: 0.25 + Math.random() * 0.2,
      size: r * 0.8,
      color: '#a8e8ff',
    });
  const d = Math.hypot(...rel(x, y));
  addShake(Math.max(0, 8 - d / 60));
  play('emp', ...rel(x, y));
}
function banner(text, color, dur, size = 'mid') {
  G.banners.push({ text, color, t: G.t, dur, size });
  if (G.banners.length > 3) G.banners.shift();
}

function spawnProj(w, x, y, a, owner, key, evx = 0, evy = 0) {
  const W = WEAPONS[w];
  const life = projLife(W);
  const b = {
    type: W.kind,
    w,
    key,
    owner,
    x,
    y,
    vx: Math.cos(a) * W.speed,
    vy: Math.sin(a) * W.speed,
    life,
    max: life,
    bounces: 0,
  };
  if (W.kind === 'lobber') {
    b.vx += evx;
    b.vy += evy;
  }
  G.projs.push(b);
}

// =================================================================== LOCAL ACTIONS
function curW() {
  const s = G.me.slots[G.me.cur];
  return s ? WEAPONS[s.id] : null;
}

function startReload() {
  const me = G.me,
    s = me.slots[me.cur];
  if (!s || me.reloadEnd) return;
  const W = WEAPONS[s.id];
  if (s.mag >= W.mag || s.reserve === 0) return;
  me.reloadEnd = G.t + W.reload;
  me.burstLeft = 0;
  act({ t: 'reload' });
  play('reload');
}
function finishReload() {
  const me = G.me,
    s = me.slots[me.cur];
  me.reloadEnd = 0;
  if (!s) return;
  const W = WEAPONS[s.id],
    need = W.mag - s.mag;
  if (s.reserve < 0) s.mag = W.mag;
  else {
    const take = Math.min(need, s.reserve);
    s.mag += take;
    s.reserve -= take;
  }
  play('reloadDone');
}
function swapTo(c) {
  const me = G.me;
  if (c === me.cur || !me.slots[c]) return;
  me.cur = c;
  me.reloadEnd = 0;
  me.lastSwap = G.t;
  me.burstLeft = 0;
  me.nextFire = Math.max(me.nextFire, G.t + 0.15);
  act({ t: 'swap', c });
  play('swap');
}

function tryFire(inp, dt) {
  const me = G.me,
    s = me.slots[me.cur];
  if (!s) return;
  const W = WEAPONS[s.id];
  if (inp.firePress) me.fireBuf = 0.15;
  // stick-fire repeats semi-autos at their fire rate, like holding a trigger on an auto
  let want = W.auto ? inp.fire : me.fireBuf > 0 || inp.stickFire;
  if (W.burst && me.burstLeft > 0) want = true;
  if (!want || me.reloadEnd || G.t < me.nextFire) return;
  if (s.mag <= 0) {
    me.burstLeft = 0;
    if (s.reserve !== 0) startReload();
    else if (me.slots[1 - me.cur]) swapTo(1 - me.cur);
    else if (inp.firePress) play('empty');
    return;
  }
  // Count from when this shot was due, not from this frame: rounding every shot up to the next frame
  // made fast guns slower on slow screens (the flamer fired 20 a second at 60 fps instead of 28).
  const due = Math.max(me.nextFire, G.t - Math.min(dt, 0.05));
  if (W.burst) {
    if (me.burstLeft <= 0) me.burstLeft = W.burst;
    me.burstLeft--;
    me.nextFire = due + (me.burstLeft > 0 ? 1 / W.rate : W.burstDelay + 1 / W.rate);
  } else me.nextFire = due + 1 / W.rate;
  me.fireBuf = 0;
  s.mag--;
  me.lastFire = G.t;
  me.prot = false;
  const a = me.aim,
    m = muzzle(me.x, me.y, a, s.id),
    seq = me.seq++;
  let ox = m.x,
    oy = m.y;
  if (solidPx(G.map, ox, oy) || !lineOfSight(G.map, me.x, me.y - 8, ox, oy)) {
    ox = me.x;
    oy = me.y - 8;
  }
  const key = G.id + ':' + seq;
  me.recoil = 3 + W.shake;
  addShake(W.shake * 0.8);
  addKick(a + Math.PI, 1.5 + W.shake * 0.9);
  G.ammoPop = 1;
  if (W.kind === 'rail') {
    const ex = ox + Math.cos(a) * W.range,
      ey = oy + Math.sin(a) * W.range;
    const tt = segTiles(G.map, ox, oy, ex, ey),
      t = tt < 0 ? 1 : tt;
    const x1 = ox + (ex - ox) * t,
      y1 = oy + (ey - oy) * t;
    fx(railFx, ox, oy, x1, y1);
    part({ type: 'ring', x: ox, y: oy, life: 0.16, size: 22, color: '#9be8ff' });
    act({ t: 'fire', w: s.id, x: +ox.toFixed(1), y: +oy.toFixed(1), a: +a.toFixed(4), s: seq });
    fx(muzzleFx, ox, oy, a, s.id);
  } else {
    const as = [];
    for (let i = 0; i < W.pellets; i++) as.push(a + (Math.random() * 2 - 1) * W.spread);
    for (const ang of as) spawnProj(s.id, ox, oy, ang, G.id, key, me.vx * 0.3, me.vy * 0.3);
    act({
      t: 'fire',
      w: s.id,
      x: +ox.toFixed(1),
      y: +oy.toFixed(1),
      a: +a.toFixed(4),
      as: as.map((v) => +v.toFixed(4)),
      s: seq,
    });
    fx(muzzleFx, ox, oy, a, s.id);
  }
  if (W.kind !== 'flame' || Math.random() < 0.25) {
    play(W.snd);
    tapeFx(sfx, W.snd, ox, oy);
  }
  if (W.mag >= 6 && s.mag > 0 && s.mag <= Math.ceil(W.mag * 0.25)) play('lowAmmo');
  if (s.id === 'shotgun' || s.id === 'rocket') {
    me.vx -= Math.cos(a) * 160;
    me.vy -= Math.sin(a) * 120;
  }
  input.rumble(W.shake / 8, W.shake / 6, 60 + W.shake * 15);
  if (s.mag === 0 && s.reserve !== 0) {
    const myG = G,
      myLife = me.life,
      myCur = me.cur,
      myId = s.id;
    setTimeout(() => {
      if (
        G === myG &&
        G.me.alive &&
        G.me.life === myLife &&
        G.me.cur === myCur &&
        G.me.slots[myCur]?.id === myId &&
        G.me.slots[myCur].mag === 0 &&
        !G.me.reloadEnd &&
        !G.paused
      )
        startReload();
    }, 220);
  }
}

function throwNade() {
  const me = G.me;
  let type = me.nadeSel;
  if (!me.nades[type]) type = NADE_TYPES.find((t) => me.nades[t] > 0);
  if (!type) {
    play('empty');
    return;
  }
  me.nadeSel = type;
  me.nades[type]--;
  me.lastThrow = G.t;
  me.prot = false;
  const seq = me.seq++,
    a = me.aim,
    Gd = GRENADES[type];
  G.projs.push({
    type: 'grenade',
    nade: type,
    key: G.id + ':' + seq,
    x: me.x,
    y: me.y - 10,
    vx: Math.cos(a) * Gd.speed + me.vx * 0.4,
    vy: Math.sin(a) * Gd.speed + me.vy * 0.4,
    life: Gd.fuse + 0.5,
    owner: G.id,
  });
  act({ t: 'gren', n: type, a: +a.toFixed(4), s: seq });
  play('throw');
  if (!me.nades[type]) me.nadeSel = NADE_TYPES.find((t) => me.nades[t] > 0) || type;
}
function cycleNade() {
  const me = G.me,
    i = NADE_TYPES.indexOf(me.nadeSel);
  for (let k = 1; k <= NADE_TYPES.length; k++) {
    const t = NADE_TYPES[(i + k) % NADE_TYPES.length];
    if (me.nades[t] > 0 || k === NADE_TYPES.length) {
      me.nadeSel = t;
      break;
    }
  }
  play('beep');
}

// =================================================================== SIMULATION
function aimFromInput(inp) {
  const me = G.me;
  if (inp.padAim !== null) {
    let a = inp.padAim;
    const as = ASSIST[input.device === 'touch' ? controls.feel.touchAssist : controls.feel.padAssist];
    if (as) {
      let best = null,
        bd = as.cone;
      for (const o of G.others.values()) {
        if (!o.alive || o.prot || !isEnemyId(o.id)) continue;
        const dx = o.x - me.x,
          dy = o.y - 6 - (me.y - 8),
          d = Math.hypot(dx, dy);
        if (d > 1100) continue;
        const diff = Math.abs(angleDiff(Math.atan2(dy, dx), a));
        if (diff < bd && lineOfSight(G.map, me.x, me.y - 8, o.x, o.y - 6)) {
          bd = diff;
          best = Math.atan2(dy, dx);
        }
      }
      if (best !== null) a += angleDiff(best, a) * as.pull;
    }
    return a;
  }
  const scale = CW / G.viewW;
  const wx = (input.mouse.x * dpr - CW / 2) / scale + (G.view?.cx ?? G.cam.x);
  const wy = (input.mouse.y * dpr - CH / 2) / scale + (G.view?.cy ?? G.cam.y);
  return Math.atan2(wy - (me.y - 8), wx - me.x);
}

function fixedStep(inp) {
  const me = G.me,
    dt = STEP,
    map = G.map;
  if (me.alive) {
    me.px = me.x;
    me.py = me.y;
    const stunned = G.t < me.stunUntil;
    const live = G.state === 'playing' && !G.paused;
    const wantJet = inp.jet || (inp.airJet && !me.onGround);
    const i2 = live
      ? { mx: inp.mx * (stunned ? STUN_MOVE : 1), jet: wantJet && !stunned, down: inp.down, jx: inp.jx, jy: inp.jy }
      : { mx: 0, jet: false, down: false };
    const vyBefore = me.vy;
    stepBody(me, i2, dt, map);
    if (me.onGround && !me.wasGround && vyBefore > 450) {
      dust(me.x, me.y + PH / 2, 6, 1.2);
      addKick(Math.PI / 2, Math.min(4, (vyBefore - 400) / 140));
      play('bounce');
    }
    if (me.onGround && Math.abs(me.vx) > 200 && Math.random() < 0.08)
      dust(me.x - Math.sign(me.vx) * 8, me.y + PH / 2, 1, 0.5);
    me.wasGround = me.onGround;
    if (me.onGround && Math.abs(me.vx) > 20) me.phase += Math.abs(me.vx) * dt * 0.06;
    me.jetA = me.jetting && i2.jx !== undefined ? Math.atan2(i2.jy, i2.jx) : -Math.PI / 2;
    if (me.jetting) jetFx(me.x, me.y, me.aim, 0.6, me.jetA);
    if (stunned && Math.random() < 0.3)
      part({ type: 'bolt', x: me.x, y: me.y - 10, a0: Math.random() * 6.28, life: 0.15, size: 30, color: '#a8e8ff' });
  }
  for (const o of G.others.values()) {
    if (!o.alive) continue;
    if (o.jet) jetFx(o.x, o.y, o.aim, 0.45, o.jetA);
    if (o.onGround && !o.wasGround && o.landV > 450) dust(o.x, o.y + PH / 2, 5);
    o.wasGround = o.onGround;
    o.landV = o.vy;
  }
  if (G.hazSurf.length && Math.random() < 0.5) {
    const i = G.hazSurf[Math.floor(Math.random() * G.hazSurf.length)];
    const x = (i % map.w) * TILE + Math.random() * TILE,
      y = Math.floor(i / map.w) * TILE + 4;
    if (Math.abs(x - G.cam.x) < G.viewW)
      part({ type: 'glow', x, y, vy: -30 - Math.random() * 40, life: 0.6, size: 6, color: G.theme.hazard });
  }
  stepProjectiles(dt);
  stepFx(dt);
}

// particles, beams, bodies on the floor and burn marks (the replay runs these in slow motion)
function stepFx(dt) {
  const map = G.map,
    parts = G.parts,
    ticks = dt / STEP;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    p.life -= dt;
    p.vy += p.grav * dt;
    const drag = ticks === 1 ? p.drag : p.drag ** ticks;
    p.vx *= drag;
    p.vy *= drag;
    const nx = p.x + p.vx * dt,
      ny = p.y + p.vy * dt;
    if (p.col && solidPx(map, nx, ny)) {
      if (p.bounce && Math.abs(p.vy) > 60) {
        p.vy *= -0.35;
        p.vx *= 0.6;
      } else {
        p.vx = 0;
        p.vy = 0;
        p.grav = 0;
      }
    } else {
      p.x = nx;
      p.y = ny;
    }
  }
  let w = 0;
  for (let i = 0; i < parts.length; i++) if (parts[i].life > 0) parts[w++] = parts[i];
  parts.length = w;
  for (const bm of G.beams) bm.life -= dt;
  if (G.beams.length) G.beams = G.beams.filter((b) => b.life > 0);
  for (const c of G.corpses) {
    c.t += dt;
    if (c.rest) continue;
    c.vy += 1500 * dt;
    const nx = c.x + c.vx * dt;
    if (!solidPx(map, nx, c.y)) c.x = nx;
    else c.vx = 0;
    if (c.vy > 0 && solidPx(map, c.x, c.y + 12 + c.vy * dt)) {
      c.vy = 0;
      c.vx *= 0.5;
      if (Math.abs(c.vx) < 30) {
        c.rest = true;
        c.rot = ((c.vr > 0 ? 1 : -1) * Math.PI) / 2;
        c.y = Math.floor((c.y + 12 + 4) / TILE) * TILE - 11;
      }
    } else c.y += c.vy * dt;
    c.rot += c.vr * dt;
  }
  if (G.corpses.length && G.corpses[0].t > 6) G.corpses.shift();
  G.world.updateDecals(dt);
}

// Exhaust leaves the nozzle opposite to the thrust direction (jetA, default straight up).
function jetFx(x, y, aim, chance, jetA = -Math.PI / 2) {
  if (Math.random() > chance) return;
  const ex = -Math.cos(jetA),
    ey = -Math.sin(jetA);
  const fx = x - (Math.cos(aim) >= 0 ? 1 : -1) * 13 + ex * 7,
    fy = y + 9 + ey * 7;
  const sp = 220 + Math.random() * 100;
  part({
    type: 'glow',
    x: fx,
    y: fy,
    vx: ex * sp + (Math.random() - 0.5) * 40,
    vy: ey * sp + (Math.random() - 0.5) * 40,
    life: 0.18,
    size: 11,
    color: '#ff9a2e',
  });
  if (Math.random() < 0.3)
    part({
      type: 'smoke',
      x: fx + ex * 6,
      y: fy + ey * 6,
      vx: ex * 120 + (Math.random() - 0.5) * 30,
      vy: ey * 120 + (Math.random() - 0.5) * 30,
      drag: 0.92,
      life: 0.6,
      size: 6,
      color: '#999',
      a: 0.25,
    });
  if (ey > 0.5 && solidPx(G.map, x, y + PH / 2 + 50) && Math.random() < 0.25)
    dust(x, Math.floor((y + PH / 2 + 50) / TILE) * TILE, 1, 1.5);
}

function stepProjectiles(dt) {
  const map = G.map;
  // compacted in place and one shared list of live bodies: no garbage per bullet per step (phones stutter on GC)
  const keep = G.projs;
  let w = 0;
  const live = liveBodies();
  for (const b of G.projs) {
    b.life -= dt;
    if (b.type === 'grenade' && b.nade === 'sticky') {
      if (b.stickTo) {
        const o = bodyPos(b.stickTo);
        if (o) {
          b.x = o.x + b.sx;
          b.y = o.y + b.sy;
        } else {
          b.stickTo = 0;
          b.vx = 0;
          b.vy = 0;
        }
      } else if (!b.stuck) {
        b.vy += 1200 * dt;
        const x1 = b.x + b.vx * dt,
          y1 = b.y + b.vy * dt;
        const tt = segTiles(map, b.x, b.y, x1, y1);
        if (tt >= 0) {
          b.x += (x1 - b.x) * tt;
          b.y += (y1 - b.y) * tt;
          b.stuck = true;
        } else {
          b.x = x1;
          b.y = y1;
        }
      }
      if (b.life > -0.4) keep[w++] = b;
      continue;
    }
    if (b.type === 'grenade' || b.type === 'lobber') {
      const vx0 = b.vx,
        vy0 = b.vy;
      if (stepBouncer(b, dt, map) && Math.hypot(b.vx - vx0, b.vy - vy0) > 120) play('bounce', ...rel(b.x, b.y));
      if (b.life > -0.4) keep[w++] = b;
      continue;
    }
    if (b.type === 'disc') {
      const ox = b.x,
        oy = b.y;
      const n = stepDisc(b, dt, map);
      if (n) {
        b.bounces += n;
        sparks(b.x, b.y, '#e6e9ee', 5);
        play('bounce', ...rel(b.x, b.y));
      }
      let hit = false;
      for (const o of live) {
        if (o.id === b.owner || !isEnemyOf(b.owner, o.id)) continue;
        if (segBox(ox, oy, b.x, b.y, o.x - PW / 2, o.y - PH / 2, o.x + PW / 2, o.y + PH / 2) >= 0) {
          hit = true;
          break;
        }
      }
      if (!hit && b.life > 0 && b.bounces <= WEAPONS.ripper.bounces) keep[w++] = b;
      continue;
    }
    if (b.type === 'flame') {
      b.vy -= 300 * dt;
      b.vx *= 0.985;
      b.vy *= 0.985;
    }
    if (b.type === 'rocket' && !b.stuck) {
      if (Math.hypot(b.vx, b.vy) < WEAPONS.rocket.maxSpeed) {
        b.vx *= 1.012;
        b.vy *= 1.012;
      }
      part({
        type: 'smoke',
        x: b.x,
        y: b.y,
        vx: (Math.random() - 0.5) * 30,
        vy: (Math.random() - 0.5) * 30,
        drag: 0.95,
        life: 0.7,
        size: 6,
        color: '#aaa',
      });
    }
    if (b.type === 'plasma' && Math.random() < 0.5)
      part({ type: 'glow', x: b.x, y: b.y, life: 0.2, size: 8, color: '#9a5bff' });
    const x1 = b.x + b.vx * dt,
      y1 = b.y + b.vy * dt;
    const tt = segTiles(map, b.x, b.y, x1, y1);
    let hit = false;
    if (b.type === 'bullet' || b.type === 'plasma') {
      for (const o of live) {
        if (o.id === b.owner || !isEnemyOf(b.owner, o.id)) continue;
        const t = segBox(b.x, b.y, x1, y1, o.x - PW / 2, o.y - PH / 2, o.x + PW / 2, o.y + PH / 2);
        if (t >= 0 && (tt < 0 || t <= tt)) {
          hit = true;
          break;
        }
      }
    }
    if (hit) continue;
    if (tt >= 0) {
      const hx = b.x + (x1 - b.x) * tt,
        hy = b.y + (y1 - b.y) * tt;
      if (b.type === 'bullet') {
        sparks(hx, hy, '#ffe08a', 4);
        G.world.addDecal('hole', hx, hy);
        if (Math.random() < 0.3)
          part({ type: 'smoke', x: hx, y: hy, vy: -20, life: 0.4, size: 4, color: '#bbb', a: 0.3 });
      }
      if (b.type === 'rocket' || b.type === 'plasma') {
        b.x = hx;
        b.y = hy;
        b.vx = b.vy = 0;
        b.life = Math.min(b.life, 0.3);
        b.stuck = true;
        keep[w++] = b;
      }
      continue;
    }
    if (!b.stuck) {
      b.x = x1;
      b.y = y1;
    }
    if (b.life > 0) keep[w++] = b;
  }
  keep.length = w;
}

const liveList = [],
  meBody = { id: 0, x: 0, y: 0 };
function liveBodies() {
  const me = G.me;
  liveList.length = 0;
  if (me.alive) {
    meBody.id = G.id;
    meBody.x = me.x;
    meBody.y = me.y;
    liveList.push(meBody);
  }
  for (const o of G.others.values()) if (o.alive) liveList.push(o);
  return liveList;
}

// everyone alive, as the tape wants them
function tapeBodies() {
  const me = G.me,
    out = [];
  for (const o of G.others.values()) if (o.alive) out.push(o);
  if (me.alive)
    out.push({
      ...me,
      id: G.id,
      jet: me.jetting,
      w: me.slots[me.cur]?.id,
      reloading: !!me.reloadEnd,
      flash: 0,
      stun: G.t < me.stunUntil,
    });
  return out;
}

function updateOthers(dt) {
  const rt = performance.now() - INTERP_MS;
  for (const o of G.others.values()) {
    const buf = o.buf;
    if (!buf.length) {
      o.alive = false;
      continue;
    }
    let a = buf[0],
      b = buf[buf.length - 1];
    for (let i = buf.length - 1; i > 0; i--)
      if (buf[i - 1].t <= rt) {
        a = buf[i - 1];
        b = buf[i];
        break;
      }
    let k = b.t === a.t ? 1 : (rt - a.t) / (b.t - a.t);
    k = Math.max(0, Math.min(1, k));
    if (!a.alive || !b.alive) {
      const s = k > 0.5 ? b : a;
      o.x = s.x;
      o.y = s.y;
      o.vx = s.vx;
      o.vy = s.vy;
      o.aim = s.aim;
      o.alive = s.alive;
    } else {
      o.x = a.x + (b.x - a.x) * k;
      o.y = a.y + (b.y - a.y) * k;
      o.vx = a.vx + (b.vx - a.vx) * k;
      o.vy = a.vy + (b.vy - a.vy) * k;
      o.aim = a.aim + angleDiff(b.aim, a.aim) * k;
      o.alive = true;
    }
    o.jet = b.jet;
    o.jetA = b.ja;
    o.prot = b.prot;
    o.reloading = b.reloading;
    o.hp = b.hp;
    o.w = b.w;
    o.stun = b.stun;
    o.onGround = b.ground;
    if (o.onGround) o.phase += Math.abs(o.vx) * dt * 0.06;
    o.meleeT = Math.max(0, o.meleeT - dt);
    o.recoil = Math.max(0, o.recoil - dt * 40);
    o.flash = Math.max(0, o.flash - dt);
    const r = G.roster.get(o.id);
    o.name = r?.name ?? '';
    o.color = r?.color ?? '#aaa';
    o.mate = isMate(o.id);
  }
}

// =================================================================== MAIN LOOP
let lastFrameMs = 0,
  lastIdleDraw = 0,
  lastGameDraw = 0;
// any user gesture may (re)start sound: a gamepad PLAY can't, and iOS interruptions need a tap or key
for (const ev of ['pointerdown', 'keydown', 'touchend'])
  addEventListener(
    ev,
    () => {
      if (G && !document.hidden) resumeAudio();
    },
    true,
  );
// iOS Safari ignores user-scalable=no: block pinch-zoom while a match is on screen
document.addEventListener('gesturestart', (e) => {
  if (G) e.preventDefault();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    setJet(false);
    suspendAudio();
  } else if (G) {
    resumeAudio();
    if (performance.now() - G.lastPingAt >= 2000) {
      G.lastPingAt = performance.now();
      send({ t: 'ping', c: performance.now(), r: G.ping || 0 });
    }
  }
});

function frame(nowMs) {
  if (nowMs !== undefined) requestAnimationFrame(frame);
  else nowMs = performance.now();
  lastFrameMs = performance.now();
  if (!G) {
    if (document.hidden) return;
    if (nowMs - lastIdleDraw >= 48) {
      lastIdleDraw = nowMs;
      drawIdle(nowMs / 1000);
    }
    input.setLockWanted(false);
    if (controlsOpen()) controlsNav();
    else if (overlayNav($('menu')).start) startGame();
    return;
  }
  const t0 = performance.now();
  const realDt = Math.max(0, (nowMs - G.last) / 1000),
    dt = Math.min(0.1, realDt);
  G.last = nowMs;
  G.t += dt;
  // hidden tabs only get a frame about once a second: keep the clock (respawn, next-match countdown) on real time
  if (document.hidden) G.t += Math.min(30, realDt) - dt;
  if (!G.map) {
    // still connecting: Esc / Start cancels, and a socket that hangs is closed (which retries or gives up)
    if (input.poll().menu) {
      leaveGame();
      return;
    }
    if (G.ws && G.ws.readyState === 0 && nowMs - G.connectAt > 10000) {
      try {
        G.ws.close();
      } catch {
        /* socket already closed */
      }
    }
    if (!document.hidden) drawConnecting();
    return;
  }

  input.aimHint = G.me.aim;
  const inp = input.poll();
  const me = G.me;
  if (inp.perf) {
    settings.fps = !settings.fps;
    $('optFps').checked = settings.fps;
    saveSettings();
  }
  if (inp.menu && !G.chatOpen && !controlsOpen()) setPaused(!G.paused);
  if (controlsOpen()) controlsNav();
  else if (G.paused) {
    const nav = overlayNav($('pause'));
    if (nav.back) setPaused(false);
  }
  input.setLockWanted(G.state === 'playing' && !G.paused && !G.chatOpen && !controlsOpen());
  if (inp.chat && canChat()) openChat();
  const active = !G.paused && G.state === 'playing' && me.alive;
  if (!G.paused) me.aim = aimFromInput(inp);

  if (active) {
    me.fireBuf = Math.max(0, me.fireBuf - dt);
    if (me.reloadEnd && G.t >= me.reloadEnd) finishReload();
    if (inp.swap) swapTo(1 - me.cur);
    if (inp.slot >= 0) swapTo(inp.slot);
    if (inp.reload) startReload();
    if (inp.pickup) act({ t: 'pickup' });
    if (inp.nade) cycleNade();
    if (inp.grenade) throwNade();
    if (inp.melee && G.t - me.lastMelee > MELEE.cooldown) {
      me.lastMelee = G.t;
      me.meleeT = 0.25;
      me.prot = false;
      act({ t: 'melee', a: +me.aim.toFixed(4) });
      play('melee');
      tapeFx(sfx, 'melee', me.x, me.y);
    }
    tryFire(inp, dt);
  }
  if (resultsUp() && !G.paused && !G.chatOpen && G.vote) {
    if (inp.vote >= 0 && inp.vote < G.vote.opts.length) castVote(G.vote.opts[inp.vote]);
    overlayNav($('voteBar'));
  }
  if (me.hpTrail > me.hp) me.hpTrail = Math.max(me.hp, me.hpTrail - dt * 45);
  else me.hpTrail = me.hp;
  setJet(active && me.jetting);
  touch.setVisible(!G.paused && !G.chatOpen && G.state === 'playing' && input.device === 'touch');
  if (touch.visible) {
    const ts = me.slots[me.cur],
      tw = ts ? WEAPONS[ts.id] : null;
    touch.update({
      scope: !!tw?.scope,
      hasSwap: !!me.slots[1 - me.cur],
      needReload: !!ts && ts.mag === 0 && ts.reserve !== 0 && !me.reloadEnd,
      canPickup: me.alive && nearPickup() !== null,
      nadeText: String(me.nades[me.nadeSel] || 0),
      nadeType: me.nadeSel,
      dead: !me.alive,
    });
  }
  me.meleeT = Math.max(0, me.meleeT - dt);
  me.recoil = Math.max(0, me.recoil - dt * 40);

  if (G.final && G.t >= G.final.at) startReplay();
  if (G.replay) {
    stepFx(stepReplay(dt));
    if (inp.firePress && input.device === 'pad') skipReplay();
    if (G.replay && (G.replay.done || document.hidden)) showResults();
  } else {
    G.acc += dt;
    let steps = 0;
    while (G.acc >= STEP && steps < 8) {
      fixedStep(active ? inp : { mx: 0, jet: false, down: false });
      G.acc -= STEP;
      steps++;
    }
    if (steps === 8) G.acc = 0;
  }
  updateOthers(dt);
  if ((G.state === 'playing' || G.final) && G.tape.wants(G.t)) G.tape.record(G.t, tapeBodies(), G.projs);

  // Position updates: 30 a second while anything changes, 4 a second when standing still.
  // (Every message a player sends counts toward the server's free daily allowance.)
  G.sendT += dt;
  if (!me.alive) G.outbox.length = 0; // the server ignores a dead player's actions anyway
  if (G.sendT >= 1 / 30 && me.alive) {
    const st = {
      t: 'state',
      x: +me.x.toFixed(1),
      y: +me.y.toFixed(1),
      vx: Math.round(me.vx),
      vy: Math.round(me.vy),
      a: +me.aim.toFixed(3),
      j: me.jetting ? 1 : 0,
      ja: +(me.jetA ?? -Math.PI / 2).toFixed(2),
      g: me.onGround ? 1 : 0,
      fu: Math.round(me.fuel),
      l: me.life,
    };
    const p = G.lastState;
    const same =
      p &&
      p.l === st.l &&
      p.j === st.j &&
      p.g === st.g &&
      p.vx === st.vx &&
      p.vy === st.vy &&
      Math.abs(p.x - st.x) < 0.5 &&
      Math.abs(p.y - st.y) < 0.5 &&
      Math.abs(p.a - st.a) < 0.01 &&
      Math.abs(p.fu - st.fu) < 8;
    if (!same || G.sendT >= 0.25 || G.outbox.length) {
      if (G.outbox.length) {
        const now = performance.now();
        st.q = G.outbox.map(({ at, ...x }) => (now - at > 0.5 ? { ...x, o: Math.round(now - at) } : x)); // o = ms ago
        G.outbox.length = 0;
      }
      send(st);
      G.lastState = st;
      G.sendT = 0;
    }
  }
  if (nowMs - G.lastPingAt >= 2000) {
    G.lastPingAt = nowMs;
    send({ t: 'ping', c: performance.now(), r: G.ping || 0 });
  }
  if (G.state === 'playing' && G.timeLeft > 0 && G.timeLeft <= 5) {
    const sec = Math.ceil(G.timeLeft);
    if (sec !== G.lastBeepSec) {
      G.lastBeepSec = sec;
      play('beep');
    }
  }

  const W = curW();
  const scoped = active && W?.scope && inp.zoom;
  if (!G.replay) G.viewW += ((scoped ? SCOPE_W : VIEW_W) - G.viewW) * Math.min(1, dt * 6);
  const alpha = G.acc / STEP;
  const rx = me.px + (me.x - me.px) * alpha,
    ry = me.py + (me.y - me.py) * alpha;
  let tx = G.cam.x,
    ty = G.cam.y;
  if (me.alive) {
    let lx, ly;
    if (inp.padAim !== null) {
      const look = scoped ? 520 : 140;
      lx = Math.cos(me.aim) * look;
      ly = Math.sin(me.aim) * look * 0.7;
    } else {
      const scale = CW / G.viewW;
      const mx = (input.mouse.x * dpr - CW / 2) / scale,
        my = (input.mouse.y * dpr - CH / 2) / scale;
      const mul = scoped ? 0.55 : 0.3,
        cxMax = scoped ? 560 : 220,
        cyMax = scoped ? 320 : 130;
      lx = Math.max(-cxMax, Math.min(cxMax, mx * mul));
      ly = Math.max(-cyMax, Math.min(cyMax, my * mul));
    }
    tx = rx + lx;
    ty = ry + ly;
  } else if (me.killer && G.t - me.deathAt > 0.8) {
    const k = G.others.get(me.killer);
    if (k && k.alive) {
      tx = k.x;
      ty = k.y;
    }
  }
  if (!G.replay) {
    const camK = me.alive ? 7 : 2.5;
    G.cam.x += (tx - G.cam.x) * Math.min(1, dt * camK);
    G.cam.y += (ty - G.cam.y) * Math.min(1, dt * camK);
  }
  G.shake = Math.max(0, G.shake - dt * 30);
  const kd = Math.exp(-dt * 16);
  G.kick.x *= kd;
  G.kick.y *= kd;
  G.hitMark = Math.max(0, G.hitMark - dt);
  G.killMark = Math.max(0, G.killMark - dt);
  G.ammoPop = Math.max(0, G.ammoPop - dt * 7);
  G.dmgFlash = Math.max(0, G.dmgFlash - dt * 1.5);

  const hidden = document.hidden;
  const shouldDraw = !hidden && (settings.quality !== 'saver' || nowMs - lastGameDraw >= 31);
  if (shouldDraw) {
    lastGameDraw = nowMs;
    draw(inp, rx, ry, scoped);
    const ms = performance.now() - t0;
    const P = G.perf;
    P.ms = P.ms * 0.9 + ms * 0.1;
    P.frames++;
    P.acc += dt;
    if (P.acc >= 0.5) {
      P.fps = Math.round(P.frames / P.acc);
      P.frames = 0;
      P.acc = 0;
    }
    // Frame interval only counts against quality when it is well above the display's own pace
    // (a phone in battery saver runs at a steady 30 fps without struggling).
    quality.minDt = Math.min(dt, (quality.minDt ?? dt) + 0.0004);
    if (dt < 0.09) adaptQuality(ms > 10 && dt > quality.minDt * 1.5 ? Math.max(ms, dt * 1000) : ms);
  }
}

// =================================================================== DRAW
function draw(inp, rx, ry, scoped) {
  const me = G.me,
    t = G.t,
    map = G.map,
    world = G.world;
  const scale = CW / G.viewW;
  const viewH = CH / scale;
  world.setScale(CW / VIEW_W);
  let cx = Math.max(G.viewW / 2, Math.min(map.pw - G.viewW / 2, G.cam.x));
  // the replay's film bars cover the top and bottom: let the camera go that much further
  const bars = G.replay ? (filmBar(innerHeight) * dpr) / scale : 0;
  let cy = Math.max(viewH / 2 - bars, Math.min(map.ph - viewH / 2 + bars, G.cam.y));
  if (G.viewW > map.pw) cx = map.pw / 2;
  if (viewH > map.ph) cy = map.ph / 2;
  G.view = { cx, cy, scale };
  // smooth shake (incommensurate sines, not a new random offset every frame) plus a directional kick
  const sh = G.shake * 0.42,
    st = G.t * 34;
  cx += sh * (Math.sin(st) * 0.6 + Math.sin(st * 2.31 + 1.7) * 0.4) + G.kick.x;
  cy += sh * (Math.sin(st * 1.13 + 4.1) * 0.6 + Math.sin(st * 2.77) * 0.4) + G.kick.y;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  world.drawBackground(ctx, { x: cx, y: cy }, CW, CH, t);

  // snap translation to whole device pixels to avoid chunk seams
  ctx.setTransform(scale, 0, 0, scale, Math.round(CW / 2 - cx * scale), Math.round(CH / 2 - cy * scale));
  const x0 = cx - G.viewW / 2 - 40,
    x1 = cx + G.viewW / 2 + 40,
    y0 = cy - viewH / 2 - 40,
    y1 = cy + viewH / 2 + 40;
  world.drawWorld(ctx, x0, y0, x1, y1, t);

  ctx.globalCompositeOperation = 'lighter';
  for (const pk of G.pickups.values())
    if (pk.x > x0 && pk.x < x1 && pk.y > y0 && pk.y < y1) R.drawPickupGlow(ctx, pk, t);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  for (const pk of G.pickups.values()) if (pk.x > x0 && pk.x < x1 && pk.y > y0 && pk.y < y1) R.drawPickup(ctx, pk, t);

  for (const c of G.corpses)
    R.drawSoldier(
      ctx,
      {
        x: c.x,
        y: c.y,
        aim: c.aim,
        color: c.color,
        rot: c.rot,
        dead: true,
        alpha: Math.max(0, Math.min(1, 6 - c.t)),
        onGround: true,
        vx: 0,
      },
      t,
      true,
    );
  const rp = G.replay;
  if (rp)
    for (const b of rp.bodies) {
      // only the two that matter are named
      b.name = b.id !== rp.kill.k && b.id !== rp.kill.v ? '' : b.id === G.id ? 'You' : nameOf(b.id);
      b.color = colorOf(b.id);
      R.drawSoldier(ctx, b, t, false);
    }
  else
    for (const o of G.others.values()) {
      if (!o.alive || o.x < x0 - 60 || o.x > x1 + 60 || o.y < y0 - 80 || o.y > y1 + 60) continue;
      o.lead = G.mode !== 'tdm' && o.id === G.leadId;
      R.drawSoldier(ctx, o, t, false);
    }
  if (me.alive && !rp) {
    R.drawSoldier(
      ctx,
      {
        x: rx,
        y: ry,
        aim: me.aim,
        color: G.roster.get(G.id)?.color || prefs.color,
        jet: me.jetting,
        jetA: me.jetA,
        onGround: me.onGround,
        vx: me.vx,
        phase: me.phase,
        w: me.slots[me.cur]?.id,
        meleeT: me.meleeT,
        recoil: me.recoil,
        reloading: !!me.reloadEnd,
        hp: me.hp,
        name: '',
        prot: me.prot,
        stun: G.t < me.stunUntil,
      },
      t,
      true,
    );
  }
  for (const b of rp ? rp.projs : G.projs)
    if (b.x > x0 && b.x < x1 && b.y > y0 && b.y < y1) R.drawProjectile(ctx, b, t);
  ctx.globalAlpha = 1;
  R.drawParticles(ctx, G.parts);
  for (const bm of G.beams) R.drawBeam(ctx, bm);
  world.drawLights(ctx, x0, y0, x1, y1, t);

  if (scoped && me.alive) {
    const m = muzzle(rx, ry, me.aim, me.slots[me.cur].id);
    const ex = m.x + Math.cos(me.aim) * 3200,
      ey = m.y + Math.sin(me.aim) * 3200;
    const tt = segTiles(map, m.x, m.y, ex, ey),
      k = tt < 0 ? 1 : tt;
    ctx.strokeStyle = 'rgba(255,40,40,0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(m.x, m.y);
    ctx.lineTo(m.x + (ex - m.x) * k, m.y + (ey - m.y) * k);
    ctx.stroke();
    ctx.fillStyle = '#ff3030';
    ctx.beginPath();
    ctx.arc(m.x + (ex - m.x) * k, m.y + (ey - m.y) * k, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  let chx, chy;
  if (inp.padAim !== null) {
    const d = scoped ? 420 : 150;
    chx = (rx + Math.cos(me.aim) * d - cx) * scale + CW / 2;
    chy = (ry - 8 + Math.sin(me.aim) * d - cy) * scale + CH / 2;
  } else {
    chx = input.mouse.x * dpr;
    chy = input.mouse.y * dpr;
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  world.drawWeather(
    ctx,
    { x: cx, y: cy },
    innerWidth,
    innerHeight,
    t,
    settings.quality === 'saver' ? 0.45 : quality.res,
  );
  drawHUD(inp, chx / dpr, chy / dpr, scale / dpr, cx, cy);
}

let vigCache = null,
  gradeCache = null,
  hazardPat = null;
// edge darkening that keeps the eye on the middle of the screen (one cached image, cheap on phones)
function drawGrade(W, H) {
  if (!gradeCache) {
    gradeCache = document.createElement('canvas');
    gradeCache.width = 256;
    gradeCache.height = 256;
    const g = gradeCache.getContext('2d');
    const gr = g.createRadialGradient(128, 128, 70, 128, 128, 184);
    gr.addColorStop(0, 'rgba(4,6,10,0)');
    gr.addColorStop(1, 'rgba(4,6,10,0.42)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 256, 256);
  }
  ctx.drawImage(gradeCache, 0, 0, W, H);
}
function hazard() {
  if (!hazardPat) {
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d');
    g.fillStyle = '#1a1410';
    g.fillRect(0, 0, 16, 16);
    g.fillStyle = HUD.amber;
    g.beginPath();
    g.moveTo(0, 16);
    g.lineTo(8, 0);
    g.lineTo(16, 0);
    g.lineTo(8, 16);
    g.closePath();
    g.fill();
    g.beginPath();
    g.moveTo(16, 8);
    g.lineTo(16, 16);
    g.lineTo(12, 16);
    g.closePath();
    g.fill();
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(4, 0);
    g.lineTo(0, 8);
    g.closePath();
    g.fill();
    hazardPat = ctx.createPattern(c, 'repeat');
  }
  return hazardPat;
}
function drawHUD(inp, chx, chy, scale, cx, cy) {
  const me = G.me,
    t = G.t;
  let W = innerWidth,
    H = innerHeight;
  const ended = resultsUp();
  drawGrade(W, H);
  if (G.replay) {
    drawReplayHud(W, H);
    return;
  }
  const low = me.alive ? Math.max(0, (40 - me.hp) / 40) : 0;
  const vg = Math.max(G.dmgFlash, low * (0.5 + 0.2 * Math.sin(t * 5)));
  if (vg > 0.01) {
    if (!vigCache) {
      vigCache = document.createElement('canvas');
      vigCache.width = 256;
      vigCache.height = 256;
      const g = vigCache.getContext('2d');
      const gr = g.createRadialGradient(128, 128, 76, 128, 128, 180);
      gr.addColorStop(0, 'rgba(180,0,0,0)');
      gr.addColorStop(1, 'rgba(180,0,0,0.6)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 256, 256);
    }
    ctx.globalAlpha = Math.min(1, vg);
    ctx.drawImage(vigCache, 0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  if (me.alive && t < me.stunUntil) {
    ctx.fillStyle = `rgba(80,180,255,${0.08 + 0.05 * Math.sin(t * 20)})`;
    ctx.fillRect(0, 0, W, H);
  }

  // damage direction indicators
  const psx = W / 2 + (me.x - cx) * scale,
    psy = H / 2 + (me.y - cy) * scale;
  for (const d of G.dmgDirs) {
    const age = t - d.t;
    if (age > 1.2) continue;
    ctx.save();
    ctx.translate(psx, psy);
    ctx.rotate(d.a);
    ctx.fillStyle = `rgba(255,60,45,${0.8 * (1 - age / 1.2)})`;
    ctx.beginPath();
    ctx.moveTo(105, -20);
    ctx.lineTo(132, 0);
    ctx.lineTo(105, 20);
    ctx.lineTo(113, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  // teammate markers at the screen edge (ray-clamped inside safe area so angles stay accurate)
  if (G.mode === 'tdm' && !ended) {
    const cx0 = safe.l + (W - safe.l - safe.r) / 2,
      cy0 = safe.t + (H - safe.t - safe.b) / 2;
    const hw = Math.max(40, (W - safe.l - safe.r) / 2 - 22),
      hh = Math.max(40, (H - safe.t - safe.b) / 2 - 22);
    for (const o of G.others.values()) {
      if (!o.alive || !o.mate) continue;
      const sx = W / 2 + (o.x - cx) * scale,
        sy = H / 2 + (o.y - cy) * scale;
      if (sx > safe.l && sx < W - safe.r && sy > safe.t && sy < H - safe.b) continue;
      const dx = sx - cx0,
        dy = sy - cy0,
        a = Math.atan2(dy, dx);
      const ca = Math.cos(a),
        sa = Math.sin(a);
      const ray = Math.min(
        Math.abs(ca) > 1e-4 ? hw / Math.abs(ca) : 1e9,
        Math.abs(sa) > 1e-4 ? hh / Math.abs(sa) : 1e9,
      );
      const ex = cx0 + ca * ray,
        ey = cy0 + sa * ray;
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(a);
      ctx.fillStyle = o.color;
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(-6, -7);
      ctx.lineTo(-6, 7);
      ctx.fill();
      ctx.restore();
    }
  }

  ctx.textBaseline = 'alphabetic';
  if (me.alive && !G.paused && !ended) drawCrosshair(me, t, chx, chy);

  // everything below is pinned to screen edges: keep it clear of notches and rounded corners
  ctx.translate(safe.l, safe.t);
  W -= safe.l + safe.r;
  H -= safe.t + safe.b;
  const dev = input.device,
    pad = dev === 'pad',
    compact = dev === 'touch';
  // prompt for an action on the current device, from the player's own bindings
  const fam = padFamily(input.padName);
  const key = (action, touchLbl) =>
    compact && touchLbl ? touchLbl : bindLabel(action, pad ? 'pad' : 'kbm', fam) || '—';
  // after a match only the results matter: the scoreboard takes over the screen
  const s = me.slots[me.cur],
    o = me.slots[1 - me.cur];
  // touch on a short (landscape phone) screen: minimap and status panel shrink together,
  // so there is always open space between them and the left thumbstick
  const hk = compact ? Math.max(0.78, Math.min(1, H / 470)) : 1;
  ctx.save();
  ctx.scale(hk, hk);
  const mmBottom = ended ? 14 : drawMinimap(cx, cy, scale, compact);
  // touch: health/ammo don't matter while dead, and the panel would sit under the death message
  let statusBottom = mmBottom;
  if (!ended && compact && me.alive) statusBottom = drawCompactStatus(me, s, o, t, mmBottom + 8);
  ctx.restore();
  statusBottom *= hk;
  if (!ended) mmRight *= hk;
  if (ended || compact) {
    /* touch status is drawn above; no status panels after a match */
  } else {
    drawVitals(me, t, H);
    if (s) drawWeaponPlate(me, s, o, t, W, H, key);
  }

  // top-center: timer + scores
  const tShow = G.timeLeft;
  const mm = Math.floor(tShow / 60),
    ss = String(Math.floor(tShow % 60)).padStart(2, '0');
  const sorted = [...G.roster.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  ctx.textAlign = 'center';
  if (ended) {
    /* the scoreboard shows the next-match countdown */
  } else if (compact) drawCompactTimer(W, mm, ss, sorted);
  else if (G.mode === 'tdm') drawTeamTimer(W, mm, ss);
  else drawFfaTimer(W, mm, ss, sorted);

  ctx.textAlign = 'left';
  ctx.font = `600 ${compact ? 11 : 12}px ${FU}`;
  ctx.fillStyle = 'rgba(238,232,220,0.5)';
  // touch: tucked under the status panel, since the bottom corners belong to the thumbsticks
  if (!ended)
    ctx.fillText(
      `Room ${G.room}   ${G.ping} ms   ${pad ? '🎮' : compact ? '📱' : '⌨️'}`,
      compact ? 10 : 12,
      compact ? statusBottom + 14 : H - 4,
    );
  if (settings.fps) {
    const P = G.perf;
    panel(W - 210, 74, 200, 74);
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillStyle = P.fps >= 55 ? '#7ee08a' : P.fps >= 40 ? '#ffd166' : '#ff6b5b';
    ctx.fillText(`FPS ${P.fps}  frame ${P.ms.toFixed(1)}ms`, W - 200, 92);
    ctx.fillStyle = '#c9d5e2';
    ctx.fillText(`render ${Math.round(quality.res * 100)}% · ping ${G.ping}ms`, W - 200, 108);
    ctx.fillText(`parts ${G.parts.length} · proj ${G.projs.length}`, W - 200, 124);
    ctx.fillText(`chunks ${G.world.chunks.size} · players ${G.roster.size}`, W - 200, 140);
  }

  if (!ended) drawKillFeed(t, W, compact);

  // chat
  ctx.textAlign = 'left';
  ctx.font = `600 14px ${FU}`;
  let cyy = compact ? Math.max(H * 0.52, statusBottom + 30 + 2 * 21) : H - 116, // touch: 3 lines, below the status panel
    shown = 0;
  for (let i = G.chat.length - 1; i >= 0; i--) {
    if (compact && shown >= 3) break;
    const c = G.chat[i];
    if (t - c.t > 10 && !G.chatOpen) continue;
    const who = c.id ? c.name + ': ' : '';
    ctx.fillStyle = 'rgba(8,11,16,0.55)';
    ctx.fillRect(14, cyy - 15, ctx.measureText(who + c.m).width + 14, 21);
    ctx.fillStyle = c.color;
    ctx.fillRect(14, cyy - 15, 2, 21);
    ctx.fillText(who, 21, cyy);
    ctx.fillStyle = HUD.paint;
    ctx.fillText(c.m, 21 + ctx.measureText(who).width, cyy);
    cyy -= 23;
    shown++;
  }

  const deathCard = !me.alive && G.state === 'playing' && G.id;
  if (!ended) drawBanners(t, W, H, compact, deathCard ? H / 2 - DEATH_UP * deathK(H) : 0);

  // pickup prompt
  if (me.alive && !ended) {
    const near = nearPickup();
    if (near && me.slots[0]) {
      const nw = WEAPONS[near.weapon];
      const diff = near.weapon !== me.slots[0].id;
      const needAmmo =
        !diff && (me.slots[0].mag < nw.mag || (nw.reserve !== Infinity && me.slots[0].reserve < nw.reserve));
      if (diff || needAmmo)
        drawPrompt(W / 2, H - 150, key('pickup', '✋'), `${diff ? 'Swap for' : 'Refill'} ${nw.name}`);
    }
  }

  if (deathCard) drawDeathCard(me, t, W, H);

  if (input.needsLockClick && !G.paused) {
    ctx.textAlign = 'center';
    ctx.font = `700 16px ${FU}`;
    const msg = 'Click to take control of the mouse';
    const tw = ctx.measureText(msg).width;
    panel(W / 2 - tw / 2 - 16, H * 0.64 - 22, tw + 32, 34, 'rgba(255,182,39,0.5)');
    ctx.fillStyle = HUD.soft;
    ctx.fillText(msg, W / 2, H * 0.64);
  }
  if (inp.score || ended) drawScoreboard();
}

function drawCrosshair(me, t, chx, chy) {
  const W0 = curW();
  const spread = (W0 ? 6 + W0.spread * 60 : 8) + me.recoil * 1.4;
  const marked = G.hitMark > 0 || G.killMark > 0;
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    ctx.moveTo(chx + dx * spread, chy + dy * spread);
    ctx.lineTo(chx + dx * (spread + 7), chy + dy * (spread + 7));
  }
  ctx.stroke();
  ctx.strokeStyle = marked
    ? G.killMark > 0
      ? '#ff3b2f'
      : G.hitHead
        ? '#ffd23f'
        : '#ff4d4d'
    : 'rgba(255,255,255,0.95)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // hit marker: pops out and settles; a kill draws it bigger, red, with a ring
  if (marked) {
    const kill = G.killMark > 0;
    const k = kill ? G.killMark / 0.4 : G.hitMark / 0.18;
    const r0 = (kill ? 6 : 4) + k * 2,
      r1 = (kill ? 15 : 10) * (1 + k * 0.45);
    ctx.beginPath();
    for (const [dx, dy] of [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ]) {
      ctx.moveTo(chx + dx * r0, chy + dy * r0);
      ctx.lineTo(chx + dx * r1, chy + dy * r1);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = kill ? 5.5 : 4;
    ctx.stroke();
    ctx.strokeStyle = kill ? '#ff3b2f' : G.hitHead ? '#ffd23f' : '#fff';
    ctx.lineWidth = kill ? 3 : 2;
    ctx.stroke();
    if (kill) {
      ctx.globalAlpha = k;
      ctx.strokeStyle = '#ff3b2f';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(chx, chy, 18 + (1 - k) * 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
  ctx.fillStyle = '#fff';
  ctx.fillRect(chx - 1, chy - 1, 2, 2);
  if (me.jetting || me.fuel < 45 || t < me.stunUntil) {
    const fk = Math.max(0, Math.min(1, me.fuel / FUEL_MAX));
    const a0 = -0.45,
      span = 0.9;
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(chx, chy, 24, a0, a0 + span);
    ctx.stroke();
    ctx.strokeStyle = t < me.stunUntil ? '#5fd0ff' : me.fuel < 20 ? HUD.thrust : HUD.fuel;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(chx, chy, 24, a0 + span * (1 - fk), a0 + span);
    ctx.stroke();
  }
  if (me.reloadEnd) {
    const k = 1 - (me.reloadEnd - t) / WEAPONS[me.slots[me.cur].id].reload;
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(chx, chy, 20, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k);
    ctx.stroke();
    ctx.strokeStyle = HUD.amber;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
}

// bottom-left: health + jet fuel
function drawVitals(me, t, H) {
  const px = 8,
    pw = 284,
    ph = 80,
    py = H - 20 - ph;
  const hp = Math.max(0, me.hp);
  const lowPulse = me.alive && me.hp <= 25 && (t * 4) % 1 < 0.5;
  panel(px, py, pw, ph, lowPulse ? 'rgba(255,75,62,0.85)' : undefined, HUD.hp(hp));
  ctx.textAlign = 'left';
  ctx.font = `800 46px ${FD}`;
  ctx.fillStyle = hp > 50 ? HUD.paint : HUD.hp(hp);
  ctx.fillText(String(Math.ceil(hp)), px + 16, py + 58);
  const bx = px + 80,
    bw = pw - 80 - 14;
  label('Health', bx, py + 22);
  bar(bx, py + 28, bw, 14, hp / MAX_HP, HUD.hp(hp), undefined, Math.max(0, me.hpTrail) / MAX_HP);
  const stunned = t < me.stunUntil;
  label(stunned ? 'Jet fuel: jammed' : 'Jet fuel', bx, py + 60);
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.round(me.fuel)}%`, bx + bw, py + 60);
  segBar(bx, py + 65, bw, 7, me.fuel / FUEL_MAX, stunned ? '#5fd0ff' : me.fuel < 20 ? HUD.thrust : HUD.fuel);
}

// bottom-right: weapon, ammo and grenades
function drawWeaponPlate(me, s, o, t, W, H, key) {
  const Wd = WEAPONS[s.id];
  const rx = W - 304;
  panel(rx - 12, H - 126, 308, 112, undefined, HUD.amber);
  ctx.textAlign = 'left';
  ctx.font = `700 17px ${FU}`;
  ctx.fillStyle = HUD.amber;
  ctx.fillText(Wd.name, rx, H - 102);
  // magazine count: bumps on every shot, shivers when empty
  const pop = G.ammoPop,
    empty = s.mag === 0;
  ctx.font = `800 50px ${FD}`;
  const magTxt = String(s.mag),
    mw = ctx.measureText(magTxt).width;
  ctx.save();
  ctx.translate(rx + (empty && me.alive ? Math.sin(t * 55) * 1.5 : 0), H - 56);
  ctx.scale(1 + pop * 0.12, 1 + pop * 0.12);
  ctx.fillStyle = empty ? HUD.red : s.mag <= Wd.mag * 0.25 ? HUD.amber : HUD.paint;
  ctx.fillText(magTxt, 0, 0);
  ctx.restore();
  ctx.font = `700 24px ${FD}`;
  ctx.fillStyle = HUD.muted;
  ctx.fillText(' / ' + (s.reserve < 0 ? '∞' : s.reserve), rx + mw, H - 57);
  if (empty && !me.reloadEnd && me.alive && (t * 3) % 1 < 0.6) {
    ctx.font = `700 15px ${FU}`;
    ctx.fillStyle = '#ff6b5b';
    ctx.fillText(s.reserve === 0 ? 'No ammo' : `Reload [${key('reload', '⟳')}]`, rx + 110, H - 62);
  } else {
    ctx.save();
    ctx.translate(rx + 228, H - 72);
    ctx.scale(0.85, 0.85);
    ctx.translate(-((Wd.len || 20) * 0.55 + 6), 0);
    R.drawGun(ctx, s.id, t);
    ctx.restore();
  }
  ctx.textAlign = 'right';
  ctx.font = `600 13px ${FU}`;
  ctx.fillStyle = HUD.muted;
  if (o) ctx.fillText(`${key('swap')}: ${WEAPONS[o.id].name}`, W - 22, H - 102);
  let gx = rx;
  ctx.textAlign = 'left';
  ctx.font = `700 13px ${FU}`;
  for (const ty of NADE_TYPES) {
    const Gd = GRENADES[ty],
      sel = ty === me.nadeSel,
      n = me.nades[ty] || 0;
    slant(gx - 2, H - 42, 90, 24, 6);
    ctx.fillStyle = sel ? 'rgba(255,182,39,0.2)' : 'rgba(0,0,0,0.35)';
    ctx.fill();
    if (sel) {
      ctx.strokeStyle = HUD.amber;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.globalAlpha = n ? 1 : 0.35;
    ctx.fillStyle = Gd.color;
    ctx.beginPath();
    ctx.arc(gx + 13, H - 30, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = Gd.light;
    ctx.fillRect(gx + 12, H - 39, 3, 3);
    ctx.fillStyle = HUD.paint;
    ctx.fillText(`${Gd.name} ×${n}`, gx + 24, H - 25);
    ctx.globalAlpha = 1;
    gx += 94;
  }
  ctx.textAlign = 'right';
  ctx.font = `600 12px ${FU}`;
  ctx.fillStyle = HUD.dim;
  ctx.fillText(`${key('grenade')} throw    ${key('nade')} switch`, W - 22, H - 48);
}

function drawFfaTimer(W, mm, ss, sorted) {
  const myR = G.roster.get(G.id);
  const x0 = W / 2 - 150;
  panel(x0, 10, 300, 60);
  const rank = sorted.findIndex((p) => p.id === G.id) + 1;
  const rankCol = rank === 1 ? '#ffd23f' : rank === 2 ? '#d6dde6' : rank === 3 ? '#e08b4f' : HUD.paint;
  ctx.textAlign = 'center';
  ctx.font = `800 36px ${FD}`;
  ctx.fillStyle = timerColor();
  ctx.fillText(`${mm}:${ss}`, W / 2, 45);
  ctx.font = `800 28px ${FD}`;
  ctx.fillStyle = rankCol;
  ctx.fillText(`#${rank}`, W / 2 - 104, 42);
  ctx.fillStyle = HUD.paint;
  ctx.fillText(String(myR?.kills ?? 0), W / 2 + 104, 42);
  ctx.font = `600 12px ${FU}`;
  ctx.fillStyle = HUD.muted;
  ctx.fillText(`of ${sorted.length}`, W / 2 - 104, 58);
  ctx.fillText((myR?.kills ?? 0) === 1 ? 'kill' : 'kills', W / 2 + 104, 58);
  ctx.fillText(`Leader ${sorted[0]?.kills ?? 0} / ${G.killLimit}`, W / 2, 60);
  // race to the score limit: the leader's bar, with a tick for you
  const k = Math.min(1, (sorted[0]?.kills ?? 0) / G.killLimit),
    mk = Math.min(1, (myR?.kills ?? 0) / G.killLimit);
  ctx.fillStyle = 'rgba(255,255,255,0.1)';
  ctx.fillRect(x0 + 14, 65, 272, 2);
  ctx.fillStyle = HUD.amber;
  ctx.fillRect(x0 + 14, 65, 272 * k, 2);
  ctx.fillStyle = '#fff';
  ctx.fillRect(x0 + 13 + 272 * mk, 63, 2, 6);
}
function drawTeamTimer(W, mm, ss) {
  panel(W / 2 - 180, 10, 360, 60);
  const myTeam = teamOf(G.id);
  ctx.textAlign = 'center';
  for (let tm = 0; tm < 2; tm++) {
    const x = W / 2 + (tm === 0 ? -115 : 115);
    ctx.font = `800 34px ${FD}`;
    ctx.fillStyle = TEAM_COL[tm];
    ctx.fillText(String(G.ts[tm]), x, 47);
    ctx.font = `700 12px ${FU}`;
    ctx.fillText(TEAM_NAMES[tm] + (tm === myTeam ? ' (you)' : ''), x, 62);
    const k = Math.min(1, G.ts[tm] / G.killLimit);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x - 50, 17, 100, 4);
    ctx.fillStyle = TEAM_COL[tm];
    ctx.fillRect(tm === 0 ? x + 50 - 100 * k : x - 50, 17, 100 * k, 4);
  }
  ctx.font = `800 32px ${FD}`;
  ctx.fillStyle = timerColor();
  ctx.fillText(`${mm}:${ss}`, W / 2, 44);
  ctx.font = `600 12px ${FU}`;
  ctx.fillStyle = HUD.muted;
  ctx.fillText(`First to ${G.killLimit}`, W / 2, 61);
}

function drawKillFeed(t, W, compact) {
  ctx.textAlign = 'right';
  ctx.font = `700 ${compact ? 13 : 14}px ${FU}`;
  // touch: top right, just under the button bar (the action buttons live down by the right stick)
  let ky = settings.fps ? 172 : compact ? touch.topRowBottom + 22 : 32;
  // touch: short entries, flush with the right edge
  const feedRight = compact ? W + 6 : W;
  const feed = G.feed.filter((f) => t - f.t <= 6);
  for (const f of compact ? feed.slice(-2) : feed) {
    const wn = CAUSE_NAMES[f.w] || WEAPONS[f.w]?.name || f.w;
    const parts = compact
      ? f.k && f.k !== f.v
        ? [
            [nameOf(f.k), colorOf(f.k)],
            [f.h ? ' ✦› ' : ' › ', '#cfd6df'],
            [nameOf(f.v), colorOf(f.v)],
          ]
        : [
            [nameOf(f.v), colorOf(f.v)],
            [' ✖', '#cfd6df'],
          ]
      : f.k && f.k !== f.v
        ? [
            [nameOf(f.k), colorOf(f.k)],
            [`  ${wn}${f.h ? ' ✦' : ''}  `, HUD.muted],
            [nameOf(f.v), colorOf(f.v)],
          ]
        : [
            [nameOf(f.v), colorOf(f.v)],
            [`  ${wn}`, HUD.muted],
          ];
    const total = parts.reduce((a, p) => a + ctx.measureText(p[0]).width, 0);
    // entries slide in from the right edge
    const inK = Math.min(1, (t - f.t) / 0.18),
      slideX = (1 - inK) ** 2 * 40;
    const rx = feedRight - 28 - total + slideX,
      ry = ky - 16,
      rw = total + 18,
      rh = 23;
    ctx.globalAlpha = Math.min(1, inK * 2, (6 - (t - f.t)) * 2);
    const mine = f.k === G.id || f.v === G.id;
    slant(rx, ry, rw, rh, 6);
    ctx.fillStyle = mine ? 'rgba(255,182,39,0.24)' : 'rgba(8,11,16,0.66)';
    ctx.fill();
    if (mine) {
      ctx.strokeStyle = 'rgba(255,182,39,0.6)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    slant(rx, ry, 9, rh, 6);
    ctx.fillStyle = f.k ? colorOf(f.k) : '#ff6b5b';
    ctx.fill();
    let x = feedRight - 18 + slideX;
    for (let i = parts.length - 1; i >= 0; i--) {
      ctx.fillStyle = parts[i][1];
      ctx.fillText(parts[i][0], x, ky);
      x -= ctx.measureText(parts[i][0]).width;
    }
    ctx.globalAlpha = 1;
    ky += 27;
  }
}

// banners slam in (oversized, white-hot), hold, then lift away
// sized by the screen's width and height, so landscape phones don't get wall-sized banners
const bannerSize = (b, W) =>
  Math.round(
    (b.size === 'big' ? 60 : b.size === 'small' ? 24 : 36) * Math.max(0.55, Math.min(1, W / 760, innerHeight / 620)),
  );
const bannerStep = (b, fs) => fs * (b.size === 'big' ? 1.25 : 1.1) + 6;
function drawBanners(t, W, H, compact, above = 0) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let bny = H * (compact ? 0.42 : 0.28); // touch: below the kill feed
  // while the death card is up, stack the banners so they end just above it
  if (above) {
    let total = 0;
    for (const b of G.banners) if (t - b.t <= b.dur) total += bannerStep(b, bannerSize(b, W));
    const fs0 = G.banners.find((b) => t - b.t <= b.dur);
    bny = Math.min(bny, above - 14 - total + (fs0 ? bannerSize(fs0, W) / 2 : 0));
  }
  for (const b of G.banners) {
    const age = t - b.t;
    if (age > b.dur) continue;
    const big = b.size === 'big';
    const fs = bannerSize(b, W);
    const inK = Math.min(1, age / 0.16),
      out = Math.max(0, 1 - (b.dur - age) / 0.25);
    const sc = 1 + (1 - inK) ** 2 * (big ? 0.9 : 0.45);
    ctx.save();
    ctx.globalAlpha = Math.min(1, age * 12) * (1 - out);
    ctx.translate(W / 2, bny - out * 14);
    ctx.scale(sc, sc);
    ctx.transform(1, 0, -0.16, 1, 0, 0); // lean forward like the logo
    ctx.font = `900 ${fs}px ${FD}`;
    const tw = ctx.measureText(b.text).width;
    if (big) {
      ctx.fillStyle = 'rgba(8,11,16,0.62)';
      ctx.fillRect(-tw / 2 - 26, -fs * 0.52, tw + 52, fs * 1.04);
      ctx.fillStyle = b.color;
      ctx.fillRect(-tw / 2 - 26, fs * 0.52 - 3, tw + 52, 3);
    }
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, fs * 0.1);
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.strokeText(b.text, 0, 0);
    ctx.fillStyle = b.color;
    ctx.fillText(b.text, 0, 0);
    if (inK < 1) {
      ctx.globalAlpha *= 1 - inK;
      ctx.fillStyle = '#fff';
      ctx.fillText(b.text, 0, 0);
    }
    ctx.restore();
    bny += bannerStep(b, fs);
  }
  ctx.textBaseline = 'alphabetic';
}

// "[E] Swap for Ripper": the key drawn as a keycap
function drawPrompt(cx, y, k, text) {
  ctx.font = `700 15px ${FU}`;
  const kw = Math.max(22, ctx.measureText(k).width + 12);
  ctx.font = `700 17px ${FU}`;
  const tw = ctx.measureText(text).width;
  const w = kw + 10 + tw + 28,
    x = cx - w / 2;
  panel(x, y - 22, w, 34, 'rgba(255,182,39,0.45)');
  ctx.fillStyle = HUD.paint;
  ctx.beginPath();
  ctx.roundRect(x + 14, y - 16, kw, 22, 3);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(x + 14, y + 4, kw, 2);
  ctx.textAlign = 'center';
  ctx.font = `700 15px ${FU}`;
  ctx.fillStyle = '#1a1410';
  ctx.fillText(k, x + 14 + kw / 2, y);
  ctx.textAlign = 'left';
  ctx.font = `700 17px ${FU}`;
  ctx.fillStyle = HUD.soft;
  ctx.fillText(text, x + 14 + kw + 10, y + 1);
  ctx.textAlign = 'center';
}

const DEATH_UP = 56; // the death card's top edge above the screen's middle, before scaling
const deathK = (H) => Math.max(0.7, Math.min(1, H / 560)); // short (landscape phone) screens get a smaller card
// while dead: a dark band naming who got you and with what, and a respawn bar
function drawDeathCard(me, t, W, H) {
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(-safe.l, -safe.t, innerWidth, innerHeight);
  const byOther = me.killer && me.killer !== G.id;
  const kc = byOther ? colorOf(me.killer) : me.deathAt ? HUD.red : HUD.amber;
  const head = byOther ? 'Downed by' : me.deathAt ? 'You went down' : 'Spawning';
  const name = byOther ? nameOf(me.killer) : me.deathAt ? 'Wasted' : 'Get ready';
  const cause = me.deathAt && me.killW ? CAUSE_NAMES[me.killW] || WEAPONS[me.killW]?.name || '' : '';
  const inK = Math.min(1, (t - (me.deathAt || 0)) / 0.25);
  // drawn around the screen centre in card units (scaled by dk)
  const dk = deathK(H),
    hw = W / 2 / dk,
    bandH = 124,
    y0 = -DEATH_UP;
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(dk, dk);
  const g = ctx.createLinearGradient(-hw, 0, hw, 0);
  g.addColorStop(0, 'rgba(8,11,16,0)');
  g.addColorStop(0.22, 'rgba(8,11,16,0.86)');
  g.addColorStop(0.78, 'rgba(8,11,16,0.86)');
  g.addColorStop(1, 'rgba(8,11,16,0)');
  ctx.globalAlpha = inK;
  ctx.fillStyle = g;
  ctx.fillRect(-hw, y0, hw * 2, bandH);
  const g2 = ctx.createLinearGradient(-hw, 0, hw, 0);
  g2.addColorStop(0.15, rgbaHex(kc, 0));
  g2.addColorStop(0.5, rgbaHex(kc, 0.9));
  g2.addColorStop(0.85, rgbaHex(kc, 0));
  ctx.fillStyle = g2;
  ctx.fillRect(-hw, y0, hw * 2, 2);
  ctx.fillRect(-hw, y0 + bandH - 2, hw * 2, 2);
  ctx.textAlign = 'center';
  ctx.font = `600 16px ${FU}`;
  ctx.fillStyle = HUD.muted;
  ctx.fillText(head, 0, y0 + 28);
  // touch: keep it between the minimap side and the button column
  const room = (W - 40) / dk; // touch: the action buttons fade back while you're dead
  let fs = Math.round(54 * Math.max(0.6, Math.min(1, W / 760)));
  ctx.font = `900 ${fs}px ${FD}`;
  const tw = ctx.measureText(name).width;
  if (tw > room) {
    fs = Math.max(18, Math.floor((fs * room) / tw));
    ctx.font = `900 ${fs}px ${FD}`;
  }
  ctx.save();
  ctx.translate(0, y0 + 74);
  const sc = 1 + (1 - inK) ** 2 * 0.4;
  ctx.scale(sc, sc);
  ctx.transform(1, 0, -0.14, 1, 0, 0);
  ctx.fillStyle = kc;
  ctx.fillText(name, 0, 0);
  ctx.restore();
  if (me.deathAt) {
    if (cause) {
      // what got you, and how close you came to getting them
      const how = `${cause}${me.killH ? ', headshot' : ''}`,
        hp = byOther && me.killerHp > 0 ? `${Math.ceil(me.killerHp)} health left` : '';
      ctx.font = `600 15px ${FU}`;
      const w1 = ctx.measureText(how).width,
        gap = hp ? 14 : 0,
        sx = -(w1 + gap + ctx.measureText(hp).width) / 2;
      ctx.textAlign = 'left';
      ctx.fillStyle = HUD.paint;
      ctx.fillText(how, sx, y0 + 96);
      ctx.fillStyle = HUD.hp(me.killerHp);
      ctx.fillText(hp, sx + w1 + gap, y0 + 96);
    }
    const left = Math.max(0, 3 - (t - me.deathAt)),
      bw = Math.min(260, room - 80),
      bx = -bw / 2,
      byy = y0 + 106;
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(bx, byy, bw, 4);
    ctx.fillStyle = HUD.amber;
    ctx.fillRect(bx, byy, bw * (1 - left / 3), 4);
    ctx.textAlign = 'left';
    ctx.font = `700 13px ${FU}`;
    ctx.fillStyle = HUD.soft;
    ctx.fillText(`${left.toFixed(1)}s`, bx + bw + 10, byy + 6);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}
const hexA = new Map();
function rgbaHex(hex, a) {
  const key = hex + a;
  let v = hexA.get(key);
  if (!v) {
    const n = parseInt(hex.slice(1).padEnd(6, '0').slice(0, 6), 16);
    v = `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
    if (hexA.size > 200) hexA.clear();
    hexA.set(key, v);
  }
  return v;
}

function drawMinimap(cx, cy, scale, compact) {
  const map = G.map,
    s = Math.min(1.7, (compact ? 112 : 170) / map.w),
    w = map.w * s,
    h = map.h * s,
    x = 14,
    y = 14;
  panel(x - 6, y - 6, w + 12, h + 12);
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = 0.88;
  ctx.drawImage(G.minimap, x, y, w, h);
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = true;
  const k = s / TILE;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1;
  const vw = G.viewW,
    vh = innerHeight / scale;
  ctx.strokeRect(x + (cx - vw / 2) * k, y + (cy - vh / 2) * k, vw * k, vh * k);
  ctx.restore();
  for (const pk of G.pickups.values())
    if (pk.active) {
      ctx.fillStyle = pk.type === 'hp' ? '#5ee06a' : '#ffd166';
      ctx.fillRect(x + pk.x * k - 1, y + pk.y * k - 1, 2, 2);
    }
  for (const o of G.others.values())
    if (o.alive) {
      ctx.fillStyle = o.color || '#f55';
      ctx.beginPath();
      ctx.arc(x + o.x * k, y + o.y * k, o.mate ? 3 : 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  if (G.me.alive) {
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = HUD.amber;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x + G.me.x * k, y + G.me.y * k, 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  mmRight = x + w;
  return y + h + 6;
}
let mmRight = 0;

// nearest weapon on the ground within reach (for the pickup prompt / touch button)
function nearPickup() {
  const me = G.me,
    s0 = me.slots[0];
  let near = null,
    bd = 52;
  for (const pk of G.pickups.values()) {
    if (!pk.active || pk.type !== 'wpn') continue;
    const d = Math.hypot(pk.x - me.x, pk.y - me.y);
    if (d < bd) {
      bd = d;
      near = pk;
    }
  }
  if (!near || !s0) return null;
  const nw = WEAPONS[near.weapon];
  const useful = near.weapon !== s0.id || s0.mag < nw.mag || (nw.reserve !== Infinity && s0.reserve < nw.reserve);
  return useful ? near : null;
}

// Touch HUD timer: slim, and shrunk further if it would touch the minimap or the top-right buttons.
const timerColor = () => (G.state === 'ended' ? HUD.soft : G.timeLeft < 30 ? '#ff6b5b' : HUD.paint);

function drawCompactTimer(W, mm, ss, sorted) {
  const tdm = G.mode === 'tdm',
    half = tdm ? 104 : 78;
  const room = Math.min(W / 2 - mmRight - 8, W / 2 - touch.topRowWidth - 8);
  const k = Math.max(0.6, Math.min(1, room / half));
  ctx.save();
  ctx.translate(W / 2, 8);
  ctx.scale(k, k);
  panel(-half, 0, half * 2, 46);
  ctx.textAlign = 'center';
  ctx.font = `800 26px ${FD}`;
  ctx.fillStyle = timerColor();
  ctx.fillText(`${mm}:${ss}`, 0, 26);
  if (tdm) {
    const myTeam = teamOf(G.id);
    for (let tm = 0; tm < 2; tm++) {
      const x = tm === 0 ? -66 : 66;
      ctx.font = `800 28px ${FD}`;
      ctx.fillStyle = TEAM_COL[tm];
      ctx.fillText(String(G.ts[tm]), x, 27);
      ctx.font = `700 10px ${FU}`;
      ctx.fillText(tm === myTeam ? 'You' : TEAM_NAMES[tm], x, 40);
    }
    ctx.font = `600 11px ${FU}`;
    ctx.fillStyle = HUD.muted;
    ctx.fillText(`to ${G.killLimit}`, 0, 40);
  } else {
    const myR = G.roster.get(G.id),
      rank = sorted.findIndex((p) => p.id === G.id) + 1;
    ctx.font = `700 11.5px ${FU}`;
    ctx.fillStyle = rank === 1 ? '#ffd23f' : HUD.muted;
    ctx.fillText(
      `#${rank} of ${sorted.length}   ${myR?.kills ?? 0} kills   lead ${sorted[0]?.kills ?? 0}/${G.killLimit}`,
      0,
      40,
    );
  }
  ctx.restore();
}

// Touch HUD: one small panel under the minimap, so thumbs never cover health or ammo.
function drawCompactStatus(me, s, o, t, y) {
  const x = 14,
    w = 176;
  const lowPulse = me.alive && me.hp <= 25 && (t * 4) % 1 < 0.5;
  panel(x - 6, y, w + 12, s ? 74 : 38, lowPulse ? 'rgba(255,75,62,0.85)' : undefined, HUD.hp(me.hp));
  bar(
    x,
    y + 8,
    w,
    12,
    Math.max(0, me.hp) / MAX_HP,
    HUD.hp(me.hp),
    Math.ceil(Math.max(0, me.hp)),
    Math.max(0, me.hpTrail) / MAX_HP,
  );
  const stunned = t < me.stunUntil;
  segBar(x, y + 24, w, 6, me.fuel / FUEL_MAX, stunned ? '#5fd0ff' : me.fuel < 20 ? HUD.thrust : HUD.fuel, 12);
  if (!s) return y + 38;
  const Wd = WEAPONS[s.id];
  ctx.textAlign = 'left';
  ctx.font = `700 13px ${FU}`;
  ctx.fillStyle = HUD.amber;
  ctx.fillText(Wd.name, x, y + 47);
  ctx.textAlign = 'right';
  ctx.font = `800 22px ${FD}`;
  ctx.fillStyle = s.mag === 0 ? HUD.red : s.mag <= Wd.mag * 0.25 ? HUD.amber : HUD.paint;
  ctx.fillText(`${s.mag}`, x + w - 34, y + 49);
  ctx.font = `600 12px ${FU}`;
  ctx.fillStyle = HUD.muted;
  ctx.fillText(`/ ${s.reserve < 0 ? '∞' : s.reserve}`, x + w, y + 48);
  ctx.textAlign = 'left';
  ctx.font = `600 12px ${FU}`;
  const Gd = GRENADES[me.nadeSel];
  let line = `${Gd.name} ×${me.nades[me.nadeSel] || 0}`;
  if (o) line += `   ⇄ ${WEAPONS[o.id].name}`;
  if (s.mag === 0 && !me.reloadEnd && me.alive && (t * 3) % 1 < 0.6) {
    ctx.fillStyle = '#ff6b5b';
    line = s.reserve === 0 ? 'No ammo: swap ⇄' : 'Tap ⟳ to reload';
  } else ctx.fillStyle = '#c9d5e2';
  ctx.fillText(line, x, y + 65);
  return y + 74;
}

// Tab scoreboard, and the match-over results screen
// Final-kill replay: film bars with who got whom; the line across the lower bar is the clip's progress
const filmBar = (H) => Math.max(40, Math.min(84, H * 0.12));
function drawReplayHud(W, H) {
  const r = G.replay,
    { k, v, w, h } = r.kill,
    inK = 1 - (1 - Math.min(1, r.age / 0.3)) ** 3,
    bh = filmBar(H),
    pad = Math.max(16, W * 0.025),
    L = safe.l + pad,
    Rt = W - safe.r - pad;
  // cut in from black, and a flash as the kill lands
  const flash = r.killed ? Math.max(0, 1 - (r.t - r.kill.t) / 0.1) * 0.35 : 0;
  if (r.age < 0.25 || flash > 0) {
    ctx.fillStyle = flash > 0 ? `rgba(255,244,220,${flash})` : `rgba(0,0,0,${1 - r.age / 0.25})`;
    ctx.fillRect(0, 0, W, H);
  }
  const top = -bh * (1 - inK),
    bot = H - bh * inK;
  ctx.fillStyle = '#07090d';
  ctx.fillRect(0, top, W, bh);
  ctx.fillRect(0, bot, W, bh + 1);
  ctx.fillStyle = 'rgba(238,232,220,0.14)';
  ctx.fillRect(0, bot, W, 2);
  ctx.fillStyle = HUD.amber;
  ctx.fillRect(0, bot, W * r.progress, 2);

  ctx.textBaseline = 'middle';
  const fs = Math.round(bh * 0.52),
    small = Math.round(Math.max(13, bh * 0.24)),
    lean = (text, x, y, col, size) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.transform(1, 0, -0.14, 1, 0, 0);
      ctx.font = `900 ${size}px ${FD}`;
      ctx.fillStyle = col;
      ctx.fillText(text, 0, 0);
      const tw = ctx.measureText(text).width;
      ctx.restore();
      return tw;
    };
  ctx.textAlign = 'left';
  lean('Final kill', L, top + bh / 2 + 1, HUD.amber, fs);
  ctx.textAlign = 'right';
  ctx.font = `600 ${small}px ${FU}`;
  if (r.age > 0.8) {
    ctx.fillStyle = HUD.muted;
    const dev = input.device;
    ctx.fillText(dev === 'touch' ? 'Tap to skip' : dev === 'pad' ? 'Fire to skip' : 'Click to skip', Rt, top + bh / 2);
  }
  const cause = `${CAUSE_NAMES[w] || WEAPONS[w]?.name || ''}${h ? ', headshot' : ''}`,
    y = bot + bh / 2 + 1;
  ctx.fillStyle = HUD.paint;
  ctx.fillText(cause, Rt, y);
  const room = Rt - L - ctx.measureText(cause).width - 24;
  const a = k === G.id ? 'You' : nameOf(k),
    b = v === G.id ? 'you' : nameOf(v);
  // shrink long names instead of running into the weapon
  ctx.font = `900 ${fs}px ${FD}`;
  const need = ctx.measureText(a + b).width + bh * 1.4;
  const ns = Math.max(14, Math.floor(fs * Math.min(1, room / need)));
  ctx.textAlign = 'left';
  let x = L + lean(a, L, y, colorOf(k), ns) + bh * 0.18;
  ctx.font = `600 ${small}px ${FU}`;
  ctx.fillStyle = HUD.muted;
  ctx.fillText('took out', x, y);
  x += ctx.measureText('took out').width + bh * 0.2;
  lean(b, x, y, colorOf(v), ns);
  ctx.textBaseline = 'alphabetic';
}

// up to three things worth a mention, from the final table
function awards(list) {
  const best = (f) => list.reduce((a, p) => ((p[f] || 0) > (a?.[f] || 0) ? p : a), null);
  const dmg = best('dmg'),
    heads = best('heads'),
    run = best('best');
  const out = [];
  if (dmg) out.push({ p: dmg, what: 'Most damage', n: dmg.dmg.toLocaleString('en') });
  if (heads) out.push({ p: heads, what: 'Most headshots', n: String(heads.heads) });
  if (run?.best > 1) out.push({ p: run, what: 'Longest run', n: `${run.best} kills` });
  return out;
}

const shortScreen = matchMedia('(max-height: 520px) and (min-width: 600px)'); // same query as the vote bar in style.css
function drawScoreboard() {
  const fullW = innerWidth - safe.l - safe.r,
    H = innerHeight - safe.t - safe.b; // drawn inside the HUD's safe-area offset
  const ended = resultsUp();
  const list =
    ended && G.standings
      ? G.standings
      : [...G.roster.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  const tdm = G.mode === 'tdm';
  const age = ended ? G.t - G.resultsAt : 9;
  if (ended) {
    ctx.fillStyle = `rgba(6,9,13,${0.6 * Math.min(1, age * 3)})`;
    ctx.fillRect(-safe.l, -safe.t, innerWidth, innerHeight);
  }
  const groups = tdm ? [0, 1].map((tm) => list.filter((p) => p.team === tm)) : [list];
  // landscape phones: the vote sits beside the table instead of under it, so the table can be read
  const vote = ended && G.vote ? $('voteBar') : null,
    side = !!vote && shortScreen.matches,
    tight = ended && shortScreen.matches;
  const W = side ? fullW - vote.offsetWidth - 12 : fullW;
  const rowH = tight ? 27 : 30;
  const rows = groups.reduce((a, g) => a + g.length, 0) + (tdm ? 2 : 0);
  const headH = ended ? (tight ? 86 : 104) : 78;
  const availH = H - (vote && !side ? vote.offsetHeight + 28 : 0);
  const pw = Math.min(640, W - (side ? 20 : 40));
  let ph = headH + 30 + rows * rowH + 14;
  const prizes = ended && G.standings ? awards(list) : [],
    prizeH = 62;
  const showPrizes = prizes.length > 0 && pw > 420 && ph + prizeH < (availH - 16) * 1.12;
  if (showPrizes) ph += prizeH;
  const x = W / 2 - pw / 2;
  let y = Math.max(tight ? 8 : 16, (availH - ph) / 2);
  const fit = Math.min(1, (availH - 16) / ph);
  ctx.save();
  if (fit < 1) {
    ctx.translate(W / 2, 8);
    ctx.scale(fit, fit);
    ctx.translate(-W / 2, -8);
    y = 8;
  }
  // the plate drops in when the match ends
  const drop = ended ? (1 - Math.min(1, age / 0.3)) ** 3 * 30 : 0;
  ctx.translate(0, -drop);
  ctx.globalAlpha = ended ? Math.min(1, age * 4) : 1;
  platePath(x, y, pw, ph, 16);
  ctx.fillStyle = 'rgba(17,22,30,0.95)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(238,232,220,0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.save();
  platePath(x, y, pw, ph, 16);
  ctx.clip();
  ctx.fillStyle = hazard();
  ctx.fillRect(x, y, pw, 5);
  ctx.restore();

  ctx.textAlign = 'center';
  let rank = 0,
    myRank = 0;
  list.forEach((p, i) => {
    if (p.id === G.id) myRank = i + 1;
  });
  if (ended) {
    let title = 'Match over',
      col = HUD.amber;
    if (tdm) {
      title = G.winTeam >= 0 ? `${TEAM_NAMES[G.winTeam]} team wins` : 'Draw';
      if (G.winTeam >= 0) col = TEAM_COL[G.winTeam];
    } else if (list[0]) {
      title = `${list[0].name} wins`;
      col = list[0].color || HUD.amber;
    }
    const k = Math.min(1, Math.max(0, age - 0.1) / 0.22);
    ctx.save();
    ctx.translate(W / 2, y + (tight ? 48 : 60));
    const sc = 1 + (1 - k) ** 2 * 0.7;
    ctx.scale(sc, sc);
    ctx.transform(1, 0, -0.14, 1, 0, 0);
    let fs = tight ? 42 : 50;
    ctx.font = `900 ${fs}px ${FD}`;
    const tw = ctx.measureText(title).width;
    if (tw > pw - 40) {
      fs = Math.floor((fs * (pw - 40)) / tw);
      ctx.font = `900 ${fs}px ${FD}`;
    }
    ctx.globalAlpha = Math.min(1, age * 4) * Math.min(1, k * 3);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.strokeText(title, 0, 0);
    ctx.fillStyle = col;
    ctx.fillText(title, 0, 0);
    if (k < 1) {
      ctx.globalAlpha *= 1 - k;
      ctx.fillStyle = '#fff';
      ctx.fillText(title, 0, 0);
    }
    ctx.restore();
    ctx.globalAlpha = Math.min(1, age * 4);
    let you = '';
    if (tdm) {
      const mt = teamOf(G.id);
      you = G.winTeam < 0 ? 'Nobody takes it' : mt === G.winTeam ? 'Your team won' : 'Your team lost';
    } else if (myRank) you = `You placed #${myRank} of ${list.length}`;
    const next = `Next match in ${Math.max(0, Math.ceil(G.endAt - G.t))}s`;
    ctx.font = `700 16px ${FU}`;
    const w1 = ctx.measureText(you).width;
    ctx.font = `600 15px ${FU}`;
    const w2 = ctx.measureText(next).width;
    const gap = you ? 22 : 0,
      sx = W / 2 - (w1 + gap + w2) / 2;
    ctx.textAlign = 'left';
    ctx.font = `700 16px ${FU}`;
    ctx.fillStyle = myRank === 1 || (tdm && teamOf(G.id) === G.winTeam) ? '#ffd23f' : HUD.paint;
    const ly = y + (tight ? 73 : 88);
    ctx.fillText(you, sx, ly);
    ctx.font = `600 15px ${FU}`;
    ctx.fillStyle = HUD.muted;
    ctx.fillText(next, sx + w1 + gap, ly);
  } else {
    ctx.font = `800 32px ${FD}`;
    ctx.fillStyle = HUD.amber;
    ctx.fillText(`Room ${G.room}`, W / 2, y + 44);
    ctx.font = `600 14px ${FU}`;
    ctx.fillStyle = HUD.muted;
    ctx.fillText(
      `${tdm ? 'Team deathmatch' : 'Free-for-all'} on ${G.map.name}, first to ${G.killLimit}`,
      W / 2,
      y + 66,
    );
  }
  // the final table also has damage dealt
  const showDmg = ended && !!G.standings && pw > 420,
    col = tight ? 62 : 74,
    cDmg = x + pw - 24,
    cR = showDmg ? cDmg - col - 6 : cDmg,
    cD = cR - col,
    cK = cD - col;
  let ry = y + headH;
  ctx.font = `600 13px ${FU}`;
  ctx.fillStyle = HUD.dim;
  ctx.textAlign = 'left';
  ctx.fillText('Player', x + 62, ry + 16);
  ctx.textAlign = 'right';
  ctx.fillText('Kills', cK, ry + 16);
  ctx.fillText('Deaths', cD, ry + 16);
  ctx.fillText('K/D', cR, ry + 16);
  if (showDmg) ctx.fillText('Damage', cDmg, ry + 16);
  ctx.fillStyle = 'rgba(238,232,220,0.1)';
  ctx.fillRect(x + 16, ry + 24, pw - 32, 1);
  ry += 30;
  let rowI = 0;
  const baseA = ctx.globalAlpha;
  groups.forEach((g, gi) => {
    rank = 0;
    if (tdm) {
      ctx.textAlign = 'left';
      ctx.font = `800 20px ${FD}`;
      ctx.fillStyle = TEAM_COL[gi];
      ctx.fillText(`${TEAM_NAMES[gi]} team   ${G.ts[gi]}`, x + 20, ry + 21);
      ry += rowH;
    }
    for (const p of g) {
      rank++;
      // results rows arrive one after another
      const ra = ended ? Math.max(0, Math.min(1, (age - 0.3 - rowI * 0.045) / 0.2)) : 1;
      rowI++;
      if (ra <= 0) {
        ry += rowH;
        continue;
      }
      ctx.save();
      ctx.globalAlpha = baseA * ra;
      ctx.translate((1 - ra) ** 2 * 40, 0);
      if (p.id === G.id) {
        slant(x + 10, ry + 1, pw - 20, rowH - 4, 6);
        ctx.fillStyle = 'rgba(255,182,39,0.16)';
        ctx.fill();
        ctx.fillStyle = HUD.amber;
        ctx.fillRect(x + 10, ry + 1, 3, rowH - 4);
      }
      const mid = ry + rowH / 2 + 5;
      ctx.textAlign = 'left';
      ctx.font = `800 21px ${FD}`;
      ctx.fillStyle = rank === 1 ? '#ffd23f' : rank === 2 ? '#d6dde6' : rank === 3 ? '#e08b4f' : HUD.dim;
      ctx.fillText(String(rank), x + 22, mid + 1);
      slant(x + 44, ry + 7, 11, rowH - 14, 4);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.font = `700 16px ${FU}`;
      ctx.fillStyle = HUD.paint;
      ctx.fillText(p.name, x + 62, mid);
      ctx.textAlign = 'right';
      ctx.font = `800 22px ${FD}`;
      ctx.fillText(String(p.kills), cK, mid + 1);
      ctx.font = `700 20px ${FD}`;
      ctx.fillStyle = HUD.muted;
      ctx.fillText(String(p.deaths), cD, mid + 1);
      const kd = (p.kills / Math.max(1, p.deaths)).toFixed(2);
      ctx.fillStyle = p.kills > 0 && p.kills >= p.deaths ? '#7ee08a' : HUD.muted;
      ctx.fillText(kd, cR, mid + 1);
      if (showDmg) {
        ctx.fillStyle = HUD.paint;
        ctx.fillText(String(p.dmg ?? 0), cDmg, mid + 1);
      }
      ctx.restore();
      ry += rowH;
    }
  });
  if (showPrizes) {
    ctx.globalAlpha = baseA * Math.max(0, Math.min(1, (age - 0.5 - rowI * 0.045) / 0.25));
    ctx.fillStyle = 'rgba(238,232,220,0.1)';
    ctx.fillRect(x + 16, ry + 6, pw - 32, 1);
    const cw = (pw - 40) / 3;
    ctx.textAlign = 'left';
    prizes.forEach(({ p, what, n }, i) => {
      const px = x + 22 + i * cw;
      ctx.font = `600 13px ${FU}`;
      ctx.fillStyle = HUD.dim;
      ctx.fillText(what, px, ry + 28);
      ctx.font = `800 20px ${FD}`;
      ctx.fillStyle = p.id === G.id ? '#ffd23f' : HUD.paint;
      ctx.fillText(n, px, ry + 51);
      const nx = px + ctx.measureText(n).width + 8;
      ctx.font = `700 14px ${FU}`;
      ctx.fillStyle = p.color;
      ctx.fillText(p.id === G.id ? 'You' : p.name, nx, ry + 50, px + cw - nx - 10);
    });
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

// HUD plate: two cut corners (top right, bottom left), like the menu panels
function platePath(x, y, w, h, c) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w - c, y);
  ctx.lineTo(x + w, y + c);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + c, y + h);
  ctx.lineTo(x, y + h - c);
  ctx.closePath();
}
// a parallelogram leaning forward by `k` px
function slant(x, y, w, h, k) {
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - k, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
}
function panel(x, y, w, h, borderCol = 'rgba(238,232,220,0.16)', accent = null) {
  const c = Math.min(10, h / 4);
  platePath(x, y, w, h, c);
  ctx.fillStyle = 'rgba(12,16,22,0.76)';
  ctx.fill();
  ctx.strokeStyle = borderCol;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fillRect(x + 1, y + 1, Math.max(0, w - c - 2), 1);
  if (accent) {
    ctx.fillStyle = accent;
    ctx.fillRect(x, y, 3, h - c);
  }
}
function label(text, x, y) {
  ctx.textAlign = 'left';
  ctx.font = `600 12px ${FU}`;
  ctx.fillStyle = HUD.muted;
  ctx.fillText(text, x, y);
}
function bar(x, y, w, h, k, color, text, trailK) {
  const ck = Math.max(0, Math.min(1, k));
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(x, y, w, h);
  // recent damage shows as a pale strip that drains after the bar
  if (trailK !== undefined) {
    const tk = Math.max(ck, Math.min(1, trailK));
    if (tk > ck) {
      ctx.fillStyle = 'rgba(255,236,214,0.78)';
      ctx.fillRect(x + w * ck, y, w * (tk - ck), h);
    }
  }
  if (ck > 0) {
    const fw = Math.max(3, w * ck),
      hi = Math.max(1, Math.floor(h * 0.35));
    ctx.fillStyle = color;
    ctx.fillRect(x, y, fw, h);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(x, y, fw, hi);
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(x, y + h - hi, fw, hi);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  for (let i = 1; i < 4; i++) ctx.fillRect(Math.round(x + (w * i) / 4), y, 1, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  if (text !== undefined) {
    ctx.font = `800 ${h + 2}px ${FD}`;
    ctx.textAlign = 'right';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.strokeText(String(text), x + w - 5, y + h - 1);
    ctx.fillStyle = '#fff';
    ctx.fillText(String(text), x + w - 5, y + h - 1);
  }
}
// slanted segments (the jet fuel gauge); a partly used segment dims instead of shrinking
function segBar(x, y, w, h, k, color, n = 16) {
  const gap = 2,
    sw = (w - gap * (n - 1)) / n,
    lit = Math.max(0, Math.min(1, k)) * n;
  for (let i = 0; i < n; i++) {
    const sx = x + i * (sw + gap),
      f = Math.max(0, Math.min(1, lit - i));
    slant(sx, y, sw, h, 2);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fill();
    if (f > 0) {
      ctx.globalAlpha = 0.3 + 0.7 * f;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
}

// --- menu background: slow fly-over of a random map
let idle = null;
function drawIdle(t) {
  if (!idle) {
    const m = getMap(MAP_LIST[Math.floor(Math.random() * MAP_LIST.length)].id);
    idle = { map: m, world: new R.WorldRenderer(m) };
  }
  const { map, world } = idle;
  const scale = CW / 1800;
  world.setScale(scale);
  const cx = 900 + (Math.sin(t * 0.05) * 0.5 + 0.5) * Math.max(0, map.pw - 1800);
  const cy = Math.max(CH / scale / 2, map.ph - CH / scale / 2 - 200);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  world.drawBackground(ctx, { x: cx, y: cy }, CW, CH, t);
  ctx.setTransform(scale, 0, 0, scale, Math.round(CW / 2 - cx * scale), Math.round(CH / 2 - cy * scale));
  const hw = 950,
    hh = CH / scale / 2 + 40;
  world.drawWorld(ctx, cx - hw, cy - hh, cx + hw, cy + hh, t);
  world.drawLights(ctx, cx - hw, cy - hh, cx + hw, cy + hh, t);
}
function drawConnecting() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0e131a';
  ctx.fillRect(0, 0, CW, CH);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = HUD.paint;
  ctx.font = `800 30px ${FD}`;
  ctx.textAlign = 'center';
  ctx.fillText(G.rejoin ? 'Connection lost. Reconnecting…' : 'Connecting…', innerWidth / 2, innerHeight / 2);
  ctx.font = `600 15px ${FU}`;
  ctx.fillStyle = HUD.muted;
  const how =
    input.device === 'touch'
      ? 'Tap here to cancel'
      : input.device === 'pad'
        ? 'Press Start to cancel'
        : 'Esc to cancel';
  ctx.fillText(how, innerWidth / 2, innerHeight / 2 + 30);
}
canvas.addEventListener('pointerup', () => {
  if (G && !G.map && performance.now() - G.connectAt > 1500) leaveGame();
}); // the "Tap here to cancel" above

// --- chat
function openChat(fromTap = false) {
  G.chatOpen = true;
  input.typing = true;
  input.keys.clear();
  $('chatbox').classList.remove('hidden');
  const el = $('chatInput');
  el.value = '';
  el.placeholder = input.device === 'touch' ? 'Say something…' : 'Say something… (Enter to send, Esc to cancel)';
  if (fromTap) el.focus();
  else setTimeout(() => el.focus(), 0); // key press: wait so the Enter isn't typed
}
const canChat = () => G && !G.paused && !G.chatOpen && G.t > 0.5;
touch.onChat = () => {
  if (canChat()) openChat(true);
};
function closeChat() {
  if (!G) return;
  G.chatOpen = false;
  input.typing = false;
  $('chatbox').classList.add('hidden');
  $('chatInput').blur();
  canvas.focus();
}
// a form, so phone keyboards' Send / Go key submits too
$('chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const m = $('chatInput').value.trim();
  if (m) send({ t: 'chat', m });
  closeChat();
});
$('chatInput').addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') closeChat();
});
$('chatClose').addEventListener('click', () => closeChat());
// tapping the game while typing closes chat (Android's back key hides the keyboard but keeps the box focused)
canvas.addEventListener('pointerdown', () => {
  if (G?.chatOpen) closeChat();
});
// keyboard dismissed / tapped elsewhere: cancel
$('chatInput').addEventListener('blur', () => {
  if (G?.chatOpen)
    setTimeout(() => {
      if (G?.chatOpen && document.activeElement !== $('chatInput')) closeChat();
    }, 150);
});

// closing the tab or navigating away is a real goodbye (an app switch is not: that only hides the page)
addEventListener('pagehide', () => {
  try {
    if (G?.ws?.readyState === 1) G.ws.send('{"t":"leave"}');
  } catch {
    /* socket already closed */
  }
});

// Android Back gesture / browser Back during a match: pause (and re-arm) instead of leaving the page
addEventListener('popstate', () => {
  if (!G || !G.joined) return;
  history.pushState({ jetstrike: 1 }, '', location.href);
  if (!G.paused) setPaused(true);
});

requestAnimationFrame(frame);
// keep simulating when the browser throttles animation frames during an active match
setInterval(() => {
  if (G && performance.now() - lastFrameMs > 120) frame();
}, 100);

// debug handle for the browser console
window.jetstrike = () => G;
