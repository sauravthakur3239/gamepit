// The last few seconds of a match, kept so the kill that ends it can be shown again in slow motion.
// Everything here comes from what this client already drew: nothing extra is sent over the network.
import { angleDiff } from '/shared/weapons-util.js';

const KEEP = 3, // s of play on the tape
  GAP = 1 / 30, // s between recorded frames
  LEAD = 1.9, // the clip starts this long before the kill...
  TAIL = 0.55; // ...and runs this long after it
const BODY = 'id x y vx vy aim jet jetA onGround phase w meleeT recoil reloading hp flash stun prot'.split(' ');
const PROJ = 'key type w nade x y vx vy life max stuck'.split(' ');

function copy(list, i, from, keys) {
  const to = list[i] || (list[i] = {});
  for (const k of keys) to[k] = from[k];
  return to;
}

export class Tape {
  constructor() {
    this.clear();
  }
  clear() {
    this.frames = [];
    this.fx = []; // effects and sounds to run again: { t, fn, args }
    this.last = -9;
  }
  wants(t) {
    return t - this.last >= GAP - 0.004;
  }
  // old frames are reused, so a long match doesn't keep making garbage
  record(t, bodies, projs) {
    this.last = t;
    let f = null;
    while (this.frames.length && this.frames[0].t < t - KEEP) f = this.frames.shift();
    while (this.fx.length && this.fx[0].t < t - KEEP) this.fx.shift();
    f ||= { t: 0, bodies: [], nb: 0, projs: [], np: 0 };
    f.t = t;
    f.nb = f.np = 0;
    for (const b of bodies) copy(f.bodies, f.nb++, b, BODY);
    for (const p of projs) copy(f.projs, f.np++, p, PROJ);
    this.frames.push(f);
  }
  // enough footage before `t` to be worth showing?
  covers(t) {
    return this.frames.length > 20 && t - this.frames[0].t > 1;
  }
}

export class Replay {
  // kill: { k, v, w, h, t } (killer, victim, weapon, headshot, time on the tape)
  constructor(tape, kill) {
    this.tape = tape;
    this.kill = kill;
    this.from = this.t = Math.max(kill.t - LEAD, tape.frames[0].t);
    this.to = Math.min(kill.t + TAIL, tape.last);
    this.age = 0; // real seconds on screen
    this.killed = false;
    this.fxI = tape.fx.findIndex((e) => e.t >= this.t);
    if (this.fxI < 0) this.fxI = tape.fx.length;
    this.bodies = [];
    this.projs = [];
    this.pos = { k: null, v: null }; // where the killer and the victim were last seen
    this.sample();
  }
  get done() {
    return this.t >= this.to;
  }
  get progress() {
    return Math.min(1, (this.t - this.from) / (this.to - this.from));
  }
  get slow() {
    return this.t > this.kill.t - 0.42 && this.t < this.kill.t + 0.25;
  }
  // advances the clip and returns how much match time went by
  step(dt) {
    this.age += dt;
    const d = dt * (this.slow ? 0.32 : this.t < this.kill.t ? 1 : 0.6);
    this.t += d;
    this.sample();
    return d;
  }
  // effects that became due since the last call
  due() {
    const out = [];
    while (this.fxI < this.tape.fx.length && this.tape.fx[this.fxI].t <= this.t) out.push(this.tape.fx[this.fxI++]);
    return out;
  }
  sample() {
    const fr = this.tape.frames;
    let i = 0;
    while (i < fr.length - 1 && fr[i + 1].t <= this.t) i++;
    const a = fr[i],
      b = fr[Math.min(i + 1, fr.length - 1)];
    const k = b === a ? 0 : Math.max(0, Math.min(1, (this.t - a.t) / (b.t - a.t)));
    let n = 0;
    for (let j = 0; j < a.nb; j++) {
      const p = a.bodies[j];
      let q = null;
      for (let m = 0; m < b.nb; m++) if (b.bodies[m].id === p.id) q = b.bodies[m];
      if (!q && k > 0.5) continue; // died between these two frames
      const o = copy(this.bodies, n++, p, BODY);
      if (q && Math.hypot(q.x - p.x, q.y - p.y) < 200) {
        o.x += (q.x - p.x) * k;
        o.y += (q.y - p.y) * k;
        o.aim += angleDiff(q.aim, p.aim) * k;
        o.phase += (q.phase - p.phase) * k;
      }
      if (o.id === this.kill.k) this.pos.k = { x: o.x, y: o.y };
      if (o.id === this.kill.v) this.pos.v = { x: o.x, y: o.y };
    }
    this.bodies.length = n;
    n = 0;
    const ahead = Math.min(GAP * 1.5, this.t - a.t);
    for (let j = 0; j < a.np; j++) {
      const o = copy(this.projs, n++, a.projs[j], PROJ);
      if (o.stuck) continue;
      o.x += o.vx * ahead;
      o.y += o.vy * ahead;
    }
    this.projs.length = n;
  }
}
