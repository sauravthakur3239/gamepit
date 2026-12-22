// Synthesized WebAudio engine: per-bike exhaust, gear shifts, decel burble, skid/gravel, nitro, Doppler sirens & combat SFX.
import { clamp } from './sim/util.js';

let ctx = null;
let master = null;
let limiter = null;
let noiseBuf = null;
let eng = null;
let suspendTimer = null;
let idleSuspend = false;
let held = false; // everything off: the tab is hidden, or the arcade's menu is open
let activeVoices = 0;

const MAX_VOICES = 24;

function readBool(key) {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function readVol(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? clamp(n, 0, 1) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    /* ignore storage quota / privacy errors */
  }
}

let muted = readBool('throttlebrawl.muted');
let volume = readVol('throttlebrawl.volume', 0.8);

function cancelSuspend() {
  if (suspendTimer !== null) {
    clearTimeout(suspendTimer);
    suspendTimer = null;
  }
}

function ensureRunning() {
  cancelSuspend();
  // not just 'suspended': iPhones report 'interrupted' after a call or a switch to another app
  if (ctx && ctx.state !== 'running' && !muted && !held) {
    ctx.resume().catch(() => {});
  }
}

export function holdAudio(on) {
  held = on;
  if (on) ctx?.suspend().catch(() => {});
  else if (!idleSuspend) ensureRunning();
}

export function unlockAudio() {
  if (held) return;
  cancelSuspend();
  idleSuspend = false;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : volume;
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 12;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    master.connect(limiter);
    limiter.connect(ctx.destination);

    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    build();
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
}

export const isMuted = () => muted;

export function setMuted(m) {
  muted = !!m;
  writeStorage('throttlebrawl.muted', muted ? '1' : '0');
  if (master && ctx) {
    master.gain.setTargetAtTime(muted ? 0 : volume, ctx.currentTime, 0.02);
    if (muted) silence(true);
    else ensureRunning();
  }
}

export const getVolume = () => volume;

export function setVolume(v) {
  const n = Number(v);
  volume = Number.isFinite(n) ? clamp(n, 0, 1) : 0.8;
  writeStorage('throttlebrawl.volume', String(volume));
  if (master && ctx && !muted) {
    ensureRunning();
    master.gain.setTargetAtTime(volume, ctx.currentTime, 0.02);
  }
}

function makeDriveCurve(amount = 2.6) {
  const n = 256;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return curve;
}

function noise() {
  const n = ctx.createBufferSource();
  n.buffer = noiseBuf;
  n.loop = true;
  n.start(0, Math.random() * 1.5);
  return n;
}

function gain(v, to = master) {
  const g = ctx.createGain();
  g.gain.value = v;
  if (to) g.connect(to);
  return g;
}

function filter(type, f, q = 1, to) {
  const b = ctx.createBiquadFilter();
  b.type = type;
  b.frequency.value = f;
  b.Q.value = q;
  if (to) b.connect(to);
  return b;
}

function osc(type, f, to) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = f;
  o.connect(to);
  o.start();
  return o;
}

function panner(to = master) {
  if (typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.connect(to);
    return p;
  }
  return to;
}

