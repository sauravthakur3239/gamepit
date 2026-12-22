// Ricochet: trick-shot sniper game. Bank bullets off metal, ride the bullet cam.
import * as THREE from 'three';
import { LEVELS } from './levels.js';
import { buildLevel, disposeLevel, setShadows, setEnvMap, THEMES } from './world.js';
import { FX } from './fx.js';
import { tracePath, pointAt, MAX_BOUNCES } from './ballistics.js';
import { Input } from './input.js';
import { ClipRecorder } from './clip.js';
import { sfx, unlockAudio, holdAudio, isMuted, setMuted, getVolume, setVolume } from './audio.js';
import { store } from './store.js';

const $ = (id) => document.getElementById(id);
const FOV_WIDE = 62;
const ZOOMS = [1, 4, 8];
const BULLET_SPEED = 260; // m/s in game time
const MISS_SPEED = 340; // real-time speed of a bullet that hits no robot
const COOLDOWN = 0.9;
const PITCH_MIN = -0.8,
  PITCH_MAX = 0.35,
  YAW_RANGE = 1.15;
const BLAST_RADIUS = 4.6; // robots this close to an exploding barrel are destroyed
const CHAIN_RADIUS = 6.2; // barrels this close set each other off
const CHAIN_DELAY = 0.18; // seconds (game time) between links of a chain reaction

const params = new URLSearchParams(location.search);
const DEV = params.has('dev');
const mobile = matchMedia('(pointer: coarse)').matches;
const calm = matchMedia('(prefers-reduced-motion: reduce)'); // skip extra shake and hit-stop

// ---------- renderer / scene ----------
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
  $('title').querySelector('.tag').textContent =
    'This browser could not start 3D graphics. Try another browser, or turn on WebGL.';
  for (const b of $('title').querySelectorAll('button')) b.style.display = 'none';
  throw e;
}
renderer.debug.checkShaderErrors = DEV; // checking makes the browser wait for every shader
renderer.setPixelRatio(Math.min(Math.max(1, devicePixelRatio || 1), 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV_WIDE, 16 / 9, 0.05, 1200);
camera.rotation.order = 'YXZ';
const fx = new FX(scene);
const input = new Input(canvas, $('touch'));
const clips = new ClipRecorder(canvas);
const ray = new THREE.Raycaster();
document.body.classList.toggle('touch', input.touch);

let lastW = 0;
let lastH = 0;
let lastPR = 0;
let stale = true; // the picture needs drawing again even though nothing in the game moved
function resize() {
  const vv = window.visualViewport;
  const w = Math.max(1, Math.round(vv ? vv.width : innerWidth));
  const h = Math.max(1, Math.round(vv ? vv.height : innerHeight));
  const pr = renderer.getPixelRatio();
  if (w === lastW && h === lastH && pr === lastPR) return;
  lastW = w;
  lastH = h;
  lastPR = pr;
  renderer.setSize(w, h, false);
  stale = true;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
addEventListener('orientationchange', () => {
  resize();
  setTimeout(resize, 120);
});
window.visualViewport?.addEventListener('resize', resize);
// Messages from the arcade's player (arcade/public/play.js) when the game runs inside it.
let held = false; // the arcade's menu is open over the game: everything stops until it closes
addEventListener('message', (e) => {
  const d = e.data;
  if (parent === window || e.source !== parent) return;
  if (d?.type === 'arcade:safe-area') {
    for (const k of ['t', 'r', 'b', 'l'])
      document.documentElement.style.setProperty(`--host-sa-${k}`, `${Math.max(0, Math.min(120, +d[k] || 0))}px`);
    resize();
  } else if (d?.type === 'arcade:menu') {
    held = !!d.open;
    holdAudio(held);
    clips.hold(held);
    if (held) e.source.postMessage({ type: 'arcade:paused' }, e.origin);
  }
});
resize();

// ---------- settings & graphics quality ----------
const settings = Object.assign(
  { aim: 1, tilt: 1, invert: false, quality: 'auto' },
  store.json('ricochet.settings', {}),
);
function saveSettings() {
  store.set('ricochet.settings', JSON.stringify(settings));
}
// quality tiers: 2 = high, 1 = medium, 0 = low (also no shadows)
const AUTO_TIER_KEY = 'ricochet.autoTier.v2';
const savedAuto = store.get(AUTO_TIER_KEY);
let autoTier = ['0', '1'].includes(savedAuto) ? Number(savedAuto) : 2;
const TIER_NAMES = ['Low', 'Medium', 'High'];
function currentTier() {
  return settings.quality === 'auto' ? autoTier : Number(settings.quality);
}
function pixelRatioForTier(tier, qualityMode) {
  const dpr = Math.max(1, devicePixelRatio || 1);
  if (qualityMode === 'auto') {
    if (tier === 2) return Math.min(dpr, 2);
    if (tier === 1) return Math.min(dpr, 1.5);
    return Math.min(dpr, 1.25);
  }
  if (tier === 2) return Math.min(dpr, 2.5);
  if (tier === 1) return Math.min(dpr, 1.5);
  return 1;
}
function applyQuality() {
  const tier = currentTier();
  renderer.setPixelRatio(pixelRatioForTier(tier, settings.quality));
  if (G.world) setShadows(G.world, tier > 0);
  stale = true;
  resize();
}
// Auto quality: step down only after sustained real slowness while aiming (never on shader compile spikes).
const fps = { frames: 0, time: 0, settle: 3.5, slowWindows: 0 };
function watchFps(elapsed) {
  if (settings.quality !== 'auto' || G.state !== 'aim' || autoTier === 0 || document.hidden) {
    fps.frames = fps.time = 0;
    fps.slowWindows = 0;
    return;
  }
  if (elapsed <= 0 || elapsed > 0.25) return;
  if (fps.settle > 0) {
    fps.settle -= elapsed;
    return;
  }
  fps.frames++;
  fps.time += elapsed;
  if (fps.time < 4) return;
  const rate = fps.frames / fps.time;
  fps.frames = fps.time = 0;
  if (rate < 34) {
    fps.slowWindows++;
    if (fps.slowWindows >= 2) {
      fps.slowWindows = 0;
      autoTier--;
      store.set(AUTO_TIER_KEY, autoTier);
      applyQuality();
      fps.settle = 3;
    }
  } else {
    fps.slowWindows = 0;
  }
}

// ---------- aim preview (where the bullet goes, up to two bounces, and barrel blast radius) ----------
function ringMesh(color) {
  const m = new THREE.Mesh(
    new THREE.RingGeometry(0.7, 1, 28),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthTest: false, side: THREE.DoubleSide }),
  );
  m.renderOrder = 20;
  m.raycast = () => {};
  scene.add(m);
  return m;
}
function previewLine(opacity = 0.85) {
  const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
  geo.setAttribute('lineDistance', new THREE.Float32BufferAttribute([0, 1], 1)); // updated in place (setSeg)
  const l = new THREE.Line(
    geo,
    new THREE.LineDashedMaterial({
      color: '#7fe6ff',
      dashSize: 0.7,
      gapSize: 0.45,
      transparent: true,
      opacity,
      depthTest: false,
    }),
  );
  l.renderOrder = 20;
  l.frustumCulled = false;
  l.raycast = () => {};
  scene.add(l);
  return l;
}
const blastRingGeo = new THREE.RingGeometry(BLAST_RADIUS - 0.14, BLAST_RADIUS, 64);
blastRingGeo.rotateX(-Math.PI / 2);
const blastRing = new THREE.Mesh(
  blastRingGeo,
  new THREE.MeshBasicMaterial({
    color: '#ffb347',
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    side: THREE.DoubleSide,
  }),
);
blastRing.visible = false;
blastRing.renderOrder = 14;
blastRing.raycast = () => {};
scene.add(blastRing);
const preview = {
  ring1: ringMesh('#7fe6ff'),
  ring2: ringMesh('#7fe6ff'),
  ring3: ringMesh('#7fe6ff'),
  line: previewLine(0.9),
  line2: previewLine(0.6),
  blast: blastRing,
};
const previewHidden = [preview.ring1, preview.ring2, preview.ring3, preview.line, preview.line2, preview.blast];
function hidePreview() {
  for (const o of previewHidden) o.visible = false;
}

// red markers above robots so hidden ones can still be found
function makeArrowTex(fill, stroke) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = fill;
  g.strokeStyle = stroke;
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(10, 14);
  g.lineTo(54, 14);
  g.lineTo(32, 52);
  g.closePath();
  g.stroke();
  g.fill();
  return new THREE.CanvasTexture(c);
}
const markerTex = makeArrowTex('#ff3b4e', '#2a0006');
const blastMarkerTex = makeArrowTex('#ffb347', '#2b1400');
function makeMarker() {
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: markerTex, depthTest: false, transparent: true, sizeAttenuation: false }),
  );
  s.scale.set(0.028, 0.028, 1);
  s.renderOrder = 15;
  s.raycast = () => {};
  return s;
}

