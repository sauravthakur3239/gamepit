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
  fineFor,
  repairFor,
} from './sim/data.js';
import { Track } from './sim/track.js';
import { Layout } from './sim/layout.js';
import { RaceSim, makeRoster } from './sim/race.js';
import { World } from './world.js';
import { RaceView } from './view.js';
import { Input } from './input.js';
import { Online } from './online.js';
import { packMotion, unpackMotion, unpackServerOwned, MAX_HUMANS, newCode, roomCode, cleanName } from './sim/net.js';
import { unlockAudio, updateAudio, sfx, silence, isMuted, setMuted, getVolume, setVolume } from './audio.js';
import { clamp, damp, lerp, fmtMoney, fmtKm, fmtTime, ordinal } from './sim/util.js';

const $ = (id) => document.getElementById(id);
const DEV = new URLSearchParams(location.search).has('dev');
const mobile = matchMedia('(pointer: coarse)').matches;
const SAVE_KEY = 'throttlebrawl.save.v1';
document.body.classList.toggle('touch', mobile);

// ---------- settings ----------
const settings = Object.assign(
  { quality: 'auto', mirror: 'auto', gas: '1' },
  JSON.parse(localStorage.getItem('throttlebrawl.settings') || '{}'),
);
const saveSettings = () => localStorage.setItem('throttlebrawl.settings', JSON.stringify(settings));
let quality = 2;
function resolveQuality() {
  quality = settings.quality === 'auto' ? (mobile ? 0 : 2) : Number(settings.quality);
}
resolveQuality();
const mirrorOn = () => (settings.mirror === 'auto' ? !mobile && quality >= 1 : settings.mirror === '1');
const FOG_FAR = [400, 540, 700];

// ---------- renderer ----------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance' });
renderer.setClearColor('#000');
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(64, 16 / 9, 0.3, 900);
const rearCam = new THREE.PerspectiveCamera(55, 300 / 84, 0.5, 420);
const hemi = new THREE.HemisphereLight('#ffffff', '#556644', 1.15);
const sunLight = new THREE.DirectionalLight('#ffffff', 1.7);
scene.add(hemi, sunLight, sunLight.target);
let dprScale = 1;
function pixelRatio() {
  const base = quality >= 2 ? Math.min(devicePixelRatio, 2) : quality === 1 ? Math.min(devicePixelRatio, 1.3) : 0.85;
  return Math.max(0.5, base * dprScale);
}
let mirrorRect = null;
function resize() {
  renderer.setPixelRatio(pixelRatio());
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  measureMirror();
}
function measureMirror() {
  const el = $('mirror');
  if (!el || el.classList.contains('off') || $('hud').classList.contains('hidden')) return (mirrorRect = null);
  const r = el.getBoundingClientRect();
  const b = 4;
  mirrorRect = { x: r.left + b, y: innerHeight - r.bottom + b, w: r.width - b * 2, h: r.height - b * 2 };
  rearCam.aspect = mirrorRect.w / mirrorRect.h;
  rearCam.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const input = new Input($('touch'));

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
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (s && s.v === 1) return s;
  } catch {
    /* unreadable save: start fresh */
  }
  return null;
}
let save = loadSave();
const persist = () => save && localStorage.setItem(SAVE_KEY, JSON.stringify(save));

// ---------- race setup ----------
let track = null,
  world = null,
  view = null,
  race = null,
  demo = true,
  trackIdx = 0;
let mode = 'title';
// online state; net is the room connection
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
};
let overState = null; // single player: how the race ended
let countdown = 0;
const cam = { z: 0, x: 0, y: 0, mode: 0, shake: 0, fov: 64, demoT: 0, demoCut: 0 };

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

// shared by single player and online races
export function setupRace(ti, level, roster, opts) {
  if (view) view.dispose();
  if (world) world.dispose();
  const def = TRACKS[ti];
  trackIdx = ti;
  demo = !!opts.demo;
  track = new Track(def, level);
  const layout = new Layout(track);
  world = new World(scene, track, layout, quality);
  race = new RaceSim(track, layout, roster, opts);
  view = new RaceView(scene, race);
  overState = null;
  scene.fog = new THREE.Fog(def.fog, 60, FOG_FAR[quality]);
  camera.far = FOG_FAR[quality] + 220;
  camera.updateProjectionMatrix();
  renderer.setClearColor(def.fog);
  hemi.color.set(def.skyTop).lerp(new THREE.Color('#ffffff'), 0.8);
  hemi.groundColor.set(def.grass[0]).multiplyScalar(0.7);
  sunLight.color.set(def.sun).lerp(new THREE.Color('#ffffff'), 0.45);
  const r = race.camTarget;
  cam.z = r.z;
  cam.x = r.x;
  cam.y = track.heightAt(r.z) + 2.5;
  cam.shake = 0;
  cam.demoT = 0;
  buildProgressDots();
  if (DEV) window.TB = Object.assign(window.TB || {}, { race, track, world, save, scene, camera, renderer, input });
}

