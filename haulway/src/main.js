// Haulway: truck driving sim. Game flow, camera, HUD, yards, jobs and saving.
import * as THREE from 'three';
import { makeBaseHeight, Terrain } from './world/terrain.js';
import { Network } from './world/network.js';
import { buildRoads, yardBays, yardToWorld } from './world/roads.js';
import { buildScenery } from './world/scenery.js';
import { PLAY_HALF } from './world/mapdata.js';
import { Truck, ENGINES, PAINTS, TANK, TRAILERS } from './truck.js';
import { Traffic } from './traffic.js';
import { makeOffers, settle, levelFromXp, xpForLevel } from './jobs.js';
import { Input } from './input.js';
import { Sky } from './sky.js';
import { MapView } from './minimap.js';
import { unlockAudio, holdAudio, updateAudio, sfx, isMuted, setMuted, getVolume, setVolume } from './audio.js';
import { store } from './store.js';
import { focusMain, moveFocus, pressFocused } from './menunav.js';
import { clamp, lerp, wrapAngle, fmtMoney, fmtDist, fmtClock, fmtDuration, TAU } from './util.js';
import {
  initFx,
  updateFx,
  shake,
  applyShake,
  hitFlash,
  speedVignette,
  burstSparks,
  dust,
  exhaust,
  moneySnap,
  moneyTick,
  countUp,
  motionReduced,
} from './fx.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const DEV = params.has('dev');
const mobile = matchMedia('(pointer: coarse)').matches;
const SAVE_KEY = 'haulway.save.v1';
const FUEL_PRICE = 1.45,
  REPAIR_PRICE = 4500,
  PAINT_PRICE = 600,
  TOW_PRICE = 150,
  ROADSIDE_PRICE = 400;

// ---------- settings ----------
const settings = Object.assign(
  { quality: 'auto', draw: '2200', traffic: '1', steer: '1' },
  store.json('haulway.settings', {}),
);
const saveSettings = () => store.set('haulway.settings', JSON.stringify(settings));
const quality = settings.quality === 'auto' ? (mobile ? 1 : 2) : Number(settings.quality);
let runtimeTier = settings.quality === 'auto' ? 2 : quality;

// ---------- safe area (arcade host iframe inset forwarding) ----------
// ---------- and its menu: the game stops while that is open ----------
let held = false;
let menuPaused = false; // it was that menu that paused the game, so closing it drives on
addEventListener('message', (e) => {
  const d = e.data;
  if (parent === window || e.source !== parent) return;
  if (d?.type === 'arcade:safe-area') {
    for (const k of ['t', 'r', 'b', 'l'])
      document.documentElement.style.setProperty(`--host-sa-${k}`, Math.max(0, Math.min(120, +d[k] || 0)) + 'px');
    dispatchEvent(new Event('resize'));
  } else if (d?.type === 'arcade:menu') {
    if (d.open) {
      // clicking the arcade's button takes the focus away first, which already pauses the game
      menuPaused = G.state === 'drive' || (G.state === 'pause' && performance.now() - G.blurredAt < 700);
      if (G.state === 'drive') pause();
      e.source.postMessage({ type: 'arcade:paused' }, e.origin);
    } else if (menuPaused && G.state === 'pause') drive();
    held = !!d.open;
    holdAudio(held);
  }
});

// ---------- renderer ----------
const canvas = $('game');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: !mobile,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: DEV,
  });
} catch (e) {
  window.gameReady = true; // the message is up: loading again would not help
  $('loadText').textContent = 'This browser could not start 3D graphics. Try another browser, or turn on WebGL.';
  throw e;
}
renderer.debug.checkShaderErrors = DEV; // checking makes the browser wait for every shader
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 4000);
const rearCam = new THREE.PerspectiveCamera(75, 16 / 9, 0.2, 500);
function viewSize() {
  const vv = window.visualViewport;
  return {
    w: Math.max(1, Math.round(vv ? vv.width : innerWidth)),
    h: Math.max(1, Math.round(vv ? vv.height : innerHeight)),
  };
}
function pixelRatio() {
  const dpr = window.devicePixelRatio || 1;
  if (settings.quality === '2') return Math.min(dpr, 2.5);
  if (settings.quality === '1') return Math.min(dpr, 1.5);
  if (settings.quality === '0') return Math.min(dpr, 1.0);
  // Auto: start crisp on both desktop & mobile; never drop below 1.25 on hiDPI screens
  return runtimeTier >= 2 ? Math.min(dpr, 2) : runtimeTier === 1 ? Math.min(dpr, 1.5) : Math.min(dpr, 1.25);
}
const mini = { w: 220, h: 220 }; // its size on the page, measured here only
let rearBox = null; // where the rear camera's picture goes, measured when it appears
let stale = true; // the picture needs drawing again although the game is paused
function syncMiniSize() {
  const mc = $('mini');
  rearBox = null;
  const r = mc.getBoundingClientRect();
  const cssW = (mini.w = Math.round(r.width) || (mobile ? 120 : 220));
  const cssH = (mini.h = Math.round(r.height) || cssW);
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const pw = Math.round(cssW * dpr);
  const ph = Math.round(cssH * dpr);
  if (mc.width !== pw || mc.height !== ph) {
    mc.width = pw;
    mc.height = ph;
  }
}
function resize() {
  const { w, h } = viewSize();
  renderer.setPixelRatio(pixelRatio());
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  syncMiniSize();
  stale = true;
  if (G.state === 'map') drawBigMap();
}
// upright phones: widen the view, or only a narrow strip of road shows
function fovFor(base) {
  if (camera.aspect >= 1) return base;
  return clamp((Math.atan(Math.tan(0.41) / camera.aspect) * 360) / Math.PI, base, 84);
}
addEventListener('resize', resize);
addEventListener('orientationchange', () => setTimeout(resize, 60));
window.visualViewport?.addEventListener('resize', resize);
document.body.classList.toggle('touch', mobile);

const input = new Input(canvas, $('touch'));
let world, net, terrain, scen, sky, traffic, truck, mapView;

// ---------- game state ----------
const G = {
  state: 'loading',
  camMode: 0,
  camYaw: 0,
  camYawOff: 0,
  camPitch: 0.3,
  camZoom: 1,
  cabYaw: 0,
  cabPitch: -0.13,
  lookIdle: 0,
  route: null,
  dest: null,
  navTimer: 0,
  lastEdge: null,
  saveTimer: 0,
  offers: null,
  offersKey: '',
  marker: null,
  warnedFuel: false,
  warnedLights: -1,
  ctx: null,
  mapView: { x: 0, z: 0, scale: 0.12 },
  lastLimit: 90,
  fps: { n: 0, t: 0, slow: 0, warm: 0 },
  lastCity: null,
  titleT: 0,
  fovK: 0,
  camPull: 1,
  blurredAt: -1e9,
};
resize();
let save = null;

function newSave() {
  return {
    v: 1,
    money: 3000,
    xp: 0,
    time: 8 * 60,
    engine: 0,
    paint: [PAINTS[0], PAINTS[1], PAINTS[2], PAINTS[4], PAINTS[7]][Math.floor(Math.random() * 5)],
    fuel: TANK * 0.8,
    damage: 0,
    job: null,
    pos: null,
    city: 3,
    salt: 0,
    stats: { deliveries: 0, km: 0, earned: 0, fines: 0 },
  };
}
function loadSave() {
  const s = store.json(SAVE_KEY, null);
  return s && s.v === 1 ? s : null;
}
function writeSave() {
  if (!save || !truck || G.state === 'title' || G.state === 'loading') return;
  save.fuel = truck.fuel;
  save.damage = truck.damage;
  save.engine = truck.engineIdx;
  save.paint = truck.paint;
  save.pos = { x: truck.x, z: truck.z, h: truck.heading, th: truck.trailer ? truck.trailer.heading : null };
  save.lights = truck.lights;
  store.set(SAVE_KEY, JSON.stringify(save));
}

// ---------- boot: build the world ----------
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
async function boot() {
  let tPrev = performance.now();
  const step = async (text, p) => {
    if (DEV) console.log('load', text, Math.round(performance.now() - tPrev) + ' ms');
    $('loadText').textContent = text;
    $('loadBar').style.width = p + '%';
    await frame();
    tPrev = performance.now();
  };
  await step('Surveying the land…', 5);
  const base = makeBaseHeight();
  await step('Laying the roads…', 15);
  net = new Network(base);
  await step('Shaping the hills…', 30);
  terrain = new Terrain(base, net, quality);
  scene.add(terrain.mesh);
  await step('Painting the lines…', 55);
  buildRoads(net, scene);
  await step('Planting trees and building towns…', 65);
  scen = buildScenery(net, terrain, scene, quality);
  await step('Opening the freight yards…', 90);
  world = {
    net,
    terrain,
    colliders: scen.colliders,
    playHalf: PLAY_HALF,
    heightAt(x, z) {
      const s = net.surface(x, z);
      return s.y ?? terrain.height(x, z);
    },
    surfaceAt(x, z) {
      return net.surface(x, z);
    },
  };
  sky = new Sky(scene, renderer, quality);
  sky.setShadows(quality > 0);
  traffic = new Traffic(scene, net, quality);
  traffic.target = Math.round(traffic.target * Number(settings.traffic));
  mapView = new MapView(net);
  truck = new Truck(scene, {});
  initFx(scene);
  scene.add(new THREE.AmbientLight('#ffffff', 0.08));
  await step('Checking the mirrors…', 96);
  warmUp();
  $('hud').classList.remove('hidden'); // the browser's first drawing of the dashboard is slow as well
  await step('Ready', 100);
  await step('Ready', 100);
  $('hud').classList.add('hidden');
  if (DEV)
    window.H = {
      G,
      net,
      truck,
      traffic,
      scene,
      camera,
      terrain,
      world,
      scen,
      save: () => save,
      renderer,
      startGame,
      teleport,
    };
  showTitle();
  requestAnimationFrame(loop);
  window.gameReady = true; // see the script in index.html
}