// Build a compact procedural sky/studio environment map for crisp reflections on visors, gunmetal, steel & bullet.
const pmrem = new THREE.PMREMGenerator(renderer);
const envs = {}; // one per time of day, kept
function setEnv(level) {
  const tex = (envs[level.time] ||= captureEnv(level));
  fx.setEnv(tex);
  setEnvMap(tex);
}
function captureEnv(level) {
  const theme = THEMES[level.time] || THEMES.day;
  const night = level.time === 'night';
  const envScene = new THREE.Scene();
  const disposables = [];
  const track = (obj) => {
    disposables.push(obj);
    return obj;
  };
  // Sky gradient dome matching the level's lighting mood
  const domeGeo = track(new THREE.SphereGeometry(24, 20, 12));
  const domeMat = track(
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        top: { value: new THREE.Color(theme.top) },
        horizon: { value: new THREE.Color(theme.horizon) },
        ground: { value: new THREE.Color(theme.ground) },
      },
      vertexShader:
        'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `
        uniform vec3 top; uniform vec3 horizon; uniform vec3 ground;
        varying vec3 vP;
        void main(){
          float y = vP.y;
          vec3 c = y >= 0.0
            ? mix(horizon, top, pow(clamp(y * 1.4, 0.0, 1.0), 0.7))
            : mix(horizon * 0.75, ground * 0.55, pow(clamp(-y * 1.8, 0.0, 1.0), 0.65));
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  envScene.add(new THREE.Mesh(domeGeo, domeMat));
  // Soft studio highlight cards for crisp specular streaks on visors and brushed metal
  const cardGeo = track(new THREE.PlaneGeometry(10, 6));
  const sunCardMat = track(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(theme.sun).multiplyScalar(night ? 1.8 : 2.6),
      side: THREE.DoubleSide,
    }),
  );
  const sunDir = new THREE.Vector3(...theme.sunDir).normalize();
  const sunCard = new THREE.Mesh(cardGeo, sunCardMat);
  sunCard.position.copy(sunDir).multiplyScalar(14);
  sunCard.lookAt(0, 0, 0);
  envScene.add(sunCard);
  const rimCardMat = track(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(night ? '#7eb2ff' : '#d8eeff').multiplyScalar(night ? 1.5 : 1.7),
      side: THREE.DoubleSide,
    }),
  );
  const rimCard = new THREE.Mesh(cardGeo, rimCardMat);
  rimCard.position.set(-sunDir.x * 13, 6, -sunDir.z * 13);
  rimCard.lookAt(0, 0, 0);
  envScene.add(rimCard);
  const rt = pmrem.fromScene(envScene, 0.035);
  for (const d of disposables) d.dispose();
  return rt.texture;
}

// ---------- game state ----------
const progress = store.json('ricochet.progress', {});
const G = {
  state: 'title',
  levelIndex: 0,
  level: null,
  world: null,
  bullets: 0,
  shots: 0,
  score: 0,
  kills: 0,
  cooldown: 0,
  zoomIdx: 0,
  aim: { yaw: 0, pitch: 0 },
  view: { yaw: 0, pitch: 0 },
  baseYaw: 0,
  recoil: 0,
  breath: 1,
  winded: false,
  time: 0,
  shot: null,
  cam: null,
  markers: [],
  lastClip: false,
  blastRobots: new Set(),
  gameTime: 0, // advances slower during bullet cam
  pending: [], // [{ t, fn }] things scheduled in game time (chain explosions)
  shake: 0,
};

function fovFor(zoom) {
  return (2 * Math.atan(Math.tan((FOV_WIDE * Math.PI) / 360) / zoom) * 180) / Math.PI;
}

function show(id, on = true) {
  $(id).classList.toggle('hidden', !on);
}

const SCREENS = ['title', 'levels', 'result', 'pause', 'settings'];
function setScreen(name) {
  for (const id of SCREENS) show(id, id === name);
  const playing = name === null;
  show('hud', playing);
  document.body.classList.toggle('playing', playing);
  // Enter or Space then works on the screen's main button. (Not at once after a level: you may still be firing with Space.)
  clearTimeout(setScreen.t);
  if (name) setScreen.t = setTimeout(() => focusMain(name), name === 'result' ? 900 : 0);
  else document.activeElement?.blur?.();
}
function focusMain(name) {
  const screen = $(name);
  if (screen.classList.contains('hidden') || screen.contains(document.activeElement)) return;
  const open = [...screen.querySelectorAll('.lvl:not(.locked)')];
  const main = open.pop() || screen.querySelector('button.big:not(.hidden)');
  main?.focus({ preventScroll: name !== 'levels' });
}

// Take one-shot animation classes off when they end. Otherwise they all play again whenever the HUD reappears.
document.addEventListener('animationend', (e) => {
  if (e.animationName === 'kick') document.body.classList.remove('kick');
  else e.target.classList?.remove('go', 'hit', 'eject');
});

// ---------- level flow ----------
function startLevel(i) {
  unlockAudio();
  if (G.world) {
    disposeLevel(G.world, scene);
  }
  dropShot();
  fx.clear();
  $('popup').classList.remove('go');
  for (const m of G.markers) {
    scene.remove(m);
    m.material.dispose();
  }
  clearResultTimers();
  G.levelIndex = i;
  G.level = LEVELS[i];
  G.world = buildLevel(G.level, scene, { mobile });
  fx.colliders = G.world.colliders;
  applyQuality();
  setEnv(G.level);
  fx.smokeTint = G.level.time === 'night' ? 0.4 : G.level.time === 'dusk' ? 0.8 : 1;
  fps.settle = 3.5;
  fps.slowWindows = 0;
  fps.frames = fps.time = 0;
  G.bullets = G.level.bullets;
  G.shots = 0;
  G.score = 0;
  clearTimeout(popup.t);
  G.kills = 0;
  G.cooldown = 0.4;
  G.zoomIdx = 0;
  G.breath = 1;
  G.winded = false;
  G.lastClip = false;
  G.blastRobots.clear();
  G.pending = [];
  G.gameTime = 0;
  G.shake = 0;
  const s = G.level.sniper;
  G.baseYaw = s.yaw || 0;
  G.aim.yaw = G.view.yaw = G.baseYaw;
  G.aim.pitch = G.view.pitch = s.pitch || -0.15;
  camera.position.set(...s.pos);
  G.markers = G.world.robots.map((r) => {
    const m = makeMarker();
    scene.add(m);
    r.marker = m;
    return m;
  });
  warmUp();
  G.state = 'aim';
  setScreen(null);
  show('camOverlay', false);
  $('lvlName').textContent = `${i + 1}. ${G.level.name}`;
  if (i === 0 && store.get('ricochet.tutorial') !== 'done') startTutorial();
  else {
    stopTutorial();
    showHint(G.level.hint);
  }
  updateHud();
  input.enabled = true;
  if (!input.touch) input.requestLock();
}

// Forget a shot in progress and its bullet cam (restarting, or leaving for the menu).
function dropShot() {
  if (G.cam) clips.stop();
  G.shot = G.cam = null;
  G.pending = [];
  fx.endBullet();
  show('camOverlay', false);
  document.body.classList.remove('cam', 'scoped');
  camera.up.set(0, 1, 0);
}

// Draw the new level once, with every effect and aiming aid in view, so all shaders and textures are ready before play.
function warmUp() {
  camera.rotation.set(G.view.pitch, G.view.yaw, 0);
  camera.fov = FOV_WIDE;
  camera.updateProjectionMatrix();
  for (const o of previewHidden) o.visible = true;
  fx.warmUp(camera, () => renderer.render(scene, camera));
  hidePreview();
}

function showHint(text) {
  const el = $('hint');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(showHint.t);
  showHint.t = setTimeout(() => el.classList.remove('on'), 7000);
}

function robotsLeft() {
  return G.world.robots.filter((r) => r.alive).length;
}