function build() {
  const out = gain(0);
  const lp = filter('lowpass', 900, 1.4, out);
  const drive = ctx.createWaveShaper();
  drive.curve = makeDriveCurve(2.2);
  drive.oversample = 'none';
  drive.connect(lp);

  const g1 = gain(0.45, drive);
  const g2 = gain(0.32, drive);
  const g3 = gain(0.24, drive);
  const o1 = osc('sawtooth', 80, g1);
  const o2 = osc('square', 40, g2);
  const o3 = osc('sawtooth', 120, g3);
  o3.detune.value = 18;

  // rough exhaust rasp & decel burble
  const rasp = gain(0);
  const rf = filter('bandpass', 1050, 1.8, rasp);
  noise().connect(rf);

  // nearby pack bikes with stereo pan
  const packOut = gain(0);
  const packPan = panner(packOut);
  const plp = filter('lowpass', 1100, 1.0, packPan);
  const p1 = osc('sawtooth', 90, gain(0.5, plp));
  const p2 = osc('sawtooth', 97, gain(0.4, plp));

  // wind rush
  const windOut = gain(0);
  const windF = filter('lowpass', 750, 0.6, windOut);
  noise().connect(windF);

  // tarmac road rumble
  const roadOut = gain(0);
  const roadF = filter('lowpass', 160, 0.7, roadOut);
  noise().connect(roadF);

  // off-road dirt / gravel crunch
  const gravelOut = gain(0);
  const gravelF = filter('bandpass', 1150, 1.1, gravelOut);
  noise().connect(gravelF);

  // tire braking / cornering screech
  const skidOut = gain(0);
  const skidF = filter('bandpass', 1950, 5.0, skidOut);
  noise().connect(skidF);

  // sustained nitro burn
  const nitroOut = gain(0);
  const nitroF = filter('bandpass', 420, 0.85, nitroOut);
  noise().connect(nitroF);

  // police siren with stereo pan
  const sirenOut = gain(0);
  const sirenPan = panner(sirenOut);
  const sf = filter('bandpass', 950, 1.8, sirenPan);
  const siren = osc('sawtooth', 720, sf);

  eng = {
    out,
    lp,
    g1,
    g2,
    g3,
    o1,
    o2,
    o3,
    rasp,
    rf,
    packOut,
    packPan,
    p1,
    p2,
    windOut,
    windF,
    roadOut,
    roadF,
    gravelOut,
    gravelF,
    skidOut,
    skidF,
    nitroOut,
    nitroF,
    sirenOut,
    sirenPan,
    siren,
    t: 0,
    prevGear: 1,
    burbleCd: 0,
    cache: new Map(),
  };
}

function setParam(key, param, v, tc = 0.05, eps = 0.002) {
  if (!Number.isFinite(v)) return;
  const prev = eng.cache.get(key);
  if (prev !== undefined && Math.abs(v - prev) <= eps) return;
  eng.cache.set(key, v);
  param.setTargetAtTime(v, ctx.currentTime, tc);
}

const BIKE_TONE = {
  rat: { mul: 0.82, sub: 0.42, h3: 1.0, lpBase: 380, lpRpm: 0.09, rasp: 0.032 },
  sport: { mul: 1.15, sub: 0.24, h3: 1.5, lpBase: 540, lpRpm: 0.13, rasp: 0.024 },
  nitro: { mul: 1.32, sub: 0.26, h3: 1.5, lpBase: 620, lpRpm: 0.145, rasp: 0.028 },
};

