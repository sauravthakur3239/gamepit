// All sound is synthesized with Web Audio: your engine, the pack around you, wind, sirens, horns and every hit.
let ctx = null,
  master = null,
  noiseBuf = null,
  eng = null;
let muted = localStorage.getItem('throttlebrawl.muted') === '1';
let volume = Number(localStorage.getItem('throttlebrawl.volume') ?? 0.8);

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
    build();
  }
  if (ctx.state === 'suspended') ctx.resume();
}
export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  localStorage.setItem('throttlebrawl.muted', m ? '1' : '0');
  if (master) master.gain.value = m ? 0 : volume;
}
export const getVolume = () => volume;
export function setVolume(v) {
  volume = v;
  localStorage.setItem('throttlebrawl.volume', String(v));
  if (master && !muted) master.gain.value = v;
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
function osc(type, f, to) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = f;
  o.connect(to);
  o.start();
  return o;
}

function build() {
  const out = gain(0);
  const lp = filter('lowpass', 900, 1.5, out);
  const o1 = osc('sawtooth', 80, gain(0.45, lp));
  const o2 = osc('square', 40, gain(0.3, lp));
  const o3 = osc('sawtooth', 80, gain(0.25, lp));
  o3.detune.value = 25;
  // rough edge on the exhaust
  const rasp = gain(0);
  const rf = filter('bandpass', 1200, 2, rasp);
  noise().connect(rf);
  // the pack around you
  const packOut = gain(0);
  const plp = filter('lowpass', 1100, 1, packOut);
  const p1 = osc('sawtooth', 90, gain(0.5, plp));
  const p2 = osc('sawtooth', 97, gain(0.4, plp));
  const windOut = gain(0);
  noise().connect(filter('lowpass', 800, 0.5, windOut));
  const roadOut = gain(0);
  const roadF = filter('lowpass', 200, 0.7, roadOut);
  noise().connect(roadF);
  // two-tone siren
  const sirenOut = gain(0);
  const sf = filter('bandpass', 900, 1.5, sirenOut);
  const siren = osc('square', 700, sf);
  eng = { out, lp, o1, o2, o3, rasp, packOut, p1, p2, windOut, roadOut, roadF, sirenOut, siren, t: 0 };
}

const set = (param, v, tc = 0.05) => param.setTargetAtTime(v, ctx.currentTime, tc);

// s: { on, rpm, throttle, speed, offroad, packSpeed, packDist, copDist }
export function updateAudio(dt, s) {
  if (!ctx || !eng) return;
  eng.t += dt;
  const fire = (s.rpm / 60) * 2;
  set(eng.o1.frequency, fire);
  set(eng.o2.frequency, fire / 2);
  set(eng.o3.frequency, fire);
  set(eng.lp.frequency, 500 + s.rpm * 0.12 + s.throttle * 1400);
  set(eng.out.gain, s.on ? 0.05 + s.throttle * 0.07 : 0);
  set(eng.rasp.gain, s.on ? s.throttle * 0.025 : 0);
  const pk = s.packDist < 60 ? (1 - s.packDist / 60) * 0.05 : 0;
  set(eng.packOut.gain, pk);
  const pf = 60 + s.packSpeed * 5;
  set(eng.p1.frequency, pf);
  set(eng.p2.frequency, pf * 1.07);
  set(eng.windOut.gain, Math.min(0.16, (s.speed * s.speed) / 25000));
  set(eng.roadOut.gain, Math.min(0.2, s.speed / 120) * (s.offroad ? 1.8 : 0.35));
  set(eng.roadF.frequency, s.offroad ? 320 : 160);
  const sir = s.copDist < 220 ? (1 - s.copDist / 220) * 0.06 : 0;
  set(eng.sirenOut.gain, sir, 0.1);
  set(eng.siren.frequency, Math.floor(eng.t * 2) % 2 ? 960 : 720, 0.01);
}
export function silence() {
  if (!ctx || !eng) return;
  for (const g of [eng.out, eng.rasp, eng.packOut, eng.windOut, eng.roadOut, eng.sirenOut]) set(g.gain, 0, 0.05);
}