// restart a CSS animation class on an element
function replay(el, cls = 'go') {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

// The score counts up to its new value instead of jumping.
const scoreShown = { v: 0, from: 0, to: 0, t0: 0, raf: 0 };
function setScore(v, animate) {
  const el = $('score');
  cancelAnimationFrame(scoreShown.raf);
  if (!animate || calm.matches || v <= scoreShown.v) {
    scoreShown.v = scoreShown.to = v;
    el.classList.remove('bump');
    el.textContent = v.toLocaleString();
    return;
  }
  Object.assign(scoreShown, { from: scoreShown.v, to: v, t0: performance.now() });
  replay(el, 'bump');
  const step = (now) => {
    const k = Math.min(1, (now - scoreShown.t0) / 650);
    scoreShown.v = Math.round(scoreShown.from + (scoreShown.to - scoreShown.from) * (1 - (1 - k) ** 3));
    el.textContent = scoreShown.v.toLocaleString();
    if (k < 1) scoreShown.raf = requestAnimationFrame(step);
    else el.classList.remove('bump');
  };
  scoreShown.raf = requestAnimationFrame(step);
}

function updateHud() {
  // one pip per robot; a pip that just went down flashes
  const pips = $('robots');
  const robots = G.world.robots;
  if (pips.children.length !== robots.length) pips.replaceChildren(...robots.map(() => document.createElement('i')));
  robots.forEach((r, i) => {
    const pip = pips.children[i];
    if (!r.alive && !pip.classList.contains('down')) {
      pip.classList.add('down');
      replay(pip, 'hit');
    } else if (r.alive) pip.classList.remove('down', 'hit');
  });
  pips.setAttribute('aria-label', `${robotsLeft()} of ${robots.length} robots left`);
  if (scoreShown.to !== G.score || G.score === 0) setScore(G.score, G.score > scoreShown.v);
  const ammo = $('ammo');
  if (ammo.children.length !== G.level.bullets)
    ammo.replaceChildren(...Array.from({ length: G.level.bullets }, () => document.createElement('i')));
  [...ammo.children].forEach((b, i) => {
    b.classList.toggle('spent', i >= G.bullets);
    b.classList.toggle('last', G.bullets === 1 && i === 0);
    if (i < G.bullets) b.classList.remove('eject');
  });
  $('zoomBtn').textContent = ZOOMS[G.zoomIdx] === 1 ? 'ZOOM' : `${ZOOMS[G.zoomIdx]}×`;
  document.body.classList.toggle('scoped', ZOOMS[G.zoomIdx] > 1 && G.state === 'aim');
  $('tiltBtn').classList.toggle('on', input.gyroOn);
  document.body.classList.toggle('gyro', input.gyroOn);
  $('saveClipHud').classList.toggle('hidden', !G.lastClip || !clips.supported);
}

function setZoom(idx) {
  idx = (idx + ZOOMS.length) % ZOOMS.length;
  if (idx === G.zoomIdx) return;
  G.zoomIdx = idx;
  sfx.zoom();
  updateHud();
}

// ---------- shooting ----------
const tmpV = new THREE.Vector3();
const tmpD = new THREE.Vector3();

function swayOffset() {
  if (DEV && window.R && window.R.steady) return { yaw: 0, pitch: 0 };
  const zoom = ZOOMS[G.zoomIdx];
  let amp = zoom > 1 ? 0.0032 : 0.0018;
  if (input.gyroOn) amp *= 0.35; // real hands already shake
  const steady = input.breath && !G.winded;
  if (steady) amp *= 0.12;
  if (G.winded) amp *= 2.2;
  const t = G.time;
  return {
    yaw: amp * (Math.sin(t * 0.83) + 0.6 * Math.sin(t * 2.1 + 1.3) + 0.25 * Math.sin(t * 5.3)),
    pitch: amp * (Math.sin(t * 1.17 + 0.4) + 0.5 * Math.sin(t * 2.7) + 0.25 * Math.sin(t * 6.1 + 2)),
  };
}

function aimDirection(out) {
  camera.updateMatrixWorld();
  return camera.getWorldDirection(out);
}

function fire() {
  if (G.state !== 'aim' || G.shot || !robotsLeft()) return;
  if (G.cooldown > 0 || G.bullets <= 0) {
    sfx.dryFire();
    return;
  }
  G.bullets--;
  G.shots++;
  G.cooldown = COOLDOWN;
  const origin = camera.position.clone();
  const dir = aimDirection(new THREE.Vector3());
  const path = tracePath(origin, dir, G.world.colliders, G.world.robots);
  const predicted = predictKills(path);
  sfx.shot();
  const round = $('ammo').children[G.bullets];
  if (round) replay(round, 'eject');
  replay(document.body, 'kick');
  // the bullet cam shows its own muzzle blast; a scope shot gets the screen flash
  if (predicted.killed.size) startBulletCam(path, predicted);
  else {
    muzzleFlash();
    G.shot = { path, s: 0, ei: 0, kills: [] };
    fx.startTrail(false);
    G.recoil = 0.05;
    sfx.bolt();
  }
  updateHud();
}

// Which robots will this shot destroy, counting barrel explosions and chain reactions?
function predictKills(path) {
  const killed = new Set(path.events.filter((e) => e.type === 'robot').map((e) => e.robot));
  const barrelEvent = path.events.find((e) => e.type === 'barrel');
  const exploded = new Set();
  if (barrelEvent) {
    const queue = [barrelEvent.barrel];
    while (queue.length) {
      const b = queue.shift();
      if (exploded.has(b)) continue;
      exploded.add(b);
      for (const r of G.world.robots) if (r.alive && robotCenter(r).distanceTo(b.pos) < BLAST_RADIUS) killed.add(r);
      for (const o of G.world.barrels)
        if (o.alive && !exploded.has(o) && o.pos.distanceTo(b.pos) < CHAIN_RADIUS) queue.push(o);
    }
  }
  return { killed, barrelEvent, exploded };
}

function robotCenter(r) {
  return r.group.position.clone().add(tmpV.set(0, 1, 0));
}

function schedule(delay, fn) {
  G.pending.push({ t: G.gameTime + delay, fn });
}
function runPending(all = false) {
  for (let guard = 0; guard < 50 && G.pending.length; guard++) {
    const due = G.pending.filter((p) => all || p.t <= G.gameTime);
    if (!due.length) return;
    G.pending = G.pending.filter((p) => !due.includes(p));
    for (const p of due) p.fn();
  }
}

function explodeBarrel(b, shot, cause, rate) {
  if (!b.alive) return;
  b.alive = false;
  b.mesh.visible = false;
  const i = G.world.colliders.indexOf(b.mesh);
  if (i >= 0) G.world.colliders.splice(i, 1);
  const c = b.pos.clone();
  fx.fireball(c, 4.2);
  fx.sparks(c, up, 120, 11, '#ffb347');
  fx.smoke(c, 6);
  fx.flash(c);
  fx.chunks(c, b.mesh.material);
  sfx.explosion(rate);
  G.shake = Math.max(G.shake, 0.5);
  shot.barrels = (shot.barrels || 0) + 1;
  for (const r of G.world.robots) {
    if (!r.alive || robotCenter(r).distanceTo(c) >= BLAST_RADIUS) continue;
    r.blast(c, fx, scene);
    if (r.marker) r.marker.visible = false;
    shot.kills.push({ part: 'blast', robot: r, bounces: cause.bounces, s: cause.s });
    G.kills++;
  }
  alertNear(c, 14);
  for (const o of G.world.barrels) {
    if (o.alive && o.pos.distanceTo(c) < CHAIN_RADIUS) schedule(CHAIN_DELAY, () => explodeBarrel(o, shot, cause, rate));
  }
}

function shatterGlass(e, rate) {
  const m = e.mesh;
  if (m.userData.broken) return;
  m.userData.broken = true;
  m.visible = false;
  const i = G.world.colliders.indexOf(m);
  if (i >= 0) G.world.colliders.splice(i, 1);
  fx.shatter(m, e.point, e.dir);
  sfx.glass(rate);
  alertNear(e.point, 10);
}

function muzzleFlash() {
  replay($('flash'));
}

// Process path events up to distance s. `rate` slows sounds during bullet cam.
function runEvents(shot, s, rate) {
  const ev = shot.path.events;
  while (shot.ei < ev.length && ev[shot.ei].s <= s) {
    const e = ev[shot.ei++];
    if (e.type === 'bounce') {
      fx.sparks(e.point, e.normal, 35, 6, '#ffe2b0');
      fx.sparks(e.point, e.dir.clone().reflect(e.normal), 25, 9, '#fff4dc'); // streaks thrown along the ricochet
      fx.smoke(e.point, 2, {
        color: '#a7a9ad',
        size: 0.3,
        spread: 0.1,
        vel: e.normal.clone().multiplyScalar(1.5),
        alpha: 0.25,
        life: 0.9,
        drag: 2,
      });
      fx.mark(e.object, e.point, e.normal, e.dir, 'scrape');
      shot.bounces = (shot.bounces || 0) + 1;
      fx.pushTrail(e.point); // keep tracer crisp at the steel reflection vertex
      if (shot === G.shot) fx.ricochet();
      sfx.ricochet(rate, shot.bounces - 1);
      alertNear(e.point, 6);
    } else if (e.type === 'robot') {
      e.robot.destroy(e.part, e.dir, e.point, fx, scene);
      if (e.robot.marker) e.robot.marker.visible = false;
      shot.kills.push(e);
      G.kills++;
      sfx.robotHit(rate, e.part === 'head');
      alertNear(e.point, 12);
    } else if (e.type === 'glass') {
      shatterGlass(e, rate);
    } else if (e.type === 'barrel') {
      explodeBarrel(e.barrel, shot, e, rate);
    } else if (e.type === 'stop') {
      if (e.metal) {
        fx.sparks(e.point, e.normal, 30, 5, '#ffe2b0');
        fx.mark(e.object, e.point, e.normal, e.dir, 'dent');
        fx.smoke(e.point, 2, {
          color: '#a7a9ad',
          size: 0.3,
          spread: 0.1,
          vel: e.normal.clone().multiplyScalar(1.5),
          alpha: 0.25,
          life: 0.9,
          drag: 2,
        });
      } else {
        // concrete: a hole, chips and a puff of dust blown back out of it
        fx.mark(e.object, e.point, e.normal, e.dir, 'hole');
        fx.chips(e.point, e.normal, '#9d968b', 7);
        fx.sparks(e.point, e.normal, 8, 3, '#ffcf8a');
        fx.smoke(e.point, 5, {
          color: '#b9ae9b',
          size: 0.45,
          spread: 0.15,
          vel: e.normal.clone().multiplyScalar(3),
          alpha: 0.45,
          life: 1.3,
          drag: 2.5,
        });
      }
      sfx.thud(rate);
      alertNear(e.point, 8);
    }
  }
}

function alertNear(p, radius) {
  for (const r of G.world.robots) if (r.alive && r.group.position.distanceTo(p) < radius) r.setAlert();
}

// Score one shot, show the popup, then check for win / out of ammo.
function finishShot(shot) {
  const kills = shot.kills;
  if (kills.length) {
    const lines = [];
    let pts = 0;
    kills.forEach((k, i) => {
      let p = 100;
      if (k.part === 'head') {
        p += 100;
      }
      if (k.part === 'blast') {
        p += 150;
      }
      p += k.bounces * 150;
      if (i > 0) p += 200 * i;
      if (k.s > 75) p += 50;
      pts += p;
    });
    const heads = kills.filter((k) => k.part === 'head').length;
    const maxB = Math.max(...kills.map((k) => k.bounces));
    if (kills.length === 2) lines.push('DOUBLE KILL');
    if (kills.length >= 3) lines.push(`${kills.length}× MULTI KILL`);
    if (heads) lines.push(heads > 1 ? `${heads}× HEADSHOT` : 'HEADSHOT');
    if (shot.barrels > 1) lines.push('CHAIN REACTION');
    else if (kills.some((k) => k.part === 'blast')) lines.push('BOOM');
    if (maxB) lines.push(maxB === 1 ? 'BANK SHOT' : `${maxB}-BOUNCE BANK SHOT`);
    if (kills.some((k) => k.s > 75)) lines.push('LONG SHOT');
    if (!lines.length) lines.push('HIT');
    G.score += pts;
    scoreShown.to = G.score; // updateHud leaves the counter alone; popup() counts it up
    popup(lines, `+${pts}`);
    replay($('hitmark'));
  }
  updateHud();
  // Show the result after a beat, unless the player restarted or left for the menu in the meantime.
  const world = G.world;
  const later = (won, ms) =>
    setTimeout(() => {
      if (held) later(won, 300);
      else if (G.world === world && G.state !== 'menu' && G.state !== 'title') levelResult(won);
    }, ms);
  if (robotsLeft() === 0) later(true, 700);
  else if (G.bullets <= 0) later(false, 900);
}

function popup(lines, pts) {
  const el = $('popup');
  el.innerHTML =
    lines.map((l, i) => `<div style="--i:${i}">${l}</div>`).join('') + `<b style="--i:${lines.length}">${pts}</b>`;
  replay(el);
  // the score counts up as the points arrive at it
  const delay = calm.matches ? 0 : 1650 + lines.length * 120;
  clearTimeout(popup.t);
  popup.t = setTimeout(() => setScore(G.score, true), delay);
}

// ---------- bullet cam ----------
function startBulletCam(path, predicted) {
  G.state = 'cam';
  input.enabled = false;
  document.body.classList.remove('scoped');
  document.body.classList.add('cam');
  hidePreview();
  // the moments to slow down for: robot hits and the barrel the bullet sets off
  const hits = path.events.filter((e) => e.type === 'robot' || e.type === 'barrel');
  const last = hits[hits.length - 1];
  const D = last.s;
  const T = THREE.MathUtils.clamp(1.3 + D / 35, 1.8, 4.2);
  const finale = predicted.killed.size >= robotsLeft();
  G.cam = {
    path,
    hits,
    finale,
    s: 0,
    v: D / T,
    phase: 'fly',
    camDir: aimDirection(new THREE.Vector3()),
    roll: 0,
    t: 0,
    last,
    orbit: null,
  };
  G.shot = { path, s: 0, ei: 0, kills: [] };
  fx.startTrail(true);
  fx.muzzle(path.points[0], G.cam.camDir);
  camera.fov = 50;
  $('camInfo').classList.remove('go');
  show('camOverlay', true);
  $('camInfo').textContent = '';
  $('camSlow').textContent = '';
  G.lastClip = false;
  if (currentTier() > 0) clips.start(); // encoding video is too much for the slowest devices
  sfx.whoosh();
}

const up = new THREE.Vector3(0, 1, 0);
const camTarget = new THREE.Vector3();
const bulletPos = new THREE.Vector3();
const bulletDir = new THREE.Vector3();

function updateCam(dt) {
  const c = G.cam;
  // hit-stop: hold the frame for a moment when the bullet connects
  if (c.freeze > 0) {
    c.freeze -= dt;
    camShake(c, dt);
    return 0;
  }
  c.t += dt;
  let timeScale;
  if (c.phase === 'fly') {
    // slow right down just before each robot hit
    let factor = 1;
    for (const h of c.hits) {
      const d = h.s - c.s;
      if (d > -0.5 && d < 7)
        factor = Math.min(factor, THREE.MathUtils.lerp(0.18, 1, THREE.MathUtils.clamp((d - 0.5) / 6.5, 0, 1)));
    }
    if (c.t < 0.35) factor = Math.max(factor, 3 - c.t * 6); // quick launch out of the barrel
    const ds = c.v * factor * dt;
    c.s = Math.min(c.s + ds, c.last.s + 0.3);
    timeScale = (c.v * factor) / BULLET_SPEED;
    pointAt(c.path, c.s, bulletPos, bulletDir);
    fx.moveBullet(bulletPos, bulletDir, dt, camera.position);
    fx.pushTrail(bulletPos);
    const before = G.shot.ei;
    runEvents(G.shot, c.s, 0.45);
    for (let i = before; i < G.shot.ei; i++) {
      const e = c.path.events[i];
      if (e.type === 'robot' || e.type === 'barrel') {
        replay($('impact'));
        if (!calm.matches) {
          c.freeze = e.type === 'barrel' ? 0.06 : 0.09; // a beat of hit-stop
          c.shake = e.type === 'barrel' ? 0.9 : 0.55;
        }
      }
      if (e.type !== 'end') replay($('camInfo'));
      if (e.type === 'bounce')
        $('camInfo').textContent = `BOUNCE ${c.path.events.slice(0, i + 1).filter((x) => x.type === 'bounce').length}`;
      if (e.type === 'robot') $('camInfo').textContent = e.part === 'head' ? 'HEADSHOT' : 'HIT';
      if (e.type === 'barrel') $('camInfo').textContent = 'BOOM';
      if (e.type === 'glass') $('camInfo').textContent = 'GLASS';
    }
    // chase camera: behind and slightly above the bullet, swinging round at bounces
    c.camDir.lerp(bulletDir, 1 - Math.exp(-dt * 7)).normalize();
    c.roll += dt * 0.5;
    const side = new THREE.Vector3().crossVectors(c.camDir, up);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    else side.normalize();
    // three-quarter view from behind and to the side, so the bullet's profile shows
    camera.position
      .copy(bulletPos)
      .addScaledVector(c.camDir, -0.27)
      .addScaledVector(up, 0.04)
      .addScaledVector(side, 0.075);
    camTarget.copy(bulletPos).addScaledVector(c.camDir, 4);
    camera.up.set(Math.sin(c.roll) * 0.18, 1, 0).normalize();
    camera.lookAt(camTarget);
    camera.fov = THREE.MathUtils.lerp(camera.fov, 58, 1 - Math.exp(-dt * 6));
    if (c.s >= c.last.s + 0.3) {
      fx.endBullet();
      fx.trail.visible = true;
      const blast = c.last.type === 'barrel';
      const center = (blast ? c.last.barrel.pos.clone() : c.last.robot.group.position.clone()).add(
        new THREE.Vector3(0, blast ? 0.8 : 1.0, 0),
      );
      const from = camera.position.clone().sub(center);
      const start = camera.position.clone();
      const rMin = blast ? 7 : 4.2,
        rMax = blast ? 9 : 5.6;
      c.orbit = {
        center,
        start,
        look: camTarget.clone(),
        dist: 0,
        ang: Math.atan2(from.x, from.z),
        r: THREE.MathUtils.clamp(Math.hypot(from.x, from.z) + 3, rMin, rMax),
        t: 0,
        h: blast ? 1.6 : 0.7,
        dur: c.finale ? 4.2 : 2.6,
        sweep: c.finale ? 2.8 : 1.7,
        ts0: c.finale ? 0.025 : 0.05,
        ts1: c.finale ? 0.3 : 0.45,
      };
      if (c.finale) {
        const cur = $('camInfo').textContent;
        $('camInfo').textContent = cur === 'HEADSHOT' || cur === 'BOOM' ? `${cur} · FINAL KILL` : 'FINAL KILL';
      }
      c.phase = 'orbit';
    }
  } else {
    const o = c.orbit;
    o.t += dt;
    const k = Math.min(1, o.t / o.dur);
    timeScale = THREE.MathUtils.lerp(o.ts0, o.ts1, k * k);
    const ang = o.ang + k * o.sweep;
    const want = new THREE.Vector3(Math.sin(ang) * o.r, o.h + k * 1.2, Math.cos(ang) * o.r);
    // keep the camera out of walls
    ray.set(o.center, want.clone().normalize());
    ray.far = want.length();
    // (barrels and glass don't count as walls: the camera may pass them)
    const hit = ray
      .intersectObjects(G.world.colliders, false)
      .find((h) => h.object.userData.mat !== 'barrel' && h.object.userData.mat !== 'glass');
    const room = hit ? Math.max(0.8, Math.min(want.length(), hit.distance - 0.3)) : want.length();
    // move in at once when a wall is in the way, back out gently after it
    o.dist = !o.dist || room < o.dist ? room : o.dist + (room - o.dist) * (1 - Math.exp(-dt * 3));
    want.setLength(o.dist);
    // pull back from the bullet to the orbit instead of cutting to it
    const e = THREE.MathUtils.smootherstep(o.t, 0, calm.matches ? 0.01 : 0.5);
    camera.position
      .copy(o.center)
      .add(want)
      .lerp(o.start, 1 - e);
    camera.up.lerp(up, e).normalize();
    camera.lookAt(camTarget.copy(o.look).lerp(o.center, Math.min(1, e * 1.6)));
    camera.fov = THREE.MathUtils.lerp(camera.fov, 50, 1 - Math.exp(-dt * 3));
    fx.fadeTrail(dt);
    if (k >= 1) {
      endBulletCam();
      return timeScale;
    }
  }
  camShake(c, dt);
  camera.updateProjectionMatrix();
  const slow = `×${timeScale < 1 ? timeScale.toPrecision(2) : timeScale.toFixed(1)}`;
  if (slow !== c.slow) $('camSlow').textContent = c.slow = slow;
  return timeScale;
}

// a small, quickly fading camera shake after a hit in the bullet cam
function camShake(c, dt) {
  if (!c.shake) return;
  c.shake = Math.max(0, c.shake - dt * 2.5);
  const a = c.shake * c.shake * 0.03;
  camera.rotateX((Math.random() - 0.5) * a);
  camera.rotateY((Math.random() - 0.5) * a);
}

function skipCam() {
  if (!G.cam || G.cam.t < 0.35) return; // a double click fires, but doesn't throw the replay away
  runEvents(G.shot, Infinity, 1);
  endBulletCam();
}

function endBulletCam() {
  const shot = G.shot;
  const world = G.world;
  // run anything left on the path (e.g. the bullet's final impact) and any chain reaction still going
  runEvents(shot, Infinity, 1);
  runPending(true);
  G.cam = null;
  G.shot = null;
  fx.endBullet();
  fx.trail.visible = false;
  show('camOverlay', false);
  document.body.classList.remove('cam');
  clips.stop().then((c) => {
    if (G.world !== world) return;
    G.lastClip = !!c;
    updateHud();
  });
  camera.up.set(0, 1, 0);
  camera.position.set(...G.level.sniper.pos);
  camera.rotation.set(G.view.pitch, G.view.yaw, 0);
  camera.fov = fovFor(ZOOMS[G.zoomIdx]);
  camera.updateProjectionMatrix();
  G.cooldown = Math.min(G.cooldown, 0.3); // the bolt was worked during the replay
  G.state = 'aim';
  input.enabled = true;
  sfx.bolt();
  finishShot(shot);
}

// ---------- results ----------
function levelResult(won) {
  if (G.state === 'result') return;
  G.state = 'result';
  clearTimeout(popup.t);
  input.enabled = false;
  input.exitLock();
  document.body.classList.remove('scoped');
  const lvl = G.level;
  $('resTitle').textContent = won ? 'LEVEL CLEAR' : 'OUT OF AMMO';
  $('result').classList.toggle('won', won);
  let stars = 0;
  if (won) {
    const par = lvl.par || G.world.robots.length;
    stars = G.shots <= par ? 3 : G.shots <= par + 1 ? 2 : 1;
    const bonus = G.bullets * 150;
    G.score += bonus;
    $('resInfo').innerHTML =
      `${G.shots} shot${G.shots > 1 ? 's' : ''} for ${G.world.robots.length} robots · par ${par}` +
      (bonus ? `<br>Unused bullets +${bonus}` : '') +
      (G.levelIndex === LEVELS.length - 1 ? '<br><b>You cleared every level!</b> Go back for 3 stars.' : '');
    const prev = progress[lvl.id] || { stars: 0, score: 0 };
    progress[lvl.id] = { stars: Math.max(prev.stars, stars), score: Math.max(prev.score, G.score) };
    store.set('ricochet.progress', JSON.stringify(progress));
    sfx.win();
  } else {
    $('resInfo').textContent =
      `${robotsLeft()} robot${robotsLeft() > 1 ? 's' : ''} left. Look for metal to bank your shots.`;
    sfx.lose();
  }
  $('resStars').innerHTML = won
    ? [1, 2, 3].map((i) => `<span class="${i <= stars ? 'on' : ''}" style="--i:${i - 1}">★</span>`).join('')
    : '';
  $('resAmmo').innerHTML = won
    ? ''
    : Array.from({ length: G.level.bullets }, (_, i) => `<i style="--i:${i}"></i>`).join('');
  countResult(won ? G.score : null, stars);
  show('nextBtn', won && G.levelIndex < LEVELS.length - 1);
  // after a loss, Retry is the main button
  $('retryBtn').classList.toggle('big', !won);
  show('saveClipBtn', G.lastClip && clips.supported);
  setScreen('result');
}

// Win screen: each earned star lands with a tick, then the score counts up.
const resultStarTimers = [];
function clearResultTimers() {
  clearTimeout(countResult.t);
  cancelAnimationFrame(countResult.raf);
  while (resultStarTimers.length) clearTimeout(resultStarTimers.pop());
}
function countResult(score, stars) {
  const el = $('resScore');
  clearResultTimers();
  if (score == null) {
    el.textContent = '';
    return;
  }
  if (calm.matches) {
    el.textContent = score.toLocaleString();
    return;
  }
  el.textContent = '0';
  for (let i = 0; i < stars; i++)
    resultStarTimers.push(setTimeout(() => G.state === 'result' && sfx.click(), 600 + i * 280));
  countResult.t = setTimeout(
    () => {
      const t0 = performance.now();
      const step = (now) => {
        const k = Math.min(1, (now - t0) / 900);
        el.textContent = Math.round(score * (1 - (1 - k) ** 3)).toLocaleString();
        if (k < 1) countResult.raf = requestAnimationFrame(step);
      };
      countResult.raf = requestAnimationFrame(step);
    },
    600 + stars * 280,
  );
}

function renderLevels() {
  const list = $('levelList');
  list.innerHTML = '';
  LEVELS.forEach((l, i) => {
    const unlocked = i === 0 || progress[LEVELS[i - 1].id] || DEV;
    const p = progress[l.id];
    const b = document.createElement('button');
    b.className = 'lvl' + (unlocked ? '' : ' locked');
    const sky = THEMES[l.time] || THEMES.day;
    b.style.setProperty('--sky-top', sky.top);
    b.style.setProperty('--sky-horizon', sky.horizon);
    b.innerHTML =
      `<span class="num">${i + 1}</span><span class="nm">${l.name}</span><span class="sb">${l.sub}</span>` +
      `<span class="st">${[1, 2, 3].map((s) => `<i class="${p && p.stars >= s ? 'on' : ''}">★</i>`).join('')}</span>` +
      (p ? `<span class="best">Best ${p.score.toLocaleString()}</span>` : '');
    b.disabled = !unlocked;
    b.onclick = () => {
      sfx.click();
      startLevel(i);
    };
    list.appendChild(b);
  });
}

// Pausing works while aiming and in the bullet cam, and goes back to whichever it was.
function pause() {
  if (G.state !== 'aim' && G.state !== 'cam') return;
  G.pausedFrom = G.state;
  G.state = 'paused';
  input.enabled = false;
  input.breath = false;
  input.exitLock();
  clips.hold(true);
  setScreen('pause');
}

function resume() {
  unlockAudio();
  clips.hold(false);
  G.state = G.pausedFrom;
  setScreen(null);
  input.enabled = G.state === 'aim';
  updateHud();
  if (!input.touch) input.requestLock();
}

// ---------- main loop ----------
let lastT = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = (now - lastT) / 1000;
  const realDt = Math.min(0.05, elapsed);
  lastT = now;
  if (held) {
    input.take();
    if (stale) draw();
    return;
  }
  tick(realDt);
  if (!DEV) watchFps(elapsed);
}

