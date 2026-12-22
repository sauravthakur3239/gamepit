// Throttle Brawl: motorcycle combat racing. Game flow, career and saving, camera, HUD, menus and the render loop.
import * as THREE from 'three';
import {
  TRACKS,
  BIKES,
  LEVELS,
  LEVEL_INFO,
  PRIZE_SHARE,
  QUALIFY,
  START_MONEY,
  RIVALS,
  FIELD,
  NITRO_TIME,
  fineFor,
  repairFor,
} from './sim/data.js';
import { Track } from './sim/track.js';
import { Layout } from './sim/layout.js';
import { RaceSim, makeRoster } from './sim/race.js';
import { World } from './world.js';
import { RaceView } from './view.js';
import { BikeModel, createEnvMap } from './models.js';
import { Input } from './input.js';
import { Online } from './online.js';
import {
  packMotion,
  unpackMotion,
  unpackServerOwned,
  MAX_HUMANS,
  WEAPON_LIST,
  newCode,
  roomCode,
  cleanName,
} from './sim/net.js';
import { unlockAudio, holdAudio, updateAudio, sfx, silence, isMuted, setMuted, getVolume, setVolume } from './audio.js';
import { focusMain, moveFocus, pressFocused } from './menunav.js';
import { clamp, damp, lerp, fmtMoney, fmtKm, fmtTime, ordinal } from './sim/util.js';

const $ = (id) => document.getElementById(id);
const DEV = new URLSearchParams(location.search).has('dev');
const coarseQuery = matchMedia('(pointer: coarse)');
let mobile = coarseQuery.matches;
// a phone held upright gets the "turn your phone" overlay instead of the race
const uprightQuery = matchMedia('(orientation: portrait) and (pointer: coarse)');
const SAVE_KEY = 'throttlebrawl.save.v1';
const SETTINGS_KEY = 'throttlebrawl.settings';
const BIKE_KEY = 'throttlebrawl.onlineBike';
const NAME_KEY = 'throttlebrawl.name';
document.body.classList.toggle('touch', mobile);
coarseQuery.addEventListener?.('change', (e) => {
  mobile = e.matches;
  document.body.classList.toggle('touch', mobile);
  if (mode === 'race') {
    $('touch').classList.toggle('hidden', !mobile || !race?.local);
    input.autoGas = mobile && settings.gas === '1';
  }
});

// ---------- safe storage ----------
function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) ?? fallback) : fallback;
  } catch {
    return fallback;
  }
}
function readStr(key) {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}
function writeStr(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    /* ignore quota/private mode errors */
  }
}

// ---------- settings ----------
const settings = Object.assign({ quality: 'auto', mirror: 'auto', gas: '1', camMode: '0' }, readJson(SETTINGS_KEY, {}));
const saveSettings = () => writeStr(SETTINGS_KEY, JSON.stringify(settings));
let quality = 2;
function resolveQuality() {
  // Start Auto at Medium (1) on mobile instead of Low (0) so phones stay crisp by default
  const q = settings.quality === 'auto' ? (mobile ? 1 : 2) : Number(settings.quality);
  quality = Number.isFinite(q) ? clamp(q | 0, 0, 2) : 2;
}
resolveQuality();
const mirrorOn = () => (settings.mirror === 'auto' ? !mobile && quality >= 1 : settings.mirror === '1');
const FOG_FAR = [420, 560, 720];

// ---------- the arcade's player around the game: screen insets, and its menu opening and closing ----------
let held = false; // the arcade's menu is open over the game
let menuPaused = false; // that menu paused the race, so closing it rides on
let blurredAt = -1e9;
addEventListener('message', (e) => {
  const d = e.data;
  if (parent === window || e.source !== parent) return;
  if (d?.type === 'arcade:safe-area') {
    for (const k of ['t', 'r', 'b', 'l']) {
      document.documentElement.style.setProperty(`--host-sa-${k}`, Math.max(0, Math.min(120, +d[k] || 0)) + 'px');
    }
    needResize = true;
  } else if (d?.type === 'arcade:menu') {
    if (d.open) {
      // clicking the arcade's button takes the focus away first, which already pauses the game
      menuPaused = mode === 'race' || (mode === 'pause' && performance.now() - blurredAt < 700);
      if (mode === 'race') openPause();
      // an online race can't wait for anyone
      if (!onl.racing) e.source.postMessage({ type: 'arcade:paused' }, e.origin);
    } else if (menuPaused && mode === 'pause') resume();
    held = !!d.open;
    holdAudio(held);
    last = performance.now();
  }
});

// ---------- renderer ----------
const canvas = $('game');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance' });
} catch (e) {
  window.gameReady = true; // the message is up: loading again would not help
  document.body.innerHTML =
    '<p class="nogl">This browser could not start 3D graphics. Try another browser, or turn on WebGL.</p>';
  throw e;
}
renderer.setClearColor('#000');
renderer.debug.checkShaderErrors = DEV; // checking makes the browser wait for every shader
const scene = new THREE.Scene();
let sceneEnvRT = null;
const camera = new THREE.PerspectiveCamera(64, 16 / 9, 0.3, 1250);
const rearCam = new THREE.PerspectiveCamera(55, 300 / 84, 0.5, 1100);
const hemi = new THREE.HemisphereLight('#ffffff', '#556644', 1.15);
const sunLight = new THREE.DirectionalLight('#ffffff', 1.7);
scene.add(hemi, sunLight, sunLight.target);

const mirrorCanvas = $('mirrorCanvas');
const mirrorCtx = mirrorCanvas ? mirrorCanvas.getContext('2d') : null;
const shopCanvas = $('shopCanvas');
const shopCtx = shopCanvas ? shopCanvas.getContext('2d') : null;

let dprScale = 1;
function basePixelRatio() {
  const dpr = window.devicePixelRatio || 1;
  if (quality >= 2) return Math.min(dpr, 2.5);
  if (quality === 1) return Math.min(dpr, 2);
  return 1.0;
}
function pixelRatio() {
  const dpr = window.devicePixelRatio || 1;
  const base = basePixelRatio();
  if (settings.quality === 'auto') {
    const floor = Math.min(dpr, 1.25);
    return Math.max(floor, base * dprScale);
  }
  return Math.max(1.0, base);
}

function viewportSize() {
  const vv = window.visualViewport;
  const w = Math.max(1, Math.round(canvas.clientWidth || (vv ? vv.width : innerWidth) || innerWidth));
  const h = Math.max(1, Math.round(canvas.clientHeight || (vv ? vv.height : innerHeight) || innerHeight));
  return { w, h };
}

let mirrorRect = null;
function measureMirror() {
  const el = $('mirror');
  if (
    !el ||
    el.classList.contains('off') ||
    $('hud').classList.contains('hidden') ||
    $('hud').classList.contains('spectating')
  ) {
    mirrorRect = null;
    return;
  }
  const r = el.getBoundingClientRect();
  if (r.width < 12 || r.height < 12) {
    mirrorRect = null;
    return;
  }
  const b = Math.round(parseFloat(getComputedStyle(el).borderLeftWidth) || 4);
  const w = Math.round(r.width - b * 2);
  const h = Math.round(r.height - b * 2);
  if (w < 10 || h < 10) {
    mirrorRect = null;
    return;
  }
  const pr = pixelRatio();
  const pw = Math.max(10, Math.round(w * pr));
  const ph = Math.max(10, Math.round(h * pr));
  mirrorRect = { w, h };
  if (mirrorCanvas && (mirrorCanvas.width !== pw || mirrorCanvas.height !== ph)) {
    mirrorCanvas.width = pw;
    mirrorCanvas.height = ph;
  }
  rearCam.aspect = w / h;
  rearCam.updateProjectionMatrix();
}

let orientTimer = null;
let needResize = false; // done at the start of the next frame, so the picture never goes blank in between
let stale = true; // the picture has to be drawn once more even though nothing moves
let viewW = 1,
  viewH = 1,
  progW = 0;
function resize() {
  needResize = false;
  stale = true;
  ({ w: viewW, h: viewH } = viewportSize());
  renderer.setPixelRatio(pixelRatio());
  renderer.setSize(viewW, viewH, false);
  camera.aspect = viewW / viewH;
  camera.updateProjectionMatrix();
  measureMirror();
  progW = $('prog').clientWidth || progW;
}
const askResize = () => {
  needResize = true;
};
addEventListener('resize', askResize);
addEventListener('orientationchange', () => {
  askResize();
  clearTimeout(orientTimer);
  orientTimer = setTimeout(askResize, 160);
});
window.visualViewport?.addEventListener('resize', askResize);
resize();

const input = new Input($('touch'));

// ---------- SVG portraits & weapon icons ----------
const WEAPON_SVG = {
  club: '<svg viewBox="0 0 28 16" fill="none"><path d="M2 10l9-3 13-5 2 3-12 6-10 2z" fill="#c98b49" stroke="#111" stroke-width="1.2"/></svg>',
  chain:
    '<svg viewBox="0 0 28 16" fill="none"><path d="M3 10c4-4 7 2 11-2s7 2 11-2" stroke="#d5dde6" stroke-width="3" stroke-linecap="round" stroke-dasharray="3 2"/></svg>',
  pipe: '<svg viewBox="0 0 28 16" fill="none"><path d="M2 11L22 3l3 2-19 9z" fill="#9fb0bd" stroke="#111" stroke-width="1.2"/></svg>',
  crowbar:
    '<svg viewBox="0 0 28 16" fill="none"><path d="M3 12L20 4c2-1 4 0 5 2l-2 2-2-1-16 7z" fill="#ff5a1f" stroke="#111" stroke-width="1.2"/></svg>',
  baton:
    '<svg viewBox="0 0 28 16" fill="none"><path d="M3 11L23 3l2 3-20 8z" fill="#2c3340" stroke="#7aa3ff" stroke-width="1.2"/><path d="M7 8l2 4" stroke="#7aa3ff" stroke-width="2"/></svg>',
};

function portraitSvg({ helmet = '#d8d8d8', jacket = '#2b2b2b', paint = '#ff5a1f', earl = false }) {
  if (earl) {
    return `<svg viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" fill="#17171d"/>
      <path d="M0 44l64-18v38H0z" fill="#26262f"/>
      <path d="M10 64c2-12 10-18 22-18s20 6 22 18z" fill="#7a4824"/>
      <path d="M23 47l9 12 9-12" fill="#d9c6a3"/>
      <circle cx="32" cy="30" r="13" fill="#d8a27c"/>
      <path d="M20 33c2 9 22 9 24 0-3 4-9 6-12 6s-9-2-12-6z" fill="#4f3524"/>
      <path d="M22 25h8v5h-8zM34 25h8v5h-8z" fill="#121418"/>
      <path d="M18 21c2-8 10-12 14-12 7 0 12 4 14 12z" fill="#c93622"/>
      <path d="M18 21h32l-4 3H18z" fill="#8f2114"/>
    </svg>`;
  }
  return `<svg viewBox="0 0 64 64" aria-hidden="true">
    <rect width="64" height="64" fill="#14141a"/>
    <path d="M0 48l64-20v36H0z" fill="${paint}" opacity="0.28"/>
    <path d="M8 64c2-13 11-19 24-19s22 6 24 19z" fill="${jacket}"/>
    <path d="M24 46l8 10 8-10" fill="#0d0d10" opacity="0.45"/>
    <ellipse cx="32" cy="28" rx="14" ry="15" fill="${helmet}"/>
    <path d="M19 24h26c1 5-2 9-13 9s-14-4-13-9z" fill="#10141c"/>
    <path d="M22 25h11l-3 4h-8z" fill="#ffffff" opacity="0.28"/>
  </svg>`;
}

// ---------- save ----------
function newSave() {
  return {
    v: 1,
    money: START_MONEY,
    level: 1,
    bike: 0,
    qualified: TRACKS.map(() => false),
    best: TRACKS.map(() => 0),
    grudges: {},
    champion: false,
    stats: { races: 0, wins: 0, kos: 0, busts: 0, earned: 0 },
  };
}
function loadSave() {
  const s = readJson(SAVE_KEY, null);
  if (!s || s.v !== 1 || !Number.isFinite(s.money) || !Array.isArray(s.qualified)) return null;
  // whatever is missing or damaged falls back to a fresh career's value
  const num = (v, or = 0) => (Number.isFinite(v) ? v : or);
  const fresh = newSave();
  return {
    ...s,
    money: Math.round(s.money),
    level: clamp(s.level | 0 || 1, 1, LEVELS),
    bike: clamp(s.bike | 0, 0, BIKES.length - 1),
    qualified: TRACKS.map((_, i) => !!s.qualified[i]),
    best: TRACKS.map((_, i) => num(s.best?.[i])),
    grudges: Object.fromEntries(Object.entries(s.grudges || {}).filter(([, v]) => Number.isFinite(v))),
    champion: !!s.champion,
    stats: Object.fromEntries(Object.keys(fresh.stats).map((k) => [k, num(s.stats?.[k])])),
  };
}
let save = loadSave();
const persist = () => save && writeStr(SAVE_KEY, JSON.stringify(save));

// ---------- race & transition state ----------
let track = null,
  world = null,
  view = null,
  race = null,
  demo = true,
  trackIdx = 0, // the road that is built now (the title's demo race changes it)
  pickIdx = 0; // the road picked on the race card
let mode = 'title';
let activeScreen = 'title';
const onl = {
  active: false,
  racing: false,
  net: null,
  room: null,
  me: null,
  snap: null,
  sendT: 0,
  startAt: 0,
  roomAt: 0,
  watchT: 0,
  doneT: 0,
  sid: Math.random().toString(36).slice(2), // so the room knows who came back
  tries: 0, // rejoin attempts since the last time the room answered
  lost: false,
};
let overState = null;
let countdown = 0;
let quickGen = 0;
let fadeGen = 0;
let fadeTimer = null;

const cam = {
  z: 0,
  x: 0,
  y: 0,
  mode: clamp(Number(settings.camMode) || 0, 0, 1),
  shake: 0,
  shakeDir: 0,
  fov: 64,
  prevFov: 64,
  roll: 0,
  hitStop: 0,
  demoT: 0,
  demoCut: -1,
  anchor: 0,
  side: 1,
};

function setMode(m) {
  mode = m;
  stale = true;
  document.body.classList.toggle('racing', m === 'race' || m === 'pause');
}

function buildRace(ti, level, isDemo) {
  const bike = save ? save.bike : 0;
  const roster = makeRoster({
    level,
    seed: (Math.random() * 2 ** 31) >>> 0,
    demo: isDemo,
    humans: isDemo ? [] : [{ id: 'me', name: 'You', bike }],
    grudges: save && !isDemo ? save.grudges : {},
  });
  setupRace(ti, level, roster, { localId: isDemo ? null : 'me', demo: isDemo });
}

