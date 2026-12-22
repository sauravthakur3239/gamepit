// All sounds are synthesized with WebAudio: no audio files to download.
// `rate` < 1 lowers pitch and stretches sounds for slow motion.

import { store } from './store.js';

let ctx = null;
let master = null;
let recordDest = null;
let noiseBuf = null;
let muted = store.get('ricochet.muted') === '1';

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : volume;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp);
    comp.connect(ctx.destination);
    if (ctx.createMediaStreamDestination) {
      recordDest = ctx.createMediaStreamDestination();
      comp.connect(recordDest);
    }
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  // iOS also uses 'interrupted' (after a call, Siri or switching apps)
  if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
}

// Silence everything on the spot and pick it up again later (the arcade's menu is open over the game).
export function holdAudio(on) {
  if (on) ctx?.suspend().catch(() => {});
  else if (ctx) unlockAudio();
}

export function audioStream() {
  return recordDest ? recordDest.stream : null;
}

const storedVol = store.get('ricochet.volume');
const parsedVol = storedVol !== null && storedVol !== '' ? Number(storedVol) : 0.8;
let volume = Number.isFinite(parsedVol) ? Math.min(1, Math.max(0, parsedVol)) : 0.8;
export function getVolume() {
  return volume;
}
export function setVolume(v) {
  volume = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8;
  store.set('ricochet.volume', volume);
  if (master) master.gain.value = muted ? 0 : volume;
}

export function isMuted() {
  return muted;
}
export function setMuted(m) {
  muted = m;
  store.set('ricochet.muted', m ? '1' : '0');
  if (master) master.gain.value = m ? 0 : volume;
}

function env(gain, t, attack, decay, peak) {
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

function noise(t, dur, { type = 'lowpass', freq = 1000, freqEnd, q = 0.7, peak = 0.5, attack = 0.003 } = {}) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
  f.Q.value = q;
  const g = ctx.createGain();
  env(g, t, attack, dur, peak);
  src.connect(f);
  f.connect(g);
  g.connect(master);
  src.start(t, Math.random() * 1.5);
  src.stop(t + attack + dur + 0.05);
}

function tone(t, dur, { type = 'sine', freq = 440, freqEnd, peak = 0.3, attack = 0.002 } = {}) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
  const g = ctx.createGain();
  env(g, t, attack, dur, peak);
  o.connect(g);
  g.connect(master);
  o.start(t);
  o.stop(t + attack + dur + 0.05);
}

const ready = () => ctx && !muted;