function draw() {
  stale = false;
  renderer.render(scene, camera);
}

function tick(realDt) {
  const inp = input.take();
  for (const e of inp.events) {
    if (G.state === 'aim') {
      if (e === 'fire') fire();
      else if (e === 'zoom') setZoom(G.zoomIdx === 0 ? 1 : 0);
      else if (e === 'zoomIn') setZoom(Math.min(ZOOMS.length - 1, G.zoomIdx + 1));
      else if (e === 'zoomOut') setZoom(Math.max(0, G.zoomIdx - 1));
      else if (e === 'restart') startLevel(G.levelIndex);
      else if (e === 'dragmode') showHint('Drag to aim, click to fire.');
      else if (e === 'unlocked' || e === 'pause') pause();
    } else if (G.state === 'cam') {
      if (e === 'skip') skipCam();
      else if (e === 'unlocked' || e === 'pause') pause();
    } else if (G.state === 'paused' && e === 'pause') {
      if (!$('settings').classList.contains('hidden')) {
        sfx.click();
        setScreen(settingsFrom);
      } else {
        sfx.click();
        resume();
      }
    } else if (G.state === 'result' && e === 'restart') {
      sfx.click();
      startLevel(G.levelIndex);
    } else if (G.state === 'title' && e === 'pause' && $('title').classList.contains('hidden')) {
      sfx.click();
      setScreen('title');
    } else if (G.state === 'menu' && e === 'pause') $('levelsBack').click();
  }
  // nothing moves while paused, so the last picture stays up
  if (G.state === 'paused') {
    if (stale) draw();
    return;
  }

  let dt = realDt;
  if (G.state === 'cam') {
    dt = realDt * updateCam(realDt);
  } else if (G.state === 'aim') {
    updateAim(realDt, inp);
  }
  G.time += realDt;
  G.gameTime += dt;
  runPending();
  // Freeze moving plates and living robot positions during the bullet-cam fly phase
  // so the bullet visually strikes the exact point pre-traced by ballistics.js.
  const freezeWorld = G.state === 'cam' && G.cam && G.cam.phase === 'fly';
  G.world.update(dt, !freezeWorld);
  if (!freezeWorld) for (const r of G.world.robots) r.update(dt, G.time);
  fx.update(dt);
  updateMarkers();
  draw();
}