const _tmpCol = new THREE.Color();
// shared by single player and online races
export function setupRace(ti, level, roster, opts) {
  resolveQuality();
  resize();
  if (view) view.dispose();
  if (world) world.dispose();
  const def = TRACKS[ti];
  trackIdx = ti;
  demo = !!opts.demo;
  track = new Track(def, level);
  const layout = new Layout(track);
  world = new World(scene, track, layout, quality);
  race = new RaceSim(track, layout, roster, opts);
  view = new RaceView(scene, race, FOG_FAR[quality]);
  overState = null;
  countdown = 0;
  lastCount = 4;
  bigTimer = 0;
  hitFlash = 0;
  hitEdgeL = 0;
  hitEdgeR = 0;

  scene.fog = new THREE.Fog(def.fog, 60, FOG_FAR[quality]);
  camera.far = Math.max(1250, FOG_FAR[quality] + 550);
  camera.updateProjectionMatrix();
  renderer.setClearColor(def.fog);

  if (def.id === 'city') {
    hemi.intensity = 0.65;
    hemi.color.set('#5a4b88');
    hemi.groundColor.set('#22202b');
    sunLight.intensity = 1.05;
    sunLight.color.set('#ff9b6a');
  } else {
    hemi.intensity = 1.15;
    hemi.color.set(def.skyTop).lerp(_tmpCol.set('#ffffff'), 0.8);
    hemi.groundColor.set(def.grass[0]).multiplyScalar(0.7);
    sunLight.intensity = 1.7;
    sunLight.color.set(def.sun).lerp(_tmpCol.set('#ffffff'), 0.45);
  }

  // rebuild lightweight procedural PBR reflection map matching the biome sky/sun
  if (sceneEnvRT) sceneEnvRT.dispose();
  sceneEnvRT = createEnvMap(renderer, {
    skyTop: def.skyTop,
    skyBot: def.skyBot || def.fog,
    ground: def.grass[0],
    sun: def.sun,
    sunDir: world.sunDir,
    dusk: def.id === 'city',
  });
  scene.environment = sceneEnvRT.texture;

  const r = race.camTarget;
  cam.z = r.z;
  cam.x = r.x;
  cam.y = track.heightAt(r.z) + 2.5;
  cam.shake = 0;
  cam.shakeDir = 0;
  cam.roll = 0;
  cam.hitStop = 0;
  cam.demoT = 0;
  cam.demoCut = -1;
  buildProgressDots();
  if (DEV)
    window.TB = Object.assign(window.TB || {}, { race, track, world, save, scene, camera, renderer, input, onl });
}

// ---------- screens ----------
const SCREENS = [
  'title',
  'hub',
  'pre',
  'shop',
  'rivals',
  'results',
  'pause',
  'settings',
  'help',
  'gameover',
  'online',
  'room',
];
let backTo = 'title';
let shownAt = 0;
function show(id) {
  if (id !== activeScreen) shownAt = performance.now();
  activeScreen = id;
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
  if (id) {
    $(id).scrollTop = 0;
    // once the caller has filled the screen in
    queueMicrotask(() => activeScreen === id && focusMain($(id)));
  } else document.activeElement?.blur();
}
// Ask once more on the button itself (a browser's own dialog doesn't open inside the arcade).
function askTwice(btn, question, fn) {
  let timer = 0,
    was = '';
  const reset = () => {
    clearTimeout(timer);
    timer = 0;
    btn.textContent = was;
    btn.classList.remove('sure');
  };
  btn.onclick = () => {
    click();
    if (timer) {
      reset();
      return fn();
    }
    const q = question();
    if (!q) return fn();
    was = btn.textContent;
    btn.textContent = q;
    btn.classList.add('sure');
    timer = setTimeout(reset, 3500);
  };
}
function cancelFade() {
  fadeGen++;
  if (fadeTimer !== null) {
    clearTimeout(fadeTimer);
    fadeTimer = null;
  }
  $('fade').classList.remove('on');
}
function fadeTo(fn) {
  if (fadeTimer !== null) return;
  const gen = ++fadeGen;
  $('fade').classList.add('on');
  fadeTimer = setTimeout(() => {
    fadeTimer = null;
    if (gen !== fadeGen) return;
    fn();
    // the first picture of a new road takes a while (shaders, textures): draw it before the black lifts
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (gen === fadeGen) $('fade').classList.remove('on');
      }),
    );
  }, 240);
}
const click = () => {
  unlockAudio();
  sfx('click');
};

function openTitle() {
  setMode('title');
  silence(true);
  $('hud').classList.add('hidden');
  $('touch').classList.add('hidden');
  show('title');
  const has = !!save;
  $('continueBtn').classList.toggle('hidden', !has);
  $('newBtn').classList.toggle('primary', !has);
  if (has) $('saveInfo').textContent = `Level ${save.level} · ${fmtMoney(save.money)}`;
  $('titleStats').classList.toggle('hidden', !has);
  if (has) {
    $('titleStats').innerHTML =
      (save.champion ? '<span class="champ">Champion</span>' : '') +
      `<span>${save.stats.wins} Wins</span><span>${save.stats.kos} KOs</span><span>${fmtMoney(save.stats.earned)} Earned</span>`;
  }
  $('soundBtn').textContent = isMuted() ? 'Sound: off' : 'Sound: on';
}

function trackSwatch(def) {
  return `linear-gradient(180deg, ${def.skyTop} 0%, ${def.skyBot} 55%, ${def.grass[0]} 56%, ${def.grass[1]} 100%)`;
}

function rivalGrudgeLine(rv) {
  const map = {
    'Dex Marrow': 'You put me on the tarmac last time. Wait until I catch your rear wheel.',
    'Brick Tanaka': 'Nobody knocks me off without losing a mirror and a collarbone.',
    'Rena Volk': 'I have a fresh chain coiled for your helmet. See you in turn one.',
    'Tank McAllister': 'You got lucky once. Try shoving me again at two hundred clicks.',
    'Granny Pruitt': 'That was rude, sweetheart. Wait till my pipe meets your fairing.',
  };
  return (
    map[rv.name] ||
    [
      'You put me on the tarmac last time. I have been thinking about you ever since.',
      'Nobody knocks me off my bike twice. Watch your mirrors.',
      'I still have gravel in my elbow from you. You are going to pay for that.',
    ][Math.floor(Math.random() * 3)]
  );
}

function openHub() {
  setMode('hub');
  silence(true);
  $('hud').classList.add('hidden');
  $('touch').classList.add('hidden');
  show('hub');
  $('hubLevel').textContent = save.level;
  $('hubQual').textContent = `${save.qualified.filter(Boolean).length}/${TRACKS.length}`;
  $('hubMoney').textContent = fmtMoney(save.money);
  $('hubBike').textContent = BIKES[save.bike].name;
  $('hubRecord').textContent = `${save.stats.wins}W · ${save.stats.kos}KO`;

  const list = $('trackList');
  list.innerHTML = '';
  TRACKS.forEach((def, i) => {
    const len = Math.round((def.baseLen + (save.level - 1) * 1400) / 100) * 100;
    const b = document.createElement('button');
    b.className = 'track' + (save.qualified[i] ? ' q' : '');
    const best = save.best[i];
    b.innerHTML = `<div class="sw" style="--sw:${trackSwatch(def)}"></div><div class="info"><b>${def.name}</b><small>${fmtKm(len)}</small><span class="st">${
      save.qualified[i] ? 'Qualified' : best ? `Best: ${best}${ordinal(best)}` : 'Not raced'
    }</span></div>`;
    b.onclick = () => {
      click();
      openPre(i);
    };
    list.appendChild(b);
  });

  const grudgers = RIVALS.filter((r) => (save.grudges[r.name] || 0) >= 1);
  let rv, line;
  if (grudgers.length && Math.random() < 0.65) {
    rv = grudgers[Math.floor(Math.random() * grudgers.length)];
    line = rivalGrudgeLine(rv);
  } else {
    rv = RIVALS[Math.floor(Math.random() * RIVALS.length)];
    line = rv.lines[Math.floor(Math.random() * rv.lines.length)];
  }
  $('streetPortrait').innerHTML = portraitSvg(rv);
  $('streetText').innerHTML = `<b>${rv.name}:</b> “${escapeHtml(line)}”`;
}

function openPre(i) {
  setMode('pre');
  pickIdx = i;
  const def = TRACKS[i];
  const info = LEVEL_INFO[save.level - 1];
  const len = Math.round((def.baseLen + (save.level - 1) * 1400) / 100) * 100;
  show('pre');
  $('preKicker').textContent = `Level ${save.level} · Race ${i + 1} of 5`;
  $('preName').textContent = def.name;
  $('preBlurb').textContent = def.blurb;
  const traffic = def.traffic > 1.3 ? 'Heavy' : def.traffic < 0.85 ? 'Light' : 'Normal';
  const corners = def.twist > 1 / 100 ? 'Tight' : def.twist < 1 / 180 ? 'Fast' : 'Sweeping';
  const best = save.best[i] ? `${save.best[i]}${ordinal(save.best[i])}` : '—';
  $('preFacts').innerHTML = [
    ['Length', fmtKm(len)],
    ['Riders', FIELD],
    ['Corners', corners],
    ['Police', info.cops],
    ['Traffic', traffic],
    ['Best', best],
    ['Your bike', BIKES[save.bike].name],
    ['Fine if busted', fmtMoney(fineFor(save.level))],
    ['Repairs if wrecked', fmtMoney(repairFor(BIKES[save.bike], save.level))],
  ]
    .map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`)
    .join('');

  // Pick 2 contenders (prioritize grudge rivals) for Road Rash pre-race trash talk
  const grudgers = RIVALS.filter((r) => (save.grudges[r.name] || 0) >= 1);
  const picks = [];
  if (grudgers.length) picks.push(grudgers[Math.floor(Math.random() * grudgers.length)]);
  while (picks.length < 2) {
    const cand = RIVALS[Math.floor(Math.random() * RIVALS.length)];
    if (!picks.includes(cand)) picks.push(cand);
  }
  $('preRivals').innerHTML = picks
    .map((rv) => {
      const beef = (save.grudges[rv.name] || 0) >= 1;
      const line = beef ? rivalGrudgeLine(rv) : rv.lines[Math.floor(Math.random() * rv.lines.length)];
      return `<div class="rival-talk ${beef ? 'beef' : ''}">
        <div class="portrait">${portraitSvg(rv)}</div>
        <div>
          <div class="rt-name">${escapeHtml(rv.name)}${beef ? '<span class="beef-tag">GRUDGE</span>' : ''}</div>
          <div class="rt-line">“${escapeHtml(line)}”</div>
        </div>
      </div>`;
    })
    .join('');

  $('prePrizes').innerHTML =
    '<tr><th>Place</th><th>Prize</th></tr>' +
    PRIZE_SHARE.map(
      (s, k) =>
        `<tr class="${k < QUALIFY ? 'q' : ''}"><td>${k + 1}${ordinal(k + 1)}${k < QUALIFY ? ' · qualifies' : ''}</td><td>${fmtMoney(
          Math.round(info.prize * s),
        )}</td></tr>`,
    ).join('');
}

// ---------- Bike Shop 3D turntable & UI ----------
const shopScene = new THREE.Scene();
const shopEnvRT = createEnvMap(renderer, { studio: true });
shopScene.environment = shopEnvRT.texture;
const shopCam = new THREE.PerspectiveCamera(36, 420 / 190, 0.2, 25);
shopCam.position.set(2.05, 1.16, 2.15);
shopCam.lookAt(0, 0.62, 0);
const shopHemi = new THREE.HemisphereLight('#ffffff', '#303440', 1.25);
const shopKey = new THREE.DirectionalLight('#fff5e0', 1.9);
shopKey.position.set(3, 5, 3);
const shopRim = new THREE.DirectionalLight('#8ab8ff', 0.9);
shopRim.position.set(-3, 3, -3);
shopScene.add(shopHemi, shopKey, shopRim);
const shopStand = new THREE.Mesh(
  new THREE.CylinderGeometry(1.35, 1.45, 0.08, 28),
  new THREE.MeshLambertMaterial({ color: '#2b2d36' }),
);
shopStand.position.y = -0.04;
shopScene.add(shopStand);
const shopTurntable = new THREE.Group();
shopScene.add(shopTurntable);
const shopBikeModels = new Map();
let shopAngle = 0.5;
let earlMood = '';

function getShopBikeModel(idx) {
  let m = shopBikeModels.get(idx);
  if (!m) {
    const b = BIKES[idx];
    m = new BikeModel({
      paint: b.paint,
      jacket: '#1d1f24',
      helmet: '#ff5a1f',
      style: b.style || (b.nitro ? 'nitro' : idx >= 2 ? 'sport' : 'rat'),
    });
    m.rider.visible = false;
    shopBikeModels.set(idx, m);
  }
  return m;
}

function setShopFocus(idx, bark = '') {
  while (shopTurntable.children.length) shopTurntable.remove(shopTurntable.children[0]);
  shopTurntable.add(getShopBikeModel(idx).root);
  const b = BIKES[idx];
  const cur = BIKES[save.bike];
  $('shopStageTag').textContent = `${b.name} · ${b.cls}`;
  $('earlPortrait').innerHTML = portraitSvg({ earl: true });

  if (bark) {
    earlMood = bark;
  } else if (idx === save.bike) {
    earlMood = `“She's already yours, kid. Runs straight enough if you keep it off the guardrails.”`;
  } else if (save.money < b.price - Math.round(cur.price * 0.5)) {
    earlMood = `“Nice taste, light pockets. Win a few top-three payouts before eyeballing the ${b.name}.”`;
  } else if (b.nitro) {
    earlMood = `“Bottle-fed lightning. Don't squeeze the N₂O in a hairpin unless you like flying.”`;
  } else {
    earlMood = `“Clean frame, tight forks, zero police history. Ready to deal?”`;
  }
  $('earlQuote').textContent = earlMood;

  const delta = (label, diff, unit = '') => {
    if (Math.abs(diff) < 0.05) return '';
    const sign = diff > 0 ? '+' : '';
    const cls = diff > 0 ? 'pos' : 'neg';
    return `<span class="${cls}">${label} ${sign}${Math.round(diff)}${unit}</span>`;
  };
  $('shopDiff').innerHTML =
    idx === save.bike
      ? '<span>Equipped</span>'
      : [
          delta('Top', (b.top - cur.top) * 3.6, ' km/h'),
          delta('Accel', (b.accel - cur.accel) * 10),
          delta('Hand', (b.handling - cur.handling) * 100),
          delta('Armor', b.armor - cur.armor),
          delta('Weight', (b.weight - cur.weight) * 100),
          delta('Nitro', (b.nitro || 0) - (cur.nitro || 0)),
        ]
          .filter(Boolean)
          .join('') || '<span>Even match</span>';

  for (const card of $('bikeList').children) {
    card.classList.toggle('sel', Number(card.dataset.idx) === idx);
  }
}