export const sfx = {
  shot(rate = 1) {
    if (!ready()) return;
    const t = ctx.currentTime,
      s = 1 / rate;
    noise(t, 0.35 * s, { freq: 4000 * rate, freqEnd: 300, peak: 0.9 });
    tone(t, 0.3 * s, { freq: 120 * rate, freqEnd: 40, peak: 0.8 });
    noise(t + 0.05, 1.2 * s, { type: 'bandpass', freq: 500 * rate, freqEnd: 150, peak: 0.12, attack: 0.05 });
  },
  explosion(rate = 1) {
    if (!ready()) return;
    const t = ctx.currentTime,
      s = 1 / rate;
    noise(t, 1.6 * s, { freq: 1800 * rate, freqEnd: 60, peak: 1, attack: 0.005 });
    tone(t, 1.2 * s, { freq: 70 * rate, freqEnd: 22, peak: 0.9 });
    noise(t + 0.08 * s, 2.2 * s, { type: 'bandpass', freq: 400 * rate, freqEnd: 90, q: 0.8, peak: 0.35, attack: 0.1 });
  },
  glass(rate = 1) {
    if (!ready()) return;
    const t = ctx.currentTime,
      s = 1 / rate;
    noise(t, 0.25 * s, { type: 'highpass', freq: 3500 * rate, peak: 0.55 });
    for (let i = 0; i < 7; i++) {
      const f = (2500 + Math.random() * 3500) * rate;
      tone(t + Math.random() * 0.35 * s, 0.25 * s, { type: 'sine', freq: f, freqEnd: f * 0.9, peak: 0.05 });
    }
  },
  bolt() {
    if (!ready()) return;
    const t = ctx.currentTime + 0.35;
    noise(t, 0.05, { type: 'bandpass', freq: 2500, q: 4, peak: 0.25 });
    noise(t + 0.18, 0.06, { type: 'bandpass', freq: 1800, q: 4, peak: 0.25 });
  },
  ricochet(rate = 1, bounceIdx = 0) {
    if (!ready()) return;
    const t = ctx.currentTime,
      s = 1 / rate;
    // Consecutive bounces in one shot climb in pitch so multi-banks sing.
    const rise = 1 + Math.min(bounceIdx, 3) * 0.16;
    noise(t, 0.04 * s, { type: 'highpass', freq: 3000 * rate * rise, peak: 0.5 });
    const f = (2200 + Math.random() * 500) * rate * rise;
    tone(t, 0.45 * s, { type: 'triangle', freq: f, freqEnd: f * 0.35, peak: 0.26 });
    tone(t, 0.32 * s, { type: 'sine', freq: f * 1.5, freqEnd: f * 0.65, peak: 0.1 });
  },
  thud(rate = 1) {
    if (!ready()) return;
    const t = ctx.currentTime,
      s = 1 / rate;
    noise(t, 0.12 * s, { type: 'bandpass', freq: 700 * rate, q: 1.2, peak: 0.45 });
  },
  dryFire() {
    if (!ready()) return;
    const t = ctx.currentTime;
    noise(t, 0.025, { type: 'bandpass', freq: 3200, q: 5, peak: 0.14 });
  },
  robotHit(rate = 1, head = false) {
    if (!ready()) return;
    const t = ctx.currentTime,
      s = 1 / rate;
    for (const [f, p] of [
      [523, 0.18],
      [1187, 0.12],
      [1760, 0.08],
      [2410, 0.05],
    ]) {
      tone(t, (0.6 + Math.random() * 0.4) * s, { type: 'sine', freq: f * rate * (head ? 1.25 : 1), peak: p });
    }
    if (head) {
      // Crisp helmet-ping harmonic so headshots feel unmistakable.
      tone(t, 0.55 * s, { type: 'triangle', freq: 2960 * rate, freqEnd: 2640 * rate, peak: 0.18 });
      tone(t + 0.025 * s, 0.42 * s, { type: 'sine', freq: 3950 * rate, peak: 0.09 });
    }
    noise(t, 0.5 * s, { freq: 2500 * rate, freqEnd: 200, peak: 0.6 });
    tone(t, 0.7 * s, { freq: 90 * rate, freqEnd: 30, peak: 0.7 });
  },
  whoosh() {
    if (!ready()) return;
    const t = ctx.currentTime;
    noise(t, 1.4, { type: 'bandpass', freq: 1800, freqEnd: 180, q: 1.5, peak: 0.35, attack: 0.08 });
    tone(t, 2.2, { type: 'sawtooth', freq: 55, freqEnd: 38, peak: 0.06, attack: 0.3 });
  },
  click() {
    if (!ready()) return;
    tone(ctx.currentTime, 0.06, { type: 'square', freq: 900, freqEnd: 600, peak: 0.06 });
  },
  zoom() {
    if (!ready()) return;
    noise(ctx.currentTime, 0.08, { type: 'bandpass', freq: 1200, freqEnd: 3000, q: 3, peak: 0.12 });
  },
  win() {
    if (!ready()) return;
    const t = ctx.currentTime;
    [523, 659, 784, 1047].forEach((f, i) => tone(t + i * 0.11, 0.35, { type: 'triangle', freq: f, peak: 0.16 }));
  },
  lose() {
    if (!ready()) return;
    const t = ctx.currentTime;
    [392, 330, 262].forEach((f, i) => tone(t + i * 0.16, 0.4, { type: 'triangle', freq: f, peak: 0.14 }));
  },
};
