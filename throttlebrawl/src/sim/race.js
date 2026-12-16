// One race, as pure simulation (no drawing): rider physics, the AI pack, fist / boot / weapon combat,
// crashes and running back to the bike, the police, traffic, positions and standings.
//
// The same code runs in three places:
//   single player  everything simulated in the browser (authority, no remote racers)
//   race server    AI, police and all combat on the Durable Object; human riders are "remote":
//                  their motion comes from their own browser and is dead-reckoned between reports
//   online client  only your own rider is simulated; everyone else is remote (from server snapshots),
//                  and hits are decided by the server (no authority)
import {
  ROAD_HALF,
  SHOULDER,
  WEAPONS,
  PUNCH,
  KICK,
  NITRO_TIME,
  NITRO_BOOST,
  RIVALS,
  BIKES,
  LEVEL_INFO,
  FIELD,
} from './data.js';
import { TrafficSim } from './traffic.js';
import { clamp, damp, mulberry32 } from './util.js';

const G = 9.8;
export const CF = 0.34; // how hard a bend throws you outward
const RUN = 7.2; // on-foot speed back to the bike
const LANES = [-5.2, -2.4, 0.4, 2.9, 5.4];
const WEAPON_IDS = ['club', 'chain', 'pipe'];
export const HELMETS = ['#ff5a1f', '#34a7ff', '#5bd16a', '#ffd23f', '#e64bd6', '#f2f2f2', '#9b6bff', '#ff3b5c'];

// ---------- who is in the race: built once, sent to every client in an online race ----------
// humans: [{ id, name, bike }]; grudges: rival name -> 0..3 (single player career only)
export function makeRoster({ level, humans, seed, demo = false, grudges = {} }) {
  const rnd = mulberry32(seed);
  const info = LEVEL_INFO[level - 1];
  const slots = [];
  for (let row = 0; row < 5; row++) for (const x of [-3.2, 1.2, 5.2]) slots.push({ z: 40 - row * 7.5, x });
  // humans take the middle of the grid
  const order = [7, 6, 8, 4, 3, 5, 10, 9, 11, 1, 0, 2, 13, 12, 14];
  const humanSlots = order.slice(0, humans.length);
  const free = slots.map((_, i) => i).filter((i) => !humanSlots.includes(i));
  const racers = [];
  humans.forEach((h, i) => {
    const bike = BIKES[h.bike] || BIKES[0];
    racers.push({
      id: h.id,
      kind: 'human',
      name: h.name,
      bike: BIKES.indexOf(bike),
      top: bike.top,
      accel: bike.accel,
      handling: bike.handling,
      weight: bike.weight,
      armor: bike.armor,
      nitro: bike.nitro,
      maxHealth: 100,
      weapon: null,
      ...slots[humanSlots[i]],
      colors: { paint: bike.paint, jacket: '#1d1f24', helmet: h.helmet || HELMETS[i % HELMETS.length] },
    });
  });
  const pack = RIVALS.map((rv, i) => i).sort(() => rnd() - 0.5);
  const nAi = Math.max(0, FIELD - humans.length);
  for (let k = 0; k < nAi; k++) {
    const ri = pack[k % pack.length];
    const rv = RIVALS[ri];
    const grudge = grudges[rv.name] || 0;
    const tough = rv.tough * (0.9 + level * 0.06);
    const armed = rnd() < rv.weapon * (0.35 + level * 0.13);
    const slot = slots[free[k]];
    racers.push({
      id: 'a' + k,
      kind: 'ai',
      name: rv.name,
      rival: ri,
      top: info.par * (0.93 + rv.skill * 0.1) + rnd() * 0.8,
      accel: 8.5 + level * 0.8 + rv.skill,
      handling: 1.05,
      weight: 0.95 + (rv.tough - 1) * 0.5,
      armor: 120 + level * 10,
      maxHealth: Math.round(60 * tough),
      weapon: armed ? WEAPON_IDS[Math.floor(rnd() * 3)] : null,
      nitro: level >= 4 && rnd() < 0.4 ? 1 : 0,
      ...slot,
      colors: { paint: rv.paint, jacket: rv.jacket, helmet: rv.helmet },
      ai: {
        skill: rv.skill,
        aggr: Math.min(1, rv.aggr * (0.8 + level * 0.08) + grudge * 0.15),
        grudge,
        home: LANES[2 + Math.floor(rnd() * 3)],
        dmgMul: 0.7 + level * 0.08,
      },
    });
  }
  // police, parked along the route
  const fastest = Math.max(info.par, ...humans.map((h) => (BIKES[h.bike] || BIKES[0]).top));
  const cops = demo || !humans.length ? 0 : info.cops;
  return { level, seed, cops, racers, fastest };
}