function openShop(focusIdx = save.bike, bark = '') {
  setMode('shop');
  show('shop');
  const cur = BIKES[save.bike];
  const trade = Math.round(cur.price * 0.5);
  $('shopMoney').textContent = fmtMoney(save.money);
  $('shopTrade').textContent = fmtMoney(trade);
  const list = $('bikeList');
  list.innerHTML = '';
  const maxTop = BIKES[BIKES.length - 1].top;
  const maxAcc = BIKES[BIKES.length - 1].accel;
  const maxArm = BIKES[BIKES.length - 1].armor;
  const maxWt = 1.25;

  BIKES.forEach((b, i) => {
    const own = i === save.bike;
    const cost = b.price - trade;
    const el = document.createElement('div');
    el.className = 'bike' + (own ? ' own' : '');
    el.dataset.idx = String(i);
    el.style.setProperty('--paint', b.paint);
    const stat = (name, v, max, txt) =>
      `<div class="stat"><span>${name}</span><i style="--w:${clamp(Math.round((v / max) * 100), 6, 100)}%"></i><em>${txt}</em></div>`;
    el.innerHTML = `<div class="cls">${b.cls}</div><h3>${b.name}</h3><p>${b.blurb}</p>
      ${stat('Top speed', b.top, maxTop, Math.round(b.top * 3.6) + ' km/h')}
      ${stat('Accel', b.accel, maxAcc, b.accel.toFixed(1))}
      ${stat('Handling', b.handling, 1.2, Math.round(b.handling * 100))}
      ${stat('Armor', b.armor, maxArm, b.armor)}
      ${stat('Weight', b.weight, maxWt, Math.round(b.weight * 100))}
      ${stat('Nitro', b.nitro || 0, 4, b.nitro ? `${b.nitro} bottles` : 'None')}`;
    el.onclick = () => {
      click();
      setShopFocus(i);
    };
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.onfocus = () => el.classList.contains('sel') || setShopFocus(i);
    const btn = document.createElement('button');
    btn.className = 'btn' + (own ? '' : ' primary');
    if (own) {
      btn.textContent = 'Your bike';
      btn.disabled = true;
    } else {
      btn.textContent = cost >= 0 ? `Buy · ${fmtMoney(cost)}` : `Swap · get ${fmtMoney(-cost)}`;
      btn.disabled = save.money < cost;
      btn.onclick = (e) => {
        e.stopPropagation();
        unlockAudio();
        save.money -= cost;
        save.bike = i;
        persist();
        sfx('cash');
        openShop(i, `“Keys are in the ignition. Go put some dents in the competition!”`);
      };
    }
    el.appendChild(btn);
    list.appendChild(el);
  });
  setShopFocus(focusIdx, bark);
  // start on a bike, not on a Buy button: one press too many must not buy another one
  queueMicrotask(() => list.children[focusIdx]?.focus({ preventScroll: true }));
}

function openRivals() {
  setMode('rivals');
  show('rivals');
  $('rivLevel').textContent = save.level;
  $('rivKos').textContent = save.stats.kos;
  $('rivalList').innerHTML = RIVALS.map((rv) => {
    const g = save.grudges[rv.name] || 0;
    const beef = g >= 1;
    const style =
      rv.aggr >= 0.8 ? 'Brawler' : rv.tough >= 1.3 ? 'Heavyweight' : rv.skill >= 0.88 ? 'Speedster' : 'Opportunist';
    const pips = [1, 2, 3].map((n) => `<i class="${g >= n - 0.1 ? 'on' : ''}"></i>`).join('');
    return `<div class="rival-card ${beef ? 'beef' : ''}" style="--paint:${rv.paint}">
      <div class="portrait">${portraitSvg(rv)}</div>
      <div class="rival-meta">
        <div class="rival-head"><b>${escapeHtml(rv.name)}</b><span>${style}</span></div>
        <div class="rival-bars">
          <span>Spd ${Math.round(rv.skill * 100)}</span>
          <span>Agg ${Math.round(rv.aggr * 100)}</span>
          <span>Grudge<span class="grudge-pips">${pips}</span></span>
        </div>
        <div class="rival-quote">“${escapeHtml(beef ? rivalGrudgeLine(rv) : rv.lines[0])}”</div>
      </div>
    </div>`;
  }).join('');
}

// ---------- racing ----------
function startRace() {
  fadeTo(() => {
    buildRace(pickIdx, save.level, false);
    enterRaceUI();
    countdown = 3.6;
  });
}

let crashTipCount = 0;
function enterRaceUI() {
  const p = race.local;
  setMode('race');
  show(null);
  $('hud').classList.remove('hidden');
  $('hud').classList.toggle('spectating', !p);
  $('touch').classList.toggle('hidden', !mobile || !p);
  $('touch').classList.toggle('autogas', settings.gas === '1');
  $('touch').classList.remove('onfoot');
  input.autoGas = mobile && settings.gas === '1';
  input.resetAll();

  $('mirror').classList.toggle('off', !mirrorOn());
  $('feed').innerHTML = '';
  $('big').className = '';
  $('callout').className = '';
  calloutT = 0;
  $('tip').classList.remove('show');
  $('runBox').classList.add('hidden');
  $('turnWarn').classList.add('hidden');
  $('edgeL').classList.add('hidden');
  $('edgeR').classList.add('hidden');
  $('specBar').classList.add('hidden');
  $('hitFlash').style.opacity = 0;
  $('hitEdgeL').style.opacity = 0;
  $('hitEdgeR').style.opacity = 0;
  $('draftBadge').classList.add('hidden');

  const hasNitro = p ? (p.maxNitro ?? BIKES[p.bike].nitro) > 0 : false;
  $('tNitro').classList.toggle('inv', !hasNitro);
  $('nitroBox').classList.toggle('hidden', !hasNitro);

  measureMirror();
  progW = $('prog').clientWidth || progW;
  lastCount = 4;
  bigTimer = 0;
  hitFlash = 0;
  hitEdgeL = 0;
  hitEdgeR = 0;
  tipT = 0;
  tipIdx = 0;
  tipHold = 0;
  perf.t = 0;
  perf.n = 0;
  perf.fast = 0;
  perf.slow = 0;
  perf.warm = 0;
  last = performance.now();
}

let lastCount = 4;
function runCountdown(dt) {
  if (countdown <= 0) {
    if (race) race.countdown = 0;
    return;
  }
  countdown -= dt;
  const left = countdown - 0.6;
  if (race) race.countdown = Math.max(0, left);
  showCount(left);
}
function showCount(left) {
  const n = Math.ceil(left);
  if (n > 3) return;
  if (n !== lastCount) {
    lastCount = n;
    if (n > 0) {
      bigText(String(n));
      sfx('beep');
    } else {
      bigText('GO!');
      sfx('go');
      race.started = true;
    }
  }
}

let bigTimer = 0;
function bigText(html, bad = false, hold = 1.2) {
  const el = $('big');
  el.innerHTML = html;
  el.className = '';
  void el.offsetWidth;
  el.className = 'show' + (bad ? ' bad' : '');
  bigTimer = hold;
}
let calloutT = 0;
function callout(text) {
  calloutT = 1.1;
  const el = $('callout');
  el.textContent = text;
  el.className = '';
  void el.offsetWidth;
  el.className = 'show';
}
function feed(text, cls = '') {
  const f = $('feed');
  if (f.firstChild && f.firstChild.textContent === text) return;
  const el = document.createElement('div');
  el.textContent = text;
  if (cls) el.className = cls;
  f.prepend(el);
  while (f.children.length > 4) f.lastChild.remove();
  setTimeout(() => el.remove(), 3500);
}

let hitFlash = 0;
let hitEdgeL = 0;
let hitEdgeR = 0;
let rubCooldown = 0;

function handleEvents(list) {
  if (mode !== 'race') {
    list.length = 0;
    return;
  }
  const p = race.local;
  const ct = race.camTarget;
  const focusZ = ct.riding ? ct.z : ct.rz;
  const focusX = ct.riding ? ct.x : ct.rx;
  const vol = (r) => (r === p ? 1 : clamp(1 - Math.abs((r.riding ? r.z : r.rz) - focusZ) / 90, 0, 1) * 0.7);
  const pan = (r) => (r === p ? 0 : clamp(((r.riding ? r.x : r.rx) - focusX) / 10, -0.85, 0.85));
  const name = (r) => (r.isCop ? 'The police' : r === p ? 'you' : r.name);

  for (const e of list) {
    if (demo && ['busted', 'wrecked', 'finish', 'cops', 'ko', 'steal'].includes(e.type)) continue;
    switch (e.type) {
      case 'swing':
        if (e.r === p && onl.racing)
          onl.net.send({ t: 'atk', side: e.side, kick: e.kind === 'kick', charge: e.charge || 0 });
        break;
      case 'hit': {
        const s =
          e.weapon === 'chain'
            ? 'chain'
            : e.weapon === 'pipe' || e.weapon === 'crowbar'
              ? e.weapon
              : e.weapon
                ? 'whack'
                : e.kind === 'kick'
                  ? 'kick'
                  : 'punch';
        sfx(s, e.r === p || e.o === p ? 1 : vol(e.o), pan(e.o));
        if (e.o === p) {
          hitFlash = 0.85;
          const side = e.side || (e.r ? Math.sign(e.r.x - p.x) : 0);
          if (side < 0) hitEdgeL = 1;
          else if (side > 0) hitEdgeR = 1;
          cam.shake = Math.max(cam.shake, 0.28);
          cam.shakeDir = side * 0.65;
        } else if (e.r === p) {
          const heavy = (e.charge || 0) > 0.5;
          cam.shake = Math.max(cam.shake, heavy ? 0.22 : 0.12);
          cam.shakeDir = (e.side || 0) * (heavy ? 0.45 : 0.3);
          if (!onl.racing) cam.hitStop = Math.max(cam.hitStop, heavy ? 0.038 : 0.026);
          if (heavy) callout(e.weapon ? 'SMASH!' : 'HEAVY HIT!');
          else if (e.kind === 'kick') callout('SHOVE!');
          else if (e.weapon) callout('SMACK!');
        }
        break;
      }
      case 'clash':
        sfx('clash', e.r === p || e.o === p ? 1 : vol(e.r), pan(e.r));
        if (e.r === p || e.o === p) {
          cam.shake = Math.max(cam.shake, 0.22);
          if (!onl.racing) cam.hitStop = Math.max(cam.hitStop, 0.036);
          callout('CLASH!');
          feed('Weapon clash!', 'me');
        }
        break;
      case 'block':
        sfx('block', e.r === p || e.o === p ? 0.9 : vol(e.o), pan(e.o));
        if (e.o === p) {
          cam.shake = Math.max(cam.shake, 0.1);
          callout('BLOCKED!');
        }
        break;
      case 'miss':
        if (e.r === p) sfx('whoosh', 0.85);
        break;
      case 'ko':
        if (e.r === p) {
          sfx('ko');
          if (e.steal) sfx('grab');
          if (!onl.racing) cam.hitStop = Math.max(cam.hitStop, 0.042);
          callout(e.steal ? 'KO + STEAL!' : 'KNOCKOUT!');
          feed(`You knocked out ${name(e.o)}!` + (e.steal ? ` Took the ${e.steal}.` : ''), 'me');
        } else if (e.o === p) {
          feed(`${name(e.r)} knocked you off!`, 'bad');
        } else if (!p || Math.abs(e.o.progress - p.progress) < 200 || e.r.isHuman) {
          feed(`${e.r.name} knocked out ${e.o.isCop ? 'a cop' : e.o.name}`);
        }
        break;
      case 'copKo':
        sfx('copKo', e.r === p ? 1 : vol(e.o), pan(e.o));
        if (e.r === p) {
          callout(`COP DOWN! +$${e.bounty || 150}`);
          feed(`Took down a cop! +$${e.bounty || 150}`, 'me');
        }
        break;
      case 'steal':
        if (e.r === p) {
          sfx('grab');
          callout('STOLEN!');
          feed(`Grabbed ${name(e.o)}'s ${e.weapon}!`, 'me');
        } else if (e.o === p) {
          feed(`${name(e.r)} took your ${e.weapon}!`, 'bad');
        }
        break;
      case 'pickup':
        if (e.r === p) {
          sfx('pickup');
          callout(`+ ${String(e.weapon || 'WEAPON').toUpperCase()}!`);
          feed(`Picked up a ${e.weapon}!`, 'me');
        }
        break;
      case 'holeshot':
        if (e.r === p) {
          if (e.quality === 'perfect') {
            sfx('holeshot');
            bigText('GO!<small>Perfect start!</small>');
          } else if (e.quality === 'good') {
            bigText('GO!<small>Good start</small>');
          } else {
            sfx('scrape', 0.7);
            bigText('GO!<small>Wheelspin!</small>');
          }
        }
        break;
      case 'hazard':
        if (e.r === p) {
          sfx('hazard', 0.9);
          callout(e.kind === 'oil' ? 'OIL SLICK!' : 'LOOSE GRAVEL!');
        }
        break;
      case 'propHit':
        sfx('propHit', e.r === p ? 0.95 : vol(e.r), pan(e.r));
        if (e.r === p) cam.shake = Math.max(cam.shake, 0.14);
        break;
      case 'scrape': {
        sfx('scrape', e.r === p ? 0.75 : vol(e.r) * 0.6, pan(e.r));
        if (view && track && e.r) {
          const sz = e.z ?? e.r.z;
          const yw = track.yawAt(sz);
          const s = e.side || 1;
          track.toWorld(sz, e.x ?? e.r.x, (e.y ?? e.r.yb) + 0.55, _a);
          view.fx.emitSparks(_a.x, _a.y, _a.z, s * Math.cos(yw) * 2.8, 2.2, -s * Math.sin(yw) * 2.8, 8, false);
        }
        if (e.r === p) {
          cam.shake = Math.max(cam.shake, 0.1);
          cam.shakeDir = (e.side || 0) * 0.35;
        }
        break;
      }
      case 'rub':
        if ((e.r === p || e.o === p) && rubCooldown <= 0) {
          rubCooldown = 0.25;
          sfx('rub', 0.65, pan(e.r === p ? e.o : e.r));
        }
        break;
      case 'remount':
        if (e.r === p) sfx('remount', 0.9);
        break;
      case 'crash':
        sfx('crash', vol(e.r) * clamp(e.speed / 30, 0.4, 1), pan(e.r));
        if (e.r === p) {
          cam.shake = 0.65;
          hitFlash = 0.75;
          if (!onl.racing) cam.hitStop = Math.max(cam.hitStop, 0.045);
          if (!p.wrecked && !demo && crashTipCount < 2) {
            crashTipCount++;
            showTip(
              mobile
                ? 'Running back to your bike — drag Steer to dodge traffic!'
                : 'Running to bike — A/D dodges traffic!',
              3.2,
            );
          }
        }
        break;
      case 'thud':
        sfx('thud', vol(e.r), pan(e.r));
        break;
      case 'land':
        if (e.r === p) {
          sfx('land', clamp(e.impact / 8, 0.3, 1));
          cam.shake = Math.max(cam.shake, clamp(e.impact / 40, 0.05, 0.22));
        }
        break;
      case 'nitro':
        if (e.r === p) sfx('nitro');
        break;
      case 'cops':
        if (e.o === p) feed('Police! Do not crash now.', 'bad');
        break;
      case 'busted':
        if (e.o === p) {
          bigText('BUSTED!<small>The police got you</small>', true, 3);
          sfx('bad');
        } else if (e.o) feed(`${e.o.name} got busted`);
        break;
      case 'wrecked':
        if (e.r === p) {
          bigText('WRECKED!<small>Your bike is scrap</small>', true, 3);
          sfx('bad');
        }
        break;
      case 'finish': {
        if (e.r !== p) break;
        const pl = p.place;
        const good = onl.racing ? pl <= 3 : pl <= QUALIFY;
        bigText(
          `${pl}${ordinal(pl)}<small>${onl.racing ? 'Finished' : good ? 'Qualified!' : 'Finished'}</small>`,
          !good,
          3,
        );
        sfx(good ? 'cash' : 'bad');
        break;
      }
      case 'horn': {
        const c = e.c;
        const hPan = c ? clamp((c.x - focusX) / 8, -0.85, 0.85) : 0;
        const hPitch = c && c.v < 0 ? 1.15 : 0.96;
        sfx('horn', 0.8, hPan, hPitch);
        break;
      }
      case 'bump':
        if (e.r === p) sfx('scrape', 0.75);
        break;
      case 'runover':
        if (e.r === p) {
          sfx('crash', 0.6);
          feed('Run over by traffic!', 'bad');
        }
        break;
    }
  }
  list.length = 0;
}