function updateAim(dt, inp) {
  const zoom = ZOOMS[G.zoomIdx];
  const fov = fovFor(zoom);
  const fovScale = fov / FOV_WIDE;
  const sens = settings.aim * fovScale;
  const inv = settings.invert ? -1 : 1;
  G.aim.yaw -= (inp.mouse.x * 0.0022 + inp.drag.x * 0.0042) * sens;
  G.aim.pitch -= (inp.mouse.y * 0.0022 + inp.drag.y * 0.0042) * sens * inv;
  const g = (zoom > 1 ? 0.55 : 1) * settings.tilt;
  G.aim.yaw += inp.gyro.x * g;
  G.aim.pitch += inp.gyro.y * g;
  G.aim.yaw = THREE.MathUtils.clamp(G.aim.yaw, G.baseYaw - YAW_RANGE, G.baseYaw + YAW_RANGE);
  G.aim.pitch = THREE.MathUtils.clamp(G.aim.pitch, PITCH_MIN, PITCH_MAX);
  // tilt aiming is smoothed (more so while holding breath); mouse is direct
  const smooth = input.gyroOn ? (input.breath ? 9 : 22) : 60;
  const k = 1 - Math.exp(-dt * smooth);
  G.view.yaw += (G.aim.yaw - G.view.yaw) * k;
  G.view.pitch += (G.aim.pitch - G.view.pitch) * k;

  // breath: holding steadies the scope for a few seconds
  if (input.breath && !G.winded) {
    G.breath -= dt / 4;
    if (G.breath <= 0) {
      G.breath = 0;
      G.winded = true;
    }
  } else {
    G.breath = Math.min(1, G.breath + dt / (G.winded ? 3 : 2));
    if (G.winded && G.breath >= 1) G.winded = false;
  }
  $('breath').style.setProperty('--b', G.breath);
  $('breath').classList.toggle('show', G.breath < 1 || input.breath);
  $('breath').classList.toggle('winded', G.winded);

  G.cooldown = Math.max(0, G.cooldown - dt);
  G.recoil *= Math.exp(-dt * 7);
  const sway = swayOffset();
  G.shake = Math.max(0, G.shake - dt);
  const sh = G.shake * G.shake * 0.02;
  camera.rotation.set(
    G.view.pitch + sway.pitch + G.recoil + (Math.random() - 0.5) * sh,
    G.view.yaw + sway.yaw + (Math.random() - 0.5) * sh,
    0,
  );
  camera.fov = THREE.MathUtils.lerp(camera.fov, fov, 1 - Math.exp(-dt * 14));
  camera.updateProjectionMatrix();
  document.body.classList.toggle('scoped', zoom > 1);
  $('clickAim').classList.toggle('on', input.needsClick);
  $('reticle').classList.toggle('cooling', G.cooldown > 0);

  // a missed shot flies at full speed, visible from the scope
  if (G.shot) {
    const sh = G.shot;
    sh.s += MISS_SPEED * dt;
    pointAt(sh.path, Math.min(sh.s, sh.path.length), bulletPos, bulletDir);
    fx.moveBullet(bulletPos, bulletDir, dt, null);
    fx.pushTrail(bulletPos);
    runEvents(sh, sh.s, 1);
    if (sh.s >= sh.path.length) fx.endBullet();
    if (sh.s >= sh.path.length && !G.pending.length) {
      G.shot = null;
      finishShot(sh);
    }
  } else {
    fx.fadeTrail(dt);
  }
  updatePreview(fov);
  updateTutorial(dt);
}