// ---------- screens ----------
const SCREENS = ['title', 'hub', 'pre', 'shop', 'results', 'pause', 'settings', 'help', 'gameover', 'online', 'room'];
let backTo = 'title';
function show(id) {
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
}
function fadeTo(fn) {
  $('fade').classList.add('on');
  setTimeout(() => {
    fn();
    requestAnimationFrame(() => $('fade').classList.remove('on'));
  }, 260);
}
const click = () => {
  unlockAudio();
  sfx('click');
};

function openTitle() {
  mode = 'title';
  $('hud').classList.add('hidden');
  $('touch').classList.add('hidden');
  show('title');
  const has = !!save;
  $('continueBtn').classList.toggle('hidden', !has);
  $('newBtn').classList.toggle('primary', !has);
  if (has) $('saveInfo').textContent = `Level ${save.level} · ${fmtMoney(save.money)}`;
  $('soundBtn').textContent = isMuted() ? 'Sound: off' : 'Sound: on';
}

function trackSwatch(def) {
  return `linear-gradient(180deg, ${def.skyTop} 0%, ${def.skyBot} 55%, ${def.grass[0]} 56%, ${def.grass[1]} 100%)`;
}
function openHub() {
  mode = 'hub';
  $('hud').classList.add('hidden');
  $('touch').classList.add('hidden');
  show('hub');
  $('hubLevel').textContent = save.level;
  $('hubMoney').textContent = fmtMoney(save.money);
  $('hubBike').textContent = BIKES[save.bike].name;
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
  // word on the street
  const grudgers = RIVALS.filter((r) => (save.grudges[r.name] || 0) >= 1);
  let rv, line;
  if (grudgers.length && Math.random() < 0.6) {
    rv = grudgers[Math.floor(Math.random() * grudgers.length)];
    line = [
      'You put me on the tarmac last time. I have been thinking about you ever since.',
      'Nobody knocks me off my bike twice. Watch your mirrors.',
      'I still have gravel in my elbow from you. You are going to pay for that.',
    ][Math.floor(Math.random() * 3)];
  } else {
    rv = RIVALS[Math.floor(Math.random() * RIVALS.length)];
    line = rv.lines[Math.floor(Math.random() * rv.lines.length)];
  }
  $('streetText').innerHTML = `<b>${rv.name}:</b> “${line}”`;
}