// first-race coaching
const TIPS_KEY = [
  'Hold <kbd>W</kbd> near the amber rev zone on the grid for a holeshot',
  'Tap <kbd>Q</kbd>/<kbd>E</kbd> to strike, or hold to charge a heavy blow; <kbd>F</kbd> blocks',
  'Kick with <kbd>X</kbd> to shove rivals into traffic, or punch mid-swing to steal weapons',
  'Hold <kbd>R</kbd> to pull a wheelie, <kbd>B</kbd> to look back',
];
const TIPS_TOUCH = [
  'Drag the left pad to steer; hold Brake to slow down',
  'Tap or hold ◀ Hit / Hit ▶ to charge heavy swings; Guard blocks strikes',
  'Kick shoves rivals into traffic; punch mid-swing to steal their weapon',
];
let tipT = 0,
  tipIdx = 0,
  tipHold = 0;
function showTip(html, hold = 4) {
  $('tip').innerHTML = html;
  $('tip').classList.add('show');
  tipHold = hold;
}
function updateTips(dt) {
  if (tipHold > 0) {
    tipHold -= dt;
    if (tipHold <= 0) $('tip').classList.remove('show');
  }
  const tips = mobile ? TIPS_TOUCH : TIPS_KEY;
  if (!save || save.stats.races > 2 || tipIdx >= tips.length || !race.local || race.local.done) return;
  tipT += dt;
  if (tipT > 1.2 + tipIdx * 6.5) showTip(tips[tipIdx++], 5);
}

// ---------- HUD ----------
const hudCache = {};
function setText(id, v) {
  if (hudCache[id] === v) return;
  hudCache[id] = v;
  $(id).textContent = v;
}
function setWidth(id, f) {
  const v = Math.round(clamp(f, 0, 1) * 1000) / 10 + '%';
  if (hudCache[id] === v) return;
  hudCache[id] = v;
  $(id).style.width = v;
}

let dots = [];
const qmark = $('prog').querySelector('.qmark');
// place something along the progress bar (f: 0 to 1) without making the browser lay the page out again
function moveTo(el, f) {
  const x = Math.round(clamp(f, 0, 1) * progW * 4) / 4;
  if (el.atX === x) return;
  el.atX = x;
  el.style.transform = `translateX(${x}px)`;
}
function buildProgressDots() {
  qmark.atX = null;
  const box = $('progDots');
  box.innerHTML = '';
  dots = race.racers.map((r) => {
    const i = document.createElement('i');
    if (r === race.local) i.className = 'me';
    else if (r.isHuman) i.className = 'human';
    else if (r.isCop) i.className = 'cop';
    else if (r.ai && r.ai.grudge >= 1) i.className = 'grudge';
    box.appendChild(i);
    return i;
  });
  for (const k in hudCache) delete hudCache[k];
}

const GEAR_SPEEDS = [0, 0.22, 0.4, 0.58, 0.76, 0.91, 1.35];
let prevHudGear = 1;
let shiftFlashT = 0;

function gearOf(r) {
  const ratio = clamp(r.v / Math.max(1, r.top), 0, 1.32);
  if (r.v < 0.8) {
    const rev = r.rev !== undefined ? r.rev : r.ctl.throttle;
    return { gear: 1, rpm: 1400 + rev * 9800 };
  }
  let g = 1;
  while (g < 6 && ratio > GEAR_SPEEDS[g]) g++;
  const lo = GEAR_SPEEDS[g - 1];
  const hi = GEAR_SPEEDS[g];
  const within = clamp((ratio - lo) / Math.max(0.05, hi - lo), 0, 1.05);
  return { gear: g, rpm: 3600 + within * 8200 };
}

function fallbackTurnAhead(t, z, look) {
  const step = 5;
  const s0 = t.seg(z);
  const s1 = Math.min(t.N - 1, s0 + Math.ceil(look / step));
  let maxC = 0;
  let dist = look;
  for (let i = s0; i <= s1; i++) {
    const c = t.curve[i];
    if (Math.abs(c) > Math.abs(maxC)) {
      maxC = c;
      dist = Math.max(0, i * step - z);
    }
  }
  return { curve: maxC, dist };
}

function updateHUD(dt) {
  const p = race.local;
  const qual = !onl.racing && p.place <= QUALIFY;
  setText('placeNo', String(p.place));
  setText('placeSuf', ordinal(p.place));
  setText('placeOf', `of ${race.field.length}`);
  if (hudCache.qual !== qual) {
    hudCache.qual = qual;
    $('place').classList.toggle('qual', qual);
  }
  setText('raceTime', fmtTime(race.time));
  setText('distLeft', `${fmtKm(Math.max(0, track.length - p.progress))} left`);

  const spKmh = Math.round((p.riding ? p.v : 0) * 3.6);
  setText('spd', String(spKmh));
  const nitroActive = p.nitroT > 0;
  if (hudCache.spdNitro !== nitroActive) {
    hudCache.spdNitro = nitroActive;
    $('speed').classList.toggle('nitro', nitroActive);
  }

  const g = gearOf(p);
  if (g.gear > prevHudGear && p.v > 4) shiftFlashT = 0.2;
  prevHudGear = g.gear;
  if (shiftFlashT > 0) shiftFlashT -= dt;
  const shiftOn = shiftFlashT > 0;
  if (hudCache.shiftOn !== shiftOn) {
    hudCache.shiftOn = shiftOn;
    $('gear').classList.toggle('shift', shiftOn);
  }
  setText('gear', String(g.gear));
  const rpmFrac = clamp((g.rpm - 1000) / 11200, 0, 1);
  setWidth('rpmBar', rpmFrac);
  const red = rpmFrac > 0.88;
  if (hudCache.red !== red) {
    hudCache.red = red;
    $('rpmWrap').classList.toggle('red', red);
  }
  const showRev = !race.started;
  if (hudCache.revZone !== showRev) {
    hudCache.revZone = showRev;
    $('revZone').classList.toggle('hidden', !showRev);
  }

  // Health & Bike Armor (both consistent full -> empty polarity)
  const hpFrac = p.health / Math.max(1, p.maxHealth);
  setWidth('hpBar', hpFrac);
  const lowHp = hpFrac < 0.3;
  if (hudCache.lowHp !== lowHp) {
    hudCache.lowHp = lowHp;
    $('hpBar').parentElement.classList.toggle('low', lowHp);
  }

  const armorFrac = clamp(1 - p.dmg / Math.max(1, p.armor), 0, 1);
  setWidth('armorBar', armorFrac);
  const armorState = armorFrac <= 0.25 ? 'low' : armorFrac <= 0.5 ? 'warn' : '';
  if (hudCache.armorState !== armorState) {
    hudCache.armorState = armorState;
    const bar = $('armorBar').parentElement;
    bar.classList.toggle('warn', armorState === 'warn');
    bar.classList.toggle('low', armorState === 'low');
    $('bikeWarn').classList.toggle('hidden', !armorState);
    $('bikeWarn').textContent = armorState === 'low' ? 'CRIT' : 'SLOW';
  }

  // On-foot run distance & touch dim
  const onFoot = !p.riding && !p.wrecked && p.state !== 'busted' && !p.finished;
  if (hudCache.onFoot !== onFoot) {
    hudCache.onFoot = onFoot;
    $('runBox').classList.toggle('hidden', !onFoot);
    if (mobile) {
      $('touch').classList.toggle('onfoot', onFoot);
      $('tSteerLbl').textContent = onFoot ? 'Dodge' : 'Steer';
    }
  }
  if (onFoot) {
    const bd = Math.hypot(p.bz - p.rz, p.bx - p.rx);
    setText('runDist', `${Math.round(bd)} m`);
    setWidth('runBar', clamp(1 - bd / 35, 0.08, 1));
    const bustDanger = race.copNear < 26;
    if (hudCache.bustDanger !== bustDanger) {
      hudCache.bustDanger = bustDanger;
      $('runBox').classList.toggle('danger', bustDanger);
      setText('runLabel', bustDanger ? 'POLICE CLOSING!' : 'RUN TO BIKE');
    }
  }

  // Weapon, charge meter & guard badge
  const wkey = p.weapon || '';
  if (hudCache.weapon !== wkey) {
    hudCache.weapon = wkey;
    $('weapon').innerHTML = wkey ? `${WEAPON_SVG[wkey] || ''}<span>${wkey}</span>` : '';
    $('weapon').classList.toggle('hidden', !wkey);
  }
  const chg = Math.max(p.charge || 0, input.chargeAmtL || 0, input.chargeAmtR || 0);
  const chgOn = chg > 0.02;
  if (hudCache.chgOn !== chgOn) {
    hudCache.chgOn = chgOn;
    $('chargeWrap').classList.toggle('hidden', !chgOn);
  }
  if (chgOn) setWidth('chargeBar', chg);

  const guardOn = input.block || (p.blockT || 0) > 0;
  if (hudCache.guardOn !== guardOn) {
    hudCache.guardOn = guardOn;
    $('guardBadge').classList.toggle('hidden', !guardOn);
  }

  // Nitro pips + active burn gauge
  const maxN = p.maxNitro ?? BIKES[p.bike].nitro ?? 0;
  const nk = `${maxN}|${p.nitro}|${nitroActive}`;
  if (hudCache.nitro !== nk) {
    hudCache.nitro = nk;
    $('nitroBox').classList.toggle('hidden', maxN <= 0);
    $('nitroBurn').classList.toggle('hidden', !nitroActive);
    $('nitroPips').innerHTML = Array.from({ length: maxN }, (_, i) => {
      const used = i >= p.nitro;
      const burn = used && i === p.nitro && nitroActive;
      return `<i class="${burn ? 'burn' : used ? 'used' : ''}"></i>`;
    }).join('');
  }
  if (nitroActive) setWidth('nitroBurnBar', p.nitroT / NITRO_TIME);

  const draft = p.riding && !p.finished ? clamp(p.draft || 0, 0, 1) : 0;
  const draftOn = draft > 0.15;
  if (hudCache.draftOn !== draftOn) {
    hudCache.draftOn = draftOn;
    $('draftBadge').classList.toggle('hidden', !draftOn);
  }
  if (draftOn) setWidth('draftBar', draft);

  // Target rival/cop & flanking alerts
  const foe = race.focus();
  if (foe) {
    setText('foeName', foe.isCop ? 'Police' : foe.name);
    setWidth('foeBar', foe.health / Math.max(1, foe.maxHealth));
    $('foe').classList.toggle('cop', !!foe.isCop);
    const fTagKey = `${foe.weapon || ''}|${foe.ai?.grudge >= 1 ? 1 : 0}`;
    if (hudCache.fTag !== fTagKey) {
      hudCache.fTag = fTagKey;
      $('foeTags').innerHTML =
        (foe.ai && foe.ai.grudge >= 1 ? '<span>BEEF</span>' : '') + (foe.weapon ? WEAPON_SVG[foe.weapon] || '' : '');
    }
    const windup = !!(foe.atk && !foe.atk.done && foe.weapon && !p.weapon);
    if (hudCache.fWind !== windup) {
      hudCache.fWind = windup;
      $('foeWarn').textContent = 'SWINGING · PUNCH TO STEAL!';
      $('foeWarn').classList.toggle('hidden', !windup);
    }
  }
  if (hudCache.foeOn !== !!foe) {
    hudCache.foeOn = !!foe;
    $('foe').classList.toggle('hidden', !foe);
  }

  // Off-screen flank threat alerts & touch hit-ready highlight
  let thrL = '',
    thrR = '',
    copL = false,
    copR = false,
    readyL = false,
    readyR = false;
  for (const o of race.racers) {
    if (o === p || !o.riding || o.out) continue;
    if (o.isCop && o.cop?.mode === 'wait') continue;
    const dz = o.z - p.z;
    const dx = o.x - p.x;
    if (dz >= -1.6 && dz <= 1.8) {
      if (dx < -0.2 && dx > -2.5) readyL = true;
      if (dx > 0.2 && dx < 2.5) readyR = true;
    }
    if (dz < -14 || dz > 3) continue;
    const danger = (o.atk && !o.atk.done) || (o.isCop && Math.abs(dz) < 12);
    if (!danger || Math.abs(dx) > 5.5) continue;
    const lbl = o.isCop ? 'SIREN' : o.weapon ? o.weapon.toUpperCase() : 'RIVAL';
    if (dx < 0) {
      thrL = `◀ ${lbl}`;
      if (o.isCop) copL = true;
    } else {
      thrR = `${lbl} ▶`;
      if (o.isCop) copR = true;
    }
  }
  if (hudCache.thrL !== thrL || hudCache.copL !== copL) {
    hudCache.thrL = thrL;
    hudCache.copL = copL;
    $('edgeL').textContent = thrL;
    $('edgeL').classList.toggle('hidden', !thrL);
    $('edgeL').classList.toggle('cop', copL);
  }
  if (hudCache.thrR !== thrR || hudCache.copR !== copR) {
    hudCache.thrR = thrR;
    hudCache.copR = copR;
    $('edgeR').textContent = thrR;
    $('edgeR').classList.toggle('hidden', !thrR);
    $('edgeR').classList.toggle('cop', copR);
  }
  if (mobile) {
    if (hudCache.readyL !== readyL) {
      hudCache.readyL = readyL;
      $('touch').querySelector('[data-act="attackL"]')?.classList.toggle('ready', readyL);
    }
    if (hudCache.readyR !== readyR) {
      hudCache.readyR = readyR;
      $('touch').querySelector('[data-act="attackR"]')?.classList.toggle('ready', readyR);
    }
  }

  // Police proximity badge
  const copsOn = race.copNear < 160 && !p.finished;
  if (hudCache.cops !== copsOn) {
    hudCache.cops = copsOn;
    $('cops').classList.toggle('hidden', !copsOn);
  }
  if (copsOn) {
    const ctxt = onFoot && race.copNear < 20 ? 'BUSTING!' : `POLICE · ${Math.round(race.copNear)}m`;
    setText('cops', ctxt);
  }

  // Upcoming sharp turn alert
  const turn = track.turnAhead ? track.turnAhead(p.z, 95) : fallbackTurnAhead(track, p.z, 95);
  const sharp = p.riding && p.v > 24 && Math.abs(turn.curve) > 0.0055;
  const turnTxt = sharp ? (turn.curve < 0 ? '◄◄ SHARP LEFT' : 'SHARP RIGHT ►►') : '';
  if (hudCache.turn !== turnTxt) {
    hudCache.turn = turnTxt;
    $('turnWarn').textContent = turnTxt;
    $('turnWarn').classList.toggle('hidden', !turnTxt);
  }

  // Progress bar dots, 3rd place marker & gap text
  const L = track.length;
  let thirdProg = 0,
    firstProg = 0,
    secondProg = 0;
  race.racers.forEach((r, i) => {
    const d = dots[i];
    const hide = r.out || (r.isCop && r.cop.mode === 'wait');
    if (d.hid !== hide) {
      d.hid = hide;
      d.style.display = hide ? 'none' : '';
    }
    if (!hide) moveTo(d, r.progress / L);
    if (!r.isCop) {
      if (r.place === 1) firstProg = r.progress;
      else if (r.place === 2) secondProg = r.progress;
      else if (r.place === 3) thirdProg = r.progress;
    }
  });
  const third = thirdProg > 0;
  if (hudCache.third !== third) {
    hudCache.third = third;
    qmark.style.opacity = third ? '0.9' : '0';
  }
  moveTo(qmark, thirdProg / L);
  let gap = '';
  if (p.place === 1 && secondProg > 0) gap = `Lead +${Math.max(0, Math.round(p.progress - secondProg))}m`;
  else if (p.place <= QUALIFY && firstProg > 0) gap = `1st -${Math.max(0, Math.round(firstProg - p.progress))}m`;
  else if (thirdProg > 0) gap = `3rd -${Math.max(0, Math.round(thirdProg - p.progress))}m`;
  setText('gapText', gap);

  // Speed & hit flashes
  const sp = p.riding ? p.v : 0;
  $('speedfx').style.opacity = clamp((sp - 42) / 30, 0, 1) * 0.7 + (nitroActive ? 0.3 : 0);
  $('lookBtn').classList.toggle('active', input.lookBack);
}

