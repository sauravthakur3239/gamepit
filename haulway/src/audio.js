// All sound is synthesized: a diesel engine that follows rpm and load, turbo, wind, tyres,
// air brakes, horn, indicator clicks, reverse beeper and a few UI sounds.
import { store } from './store.js';

let ctx = null,
  master = null,
  muted = store.get('haulway.muted') === '1';
const storedVol = store.get('haulway.volume');
let volume = storedVol === null || storedVol === '' ? 0.8 : Number(storedVol);
if (!Number.isFinite(volume)) volume = 0.8;
volume = Math.min(1, Math.max(0, volume));
let eng = null;
let noiseBuf = null;

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : volume;
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    buildEngine();
  }
  // iOS also uses 'interrupted' (after a call, Siri or switching apps)
  if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
}
// Stop all sound at once (the tab is hidden, or the arcade's menu is open) and start it again.
export function holdAudio(on) {
  if (on) ctx?.suspend().catch(() => {});
  else if (ctx) unlockAudio();
}
export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  store.set('haulway.muted', m ? '1' : '0');
  if (master) master.gain.value = m ? 0 : volume;
}
export const getVolume = () => volume;
export function setVolume(v) {
  volume = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8;
  store.set('haulway.volume', volume);
  if (master && !muted) master.gain.value = volume;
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
  g.connect(to);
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

function buildEngine() {
  const out = gain(0);
  const lp = filter('lowpass', 400, 0.8, out);
  // firing pulses: two detuned saws and a square an octave down
  const o1 = ctx.createOscillator();
  o1.type = 'sawtooth';
  const o2 = ctx.createOscillator();
  o2.type = 'sawtooth';
  o2.detune.value = 18;
  const o3 = ctx.createOscillator();
  o3.type = 'square';
  const g1 = gain(0.5, lp),
    g2 = gain(0.35, lp),
    g3 = gain(0.35, lp);
  o1.connect(g1);
  o2.connect(g2);
  o3.connect(g3);
  o1.start();
  o2.start();
  o3.start();
  // load rumble
  const rumbleOut = gain(0);
  const rb = filter('bandpass', 120, 1.2, rumbleOut);
  noise().connect(rb);
  // turbo whistle
  const turboOut = gain(0);
  const t = ctx.createOscillator();
  t.type = 'sine';
  t.frequency.value = 2400;
  t.connect(turboOut);
  t.start();
  // wind
  const windOut = gain(0);
  const wf = filter('lowpass', 700, 0.5, windOut);
  noise().connect(wf);
  // tyre / gravel rumble
  const roadOut = gain(0);
  const rf = filter('lowpass', 160, 0.7, roadOut);
  noise().connect(rf);
  // scrape
  const scrapeOut = gain(0);
  const sf = filter('bandpass', 1800, 2, scrapeOut);
  noise().connect(sf);
  // horn
  const hornOut = gain(0);
  for (const f of [185, 233, 277]) {
    const h = ctx.createOscillator();
    h.type = 'sawtooth';
    h.frequency.value = f;
    const hf = filter('lowpass', 1400, 0.7, hornOut);
    h.connect(hf);
    h.start();
  }
  // jake / exhaust brake rumble (pulsed low tone + bark when engine-braking at speed)
  const jakeOut = gain(0);
  const jakeFilt = filter('bandpass', 155, 2.2, jakeOut);
  noise().connect(jakeFilt);
  const jakeOsc = ctx.createOscillator();
  jakeOsc.type = 'sawtooth';
  jakeOsc.frequency.value = 55;
  const jakeOscG = gain(0.35, jakeFilt);
  jakeOsc.connect(jakeOscG);
  jakeOsc.start();
  // reverse beeper
  const beepOut = gain(0);
  const bo = ctx.createOscillator();
  bo.type = 'square';
  bo.frequency.value = 1150;
  const bf = filter('lowpass', 2500, 0.7, beepOut);
  bo.connect(bf);
  bo.start();
  eng = {
    out,
    lp,
    o1,
    o2,
    o3,
    rumbleOut,
    rb,
    turboOut,
    t,
    windOut,
    roadOut,
    rf,
    scrapeOut,
    hornOut,
    jakeOut,
    jakeFilt,
    jakeOsc,
    beepOut,
    time: 0,
  };
}

const smooth = (param, v, tc = 0.05) => param.setTargetAtTime(v, ctx.currentTime, tc);

// state: { running, rpm, throttle, speed, offroad, scrape, horn, reversing, jake, inCab }
export function updateAudio(dt, s) {
  if (!ctx || !eng) return;
  eng.time += dt;
  const on = s.running ? 1 : 0;
  const fire = (s.rpm / 60) * 3; // six cylinders, four stroke
  smooth(eng.o1.frequency, fire);
  smooth(eng.o2.frequency, fire * 1.003);
  smooth(eng.o3.frequency, fire / 2);
  const load = 0.25 + s.throttle * 0.75;
  smooth(eng.lp.frequency, 180 + s.rpm * 0.18 + s.throttle * 520);
  const cab = s.inCab ? 0.75 : 1;
  smooth(eng.out.gain, on * (0.055 + load * 0.08) * cab);
  smooth(eng.rb.frequency, 70 + s.rpm * 0.06);
  smooth(eng.rumbleOut.gain, on * (0.04 + s.throttle * 0.12) * cab);
  smooth(eng.t.frequency, 1800 + s.rpm * 1.4);
  smooth(eng.turboOut.gain, ((on * Math.max(0, s.rpm - 1000)) / 1100) * s.throttle * 0.012);
  // diesel Jake-brake chug pulsed at engine firing sub-rate
  const jakeOn = on && s.jake ? 1 : 0;
  const jakePulse = 0.45 + 0.55 * (Math.sin(eng.time * (fire * 0.5 * Math.PI)) > 0 ? 1 : 0);
  smooth(eng.jakeFilt.frequency, 110 + s.rpm * 0.08);
  smooth(eng.jakeOsc.frequency, Math.max(30, fire * 0.65));
  smooth(
    eng.jakeOut.gain,
    jakeOn * jakePulse * Math.max(0, Math.min(1, (s.rpm - 900) / 800)) * 0.11 * (s.inCab ? 0.55 : 1),
    0.02,
  );
  const v = s.speed;
  smooth(eng.windOut.gain, Math.min(0.2, (v * v) / 5000) * (s.inCab ? 0.5 : 1));
  smooth(eng.roadOut.gain, Math.min(0.25, v / 90) * (s.offroad ? 1.6 : 0.4));
  smooth(eng.rf.frequency, s.offroad ? 260 : 140);
  smooth(eng.scrapeOut.gain, s.scrape * 0.18, 0.03);
  smooth(eng.hornOut.gain, s.horn ? 0.12 : 0, 0.02);
  const beep = s.reversing && Math.floor(eng.time * 2) % 2 === 0;
  smooth(eng.beepOut.gain, beep ? 0.035 * (s.inCab ? 0.7 : 1) : 0, 0.01);
}

// one-shot sounds
export function sfx(name, amount = 1) {
  if (!ctx || muted) return;
  const now = ctx.currentTime;
  if (name === 'airbrake') {
    const n = noise(),
      f = filter('highpass', 2500, 0.5),
      g = gain(0);
    n.connect(f);
    f.connect(g);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    n.stop(now + 0.8);
  } else if (name === 'crash') {
    const n = noise(),
      f = filter('lowpass', 600, 0.7),
      g = gain(0);
    n.connect(f);
    f.connect(g);
    g.gain.setValueAtTime(Math.min(0.6, 0.15 + amount * 0.05), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    n.stop(now + 0.7);
    tone(70, 0.3, 'sine', 0.3, now);
  } else if (name === 'tick') {
    tone(1800, 0.02, 'square', 0.04, now);
    tone(900, 0.02, 'square', 0.03, now + 0.01);
  } else if (name === 'tock') {
    tone(1300, 0.02, 'square', 0.03, now);
  } else if (name === 'click') {
    tone(1200, 0.03, 'triangle', 0.06, now);
  } else if (name === 'cash') {
    [880, 1109, 1319, 1760].forEach((f, i) => tone(f, 0.18, 'triangle', 0.08, now + i * 0.07));
  } else if (name === 'job') {
    [523, 659, 784].forEach((f, i) => tone(f, 0.15, 'triangle', 0.07, now + i * 0.08));
  } else if (name === 'fine') {
    [440, 330].forEach((f, i) => tone(f, 0.2, 'square', 0.05, now + i * 0.16));
  } else if (name === 'flash') {
    const n = noise(),
      f = filter('highpass', 4000, 0.5),
      g = gain(0);
    n.connect(f);
    f.connect(g);
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    n.stop(now + 0.2);
  } else if (name === 'shift') {
    const n = noise(),
      f = filter('bandpass', 1100, 2.5),
      g = gain(0);
    n.connect(f);
    f.connect(g);
    g.gain.setValueAtTime(0.055, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    n.stop(now + 0.22);
    tone(190, 0.06, 'triangle', 0.045, now);
  } else if (name === 'park') {
    const n = noise(),
      f = filter('highpass', 2200, 0.6),
      g = gain(0);
    n.connect(f);
    f.connect(g);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    n.stop(now + 0.36);
    tone(140, 0.07, 'square', 0.05, now);
  } else if (name === 'hitch') {
    tone(120, 0.12, 'square', 0.15, now);
    tone(90, 0.2, 'square', 0.12, now + 0.1);
  }
}
function tone(f, dur, type, vol, at) {
  const o = ctx.createOscillator(),
    g = gain(0);
  o.type = type;
  o.frequency.value = f;
  o.connect(g);
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.start(at);
  o.stop(at + dur + 0.05);
}