let rangeShown = '';
function setRange(text) {
  if (text !== rangeShown) $('range').textContent = rangeShown = text;
}

function updatePreview(fov) {
  const P = preview;
  G.blastRobots.clear();
  if (G.state !== 'aim' || G.shot) {
    hidePreview();
    return;
  }
  camera.updateMatrixWorld();
  const dir = aimDirection(tmpD);
  const path = tracePath(camera.position, dir, G.world.colliders, G.world.robots, 2);
  const ev = path.events.filter((e) => e.type !== 'glass'); // glass is see-through
  const first = ev[0];
  const tanH = Math.tan((fov * Math.PI) / 360);
  const colorFor = (e) =>
    e.type === 'robot' ? '#ff3b4e' : e.type === 'barrel' ? '#ffb347' : e.type === 'bounce' ? '#7fe6ff' : '#e9e2d6';
  const place = (ring, e) => {
    ring.visible = true;
    ring.position.copy(e.point);
    if (e.normal) ring.lookAt(tmpV.copy(e.point).add(e.normal));
    else ring.lookAt(camera.position);
    ring.scale.setScalar(camera.position.distanceTo(e.point) * tanH * 0.035);
    ring.material.color.set(colorFor(e));
  };
  const setSeg = (line, a, b, col) => {
    const { position, lineDistance } = line.geometry.attributes;
    position.setXYZ(0, a.x, a.y, a.z).setXYZ(1, b.x, b.y, b.z).needsUpdate = true;
    lineDistance.setX(1, a.distanceTo(b)).needsUpdate = true;
    line.material.color.set(col);
    line.visible = true;
  };

  // Detect lock across direct or banked legs (up to 2 bounces).
  const targetEv = ev.find((e) => e.type === 'robot' || e.type === 'barrel') || null;
  const barrelEv = targetEv && targetEv.type === 'barrel' ? targetEv : null;
  if (barrelEv) {
    const queue = [barrelEv.barrel];
    const seen = new Set();
    while (queue.length) {
      const b = queue.shift();
      if (seen.has(b)) continue;
      seen.add(b);
      for (const r of G.world.robots)
        if (r.alive && robotCenter(r).distanceTo(b.pos) < BLAST_RADIUS) G.blastRobots.add(r);
      for (const o of G.world.barrels)
        if (o.alive && !seen.has(o) && o.pos.distanceTo(b.pos) < CHAIN_RADIUS) queue.push(o);
    }
    P.blast.position.set(barrelEv.barrel.pos.x, Math.max(0.06, barrelEv.barrel.pos.y - 0.5), barrelEv.barrel.pos.z);
    P.blast.visible = true;
  } else {
    P.blast.visible = false;
  }

  const isRobotHit = (targetEv && targetEv.type === 'robot') || G.blastRobots.size > 0;
  const isBounce = !!first && first.type === 'bounce';
  const onTarget = !!targetEv;
  G.onTarget = isRobotHit;
  const ret = $('reticle');
  ret.classList.toggle('onTarget', onTarget);
  ret.classList.toggle('bank', isBounce && !onTarget);

  const rangeEl = $('range');
  rangeEl.classList.toggle('bounce', isBounce && !onTarget);
  rangeEl.classList.toggle('lock', isRobotHit);
  rangeEl.classList.toggle('blast', !!barrelEv && !isRobotHit);

  if (!first || first.type === 'end') {
    hidePreview();
    setRange('');
    return;
  }
  const dist = Math.round(first.s);
  const hitShield = first.type === 'bounce' && first.object && first.object.userData.shieldOf;
  place(P.ring1, first);

  if (first.type === 'bounce') {
    const second = ev[1];
    const third = second && second.type === 'bounce' ? ev[2] : null;
    const endCol = second ? colorFor(second) : '#7fe6ff';
    if (second) {
      setSeg(P.line, first.point, second.point, second.type === 'bounce' ? '#7fe6ff' : endCol);
      if (second.type !== 'end') place(P.ring2, second);
      else P.ring2.visible = false;
    } else {
      P.line.visible = false;
      P.ring2.visible = false;
    }
    if (third) {
      setSeg(P.line2, second.point, third.point, colorFor(third));
      if (third.type !== 'end') place(P.ring3, third);
      else P.ring3.visible = false;
    } else {
      P.line2.visible = false;
      P.ring3.visible = false;
    }
    const targetDist = targetEv ? Math.round(targetEv.s) : dist;
    const blastCount = G.blastRobots.size;
    const blastTag = blastCount ? `BLAST ×${blastCount}` : 'BLAST';
    if (third && third.type === 'robot') setRange(`${targetDist} m · 2× BANK LOCK`);
    else if (third && third.type === 'barrel') setRange(`${targetDist} m · 2× ${blastTag}`);
    else if (second && second.type === 'robot') setRange(`${targetDist} m · BANK LOCK`);
    else if (second && second.type === 'barrel') setRange(`${targetDist} m · BANK ${blastTag}`);
    else if (hitShield) setRange(`${dist} m · SHIELD`);
    else if (second && second.type === 'bounce') setRange(`${dist} m · 2× BOUNCE`);
    else setRange(`${dist} m · BOUNCE`);
  } else {
    P.line.visible = P.line2.visible = P.ring2.visible = P.ring3.visible = false;
    if (first.type === 'barrel') {
      setRange(G.blastRobots.size ? `${dist} m · BLAST ×${G.blastRobots.size}` : `${dist} m · BLAST`);
    } else if (first.type === 'robot') setRange(`${dist} m · ${first.part === 'head' ? 'HEAD' : 'LOCK'}`);
    else setRange(`${dist} m`);
  }
}