function decayOverlays(dt) {
  hitFlash = Math.max(0, hitFlash - dt * 2.5);
  hitEdgeL = Math.max(0, hitEdgeL - dt * 3.2);
  hitEdgeR = Math.max(0, hitEdgeR - dt * 3.2);
  $('hitFlash').style.opacity = hitFlash;
  $('hitEdgeL').style.opacity = hitEdgeL;
  $('hitEdgeR').style.opacity = hitEdgeR;
  if (calloutT > 0) {
    calloutT -= dt;
    if (calloutT <= 0) $('callout').className = '';
  }
  if (bigTimer > 0) {
    bigTimer -= dt;
    if (bigTimer <= 0 && countdown <= 0) $('big').className = '';
  }
}

// ---------- results ----------
function finishRace() {
  const o = overState;
  const p = race.local;
  const lvl = save.level;
  const info = LEVEL_INFO[lvl - 1];
  const def = TRACKS[trackIdx];
  if (o.result !== 'finish') p.out = true; // no estimated time for someone who did not get there
  const rows = race.standings().map((r) => ({ ...r, isPlayer: r.id === 'me' }));
  const money = [];
  const flavors = [];
  let title, sub, cls;
  let note = '';
  const quitMid = o.result === 'quit';

  silence(true);
  if (!quitMid) save.stats.races++;

  if (o.result === 'finish') {
    const place = p.place;
    const prize = place <= PRIZE_SHARE.length ? Math.round(info.prize * PRIZE_SHARE[place - 1]) : 0;
    const bounty = p.bounty || 0;
    const q = place <= QUALIFY;
    title = place === 1 ? 'You won!' : q ? 'Qualified' : 'Did not qualify';
    cls = q ? 'win' : 'bad';
    sub =
      `${place}${ordinal(place)} of ${race.field.length} on ${def.name}.` +
      (q ? '' : ` You need a top ${QUALIFY} finish.`);
    money.push(['Prize', prize]);
    if (bounty > 0) money.push(['Cop bounty', bounty]);
    save.money += prize + bounty;
    save.stats.earned += prize + bounty;
    if (place === 1) save.stats.wins++;
    if (q) save.qualified[trackIdx] = true;
    if (!save.best[trackIdx] || place < save.best[trackIdx]) save.best[trackIdx] = place;
    if (prize + bounty > 0) sfx('cash');
  } else if (o.result === 'busted') {
    const fine = fineFor(lvl);
    title = 'Busted';
    cls = 'bad';
    sub = 'The police caught you off your bike.';
    money.push(['Bail & fine', -fine]);
    save.money -= fine;
    save.stats.busts++;
    flavors.push({
      bad: true,
      head: 'County Impound Citation',
      body: `Officer booked you for reckless evasion on ${def.name}. Bail posted at ${fmtMoney(fine)}.`,
    });
  } else if (o.result === 'wrecked') {
    const cost = repairFor(BIKES[save.bike], lvl);
    title = 'Wrecked';
    cls = 'bad';
    sub = 'Your bike is in pieces. Big Earl hauled it back and rebuilt it.';
    money.push(['Repairs', -cost]);
    save.money -= cost;
    flavors.push({
      bad: true,
      head: "Big Earl's Tow & Rebuild",
      body: `Forks twisted, crankcase cracked. “You owe me ${fmtMoney(cost)} for parts and welding.”`,
    });
  } else {
    title = 'Quit';
    cls = 'bad';
    sub = 'You pulled out of the race. Knockouts and grudges were voided.';
    if (race.started && race.time > 3 && save.money >= 100) {
      money.push(['Roadside tow', -100]);
      save.money -= 100;
    }
  }

  const newBeef = [];
  if (!quitMid) {
    save.stats.kos += p.ko || 0;
    for (const r of race.field) {
      if (r.kind !== 'ai') continue;
      const prev = save.grudges[r.name] || 0;
      const next = r.koBy === p ? Math.min(3, prev + 1) : Math.max(0, prev - 0.25);
      save.grudges[r.name] = next;
      if (r.koBy === p && next >= 1) newBeef.push(r.name);
    }
  }

  if (o.result === 'finish' && (p.ko || p.steals || p.copKos)) {
    flavors.push({
      bad: false,
      head: 'Street Action',
      body: `${p.ko || 0} knockouts · ${p.steals || 0} weapons stolen${p.copKos ? ` · ${p.copKos} cops downed` : ''}.`,
    });
  }
  if (newBeef.length) {
    flavors.push({
      bad: true,
      head: 'Rival Grudge',
      body: `${newBeef.slice(0, 2).join(' & ')} won't forget getting put in the ditch.`,
    });
  }

  money.push(['Cash', save.money]);
  if (save.money < 0) {
    const reason = o.result === 'busted' ? 'You could not pay the fine.' : 'You could not pay for the repairs.';
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch {
      /* ignore */
    }
    const stats = save.stats;
    save = null;
    setMode('gameover');
    silence(true);
    $('hud').classList.add('hidden');
    $('touch').classList.add('hidden');
    show('gameover');
    $('goTitle').textContent = o.result === 'busted' ? 'Locked up' : 'Broke';
    $('goText').textContent =
      `${reason} Reached Level ${lvl}. ${stats.races} races, ${stats.wins} wins, ${stats.kos} knockouts, ${fmtMoney(
        stats.earned,
      )} earned.`;
    return;
  }

  if (save.qualified.every(Boolean)) {
    if (save.level < LEVELS) {
      save.level++;
      save.qualified = TRACKS.map(() => false);
      save.best = TRACKS.map(() => 0);
      const bonus = LEVEL_INFO[save.level - 1].extra;
      save.money += bonus;
      save.stats.earned += bonus;
      money.splice(money.length - 1, 0, ['Level bonus', bonus]);
      money[money.length - 1][1] = save.money;
      note = `Level ${save.level} unlocked! Longer roads, faster riders and more police.`;
      sfx('levelup');
    } else if (!save.champion) {
      save.champion = true;
      note = 'Champion! You qualified on every road at the top level. Keep racing for cash.';
      sfx('levelup');
    }
  }

  persist();
  setMode('results');
  $('touch').classList.add('hidden');
  $('hud').classList.add('hidden');
  $('resOk').textContent = 'Continue';
  show('results');
  $('resKicker').textContent = `Level ${lvl} · ${def.name}`;
  $('resTitle').textContent = title;
  $('resTitle').className = cls;
  $('resSub').textContent = sub;
  $('resTable').innerHTML =
    '<tr><th></th><th>Rider</th><th>Time</th></tr>' +
    rows
      .map(
        (r) =>
          `<tr class="${r.isPlayer ? 'me' : ''} ${r.dnf ? 'dnf' : ''}"><td>${r.place ?? '–'}</td><td>${escapeHtml(r.name)}</td><td>${
            r.dnf ? (r.isPlayer && o.result !== 'finish' ? o.result : r.why) : fmtTime(r.time)
          }</td></tr>`,
      )
      .join('');
  $('resMoney').innerHTML =
    money
      .map(([k, v], i) => {
        const tot = i === money.length - 1;
        return `<div class="ln ${tot ? 'tot' : ''}"><span>${k}</span><span class="${tot ? '' : v < 0 ? 'neg' : v > 0 ? 'pos' : ''}">${
          !tot && v > 0 ? '+' : ''
        }${fmtMoney(v)}</span></div>`;
      })
      .join('') + (note ? `<div class="note">${note}</div>` : '');
  $('resFlavor').innerHTML = flavors
    .map((fl) => `<div class="res-box ${fl.bad ? 'bad' : ''}"><b>${fl.head}</b>${escapeHtml(fl.body)}</div>`)
    .join('');
}

// ---------- camera ----------
const _a = new THREE.Vector3(),
  _b = new THREE.Vector3(),
  _fwd = new THREE.Vector3(),
  _right = new THREE.Vector3(),
  _up = new THREE.Vector3(0, 1, 0),
  _camUp = new THREE.Vector3(0, 1, 0);

function updateCamera(dt) {
  const r = race.camTarget;
  const t = track;
  const riding = r.riding;
  const z = riding ? r.z : r.rz;
  const x = riding ? r.x : r.rx;
  const y = riding ? r.yb : r.ry - 0.6;
  const sp = riding ? r.v : 0;

  if (demo) {
    cam.z = Math.abs(cam.z - z) > 40 ? z : damp(cam.z, z, 14, dt);
    cam.x = damp(cam.x, x * 0.85, 6, dt);
    return demoCamera(dt, r, z, x, y);
  }

  const snap = Math.abs(cam.z - z) > 40;
  cam.z = snap ? z : damp(cam.z, z, 14, dt);
  cam.x = snap ? x * 0.85 : damp(cam.x, x * 0.85, 7, dt);

  const lookBack = mode === 'race' && input.lookBack && r === race.local && riding;
  let back, h, lookAheadZ, lookX, targetFov;

  if (lookBack) {
    back = -1.6;
    h = 1.85;
    lookAheadZ = z - 36;
    lookX = x;
    targetFov = 68;
  } else if (!riding) {
    // Frame both tumbling/running rider and sliding bike ahead
    const midZ = lerp(r.rz, r.bz, 0.25);
    back = 8.4;
    h = 3.15;
    lookAheadZ = midZ + 8;
    lookX = lerp(r.rx, r.bx, 0.35);
    targetFov = 62;
  } else {
    const close = cam.mode === 1;
    const wheelie = r.wheelie || 0;
    const nitroSurge = r.nitroT > 0 ? 0.65 : 0;
    const brakeDive = (r.ctl?.brake || 0) * 0.35;
    const landDip = r.landT > 0 ? Math.sin(Math.min(1, r.landT * 6) * Math.PI) * 0.22 : 0;
    back = (close ? 3.55 : 6.75 + sp * 0.028) + nitroSurge - brakeDive;
    h = (close ? 1.62 : 2.72) - landDip - wheelie * 0.12;
    lookAheadZ = z + (close ? 16 : 14);
    lookX = x * 0.6 + cam.x * 0.4;
    targetFov = 60 + sp * 0.16 + (r.nitroT > 0 ? 9 : 0) + wheelie * 2.5 + (r.draft || 0) * 3.5;
  }

  const cz = cam.z - back;
  const ground = t.heightAt(cz);
  const targetY = Math.max(ground, lerp(t.heightAt(z), y, 0.6)) + h;
  cam.y = snap ? targetY : damp(cam.y, targetY, 8, dt);

  t.toWorld(cz, cam.x, 0, camera.position);
  camera.position.y = Math.max(cam.y, ground + 1.15);

  t.toWorld(lookAheadZ, lookX, 0, _a);
  _a.y = lerp(t.heightAt(lookAheadZ), y, 0.48) + (lookBack ? 1.1 : 1.1 + (r.wheelie || 0) * 0.35);

  // Camera-local directional shake
  if (cam.shake > 0) {
    _fwd.subVectors(_a, camera.position).normalize();
    _right.crossVectors(_fwd, _up).normalize();
    const s = cam.shake * cam.shake;
    const lat = (Math.random() - 0.5) * s + cam.shakeDir * s * 0.7;
    const vert = (Math.random() - 0.5) * s * 0.7;
    camera.position.addScaledVector(_right, lat);
    camera.position.y += vert;
    cam.shake = Math.max(0, cam.shake - dt * 1.8);
    cam.shakeDir = damp(cam.shakeDir, 0, 8, dt);
  }

  // Horizon roll into corners (zero roll when looking back or crashed)
  const targetRoll = lookBack || !riding ? 0 : -r.lean * 0.085;
  cam.roll = damp(cam.roll, targetRoll, 9, dt);
  _fwd.subVectors(_a, camera.position).normalize();
  _right.crossVectors(_fwd, _up).normalize();
  _camUp.copy(_up).addScaledVector(_right, Math.sin(cam.roll)).normalize();
  camera.up.copy(_camUp);
  camera.lookAt(_a);

  cam.fov = damp(cam.fov, targetFov, 4, dt);
  if (Math.abs(cam.fov - cam.prevFov) > 0.02) {
    cam.prevFov = cam.fov;
    camera.fov = cam.fov;
    camera.updateProjectionMatrix();
  }

  // rear view
  if (mirrorRect && riding && !lookBack) {
    t.toWorld(z + 0.45, x, 0, rearCam.position);
    rearCam.position.y = y + 1.62;
    t.toWorld(z - 32, x, 0, _b);
    _b.y = t.heightAt(z - 32) + 1.05;
    rearCam.up.set(0, 1, 0);
    rearCam.lookAt(_b);
  }
}