// Draw everything once behind the loading screen: the whole countryside, and one of every trailer, car and marker.
// Otherwise the graphics card gets each piece the moment it first comes into view, and the drive stutters.
function warmUp() {
  placeAtYard(net.nodes[3].yard);
  makeMarker({ to: 3, bay: 0 });
  traffic.update(0.5, truck);
  traffic.draw(1);
  for (const trailer in TRAILERS) {
    truck.attachTrailer({ trailer, weight: 10, color: '#c0392b', cargoName: 'Freight', fromCompany: 'Haulway' });
    truck.render(0, 1);
    sky.update(9.5 * 60, tmpV.set(truck.x, truck.y, truck.z), Number(settings.draw));
    camera.position.set(truck.x + 14, truck.y + 7, truck.z + 14);
    camera.lookAt(truck.x, truck.y + 2, truck.z);
    renderer.render(scene, camera);
  }
  truck.setCabView(true);
  const culled = [];
  scene.traverse((o) => {
    if (o.frustumCulled) culled.push(o);
    o.frustumCulled = false;
  });
  renderer.render(scene, camera);
  for (const o of culled) o.frustumCulled = true;
  truck.setCabView(false);
}

// ---------- screens ----------
function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.classList.add('hidden');
  document.body.classList.toggle('menu', !!id);
  $('toasts').replaceChildren(); // what was said on the road is old news in a menu, and the other way round
  if (id) {
    $(id).classList.remove('hidden');
    focusMain($(id));
  } else document.activeElement?.blur?.();
}
const openScreen = () => document.querySelector('.screen:not(.hidden)');
// back to the wheel from any menu
function drive() {
  show(null);
  G.state = 'drive';
  input.clearActions();
}
// a button that costs something asks once more, on itself. (confirm() does nothing inside the arcade's player.)
function askTwice(btn, question, fn) {
  const label = btn.querySelector('.d-name') || btn;
  let timer = 0,
    was = '';
  const reset = () => {
    clearTimeout(timer);
    timer = 0;
    label.textContent = was;
    btn.classList.remove('sure');
  };
  btn.onclick = () => {
    if (timer) {
      reset();
      fn();
      return;
    }
    const q = question();
    if (!q) return fn();
    was = label.textContent;
    label.textContent = q;
    btn.classList.add('sure');
    timer = setTimeout(reset, 3500);
  };
}
let backTo = null;
function showTitle() {
  save = null;
  clearMarker();
  G.state = 'title';
  show('title');
  $('hud').classList.add('hidden');
  $('touch').classList.add('hidden');
  const s = loadSave();
  $('continueBtn').classList.toggle('hidden', !s);
  $('saveInfo').innerHTML = s ? `<b>${fmtMoney(s.money)}</b>Level ${levelFromXp(s.xp)}` : '';
  truck.detachTrailer();
  truck.setCabView(false);
  const home = net.nodes[3].yard;
  placeAtYard(home);
  traffic.clear();
  traffic.draw(0);
}
$('continueBtn').onclick = () => {
  unlockAudio();
  startGame(loadSave());
};
askTwice(
  $('newBtn'),
  () => loadSave() && 'Erase your career? Press again',
  () => {
    unlockAudio();
    startGame(newSave());
  },
);
$('helpBtn').onclick = () => {
  backTo = 'title';
  show('help');
};
$('settingsBtn').onclick = () => {
  backTo = 'title';
  openSettings();
};
const goBack = () => show(backTo || 'title');
for (const b of document.querySelectorAll('.back')) b.onclick = goBack;

function openSettings() {
  $('setQuality').value = settings.quality;
  $('setDraw').value = settings.draw;
  $('setTraffic').value = settings.traffic;
  $('setSteer').value = settings.steer;
  $('setVolume').value = getVolume();
  show('settings');
}
$('setQuality').onchange = (e) => {
  settings.quality = e.target.value;
  saveSettings();
};
$('setDraw').onchange = (e) => {
  settings.draw = e.target.value;
  saveSettings();
  stale = true;
};
$('setTraffic').onchange = (e) => {
  settings.traffic = e.target.value;
  saveSettings();
  traffic.target = Math.round([14, 24, 34][quality] * Number(settings.traffic));
};
$('setSteer').onchange = (e) => {
  settings.steer = e.target.value;
  saveSettings();
};
$('setVolume').oninput = (e) => setVolume(Number(e.target.value));

function startGame(s) {
  save = s;
  truck.engineIdx = s.engine;
  truck.setPaint(s.paint);
  truck.fuel = s.fuel;
  truck.damage = s.damage;
  truck.lights = !!s.lights;
  truck.indicator = 0;
  truck.hazard = false;
  truck.detachTrailer();
  clearMarker();
  if (s.job) truck.attachTrailer(s.job);
  if (s.pos) {
    truck.place(s.pos.x, s.pos.z, s.pos.h);
    if (truck.trailer && s.pos.th != null) {
      const t = truck.trailer;
      t.heading = s.pos.th;
      const kx = truck.x + truck.fwdX * 0.35,
        kz = truck.z + truck.fwdZ * 0.35;
      t.ax = kx - Math.sin(t.heading) * t.spec.L2;
      t.az = kz - Math.cos(t.heading) * t.spec.L2;
    }
  } else placeAtYard(net.nodes[s.city].yard);
  if (s.job) makeMarker(s.job);
  truck.yInit = false;
  traffic.clear();
  G.camYaw = truck.heading;
  truck.setCabView(G.camMode === 1);
  G.camPull = 1;
  G.navTimer = 0;
  G.offers = null;
  G.offersKey = '';
  G.warnedFuel = false;
  G.warnedLights = -1;
  G.lastCity = null;
  G.dustAcc = 0;
  G.lastEdge = null;
  for (const cam of scen.cameras) cam.cool = 0;
  drive();
  moneySnap(s.money);
  $('hud').classList.remove('hidden');
  $('touch').classList.toggle('hidden', !mobile);
  G.fps.warm = 0;
  G.fps.n = G.fps.t = G.fps.slow = 0;
  syncMiniSize();
  if (!s.job && s.stats.deliveries === 0) {
    toast(`Welcome! Stop in the yard and ${mobile ? 'tap Open' : 'press F'} to pick your first job.`, 'good', 7000);
  }
}

function placeAtYard(yard) {
  const p = yardToWorld(yard, -6, -yard.hd + 18);
  truck.place(p.x, p.z, Math.atan2(-yard.ux, -yard.uz));
  truck.yInit = false;
}

// ---------- toasts / fade ----------
function toast(text, kind = '', ms = 3500) {
  const box = $('toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = text;
  box.appendChild(el);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
  }, ms);
}
let fading = false;
function fadeDo(fn) {
  if (fading) return;
  fading = true;
  $('fade').classList.add('on');
  setTimeout(() => {
    fading = false;
    fn();
    setTimeout(() => $('fade').classList.remove('on'), 120);
  }, 380);
}
let flashGen = 0;
function flash() {
  const gen = ++flashGen;
  const f = $('fade');
  f.style.transition = 'none';
  f.style.background = '#fff';
  f.style.opacity = '0.8';
  requestAnimationFrame(() => {
    if (gen !== flashGen) return;
    f.style.transition = 'opacity 0.5s';
    f.style.opacity = '';
    setTimeout(() => {
      if (gen !== flashGen) return;
      f.style.background = '';
      f.style.transition = '';
    }, 600);
  });
}