class Racer {
  constructor(spec) {
    Object.assign(this, {
      z: 0,
      x: 0,
      v: 0,
      vx: 0,
      push: 0,
      yb: 0,
      vy: 0,
      air: false,
      airT: 0,
      lean: 0,
      state: 'ride',
      st: 0,
      dmg: 0,
      atk: null,
      cool: 0,
      nitroT: 0,
      finished: false,
      finishTime: 0,
      place: 0,
      hitT: 0,
      hitCool: 0,
      out: false,
      ko: 0,
      rz: 0,
      rx: 0,
      ry: 0,
      rrot: 0,
      bz: 0,
      bx: 0,
      bv: 0,
      bvx: 0,
      bfall: 0,
      bside: 1,
      ctl: { steer: 0, throttle: 0, brake: 0 },
    });
    Object.assign(this, spec);
    this.isHuman = spec.kind === 'human';
    this.isCop = spec.kind === 'cop';
    this.health = spec.maxHealth;
    if (this.ai) Object.assign(this.ai, { targetX: spec.x, think: 0, angry: null, angryT: 0, foe: null });
  }
  get progress() {
    return this.state === 'ride' ? this.z : this.bz;
  }
  get riding() {
    return this.state === 'ride';
  }
  get done() {
    return this.finished || this.out || this.state === 'busted' || this.state === 'wreck';
  }
}

export class RaceSim {
  // remote(spec) says whose motion comes from elsewhere; authority = this machine decides hits
  constructor(track, layout, roster, { authority = true, remote = () => false, localId = null, demo = false } = {}) {
    this.track = track;
    this.layout = layout;
    this.level = roster.level;
    this.authority = authority;
    this.demo = demo;
    this.time = 0;
    this.started = false;
    this.events = [];
    this.copNear = Infinity;
    const rnd = (this.rnd = mulberry32((roster.seed ^ 0x5bd1e995) >>> 0));
    const info = LEVEL_INFO[this.level - 1];

    this.racers = roster.racers.map((s) => new Racer(structuredClone(s)));
    for (let i = 0; i < roster.cops; i++) {
      const z = track.length * ((i + 0.7) / (roster.cops + 0.6)) + rnd() * 200;
      this.racers.push(
        new Racer({
          id: 'c' + i,
          kind: 'cop',
          name: 'Police',
          top: Math.max(roster.fastest * 1.05, info.par + 3),
          accel: 13,
          handling: 1.15,
          weight: 1.3,
          armor: 999,
          maxHealth: 90 + this.level * 10,
          weapon: 'baton',
          z,
          x: 8.4,
          colors: { paint: '#f2f2f2', jacket: '#1b2a4a', helmet: '#f2f2f2' },
          cop: { mode: 'wait', t: 0, target: null },
          ai: { skill: 1, aggr: 0.9, grudge: 0, home: 2.9, dmgMul: 1 },
        }),
      );
    }
    this.byId = new Map(this.racers.map((r) => [r.id, r]));
    for (const r of this.racers) {
      r.remote = remote(r);
      r.yb = track.heightAt(r.z);
    }
    this.humans = this.racers.filter((r) => r.isHuman);
    this.field = this.racers.filter((r) => !r.isCop);
    this.cops = this.racers.filter((r) => r.isCop);
    this.local = localId ? this.byId.get(localId) : null;
    this.traffic = new TrafficSim(track, (roster.seed * 31 + 7) >>> 0, info.traffic * track.def.traffic * 0.8);
    this.camTarget = this.local || this.racers[1 + Math.floor(rnd() * 6)] || this.racers[0];
    this.camT = 0;
    if (demo) this.started = true;
  }

  emit(type, data) {
    this.events.push({ type, ...data });
  }

  // ctls: { [racerId]: { steer, throttle, brake, attackL, attackR, kick, nitro } } for riders driven here
  step(dt, ctls = {}, advanceClock = true) {
    if (this.started && advanceClock) this.time += dt;
    this.traffic.update(this.time, dt);
    if (this.demo) this.demoFollow(dt);
    for (const h of this.humans) {
      if (h.remote || h.out) continue;
      const ctl = ctls[h.id];
      if (h.riding && !h.finished && ctl) {
        h.ctl.steer = ctl.steer;
        h.ctl.throttle = this.started ? ctl.throttle : 0;
        h.ctl.brake = ctl.brake;
        if (ctl.attackL) this.startAttack(h, -1, false);
        if (ctl.attackR) this.startAttack(h, 1, false);
        if (ctl.kick) this.startAttack(h, this.nearSide(h), true);
        if (ctl.nitro && h.nitro > 0 && h.nitroT <= 0 && this.started) {
          h.nitro--;
          h.nitroT = NITRO_TIME;
          this.emit('nitro', { r: h });
        }
      } else if (h.finished && h.riding) {
        h.ctl.steer = clamp((2.9 - h.x) * 0.3, -1, 1);
        h.ctl.throttle = 0;
        h.ctl.brake = h.v > 15 ? 0.25 : 0;
      }
    }

    for (const r of this.racers) {
      if (r.out) continue;
      if (r.hitCool > 0) r.hitCool -= dt;
      if (r.hitT > 0) r.hitT -= dt;
      if (r.remote) {
        this.deadReckon(r, dt);
        if (r.atk) this.updateAttack(r, dt);
        continue;
      }
      if (r.isCop) this.copThink(r, dt);
      else if (r.ai) this.aiThink(r, dt);
      if (!this.started && !r.isCop) {
        r.ctl.throttle = 0;
        r.v = 0;
      }
      if (r.riding) this.ride(r, dt);
      else this.onFoot(r, dt);
      if (r.atk) this.updateAttack(r, dt);
      if (r.cool > 0) r.cool -= dt;
      if (r.nitroT > 0) r.nitroT -= dt;
      if (!r.finished && !r.isCop && r.riding && r.z >= this.track.length) {
        r.finished = true;
        r.finishTime = this.time - (r.z - this.track.length) / Math.max(1, r.v);
        this.emit('finish', { r });
      }
    }
    this.collide();
    this.rank();
  }