function demoCamera(dt, r, z, x, y) {
  const t = track;
  cam.demoT += dt;
  const shot = Math.floor(cam.demoT / 7) % 3;
  if (shot !== cam.demoCut) {
    cam.demoCut = shot;
    cam.anchor = z + 60;
    cam.side = Math.random() < 0.5 ? -1 : 1;
  }
  if (shot === 1) {
    if (cam.anchor === undefined || z > cam.anchor + 30) cam.anchor = z + 70;
    t.toWorld(cam.anchor, cam.side * 9, 0, camera.position);
    camera.position.y += 1.2;
  } else {
    const ang = cam.demoT * 0.15 + shot;
    t.toWorld(cam.z - 6 + Math.cos(ang) * 2, cam.x + Math.sin(ang) * 5, 0, camera.position);
    camera.position.y = Math.max(t.heightAt(cam.z - 6), y) + 2.6;
  }
  _a.set(0, 0, 0);
  t.toWorld(z + 3, x, 0, _a);
  _a.y = y + 1;
  camera.up.set(0, 1, 0);
  camera.lookAt(_a);
  if (Math.abs(camera.fov - 58) > 0.05) {
    camera.fov = 58;
    cam.prevFov = 58;
    camera.updateProjectionMatrix();
  }
}

// dev only: ride the player like a decent AI so whole races can be simulated (TB.auto = true)
function autopilot() {
  const p = race.local;
  if (!p.riding) return;
  const c = track.curveAt(p.z);
  const sr = p.handling * (2.5 + 7.5 * Math.min(1, p.v / 22));
  const mc = track.maxCurve(p.z, 35 + p.v * 1.3);
  const vt = mc > 1e-4 ? Math.sqrt(9 / (0.34 * mc)) : 99;
  let tx = 2.5;
  for (const car of race.traffic.cars) {
    const dz = car.z - p.z;
    if (dz > -5 && dz < 90 && Math.abs(car.x - tx) < 2.2) tx = car.x > 0 ? -0.5 : 4.5;
  }
  input.steer = clamp(((tx - p.x) * 1.5 + c * p.v * p.v * 0.34) / sr, -1, 1);
  input.throttle = p.v < vt ? 1 : 0;
  input.brake = p.v > vt + 4 ? 1 : 0;
  for (const o of race.racers) {
    if (o === p || !o.riding || Math.abs(o.z - p.z) > 1.2 || Math.abs(o.x - p.x) > 1.5) continue;
    if (Math.random() < 0.15) input.actions.add(o.x > p.x ? 'attackR' : 'attackL');
  }
}

// ---------- main loop (zero per-frame scratch allocations) ----------
let last = performance.now();
const perf = { t: 0, n: 0, fast: 0, slow: 0, warm: 0, tried: 0, useless: 0, stop: false, climbed: false, max: 1 };
const _ctl = {
  steer: 0,
  throttle: 0,
  auto: false,
  brake: 0,
  attackL: false,
  attackR: false,
  chargeL: false,
  chargeR: false,
  releaseL: false,
  releaseR: false,
  kick: false,
  nitro: false,
  block: false,
  wheelie: false,
};
const _quiet = {
  steer: 0,
  throttle: 0,
  auto: false,
  brake: 0,
  attackL: false,
  attackR: false,
  chargeL: false,
  chargeR: false,
  releaseL: false,
  releaseR: false,
  kick: false,
  nitro: false,
  block: false,
  wheelie: false,
};
const _ctls = {};

function handleMenuEsc() {
  if (activeScreen === 'settings' || activeScreen === 'help') {
    if (backTo === 'title') openTitle();
    else show(backTo);
    return true;
  }
  if (mode === 'pause') {
    resume();
    return true;
  }
  if (activeScreen === 'shop' || activeScreen === 'rivals' || activeScreen === 'pre') {
    openHub();
    return true;
  }
  if (activeScreen === 'hub' || activeScreen === 'online') {
    openTitle();
    return true;
  }
  if (activeScreen === 'room') {
    leaveOnline();
    return true;
  }
  if (activeScreen === 'results') $('resOk').click();
  else if (activeScreen === 'gameover') $('goTitleBtn').click();
  return false;
}

// keys and controller buttons while a menu is open
function menuActions() {
  if (!activeScreen || fadeTimer !== null) return;
  const screen = $(activeScreen);
  if (input.usingPad) document.body.classList.remove('mouse');
  for (const dir of ['up', 'down', 'left', 'right']) if (input.take(dir)) moveFocus(screen, dir);
  if (input.take('esc') || (mode === 'pause' && input.take('pause'))) handleMenuEsc();
  else if (input.take('confirm')) pressFocused(screen);
}

// waiting times on the room and results screens
function onlineTexts() {
  const w = roomWaitText();
  if (mode === 'results') {
    if ($('resNext') && $('resNext').textContent !== w) $('resNext').textContent = w;
    return;
  }
  if ($('roomWait').textContent !== w) $('roomWait').textContent = w;
  const ping = onl.net.bestRtt < Infinity ? `${Math.round(onl.net.rtt)} ms` : '';
  if ($('roomPing').textContent !== ping) $('roomPing').textContent = ping;
}

// the race behind the menus moves on to another road
let demoTimer = null;
function nextDemo() {
  if (demoTimer !== null) return;
  const was = race;
  canvas.classList.add('swap');
  demoTimer = setTimeout(() => {
    demoTimer = null;
    if (race === was) buildRace(Math.floor(Math.random() * TRACKS.length), 1 + Math.floor(Math.random() * 2), true);
    requestAnimationFrame(() => requestAnimationFrame(() => canvas.classList.remove('swap')));
  }, 420);
}

const RESTING = new Set(['pause', 'results', 'gameover']);

function frame(now) {
  requestAnimationFrame(frame);
  const raw = Math.max(0, now - last) / 1000;
  last = now;
  let dt = Math.min(0.05, raw) * (DEV ? window.TB?.timeScale || 1 : 1);
  if (needResize) resize();
  input.enabled = mode === 'race' && !held;
  input.update(dt);
  if (DEV && window.TB.auto && mode === 'race' && race.local) autopilot();

  if (rubCooldown > 0) rubCooldown -= dt;

  if (mode === 'race') {
    if (input.take('pause') || input.take('esc')) openPause();
    if (input.take('cam')) {
      cam.mode = (cam.mode + 1) % 2;
      settings.camMode = String(cam.mode);
      saveSettings();
    }
    if (input.take('mirror')) {
      settings.mirror = mirrorOn() ? '0' : '1';
      saveSettings();
      $('mirror').classList.toggle('off', !mirrorOn());
      measureMirror();
    }
  } else if (!held) menuActions();

  if (onl.active && (mode === 'room' || mode === 'results')) onlineTexts();

  // Only an online race goes on behind the pause menu, the arcade's menu or the "turn your phone" overlay
  const running = onl.racing || !(held || RESTING.has(mode) || (mode === 'race' && uprightQuery.matches));
  let stepped = false;
  if (running) {
    if (cam.hitStop > 0 && !onl.racing) {
      cam.hitStop = Math.max(0, cam.hitStop - dt);
    } else {
      stepped = true;
      const act = mode === 'race';
      const p = race.local;
      const hasCharge = p && 'charge' in p;
      const relL = input.take('releaseL');
      const relR = input.take('releaseR');

      _ctl.steer = act ? input.steer : 0;
      _ctl.throttle = act ? input.throttle : 0;
      _ctl.auto = input.auto;
      _ctl.brake = act ? input.brake : 0;
      _ctl.attackL = act && (input.take('attackL') || (!hasCharge && relL));
      _ctl.attackR = act && (input.take('attackR') || (!hasCharge && relR));
      _ctl.chargeL = act && hasCharge && input.chargeL;
      _ctl.chargeR = act && hasCharge && input.chargeR;
      _ctl.releaseL = act && hasCharge && relL;
      _ctl.releaseR = act && hasCharge && relR;
      _ctl.kick = act && input.take('kick');
      _ctl.nitro = act && input.take('nitro');
      _ctl.block = act && input.block;
      _ctl.wheelie = act && input.wheelie;

      _quiet.steer = _ctl.steer;
      _quiet.throttle = _ctl.throttle;
      _quiet.auto = _ctl.auto;
      _quiet.brake = _ctl.brake;
      _quiet.chargeL = _ctl.chargeL;
      _quiet.chargeR = _ctl.chargeR;
      _quiet.block = _ctl.block;
      _quiet.wheelie = _ctl.wheelie;

      const n = Math.ceil(dt / (1 / 60));
      const id = race.local ? race.local.id : null;
      if (onl.racing) onlineStep(dt);
      else if (mode === 'race') runCountdown(dt);

      for (let i = 0; i < n; i++) {
        if (id) _ctls[id] = i ? _quiet : _ctl;
        race.step(dt / n, id ? _ctls : {}, !onl.racing);
      }
      if (id) delete _ctls[id];

      handleEvents(race.events);
      if (onl.racing) onlineAfterStep(dt);
      if (mode === 'race') {
        if (race.local && race.camTarget === race.local) updateHUD(dt);
        else if (onl.racing && race.camTarget) {
          setText('specName', race.camTarget.name);
          setText('specPlace', `${race.camTarget.place}${ordinal(race.camTarget.place)}`);
        }
        decayOverlays(dt);
        updateTips(dt);
      }
      if (!onl.racing && !demo) checkOver(dt);
      if (demo && race.time > 150) nextDemo();
    }
  }
  // a press during the short freeze of a hard hit counts when time moves again
  if (stepped || !running) input.clear();

  if (!running) {
    if (!stale) return;
    dt = 0;
  }
  stale = false;

  updateCamera(dt);
  view.sync(race.camTarget.riding ? race.camTarget.z : race.camTarget.rz, dt);
  world.update(cam.z, camera.position);
  sunLight.position.copy(camera.position).addScaledVector(world.sunDir, 100);
  sunLight.target.position.copy(camera.position);

  // Audio strictly gated to active race
  const p = race.local;
  if (p && running && mode === 'race' && !$('hud').classList.contains('spectating')) {
    const g = gearOf(p);
    let packD = Infinity,
      packV = 0,
      packPan = 0;
    const px = p.riding ? p.x : p.rx;
    const pz = p.riding ? p.z : p.rz;
    for (const r of race.racers) {
      if (r === p || !r.riding || r.out) continue;
      if (r.isCop && r.cop?.mode === 'wait') continue;
      const d = Math.hypot(r.z - pz, r.x - px);
      if (d < packD) {
        packD = d;
        packV = r.v;
        packPan = clamp((r.x - px) / 8, -0.9, 0.9);
      }
    }

    let copDist = Infinity,
      copRelV = 0,
      copPan = 0;
    for (const c of race.cops) {
      if (c.out || c.cop?.mode !== 'chase') continue;
      const d = Math.hypot(c.z - pz, c.x - px);
      if (d < copDist) {
        copDist = d;
        const dir = pz >= c.z ? 1 : -1;
        copRelV = (c.v - (p.riding ? p.v : 0)) * dir;
        copPan = clamp((c.x - px) / 8, -0.9, 0.9);
      }
    }

    const bikeDef = BIKES[p.bike] || BIKES[0];
    const offroad = p.offroad !== undefined ? p.offroad : Math.abs(p.x) > 9.5 ? 2 : Math.abs(p.x) > 7.3 ? 1 : 0;
    updateAudio(dt, {
      on: p.riding,
      rpm: g.rpm,
      gear: g.gear,
      throttle: p.riding ? p.ctl.throttle : 0,
      brake: p.riding ? p.ctl.brake : 0,
      speed: p.riding ? p.v : 0,
      air: p.air,
      offroad,
      skid: p.skid || 0,
      draft: p.draft || 0,
      nitro: p.nitroT > 0,
      rev: p.rev || 0,
      style: bikeDef.style || (bikeDef.nitro ? 'nitro' : p.bike >= 2 ? 'sport' : 'rat'),
      packDist: packD,
      packSpeed: packV,
      packPan,
      copDist,
      copRelV,
      copPan,
    });
  }

  // Render Shop 3D preview or Rearview Mirror onto offscreen canvas copy before main scene pass
  const pr = renderer.getPixelRatio();
  if (mode === 'shop' && shopCtx && shopCanvas) {
    shopAngle += dt * 0.7;
    shopTurntable.rotation.y = shopAngle;
    const stageRect = shopCanvas.parentElement?.getBoundingClientRect();
    if (stageRect && stageRect.width >= 10 && stageRect.height >= 10) {
      const sw = Math.min(Math.round(stageRect.width), viewW);
      const sh = Math.min(Math.round(stageRect.height), viewH);
      const cw = Math.min(1280, Math.round(sw * pr));
      const ch = Math.min(720, Math.round(sh * pr));
      if (shopCanvas.width !== cw || shopCanvas.height !== ch) {
        shopCanvas.width = cw;
        shopCanvas.height = ch;
      }
      if (sw > 10 && sh > 10) {
        shopCam.aspect = sw / sh;
        shopCam.updateProjectionMatrix();
        renderer.setScissorTest(true);
        renderer.setScissor(0, 0, sw, sh);
        renderer.setViewport(0, 0, sw, sh);
        renderer.setClearColor('#181920');
        renderer.render(shopScene, shopCam);
        renderer.setScissorTest(false);
        renderer.setClearColor(TRACKS[trackIdx].fog);
        const pw = Math.min(renderer.domElement.width, Math.round(sw * pr));
        const ph = Math.min(renderer.domElement.height, Math.round(sh * pr));
        const sy = Math.max(0, renderer.domElement.height - ph);
        shopCtx.clearRect(0, 0, shopCanvas.width, shopCanvas.height);
        shopCtx.drawImage(renderer.domElement, 0, sy, pw, ph, 0, 0, shopCanvas.width, shopCanvas.height);
      }
    }
  } else if (
    mirrorRect &&
    mirrorCtx &&
    mode === 'race' &&
    !$('hud').classList.contains('hidden') &&
    !$('hud').classList.contains('spectating') &&
    race.camTarget.riding &&
    !input.lookBack
  ) {
    const mw = Math.min(mirrorRect.w, viewW);
    const mh = Math.min(mirrorRect.h, viewH);
    if (mw > 10 && mh > 10) {
      const lm = view.models.get(race.camTarget.id);
      const prevVis = lm ? lm.root.visible : false;
      if (lm) lm.root.visible = false;
      renderer.setScissorTest(true);
      renderer.setScissor(0, 0, mw, mh);
      renderer.setViewport(0, 0, mw, mh);
      renderer.render(scene, rearCam);
      renderer.setScissorTest(false);
      if (lm) lm.root.visible = prevVis;

      const pw = Math.min(renderer.domElement.width, Math.round(mw * pr));
      const ph = Math.min(renderer.domElement.height, Math.round(mh * pr));
      const sy = Math.max(0, renderer.domElement.height - ph);
      mirrorCtx.save();
      mirrorCtx.setTransform(-1, 0, 0, 1, mirrorCanvas.width, 0);
      mirrorCtx.drawImage(renderer.domElement, 0, sy, pw, ph, 0, 0, mirrorCanvas.width, mirrorCanvas.height);
      mirrorCtx.restore();
    }
  }

  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, viewW, viewH);
  renderer.render(scene, camera);

  if (running) adaptQuality(raw);
}