// ---------- destination marker ----------
function makeMarker(job) {
  clearMarker();
  const yard = net.nodes[job.to].yard;
  const bay = yardBays(yard)[job.bay];
  const g = new THREE.Group();
  const c = yardToWorld(yard, bay.lx, bay.lz);
  const mat = new THREE.MeshBasicMaterial({ color: '#7dff5a', transparent: true, opacity: 0.35, depthWrite: false });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(bay.w, bay.l).rotateX(-Math.PI / 2), mat);
  plane.position.set(c.x, yard.y + 0.2, c.z);
  plane.rotation.y = Math.atan2(yard.ux, yard.uz);
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.2, 1.2, 120, 12, 1, true),
    new THREE.MeshBasicMaterial({
      color: '#9dff6a',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  beam.position.set(c.x, yard.y + 60, c.z);
  g.add(plane, beam);
  scene.add(g);
  G.marker = { group: g, mat, beam };
}
function clearMarker() {
  if (!G.marker) return;
  scene.remove(G.marker.group);
  for (const m of G.marker.group.children) {
    m.geometry.dispose();
    m.material.dispose();
  }
  G.marker = null;
}

// ---------- yard menu ----------
function routeLen(a, b) {
  const r = net.shortest([[a, 0]], b);
  return r ? r.cost : 99999;
}
function offersFor(cityId) {
  const key = cityId + ':' + Math.floor(save.time / 360) + ':' + save.salt + ':' + levelFromXp(save.xp);
  if (G.offersKey !== key) {
    G.offers = makeOffers(net, cityId, save.time, save.salt, routeLen, levelFromXp(save.xp));
    G.offersKey = key;
  }
  return G.offers;
}
let yardNode = null;
function openYard(yard) {
  yardNode = yard;
  G.state = 'yard';
  const city = net.nodes[yard.city];
  save.city = city.id;
  $('yardName').textContent = city.company;
  $('yardSub').textContent = `${city.name} freight yard`;
  renderYard('jobs');
  show('yard');
  sfx('click');
}
for (const b of document.querySelectorAll('.tabs button'))
  b.onclick = () => {
    renderYard(b.dataset.tab);
    sfx('click');
  };
$('yardClose').onclick = closeYard;
function closeYard() {
  drive();
  writeSave();
}

function tagHtml(o) {
  const t = [];
  t.push(`<span class="tagc">${o.weight} t</span>`);
  t.push(
    `<span class="tagc">${{ box: 'Box trailer', reefer: 'Refrigerated', tanker: 'Tanker', flatbed: 'Flatbed', container: 'Container' }[o.trailer]}</span>`,
  );
  if (o.fragile) t.push('<span class="tagc warn">Fragile</span>');
  if (o.urgent) t.push('<span class="tagc red">Urgent</span>');
  if (o.heavy) t.push('<span class="tagc warn">Heavy</span>');
  return t.join('');
}
const poor = (price) => (save.money < price ? ' poor' : '');
function renderYard(tab) {
  const hadFocus = $('yard').contains(document.activeElement);
  for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
  for (const id of ['jobs', 'services', 'garage']) $('tab-' + id).classList.toggle('hidden', id !== tab);
  $('yardMoney').textContent = fmtMoney(save.money);
  const level = levelFromXp(save.xp);
  const city = net.nodes[yardNode.city];
  if (tab === 'jobs') {
    const el = $('tab-jobs');
    if (save.job) {
      const j = save.job;
      el.innerHTML = `<div class="job"><div><div class="j-cargo">Current job: ${j.cargoName} → ${net.nodes[j.to].name}</div>
        <div class="j-meta">${j.toCompany} · Bay ${j.bay + 1} · due ${dayClock(j.deadline)}</div><div class="tags">${tagHtml(j)}</div></div>
        <div><div class="j-pay">${fmtMoney(j.pay)}</div><button class="small" id="cancelJob">Abandon (−${fmtMoney(abandonCost())})</button></div></div>
        <p class="muted">Deliver this load before taking another.</p>`;
      askTwice(
        $('cancelJob'),
        () => 'Press again to abandon',
        () => {
          abandonJob();
          renderYard('jobs');
        },
      );
      return;
    }
    el.innerHTML = '';
    const isLocked = (o) => o.level > level;
    // the jobs you can take come first
    for (const o of [...offersFor(city.id)].sort((a, b) => isLocked(a) - isLocked(b))) {
      const locked = isLocked(o);
      const d = document.createElement('div');
      d.className = 'job' + (locked ? ' locked' : '');
      const dest = net.nodes[o.to];
      d.innerHTML = `<div><div class="j-cargo">${o.cargoName}</div>
        <div class="j-meta">to <b>${dest.name}</b> · ${o.toCompany} · Bay ${o.bay + 1} · ${fmtDist(o.dist)} · time ${fmtDuration(o.minutes)}</div>
        <div class="tags">${tagHtml(o)}</div></div>
        <div><div class="j-pay">${fmtMoney(o.pay)}</div>${locked ? `<div class="j-meta">Needs level ${o.level}</div>` : '<button class="small">Take job</button>'}</div>`;
      if (!locked) d.querySelector('button').onclick = () => acceptJob(o);
      el.appendChild(d);
    }
  } else if (tab === 'services') {
    const el = $('tab-services');
    const liters = Math.round(TANK - truck.fuel);
    const fuelCost = Math.round(liters * FUEL_PRICE);
    const affordL = Math.min(liters, Math.floor(save.money / FUEL_PRICE));
    const partial = affordL > 0 && affordL < liters;
    const fuelLabel = partial
      ? `Top up ${affordL} L · ${fmtMoney(Math.round(affordL * FUEL_PRICE))}`
      : `Fill up · ${fmtMoney(fuelCost)}`;
    const rep = Math.round(truck.damage * REPAIR_PRICE);
    el.innerHTML = `
      <div class="svc"><div><b>Diesel</b> <span class="muted">€${FUEL_PRICE.toFixed(2)} per litre</span>
        <div class="muted">${Math.round(truck.fuel)} / ${TANK} L</div><div class="bar"><i style="width:${(truck.fuel / TANK) * 100}%"></i></div></div>
        <button class="small${poor(2)}" id="doFuel" ${liters < 1 ? 'disabled' : ''}>${fuelLabel}</button></div>
      <div class="svc"><div><b>Workshop</b><div class="muted">Truck wear ${Math.round(truck.damage * 100)}%${truck.damage > 0.5 ? ' (engine power reduced)' : ''}</div>
        <div class="bar dmg"><i style="width:${truck.damage * 100}%"></i></div></div>
        <button class="small${poor(rep)}" id="doRepair" ${rep < 1 ? 'disabled' : ''}>Repair · ${fmtMoney(rep)}</button></div>
      <div class="svc"><div><b>Career</b><div class="muted">${save.stats.deliveries} deliveries · ${fmtDist(save.stats.km * 1000)} driven · ${fmtMoney(save.stats.earned)} earned · ${fmtMoney(save.stats.fines)} in fines</div></div></div>`;
    $('doFuel').onclick = () => {
      const afford = Math.min(liters, Math.floor(save.money / FUEL_PRICE));
      if (afford <= 0) return toast('Not enough money', 'bad');
      truck.fuel = Math.min(TANK, truck.fuel + afford);
      save.money -= Math.round(afford * FUEL_PRICE);
      G.warnedFuel = false;
      sfx('cash');
      renderYard('services');
    };
    $('doRepair').onclick = () => {
      if (save.money < rep) return toast('Not enough money for a full repair', 'bad');
      save.money -= rep;
      truck.damage = 0;
      sfx('cash');
      renderYard('services');
    };
  } else {
    const el = $('tab-garage');
    el.innerHTML = '<h3>Engine</h3>';
    ENGINES.forEach((e, i) => {
      const d = document.createElement('div');
      d.className = 'svc';
      const owned = i <= (save.engineOwned ?? save.engine);
      d.innerHTML =
        `<div><b>${e.name}</b><div class="muted">${e.hp} hp · ${e.torque} Nm</div></div>` +
        (i === truck.engineIdx
          ? '<span class="tagc">Fitted</span>'
          : owned
            ? '<button class="small">Fit</button>'
            : `<button class="small${poor(e.price)}">Buy · ${fmtMoney(e.price)}</button>`);
      const b = d.querySelector('button');
      if (b)
        b.onclick = () => {
          if (!owned) {
            if (save.money < e.price) return toast('Not enough money', 'bad');
            save.money -= e.price;
            save.engineOwned = i;
            sfx('cash');
          }
          truck.engineIdx = i;
          save.engine = i;
          renderYard('garage');
        };
      el.appendChild(d);
    });
    const h = document.createElement('h3');
    h.textContent = `Paint (${fmtMoney(PAINT_PRICE)})`;
    el.appendChild(h);
    const p = document.createElement('div');
    p.className = 'paints';
    for (const c of PAINTS) {
      const b = document.createElement('button');
      b.style.background = c;
      b.setAttribute('aria-label', 'Paint ' + c);
      b.className = poor(PAINT_PRICE);
      b.classList.toggle('on', c === truck.paint);
      b.onclick = () => {
        if (c === truck.paint) return;
        if (save.money < PAINT_PRICE) return toast('Not enough money', 'bad');
        save.money -= PAINT_PRICE;
        truck.setPaint(c);
        save.paint = c;
        sfx('cash');
        renderYard('garage');
      };
      p.appendChild(b);
    }
    el.appendChild(p);
  }
  // rebuilding the list drops the focus: put it back for keyboard and controller players
  if (hadFocus && !$('yard').contains(document.activeElement)) focusMain($('tab-' + tab));
}
function dayClock(min) {
  return `day ${Math.floor(min / 1440) + 1}, ${fmtClock(min)}`;
}

function acceptJob(o) {
  if (save.job) return;
  const job = { ...o, accepted: save.time, deadline: save.time + o.minutes, cargoDamage: 0 };
  save.job = job;
  drive();
  fadeDo(() => {
    truck.attachTrailer(job);
    placeAtYard(net.nodes[o.from].yard);
    makeMarker(job);
    G.navTimer = 0;
    sfx('hitch');
  });
  toast(`Trailer hitched: ${job.cargoName}, ${job.weight} t → ${net.nodes[job.to].name}`, 'good', 5000);
  sfx('job');
  writeSave();
}
function abandonCost() {
  return save.job ? Math.round(save.job.pay * 0.25) : 0;
}
function abandonJob() {
  if (!save.job) return;
  save.money -= abandonCost();
  save.job = null;
  truck.detachTrailer();
  clearMarker();
  G.navTimer = 0;
  toast('Job abandoned', 'bad');
  writeSave();
}

function trailerInBay(yard, job) {
  const t = truck.trailer;
  if (!t) return false;
  const bay = yardBays(yard)[job.bay];
  const fx = Math.sin(t.heading),
    fz = Math.cos(t.heading),
    rx = -fz,
    rz = fx;
  const kx = truck.x + truck.fwdX * 0.35,
    kz = truck.z + truck.fwdZ * 0.35;
  const L = t.spec.length;
  for (const a of [1.3, 1.3 - L])
    for (const s of [-1.28, 1.28]) {
      const x = kx + fx * a + rx * s,
        z = kz + fz * a + rz * s;
      const lx = (x - yard.cx) * yard.vx + (z - yard.cz) * yard.vz,
        lz = (x - yard.cx) * yard.ux + (z - yard.cz) * yard.uz;
      if (Math.abs(lx - bay.lx) > bay.w / 2 + 0.45 || Math.abs(lz - bay.lz) > bay.l / 2 + 1.5) return false; // (1.4 m past the line is where the dock stops the trailer)
    }
  return true;
}

function deliver(perfect) {
  const job = save.job;
  const res = settle(job, save.time, perfect);
  const before = levelFromXp(save.xp);
  save.money += res.total;
  save.xp += res.xp;
  save.stats.deliveries++;
  save.stats.earned += res.total;
  save.job = null;
  save.salt++;
  save.city = job.to;
  G.offers = null;
  clearMarker();
  truck.detachTrailer();
  G.navTimer = 0;
  const after = levelFromXp(save.xp);
  showWaybill(job, res, before, after);
  G.state = 'result';
  show('result');
  writeSave();
}

// the delivery note: pay lines appear one by one, the total counts up, then the stamp comes down
let wbTimers = [],
  wbCancel = null;
function stopWaybill() {
  for (const t of wbTimers) clearTimeout(t);
  wbTimers = [];
  if (wbCancel) wbCancel();
  wbCancel = null;
}
function showWaybill(job, res, before, after) {
  stopWaybill();
  const later = (ms, fn) => wbTimers.push(setTimeout(fn, motionReduced() ? 0 : ms));
  const xpFrac = (xp, l) => (xp - xpForLevel(l)) / (xpForLevel(l + 1) - xpForLevel(l));
  $('resNo').textContent = 'No. ' + String(save.stats.deliveries).padStart(4, '0');
  $('resCargo').textContent = `${job.cargoName}, ${job.weight} t`;
  $('resSub').textContent = `${net.nodes[job.from].name} to ${net.nodes[job.to].name}`;
  const stamp = $('resStamp');
  stamp.textContent = res.late ? 'Late' : 'Delivered';
  stamp.className = res.late ? 'late' : '';
  $('resLines').innerHTML =
    res.lines
      .map(
        ([k, v], i) => `<tr style="--i:${i}"><td>${k}</td><td class="${v < 0 ? 'neg' : ''}">${fmtMoney(v)}</td></tr>`,
      )
      .join('') + `<tr class="total" style="--i:${res.lines.length}"><td>Total</td><td id="resTotal">€0</td></tr>`;
  const xpNotes = [];
  if (res.parkedPerfect) xpNotes.push('bay +150');
  if (res.cleanBonus) xpNotes.push('clean +20%');
  $('resXp').textContent = `+${res.xp} XP` + (xpNotes.length ? ` (${xpNotes.join(', ')})` : '');
  $('resLevel').classList.add('hidden');
  const bar = $('resXpBar');
  bar.style.transition = 'none';
  bar.style.width = xpFrac(save.xp - res.xp, before) * 100 + '%';
  const tCount = 250 + res.lines.length * 140 + 200;
  later(tCount, () => {
    wbCancel = countUp($('resTotal'), res.total, 700, fmtMoney, () => {
      sfx('cash');
      later(120, () => {
        stamp.classList.add('on');
        sfx('hitch');
        const wb = $('waybill');
        wb.classList.remove('thud');
        void wb.offsetWidth;
        wb.classList.add('thud');
        bar.style.transition = '';
        bar.style.width = (after > before ? 100 : xpFrac(save.xp, after) * 100) + '%';
        if (after > before)
          later(800, () => {
            $('resLevel').textContent = `Level up: you are now level ${after}`;
            $('resLevel').classList.remove('hidden');
            sfx('job');
          });
      });
    });
  });
}
// a soft click for menu buttons (the yard tabs make their own)
addEventListener('pointerdown', (e) => {
  const b = e.target.closest && e.target.closest('.screen button');
  if (b && !b.disabled && !b.closest('.tabs')) sfx('click');
});
function closeResult() {
  stopWaybill();
  drive();
}
$('resOk').onclick = closeResult;

// ---------- pause / map ----------
function pause() {
  G.state = 'pause';
  input.release();
  writeSave();
  $('pAbandon').classList.toggle('hidden', !save.job);
  $('pAbandon').textContent = `Abandon job (−${fmtMoney(abandonCost())})`;
  $('pSound').textContent = 'Sound: ' + (isMuted() ? 'off' : 'on');
  show('pause');
}
$('pauseBtn').onclick = pause;
$('resumeBtn').onclick = drive;
$('pHelp').onclick = () => {
  backTo = 'pause';
  show('help');
};
$('pSettings').onclick = () => {
  backTo = 'pause';
  openSettings();
};
$('pSound').onclick = () => {
  setMuted(!isMuted());
  $('pSound').textContent = 'Sound: ' + (isMuted() ? 'off' : 'on');
};
askTwice(
  $('pAbandon'),
  () => `Abandon for ${fmtMoney(abandonCost())}? Press again`,
  () => {
    drive();
    abandonJob();
  },
);
$('pTitle').onclick = () => {
  writeSave();
  showTitle();
};
askTwice(
  $('pReset'),
  () => `Tow for ${fmtMoney(TOW_PRICE)}? Press again`,
  () => {
    drive();
    fadeDo(towToRoad);
  },
);
function towToRoad() {
  const r = net.nearestRoad(truck.x, truck.z, 3000);
  if (!r) return;
  const e = r.edge;
  const pad = Math.min(8, Math.floor((e.n - 1) / 3));
  const i = clamp(r.i, pad, e.n - 1 - pad);
  const off = e.lanes[e.lanes.length - 1];
  const dir = truck.fwdX * e.tx[i] + truck.fwdZ * e.tz[i] >= 0 ? 1 : -1;
  const x = e.x[i] - e.tz[i] * off * dir,
    z = e.z[i] + e.tx[i] * off * dir;
  truck.place(x, z, Math.atan2(e.tx[i] * dir, e.tz[i] * dir));
  truck.yInit = false;
  save.money -= TOW_PRICE;
  toast(`Towed back to the road (−${fmtMoney(TOW_PRICE)})`, 'bad');
  writeSave();
}
function roadside() {
  fadeDo(() => {
    let best = null,
      bd = Infinity;
    for (const n of net.nodes)
      if (n.kind === 'yard') {
        const d = Math.hypot(n.x - truck.x, n.z - truck.z);
        if (d < bd) {
          bd = d;
          best = n;
        }
      }
    placeAtYard(best);
    truck.fuel = Math.max(truck.fuel, 120);
    save.money -= ROADSIDE_PRICE;
    toast(
      `Roadside assistance brought you to ${net.nodes[best.city].name} (−${fmtMoney(ROADSIDE_PRICE)})`,
      'bad',
      5000,
    );
  });
}

const mapFit = () => {
  const { w, h } = viewSize();
  return Math.min(w, h) / 5900;
};
function openMap() {
  G.state = 'map';
  input.release();
  show('mapScreen');
  // start on the truck, zoomed in enough to read the next few towns
  Object.assign(G.mapView, { x: truck.x, z: truck.z, scale: Math.max(mapFit(), 0.17) });
  drawBigMap();
}
function drawBigMap() {
  const c = $('bigmap'),
    ctx = c.getContext('2d');
  const { w, h } = viewSize();
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  G.mapView.x = clamp(G.mapView.x, -PLAY_HALF, PLAY_HALF);
  G.mapView.z = clamp(G.mapView.z, -PLAY_HALF, PLAY_HALF);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  mapView.drawFull(ctx, w, h, G.mapView, truck, G.route, G.dest);
  const j = save.job;
  const info = j
    ? `<b>${j.cargoName}</b> (${j.weight} t)<br>${net.nodes[j.from].name} → <b>${net.nodes[j.to].name}</b><br><span class="muted">${j.toCompany}<br>Due ${dayClock(j.deadline)}</span>`
    : 'No job. Freight yards are in every town (company names in orange).';
  if (info !== hudCache.mapInfo) $('mapInfo').innerHTML = hudCache.mapInfo = info;
}
let mapDraw = 0; // at most one redraw per frame, however many fingers move
function moveMap(dx, dy, zoom = 1, cx = 0, cy = 0) {
  const v = G.mapView;
  const next = clamp(v.scale * zoom, mapFit() * 0.8, 1.2);
  // keep the point under the fingers (cx, cy from the middle of the screen) where it is
  v.x += cx / v.scale - cx / next - dx / next;
  v.z += cy / v.scale - cy / next - dy / next;
  v.scale = next;
  mapDraw ||= requestAnimationFrame(() => {
    mapDraw = 0;
    if (G.state === 'map') drawBigMap();
  });
}
{
  const c = $('bigmap');
  const fingers = new Map();
  const spread = () => {
    const [a, b] = [...fingers.values()];
    const { w, h } = viewSize();
    const at = b || a;
    return { x: (a.x + at.x) / 2 - w / 2, y: (a.y + at.y) / 2 - h / 2, d: Math.hypot(a.x - at.x, a.y - at.y) };
  };
  c.addEventListener('pointerdown', (e) => {
    if (fingers.size < 2) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    c.setPointerCapture(e.pointerId);
  });
  c.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    const was = spread();
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = spread();
    moveMap(now.x - was.x, now.y - was.y, was.d > 10 ? now.d / was.d : 1, now.x, now.y);
  });
  for (const type of ['pointerup', 'pointercancel'])
    c.addEventListener(type, (e) => {
      fingers.delete(e.pointerId);
    });
  c.addEventListener(
    'wheel',
    (e) => {
      const { w, h } = viewSize();
      moveMap(0, 0, Math.exp(-clamp(e.deltaY, -120, 120) * 0.0016), e.clientX - w / 2, e.clientY - h / 2);
      e.preventDefault();
    },
    { passive: false },
  );
}
$('mapIn').onclick = () => moveMap(0, 0, 1.4);
$('mapOut').onclick = () => moveMap(0, 0, 1 / 1.4);
$('mapClose').onclick = drive;