  // remote riders keep moving between network updates
  deadReckon(r, dt) {
    if (r.riding) {
      r.z += r.v * dt;
      r.x += r.vx * dt;
      if (!r.air) r.yb = this.track.heightAt(r.z);
    } else if (r.state === 'fly' || r.state === 'slide') {
      r.rz += r.rvz * dt;
      r.rx += r.rvx * dt;
    }
    if (r.nitroT > 0) r.nitroT -= dt;
  }

  // attract mode: every so often cut to whoever is fighting or leading
  demoFollow(dt) {
    this.camT += dt;
    const t = this.camTarget;
    if (this.camT < 14 && !t.out && !t.finished) return;
    this.camT = 0;
    const c = this.field.filter((r) => !r.out && !r.finished && r.riding && r.z > 60);
    if (c.length) this.camTarget = c[Math.floor(this.rnd() * Math.min(5, c.length))];
  }

  nearestHuman(z) {
    let best = null,
      bd = Infinity;
    for (const h of this.humans) {
      if (h.done) continue;
      const d = Math.abs(h.progress - z);
      if (d < bd) {
        bd = d;
        best = h;
      }
    }
    return best;
  }

  // ---------- riding physics ----------
  ride(r, dt) {
    const t = this.track,
      c = t.curveAt(r.z),
      slope = t.slopeAt(r.z);
    const ax = Math.abs(r.x);
    const top =
      r.top * (r.nitroT > 0 ? NITRO_BOOST : 1) * (r.isHuman ? 1 - Math.max(0, r.dmg / r.armor - 0.5) * 0.15 : 1);
    let surfTop = top;
    if (ax > ROAD_HALF + 0.3) surfTop = top * 0.72;
    if (ax > SHOULDER) surfTop = 23;
    let a;
    if (r.ctl.throttle > 0) a = r.accel * r.ctl.throttle * Math.max(0, 1 - (r.v / top) ** 2) + (r.nitroT > 0 ? 7 : 0);
    else a = -1.2 - 0.00035 * r.v * r.v;
    a -= r.ctl.brake * 24;
    a -= slope * G * 0.55;
    if (r.v > surfTop) a -= (r.v - surfTop) * 1.6 + 2;
    if (r.air) a = -0.0003 * r.v * r.v;
    r.v = Math.max(0, r.v + a * dt);

    const sr = r.handling * (2.5 + 7.5 * Math.min(1, r.v / 22));
    if (!r.air) r.vx = damp(r.vx, r.ctl.steer * sr, 9, dt);
    const drift = -c * r.v * r.v * CF;
    r.x += (r.vx + (r.air ? 0 : drift) + r.push) * dt;
    r.push = damp(r.push, 0, 3.5, dt);
    r.z += r.v * dt;
    r.lean = damp(r.lean, clamp(c * r.v * r.v * 0.03 + (r.vx / sr) * 0.35 + r.push * 0.05, -0.8, 0.8), 8, dt);

    // vertical: follow the road until it drops away faster than gravity, then fly
    const roadY = t.heightAt(r.z);
    if (!r.air) {
      const ballistic = r.yb + r.vy * dt - 0.5 * G * dt * dt;
      if (ballistic > roadY + 0.03 && r.v > 20) {
        r.air = true;
        r.airT = 0;
        r.yb = ballistic;
        r.vy -= G * dt;
      } else {
        r.vy = (roadY - r.yb) / dt;
        r.yb = roadY;
      }
    } else {
      r.airT += dt;
      r.vy -= G * dt;
      r.yb += r.vy * dt;
      if (r.yb <= roadY) {
        const impact = -r.vy + slope * r.v;
        r.air = false;
        r.yb = roadY;
        r.vy = slope * r.v;
        if (r.airT > 0.25) this.emit('land', { r, impact });
        if (impact > 9) r.dmg += (impact - 9) * 1.5;
      }
    }

    // edges: walls, guardrail, and anything solid by the road
    const L = this.layout;
    const wall = r.x < 0 ? L.wallL : L.wallR;
    if (wall && ax > wall - 0.45) {
      if (r.v > 15) return this.crash(r, 'wall', -Math.sign(r.x) * 0.5);
      r.x = Math.sign(r.x) * (wall - 0.45);
      r.v *= 0.6;
      r.vx = 0;
    }
    if (ax > 40) r.x = Math.sign(r.x) * 40;
    if (ax > SHOULDER - 0.5 && L.hitSolid(r.z, r.x)) {
      if (r.v > 9) return this.crash(r, 'solid', -Math.sign(r.x) * 0.3);
      r.v = 0;
      r.z -= 0.3;
    }
  }