function openPre(i) {
  mode = 'pre';
  trackIdx = i;
  const def = TRACKS[i];
  const info = LEVEL_INFO[save.level - 1];
  const len = Math.round((def.baseLen + (save.level - 1) * 1400) / 100) * 100;
  show('pre');
  $('preKicker').textContent = `Level ${save.level} · Race ${i + 1} of 5`;
  $('preName').textContent = def.name;
  $('preBlurb').textContent = def.blurb;
  const traffic = def.traffic > 1.3 ? 'Heavy' : def.traffic < 0.85 ? 'Light' : 'Normal';
  $('preFacts').innerHTML = [
    ['Length', fmtKm(len)],
    ['Riders', FIELD],
    ['Police', info.cops],
    ['Traffic', traffic],
    ['Your bike', BIKES[save.bike].name],
  ]
    .map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`)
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

function openShop() {
  mode = 'shop';
  show('shop');
  const cur = BIKES[save.bike];
  const trade = Math.round(cur.price * 0.5);
  $('shopMoney').textContent = fmtMoney(save.money);
  $('shopTrade').textContent = fmtMoney(trade);
  const list = $('bikeList');
  list.innerHTML = '';
  const maxTop = BIKES[BIKES.length - 1].top,
    maxAcc = BIKES[BIKES.length - 1].accel,
    maxArm = BIKES[BIKES.length - 1].armor;
  BIKES.forEach((b, i) => {
    const own = i === save.bike;
    const cost = b.price - trade;
    const el = document.createElement('div');
    el.className = 'bike' + (own ? ' own' : '');
    el.style.setProperty('--paint', b.paint);
    const stat = (name, v, max, txt) =>
      `<div class="stat"><span>${name}</span><i style="--w:${Math.round((v / max) * 100)}%"></i><em>${txt}</em></div>`;
    el.innerHTML = `<div class="cls">${b.cls}</div><h3>${b.name}</h3><p>${b.blurb}</p>
      ${stat('Top speed', b.top, maxTop, Math.round(b.top * 3.6) + ' km/h')}
      ${stat('Accel', b.accel, maxAcc, b.accel.toFixed(1))}
      ${stat('Handling', b.handling, 1.2, Math.round(b.handling * 100))}
      ${stat('Toughness', b.armor, maxArm, b.armor)}
      ${b.nitro ? `<div class="stat"><span>Nitro</span><i style="--w:100%"></i><em>${b.nitro} bottles</em></div>` : ''}`;
    const btn = document.createElement('button');
    btn.className = 'btn' + (own ? '' : ' primary');
    if (own) {
      btn.textContent = 'Your bike';
      btn.disabled = true;
    } else {
      btn.textContent = cost >= 0 ? `Buy · ${fmtMoney(cost)}` : `Swap · get ${fmtMoney(-cost)}`;
      btn.disabled = save.money < cost;
      btn.onclick = () => {
        save.money -= cost;
        save.bike = i;
        persist();
        sfx('cash');
        openShop();
      };
    }
    el.appendChild(btn);
    list.appendChild(el);
  });
}

// ---------- racing ----------
function startRace() {
  fadeTo(() => {
    buildRace(trackIdx, save.level, false);
    enterRaceUI();
    countdown = 3.6;
  });
}
function enterRaceUI() {
  const p = race.local;
  mode = 'race';
  show(null);
  $('hud').classList.toggle('hidden', !p);
  $('touch').classList.toggle('hidden', !mobile || !p);
  $('touch').classList.toggle('autogas', settings.gas === '1');
  input.autoGas = mobile && settings.gas === '1';
  $('mirror').classList.toggle('off', !mirrorOn());
  $('feed').innerHTML = '';
  $('big').className = '';
  if (p) $('tNitro').classList.toggle('hidden', !BIKES[p.bike].nitro);
  measureMirror();
  lastCount = 4;
  tipT = 0;
  tipIdx = 0;
  input.clear();
}

let lastCount = 4;
function runCountdown(dt) {
  if (countdown <= 0) return;
  countdown -= dt;
  showCount(countdown - 0.6);
  if (countdown <= 0) $('big').className = '';
}
// 3, 2, 1, GO from the seconds left until the start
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
function feed(text, cls = '') {
  const el = document.createElement('div');
  el.textContent = text;
  if (cls) el.className = cls;
  const f = $('feed');
  f.prepend(el);
  while (f.children.length > 4) f.lastChild.remove();
  setTimeout(() => el.remove(), 3500);
}

let hitFlash = 0;
function handleEvents(list) {
  const p = race.local;
  const ct = race.camTarget;
  const focusZ = ct.riding ? ct.z : ct.rz;
  const vol = (r) => (r === p ? 1 : clamp(1 - Math.abs((r.riding ? r.z : r.rz) - focusZ) / 90, 0, 1) * 0.7);
  const name = (r) => (r.isCop ? 'The police' : r === p ? 'you' : r.name);
  for (const e of list) {
    if (demo && ['busted', 'wrecked', 'finish', 'cops', 'ko', 'steal'].includes(e.type)) continue;
    switch (e.type) {
      case 'swing':
        // online: our own swings are decided by the server
        if (e.r === p && onl.racing) onl.net.send({ t: 'atk', side: e.side, kick: e.kind === 'kick' });
        break;
      case 'hit': {
        const s = e.weapon === 'chain' ? 'chain' : e.weapon ? 'whack' : e.kind === 'kick' ? 'kick' : 'punch';
        sfx(s, e.r === p || e.o === p ? 1 : vol(e.o));
        if (e.o === p) {
          hitFlash = 1;
          cam.shake = Math.max(cam.shake, 0.25);
        } else if (e.r === p) cam.shake = Math.max(cam.shake, 0.08);
        break;
      }
      case 'miss':
        if (e.r === p) sfx('whoosh', 0.8);
        break;
      case 'ko':
        if (e.r === p) {
          sfx('ko');
          feed(`You knocked out ${name(e.o)}!` + (e.steal ? ` Took the ${e.steal}.` : ''), 'me');
        } else if (e.o === p) feed(`${name(e.r)} knocked you off!`, 'bad');
        else if (!p || Math.abs(e.o.progress - p.progress) < 200 || e.r.isHuman)
          feed(`${e.r.name} knocked out ${e.o.isCop ? 'a cop' : e.o.name}`);
        break;
      case 'steal':
        if (e.r === p) {
          sfx('grab');
          feed(`You grabbed ${name(e.o)}'s ${e.weapon}!`, 'me');
        } else if (e.o === p) feed(`${name(e.r)} took your ${e.weapon}!`, 'bad');
        break;
      case 'crash':
        sfx('crash', vol(e.r) * clamp(e.speed / 30, 0.4, 1));
        if (e.r === p) {
          cam.shake = 0.6;
          hitFlash = 0.7;
          if (!p.wrecked && !demo) showTip('Hang on: you run back to your bike automatically.', 3);
        }
        break;
      case 'thud':
        sfx('thud', vol(e.r));
        break;
      case 'land':
        if (e.r === p) {
          sfx('land', clamp(e.impact / 8, 0.3, 1));
          cam.shake = Math.max(cam.shake, clamp(e.impact / 40, 0.05, 0.2));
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
      case 'horn':
        sfx('horn', 0.8);
        break;
      case 'bump':
        if (e.r === p) sfx('scrape', 0.7);
        break;
      case 'runover':
        if (e.r === p) feed('Run over by traffic!', 'bad');
        break;
    }
  }
  list.length = 0;
}