// ---------- navigation ----------
function nearestYard() {
  let best = null,
    bd = Infinity;
  for (const n of net.nodes)
    if (n.kind === 'yard') {
      const d = Math.hypot(n.cx - truck.x, n.cz - truck.z);
      if (d < bd) {
        bd = d;
        best = n;
      }
    }
  return best;
}
function updateNav() {
  const dest = save.job ? net.nodes[save.job.to].yard : nearestYard();
  let bayX = null,
    bayZ = null;
  if (save.job) {
    const bay = yardBays(dest)[save.job.bay];
    const bp = yardToWorld(dest, bay.lx, bay.lz);
    bayX = bp.x;
    bayZ = bp.z;
  }
  G.dest = { x: dest.cx, z: dest.cz, node: dest, bayX, bayZ };
  const r = net.route(truck.x, truck.z, truck.heading, dest.id);
  G.route = r;
  if (!r) return;
  // polyline for the map
  const line = [];
  const st = r.start;
  if (st.edge) {
    const e = st.edge,
      toB = st.toward === e.b;
    const pi = net.pointAt(e, st.s).i;
    line.push(truck.x, truck.z);
    if (toB) for (let i = pi + 1; i < e.n; i += 3) line.push(e.x[i], e.z[i]);
    else for (let i = pi; i >= 0; i -= 3) line.push(e.x[i], e.z[i]);
  } else line.push(truck.x, truck.z);
  for (let k = 0; k < r.edges.length; k++) {
    const e = r.edges[k],
      from = r.nodes[k];
    const n0 = net.nodes[from];
    if (n0.kind === 'ring') line.push(n0.x, n0.z);
    if (e.a === from) for (let i = 0; i < e.n; i += 3) line.push(e.x[i], e.z[i]);
    else for (let i = e.n - 1; i >= 0; i -= 3) line.push(e.x[i], e.z[i]);
  }
  line.push(dest.cx, dest.cz);
  r.line = line;
  let rem = 0;
  for (let i = 2; i < line.length; i += 2) rem += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
  r.remaining = rem;
}
function navInstruction() {
  const r = G.route;
  if (!r) return null;
  const st = r.start;
  const dest = G.dest.node;
  if (st.node && st.node.kind === 'yard') {
    if (st.node === dest)
      return {
        dist: 0,
        text: save.job
          ? `Back into green Bay ${save.job.bay + 1}`
          : `Stop and ${mobile ? 'tap Open' : 'press F'} for the freight market`,
        turn: null,
        arrive: true,
      };
    return { dist: 0, text: 'Drive out of the yard', turn: Math.PI };
  }
  const name = (n) => (n.kind === 'yard' ? net.nodes[n.city].company : n.name);
  if (st.node && st.node.kind === 'ring') {
    const out = r.edges[0];
    const ex = G.lastEdge && out ? net.exitNumber(st.node, G.lastEdge, out) : null;
    const next = net.nodes[r.nodes[1]];
    return {
      dist: 0,
      text: ex ? `Take exit ${ex.num} → ${name(next)}` : `Exit towards ${name(next)}`,
      turn: ex ? ex.turn : Math.PI,
      num: ex && ex.num,
    };
  }
  const e = st.edge;
  const node = net.nodes[r.nodes[0]];
  const dist = st.toward === e.b ? e.len - st.s : st.s;
  const along = truck.fwdX * e.tx[net.pointAt(e, st.s).i] + truck.fwdZ * e.tz[net.pointAt(e, st.s).i];
  if ((st.toward === e.b && along < -0.3) || (st.toward === e.a && along > 0.3))
    return { dist: 0, text: 'Turn around when possible', turn: 2 * Math.PI, uturn: true };
  if (node.kind === 'yard') return { dist, text: `Arrive at ${name(node)}`, turn: Math.PI, arrive: true };
  const out = r.edges[0];
  if (!out) return { dist, text: `Arrive at ${name(node)}`, turn: Math.PI };
  const ex = net.exitNumber(node, e, out);
  const next = net.nodes[r.nodes[1]];
  return { dist, text: `Roundabout: take exit ${ex.num} → ${name(next)}`, turn: ex.turn, num: ex.num };
}
function navIconSvg(ins) {
  if (ins.arrive)
    return `<svg viewBox="-20 -20 40 40"><circle r="15" fill="#fff"/><path d="M-3 -9v18M-3 -9l11 4-11 4" stroke="#1d4f9c" stroke-width="3" fill="#1d4f9c"/></svg>`;
  if (ins.uturn)
    return `<svg viewBox="-20 -20 40 40"><path d="M6 16V-2a8 8 0 0 0-16 0v6" stroke="#fff" stroke-width="4.5" fill="none"/><path d="M-15 2l5 9 5-9z" fill="#fff"/></svg>`;
  const t = ins.turn ?? Math.PI;
  const ex = Math.sin(t),
    ey = Math.cos(t);
  const ax = ex * 18,
    ay = ey * 18,
    bx = ex * 8,
    by = ey * 8;
  const px = -ey,
    py = ex;
  return `<svg viewBox="-20 -20 40 40"><circle r="8" stroke="#fff" stroke-width="3.5" fill="none" opacity=".45"/>
    <path d="M0 20V8" stroke="#fff" stroke-width="4.5" opacity=".45"/>
    <path d="M${bx} ${by}L${ax * 0.78} ${ay * 0.78}" stroke="#fff" stroke-width="4.5"/>
    <path d="M${ax} ${ay}L${ax * 0.6 + px * 5} ${ay * 0.6 + py * 5}L${ax * 0.6 - px * 5} ${ay * 0.6 - py * 5}z" fill="#fff"/>
    ${ins.num ? `<text x="0" y="3.5" font-size="10" font-weight="800" fill="#fff" text-anchor="middle">${ins.num}</text>` : ''}</svg>`;
}