  // ---------- thrown off, lying, running back ----------
  crash(r, kind, side = 0, extra = 0) {
    if (!r.riding) return;
    const v = r.v + extra;
    r.state = 'fly';
    r.st = 0;
    r.rz = r.z;
    r.rx = r.x;
    r.ry = r.yb + 0.9;
    r.rvz = v * 0.55;
    r.rvx = r.vx * 0.3 + side * (2.5 + v * 0.05);
    r.rvy = 2.5 + Math.min(v, 60) * 0.06;
    r.rspin = (4 + v * 0.08) * (this.rnd() < 0.5 ? -1 : 1);
    r.rrot = 0;
    r.bz = r.z;
    r.bx = r.x;
    r.bv = v * 0.7;
    r.bvx = r.vx * 0.4 + side * 1.2;
    r.bfall = 0;
    r.bside = r.lean >= 0 ? 1 : -1;
    r.v = r.vx = r.push = 0;
    r.atk = null;
    r.nitroT = 0;
    r.air = false;
    const bikeHit = kind === 'car' ? 14 + extra * 0.4 : kind === 'ko' ? 5 : 8 + v * 0.25;
    r.dmg += bikeHit * (r.isHuman ? 1 : 0.6);
    this.emit('crash', { r, kind, speed: v });
    if (r.dmg >= r.armor && !r.isCop) {
      r.wrecked = true;
      this.emit('wrecked', { r });
    }
  }

  wallAt(x) {
    const w = x < 0 ? this.layout.wallL : this.layout.wallR;
    return w ? w - 0.6 : 18;
  }

  onFoot(r, dt) {
    const t = this.track;
    r.st += dt;
    // the bike slides to a stop and falls over
    r.bz += r.bv * dt;
    r.bv = Math.max(0, r.bv - 11 * dt);
    r.bx += r.bvx * dt;
    r.bvx = damp(r.bvx, 0, 3, dt);
    r.bfall = Math.min(1, r.bfall + dt * 4);
    const lim = (x) => clamp(x, -this.wallAt(-1), this.wallAt(1));
    r.bx = lim(r.bx);
    const ground = t.heightAt(r.rz);
    if (r.state === 'fly') {
      r.rvy -= G * dt;
      r.rz += r.rvz * dt;
      r.rx = lim(r.rx + r.rvx * dt);
      r.ry += r.rvy * dt;
      r.rrot += r.rspin * dt;
      if (r.ry <= ground + 0.25 && r.rvy < 0) {
        r.ry = ground + 0.25;
        r.state = 'slide';
        r.st = 0;
        this.emit('thud', { r });
      }
    } else if (r.state === 'slide') {
      const sp = Math.hypot(r.rvz, r.rvx);
      const k = sp > 0.01 ? Math.max(0, sp - 10 * dt) / sp : 0;
      r.rvz *= k;
      r.rvx *= k;
      r.rz += r.rvz * dt;
      r.rx = lim(r.rx + r.rvx * dt);
      r.ry = ground + 0.25;
      r.rrot += r.rspin * dt * Math.min(1, sp / 8);
      r.rspin *= Math.exp(-3 * dt);
      if (sp < 0.4 && r.st > 0.5) {
        r.state = 'lie';
        r.st = 0;
      }
    } else if (r.state === 'lie') {
      r.ry = ground + 0.25;
      const wait = r.isHuman ? 0.7 : 0.9 + (1 - (r.ai?.skill ?? 1)) * 1.5;
      if (r.st > wait) {
        r.state = r.wrecked ? 'wreck' : 'run';
        r.st = 0;
        if (r.wrecked && !r.isHuman) r.out = true;
      }
    } else if (r.state === 'run') {
      const dz = r.bz - r.rz,
        dx = r.bx - r.rx;
      const d = Math.hypot(dz, dx);
      const sp = RUN * (r.isHuman ? 1 : 0.85);
      if (d < 0.9 && r.bv < 1) {
        r.state = 'mount';
        r.st = 0;
      } else if (d > 0.01) {
        r.rz += (dz / d) * Math.min(d, sp * dt);
        r.rx += (dx / d) * Math.min(d, sp * dt);
        r.runDir = Math.atan2(dx, dz);
      }
      r.ry = t.heightAt(r.rz) + 0.85;
    } else if (r.state === 'mount') {
      r.ry = t.heightAt(r.rz) + 0.85;
      if (r.st > 0.45) {
        r.state = 'ride';
        r.z = r.bz;
        r.x = r.bx;
        r.v = 0;
        r.vx = 0;
        r.yb = t.heightAt(r.z);
        r.vy = 0;
        r.lean = 0;
        if (r.health <= 0) r.health = r.maxHealth;
        this.emit('remount', { r });
      }
    } else if (r.state === 'wreck' || r.state === 'busted') {
      r.ry = t.heightAt(r.rz) + 0.85;
    }
  }