function burst(fType, f, q, vol, dur, at) {
  const n = noise(),
    fl = filter(fType, f, q),
    g = gain(0);
  n.connect(fl);
  fl.connect(g);
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.001, at + dur);
  n.stop(at + dur + 0.05);
}
function tone(f, dur, type, vol, at, f2) {
  const o = ctx.createOscillator(),
    g = gain(0);
  o.type = type;
  o.frequency.setValueAtTime(f, at);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, at + dur);
  o.connect(g);
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.start(at);
  o.stop(at + dur + 0.05);
}

// one-shot sounds; vol scales for things happening away from the player
export function sfx(name, vol = 1) {
  if (!ctx || muted || vol <= 0.01) return;
  const now = ctx.currentTime;
  switch (name) {
    case 'punch':
      burst('lowpass', 900, 1, 0.35 * vol, 0.12, now);
      tone(120, 0.12, 'sine', 0.3 * vol, now, 60);
      break;
    case 'kick':
      burst('lowpass', 600, 1, 0.4 * vol, 0.16, now);
      tone(90, 0.16, 'sine', 0.35 * vol, now, 45);
      break;
    case 'whack':
      burst('bandpass', 1600, 3, 0.35 * vol, 0.1, now);
      tone(220, 0.1, 'triangle', 0.25 * vol, now, 110);
      break;
    case 'chain':
      for (let i = 0; i < 5; i++) tone(2400 + Math.random() * 1800, 0.06, 'square', 0.04 * vol, now + i * 0.025);
      burst('highpass', 3000, 1, 0.2 * vol, 0.15, now);
      break;
    case 'whoosh':
      burst('bandpass', 700, 0.8, 0.12 * vol, 0.18, now);
      break;
    case 'crash':
      burst('lowpass', 1400, 0.6, 0.5 * vol, 0.7, now);
      burst('bandpass', 3000, 2, 0.15 * vol, 0.5, now + 0.05);
      tone(70, 0.35, 'sine', 0.4 * vol, now, 35);
      break;
    case 'thud':
      tone(80, 0.2, 'sine', 0.3 * vol, now, 40);
      burst('lowpass', 400, 1, 0.2 * vol, 0.2, now);
      break;
    case 'scrape':
      burst('bandpass', 2200, 4, 0.12 * vol, 0.25, now);
      break;
    case 'land':
      tone(60, 0.18, 'sine', 0.35 * vol, now, 40);
      burst('lowpass', 500, 1, 0.2 * vol, 0.15, now);
      break;
    case 'horn':
      for (const f of [330, 415]) tone(f, 0.55, 'sawtooth', 0.04 * vol, now);
      break;
    case 'beep':
      tone(660, 0.18, 'square', 0.07, now);
      break;
    case 'go':
      tone(1320, 0.5, 'square', 0.08, now);
      break;
    case 'nitro':
      burst('bandpass', 500, 0.7, 0.3, 0.9, now);
      tone(200, 0.9, 'sawtooth', 0.05, now, 900);
      break;
    case 'ko':
      [523, 392, 262].forEach((f, i) => tone(f, 0.14, 'square', 0.06, now + i * 0.07));
      break;
    case 'grab':
      [660, 990].forEach((f, i) => tone(f, 0.1, 'triangle', 0.08, now + i * 0.06));
      break;
    case 'cash':
      [880, 1109, 1319, 1760].forEach((f, i) => tone(f, 0.18, 'triangle', 0.08, now + i * 0.07));
      break;
    case 'bad':
      [330, 247, 196].forEach((f, i) => tone(f, 0.25, 'square', 0.06, now + i * 0.18));
      break;
    case 'click':
      tone(1200, 0.03, 'triangle', 0.06, now);
      break;
  }
}