// ---------- interaction prompt ----------
function context() {
  const slow = Math.abs(truck.v) < 0.8;
  const yard = net.yardAt(truck.x, truck.z, -1);
  if (truck.fuel <= 0 && !yard)
    return {
      text: `Out of fuel: call roadside assistance (${fmtMoney(ROADSIDE_PRICE)})`,
      act: roadside,
      short: 'Call',
    };
  if (!yard) return null;
  const job = save.job;
  if (job && yard.city === job.to) {
    if (!net.yardAt(truck.trailer.ax, truck.trailer.az, 0))
      return { text: 'Bring the trailer into the yard', act: null };
    if (!slow) return { text: 'Stop to deliver', act: null };
    const perfect = trailerInBay(yard, job);
    return {
      text: perfect
        ? `Deliver in Bay ${job.bay + 1}: perfect parking, +10% bonus!`
        : `Deliver here, or back into Bay ${job.bay + 1} for +10%`,
      act: () => deliver(perfect),
      short: 'Drop',
      perfect,
    };
  }
  if (!slow) return { text: 'Stop to open the yard menu', act: null };
  return { text: `${net.nodes[yard.city].company}: jobs, fuel and garage`, act: () => openYard(yard), short: 'Open' };
}

// ---------- the loop ----------
let last = performance.now();
const tmpV = new THREE.Vector3(),
  tmpQ = new THREE.Quaternion(),
  tmpE = new THREE.Euler(0, 0, 0, 'YXZ');