function updateMarkers() {
  const scoped = ZOOMS[G.zoomIdx] > 1;
  const pulse = 1 + Math.sin(performance.now() * 0.012) * 0.14;
  for (const r of G.world.robots) {
    if (!r.marker) continue;
    r.marker.visible = r.alive && G.state === 'aim';
    r.marker.position.copy(r.group.position).add(tmpV.set(0, 2.5 - r.crouch * 0.5, 0));
    const blasted = G.blastRobots.has(r);
    const wantTex = blasted ? blastMarkerTex : markerTex;
    r.marker.material.map = wantTex;
    if (blasted) {
      r.marker.material.opacity = 1;
      r.marker.scale.set(0.036 * pulse, 0.036 * pulse, 1);
    } else {
      r.marker.material.opacity = scoped ? (r.alert ? 0.65 : 0.35) : r.alert ? 1 : 0.9;
      const s = r.alert ? 0.031 * pulse : 0.028;
      r.marker.scale.set(s, s, 1);
    }
  }
}

// ---------- first-play tutorial (level 1) ----------
let tut = null;
const tiltAim = () => input.touch && input.gyroOn;
const TUTORIAL = [
  {
    text: () =>
      tiltAim()
        ? 'Move your phone to put the circle on a robot (red markers).'
        : input.touch
          ? 'Drag on the screen to put the circle on a robot (red markers).'
          : 'Move the mouse to put the circle on a robot (red markers).',
    done: (dt) => (G.onTarget ? (tut.t += dt) > 0.25 : false),
  },
  {
    text: () => (input.touch ? 'Tap ZOOM to look through the scope.' : 'Right-click (or press Z) to zoom in.'),
    done: () => G.zoomIdx > 0,
  },
  {
    text: () =>
      tiltAim()
        ? 'Put your thumb on the screen and keep holding: your aim steadies.'
        : input.touch
          ? 'Press and hold FIRE: your aim steadies.'
          : 'Hold Shift: your aim steadies.',
    done: (dt) => (input.breath ? (tut.t += dt) > 0.6 : false),
  },
  {
    text: () =>
      tiltAim()
        ? 'Put the circle on a robot, then let go to fire.'
        : input.touch
          ? 'Put the circle on a robot, then let go of FIRE to shoot.'
          : 'Put the circle on a robot and click to fire.',
    done: () => G.shots > 0,
  },
  {
    text: () =>
      'One robot hides behind the block. Aim at the angled blue plate: when the dashed line ends on the robot in red, fire!',
    done: () => !G.world.robots[3].alive,
  },
];

function startTutorial() {
  tut = { step: 0, t: 0, finished: 0, shown: '' };
  clearTimeout(showHint.t);
  $('hint').classList.remove('on');
  $('hint').textContent = '';
  show('coach', true);
  renderCoach();
}
function stopTutorial() {
  tut = null;
  show('coach', false);
}
function renderCoach() {
  const c = $('coach');
  const text = tut.step < TUTORIAL.length ? TUTORIAL[tut.step].text() : 'Nice! You know it all. Take out the rest.';
  if (text === tut.shown) return;
  tut.shown = text;
  c.classList.toggle('done', tut.step >= TUTORIAL.length);
  $('coachStep').textContent =
    tut.step < TUTORIAL.length ? `TUTORIAL ${tut.step + 1} / ${TUTORIAL.length}` : 'TUTORIAL';
  $('coachText').textContent = text;
}
function updateTutorial(dt) {
  if (!tut) return;
  if (tut.step >= TUTORIAL.length) {
    tut.finished += dt;
    if (tut.finished > 3) stopTutorial();
    return;
  }
  // the hidden-robot step is pointless once that robot is gone
  while (tut.step < TUTORIAL.length && TUTORIAL[tut.step].done(dt)) {
    tut.step++;
    tut.t = 0;
    sfx.click();
    if (tut.step === TUTORIAL.length - 1 && !G.world.robots[3].alive) tut.step++;
    if (tut.step >= TUTORIAL.length) store.set('ricochet.tutorial', 'done');
  }
  renderCoach();
}

// ---------- menus & buttons ----------
function enterGame() {
  unlockAudio();
  sfx.click();
  if (input.touch) {
    // ask for motion access first: iPhone only allows the prompt straight from a tap
    const gyro = store.get('ricochet.tilt') !== '0' ? input.enableGyro() : Promise.resolve(false);
    gyro.then(() => document.body.classList.toggle('gyro', input.gyroOn));
    // fullscreen + landscape lock where the browser allows it; never wait on these
    try {
      Promise.resolve(document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }))
        .then(() => screen.orientation?.lock?.('landscape'))
        .catch(() => {});
    } catch {
      /* ignore */
    }
    requestWakeLock();
  }
  renderLevels();
  setScreen('levels');
}

let wakeLock = null;
async function requestWakeLock() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
  } catch {
    /* ignore */
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wakeLock) requestWakeLock();
  if (document.visibilityState === 'hidden') pause();
  else {
    stale = true;
    if (!held) unlockAudio();
  }
});
// phones stop the sound for calls and app switches; the next touch or key brings it back
for (const type of ['pointerup', 'keydown']) addEventListener(type, () => !held && unlockAudio());

$('playBtn').onclick = enterGame;
$('levelsBack').onclick = () => {
  sfx.click();
  setScreen('title');
  startTitleSpin();
};
$('retryBtn').onclick = () => {
  sfx.click();
  startLevel(G.levelIndex);
};
$('nextBtn').onclick = () => {
  sfx.click();
  startLevel(G.levelIndex + 1);
};
$('resLevels').onclick = () => {
  sfx.click();
  clearResultTimers();
  renderLevels();
  setScreen('levels');
  G.state = 'menu';
  startTitleSpin();
};
$('resumeBtn').onclick = () => {
  sfx.click();
  resume();
};
$('pRestart').onclick = () => {
  sfx.click();
  startLevel(G.levelIndex);
};
$('pLevels').onclick = () => {
  sfx.click();
  renderLevels();
  setScreen('levels');
  G.state = 'menu';
  startTitleSpin();
};
$('saveClipBtn').onclick = () => clips.save();
$('saveClipHud').onclick = (e) => {
  e.stopPropagation();
  clips.save();
};
$('pauseBtn').onclick = (e) => {
  e.stopPropagation();
  pause();
};
$('zoomBtn').addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  if (G.state === 'aim') setZoom(G.zoomIdx + 1);
});
// FIRE button (when not tilt-aiming): hold to steady, release to shoot
const fireBtn = $('fireBtn');
fireBtn.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  input.breath = true;
  try {
    fireBtn.setPointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
});
fireBtn.addEventListener('pointerup', (e) => {
  e.stopPropagation();
  input.breath = false;
  if (G.state === 'aim') fire();
});
fireBtn.addEventListener('pointercancel', () => {
  input.breath = false;
});
// (a click, not pointerdown: iPhones only show the motion permission prompt for a finished tap)
$('tiltBtn').addEventListener('click', async (e) => {
  e.stopPropagation();
  if (input.gyroOn) {
    input.disableGyro();
    store.set('ricochet.tilt', '0');
    showHint('Tilt aiming off. Drag to aim, use FIRE to shoot.');
  } else if (await input.enableGyro()) {
    store.set('ricochet.tilt', '1');
    showHint('Tilt aiming on. Move your phone to aim; hold the screen to steady, let go to fire.');
  } else showHint('This device has no motion sensor, or access was denied.');
  updateHud();
});
const soundBtns = [$('soundBtn'), $('pSound')];
function syncSound() {
  for (const b of soundBtns) b.textContent = isMuted() ? 'Sound: off' : 'Sound: on';
}
for (const b of soundBtns)
  b.onclick = () => {
    setMuted(!isMuted());
    syncSound();
    unlockAudio();
    sfx.click();
  };
