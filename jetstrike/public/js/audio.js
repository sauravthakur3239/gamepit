// Tiny procedural sound engine (no audio files needed).
import { load, save } from './store.js';
let ctx = null,
  master = null,
  noiseBuf = null;
const savedVol = +(load('js_vol') ?? 0.6);
export const audio = { volume: Number.isFinite(savedVol) ? Math.max(0, Math.min(1, savedVol)) : 0.6 };

export function initAudio() {
  if (ctx) {
    resumeAudio();
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = audio.volume;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.knee.value = 12;
  comp.ratio.value = 6;
  comp.attack.value = 0.003;
  comp.release.value = 0.15;
  master.connect(comp);
  comp.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2.0, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}
export function setVolume(v) {
  audio.volume = v;
  save('js_vol', v);
  if (master) master.gain.value = v;
}

function noise(vol, dur, freq, type = 'lowpass', q = 1, when = 0, pan = 0) {
  if (vol <= 0.0015) return;
  const t = ctx.currentTime + when;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  src.connect(f);
  f.connect(g);
  if (p) {
    p.pan.value = pan;
    g.connect(p);
    p.connect(master);
  } else g.connect(master);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.05);
}
function tone(vol, dur, f0, f1, type = 'square', when = 0, pan = 0) {
  if (vol <= 0.0015) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  o.connect(g);
  if (p) {
    p.pan.value = pan;
    g.connect(p);
    p.connect(master);
  } else g.connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

const SOUNDS = {
  pistol: (v, p) => {
    noise(0.5 * v, 0.12, 2400, 'bandpass', 0.8, 0, p);
    tone(0.15 * v, 0.08, 400, 90, 'square', 0, p);
  },
  smg: (v, p) => {
    noise(0.35 * v, 0.08, 3000, 'bandpass', 0.9, 0, p);
    tone(0.08 * v, 0.05, 300, 80, 'square', 0, p);
  },
  rifle: (v, p) => {
    noise(0.5 * v, 0.14, 1800, 'bandpass', 0.7, 0, p);
    tone(0.18 * v, 0.1, 220, 60, 'sawtooth', 0, p);
  },
  burst: (v, p) => {
    noise(0.45 * v, 0.09, 2300, 'bandpass', 0.9, 0, p);
    tone(0.16 * v, 0.06, 360, 110, 'triangle', 0, p);
  },
  minigun: (v, p) => {
    noise(0.4 * v, 0.07, 1350, 'bandpass', 0.75, 0, p);
    tone(0.14 * v, 0.055, 190, 58, 'sawtooth', 0, p);
  },
  shotgun: (v, p) => {
    noise(0.9 * v, 0.35, 900, 'lowpass', 0.6, 0, p);
    tone(0.3 * v, 0.2, 160, 40, 'sawtooth', 0, p);
    noise(0.2 * v, 0.06, 4000, 'highpass', 1, 0.35, p);
  },
  sniper: (v, p) => {
    noise(1.0 * v, 0.5, 1400, 'lowpass', 0.5, 0, p);
    tone(0.4 * v, 0.3, 900, 50, 'sawtooth', 0, p);
  },
  rail: (v, p) => {
    tone(0.3 * v, 0.5, 1800, 120, 'sawtooth', 0, p);
    tone(0.2 * v, 0.5, 2400, 300, 'sine', 0, p);
    noise(0.3 * v, 0.3, 5000, 'highpass', 1, 0, p);
  },
  rocket: (v, p) => {
    noise(0.7 * v, 0.52, 580, 'lowpass', 0.9, 0, p);
    tone(0.26 * v, 0.14, 115, 48, 'sine', 0, p);
    tone(0.15 * v, 0.42, 130, 380, 'sawtooth', 0.02, p);
  },
  dmr: (v, p) => {
    noise(0.75 * v, 0.3, 1600, 'lowpass', 0.6, 0, p);
    tone(0.28 * v, 0.18, 600, 70, 'sawtooth', 0, p);
  },
  lobber: (v, p) => {
    tone(0.35 * v, 0.12, 180, 70, 'sine', 0, p);
    noise(0.3 * v, 0.12, 500, 'lowpass', 1, 0, p);
  },
  plasma: (v, p) => {
    tone(0.16 * v, 0.12, 1400, 300, 'sawtooth', 0, p);
    tone(0.1 * v, 0.1, 700, 200, 'sine', 0, p);
  },
  plasmahit: (v, p) => {
    tone(0.2 * v, 0.2, 500, 80, 'sawtooth', 0, p);
    noise(0.25 * v, 0.15, 2500, 'bandpass', 1, 0, p);
  },
  disc: (v, p) => {
    tone(0.18 * v, 0.25, 1800, 900, 'triangle', 0, p);
    noise(0.15 * v, 0.1, 6000, 'highpass', 1, 0, p);
  },
  emp: (v, p) => {
    tone(0.35 * v, 0.6, 2200, 60, 'sawtooth', 0, p);
    tone(0.2 * v, 0.5, 70, 50, 'square', 0, p);
    noise(0.4 * v, 0.4, 3500, 'bandpass', 2, 0, p);
  },
  flame: (v, p) => {
    noise(0.12 * v, 0.12, 700, 'bandpass', 0.5, 0, p);
  },
  boom: (v, p) => {
    noise(1.4 * v, 1.0, 400, 'lowpass', 0.7, 0, p);
    tone(0.7 * v, 0.6, 120, 30, 'sine', 0, p);
  },
  hit: (v, p) => {
    tone(0.2 * v, 0.06, 900, 500, 'triangle', 0, p);
  },
  hitmark: (v) => {
    tone(0.18 * v, 0.05, 1600, 1400, 'square');
  },
  head: (v) => {
    tone(0.22 * v, 0.08, 2200, 2000, 'square');
    tone(0.15 * v, 0.1, 3000, 2800, 'square', 0.04);
  },
  hurt: (v) => {
    tone(0.3 * v, 0.15, 200, 90, 'sawtooth');
  },
  die: (v, p) => {
    tone(0.3 * v, 0.5, 400, 60, 'sawtooth', 0, p);
  },
  kill: (v) => {
    tone(0.2 * v, 0.1, 660, 660, 'square');
    tone(0.2 * v, 0.15, 990, 990, 'square', 0.08);
  },
  pickup: (v) => {
    tone(0.2 * v, 0.08, 500, 900, 'square');
    tone(0.2 * v, 0.1, 900, 1300, 'square', 0.06);
  },
  heal: (v) => {
    tone(0.2 * v, 0.2, 400, 1200, 'sine');
  },
  reload: (v) => {
    noise(0.25 * v, 0.05, 3000, 'bandpass', 2);
    noise(0.25 * v, 0.06, 2000, 'bandpass', 2, 0.18);
  },
  reloadDone: (v) => {
    noise(0.22 * v, 0.045, 3800, 'highpass', 1.4);
    tone(0.14 * v, 0.06, 620, 920, 'triangle', 0.02);
  },
  lowAmmo: (v) => {
    tone(0.1 * v, 0.025, 1500, 900, 'triangle');
  },
  swap: (v) => {
    noise(0.16 * v, 0.05, 1500, 'bandpass', 1.6);
    noise(0.2 * v, 0.035, 4200, 'highpass', 1.2, 0.07);
    tone(0.07 * v, 0.05, 340, 520, 'triangle', 0.07);
  },
  lead: (v) => {
    tone(0.13 * v, 0.1, 587, 587, 'triangle');
    tone(0.13 * v, 0.1, 740, 740, 'triangle', 0.08);
    tone(0.15 * v, 0.22, 880, 880, 'triangle', 0.16);
  },
  leadLost: (v) => {
    tone(0.14 * v, 0.12, 587, 587, 'triangle');
    tone(0.14 * v, 0.24, 440, 415, 'triangle', 0.1);
  },
  // the final-kill clip rolls, then time stretches
  replay: (v) => {
    noise(0.3 * v, 0.35, 900, 'bandpass', 0.8);
    tone(0.25 * v, 0.4, 70, 45, 'sine');
  },
  slowmo: (v) => {
    tone(0.3 * v, 0.9, 210, 38, 'sine');
    noise(0.14 * v, 0.8, 420, 'lowpass', 0.8);
  },
  win: (v) => {
    [523, 659, 784].forEach((f, i) => tone(0.14 * v, 0.16, f, f, 'triangle', i * 0.12));
    for (const f of [523, 784, 1047]) tone(0.1 * v, 0.9, f, f, 'triangle', 0.38);
    tone(0.2 * v, 0.7, 131, 128, 'sine', 0.38);
  },
  matchEnd: (v) => {
    tone(0.14 * v, 0.2, 392, 392, 'triangle');
    tone(0.12 * v, 0.7, 330, 326, 'triangle', 0.17);
    tone(0.16 * v, 0.7, 98, 96, 'sine', 0.17);
  },
  empty: (v) => {
    tone(0.15 * v, 0.03, 1200, 1200, 'square');
  },
  melee: (v, p) => {
    noise(0.3 * v, 0.15, 1200, 'bandpass', 1, 0, p);
  },
  throw: (v, p) => {
    noise(0.2 * v, 0.15, 800, 'bandpass', 1, 0, p);
  },
  bounce: (v, p) => {
    tone(0.12 * v, 0.05, 700, 400, 'triangle', 0, p);
  },
  spawn: (v) => {
    tone(0.15 * v, 0.25, 300, 900, 'sine');
  },
  beep: (v) => {
    tone(0.15 * v, 0.07, 880, 880, 'square');
  },
};

export function suspendAudio() {
  if (jetGain && ctx) {
    jetGain.gain.cancelScheduledValues(ctx.currentTime);
    jetGain.gain.setValueAtTime(0, ctx.currentTime);
    jetOn = false;
  }
  if (ctx && ctx.state === 'running') ctx.suspend();
}
// iOS can also leave the context 'interrupted' (a call, Siri, app switch): resume from anything but running
export function resumeAudio() {
  if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
}

const lastPlay = new Map();
// distance-attenuated play. dx/dy = offset from listener
export function play(name, dx = 0, dy = 0) {
  if (!ctx || ctx.state !== 'running' || !SOUNDS[name]) return;
  const now = performance.now();
  if ((dx !== 0 || dy !== 0) && now - (lastPlay.get(name) || 0) < 45) return;
  const d = Math.hypot(dx, dy);
  const v = Math.max(0, 1 - d / 1800);
  if (v <= 0.02) return;
  lastPlay.set(name, now);
  SOUNDS[name](v * v, Math.max(-0.8, Math.min(0.8, dx / 900)));
}

// continuous jetpack hiss
let jetNode = null,
  jetGain = null,
  jetOn = false;
export function setJet(on) {
  if (!ctx) return;
  if (!jetNode) {
    jetNode = ctx.createBufferSource();
    jetNode.buffer = noiseBuf;
    jetNode.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 500;
    f.Q.value = 0.6;
    jetGain = ctx.createGain();
    jetGain.gain.value = 0;
    jetNode.connect(f);
    f.connect(jetGain);
    jetGain.connect(master);
    jetNode.start();
  }
  on = !!on;
  if (on === jetOn) return; // scheduling only on changes keeps the automation list short
  jetOn = on;
  jetGain.gain.setTargetAtTime(on ? 0.16 : 0, ctx.currentTime, 0.04);
}