const hudCache = {};
const setText = (id, v) => {
  if (hudCache[id] !== v) {
    hudCache[id] = v;
    $(id).textContent = v;
  }
};
const setW = (id, frac) => {
  const v = (Math.round(clamp(frac, 0, 1) * 1000) / 10).toFixed(1) + '%';
  if (hudCache['w.' + id] !== v) {
    hudCache['w.' + id] = v;
    $(id).style.width = v;
  }
};
const setCls = (id, c, on) => {
  on = !!on;
  const k = id + '.' + c;
  if (hudCache[k] !== on) {
    hudCache[k] = on;
    $(id).classList.toggle(c, on);
  }
};

function loop(now) {
  requestAnimationFrame(loop);
  const raw = (now - last) / 1000;
  if (held) {
    last = now;
    if (stale) render();
    return;
  }
  watchFps(raw);
  // up to 0.1 s per frame keeps real time down to 10 fps; longer gaps (a background tab) are skipped
  const dt = Math.min(0.1, raw);
  last = now;
  input.enabled = G.state === 'drive';
  input.update(dt);
  handleActions();
  const driving = G.state === 'drive';
  quietAudio(dt, driving);
  // nothing moves while paused or behind the map: the last picture stays up
  if (G.state === 'pause' || G.state === 'map') {
    if (stale && G.state === 'pause') render();
    return;
  }

  if (G.state === 'title') titleCamera(dt);
  else {
    if (driving) simulate(dt);
    driveCamera(dt);
    applyShake(camera, dt);
  }
  updateFx(dt);
  // world animation
  const nightK = sky.update(
    save ? save.time % 1440 : 9.5 * 60,
    truck ? tmpV.set(truck.x, truck.y, truck.z) : tmpV.set(0, 0, 0),
    Number(settings.draw),
  );
  camera.far = Number(settings.draw) + 600;
  for (const e of scen.emissive) e.mat.emissiveIntensity = e.max * nightK;
  for (const t of scen.turbines) t.rotor.rotation.z += t.speed * dt;
  G.tileTimer = (G.tileTimer || 0) - dt;
  if (G.tileTimer <= 0) {
    G.tileTimer = 0.4;
    const fx = G.state === 'title' ? camera.position.x : truck.x,
      fz = G.state === 'title' ? camera.position.z : truck.z;
    const far = Math.min(1500, Number(settings.draw) * 0.6) + 360,
      shadow = runtimeTier > 0 ? 420 : 0;
    for (const t of scen.treeTiles) {
      const d = Math.hypot(t.x - fx, t.z - fz);
      t.mesh.visible = d < far;
      t.mesh.castShadow = d < shadow;
    }
  }
  if (G.marker) {
    G.marker.mat.opacity = 0.25 + Math.sin(now / 300) * 0.1 + (G.ctx && G.ctx.perfect ? 0.3 : 0);
    G.marker.mat.color.set(G.ctx && G.ctx.perfect ? '#3bff3b' : '#7dff5a');
  }
  truck.render(dt, nightK);
  if (G.state !== 'title' && G.state !== 'loading') {
    traffic.draw(nightK);
    updateHud(dt);
  }
  render();
}

// the engine follows the truck while driving, idles in the yard, and is off behind the pause menu and the map
function quietAudio(dt, driving) {
  updateAudio(dt, {
    running: G.state !== 'pause' && G.state !== 'map' && truck.fuel > 0,
    rpm: driving ? truck.rpm : 600,
    throttle: driving ? truck.throttle : 0,
    speed: driving ? Math.abs(truck.v) : 0,
    offroad: truck.offroad,
    scrape: driving ? truck.scrape : 0,
    horn: driving && input.horn,
    reversing: driving && truck.gear < 0,
    jake: driving && truck.jakeActive,
    inCab: G.camMode === 1,
  });
}

// keys and controller buttons while a menu is open
function menuActions() {
  const screen = openScreen();
  const back = input.take('back') || input.take('pause');
  if (G.state === 'map') {
    for (const [dir, dx, dy] of [
      ['up', 0, 90],
      ['down', 0, -90],
      ['left', 90, 0],
      ['right', -90, 0],
    ])
      if (input.take(dir)) moveMap(dx, dy);
    if (input.take('cruiseUp')) moveMap(0, 0, 1.4);
    if (input.take('cruiseDown')) moveMap(0, 0, 1 / 1.4);
    if (back || input.take('map') || input.take('ok')) drive();
  } else if (screen) {
    if (input.usingPad !== false) document.body.classList.remove('mouse');
    for (const dir of ['up', 'down', 'left', 'right']) if (input.take(dir)) moveFocus(screen, dir);
    if (back) {
      if (screen.id === 'help' || screen.id === 'settings') goBack();
      else if (G.state === 'pause') drive();
      else if (G.state === 'yard') closeYard();
      else if (G.state === 'result') closeResult();
    } else if (input.take('ok')) pressFocused(screen);
    else if (G.state === 'result' && input.take('interact')) closeResult();
  }
  input.clearActions();
}

function handleActions() {
  if (G.state !== 'drive') return menuActions();
  if (input.take('pause')) return pause();
  if (input.take('map')) return openMap();
  if (input.take('camera')) setCam((G.camMode + 1) % 3);
  if (input.take('cam1')) setCam(0);
  if (input.take('cam2')) setCam(1);
  if (input.take('cam3')) setCam(2);
  if (input.take('lights')) {
    truck.lights = !truck.lights;
    sfx('click');
  }
  if (input.take('indL')) {
    truck.indicator = truck.indicator === -1 ? 0 : -1;
    truck.hazard = false;
  }
  if (input.take('indR')) {
    truck.indicator = truck.indicator === 1 ? 0 : 1;
    truck.hazard = false;
  }
  if (input.take('hazard')) {
    truck.hazard = !truck.hazard;
    truck.indicator = 0;
  }
  if (input.take('cruisePad')) input.actions.add(truck.cruise > 0 ? 'cruiseUp' : 'cruise');
  if (input.take('cruise')) {
    if (truck.cruise > 0) {
      truck.cruise = 0;
      toast('Cruise control off');
    } else if (truck.v > 8) {
      truck.cruise = Math.round(truck.v * 3.6) / 3.6;
      toast(`Cruise control: ${Math.round(truck.cruise * 3.6)} km/h`);
    } else toast('Cruise control works above 30 km/h');
  }
  if (input.take('cruiseUp') && truck.cruise > 0) truck.cruise = Math.min(25, truck.cruise + 5 / 3.6);
  if (input.take('cruiseDown') && truck.cruise > 0) truck.cruise = Math.max(8.4, truck.cruise - 5 / 3.6);
  if (input.take('interact') && G.ctx && G.ctx.act) G.ctx.act();
  input.take('horn');
}

function setCam(m) {
  G.camMode = m;
  truck.setCabView(m === 1);
  G.cabYaw = 0;
  G.cabPitch = -0.13;
  G.camYawOff = 0;
}