  // ---------- AI ----------
  aiThink(r, dt) {
    const ai = r.ai,
      t = this.track;
    if (!r.riding) return;
    if (r.finished) {
      r.ctl.throttle = r.v < 22 ? 0.5 : 0;
      r.ctl.brake = r.v > 26 ? 0.3 : 0;
      r.ctl.steer = clamp((ai.home - r.x) * 0.5, -1, 1);
      return;
    }
    // speed: slow for bends it cannot hold, rubber band a little around the nearest human
    const mc = t.maxCurve(r.z, 35 + r.v * 1.3);
    const lat = 7 + ai.skill * 3.2;
    let vt = mc > 1e-4 ? Math.min(r.top, Math.sqrt(lat / (CF * mc))) : r.top;
    const h = this.demo ? null : this.nearestHuman(r.z);
    if (h) {
      const gap = r.z - h.progress;
      if (gap > 220) vt *= 0.94;
      else if (gap < -260) vt *= 1.07;
    }
    if (Math.abs(r.x) > ROAD_HALF) vt = Math.min(vt, 30);
    r.ctl.throttle = r.v < vt - 0.4 ? 1 : 0.15;
    r.ctl.brake = r.v > vt + 3 ? 0.6 : 0;
    if (r.nitro > 0 && r.nitroT <= 0 && mc < 0.002 && this.started && this.rnd() < dt * 0.05) {
      r.nitro--;
      r.nitroT = NITRO_TIME;
    }

    // pick a lane: avoid traffic and slower riders, maybe pick a fight
    ai.think -= dt;
    if (ai.angryT > 0) ai.angryT -= dt;
    if (ai.think <= 0) {
      ai.think = 0.2 + this.rnd() * 0.2;
      ai.targetX = this.chooseLane(r);
      const foe = this.pickFoe(r);
      if (foe && this.laneClear(r, foe.x)) {
        const side = foe.x > r.x ? 1 : -1;
        ai.targetX = foe.x - side * 1.15;
        ai.foe = foe;
      } else ai.foe = null;
    }
    // match a foe's speed so we stay alongside
    if (ai.foe && ai.foe.riding) {
      const dz = ai.foe.z - r.z;
      if (Math.abs(dz) < 12) {
        const want = ai.foe.v + clamp(dz * 1.2, -4, 4);
        r.ctl.throttle = r.v < want ? 1 : 0;
        r.ctl.brake = r.v > want + 2 ? 0.4 : 0;
      }
    }
    this.aiSteer(r);
    this.aiAttack(r, dt);
  }

  aiSteer(r) {
    const c = this.track.curveAt(r.z);
    const sr = r.handling * (2.5 + 7.5 * Math.min(1, r.v / 22));
    const drift = -c * r.v * r.v * CF;
    const want = clamp((r.ai.targetX - r.x) * 1.5, -sr, sr) - drift;
    r.ctl.steer = clamp(want / sr, -1, 1);
  }

  aiAttack(r, dt) {
    const ai = r.ai;
    if (r.atk || r.cool > 0 || r.air || !this.started || this.time < 3) return;
    let best = null,
      bs = 0;
    const reach = r.weapon ? WEAPONS[r.weapon].reach : PUNCH.reach;
    for (const o of this.racers) {
      if (o === r || !o.riding || o.out) continue;
      if (o.isCop && !r.isCop && o.cop.mode === 'wait') continue;
      const dz = o.z - r.z,
        dx = Math.abs(o.x - r.x);
      if (dz < -1.3 || dz > 1.5 || dx < 0.3 || dx > reach) continue;
      let w = 1;
      if (o.isHuman) w = o.hitCool > 0 ? 0 : 1.5 + ai.grudge * 0.5;
      if (o === ai.angry && ai.angryT > 0) w += 2;
      if (r.isCop) w = o === r.cop.target && o.hitCool <= 0 ? 4 : 0;
      if (w > bs) {
        bs = w;
        best = o;
      }
    }
    if (!best) return;
    if (this.rnd() < ai.aggr * bs * dt * 0.6) {
      const kick = !r.weapon && this.rnd() < 0.3;
      this.startAttack(r, best.x > r.x ? 1 : -1, kick);
    }
  }