// first-race coaching
const TIPS_KEY = [
  'Ride with <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or the arrow keys',
  'Riding next to someone? Hit them with <kbd>Q</kbd> (left) or <kbd>E</kbd> (right)',
  'Kick with <kbd>X</kbd>: it shoves riders into traffic',
  'Punch a rider off their bike to take their weapon',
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
  if (mobile || !save || save.stats.races > 2 || tipIdx >= TIPS_KEY.length || !race.local || race.local.done) return;
  tipT += dt;
  if (tipT > 1 + tipIdx * 6) showTip(TIPS_KEY[tipIdx++], 5);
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
function buildProgressDots() {
  const box = $('progDots');
  box.innerHTML = '';
  dots = race.racers.map((r) => {
    const i = document.createElement('i');
    if (r === race.local) i.className = 'me';
    else if (r.isHuman) i.className = 'human';
    if (r.isCop) i.className = 'cop';
    box.appendChild(i);
    return i;
  });
  for (const k in hudCache) delete hudCache[k];
}
function gearOf(r) {
  const ratio = clamp(r.v / r.top, 0, 1.2);
  if (r.v < 0.5) return { gear: 1, rpm: 1400 + r.ctl.throttle * 2500 };
  const g = Math.min(6, 1 + Math.floor(ratio * 6 * 0.999));
  const within = clamp(ratio * 6 - (g - 1), 0, 1.2);
  return { gear: g, rpm: 3800 + within * 8200 };
}
function updateHUD(dt) {
  const p = race.local;
  setText('placeNo', String(p.place));
  setText('placeSuf', ordinal(p.place));
  setText('placeOf', `of ${race.field.length}`);
  setText('raceTime', fmtTime(race.time));
  setText('spd', String(Math.round((p.riding ? p.v : 0) * 3.6)));
  const g = gearOf(p);
  setText('gear', String(g.gear));
  setWidth('rpmBar', (g.rpm - 1000) / 11500);
  setWidth('hpBar', p.health / p.maxHealth);
  const low = p.health / p.maxHealth < 0.3;
  if (hudCache.low !== low) {
    hudCache.low = low;
    $('hpBar').parentElement.classList.toggle('low', low);
  }
  setWidth('dmgBar', p.dmg / p.armor);
  const wtxt = p.weapon ? `✊ ${p.weapon}` : '';
  if (hudCache.weapon !== wtxt) {
    hudCache.weapon = wtxt;
    $('weapon').textContent = wtxt;
    $('weapon').classList.toggle('hidden', !wtxt);
  }
  const nk = `${p.bike.nitro}|${p.nitro}|${p.nitroT > 0}`;
  if (hudCache.nitro !== nk) {
    hudCache.nitro = nk;
    $('nitroPips').innerHTML = Array.from({ length: p.bike.nitro }, (_, i) => {
      const used = i >= p.nitro;
      const burn = used && i === p.nitro && p.nitroT > 0;
      return `<i class="${burn ? 'burn' : used ? 'used' : ''}"></i>`;
    }).join('');
  }
  const foe = race.focus();
  if (foe) {
    setText('foeName', foe.isCop ? 'Police' : foe.name);
    setWidth('foeBar', foe.health / foe.maxHealth);
    $('foe').classList.toggle('cop', !!foe.isCop);
  }
  if (hudCache.foeOn !== !!foe) {
    hudCache.foeOn = !!foe;
    $('foe').classList.toggle('hidden', !foe);
  }
  const copsOn = race.copNear < 160 && !p.finished;
  if (hudCache.cops !== copsOn) {
    hudCache.cops = copsOn;
    $('cops').classList.toggle('hidden', !copsOn);
  }
  const L = track.length;
  race.racers.forEach((r, i) => {
    const d = dots[i];
    const hide = r.out || (r.isCop && r.cop.mode === 'wait');
    d.style.display = hide ? 'none' : '';
    if (!hide) d.style.left = clamp(r.progress / L, 0, 1) * 100 + '%';
  });
  const sp = p.riding ? p.v : 0;
  $('speedfx').style.opacity = clamp((sp - 42) / 30, 0, 1) * 0.7 + (p.nitroT > 0 ? 0.3 : 0);
  hitFlash = Math.max(0, hitFlash - dt * 2.5);
  $('hitFlash').style.opacity = hitFlash;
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
  const rows = race.standings().map((r) => ({ ...r, isPlayer: r.id === 'me' }));
  const money = [];
  let title, sub, cls;
  let note = '';
  save.stats.races++;
  if (o.result === 'finish') {
    const place = p.place;
    const prize = place <= PRIZE_SHARE.length ? Math.round(info.prize * PRIZE_SHARE[place - 1]) : 0;
    const q = place <= QUALIFY;
    title = place === 1 ? 'You won!' : q ? 'Qualified' : 'Did not qualify';
    cls = q ? 'win' : 'bad';
    sub =
      `${place}${ordinal(place)} of ${race.field.length} on ${def.name}.` +
      (q ? '' : ` You need a top ${QUALIFY} finish.`);
    money.push(['Prize', prize]);
    save.money += prize;
    save.stats.earned += prize;
    if (place === 1) save.stats.wins++;
    if (q) save.qualified[trackIdx] = true;
    if (!save.best[trackIdx] || place < save.best[trackIdx]) save.best[trackIdx] = place;
  } else if (o.result === 'busted') {
    const fine = fineFor(lvl);
    title = 'Busted';
    cls = 'bad';
    sub = 'The police caught you off your bike.';
    money.push(['Fine', -fine]);
    save.money -= fine;
    save.stats.busts++;
  } else if (o.result === 'wrecked') {
    const cost = repairFor(BIKES[save.bike], lvl);
    title = 'Wrecked';
    cls = 'bad';
    sub = 'Your bike is in pieces. The shop rebuilt it, for a price.';
    money.push(['Repairs', -cost]);
    save.money -= cost;
  } else {
    title = 'Quit';
    cls = 'bad';
    sub = 'You pulled out of the race.';
  }
  save.stats.kos += p.ko || 0;
  // rivals remember who put them on the ground
  for (const r of race.field) {
    if (r.kind !== 'ai') continue;
    const g = save.grudges[r.name] || 0;
    save.grudges[r.name] = r.koBy === p ? Math.min(3, g + 1) : Math.max(0, g - 0.25);
  }
  money.push(['Cash', save.money]);
  if (save.money < 0) {
    const reason = o.result === 'busted' ? 'You could not pay the fine.' : 'You could not pay for the repairs.';
    localStorage.removeItem(SAVE_KEY);
    const stats = save.stats;
    save = null;
    mode = 'gameover';
    $('hud').classList.add('hidden');
    $('touch').classList.add('hidden');
    show('gameover');
    $('goTitle').textContent = o.result === 'busted' ? 'Locked up' : 'Broke';
    $('goText').textContent =
      `${reason} ${stats.races} races, ${stats.wins} wins, ${stats.kos} riders knocked out, ${fmtMoney(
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
      money.splice(money.length - 1, 0, ['Level bonus', bonus]);
      money[money.length - 1][1] = save.money;
      note = `Level ${save.level} unlocked! Longer roads, faster riders and more police.`;
    } else if (!save.champion) {
      save.champion = true;
      note = 'Champion! You qualified on every road at the top level. Keep racing for cash.';
    }
  }
  persist();
  mode = 'results';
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
          `<tr class="${r.isPlayer ? 'me' : ''} ${r.dnf ? 'dnf' : ''}"><td>${r.place ?? '–'}</td><td>${r.name}</td><td>${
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
}

// ---------- camera ----------
const _a = new THREE.Vector3(),
  _b = new THREE.Vector3();
function updateCamera(dt) {
  const r = race.camTarget;
  const t = track;
  const riding = r.riding;
  const z = riding ? r.z : r.rz,
    x = riding ? r.x : r.rx;
  const y = riding ? r.yb : r.ry - 0.6;
  const sp = riding ? r.v : 0;
  cam.z = Math.abs(cam.z - z) > 40 ? z : damp(cam.z, z, 14, dt);
  cam.x = damp(cam.x, x * 0.85, 6, dt);
  if (demo) return demoCamera(dt, r, z, x, y);
  const back = cam.mode === 0 ? 6.8 + sp * 0.03 : 3.4;
  const h = cam.mode === 0 ? 2.75 : 1.6;
  const cz = cam.z - back;
  const ground = t.heightAt(cz);
  const targetY = Math.max(ground, lerp(t.heightAt(z), y, 0.6)) + h;
  cam.y = damp(cam.y, targetY, 7, dt);
  t.toWorld(cz, cam.x, 0, camera.position);
  camera.position.y = Math.max(cam.y, ground + 1.2);
  t.toWorld(z + 14, x * 0.6 + cam.x * 0.4, 0, _a);
  _a.y = lerp(t.heightAt(z + 14), y, 0.5) + 1.1;
  if (cam.shake > 0) {
    const s = cam.shake * cam.shake;
    camera.position.x += (Math.random() - 0.5) * s;
    camera.position.y += (Math.random() - 0.5) * s;
    cam.shake = Math.max(0, cam.shake - dt * 1.5);
  }
  camera.lookAt(_a);
  const fov = 60 + sp * 0.16 + (r.nitroT > 0 ? 8 : 0);
  cam.fov = damp(cam.fov, fov, 3, dt);
  camera.fov = cam.fov;
  camera.updateProjectionMatrix();
  // rear view
  if (mirrorRect) {
    t.toWorld(z + 0.4, x, 0, rearCam.position);
    rearCam.position.y = y + 1.55;
    t.toWorld(z - 30, x, 0, _b);
    _b.y = t.heightAt(z - 30) + 1.0;
    rearCam.lookAt(_b);
  }
}
// attract mode on the menus: alternate a chase shot and a low trackside shot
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
  camera.lookAt(_a);
  camera.fov = 58;
  camera.updateProjectionMatrix();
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

// ---------- main loop ----------
let last = performance.now();
const perf = { t: 0, n: 0, slow: 0, fast: 0 };
function frame(now) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000;
  last = now;
  const dt = Math.min(0.05, raw) * (DEV ? window.TB?.timeScale || 1 : 1);
  input.update(dt);
  if (!race) return;
  if (DEV && window.TB.auto && mode === 'race' && race.local) autopilot();

  if (mode === 'race' || mode === 'results') {
    if (input.take('pause') && mode === 'race') openPause();
    if (input.take('cam')) cam.mode = (cam.mode + 1) % 2;
    if (input.take('mirror')) {
      settings.mirror = mirrorOn() ? '0' : '1';
      saveSettings();
      $('mirror').classList.toggle('off', !mirrorOn());
      measureMirror();
    }
  }
  if (input.take('pause') && mode === 'pause') resume();

  const running = mode !== 'gameover' && (mode !== 'pause' || onl.racing);
  if (running) {
    const act = mode === 'race' || (mode === 'pause' && onl.racing);
    const ctl = {
      steer: act ? input.steer : 0,
      throttle: act ? input.throttle : 0,
      brake: act ? input.brake : 0,
      attackL: input.take('attackL') && mode === 'race',
      attackR: input.take('attackR') && mode === 'race',
      kick: input.take('kick') && mode === 'race',
      nitro: input.take('nitro') && mode === 'race',
    };
    const quiet = { ...ctl, attackL: false, attackR: false, kick: false, nitro: false };
    const n = Math.ceil(dt / (1 / 60));
    const id = race.local ? race.local.id : null;
    if (onl.racing) onlineStep(dt);
    else if (mode === 'race') runCountdown(dt);
    for (let i = 0; i < n; i++) race.step(dt / n, id ? { [id]: i ? quiet : ctl } : {}, !onl.racing);
    handleEvents(race.events);
    if (onl.racing) onlineAfterStep(dt);
    if (mode === 'race') {
      if (race.local && race.camTarget === race.local) updateHUD(dt);
      updateTips(dt);
    }
    if (!onl.racing && !demo) checkOver(dt);
    if (demo && race.time > 150)
      buildRace(Math.floor(Math.random() * TRACKS.length), 1 + Math.floor(Math.random() * 2), true);
  }
  input.clear();

  if (mode === 'room') {
    const w = roomWaitText();
    if ($('roomWait').textContent !== w) $('roomWait').textContent = w;
  }
  updateCamera(dt);
  view.sync(race.camTarget.riding ? race.camTarget.z : race.camTarget.rz);
  world.update(cam.z, camera.position);
  sunLight.position.copy(camera.position).addScaledVector(world.sunDir, 100);
  sunLight.target.position.copy(camera.position);

  // audio
  const p = race.local;
  if (p && (mode === 'race' || mode === 'results' || (mode === 'pause' && onl.racing))) {
    const g = gearOf(p);
    let packD = Infinity,
      packV = 0;
    for (const r of race.racers) {
      if (r === p || !r.riding || r.out) continue;
      const d = Math.abs(r.z - p.progress);
      if (d < packD) {
        packD = d;
        packV = r.v;
      }
    }
    updateAudio(dt, {
      on: p.riding,
      rpm: g.rpm,
      throttle: p.riding ? p.ctl.throttle : 0,
      speed: p.riding ? p.v : 0,
      offroad: p.riding && Math.abs(p.x) > 7.4,
      packDist: packD,
      packSpeed: packV,
      copDist: mode === 'race' ? race.copNear : Infinity,
    });
  }

  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, innerWidth, innerHeight);
  renderer.render(scene, camera);
  if (mirrorRect && mode === 'race' && !$('hud').classList.contains('hidden')) {
    renderer.setScissorTest(true);
    renderer.setScissor(mirrorRect.x, mirrorRect.y, mirrorRect.w, mirrorRect.h);
    renderer.setViewport(mirrorRect.x, mirrorRect.y, mirrorRect.w, mirrorRect.h);
    renderer.render(scene, rearCam);
    renderer.setScissorTest(false);
  }
  adaptQuality(raw);
}

// lower the resolution when frames take too long (Auto graphics only)
// single player: decide when the race is over for you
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
  if (settings.quality !== 'auto' || document.hidden) return;
  perf.t += raw;
  perf.n++;
  if (perf.t < 2) return;
  const avg = perf.t / perf.n;
  perf.t = perf.n = 0;
  if (avg > 0.024 && dprScale > 0.55) {
    dprScale *= 0.85;
    resize();
  } else if (avg < 0.013 && dprScale < 1) {
    perf.fast++;
    if (perf.fast > 2) {
      dprScale = Math.min(1, dprScale * 1.1);
      perf.fast = 0;
      resize();
    }
  }
}