const MAX_STEP = 1 / 60;
function simulate(dt) {
  save.time += dt; // one game minute per second

  const steerMul = Number(settings.steer);
  const inp = {
    steer: input.analog ? input.steer : input.steer * steerMul,
    throttle: input.throttle,
    brake: input.brake,
    handbrake: input.handbrake,
    analog: input.analog,
  };
  // step the truck by exactly this frame's time (split into small steps), so it moves in time with
  // the frame: fixed 1/60 s steps gave some frames two steps and some none, which looked like judder
  const prevShift = truck.shift;
  const n = Math.ceil(dt / MAX_STEP - 1e-6);
  for (let k = 0; k < n; k++) truck.update(dt / n, inp, world);
  traffic.update(dt, truck);
  if (truck.surface && truck.surface.kind === 'road') G.lastEdge = truck.surface.road.edge;
  save.stats.km += 0; // distance is added below
  if (truck.distance > 0) {
    save.stats.km += truck.distance / 1000;
    truck.distance = 0;
  }

  // truck events
  for (const ev of truck.events) {
    if (ev === 'airbrake') sfx('airbrake');
    else if (ev === 'park') sfx('park');
    else if (ev.type === 'crash') {
      sfx('crash', ev.impact);
      impactFx(ev.impact);
      if (ev.impact > 4) toast(`Crash! Truck damage ${Math.round(truck.damage * 100)}%`, 'bad');
    } else if (ev.type === 'hitcar') {
      const imp = ev.impact || 4;
      sfx('crash', imp);
      impactFx(imp);
      if (ev.fault) fine(300, 'Collision with a vehicle');
      else toast('A car ran into you: no fine', '', 3500);
    }
  }
  truck.events.length = 0;
  // a gear-shift air click and puff of exhaust on every gear change
  if (truck.shift > prevShift + 0.05) {
    sfx('shift');
    if (truck.throttle > 0.3) {
      truckPoint(-1.0, 4.15, 2.55);
      exhaust(tmpV.x, tmpV.y, tmpV.z, truck.fwdX * truck.v, truck.fwdZ * truck.v);
    }
  }
  if (truck.offroad && Math.abs(truck.v) > 3) {
    G.dustAcc = (G.dustAcc || 0) + dt * Math.min(30, Math.abs(truck.v) * 1.5);
    while (G.dustAcc > 1) {
      G.dustAcc--;
      truckPoint(Math.random() < 0.5 ? -1.1 : 1.1, 0.2, -0.6);
      dust(tmpV.x, tmpV.y, tmpV.z, truck.fwdX * truck.v, truck.fwdZ * truck.v);
    }
  }

  // speed cameras
  for (const cam of scen.cameras) {
    const d = Math.hypot(cam.x - truck.x, cam.z - truck.z);
    const facing = truck.fwdX * cam.tx + truck.fwdZ * cam.tz > 0.4; // it only sees traffic heading for the town
    if (d < 18 && facing && !(cam.cool > save.time)) {
      cam.cool = save.time + 40;
      const over = truck.speedKmh - cam.limit;
      if (over > 5) {
        flash();
        sfx('flash');
        fine(Math.round(80 + over * 18), `Speed camera: ${Math.round(truck.speedKmh)} in a ${cam.limit} zone`);
      }
    }
  }
  // fuel warning
  if (truck.fuel < TANK * 0.15 && !G.warnedFuel) {
    G.warnedFuel = true;
    toast('Low fuel: refuel at any freight yard', 'bad', 5000);
  }
  // lights hint
  const day = Math.floor(save.time / 1440);
  if (sky.night > 0.6 && !truck.lights && G.warnedLights !== day) {
    G.warnedLights = day;
    toast(`It is getting dark: ${mobile ? 'tap 💡' : 'press L'} for headlights`);
  }
  // city welcome
  const ring = truck.surface && truck.surface.kind === 'ring' ? truck.surface.node : null;
  if (ring && ring.city && G.lastCity !== ring.id) {
    G.lastCity = ring.id;
    toast(`Welcome to ${ring.name}`);
  }

  // indicators switch themselves off after the turn
  if (truck.indicator && truck.steer * truck.indicator > 0.16) G.turned = true;
  else if (G.turned && Math.abs(truck.steer) < 0.04) {
    G.turned = false;
    truck.indicator = 0;
  }

  // nav
  G.navTimer -= dt;
  if (G.navTimer <= 0) {
    G.navTimer = 0.5;
    updateNav();
  }
  G.ctx = context();
  // autosave
  G.saveTimer += dt;
  if (G.saveTimer > 15) {
    G.saveTimer = 0;
    writeSave();
  }
}

// a point on the truck, in its own coordinates (x right, y up, z forward), into tmpV in the world
function truckPoint(x, y, z) {
  const root = truck.model.root;
  root.updateMatrixWorld();
  return tmpV.set(x, y, z).applyMatrix4(root.matrixWorld);
}
// a hit: the camera shakes, the screen edges flash red and sparks fly off the front corner
function impactFx(impact) {
  shake(clamp(impact * 0.07, 0.15, 0.8));
  hitFlash(clamp(impact * 0.08, 0.2, 0.75));
  // from both front corners, so the spray shows around the cab from the chase camera
  for (const side of [-1.3, 1.3]) {
    truckPoint(side, 1.4, 4.9);
    burstSparks(tmpV.x, tmpV.y, tmpV.z, impact * 0.6);
  }
}

function fine(amount, why) {
  save.money -= amount;
  save.stats.fines += amount;
  sfx('fine');
  toast(`Fine ${fmtMoney(amount)}: ${why}`, 'bad', 5000);
}

// ---------- cameras ----------
function titleCamera(dt) {
  G.titleT += dt * 0.05;
  const r = 70;
  const x = truck.x + Math.cos(G.titleT) * r,
    z = truck.z + Math.sin(G.titleT) * r;
  // rise over any building in the way
  G.titleUp = lerp(G.titleUp ?? 0, world.colliders.overlaps(x, z, 14, 'building') ? 30 : 0, 1 - Math.exp(-dt * 0.9));
  camera.position.set(x, terrain.height(x, z) + 22 + G.titleUp, z);
  camera.fov = fovFor(60);
  camera.near = 0.3;
  camera.updateProjectionMatrix();
  camera.lookAt(truck.x, truck.y + 3, truck.z);
  truck.update(1 / 60, { steer: 0, throttle: 0, brake: 0, handbrake: true }, world);
}

function driveCamera(dt) {
  const look = input.consumeLook();
  const t = truck;
  G.fovK = lerp(G.fovK, clamp((t.speedKmh - 20) / 70, 0, 1), 1 - Math.exp(-dt * 1.5));
  if (G.camMode === 1) {
    G.cabYaw = clamp(G.cabYaw - look.x, -2.4, 2.4);
    G.cabPitch = clamp(G.cabPitch - look.y, -0.7, 0.5);
    const root = t.model.root;
    root.updateMatrixWorld();
    tmpV.set(0.62, 3.2, 3.95).applyMatrix4(root.matrixWorld);
    camera.position.copy(tmpV);
    tmpE.set(G.cabPitch, Math.PI + G.cabYaw - (t.v >= -0.2 ? t.steer * 0.25 : 0), 0, 'YXZ');
    tmpQ.setFromEuler(tmpE);
    camera.quaternion.copy(root.quaternion).multiply(tmpQ);
    camera.fov = fovFor(72) + G.fovK * 5;
    camera.near = 0.05;
  } else {
    if (look.x || look.y) G.lookIdle = 0;
    else G.lookIdle += dt;
    G.camYawOff += look.x;
    G.camPitch = clamp(G.camPitch + look.y, -0.05, 1.3);
    G.camZoom = clamp(G.camZoom * (1 + look.zoom * 0.1), 0.45, 2.5);
    if (G.lookIdle > 2.5) G.camYawOff = lerp(G.camYawOff, 0, 1 - Math.exp(-dt * 2));
    const follow = t.v < -0.5 && t.trailer ? t.trailer.heading : t.heading;
    G.camYaw += wrapAngle(follow - G.camYaw) * (1 - Math.exp(-dt * 2.4));
    const far = G.camMode === 2;
    const dist = (t.trailer ? 19 : 10.5) * G.camZoom * (far ? 1.7 : 1);
    const pitch = G.camPitch + (far ? 0.3 : 0);
    const yaw = G.camYaw + G.camYawOff;
    const back = t.trailer ? 4 : 0;
    const px = t.x - t.fwdX * back,
      pz = t.z - t.fwdZ * back,
      py = t.y + 3.4;
    let cx = px - Math.sin(yaw) * Math.cos(pitch) * dist,
      cz = pz - Math.cos(yaw) * Math.cos(pitch) * dist;
    let cy = py + Math.sin(pitch) * dist;
    // pull the camera in if it would sit inside a building: quickly in, gently back out
    let pull = 1;
    if (cy < py + 14)
      while (pull > 0.3 && world.colliders.overlaps(px + (cx - px) * pull, pz + (cz - pz) * pull, 0.8, 'building'))
        pull -= 0.05;
    G.camPull += (pull - G.camPull) * (1 - Math.exp(-dt * (pull < G.camPull ? 9 : 2)));
    cx = px + (cx - px) * G.camPull;
    cz = pz + (cz - pz) * G.camPull;
    cy = py + (cy - py) * G.camPull;
    cy = Math.max(cy, terrain.height(cx, cz) + 1.5);
    camera.position.set(cx, cy, cz);
    camera.lookAt(px + t.fwdX * 4, py, pz + t.fwdZ * 4);
    camera.fov = fovFor(60) + G.fovK * 9;
    camera.near = 0.3;
  }
  camera.updateProjectionMatrix();
}

function render() {
  stale = false;
  const { w: vw, h: vh } = viewSize();
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, vw, vh);
  renderer.render(scene, camera);
  const rc = $('rearcam');
  const showRear = G.state === 'drive' && truck.gear < 0;
  if (rc.classList.contains('hidden') === showRear) rc.classList.toggle('hidden', !showRear);
  if (showRear) {
    const r = (rearBox ||= rc.getBoundingClientRect());
    const rx = clamp(r.left, 0, vw - 1);
    const ry = clamp(vh - r.bottom, 0, vh - 1);
    const rw = clamp(r.width, 1, vw - rx);
    const rh = clamp(r.height, 1, vh - ry);
    const t = truck.trailer;
    const root = t ? t.model.root : truck.model.root;
    root.updateMatrixWorld();
    const rear = t ? 1.3 - t.spec.length : -1.7;
    rearCam.position.set(0, t ? 4.3 : 3.2, rear - 0.3).applyMatrix4(root.matrixWorld);
    tmpV.set(0, 0, rear - 9).applyMatrix4(root.matrixWorld);
    rearCam.up.set(0, 1, 0);
    rearCam.lookAt(tmpV);
    rearCam.aspect = rw / rh;
    rearCam.updateProjectionMatrix();
    renderer.setScissorTest(true);
    renderer.setScissor(rx, ry, rw, rh);
    renderer.setViewport(rx, ry, rw, rh);
    renderer.shadowMap.autoUpdate = false; // the shadows from the main view will do
    renderer.render(scene, rearCam);
    renderer.shadowMap.autoUpdate = true;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, vw, vh);
  }
}