// how the race went for the player, once nothing can change that any more
function outcome() {
  const p = race?.local;
  if (!p) return null;
  return p.finished ? 'finish' : p.state === 'busted' ? 'busted' : p.wrecked ? 'wrecked' : null;
}

function checkOver(dt) {
  const p = race.local;
  if (!p) return;
  if (overState) {
    overState.t += dt;
    if (mode === 'race' && overState.t > overState.delay) finishRace();
    return;
  }
  if (p.finished) overState = { result: 'finish', t: 0, delay: 3 };
  else if (p.state === 'busted') overState = { result: 'busted', t: 0, delay: 3 };
  else if (p.state === 'wreck') overState = { result: 'wrecked', t: 0, delay: 2.5 };
}

function adaptQuality(raw) {
  if (mode !== 'race' || settings.quality !== 'auto' || document.hidden) return;
  if (raw > 0.25) return; // ignore shader-compile / tab-switch spikes
  if (perf.warm < 3) {
    perf.warm += raw;
    return;
  }
  perf.t += raw;
  perf.n++;
  if (perf.t < 2) return;
  const avg = perf.t / perf.n;
  perf.t = perf.n = 0;
  if (perf.stop) return;
  const minScale = Math.min(window.devicePixelRatio || 1, 1.25) / basePixelRatio();
  if (avg > 0.021) {
    perf.fast = 0;
    if (++perf.slow < 2 || dprScale <= minScale) return;
    perf.slow = 0;
    // Fewer pixels twice over and no faster: something else sets the pace (a phone saving power runs
    // everything at 30 frames a second), so a blurry picture would buy nothing.
    perf.useless = perf.tried && avg > perf.tried * 0.93 ? perf.useless + 1 : 0;
    if (perf.useless >= 2) {
      perf.stop = true;
      dprScale = 1;
    } else if (perf.climbed) {
      perf.max = dprScale = dprScale / 1.1; // the last step up was one too many: stay below it
    } else {
      perf.tried = avg;
      dprScale = Math.max(minScale, dprScale * 0.85);
    }
    perf.climbed = false;
    needResize = true;
  } else {
    perf.slow = 0;
    if (avg < 0.0175 && dprScale < perf.max && ++perf.fast >= 4) {
      dprScale = Math.min(perf.max, dprScale * 1.1);
      perf.climbed = true;
      perf.tried = perf.useless = perf.fast = 0;
      needResize = true;
    }
  }
}

// ---------- online ----------
onl.net = new Online(onNet, onNetClose);

async function loadPublicRooms() {
  const ul = $('roomBrowser');
  if (!ul) return;
  ul.innerHTML = '<li class="muted">Checking rooms…</li>';
  try {
    const data = await fetch('/api/rooms').then((r) => r.json());
    if (mode !== 'online') return;
    const rooms = data.rooms || [];
    if (!rooms.length) {
      ul.innerHTML = '<li class="muted">No open races right now. Start a Quick race!</li>';
      return;
    }
    ul.innerHTML = rooms
      .map(
        (r) =>
          `<li><div><b>${escapeHtml(r.code)}</b> · ${escapeHtml(r.map || 'Track')}</div><span>${r.humans}/${MAX_HUMANS}</span><button class="btn tiny" data-join="${escapeHtml(r.code)}">Join</button></li>`,
      )
      .join('');
    for (const btn of ul.querySelectorAll('[data-join]')) {
      btn.onclick = () => {
        click();
        joinRoom(btn.dataset.join, true);
      };
    }
  } catch {
    if (mode === 'online') ul.innerHTML = '<li class="muted">Could not fetch room list.</li>';
  }
}

function clearRoomUrl() {
  history.replaceState(null, '', location.pathname + (DEV ? '?dev' : ''));
}

function openOnline(msg = '') {
  setMode('online');
  silence(true);
  $('hud').classList.add('hidden');
  $('touch').classList.add('hidden');
  show('online');
  $('onName').value = readStr(NAME_KEY);
  const sel = $('onBike');
  if (!sel.options.length) {
    BIKES.forEach((b, i) => sel.add(new Option(`${b.name} · ${Math.round(b.top * 3.6)} km/h`, i)));
  }
  sel.value = String(clamp(readStr(BIKE_KEY) | 0, 0, BIKES.length - 1));
  $('onMsg').textContent = msg;
  // someone who followed a friend's invite link came for that room
  const code = roomCode(new URLSearchParams(location.search).get('room'));
  if (code) $('onCode').value = code;
  $('onJoin').classList.toggle('primary', !!code);
  $('onQuick').classList.toggle('primary', !code);
  loadPublicRooms();
}

function hello() {
  const name = cleanName($('onName').value);
  const bikeIdx = clamp(Number($('onBike').value) || 0, 0, BIKES.length - 1);
  writeStr(NAME_KEY, name);
  writeStr(BIKE_KEY, String(bikeIdx));
  return { name, bike: bikeIdx, sid: onl.sid };
}

function joinRoom(code, pub) {
  unlockAudio();
  quickGen++;
  onl.active = true;
  onl.room = null;
  onl.tries = 0;
  onl.lost = false;
  const h = hello();
  onl.net.connect(code, pub, h);
  setMode('room');
  show('room');
  $('roomCode').textContent = code;
  $('roomPing').textContent = '';
  $('roomPlayers').innerHTML = '<li class="muted">Connecting…</li>';
  $('roomHost').classList.add('hidden');
  $('roomWait').textContent = '';
  const roomBike = $('roomBike');
  if (!roomBike.options.length) {
    BIKES.forEach((b, i) => roomBike.add(new Option(`${b.name} · ${Math.round(b.top * 3.6)} km/h`, i)));
  }
  roomBike.value = String(h.bike);
  history.replaceState(null, '', `?room=${code}${DEV ? '&dev' : ''}`);
}

async function quickRace() {
  const gen = ++quickGen;
  $('onMsg').textContent = 'Finding a race…';
  try {
    const r = await fetch('/api/quick').then((x) => x.json());
    if (gen !== quickGen || mode !== 'online') return;
    joinRoom(r.code, true);
  } catch {
    if (gen === quickGen)
      $('onMsg').textContent = 'Could not reach the race server. Check your connection and try again.';
  }
}

function leaveOnline(msg = '') {
  quickGen++;
  onl.active = false;
  onl.racing = false;
  onl.net.close();
  clearRoomUrl();
  silence(true);
  fadeTo(() => {
    buildRace(trackIdx, 1, true);
    openOnline(msg);
  });
}

function onNetClose(reason) {
  if (!onl.active) return;
  if (!onl.room || onl.tries >= 4)
    return leaveOnline(reason === 'timeout' ? 'Timed out connecting to the room.' : 'Lost the connection to the room.');
  onl.lost = true;
  if (!document.hidden) rejoin();
}
// A phone that was locked or a short drop in the network: go back into the same room.
function rejoin() {
  if (!onl.lost || !onl.active) return;
  onl.lost = false;
  const wait = onl.tries++ * 1200;
  if (onl.racing || mode !== 'room') {
    onl.racing = false;
    silence(true);
    cancelFade();
    fadeTo(() => {
      if (!onl.active || onl.racing) return;
      buildRace(trackIdx, 1, true);
      $('hud').classList.add('hidden');
      $('touch').classList.add('hidden');
      setMode('room');
      show('room');
      renderRoom();
    });
  }
  setTimeout(() => {
    if (onl.active && !onl.net.ws) onl.net.connect(onl.room.code, onl.room.pub, hello());
  }, wait);
}

function onNet(m) {
  switch (m.t) {
    case 'room':
      onl.room = m;
      onl.tries = 0;
      onl.me = m.you;
      onl.roomAt = performance.now();
      if (mode === 'room') renderRoom();
      break;
    case 'go':
      startOnlineRace(m);
      break;
    case 'snap':
      if (onl.racing) onl.snap = m;
      break;
    case 'ev':
      if (onl.racing) applyNetEvents(m.e);
      break;
    case 'res':
      if (onl.racing) showOnlineResults(m);
      break;
    case 'afk':
      leaveOnline(
        m.idle
          ? 'Nothing happened in the room for a while, so it was closed.'
          : 'You sat out a whole race, so you were taken out of the room.',
      );
      break;
    case 'full':
      onl.active = false;
      onl.net.close();
      clearRoomUrl();
      openOnline('That room is full (8 riders). Try another one.');
      break;
    case 'old':
      onl.active = false;
      onl.net.close();
      clearRoomUrl();
      openOnline('The game was updated. Reload the page to race online.');
      break;
  }
}

function renderRoom() {
  const m = onl.room;
  if (!m) return;
  const host = m.host === onl.me;
  $('roomCode').textContent = m.code;
  $('roomKind').textContent = m.pub ? 'Public room' : 'Private room';
  $('roomPlayers').innerHTML = m.players
    .map(
      (p) =>
        `<li><i style="background:${p.helmet}"></i><b>${escapeHtml(p.name)}</b>${p.id === onl.me ? ' <em>you</em>' : ''}${
          p.id === m.host ? ' <em>host</em>' : ''
        }<span>${BIKES[p.bike]?.name || ''}</span></li>`,
    )
    .join('');
  $('roomSlots').textContent = `${m.players.length} of ${MAX_HUMANS} riders · AI riders fill the rest of the grid`;
  const mine = m.players.find((p) => p.id === onl.me);
  if (mine) $('roomBike').value = String(mine.bike);
  $('roomBike').disabled = m.phase !== 'lobby';
  $('roomHost').classList.toggle('hidden', !host || m.phase !== 'lobby');
  $('roomTrack').value = m.track;
  $('roomLevel').value = m.level;
  $('roomInfo').textContent = `${TRACKS[m.track].name} · level ${m.level}`;
}

function roomWaitText() {
  const m = onl.room;
  if (!m) return '';
  if (!onl.net.open) return 'Connection lost. Getting you back in…';
  if (m.phase === 'race') return 'A race is on. You can watch it and join the next one.';
  if (m.startIn) {
    const left = Math.max(0, Math.ceil((m.startIn - (performance.now() - onl.roomAt)) / 1000));
    return left > 0 ? `Next race in ${left} s` : 'Starting…';
  }
  if (m.phase === 'results')
    return m.host === onl.me ? 'You can start the next race from the room.' : 'The host starts the next race.';
  return m.host === onl.me ? 'Start when everyone is in.' : 'Waiting for the host to start.';
}
const escapeHtml = (t) =>
  String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function startOnlineRace(m) {
  cancelFade();
  const inRace = m.roster.racers.some((r) => r.id === onl.me);
  setupRace(m.track, m.level, m.roster, {
    authority: false,
    remote: (r) => r.id !== onl.me,
    localId: inRace ? onl.me : null,
  });
  onl.racing = true;
  onl.startAt = m.startAt;
  onl.snap = null;
  onl.sendT = 0;
  onl.watchT = 0;
  onl.doneT = 0;
  enterRaceUI();
  if (!inRace) {
    $('specBar').classList.remove('hidden');
    showTip('Race in progress: you are watching. You join the next one.', 6);
  }
}

function onlineStep(dt) {
  const now = onl.net.serverNow();
  // The race clock follows the server's, but evenly: traffic is placed by it, so a jump would show.
  const real = Math.max(0, (now - onl.startAt) / 1000);
  const next = race.time + dt;
  race.time = !race.started || Math.abs(real - next) > 0.5 ? real : next + (real - next) * Math.min(1, dt * 2);
  race.started = now >= onl.startAt;
  race.countdown = race.started ? 0 : Math.max(0, (onl.startAt - now) / 1000);
  if (now < onl.startAt + 1000) showCount((onl.startAt - now) / 1000);
  if (onl.snap) {
    applySnap(onl.snap, now);
    onl.snap = null;
  }
  const mine = race.local;
  if (mine && mine.done) onl.doneT = (onl.doneT || 0) + dt;
  if (!mine || onl.doneT > 4) {
    if (mine && race.camTarget === mine) {
      onl.watchT = 0;
      silence(true);
      $('touch').classList.add('hidden');
      $('hud').classList.add('spectating');
      $('specBar').classList.remove('hidden');
      measureMirror();
      showTip('Your race is over. Watching the leaders until the results.', 5);
    }
    onl.watchT -= dt;
    if (onl.watchT <= 0 || race.camTarget.done) {
      onl.watchT = 10;
      const c = race.field
        .filter((r) => r !== mine && !r.out && !r.finished && r.riding)
        .sort((a, b) => a.place - b.place);
      const h = c.find((r) => r.isHuman);
      if (c.length) race.camTarget = h || c[0];
    }
  }
}

function onlineAfterStep(dt) {
  const p = race.local;
  if (!p) return;
  onl.sendT -= dt;
  if (onl.sendT <= 0) {
    onl.sendT = 1 / 12;
    onl.net.send({ t: 's', at: Math.round(onl.net.serverNow()), d: packMotion(p) });
  }
}

function applySnap(m, now) {
  const age = Math.max(0, Math.min(0.5, (now - m.now) / 1000));
  for (const row of m.r) {
    const r = race.byId.get(row[0]);
    if (!r) continue;
    if (r === race.local) {
      if (r.riding) r.health = row[2];
      r.weapon = WEAPON_LIST[row[3]] || null;
      // the server has scrapped this bike
      if (row[9] && !r.done && !r.wrecked) {
        r.dmg = Math.max(r.dmg, r.armor);
        r.wrecked = true;
        if (r.riding) race.crash(r, 'ko');
      }
      continue;
    }
    // where the rider and the bike are drawn now; the way to the new place is ridden, not jumped
    const on = r.riding;
    const from = on ? [r.z, r.x, r.z, r.x, r.lean] : [r.rz, r.rx, r.bz, r.bx, 0];
    unpackMotion(r, row[1]);
    unpackServerOwned(r, row);
    if (r.riding) {
      r.z += r.v * age;
      r.x += r.vx * age;
    }
    const off = {};
    const ease = (key, was, max) => {
      const d = r[key] - was;
      if (Math.abs(d) > max) return;
      off[key] = d;
      r[key] = was;
    };
    if (r.riding) {
      ease('z', from[2], 14);
      ease('x', from[3], 5);
      ease('lean', from[4], 2);
    } else {
      ease('rz', from[0], 14);
      ease('rx', from[1], 5);
      ease('bz', from[2], 14);
      ease('bx', from[3], 5);
    }
    r.net = off;
  }
}