// s: { on, rpm, gear, throttle, brake, speed, air, offroad, skid, nitro, rev, style,
//      packSpeed, packDist, packPan, copDist, copRelV, copPan }
export function updateAudio(dt, s) {
  if (!ctx || !eng) return;
  if (muted) return;
  idleSuspend = false;
  ensureRunning();
  eng.t += dt;

  const toneCfg = BIKE_TONE[s.style] || BIKE_TONE.sport;
  const revFactor = s.rev || 0;
  const thr = Math.max(s.throttle || 0, revFactor);
  const fire = Math.max(58, ((s.rpm || 1400) / 60) * 1.9 * toneCfg.mul);

  setParam('o1', eng.o1.frequency, fire, 0.04, 0.5);
  setParam('o2', eng.o2.frequency, fire * 0.5, 0.04, 0.3);
  setParam('o3', eng.o3.frequency, fire * toneCfg.h3, 0.04, 0.5);
  setParam('g2', eng.g2.gain, toneCfg.sub, 0.1, 0.01);
  setParam('lp', eng.lp.frequency, toneCfg.lpBase + (s.rpm || 1400) * toneCfg.lpRpm + thr * 1450, 0.05, 8);
  setParam('out', eng.out.gain, s.on ? 0.045 + thr * 0.072 : 0, 0.04, 0.002);

  // gear-shift exhaust pop
  const gear = s.gear || 1;
  if (s.on && gear > eng.prevGear && thr > 0.35 && (s.speed || 0) > 8) {
    sfx('shiftPop', 0.5);
  }
  eng.prevGear = s.on ? gear : 1;

  // exhaust rasp & off-throttle decel burble
  const decel = s.on && thr < 0.12 && (s.speed || 0) > 16 && !s.air;
  const burble = decel ? 0.016 + 0.012 * Math.sin(eng.t * 42) : 0;
  setParam('rasp', eng.rasp.gain, s.on ? thr * toneCfg.rasp + Math.max(0, burble) : 0, 0.03, 0.002);
  setParam('rf', eng.rf.frequency, decel ? 620 : 1120, 0.05, 15);
  if (decel) {
    eng.burbleCd -= dt;
    if (eng.burbleCd <= 0) {
      eng.burbleCd = 0.09 + Math.random() * 0.14;
      if (Math.random() < 0.65) sfx('burble', 0.25);
    }
  } else {
    eng.burbleCd = 0.05;
  }

  // nearby pack bikes
  const pk = s.packDist < 65 ? (1 - s.packDist / 65) * 0.055 : 0;
  setParam('packOut', eng.packOut.gain, pk, 0.06, 0.002);
  if (pk > 0.002) {
    const pf = 62 + (s.packSpeed || 0) * 4.8;
    setParam('p1', eng.p1.frequency, pf, 0.06, 0.8);
    setParam('p2', eng.p2.frequency, pf * 1.07, 0.06, 0.8);
    if (eng.packPan.pan) setParam('packPan', eng.packPan.pan, clamp(s.packPan || 0, -0.9, 0.9), 0.06, 0.03);
  }

  // wind (tightens into a slipstream whistle when drafting)
  const spd = s.speed || 0;
  const draft = clamp(s.draft || 0, 0, 1);
  setParam('windOut', eng.windOut.gain, Math.min(0.18, (spd * spd) / 24500 + draft * 0.045), 0.06, 0.002);
  setParam('windF', eng.windF.frequency, 520 + spd * 9 + draft * 480, 0.08, 15);

  // road & off-road gravel
  const onGround = s.on && !s.air;
  const off = s.offroad || 0;
  setParam('roadOut', eng.roadOut.gain, onGround ? Math.min(0.16, spd / 125) * (off ? 0.5 : 0.35) : 0, 0.05, 0.002);
  setParam(
    'gravelOut',
    eng.gravelOut.gain,
    onGround && off ? Math.min(0.14, (spd / 60) * (off > 1 ? 0.14 : 0.08)) : 0,
    0.04,
    0.002,
  );

  // tire braking / cornering screech
  const skidAmt =
    onGround && !off ? Math.max(s.skid || 0, (s.brake || 0) > 0.35 && spd > 12 ? (s.brake - 0.25) * 0.75 : 0) : 0;
  setParam('skidOut', eng.skidOut.gain, skidAmt > 0.2 ? Math.min(0.085, skidAmt * 0.08) : 0, 0.03, 0.002);

  // sustained nitro burn
  setParam('nitroOut', eng.nitroOut.gain, s.on && s.nitro ? 0.11 : 0, 0.04, 0.003);

  // police siren with Doppler + stereo pan
  const sir = s.copDist < 220 ? Math.pow(1 - s.copDist / 220, 1.3) * 0.065 : 0;
  setParam('sirenOut', eng.sirenOut.gain, sir, 0.08, 0.002);
  if (sir > 0.002) {
    const doppler = clamp(1 + (s.copRelV || 0) / 220, 0.78, 1.28);
    const wail = 760 + Math.sin(eng.t * 4.4) * 185;
    setParam('siren', eng.siren.frequency, wail * doppler, 0.025, 4);
    if (eng.sirenPan.pan) setParam('sirenPan', eng.sirenPan.pan, clamp(s.copPan || 0, -0.9, 0.9), 0.06, 0.03);
  }
}

export function silence(suspendAfter = false) {
  if (!ctx || !eng) return;
  const now = ctx.currentTime;
  const gates = [
    ['out', eng.out],
    ['rasp', eng.rasp],
    ['packOut', eng.packOut],
    ['windOut', eng.windOut],
    ['roadOut', eng.roadOut],
    ['gravelOut', eng.gravelOut],
    ['skidOut', eng.skidOut],
    ['nitroOut', eng.nitroOut],
    ['sirenOut', eng.sirenOut],
  ];
  for (const [k, g] of gates) {
    eng.cache.set(k, 0);
    g.gain.setTargetAtTime(0, now, 0.04);
  }
  if (suspendAfter) {
    idleSuspend = true;
    if (ctx.state === 'running' && activeVoices === 0) {
      cancelSuspend();
      suspendTimer = setTimeout(() => {
        suspendTimer = null;
        if (ctx && ctx.state === 'running' && idleSuspend && activeVoices === 0) ctx.suspend().catch(() => {});
      }, 180);
    }
  }
}