  // who this rider wants to ride next to
  pickFoe(r) {
    const ai = r.ai;
    if (ai.angry && ai.angryT > 0 && ai.angry.riding && Math.abs(ai.angry.z - r.z) < 25) return ai.angry;
    for (const h of this.humans) {
      if (h.riding && !h.finished && Math.abs(h.z - r.z) < 18 && this.rnd() < ai.aggr * 0.7 + ai.grudge * 0.1) return h;
    }
    return null;
  }

  laneClear(r, x) {
    for (const c of this.traffic.cars) {
      const dz = c.z - r.z;
      if (dz > -8 && dz < 60 && Math.abs(c.x - x) < 2.2) return false;
    }
    return true;
  }

  chooseLane(r) {
    const ai = r.ai;
    const look = 35 + ai.skill * 70;
    let best = r.x,
      bestS = Infinity;
    const near = this.traffic.cars.filter((c) => c.z > r.z - 15 && c.z < r.z + 260);
    for (const x of [...LANES, r.x]) {
      let s = Math.abs(x - ai.home) * 0.06 + Math.abs(x - r.x) * 0.05 + (x < 0 ? 0.25 : 0);
      for (const c of near) {
        const dz = c.z - r.z;
        const closing = r.v - c.v;
        const horizon = look + Math.max(0, closing) * 1.2;
        if (dz < -c.len || dz > horizon) continue;
        if (Math.abs(c.x - x) < c.wid / 2 + 1.1) s += 12 * (1 - Math.max(0, dz) / horizon) + 1;
      }
      for (const o of this.racers) {
        if (o === r) continue;
        if (!o.riding) {
          if (o.bz > r.z && o.bz - r.z < 40 && Math.abs(o.bx - x) < 1.5) s += 4;
          continue;
        }
        const dz = o.z - r.z;
        if (dz > 2 && dz < 25 && o.v < r.v - 1 && Math.abs(o.x - x) < 1.2) s += 2;
      }
      if (s < bestS) {
        bestS = s;
        best = x;
      }
    }
    return best;
  }

  // ---------- police ----------
  copThink(r, dt) {
    const cop = r.cop;
    if (cop.mode === 'wait') {
      r.ctl.throttle = 0;
      r.ctl.brake = 1;
      r.ctl.steer = 0;
      if (!this.started) return;
      for (const h of this.humans) {
        if (h.done) continue;
        if (h.progress > r.z - 70 && h.progress < r.z + 40) {
          cop.mode = 'chase';
          cop.t = 0;
          cop.target = h;
          this.emit('cops', { r, o: h });
          break;
        }
      }
      return;
    }
    if (cop.mode === 'gone') {
      r.out = true;
      return;
    }
    if (!r.riding) return;
    cop.t += dt;
    // chase whoever is closest
    const p = this.nearestHuman(r.z);
    if (!p || r.z < p.progress - 450 || cop.t > 100) {
      cop.mode = 'gone';
      return;
    }
    cop.target = p;
    const down = !p.riding && !p.finished;
    if (down) {
      // pull over next to the rider and arrest
      const dz = p.rz - r.z;
      const want = clamp(dz * 0.7, 0, r.top);
      r.ctl.throttle = r.v < want ? 1 : 0;
      r.ctl.brake = r.v > want + 1 ? 1 : 0;
      r.ai.targetX = clamp(p.rx + (p.rx > 0 ? -1.4 : 1.4), -8, 8);
      if (
        Math.abs(dz) < 9 &&
        r.v < 14 &&
        p.state !== 'busted' &&
        p.state !== 'wreck' &&
        this.authority &&
        !p.bustSent
      ) {
        if (!p.remote) {
          p.state = 'busted';
          p.st = 0;
        }
        p.bustSent = true;
        this.emit('busted', { r, o: p });
      }
    } else {
      const dz = p.z - r.z;
      const want = dz > 3 ? r.top : p.v + clamp(dz * 1.5, -6, 6);
      r.ctl.throttle = r.v < want ? 1 : 0;
      r.ctl.brake = r.v > want + 3 ? 0.5 : 0;
      r.ai.targetX = Math.abs(dz) < 20 ? p.x + (p.x > 0 ? -1.15 : 1.15) : this.chooseLane(r);
    }
    this.aiSteer(r);
    this.aiAttack(r, dt);
  }