// ---------- online ----------
const BIKE_KEY = 'throttlebrawl.onlineBike';
const NAME_KEY = 'throttlebrawl.name';
onl.net = new Online(onNet, onNetClose);

function openOnline(msg = '') {
  mode = 'online';
  $('hud').classList.add('hidden');
  $('touch').classList.add('hidden');
  show('online');
  $('onName').value = localStorage.getItem(NAME_KEY) || '';
  const sel = $('onBike');
  if (!sel.options.length)
    BIKES.forEach((b, i) => sel.add(new Option(`${b.name} · ${Math.round(b.top * 3.6)} km/h`, i)));
  sel.value = localStorage.getItem(BIKE_KEY) || '0';
  $('onMsg').textContent = msg;
  const code = roomCode(new URLSearchParams(location.search).get('room'));
  if (code) $('onCode').value = code;
}
function hello() {
  const name = cleanName($('onName').value);
  localStorage.setItem(NAME_KEY, name);
  localStorage.setItem(BIKE_KEY, $('onBike').value);
  return { name, bike: Number($('onBike').value) };
}
function joinRoom(code, pub) {
  unlockAudio();
  onl.active = true;
  onl.room = null;
  onl.net.connect(code, pub, hello());
  mode = 'room';
  show('room');
  $('roomCode').textContent = code;
  $('roomPlayers').innerHTML = '<li class="muted">Connecting…</li>';
  $('roomHost').classList.add('hidden');
  $('roomWait').textContent = '';
  history.replaceState(null, '', `?room=${code}`);
}
async function quickRace() {
  $('onMsg').textContent = 'Finding a race…';
  try {
    const r = await fetch('/api/quick').then((x) => x.json());
    joinRoom(r.code, true);
  } catch {
    $('onMsg').textContent = 'Could not reach the race server. Check your connection and try again.';
  }
}
function leaveOnline(msg = '') {
  onl.active = false;
  onl.racing = false;
  onl.net.close();
  history.replaceState(null, '', location.pathname + (DEV ? '?dev' : ''));
  silence();
  fadeTo(() => {
    buildRace(trackIdx, 1, true);
    openOnline(msg);
  });
}
function onNetClose() {
  if (!onl.active) return;
  leaveOnline('Lost the connection to the room.');
}