syncSound();
$('controlsHint').textContent = input.touch
  ? 'Move your phone to aim · hold the screen to steady · let go to fire'
  : 'Mouse to aim · click to fire · right-click or Z to zoom · hold Shift to steady';
$('camSkip').textContent = input.touch ? 'Tap to skip' : 'Space or click to skip';

// settings screen
let settingsFrom = 'title';
function openSettings(from) {
  settingsFrom = from;
  $('sAim').value = settings.aim;
  $('sTilt').value = settings.tilt;
  $('sInvert').checked = settings.invert;
  $('sVol').value = getVolume();
  $('sQuality').value = settings.quality;
  syncSettingLabels();
  setScreen('settings');
}
function syncSettingLabels() {
  $('vAim').textContent = `×${Number(settings.aim).toFixed(1)}`;
  $('vTilt').textContent = `×${Number(settings.tilt).toFixed(1)}`;
  $('vVol').textContent = `${Math.round(getVolume() * 100)}%`;
  $('qNote').textContent =
    settings.quality === 'auto' ? `Auto lowers quality if the game runs slowly. Now: ${TIER_NAMES[autoTier]}.` : '';
}
$('sAim').oninput = (e) => {
  settings.aim = Number(e.target.value);
  saveSettings();
  syncSettingLabels();
};
$('sTilt').oninput = (e) => {
  settings.tilt = Number(e.target.value);
  saveSettings();
  syncSettingLabels();
};
$('sInvert').onchange = (e) => {
  settings.invert = e.target.checked;
  saveSettings();
};
$('sVol').oninput = (e) => {
  unlockAudio();
  setVolume(Number(e.target.value));
  if (isMuted()) {
    setMuted(false);
    syncSound();
  }
  syncSettingLabels();
};
$('sVol').onchange = () => sfx.ricochet();
$('sQuality').onchange = (e) => {
  settings.quality = e.target.value;
  if (settings.quality === 'auto') {
    autoTier = 2;
    fps.slowWindows = 0;
    fps.settle = 3.5;
    store.set(AUTO_TIER_KEY, autoTier);
  }
  saveSettings();
  applyQuality();
  syncSettingLabels();
};
$('settingsBtn').onclick = () => {
  sfx.click();
  openSettings('title');
};
$('pSettings').onclick = () => {
  sfx.click();
  openSettings('pause');
};
$('settingsBack').onclick = () => {
  sfx.click();
  setScreen(settingsFrom);
};
$('tutorialBtn').onclick = () => {
  sfx.click();
  store.remove('ricochet.tutorial');
  startLevel(0);
};
$('coachSkip').onclick = (e) => {
  e.stopPropagation();
  store.set('ricochet.tutorial', 'done');
  stopTutorial();
};

// title-screen backdrop: show the first level slowly panning
G.world = buildLevel(LEVELS[0], scene, { mobile });
applyQuality();
setEnv(LEVELS[0]);
camera.position.set(...LEVELS[0].sniper.pos);
G.view.pitch = -0.12;
warmUp();
let spinning = false;
function titleSpin() {
  if (G.state !== 'title' && G.state !== 'menu') {
    spinning = false;
    return;
  }
  camera.rotation.set(-0.12, Math.sin(performance.now() / 6000) * 0.35, 0);
  requestAnimationFrame(titleSpin);
}
function startTitleSpin() {
  if (G.state !== 'title' && G.state !== 'menu') G.state = 'title';
  // the backdrop is the level as it was left: put the scope and aiming aids away
  dropShot();
  hidePreview();
  camera.fov = FOV_WIDE;
  camera.updateProjectionMatrix();
  if (G.level) camera.position.set(...G.level.sniper.pos);
  if (spinning) return;
  spinning = true;
  requestAnimationFrame(titleSpin);
}
G.state = 'title';
startTitleSpin();
setScreen('title');
requestAnimationFrame(frame);
window.gameReady = true; // see the script in index.html

// ---------- dev helpers (?dev) ----------
if (DEV) {
  window.R = {
    G,
    THREE,
    camera,
    scene,
    LEVELS,
    input,
    start: startLevel,
    aimAt(x, y, z) {
      const d = new THREE.Vector3(x, y, z).sub(camera.position);
      G.aim.yaw = G.view.yaw = Math.atan2(-d.x, -d.z);
      G.aim.pitch = G.view.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
    },
    fire,
    // advance the game by `sec` seconds in fixed steps (for testing while the page is in the background)
    step(sec, dt = 1 / 60) {
      for (let t = 0; t < sec; t += dt) tick(dt);
      return G.state;
    },
    trace: (o, d, b = MAX_BOUNCES) => tracePath(o, d, G.world.colliders, G.world.robots, b),
    // Aim points worth testing: every robot part, barrel, and a grid over every metal surface (shields too).
    aimPoints(step = 0.3) {
      const pts = [];
      for (const r of G.world.robots)
        if (r.alive) for (const m of r.meshes) pts.push(m.getWorldPosition(new THREE.Vector3()));
      for (const b of G.world.barrels) if (b.alive) pts.push(b.pos.clone());
      const box = new THREE.Box3();
      const metal = G.world.colliders.filter((c) => c.userData.mat === 'metal');
      for (const r of G.world.robots) if (r.alive && r.shield) metal.push(r.shield);
      for (const c of metal) {
        box.setFromObject(c);
        for (let x = box.min.x; x <= box.max.x; x += step)
          for (let y = box.min.y; y <= box.max.y; y += step)
            for (let z = box.min.z; z <= box.max.z; z += step) pts.push(new THREE.Vector3(x, y, z));
      }
      return pts;
    },
    // How each robot can be destroyed from here: fewest bounces, and whether only an explosion reaches it.
    solve(step = 0.3) {
      const robots = G.world.robots;
      const best = robots.map(() => ({ b: Infinity, how: '-' }));
      const o = camera.position.clone();
      for (const p of window.R.aimPoints(step)) {
        const path = tracePath(o, p.clone().sub(o).normalize(), G.world.colliders, robots, MAX_BOUNCES);
        const { killed, barrelEvent } = predictKills(path);
        for (const r of killed) {
          const i = robots.indexOf(r);
          const ev = path.events.find((e) => e.type === 'robot' && e.robot === r);
          const bn = ev ? ev.bounces : barrelEvent.bounces;
          const how = ev ? (ev.bounces ? 'bank' : 'direct') : 'blast';
          if (bn < best[i].b || (bn === best[i].b && how !== 'blast' && best[i].how === 'blast'))
            best[i] = { b: bn, how };
        }
      }
      return robots.map(
        (r, i) =>
          `${i}: (${r.def.p.join(',')})${r.def.shield ? ' shield' : ''}${r.def.cover ? ' runner' : ''} -> ${best[i].how}, ${best[i].b} bounces`,
      );
    },
    // A point to aim at that destroys robot `idx` using at least `minB` bounces (`how`: 'any' | 'blast').
    findShot(idx, minB = 0, how = 'any') {
      const target = G.world.robots[idx];
      const o = camera.position.clone();
      let found = null;
      for (const p of window.R.aimPoints(0.15)) {
        const path = tracePath(o, p.clone().sub(o).normalize(), G.world.colliders, G.world.robots, MAX_BOUNCES);
        const { killed, barrelEvent } = predictKills(path);
        if (!killed.has(target)) continue;
        const ev = path.events.find((e) => e.type === 'robot' && e.robot === target);
        if (how === 'blast' && ev) continue;
        const bn = ev ? ev.bounces : barrelEvent.bounces;
        if (bn < minB) continue;
        const score = (ev && ev.part === 'head' ? 1 : 0) + killed.size * 0.1;
        if (!found || score > found.score)
          found = { p: p.toArray(), part: ev ? ev.part : 'blast', bounces: bn, kills: killed.size, score };
      }
      return found;
    },
  };
  const lv = params.get('level');
  if (lv != null) startLevel(Number(lv));
}