function applyNetEvents(list) {
  const p = race.local;
  const out = [];
  for (const e of list) {
    const r = race.byId.get(e.a),
      o = race.byId.get(e.o);
    switch (e.k) {
      case 'hit':
        if (!r || !o) break;
        if (o === p) {
          if (p.riding) {
            p.push += e.push;
            p.v *= e.slow;
            p.health = e.h;
          }
          if (typeof e.bikeDmg === 'number' && e.bikeDmg > 0) {
            p.dmg = Math.min(p.armor, Math.max(p.dmg, p.dmg + e.bikeDmg));
          }
          if (e.wrecked && !p.wrecked) {
            p.dmg = Math.max(p.dmg, p.armor);
            p.wrecked = true;
            if (p.riding) race.crash(p, 'ko', e.side || 0);
          }
        }
        o.hitT = 0.3;
        out.push({ type: 'hit', r, o, kind: e.kind, weapon: e.w, side: e.side, charge: e.charge || 0 });
        break;
      case 'ko':
        if (!r || !o) break;
        if (o === p && p.riding) race.crash(p, 'ko', e.side);
        out.push({ type: 'ko', r, o, steal: e.steal });
        break;
      case 'steal':
        if (o) o.weapon = null;
        if (o === p && p) p.atk = null;
        if (r && e.w) r.weapon = e.w;
        if (r && o) out.push({ type: 'steal', r, o, weapon: e.w });
        break;
      case 'pickup':
        if (r && e.w) r.weapon = e.w;
        for (const k of race.pickups) if (k.id === e.i) k.taken = true;
        if (r) out.push({ type: 'pickup', r, weapon: e.w });
        break;
      case 'drop':
        if (r) r.weapon = null;
        race.pickups.push({
          id: e.i,
          z: e.z,
          x: e.x,
          y: track.heightAt(e.z),
          kind: e.w,
          rot: Math.random() * 6.28,
          taken: false,
        });
        break;
      case 'copKo':
        if (r && o) out.push({ type: 'copKo', r, o, bounty: e.b });
        break;
      case 'clash':
        if (r === p && p.riding) {
          p.push -= (e.side || 1) * (e.sep || 2.6);
          p.shockT = Math.max(p.shockT, 0.28);
        } else if (o === p && p.riding) {
          p.push += (e.side || 1) * (e.sep || 2.6);
          p.shockT = Math.max(p.shockT, 0.28);
        }
        if (r && o) out.push({ type: 'clash', r, o });
        break;
      case 'block':
        if (o === p) {
          if (p.riding && e.push) p.push += e.push;
          if (typeof e.h === 'number') p.health = e.h;
          if (typeof e.bikeDmg === 'number' && e.bikeDmg > 0) {
            p.dmg = Math.min(p.armor, Math.max(p.dmg, p.dmg + e.bikeDmg));
          }
          if (e.wrecked && !p.wrecked) {
            p.dmg = Math.max(p.dmg, p.armor);
            p.wrecked = true;
            if (p.riding) race.crash(p, 'ko', e.side || 0);
          }
        } else if (r === p && p.riding && e.rPush) {
          p.push += e.rPush;
          p.shockT = Math.max(p.shockT, 0.22);
        }
        if (r && o) out.push({ type: 'block', r, o, side: e.side });
        break;
      case 'busted':
        if (o === p && p && p.state !== 'busted') {
          p.state = 'busted';
          p.st = 0;
          p.v = 0;
          p.vx = 0;
        }
        if (o) out.push({ type: 'busted', r, o });
        break;
      case 'cops':
        if (o) out.push({ type: 'cops', r, o });
        break;
      case 'crash':
        if (r) out.push({ type: 'crash', r, kind: e.kind, speed: e.sp });
        break;
      case 'miss':
        if (r) out.push({ type: 'miss', r });
        break;
    }
  }
  handleEvents(out);
}

function showOnlineResults(m) {
  onl.racing = false;
  setMode('results');
  silence(true);
  $('hud').classList.add('hidden');
  $('touch').classList.add('hidden');
  show('results');
  const me = m.rows.find((r) => r.id === onl.me);
  const def = TRACKS[m.track];
  $('resKicker').textContent = `Online · ${def.name} · level ${m.level}`;
  if (!me) $('resTitle').textContent = 'Race over';
  else if (me.dnf)
    $('resTitle').textContent = me.why === 'busted' ? 'Busted' : me.why === 'wrecked' ? 'Wrecked' : 'Did not finish';
  else $('resTitle').textContent = me.place === 1 ? 'You won!' : `${me.place}${ordinal(me.place)} place`;
  $('resTitle').className = me && !me.dnf && me.place <= 3 ? 'win' : me ? 'bad' : '';
  const humans = m.rows.filter((r) => r.human);
  const best = humans.find((r) => !r.dnf);
  $('resSub').textContent = best
    ? `First human home: ${best.id === onl.me ? 'you' : best.name}.`
    : 'No human finished.';
  $('resTable').innerHTML =
    '<tr><th></th><th>Rider</th><th>Time</th></tr>' +
    m.rows
      .map(
        (r) =>
          `<tr class="${r.id === onl.me ? 'me' : r.human ? 'hum' : ''} ${r.dnf ? 'dnf' : ''}"><td>${r.place ?? '–'}</td><td>${escapeHtml(
            r.name,
          )}${r.human ? ' ★' : ''}</td><td>${r.dnf ? r.why : fmtTime(r.time)}</td></tr>`,
      )
      .join('');
  $('resMoney').innerHTML =
    '<div class="ln tot"><span>Your knockouts</span><span>' +
    (me ? me.ko : 0) +
    '</span></div>' +
    (me && (me.steals || me.copKos)
      ? `<div class="ln"><span>Steals · Cops downed</span><span>${me.steals || 0} · ${me.copKos || 0}</span></div>`
      : '') +
    humans
      .map(
        (h) =>
          `<div class="ln"><span>${escapeHtml(h.name)}</span><span>${h.ko} KO${h.steals ? ` · ${h.steals} STL` : ''}</span></div>`,
      )
      .join('') +
    '<div class="note" id="resNext"></div>';
  $('resFlavor').innerHTML = '';
  $('resOk').textContent = 'Back to the room';
}

// ---------- pause ----------
function openPause() {
  if (mode !== 'race') return;
  // finished, busted or wrecked: there is nothing left to pause, so go on to the results
  if (!onl.racing && overState) return finishRace();
  setMode('pause');
  input.resetAll();
  show('pause');
  $('restartBtn').classList.toggle('hidden', onl.racing || !!outcome());
  $('quitBtn').textContent = onl.active ? 'Leave online race' : 'Quit race';
  $('pauseTitle').textContent = onl.racing ? 'Menu (race still on!)' : 'Paused';
  silence(true);
  $('pSound').textContent = isMuted() ? 'Sound: off' : 'Sound: on';
}
function resume() {
  setMode('race');
  show(null);
  input.resetAll();
  input.autoGas = mobile && settings.gas === '1';
  $('touch').classList.toggle('autogas', settings.gas === '1');
  last = performance.now();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    input.resetAll();
    if (mode === 'race') openPause();
    silence(true);
    holdAudio(true);
  } else {
    stale = true;
    if (!held) holdAudio(false);
    rejoin();
  }
});
addEventListener('blur', () => {
  input.resetAll();
  if (mode !== 'race' || onl.racing) return;
  blurredAt = performance.now();
  openPause();
});
addEventListener('gamepaddisconnected', () => {
  if (input.usingPad && !onl.racing) openPause();
});
// turning the phone upright covers the race, so stop it (before the start the countdown just waits)
uprightQuery.addEventListener?.('change', () => {
  stale = true;
  if (uprightQuery.matches && !onl.racing && race?.started) openPause();
});
// the focus outline is only for people who move through menus with keys or a controller
addEventListener('pointerdown', () => document.body.classList.add('mouse'), true);
addEventListener('keydown', () => document.body.classList.remove('mouse'), true);

// ---------- buttons ----------
function wire() {
  askTwice(
    $('newBtn'),
    () => save && 'Erase this career? Press again',
    () => {
      save = newSave();
      persist();
      openHub();
    },
  );
  $('continueBtn').onclick = () => {
    click();
    openHub();
  };
  $('soundBtn').onclick = $('pSound').onclick = (e) => {
    unlockAudio();
    setMuted(!isMuted());
    e.target.textContent = isMuted() ? 'Sound: off' : 'Sound: on';
  };
  const sub = (id, from) => {
    backTo = from;
    show(id);
    if (id === 'settings') {
      $('setQuality').value = settings.quality;
      $('setMirror').value = settings.mirror;
      $('setCam').value = settings.camMode;
      $('setGas').value = settings.gas;
      $('setVolume').value = getVolume();
    }
  };
  $('helpBtn').onclick = () => (click(), sub('help', 'title'));
  $('settingsBtn').onclick = () => (click(), sub('settings', 'title'));
  $('pHelp').onclick = () => (click(), sub('help', 'pause'));
  $('pSettings').onclick = () => (click(), sub('settings', 'pause'));
  for (const b of document.querySelectorAll('.back'))
    b.onclick = () => {
      click();
      if (backTo === 'title') openTitle();
      else show(backTo);
    };
  $('setQuality').onchange = (e) => {
    settings.quality = e.target.value;
    saveSettings();
    dprScale = 1;
    perf.t = perf.n = perf.fast = perf.slow = perf.warm = perf.tried = perf.useless = 0;
    perf.stop = perf.climbed = false;
    perf.max = 1;
    resolveQuality();
    $('mirror').classList.toggle('off', !mirrorOn());
    resize();
  };
  $('setMirror').onchange = (e) => {
    settings.mirror = e.target.value;
    saveSettings();
    $('mirror').classList.toggle('off', !mirrorOn());
    measureMirror();
  };
  $('setCam').onchange = (e) => {
    settings.camMode = e.target.value;
    cam.mode = clamp(Number(settings.camMode) || 0, 0, 1);
    saveSettings();
  };
  $('setGas').onchange = (e) => {
    settings.gas = e.target.value;
    saveSettings();
    input.autoGas = mobile && settings.gas === '1';
    $('touch').classList.toggle('autogas', settings.gas === '1');
  };
  $('setVolume').oninput = (e) => setVolume(Number(e.target.value));

  $('hubBack').onclick = () => (click(), openTitle());
  $('shopBtn').onclick = () => (click(), openShop());
  $('rivalsBtn').onclick = () => (click(), openRivals());
  $('rivalsBack').onclick = () => (click(), openHub());
  $('shopBack').onclick = () => (click(), openHub());
  $('preBack').onclick = () => (click(), openHub());
  $('raceBtn').onclick = () => {
    click();
    resolveQuality();
    resize();
    startRace();
  };
  $('pauseBtn').onclick = () => openPause();
  $('lookBtn').addEventListener('pointerdown', (e) => {
    input.touch.lookBack = true;
    try {
      $('lookBtn').setPointerCapture(e.pointerId); // sliding off the button still ends the look back
    } catch {
      /* ignore */
    }
    e.preventDefault();
  });
  const lookUp = () => {
    input.touch.lookBack = false;
  };
  $('lookBtn').addEventListener('pointerup', lookUp);
  $('lookBtn').addEventListener('pointercancel', lookUp);
  $('resumeBtn').onclick = () => (click(), resume());
  $('restartBtn').onclick = () => {
    click();
    startRace();
  };
  $('quitBtn').onclick = $('rotateQuit').onclick = () => {
    click();
    if (onl.active) return leaveOnline();
    // a scrapped bike still has to be paid for
    overState = { result: outcome() || 'quit', t: 0, delay: 0 };
    silence(true);
    finishRace();
  };
  $('resOk').onclick = () => {
    // a fight button still being hammered as the results come up must not skip them
    if (performance.now() - shownAt < 500) return;
    click();
    silence(true);
    if (onl.active) {
      fadeTo(() => {
        buildRace(trackIdx, 1, true);
        setMode('room');
        show('room');
        renderRoom();
      });
      return;
    }
    fadeTo(() => {
      buildRace(trackIdx, save.level, true);
      openHub();
    });
  };
  // inside the arcade's player the arcade has its own menu, so the link is only for direct visits
  if (window.top !== window) $('arcadeLink').remove();
  $('onlineBtn').onclick = () => (click(), openOnline());
  $('onBack').onclick = () => {
    click();
    quickGen++;
    if (!onl.active) clearRoomUrl();
    openTitle();
  };
  $('refreshRooms').onclick = () => (click(), loadPublicRooms());
  $('onQuick').onclick = () => (click(), quickRace());
  $('onCreate').onclick = () => (click(), joinRoom(newCode(), false));
  $('onJoin').onclick = () => {
    click();
    const code = roomCode($('onCode').value);
    if (!code) return ($('onMsg').textContent = 'Room codes are 4 letters.');
    joinRoom(code, false);
  };
  $('onCode').onkeydown = (e) => e.key === 'Enter' && $('onJoin').onclick();
  $('roomLeave').onclick = () => (click(), leaveOnline());
  $('roomStart').onclick = () => (click(), onl.net.send({ t: 'start' }));
  $('roomBike').onchange = (e) => {
    const bike = clamp(Number(e.target.value) || 0, 0, BIKES.length - 1);
    writeStr(BIKE_KEY, String(bike));
    $('onBike').value = String(bike);
    onl.net.send({ t: 'bike', bike });
  };
  const sendCfg = () =>
    onl.net.send({ t: 'cfg', track: Number($('roomTrack').value), level: Number($('roomLevel').value) });
  $('roomTrack').onchange = sendCfg;
  $('roomLevel').onchange = sendCfg;
  TRACKS.forEach((t, i) => $('roomTrack').add(new Option(t.name, i)));
  for (let l = 1; l <= LEVELS; l++) $('roomLevel').add(new Option(`Level ${l}${l === 1 ? ' (easiest)' : ''}`, l));

  $('roomShare').onclick = async () => {
    click();
    const code = onl.room?.code || onl.net.code || '';
    const url = `${location.origin}${location.pathname}?room=${code}`;
    try {
      if (navigator.share && mobile)
        await navigator.share({ title: 'Throttle Brawl', text: 'Race me in Throttle Brawl', url });
      else {
        await navigator.clipboard.writeText(url);
        $('roomShare').textContent = 'Link copied!';
        setTimeout(() => ($('roomShare').textContent = 'Copy invite link'), 1800);
      }
    } catch {
      /* share sheet closed */
    }
  };
  $('goBtn').onclick = () => {
    click();
    save = newSave();
    persist();
    fadeTo(() => {
      buildRace(0, 1, true);
      openHub();
    });
  };
  $('goTitleBtn').onclick = () => {
    click();
    fadeTo(() => {
      buildRace(0, 1, true);
      openTitle();
    });
  };
  // not only the first time: phones stop the sound after a call or another app, and only a touch brings it back
  for (const type of ['pointerup', 'keydown'])
    addEventListener(type, () => (mode === 'race' || !audioReady) && ((audioReady = true), unlockAudio()));
}
let audioReady = false;

wire();
buildRace(Math.floor(Math.random() * TRACKS.length), 1, true);
if (roomCode(new URLSearchParams(location.search).get('room'))) openOnline();
else openTitle();
requestAnimationFrame(frame);
window.gameReady = true; // see the script in index.html