function outNode(pan) {
  if (Math.abs(pan) > 0.04 && typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(pan, -0.9, 0.9);
    p.connect(master);
    return p;
  }
  return master;
}

function attachCleanup(src, nodes) {
  activeVoices++;
  src.onended = () => {
    activeVoices = Math.max(0, activeVoices - 1);
    for (const n of nodes) {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    if (idleSuspend && activeVoices === 0 && ctx && ctx.state === 'running') {
      silence(true);
    }
  };
}

function burst(fType, f, q, vol, dur, at, pan = 0) {
  if (activeVoices >= MAX_VOICES) return;
  const n = ctx.createBufferSource();
  n.buffer = noiseBuf;
  n.loop = true;
  const fl = filter(fType, f, q);
  const out = outNode(pan);
  const g = gain(0, out);
  n.connect(fl);
  fl.connect(g);
  const peak = Math.max(0.001, vol);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(peak, at + Math.min(0.005, dur * 0.25));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  n.start(at, Math.random() * 1.5);
  n.stop(at + dur + 0.015);
  attachCleanup(n, out === master ? [n, fl, g] : [n, fl, g, out]);
}

function tone(f, dur, type, vol, at, f2, pan = 0) {
  if (activeVoices >= MAX_VOICES) return;
  const o = ctx.createOscillator();
  const out = outNode(pan);
  const g = gain(0, out);
  o.type = type;
  o.frequency.setValueAtTime(Math.max(20, f), at);
  if (f2) o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), at + dur);
  o.connect(g);
  const peak = Math.max(0.001, vol);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(peak, at + Math.min(0.005, dur * 0.25));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.start(at);
  o.stop(at + dur + 0.015);
  attachCleanup(o, out === master ? [o, g] : [o, g, out]);
}