  // ---------- combat ----------
  nearSide(r) {
    let best = null,
      bd = 3;
    for (const o of this.racers) {
      if (o === r || !o.riding) continue;
      const d = Math.abs(o.z - r.z) + Math.abs(o.x - r.x) * 0.5;
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best ? (best.x > r.x ? 1 : -1) : 1;
  }

  startAttack(r, side, kick) {
    if (r.atk || r.cool > 0 || !r.riding || r.air) return false;
    const w = r.weapon && !kick ? WEAPONS[r.weapon] : null;
    const kind = kick ? 'kick' : w ? 'swing' : 'punch';
    const time = kick ? KICK.time : w ? w.time : PUNCH.time;
    r.atk = { side, kind, t: 0, time, at: time * (kind === 'kick' ? 0.4 : kind === 'swing' ? 0.5 : 0.42), done: false };
    this.emit('swing', { r, kind, side });
    return true;
  }

  updateAttack(r, dt) {
    const k = r.atk;
    k.t += dt;
    if (!k.done && k.t >= k.at) {
      k.done = true;
      if (this.authority) this.resolveHit(r);
    }
    if (k.t >= k.time) {
      r.atk = null;
      r.cool = r.isHuman ? 0.08 : 0.9 + this.rnd() * 0.9;
    }
  }

  resolveHit(r) {
    const k = r.atk;
    const w = k.kind === 'swing' ? WEAPONS[r.weapon] : null;
    // a little extra reach against riders whose position comes over the network
    const reach = (w ? w.reach : k.kind === 'kick' ? KICK.reach : PUNCH.reach) + (r.remote ? 0.3 : 0);
    let best = null,
      bs = Infinity;
    for (const o of this.racers) {
      if (o === r || !o.riding || o.out) continue;
      if (o.isCop && o.cop.mode === 'wait') continue;
      const slack = o.remote || r.remote ? 0.6 : 0;
      const dz = o.z - r.z;
      if (dz < -1.6 - slack || dz > 1.8 + slack) continue;
      const dx = (o.x - r.x) * k.side;
      if (dx < 0.2 || dx > reach) continue;
      const s = Math.abs(dz) + dx * 0.4;
      if (s < bs) {
        bs = s;
        best = o;
      }
    }
    if (!best) {
      this.emit('miss', { r, kind: k.kind });
      return;
    }
    const o = best;
    // punch someone mid wind-up and the weapon is yours
    let steal = null;
    if (k.kind === 'punch' && !r.weapon && o.atk && o.atk.kind === 'swing' && !o.atk.done && o.weapon) {
      steal = r.weapon = o.weapon;
      o.weapon = null;
      o.atk = null;
      this.emit('steal', { r, o, weapon: steal });
    }
    let dmg = w ? w.dmg : k.kind === 'kick' ? KICK.dmg : PUNCH.dmg;
    if (r.ai && !r.isHuman) dmg *= r.ai.dmgMul;
    o.health = Math.max(0, o.health - dmg);
    o.hitT = 0.3;
    if (o.isHuman) o.hitCool = 0.6;
    const push = (k.side * (k.kind === 'kick' ? KICK.push : 2)) / o.weight;
    const slow = k.kind === 'kick' ? 0.96 : 0.985;
    if (!o.remote) {
      o.push += push;
      o.v *= slow;
    }
    if (o.ai && !o.isHuman) {
      o.ai.angry = r;
      o.ai.angryT = 6;
    }
    const ko = o.health <= 0;
    if (ko && k.kind === 'punch' && !r.weapon && o.weapon) {
      steal = r.weapon = o.weapon;
      o.weapon = null;
    }
    this.emit('hit', {
      r,
      o,
      kind: k.kind,
      weapon: w ? r.weapon : null,
      dmg,
      push,
      slow,
      side: k.side,
      health: o.health,
    });
    if (ko) {
      o.koBy = r;
      if (r.isHuman && o.ai) r.ko++;
      if (!o.remote) this.crash(o, 'ko', k.side);
      this.emit('ko', { r, o, steal, side: k.side });
    }
  }

  // ---------- contact between bikes, riders on foot and traffic ----------
  collide() {
    const rs = this.racers;
    for (let i = 0; i < rs.length; i++) {
      const a = rs[i];
      if (!a.riding || a.out) continue;
      for (let j = i + 1; j < rs.length; j++) {
        const b = rs[j];
        if (!b.riding || b.out || (a.remote && b.remote)) continue;
        const dz = b.z - a.z;
        if (dz > 2.2 || dz < -2.2) continue;
        if ((b.isCop && b.cop.mode === 'wait') || (a.isCop && a.cop.mode === 'wait')) continue;
        const dx = b.x - a.x;
        if (Math.abs(dx) > 0.8) continue;
        if (Math.abs(dz) > 1.4) {
          const back = dz > 0 ? a : b,
            front = dz > 0 ? b : a;
          if (back.v > front.v) {
            const rel = back.v - front.v;
            if (!front.remote) front.v += rel * 0.35 * (back.weight / front.weight);
            if (!back.remote) {
              back.v = front.v - 0.5;
              back.z = front.z - 2.2;
              if (rel > 16) this.crash(back, 'bump', Math.sign(back.x - front.x) || 1);
              else this.emit('bump', { r: back, rel });
            }
          }
        } else {
          const s = Math.sign(dx) || 1;
          const ov = 0.8 - Math.abs(dx);
          const share = a.remote || b.remote ? 1 : 0.5;
          if (!a.remote) {
            a.x -= s * ov * share;
            a.push -= (s * 1.4 * b.weight) / a.weight;
          }
          if (!b.remote) {
            b.x += s * ov * share;
            b.push += (s * 1.4 * a.weight) / b.weight;
          }
          this.emit('rub', { r: a, o: b });
        }
      }
    }
    // traffic
    for (const r of rs) {
      if (r.out || r.remote) continue;
      const z = r.riding ? r.z : r.rz;
      for (const c of this.traffic.cars) {
        const dz = z - c.z;
        if (dz > c.len / 2 + 1.2 || dz < -c.len / 2 - 1.2) continue;
        if (r.riding) {
          if (Math.abs(r.x - c.x) > c.wid / 2 + 0.35) continue;
          const rel = r.v - c.v;
          if (Math.abs(rel) > 9) this.crash(r, 'car', Math.sign(r.x - c.x) || 1, Math.max(0, -c.v * 0.5));
          else if (rel > 0) {
            r.v = c.v - 1;
            r.z = c.z - c.len / 2 - 1.0;
          } else {
            r.z = c.z + c.len / 2 + 1.0;
            r.v = c.v + 1;
          }
        } else if (r.state !== 'mount' && r.state !== 'busted' && r.state !== 'wreck') {
          if (Math.abs(r.rx - c.x) > c.wid / 2 + 0.3 || Math.abs(dz) > c.len / 2 + 0.5) continue;
          // run over while on foot
          r.state = 'fly';
          r.st = 0;
          r.rvz = c.v * 0.6;
          r.rvx = (Math.sign(r.rx - c.x) || 1) * 4;
          r.rvy = 4;
          r.rz = c.z + Math.sign(c.v) * (c.len / 2 + 0.6);
          r.rspin = 8;
          if (r.isHuman && this.authority) r.health = Math.max(1, r.health - 15);
          this.emit('runover', { r });
        }
      }
    }
    // horns for the local rider
    const p = this.local;
    if (p && p.riding) {
      for (const c of this.traffic.cars) {
        if (c.honk > 0 || Math.abs(c.x - p.x) > 2.5) continue;
        const dz = c.z - p.z;
        if ((c.v < 0 && dz > 0 && dz < 70) || (c.v > 0 && dz < 0 && dz > -25 && c.v > p.v)) {
          c.honk = 4;
          this.emit('horn', { c });
        }
      }
    }
  }

  rank() {
    const f = this.field.filter((r) => !r.out || r.finished);
    f.sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished) return a.finishTime - b.finishTime;
      return b.progress - a.progress;
    });
    f.forEach((r, i) => (r.place = i + 1));
    for (const r of this.field) if (r.out && !r.finished) r.place = this.field.length;
    if (this.local) {
      let near = Infinity;
      for (const c of this.cops)
        if (c.cop.mode === 'chase' && !c.out) near = Math.min(near, Math.abs(c.z - this.local.progress));
      this.copNear = near;
    }
  }

  // final order; riders still out on the road get an estimated time
  standings() {
    const L = this.track.length;
    const rows = this.field.map((r) => {
      let time = r.finished ? r.finishTime : null;
      let dnf = false;
      if (!r.finished) {
        if (r.out || (r.isHuman && r.done) || r.left) dnf = true;
        else time = this.time + (L - r.progress) / Math.max(18, r.top * 0.82);
      }
      const why = r.left ? 'left' : r.state === 'busted' ? 'busted' : r.state === 'wreck' ? 'wrecked' : 'DNF';
      return { id: r.id, name: r.name, time, dnf, why, human: r.isHuman, ko: r.ko };
    });
    rows.sort((a, b) => (a.dnf !== b.dnf ? (a.dnf ? 1 : -1) : (a.time ?? 0) - (b.time ?? 0)));
    rows.forEach((row, i) => (row.place = row.dnf ? null : i + 1));
    return rows;
  }

  // the opponent whose health bar the HUD shows
  focus() {
    const p = this.local;
    if (!p) return null;
    let best = null,
      bs = Infinity;
    for (const o of this.racers) {
      if (o === p || !o.riding || o.out) continue;
      if (o.isCop && o.cop.mode === 'wait') continue;
      const d = Math.abs(o.z - p.z) + Math.abs(o.x - p.x) * 1.5 - (o.hitT > 0 ? 6 : 0);
      if (Math.abs(o.z - p.z) < 9 && d < bs) {
        bs = d;
        best = o;
      }
    }
    return best;
  }
}