function watchFps(dt) {
  if (settings.quality !== 'auto' || G.state !== 'drive' || runtimeTier <= 0 || document.hidden) return;
  // ignore initial shader compilation & tab-background pauses so phones start & stay crisp
  if (dt > 0.25) {
    G.fps.n = G.fps.t = 0;
    G.fps.slow = 0;
    return;
  }
  if (G.fps.warm < 4) {
    G.fps.warm += dt;
    return;
  }
  G.fps.n++;
  G.fps.t += dt;
  if (G.fps.t < 4) return;
  const rate = G.fps.n / G.fps.t;
  G.fps.n = G.fps.t = 0;
  // only step down after sustained real slowness (on phones below 27: iPhones in low power mode are capped at 30)
  const floorFps = mobile ? 27 : 42;
  G.fps.slow = rate < floorFps ? (G.fps.slow || 0) + 1 : 0;
  if (G.fps.slow >= 2) {
    G.fps.slow = 0;
    runtimeTier--;
    if (runtimeTier === 1) sky.setShadowSize(1024);
    if (runtimeTier < 1) sky.setShadows(false);
    resize();
    if (DEV) console.log('fps', Math.round(rate), '→ graphics tier', runtimeTier);
  }
}

// ---------- HUD ----------
let miniTimer = 0;
function updateHud(dt) {
  if (!save) return;
  const t = truck;
  const kmh = Math.round(t.speedKmh);
  setText('speed', String(kmh));
  const lim = t.surface && t.surface.limit ? t.surface.limit : G.lastLimit;
  G.lastLimit = lim;
  setText('limitNo', String(lim));
  setCls('speed', 'over', kmh > lim + 5);
  const gear = t.gear < 0 ? 'R' : t.v === 0 && t.throttle < 0.05 ? 'N' : String(t.gear);
  if (hudCache.gear !== undefined && hudCache.gear !== gear) {
    const g = $('gear');
    g.classList.remove('bump');
    void g.offsetWidth;
    g.classList.add('bump');
  }
  setText('gear', gear);
  speedVignette(G.fovK);
  setW('rpmBar', (t.rpm - 500) / 1700);
  setText('rpmNo', Math.round(t.rpm / 10) * 10 + ' rpm');
  const blink = t.blink;
  setCls('indL', 'on', blink && (t.indicator < 0 || t.hazard));
  setCls('indR', 'on', blink && (t.indicator > 0 || t.hazard));
  if ((t.indicator || t.hazard) && blink !== G.lastBlink && G.state === 'drive') sfx(blink ? 'tick' : 'tock');
  G.lastBlink = blink;
  setCls('lightInd', 'on', t.lights);
  setCls('pbInd', 'on', t.parking);
  setCls('cruiseInd', 'hidden', !(t.cruise > 0));
  if (t.cruise > 0) setText('cruiseNo', Math.round(t.cruise * 3.6) + '');
  setCls('jakeInd', 'hidden', !t.jakeActive);
  setW('fuelBar', t.fuel / TANK);
  setCls('fuelBar', 'low', t.fuel < TANK * 0.15);
  setW('dmgBar', t.damage);
  setText('money', moneyTick(save.money, dt, fmtMoney));
  setText('clock', fmtClock(save.time));
  setText('dayNo', 'Day ' + (Math.floor(save.time / 1440) + 1));
  const lvl = levelFromXp(save.xp);
  setText('lvlNo', 'Lv ' + lvl);
  setW('xpBar', (save.xp - xpForLevel(lvl)) / (xpForLevel(lvl + 1) - xpForLevel(lvl)));
  // job card
  const j = save.job;
  setCls('jobCard', 'hidden', !j);
  setCls('noJob', 'hidden', !!j);
  if (j) {
    setText('jcCargo', j.cargoName);
    setText('jcWeight', j.weight + ' t');
    setText('jcFrom', net.nodes[j.from].name);
    setText('jcTo', net.nodes[j.to].name);
    const left = j.deadline - save.time;
    setText('jcDist', G.route ? fmtDist(routeRemaining()) : '');
    setText('jcTime', left >= 0 ? fmtDuration(left) + ' left' : 'Late ' + fmtDuration(-left));
    setCls('jcTime', 'late', left < 0);
    setText('jcDmg', Math.round((j.cargoDamage || 0) * 100) + '%');
    setText('jcBay', `Bay ${j.bay + 1}`);
  }
  // rear camera articulation & dock alignment readout
  if (t.gear < 0 && G.state === 'drive') {
    const artDeg = Math.round((t.articulation * 180) / Math.PI);
    const absArt = Math.abs(t.articulation);
    setText(
      'rcAngle',
      t.trailer ? (absArt > 1.05 ? `JACKKNIFE ${Math.abs(artDeg)}°` : `Angle ${artDeg > 0 ? '+' : ''}${artDeg}°`) : '',
    );
    setCls('rcAngle', 'warn', t.trailer && absArt > 0.65 && absArt <= 1.05);
    setCls('rcAngle', 'danger', t.trailer && absArt > 1.05);
    const yard = j ? net.yardAt(t.x, t.z, 4) : null;
    const inDest = !!(j && t.trailer && yard && yard.city === j.to);
    setCls('rcBay', 'hidden', !inDest);
    if (inDest) {
      const perfect = trailerInBay(yard, j);
      const bay = yardBays(yard)[j.bay];
      const kx = t.x + t.fwdX * 0.35,
        kz = t.z + t.fwdZ * 0.35;
      const midOff = 1.3 - t.trailer.spec.length / 2;
      const mx = kx + Math.sin(t.trailer.heading) * midOff,
        mz = kz + Math.cos(t.trailer.heading) * midOff;
      const rx = mx - yard.cx,
        rz = mz - yard.cz;
      const lat = rx * yard.vx + rz * yard.vz - bay.lx;
      const dist = bay.lz - (rx * yard.ux + rz * yard.uz);
      setCls('rcBay', 'ok', perfect);
      setText(
        'rcBay',
        perfect
          ? `BAY ${j.bay + 1} ALIGNED · STOP`
          : `BAY ${j.bay + 1}: ${dist >= -0.4 ? Math.max(0, dist).toFixed(1) + ' m back' : Math.abs(dist).toFixed(1) + ' m too far'} · ${Math.abs(lat) < 0.7 ? 'centred' : 'bay ' + (lat > 0 ? 'left ' : 'right ') + Math.abs(lat).toFixed(1) + ' m'}`,
      );
    }
  }
  // nav
  const ins = navInstruction();
  setCls('navInstr', 'hidden', !ins);
  if (ins) {
    setText('navDist', ins.dist > 0 ? fmtDist(ins.dist) : 'Now');
    setText('navText', ins.text);
    const svg = navIconSvg(ins);
    if (hudCache.navIcon !== svg) {
      hudCache.navIcon = svg;
      $('navIcon').innerHTML = svg;
    }
  }
  // prompt
  const c = G.ctx;
  const showPrompt = c && G.state === 'drive';
  setCls('prompt', 'hidden', !showPrompt);
  setCls('tAct', 'hidden', !(showPrompt && c.act) || !mobile);
  if (showPrompt) {
    setText('promptText', c.text);
    if (c.short) setText('tAct', c.short);
    setCls('prompt', 'perfect', c.perfect);
    setCls('promptKey', 'hidden', !c.act);
  }
  miniTimer -= dt;
  if (miniTimer <= 0) {
    miniTimer = 1 / 30;
    const mc = $('mini');
    const { w: cssW, h: cssH } = mini;
    const dpr = mc.width / cssW || 1;
    const ctx = mc.getContext('2d');
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    mapView.drawMini(ctx, t, G.route, traffic, scen.cameras, G.dest, cssW, cssH);
    ctx.restore();
  }
}
function routeRemaining() {
  return G.route && G.route.remaining ? G.route.remaining : 0;
}

// ---------- go ----------
function pauseIfDriving() {
  if (G.state !== 'drive') return;
  G.blurredAt = performance.now();
  pause();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    pauseIfDriving();
    writeSave();
    holdAudio(true);
  } else {
    stale = true;
    if (!held) holdAudio(false);
  }
});
addEventListener('blur', pauseIfDriving);
addEventListener('gamepaddisconnected', () => input.usingPad !== false && pauseIfDriving());
for (const type of ['beforeunload', 'pagehide']) addEventListener(type, writeSave);
// the focus outline is only for people who move through menus with keys or a controller
addEventListener('pointerdown', () => document.body.classList.add('mouse'), true);
addEventListener('keydown', () => document.body.classList.remove('mouse'), true);
for (const type of ['pointerdown', 'pointerup', 'keydown']) addEventListener(type, () => !held && unlockAudio());

function teleport(x, z, h) {
  truck.place(x, z, h);
  truck.yInit = false;
}
boot().catch((e) => {
  console.error(e);
  $('loadText').textContent = 'Something went wrong: ' + e.message;
  window.loadFailed?.();
});
export { TAU, TRAILERS };