// one-shot sounds; vol scales by distance, pan by lateral offset [-1..1]
export function sfx(name, vol = 1, pan = 0, pitch = 1) {
  if (!ctx || muted || held || vol <= 0.01) return;
  ensureRunning();
  const now = ctx.currentTime;
  const v = clamp(vol, 0, 1.2);
  const p = clamp(pan, -0.9, 0.9);
  switch (name) {
    case 'punch':
      burst('lowpass', 950, 1.0, 0.34 * v, 0.11, now, p);
      tone(135, 0.11, 'sine', 0.32 * v, now, 56, p);
      break;
    case 'kick':
      burst('lowpass', 620, 1.0, 0.42 * v, 0.16, now, p);
      tone(95, 0.16, 'sine', 0.36 * v, now, 42, p);
      break;
    case 'whack':
      burst('bandpass', 1550, 2.8, 0.36 * v, 0.11, now, p);
      tone(220, 0.1, 'triangle', 0.26 * v, now, 105, p);
      break;
    case 'pipe':
    case 'crowbar':
      burst('bandpass', 2200, 3.5, 0.28 * v, 0.12, now, p);
      tone(520 * pitch, 0.22, 'triangle', 0.22 * v, now, 340, p);
      tone(1180 * pitch, 0.19, 'sine', 0.12 * v, now, 880, p);
      break;
    case 'chain':
      for (let i = 0; i < 4; i++) {
        tone(2200 + Math.random() * 1700, 0.06, 'triangle', 0.06 * v, now + i * 0.024, 1500, p);
      }
      burst('highpass', 3000, 1.0, 0.22 * v, 0.14, now, p);
      break;
    case 'clash':
      burst('highpass', 2600, 1.5, 0.22 * v, 0.14, now, p);
      tone(1480, 0.24, 'triangle', 0.18 * v, now, 1180, p);
      tone(2240, 0.2, 'sine', 0.14 * v, now, 1890, p);
      break;
    case 'block':
      burst('lowpass', 720, 1.4, 0.26 * v, 0.1, now, p);
      tone(175, 0.09, 'triangle', 0.22 * v, now, 95, p);
      break;
    case 'whoosh':
      burst('bandpass', 760, 0.85, 0.14 * v, 0.16, now, p);
      break;
    case 'rub':
      burst('bandpass', 1900, 3.2, 0.14 * v, 0.14, now, p);
      break;
    case 'crash':
      burst('lowpass', 1500, 0.6, 0.52 * v, 0.72, now, p);
      burst('bandpass', 2900, 2.2, 0.18 * v, 0.55, now + 0.04, p);
      tone(76, 0.36, 'sine', 0.42 * v, now, 32, p);
      break;
    case 'thud':
      tone(82, 0.2, 'sine', 0.3 * v, now, 38, p);
      burst('lowpass', 420, 1.0, 0.2 * v, 0.2, now, p);
      break;
    case 'scrape':
      burst('bandpass', 2250, 4.0, 0.14 * v, 0.22, now, p);
      break;
    case 'land':
      tone(64, 0.18, 'sine', 0.34 * v, now, 38, p);
      burst('lowpass', 480, 1.0, 0.22 * v, 0.14, now, p);
      break;
    case 'propHit':
      burst('bandpass', 950, 1.4, 0.24 * v, 0.14, now, p);
      tone(190, 0.1, 'triangle', 0.16 * v, now, 80, p);
      break;
    case 'hazard':
      burst('bandpass', 1400, 1.6, 0.2 * v, 0.24, now, p);
      break;
    case 'horn': {
      const f1 = 330 * pitch;
      const f2 = 415 * pitch;
      tone(f1, 0.48, 'sawtooth', 0.045 * v, now, f1 * 0.84, p);
      tone(f2, 0.48, 'sawtooth', 0.042 * v, now, f2 * 0.84, p);
      break;
    }
    case 'beep':
      tone(587, 0.15, 'triangle', 0.11, now, 587);
      tone(880, 0.12, 'sine', 0.05, now);
      break;
    case 'go':
      tone(1175, 0.42, 'triangle', 0.13, now, 1175);
      tone(1760, 0.35, 'sine', 0.06, now);
      break;
    case 'nitro':
      burst('bandpass', 520, 0.75, 0.28, 0.75, now);
      tone(190, 0.75, 'sawtooth', 0.07, now, 780);
      break;
    case 'holeshot':
      burst('bandpass', 650, 0.9, 0.22, 0.45, now);
      tone(220, 0.36, 'triangle', 0.12, now, 660);
      break;
    case 'remount':
      tone(95, 0.16, 'sawtooth', 0.08, now, 185);
      burst('lowpass', 650, 1.2, 0.14, 0.12, now + 0.06);
      break;
    case 'shiftPop':
      burst('lowpass', 480, 1.2, 0.12 * v, 0.055, now);
      break;
    case 'burble':
      burst('lowpass', 340, 1.4, 0.08 * v, 0.06, now);
      break;
    case 'ko':
      [523, 392, 262].forEach((f, i) => tone(f, 0.14, 'triangle', 0.09, now + i * 0.065, 0, p));
      break;
    case 'copKo':
      [440, 554, 659, 880].forEach((f, i) => tone(f, 0.14, 'triangle', 0.09, now + i * 0.055, 0, p));
      break;
    case 'grab':
    case 'pickup':
      [620, 930, 1240].forEach((f, i) => tone(f, 0.09, 'triangle', 0.08, now + i * 0.045, 0, p));
      break;
    case 'cash':
      [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.18, 'triangle', 0.09, now + i * 0.065));
      break;
    case 'levelup':
      [523, 659, 784, 1046, 1319].forEach((f, i) => tone(f, 0.22, 'triangle', 0.1, now + i * 0.08));
      break;
    case 'bad':
      [330, 247, 185].forEach((f, i) => tone(f, 0.25, 'triangle', 0.09, now + i * 0.16));
      break;
    case 'click':
      tone(1100, 0.028, 'triangle', 0.06, now);
      break;
  }
}