function onNet(m) {
  switch (m.t) {
    case 'room':
      onl.room = m;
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
      leaveOnline('You sat out a whole race, so you were taken out of the room.');
      break;
    case 'full':
      onl.active = false;
      openOnline('That room is full (8 riders). Try another one.');
      break;
    case 'old':
      onl.active = false;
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
        }<span>${BIKES[p.bike].name}</span></li>`,
    )
    .join('');
  $('roomSlots').textContent = `${m.players.length} of ${MAX_HUMANS} riders · AI riders fill the rest of the grid`;
  $('roomHost').classList.toggle('hidden', !host || m.phase !== 'lobby');
  $('roomTrack').value = m.track;
  $('roomLevel').value = m.level;
  $('roomInfo').textContent = `${TRACKS[m.track].name} · level ${m.level}`;
}
function roomWaitText() {
  const m = onl.room;
  if (!m) return '';
  if (m.phase === 'race') return 'A race is on. You can watch it and join the next one.';
  if (m.phase === 'results') return 'Results are in. The next race starts soon.';
  if (m.startIn) {
    const left = Math.max(0, Math.ceil((m.startIn - (performance.now() - onl.roomAt)) / 1000));
    return `Race starts in ${left} s`;
  }
  return m.host === onl.me ? 'Start when everyone is in.' : 'Waiting for the host to start.';
}
const escapeHtml = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function startOnlineRace(m) {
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
  if (!inRace) showTip('Race in progress: you are watching. You join the next one.', 6);
}

// clock, countdown and incoming snapshots, before the local step
function onlineStep(dt) {
  const now = onl.net.serverNow();
  race.started = now >= onl.startAt;
  race.time = Math.max(0, (now - onl.startAt) / 1000);
  if (now < onl.startAt + 1000) showCount((onl.startAt - now) / 1000);
  if (onl.snap) {
    applySnap(onl.snap, now);
    onl.snap = null;
  }
  // spectators, and riders whose race is over, watch the leaders
  const mine = race.local;
  if (mine && mine.done) onl.doneT = (onl.doneT || 0) + dt;
  if (!mine || onl.doneT > 4) {
    if (mine && race.camTarget === mine) {
      onl.watchT = 0;
      $('hud').classList.add('hidden');
      $('touch').classList.add('hidden');
      showTip('Your race is over. Watching the leaders until the results.', 5);
    }
    onl.watchT -= dt;
    if (onl.watchT <= 0 || race.camTarget.out) {
      onl.watchT = 10;
      const c = race.field
        .filter((r) => r !== mine && !r.out && !r.finished && r.riding)
        .sort((a, b) => a.place - b.place);
      const h = c.find((r) => r.isHuman);
      if (c.length) race.camTarget = h || c[0];
    }
  }
}
// send our own bike ~12 times a second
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
      // the server owns health and weapons; we own our motion
      r.health = row[2];
      r.weapon = [null, 'club', 'chain', 'pipe', 'baton'][row[3]] || null;
      continue;
    }
    const wasRiding = r.riding,
      oz = r.z,
      ox = r.x;
    unpackMotion(r, row[1]);
    unpackServerOwned(r, row);
    if (r.riding) {
      r.z += r.v * age;
      r.x += r.vx * age;
      // ease small corrections in, snap big ones
      if (wasRiding && Math.abs(r.z - oz) < 10) {
        r.z = oz + (r.z - oz) * 0.35;
        r.x = ox + (r.x - ox) * 0.35;
      }
    }
  }
}

// events decided by the server: apply the ones that hit us, show the rest
function applyNetEvents(list) {
  const p = race.local;
  const out = [];
  for (const e of list) {
    const r = race.byId.get(e.a),
      o = race.byId.get(e.o);
    switch (e.k) {
      case 'hit':
        if (!r || !o) break;
        if (o === p && p.riding) {
          p.push += e.push;
          p.v *= e.slow;
          p.health = e.h;
        }
        o.hitT = 0.3;
        out.push({ type: 'hit', r, o, kind: e.kind, weapon: e.w });
        break;
      case 'ko':
        if (!r || !o) break;
        if (o === p && p.riding) race.crash(p, 'ko', e.side);
        out.push({ type: 'ko', r, o, steal: e.steal });
        break;
      case 'steal':
        if (r && o) out.push({ type: 'steal', r, o, weapon: e.w });
        break;
      case 'busted':
        if (o === p && p && !p.riding && p.state !== 'busted') {
          p.state = 'busted';
          p.st = 0;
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
        if (r && r !== p) out.push({ type: 'miss', r });
        break;
    }
  }
  handleEvents(out);
}

function showOnlineResults(m) {
  onl.racing = false;
  mode = 'results';
  silence();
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
    humans.map((h) => `<div class="ln"><span>${escapeHtml(h.name)}</span><span>${h.ko} KO</span></div>`).join('') +
    '<div class="note">The next race starts from the room.</div>';
  $('resOk').textContent = 'Back to the room';
}

// ---------- pause ----------
function openPause() {
  if (mode !== 'race') return;
  mode = 'pause';
  show('pause');
  // an online race keeps going while the menu is open
  $('restartBtn').classList.toggle('hidden', onl.racing);
  $('quitBtn').textContent = onl.active ? 'Leave online race' : 'Quit race';
  $('pauseTitle').textContent = onl.racing ? 'Menu (race still on!)' : 'Paused';
  if (!onl.racing) silence();
  $('pSound').textContent = isMuted() ? 'Sound: off' : 'Sound: on';
}
function resume() {
  mode = 'race';
  show(null);
  last = performance.now();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (mode === 'race') openPause();
    silence();
  }
});

// ---------- buttons ----------
function wire() {
  $('newBtn').onclick = () => {
    click();
    if (save && !confirm('Start a new career? Your current one will be lost.')) return;
    save = newSave();
    persist();
    openHub();
  };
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
  };
  $('setMirror').onchange = (e) => {
    settings.mirror = e.target.value;
    saveSettings();
    $('mirror').classList.toggle('off', !mirrorOn());
  };
  $('setGas').onchange = (e) => {
    settings.gas = e.target.value;
    saveSettings();
  };
  $('setVolume').oninput = (e) => setVolume(Number(e.target.value));
  $('hubBack').onclick = () => (click(), openTitle());
  $('shopBtn').onclick = () => (click(), openShop());
  $('shopBack').onclick = () => (click(), openHub());
  $('preBack').onclick = () => (click(), openHub());
  $('raceBtn').onclick = () => {
    click();
    resolveQuality();
    startRace();
  };
  $('pauseBtn').onclick = () => openPause();
  $('resumeBtn').onclick = () => (click(), resume());
  $('restartBtn').onclick = () => {
    click();
    startRace();
  };
  $('quitBtn').onclick = () => {
    click();
    if (onl.active) return leaveOnline();
    overState = { result: 'quit', t: 0, delay: 0 };
    silence();
    finishRace();
  };
  $('resOk').onclick = () => {
    click();
    silence();
    if (onl.active) {
      fadeTo(() => {
        buildRace(trackIdx, 1, true);
        mode = 'room';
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
  $('onlineBtn').onclick = () => (click(), openOnline());
  $('onBack').onclick = () => (click(), openTitle());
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
  const sendCfg = () =>
    onl.net.send({ t: 'cfg', track: Number($('roomTrack').value), level: Number($('roomLevel').value) });
  $('roomTrack').onchange = sendCfg;
  $('roomLevel').onchange = sendCfg;
  TRACKS.forEach((t, i) => $('roomTrack').add(new Option(t.name, i)));
  for (let l = 1; l <= LEVELS; l++) $('roomLevel').add(new Option(`Level ${l}${l === 1 ? ' (easiest)' : ''}`, l));
  $('roomShare').onclick = async () => {
    click();
    const url = `${location.origin}${location.pathname}?room=${onl.room ? onl.room.code : ''}`;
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
  addEventListener('pointerdown', () => unlockAudio(), { once: true });
  addEventListener('keydown', () => unlockAudio(), { once: true });
}

wire();
buildRace(Math.floor(Math.random() * TRACKS.length), 1, true);
if (roomCode(new URLSearchParams(location.search).get('room'))) openOnline();
else openTitle();
requestAnimationFrame(frame);
