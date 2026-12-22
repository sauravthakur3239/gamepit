// One race, as pure simulation (no drawing): rider physics, the AI pack, fist / boot / weapon combat,
// crashes and running back to the bike, the police, traffic, pickups, hazards, positions and standings.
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
  DESTRUCTIBLE,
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
import { clamp, dampStep, mulberry32 } from './util.js';

const G = 9.8;
export const CF = 0.34; // how hard a bend throws you outward
const RUN = 7.2; // on-foot speed back to the bike
const AI_LANES = [-6.4, -5.2, -2.4, 0, 2.9, 5.4, 6.4];
const WEAPON_IDS = ['club', 'chain', 'pipe', 'crowbar'];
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
      maxNitro: bike.nitro,
      maxHealth: 100,
      weapon: null,
      ...slots[humanSlots[i]],
      colors: { paint: bike.paint, jacket: '#1d1f24', helmet: h.helmet || HELMETS[i % HELMETS.length] },
    });
  });
  const pack = RIVALS.map((_, i) => i);
  for (let i = pack.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = pack[i];
    pack[i] = pack[j];
    pack[j] = tmp;
  }
  const nAi = Math.max(0, FIELD - humans.length);
  for (let k = 0; k < nAi; k++) {
    const ri = pack[k % pack.length];
    const rv = RIVALS[ri];
    const grudge = grudges[rv.name] || 0;
    const tough = rv.tough * (0.9 + level * 0.06);
    const armed = rnd() < rv.weapon * (0.35 + level * 0.13);
    const slot = slots[free[k]];
    const aiNitro = level >= 4 && rnd() < 0.4 ? 1 : 0;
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
      weapon: armed ? WEAPON_IDS[Math.floor(rnd() * WEAPON_IDS.length)] : null,
      nitro: aiNitro,
      maxNitro: aiNitro,
      ...slot,
      colors: { paint: rv.paint, jacket: rv.jacket, helmet: rv.helmet },
      ai: {
        skill: rv.skill,
        aggr: Math.min(1, rv.aggr * (0.8 + level * 0.08) + grudge * 0.15),
        grudge,
        home: AI_LANES[3 + Math.floor(rnd() * 3)],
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
      maxNitro: spec.nitro || 0,
      wheelie: 0,
      skid: 0,
      draft: 0,
      steerAngle: 0,
      rev: 0,
      launchT: 0,
      spinT: 0,
      shockT: 0,
      blockT: 0,
      charge: 0,
      chargeSide: 0,
      offroad: 0,
      landT: 0,
      finished: false,
      finishTime: 0,
      place: 0,
      hitT: 0,
      hitCool: 0,
      out: false,
      ko: 0,
      steals: 0,
      copKos: 0,
      bounty: 0,
      injuries: 0,
      hazardCool: 0,
      rubCool: 0,
      bustCool: 0,
      scrapeCool: 0,
      koLockAt: 0,
      safeT: 0, // traffic can't hit a human who has just got back on
      tapT: 0, // an attack pressed a moment too early, tried again while this lasts
      tapSide: 1,
      tapKick: false,
      tapCharge: 0,
      net: null, // riders from the network: what is left of the last position correction
      rz: 0,
      rx: 0,
      ry: 0,
      rrot: 0,
      rrotY: 0,
      rrotZ: 0,
      rvy: 0,
      rspin: 0,
      rspinY: 0,
      rspinZ: 0,
      bz: 0,
      bx: 0,
      bv: 0,
      bvx: 0,
      bfall: 0,
      bside: 1,
      ctl: { steer: 0, throttle: 0, brake: 0, wheelie: false, block: false },
    });
    Object.assign(this, spec);
    this.maxNitro = spec.maxNitro ?? spec.nitro ?? 0;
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
    this._prevStarted = !!demo;
    this.events = [];
    this.pickups = [];
    this._nextPickupId = 1;
    this._propHits = new Set();
    this._rankScratch = [];
    this._sample = { y: 0, slope: 0, curve: 0 };
    this._lastDt = -1;
    this._d = { d9: 0, d35: 0, d8: 0, d3: 0, d14: 0 };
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
          armor: 165 + this.level * 15,
          maxHealth: 90 + this.level * 10,
          weapon: 'baton',
          z,
          x: 8.4,
          colors: { paint: '#f2f2f2', jacket: '#1b2a4a', helmet: '#f2f2f2' },
          cop: { mode: 'wait', t: 0, target: null, angry: null, angryT: 0 },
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

  _updateDecay(dt) {
    if (dt === this._lastDt) return;
    this._lastDt = dt;
    this._d.d9 = Math.exp(-9 * dt);
    this._d.d35 = Math.exp(-3.5 * dt);
    this._d.d8 = Math.exp(-8 * dt);
    this._d.d3 = Math.exp(-3 * dt);
    this._d.d14 = Math.exp(-14 * dt);
  }

  // ctls: { [racerId]: { steer, throttle, brake, attackL, attackR, kick, nitro, wheelie, block, chargeL, chargeR, releaseL, releaseR } }
  step(dt, ctls = {}, advanceClock = true, updateTraffic = true, updateRank = true) {
    this._updateDecay(dt);
    if (this.started && advanceClock) this.time += dt;
    if (updateTraffic) this.traffic.update(this.time, dt, !!this.local);
    if (this.demo) this.demoFollow(dt);

    const justStarted = this.started && !this._prevStarted;
    this._prevStarted = this.started;

    for (const h of this.humans) {
      if (h.remote || h.out) continue;
      const ctl = ctls[h.id];
      if (!this.started && h.riding && ctl) {
        const thr = ctl.throttle || 0;
        // with automatic throttle the engine is held short of the wheelspin zone
        h.rev = clamp(h.rev + (thr > 0.05 ? thr * 1.45 : -0.9) * dt, 0, ctl.auto ? 0.55 : 1);
      }
      if (justStarted && h.riding) {
        if (h.rev >= 0.6 && h.rev <= 0.94) {
          h.launchT = 1.6;
          h.v = Math.max(h.v, 10);
          this.emit('holeshot', { r: h, quality: 'perfect' });
        } else if (h.rev > 0.94) {
          h.spinT = 0.7;
          h.skid = 0.95;
          h.v = Math.max(h.v, 4);
          this.emit('holeshot', { r: h, quality: 'spin' });
        } else if (h.rev >= 0.35) {
          h.launchT = 0.65;
          h.v = Math.max(h.v, 6);
          this.emit('holeshot', { r: h, quality: 'good' });
        }
        h.rev = 0;
      }
      if (h.finished && h.riding) {
        h.ctl.steer = clamp((7.6 - h.x) * 0.35, -1, 1);
        h.ctl.throttle = 0;
        h.ctl.brake = h.v > 1 ? 0.45 : 0;
        h.ctl.wheelie = false;
        h.ctl.block = false;
        h.charge = 0;
        h.chargeSide = 0;
      } else if (ctl) {
        h.ctl.steer = ctl.steer || 0;
        if (h.riding) {
          h.ctl.throttle = this.started ? ctl.throttle || 0 : 0;
          h.ctl.brake = ctl.brake || 0;
          h.ctl.wheelie = !!ctl.wheelie;
          h.ctl.block = !!ctl.block;
          if (h.ctl.block && !h.atk && !h.air && this.started) {
            h.blockT = 0.14;
            h.charge = 0;
            h.chargeSide = 0;
          }
          if (h.tapT > 0) {
            h.tapT -= dt;
            if (this.startAttack(h, h.tapSide, h.tapKick, h.tapCharge)) h.tapT = 0;
          }
          if (ctl.attackL) {
            this.tryAttack(h, -1, false, 0);
            h.charge = 0;
            h.chargeSide = 0;
          } else if (ctl.attackR) {
            this.tryAttack(h, 1, false, 0);
            h.charge = 0;
            h.chargeSide = 0;
          } else if (ctl.releaseL || ctl.releaseR) {
            this.tryAttack(h, ctl.releaseL ? -1 : 1, false, h.charge);
            h.charge = 0;
            h.chargeSide = 0;
          } else if ((ctl.chargeL || ctl.chargeR) && !h.atk && h.cool <= 0 && !h.air && h.blockT <= 0 && this.started) {
            h.chargeSide = ctl.chargeL ? -1 : 1;
            h.charge = Math.min(1, h.charge + dt / 0.55);
          } else if (h.charge > 0) {
            this.startAttack(h, h.chargeSide || 1, false, h.charge);
            h.charge = 0;
            h.chargeSide = 0;
          }
          if (ctl.kick) this.tryAttack(h, this.nearSide(h), true, 0);
          if (ctl.nitro && h.nitro > 0 && h.nitroT <= 0 && this.started) {
            h.nitro--;
            h.nitroT = NITRO_TIME;
            this.emit('nitro', { r: h });
          }
        }
      }
    }

    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      if (r.out) continue;
      if (r.hitCool > 0) r.hitCool -= dt;
      if (r.hitT > 0) r.hitT -= dt;
      if (r.cool > 0) r.cool -= dt;
      if (r.shockT > 0) r.shockT -= dt;
      if (r.blockT > 0) r.blockT -= dt;
      if (r.landT > 0) r.landT -= dt;
      if (r.rubCool > 0) r.rubCool -= dt;
      if (r.hazardCool > 0) r.hazardCool -= dt;
      if (r.bustCool > 0) r.bustCool -= dt;
      if (r.scrapeCool > 0) r.scrapeCool -= dt;
      if (r.safeT > 0) r.safeT -= dt;
      if (r.remote) {
        this.deadReckon(r, dt);
        if (r.atk) this.updateAttack(r, dt);
        if (this.authority && r.riding && !r.weapon && !r.finished && this.pickups.length) this._checkPickup(r);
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
      if (r.nitroT > 0) r.nitroT -= dt;
      if (r.launchT > 0) r.launchT -= dt;
      if (r.spinT > 0) r.spinT -= dt;
      if (this.authority && r.riding && !r.weapon && !r.isCop && !r.finished && this.pickups.length) {
        this._checkPickup(r);
      }
      if (!r.finished && !r.isCop && r.riding && r.z >= this.track.length) {
        r.finished = true;
        // never more than this step: a rider who fell at the line and got back on beyond it is slow
        r.finishTime = this.time - Math.min(dt, (r.z - this.track.length) / Math.max(1, r.v));
        this.emit('finish', { r });
      }
    }
    this.collide();
    if (updateRank) this.rank();
    if (this.pickups.length > 24) this._prunePickups();
  }

  _checkPickup(r) {
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (p.taken) continue;
      if (Math.abs(r.z - p.z) < 1.8 && Math.abs(r.x - p.x) < 1.4 && Math.abs(r.yb - p.y) < 1.4) {
        p.taken = true;
        r.weapon = p.kind;
        this.emit('pickup', { r, weapon: p.kind, id: p.id });
        return;
      }
    }
  }

  _prunePickups() {
    let write = 0;
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (!p.taken) this.pickups[write++] = p;
    }
    if (write > 20) {
      this.pickups.copyWithin(0, write - 20, write);
      write = 20;
    }
    this.pickups.length = write;
  }

  dropWeapon(r, side = 1) {
    if (!r.weapon) return null;
    const z = clamp(r.z + 2, 10, this.track.end - 10);
    const x = clamp(r.x + (side || 1) * 0.9, -ROAD_HALF - 1.5, ROAD_HALF + 1.5);
    const kind = r.weapon;
    r.weapon = null;
    const p = { id: this._nextPickupId++, z, x, y: this.track.heightAt(z), kind, rot: this.rnd() * 6.28, taken: false };
    this.pickups.push(p);
    this.emit('drop', { r, p });
    return p;
  }

  // Remote riders keep moving between network updates. When an update finds one somewhere else, r.net holds
  // the difference and it is worked off over about a tenth of a second instead of in one jump.
  correct(r, dt) {
    const k = 1 - Math.exp(-10 * dt);
    const n = r.net;
    for (const key in n) {
      const d = n[key] * k;
      r[key] += d;
      n[key] -= d;
    }
  }

  deadReckon(r, dt) {
    if (r.net) this.correct(r, dt);
    if (r.riding) {
      r.z += r.v * dt;
      const c = this.track.curveAt(r.z);
      const drift = r.air ? 0 : -c * r.v * r.v * CF;
      r.x += (r.vx + drift + r.push) * dt;
      r.push = dampStep(r.push, 0, this._d.d35);
      const roadY = this.track.heightAt(r.z);
      if (r.air) {
        r.yb += r.vy * dt - 0.5 * G * dt * dt;
        r.vy -= G * dt;
        if (r.yb <= roadY) {
          r.yb = roadY;
          r.air = false;
          r.vy = this.track.slopeAt(r.z) * r.v;
        }
      } else {
        r.yb = roadY;
      }
    } else {
      r.bz += r.bv * dt;
      r.bv = Math.max(0, r.bv - 11 * dt);
      r.bx += r.bvx * dt;
      r.bvx = dampStep(r.bvx, 0, this._d.d3);
      r.bfall = Math.min(1, r.bfall + dt * 4);
      if (r.state === 'fly' || r.state === 'slide') {
        r.rz += r.rvz * dt;
        r.rx += r.rvx * dt;
        if (r.state === 'fly') {
          const ground = this.track.heightAt(r.rz);
          const rvy = Number.isFinite(r.rvy) ? r.rvy : 0;
          r.rvy = rvy - G * dt;
          if (Number.isFinite(r.ry)) r.ry = Math.max(ground + 0.25, r.ry + r.rvy * dt);
          else r.ry = ground + 0.25;
          r.rrot += r.rspin * dt;
        }
      } else if (r.state === 'run') {
        const dz = r.bz - r.rz,
          dx = r.bx - r.rx;
        const d = Math.hypot(dz, dx);
        if (d > 0.9) {
          const step = Math.min(d, RUN * (r.isHuman ? 1 : 0.85) * dt) / d;
          r.rz += dz * step;
          r.rx += dx * step;
          r.runDir = Math.atan2(-dx, dz);
        }
        r.ry = this.track.heightAt(r.rz) + 0.85;
      }
    }
    if (r.nitroT > 0) r.nitroT -= dt;
  }

  // attract mode: every so often cut to whoever is fighting or leading
  demoFollow(dt) {
    this.camT += dt;
    const t = this.camTarget;
    if (this.camT < 14 && !t.out && !t.finished) return;
    this.camT = 0;
    let count = 0;
    let pick = null;
    for (let i = 0; i < this.field.length; i++) {
      const r = this.field[i];
      if (!r.out && !r.finished && r.riding && r.z > 60) {
        count++;
        if (count <= 5 && this.rnd() < 1 / count) pick = r;
      }
    }
    if (pick) this.camTarget = pick;
  }

  nearestHuman(z) {
    let best = null,
      bd = Infinity;
    for (let i = 0; i < this.humans.length; i++) {
      const h = this.humans[i];
      if (h.done) continue;
      const d = Math.abs(h.progress - z);
      if (d < bd) {
        bd = d;
        best = h;
      }
    }
    return best;
  }

  _inDraft(r) {
    for (let i = 0; i < this.racers.length; i++) {
      const o = this.racers[i];
      if (o === r || !o.riding || o.out) continue;
      const dz = o.z - r.z;
      if (dz > 3.5 && dz < 26 && Math.abs(o.x - r.x) < 1.35) return true;
    }
    return this.traffic.forEachNear(r.z + 3.5, r.z + 28, (c) => c.v > 0 && Math.abs(c.x - r.x) < c.wid * 0.5 + 0.55);
  }

  _shouldLaunch(z, v) {
    const t = this.track;
    const T = 0.05;
    const y0 = t.heightAt(z);
    const vy0 = v * t.slopeAt(z);
    return y0 + vy0 * T - 0.5 * G * T * T > t.heightAt(z + v * T) + 0.025;
  }

  // ---------- riding physics ----------
  ride(r, dt) {
    const t = this.track;
    t.sampleAt(r.z, this._sample);
    const c = this._sample.curve,
      slope = this._sample.slope;
    const ax = Math.abs(r.x);
    r.offroad = ax <= ROAD_HALF + 0.25 ? 0 : ax <= SHOULDER ? 1 : 2;
    const grip = r.offroad === 0 ? 1.0 : r.offroad === 1 ? 0.82 : 0.62;

    if (!r.air && !r.finished && r.v > 20) {
      if (this._inDraft(r)) r.draft = Math.min(1, r.draft + dt * 0.85);
      else r.draft = Math.max(0, r.draft - dt * 1.4);
    } else r.draft = Math.max(0, r.draft - dt * 2.0);

    if (
      !r.air &&
      !r.finished &&
      r.v > 12 &&
      r.ctl.throttle > 0.2 &&
      r.ctl.brake <= 0.1 &&
      r.shockT <= 0 &&
      r.ctl.wheelie
    ) {
      r.wheelie = Math.min(1, r.wheelie + dt * 2.8);
    } else if (r.air) {
      r.wheelie = Math.max(0, r.wheelie - dt * 1.2);
    } else {
      r.wheelie = Math.max(0, r.wheelie - dt * 3.8);
    }

    const dmgPenalty = r.isHuman ? 1 - Math.max(0, r.dmg / r.armor - 0.5) * 0.15 : 1;
    const wheelieBoost = r.wheelie > 0.25 ? 1 + r.wheelie * 0.05 : 1;
    const draftBoost = 1 + r.draft * 0.08;
    const launchBoost = r.launchT > 0 ? 1.12 : 1;
    const top = r.top * (r.nitroT > 0 ? NITRO_BOOST : 1) * dmgPenalty * wheelieBoost * draftBoost * launchBoost;

    let surfTop = top;
    if (r.offroad === 1) surfTop = top * 0.76;
    else if (r.offroad === 2) surfTop = Math.max(20, top * 0.45);

    let a;
    if (r.ctl.throttle > 0) {
      const spinMul = r.spinT > 0 ? 0.45 : 1;
      a =
        r.accel * r.ctl.throttle * spinMul * Math.max(0, 1 - (r.v / top) ** 2) +
        (r.nitroT > 0 ? 7.5 : 0) +
        (r.launchT > 0 ? 5.5 : 0) +
        r.draft * 3.0;
    } else a = -1.2 - 0.00035 * r.v * r.v;
    a -= r.ctl.brake * 24;
    a -= slope * G * 0.55;
    if (r.offroad === 2) a -= 2.2;
    if (r.v > surfTop) a -= (r.v - surfTop) * 1.8 + 2;
    if (r.air) a = -0.0003 * r.v * r.v;
    r.v = Math.max(0, r.v + a * dt);

    const wheelieSteer = 1 - r.wheelie * 0.45;
    const shockSteer = r.shockT > 0 ? 0.65 : 1;
    const sr = r.handling * grip * wheelieSteer * shockSteer * (2.5 + 7.5 * Math.min(1, r.v / 22));
    if (!r.air) r.vx = dampStep(r.vx, r.ctl.steer * sr, this._d.d9);
    const brakeDrift = r.ctl.brake > 0.25 && r.v > 18 ? 1 + r.ctl.brake * 0.14 : 1;
    const drift = -c * r.v * r.v * CF * brakeDrift;
    const chatter = r.offroad === 2 && !r.air && r.v > 8 ? Math.sin(r.z * 1.7) * 0.45 : 0;
    r.x += (r.vx + (r.air ? 0 : drift) + r.push + chatter) * dt;
    r.push = dampStep(r.push, 0, this._d.d35);
    const prevZ = r.z;
    r.z += r.v * dt;

    const shockWobble = r.shockT > 0 ? Math.sin(this.time * 34) * 0.14 : 0;
    r.lean = dampStep(
      r.lean,
      clamp(c * r.v * r.v * 0.03 + (r.vx / Math.max(1, sr)) * 0.35 + r.push * 0.05 + shockWobble, -0.85, 0.85),
      this._d.d8,
    );
    r.steerAngle = dampStep(r.steerAngle, clamp(-r.ctl.steer * 0.22 + r.lean * 0.1, -0.5, 0.5), this._d.d14);

    const hardBrake = !r.air && r.ctl.brake > 0.3 && r.v > 14 ? r.ctl.brake : 0;
    const hardSlide =
      !r.air && r.v > 22 && Math.abs(drift) > sr * 0.72
        ? clamp((Math.abs(drift) / Math.max(1, sr) - 0.72) * 2.5, 0, 1)
        : 0;
    const targetSkid = Math.max(hardBrake, hardSlide, r.spinT > 0 ? 0.9 : 0, r.shockT > 0.2 ? 0.6 : 0);
    r.skid = dampStep(r.skid, targetSkid, this._d.d8);

    // vertical: framerate-independent crest horizon + swept ramp launch
    const L = this.layout;
    const baseRoadY = t.heightAt(r.z);
    const slopeNow = t.slopeAt(r.z);
    const ramp = !r.air ? L.rampAt(r.z, r.x) || L.rampAt(prevZ, r.x) : null;
    let surfY = baseRoadY;
    let rampSlope = 0;
    let launchedRamp = false;
    if (ramp) {
      const startZ = ramp.z - ramp.len * 0.5;
      const endZ = ramp.z + ramp.len * 0.5;
      rampSlope = ramp.height / ramp.len;
      if (r.z >= endZ - 0.15 && r.v > 16) {
        const dtAir = clamp((r.z - endZ) / Math.max(1, r.v), 0, dt);
        const lipY = t.heightAt(endZ) + ramp.height;
        const launchVy = r.v * (t.slopeAt(endZ) + rampSlope);
        r.air = true;
        r.airT = dtAir;
        r.yb = lipY + launchVy * dtAir - 0.5 * G * dtAir * dtAir;
        r.vy = launchVy - G * dtAir;
        launchedRamp = true;
      } else {
        const u = clamp((r.z - startZ) / ramp.len, 0, 1);
        surfY += u * ramp.height;
      }
    }
    if (!r.air) {
      if (!ramp && r.v > 18 && this._shouldLaunch(r.z, r.v)) {
        let lo = prevZ,
          hi = r.z;
        for (let b = 0; b < 5; b++) {
          const mid = 0.5 * (lo + hi);
          if (this._shouldLaunch(mid, r.v)) hi = mid;
          else lo = mid;
        }
        const zLaunch = hi;
        const dtAir = clamp((r.z - zLaunch) / Math.max(1, r.v), 0, dt);
        const y0 = t.heightAt(zLaunch);
        const vy0 = r.v * t.slopeAt(zLaunch);
        r.air = true;
        r.airT = dtAir;
        r.yb = y0 + vy0 * dtAir - 0.5 * G * dtAir * dtAir;
        r.vy = vy0 - G * dtAir;
      } else {
        r.vy = r.v * (slopeNow + rampSlope);
        r.yb = surfY;
      }
    } else if (!launchedRamp) {
      r.airT += dt;
      r.yb += r.vy * dt - 0.5 * G * dt * dt;
      r.vy -= G * dt;
      if (r.yb <= baseRoadY) {
        const impact = -r.vy + slopeNow * r.v;
        r.air = false;
        r.yb = baseRoadY;
        r.vy = slopeNow * r.v;
        r.landT = clamp(impact / 12, 0.15, 1);
        if (r.airT > 0.25) this.emit('land', { r, impact });
        if (impact > 9) {
          r.dmg += (impact - 9) * 1.5;
          if (r.dmg >= r.armor && !r.isCop) return this.crash(r, 'wall', 0);
        }
      }
    }

    // surface hazards & destructible props
    const airH = Math.max(0, r.yb - baseRoadY);
    if (!r.air && !r.finished && r.hazardCool <= 0) {
      const haz = L.hazardAt(r.z, r.x);
      if (haz) {
        r.hazardCool = 0.85;
        if (haz.kind === 'oil') {
          r.shockT = Math.max(r.shockT, 0.65);
          r.push += (r.x >= haz.x ? 1 : -1) * 3.8;
          r.skid = 1;
        } else {
          r.shockT = Math.max(r.shockT, 0.45);
          r.v *= 0.88;
          r.skid = 0.85;
        }
        this.emit('hazard', { r, kind: haz.kind, x: haz.x, z: haz.z });
      }
    }
    if (airH < 1.2 && !r.finished) {
      const prop = L.destructibleAt(r.z, r.x, this._propHits);
      if (prop) {
        this._propHits.add(prop.id);
        prop.hit = true;
        if (prop.placement) prop.placement.hit = true;
        const spec = DESTRUCTIBLE[prop.kind];
        r.v *= spec.slow;
        r.dmg += spec.dmg * (r.isHuman ? 1 : 0.6);
        r.shockT = Math.max(r.shockT, spec.shock);
        this.emit('propHit', { r, kind: prop.kind, id: prop.id, x: prop.x, z: prop.z });
        if (r.dmg >= r.armor && !r.isCop) return this.crash(r, 'solid', -Math.sign(r.x) * 0.3);
      }
    }

    // edges: walls, guardrail, and anything solid by the road
    const wall = r.x < 0 ? L.wallL : L.wallR;
    const axNow = Math.abs(r.x);
    if (wall && axNow > wall - 0.45 && airH < 3.0) {
      const sign = Math.sign(r.x) || 1;
      const latIn = sign * (r.vx + (r.air ? 0 : drift) + r.push);
      if (r.v > 20 && latIn > 5.5) return this.crash(r, 'wall', -sign * 0.5);
      if (r.v <= 15) {
        r.x = sign * (wall - 0.45);
        r.v *= 0.6;
        r.vx = 0;
      } else {
        // glancing guardrail/wall scrape: bounce back with sparks and fairing damage
        r.x = sign * (wall - 0.48);
        r.vx = -sign * Math.max(1.5, Math.abs(r.vx) * 0.35);
        r.push = -sign * Math.max(1.8, Math.abs(r.push) * 0.3);
        r.v *= Math.max(0.78, 1 - 2.2 * dt);
        r.dmg += (4.5 + Math.max(0, latIn) * 1.4) * (r.isHuman ? 1 : 0.6) * dt;
        r.skid = Math.max(r.skid, 0.75);
        if (r.scrapeCool <= 0) {
          r.scrapeCool = 0.22;
          this.emit('scrape', { r, side: sign, x: r.x, z: r.z, y: r.yb });
        }
        if (r.dmg >= r.armor && !r.isCop) return this.crash(r, 'wall', -sign * 0.5);
      }
    }
    if (axNow > 40) r.x = Math.sign(r.x) * 40;
    if (axNow > SHOULDER - 0.5) {
      const solid = L.hitSolid(r.z, r.x, 0.35, airH);
      if (solid) {
        if (r.v > 9) return this.crash(r, 'solid', -Math.sign(r.x) * 0.3);
        const sign = Math.sign(r.x) || 1;
        r.x = solid.x - sign * (solid.r + 0.45);
        r.z -= 0.25;
        r.v = 0;
        r.vx = 0;
      }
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
    r.rspinY = (3 + v * 0.05) * (this.rnd() < 0.5 ? -1 : 1);
    r.rspinZ = (2.5 + v * 0.04) * (side || 1);
    r.rrot = 0;
    r.rrotY = 0;
    r.rrotZ = 0;
    r.bz = r.z;
    r.bx = r.x;
    r.bv = v * 0.7;
    r.bvx = r.vx * 0.4 + side * 1.2;
    r.bfall = 0;
    r.bside = r.lean >= 0 ? 1 : -1;
    r.v = r.vx = r.push = 0;
    r.wheelie = r.skid = r.draft = r.charge = r.chargeSide = r.blockT = r.launchT = r.spinT = r.shockT = 0;
    r.atk = null;
    r.nitroT = 0;
    r.tapT = 0;
    r.air = false;
    if (kind === 'ko') r.injuries++;
    const bikeHit = kind === 'car' ? 14 + extra * 0.4 : kind === 'ko' ? 5 : 8 + v * 0.25;
    // AI riders fall off far more often than people do: at full damage half the field scrapped its bikes
    r.dmg += bikeHit * (r.isHuman ? 1 : r.isCop ? 0.6 : 0.25);
    if (kind !== 'ko' && r.weapon && !r.isCop && this.authority) this.dropWeapon(r, side || 1);
    this.emit('crash', { r, kind, speed: v });
    if (r.dmg >= r.armor) {
      r.wrecked = true;
      if (!r.isCop) this.emit('wrecked', { r });
      else {
        r.cop.mode = 'gone';
        const killer = r.koBy || (r.lastHitBy && this.time - r.lastHitAt < 4 ? r.lastHitBy : null);
        if (!r.copBountyPaid && killer && killer.isHuman) {
          r.copBountyPaid = true;
          killer.copKos++;
          const bounty = 250 + this.level * 100;
          killer.bounty += bounty;
          this.emit('copKo', { r: killer, o: r, bounty });
        }
      }
    }
    if (kind !== 'ko') this.creditShove(r, side);
  }

  // falling off within a few seconds of being hit is a knockout for whoever did the hitting
  creditShove(r, side = 0) {
    if (!r.lastHitBy || this.time - r.lastHitAt >= 3.5 || r.koBy) return;
    r.koBy = r.lastHitBy;
    if (r.isCop) return;
    if (r.koBy.isHuman) r.koBy.ko++;
    if (this.authority) this.emit('ko', { r: r.koBy, o: r, steal: null, side });
  }

  wallAt(x) {
    const w = x < 0 ? this.layout.wallL : this.layout.wallR;
    return w ? w - 0.6 : 18;
  }

  onFoot(r, dt) {
    const t = this.track,
      L = this.layout;
    r.st += dt;
    // the bike slides to a stop and falls over (respecting solid obstacles)
    r.bz += r.bv * dt;
    r.bv = Math.max(0, r.bv - 11 * dt);
    r.bx += r.bvx * dt;
    r.bvx = dampStep(r.bvx, 0, this._d.d3);
    r.bfall = Math.min(1, r.bfall + dt * 4);
    const wL = this.wallAt(-1),
      wR = this.wallAt(1);
    r.bx = clamp(r.bx, -wL, wR);
    if (Math.abs(r.bx) > SHOULDER - 0.5) {
      const sb = L.hitSolid(r.bz, r.bx, 0.45, 0);
      if (sb) {
        r.bx = sb.x - (Math.sign(r.bx) || 1) * (sb.r + 0.5);
        r.bv *= 0.25;
        r.bvx = 0;
      }
    }
    const ground = t.heightAt(r.rz);
    if (r.state === 'fly') {
      r.rvy -= G * dt;
      r.rz += r.rvz * dt;
      r.rx = clamp(r.rx + r.rvx * dt, -wL, wR);
      r.ry += r.rvy * dt;
      r.rrot += r.rspin * dt;
      r.rrotY += r.rspinY * dt;
      r.rrotZ += r.rspinZ * dt;
      if (Math.abs(r.rx) > SHOULDER - 0.5) {
        const sr = L.hitSolid(r.rz, r.rx, 0.35, Math.max(0, r.ry - ground));
        if (sr) {
          r.rx = sr.x - (Math.sign(r.rx) || 1) * (sr.r + 0.4);
          r.rvz *= 0.3;
          r.rvx = 0;
        }
      }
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
      r.rx = clamp(r.rx + r.rvx * dt, -wL, wR);
      if (Math.abs(r.rx) > SHOULDER - 0.5) {
        const sr = L.hitSolid(r.rz, r.rx, 0.35, 0);
        if (sr) {
          r.rx = sr.x - (Math.sign(r.rx) || 1) * (sr.r + 0.4);
          r.rvz *= 0.2;
          r.rvx = 0;
        }
      }
      r.ry = ground + 0.25;
      const spFrac = Math.min(1, sp / 8);
      r.rrot += r.rspin * dt * spFrac;
      r.rrotY += r.rspinY * dt * spFrac;
      r.rrotZ += r.rspinZ * dt * spFrac;
      r.rspin *= this._d.d3;
      r.rspinY *= this._d.d3;
      r.rspinZ *= this._d.d3;
      if (sp < 0.4 && r.st > 0.5) {
        r.state = 'lie';
        r.st = 0;
      }
    } else if (r.state === 'lie') {
      r.ry = ground + 0.25;
      const wait = r.isCop ? 3.4 : r.isHuman ? 0.7 : 0.9 + (1 - (r.ai?.skill ?? 1)) * 1.5;
      if (r.st > wait) {
        r.state = r.wrecked ? 'wreck' : 'run';
        r.st = 0;
        if (r.wrecked) r.out = true;
      }
    } else if (r.state === 'run') {
      if (r.isHuman && r.ctl && r.ctl.steer) {
        r.rx = clamp(r.rx + r.ctl.steer * RUN * 0.75 * dt, -wL, wR);
      }
      const dz = r.bz - r.rz,
        dx = r.bx - r.rx;
      const d = Math.hypot(dz, dx);
      const sp = RUN * (r.isHuman ? 1 : 0.85);
      if (d < 0.9 && r.bv < 1) {
        r.state = 'mount';
        r.st = 0;
      } else if (d > 0.01) {
        r.rz += (dz / d) * Math.min(d, sp * dt);
        r.rx = clamp(r.rx + (dx / d) * Math.min(d, sp * dt), -wL, wR);
        // track.js maps +x to -X world, while yaw+theta rotates +Z toward +X world
        r.runDir = Math.atan2(-dx, dz);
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
        r.rrotY = 0;
        r.rrotZ = 0;
        if (r.isHuman) r.safeT = 2;
        if (r.health <= 0) {
          const cap = Math.max(r.maxHealth * 0.4, r.maxHealth * (1 - r.injuries * 0.15));
          r.health = Math.round(cap);
        }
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
      r.ctl.throttle = r.v < 4 && r.z < this.track.end - 180 ? 0.25 : 0;
      r.ctl.brake = r.v > 6 || r.z >= this.track.end - 180 ? 0.5 : 0;
      r.ctl.steer = clamp((7.8 - r.x) * 0.5, -1, 1);
      return;
    }
    const maxTop = r.top * (r.nitroT > 0 ? NITRO_BOOST : 1);
    const mc = t.maxCurve(r.z, 35 + r.v * 1.45);
    const lat = 6.8 + ai.skill * 3.1;
    let vt = mc > 1e-4 ? Math.min(maxTop, Math.sqrt(lat / (CF * mc))) : maxTop;
    const h = this.demo ? null : this.nearestHuman(r.z);
    if (h) {
      const gap = r.z - (h.riding ? h.z : h.bz);
      const rb = gap > 80 ? clamp((gap - 80) / 500, 0, 0.08) : gap < -80 ? -clamp((-gap - 80) / 500, 0, 0.09) : 0;
      vt *= 1 - rb;
    }
    if (Math.abs(r.x) > ROAD_HALF) vt = Math.min(vt, 30);
    r.ctl.throttle = r.v < vt - 0.4 ? 1 : 0.15;
    r.ctl.brake = r.v > vt + 2 ? clamp((r.v - vt) * 0.2, 0.35, 1) : 0;
    if (r.nitro > 0 && r.nitroT <= 0 && mc < 0.002 && this.started && this.rnd() < dt * 0.08) {
      r.nitro--;
      r.nitroT = NITRO_TIME;
    }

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
    for (let i = 0; i < this.racers.length; i++) {
      const o = this.racers[i];
      if (o === r || !o.riding || o.out) continue;
      if (o.isCop && !r.isCop && o.cop.mode === 'wait') continue;
      const dz = o.z - r.z,
        dx = Math.abs(o.x - r.x);
      if (dz < -1.3 || dz > 1.5 || dx < 0.3 || dx > reach) continue;
      // defensive block if opponent is winding up right beside us
      if (!r.isCop && o.atk && !o.atk.done && o.atk.side === (r.x > o.x ? 1 : -1) && this.rnd() < ai.skill * 0.28) {
        r.blockT = 0.18;
        return;
      }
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
    if (this.rnd() < ai.aggr * bs * dt * 0.65) {
      const kick = !r.weapon && this.rnd() < 0.32;
      const charge = r.weapon && this.rnd() < ai.aggr * 0.25 ? 0.5 + this.rnd() * 0.5 : 0;
      this.startAttack(r, best.x > r.x ? 1 : -1, kick, charge);
    }
  }

  // who this rider wants to ride next to (humans, angry rivals, or nearby pack brawls)
  pickFoe(r) {
    const ai = r.ai;
    if (ai.angry && ai.angryT > 0 && ai.angry.riding && Math.abs(ai.angry.z - r.z) < 25) return ai.angry;
    for (let i = 0; i < this.humans.length; i++) {
      const h = this.humans[i];
      if (h.riding && !h.finished && Math.abs(h.z - r.z) < 18 && this.rnd() < ai.aggr * 0.65 + ai.grudge * 0.1)
        return h;
    }
    if (this.rnd() < ai.aggr * 0.38) {
      let best = null,
        bd = 16;
      for (let i = 0; i < this.field.length; i++) {
        const o = this.field[i];
        if (o === r || !o.riding || o.finished || o.isHuman) continue;
        const d = Math.abs(o.z - r.z);
        if (d < bd) {
          bd = d;
          best = o;
        }
      }
      if (best) return best;
    }
    return null;
  }

  laneClear(r, x) {
    let blocked = false;
    this.traffic.forEachNear(r.z - 8, r.z + 210, (c) => {
      if (Math.abs(c.x - x) >= 2.2) return false;
      const dz = c.z - r.z;
      const closing = Math.max(12, r.v - c.v);
      const look = c.v < 0 ? closing * 2.4 : 60;
      if (dz > -8 && dz < look) {
        blocked = true;
        return true;
      }
      return false;
    });
    return !blocked;
  }

  chooseLane(r) {
    const ai = r.ai;
    const look = 35 + ai.skill * 70;
    const curve = this.track.curveAt(r.z);
    let best = r.x,
      bestS = Infinity;

    // evaluate static candidate lanes + current x with zero heap allocations
    for (let li = 0; li <= AI_LANES.length; li++) {
      const x = li < AI_LANES.length ? AI_LANES[li] : r.x;
      let s = Math.abs(x - ai.home) * 0.05 + Math.abs(x - r.x) * 0.04 + (x < -0.3 ? 0.85 : 0);
      // bias slightly toward curve inside apex so AI doesn't drift wide into walls
      s += Math.sign(curve) * x * -Math.min(0.4, Math.abs(curve) * 60);

      this.traffic.forEachNear(r.z - 15, r.z + 240, (c) => {
        if (Math.abs(c.x - x) >= c.wid * 0.5 + 1.05) return false;
        const dz = c.z - r.z;
        const closing = r.v - c.v;
        const horizon = look + Math.max(0, closing) * 1.4;
        if (dz < -c.len || dz > horizon) return false;
        s += 13 * (1 - Math.max(0, dz) / horizon) + 1.2;
        return false;
      });

      for (let i = 0; i < this.racers.length; i++) {
        const o = this.racers[i];
        if (o === r) continue;
        if (!o.riding) {
          if (o.bz > r.z && o.bz - r.z < 40 && Math.abs(o.bx - x) < 1.5) s += 4;
          continue;
        }
        const dz = o.z - r.z;
        if (dz > 2 && dz < 25 && o.v < r.v - 1 && Math.abs(o.x - x) < 1.2) s += 2;
      }

      // mildly steer around visible oil/gravel hazards ahead
      const s0 = this.track.seg(r.z);
      const s1 = Math.min(this.track.N - 1, s0 + 10);
      for (let hs = s0; hs <= s1; hs++) {
        const hlist = this.layout.hazardsBySeg[hs];
        if (!hlist) continue;
        for (let hi = 0; hi < hlist.length; hi++) {
          const hz = hlist[hi];
          const dz = hz.z - r.z;
          if (dz > 2 && dz < 48 && Math.abs(hz.x - x) < hz.r + 0.7) {
            s += (hz.kind === 'oil' ? 2.8 : 1.4) * (1 - dz / 48);
          }
        }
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
    if (cop.angryT > 0) cop.angryT -= dt;
    if (cop.mode === 'wait') {
      r.ctl.throttle = 0;
      r.ctl.brake = 1;
      r.ctl.steer = 0;
      if (!this.started) return;
      for (let i = 0; i < this.humans.length; i++) {
        const h = this.humans[i];
        if (h.done) continue;
        if (h.progress > r.z - 70 && h.progress < r.z + 40) {
          cop.mode = 'chase';
          cop.t = 0;
          cop.target = h;
          this.emit('cops', { r, o: h });
          return;
        }
      }
      // also wake up if an AI brawls right beside the patrol trap
      for (let i = 0; i < this.field.length; i++) {
        const f = this.field[i];
        if (!f.done && f.atk && Math.abs(f.z - r.z) < 40) {
          cop.mode = 'chase';
          cop.t = 0;
          cop.target = f;
          this.emit('cops', { r, o: f });
          return;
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

    let p = this.nearestHuman(r.z);
    if (cop.target && !cop.target.isHuman && !cop.target.done && cop.t < 12) {
      if (!p || Math.abs(cop.target.progress - r.z) < Math.abs(p.progress - r.z)) p = cop.target;
    }
    if (cop.angry && cop.angryT > 0 && !cop.angry.done) {
      if (!p || Math.abs(cop.angry.progress - r.z) < Math.abs(p.progress - r.z) + 35) p = cop.angry;
    }
    if (!p || r.z < p.progress - 450 || cop.t > 100) {
      cop.mode = 'gone';
      return;
    }
    cop.target = p;
    const down = !p.riding && !p.finished;
    if (down) {
      // pull over next to the downed rider and arrest (requires lateral proximity too!)
      const dz = p.rz - r.z;
      const want = clamp(dz * 0.7, 0, r.top);
      r.ctl.throttle = r.v < want ? 1 : 0;
      r.ctl.brake = r.v > want + 1 ? 1 : 0;
      r.ai.targetX = clamp(p.rx + (p.rx > 0 ? -1.4 : 1.4), -12.5, 12.5);
      if (
        p.isHuman &&
        Math.abs(dz) < 9 &&
        Math.abs(p.rx - r.x) < 3.8 &&
        r.v < 14 &&
        p.state !== 'busted' &&
        p.state !== 'wreck' &&
        !p.wrecked &&
        this.authority &&
        p.bustCool <= 0
      ) {
        p.state = 'busted';
        p.st = 0;
        p.v = 0;
        p.bustCool = 1.8;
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
    for (let i = 0; i < this.racers.length; i++) {
      const o = this.racers[i];
      if (o === r || !o.riding || o.out) continue;
      if (o.isCop && o.cop.mode === 'wait') continue;
      const d = Math.abs(o.z - r.z) + Math.abs(o.x - r.x) * 0.5;
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best ? (best.x > r.x ? 1 : -1) : 1;
  }

  // a person's press: if the last swing is still finishing, this one follows it
  tryAttack(r, side, kick, charge) {
    r.tapT = 0;
    if (this.startAttack(r, side, kick, charge) || !this.started) return;
    r.tapT = 0.18;
    r.tapSide = side;
    r.tapKick = kick;
    r.tapCharge = charge;
  }

  startAttack(r, side, kick, charge = 0) {
    if (r.remote) r.blockT = 0;
    const coolLimit = r.remote ? 0.09 : 0;
    if (r.atk || r.cool > coolLimit || !r.riding || r.air || r.blockT > 0) return false;
    const w = r.weapon && !kick ? WEAPONS[r.weapon] : null;
    const kind = kick ? 'kick' : w ? 'swing' : 'punch';
    const time = kick ? KICK.time : w ? w.time : PUNCH.time;
    const c = clamp(charge, 0, 1);
    r.atk = {
      side,
      kind,
      charge: c,
      t: 0,
      time,
      at: time * (kind === 'kick' ? 0.4 : kind === 'swing' ? 0.5 : 0.42),
      done: false,
    };
    this.emit('swing', { r, kind, side, charge: c });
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
    const spec = w || (k.kind === 'kick' ? KICK : PUNCH);
    // a little extra reach against riders whose position comes over the network
    const reach = spec.reach + (r.remote ? 0.3 : 0);
    let best = null,
      bs = Infinity;
    for (let i = 0; i < this.racers.length; i++) {
      const o = this.racers[i];
      if (o === r || !o.riding || o.out) continue;
      if (o.isCop && o.cop.mode === 'wait') continue;
      if (Math.abs(r.yb - o.yb) > 1.3) continue;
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

    // weapon clash when both swing weapons (or simultaneous non-steal strikes), never blocking bare-hand steals
    const canClash =
      (r.weapon && o.weapon) ||
      (k.kind !== 'punch' && o.atk && o.atk.kind !== 'punch' && Math.abs(o.atk.t - o.atk.at) < 0.12);
    if (o.atk && !o.atk.done && o.atk.side === -k.side && canClash) {
      o.atk.done = true;
      const sep = -k.side * 2.6;
      if (!r.remote) r.push += sep;
      if (!o.remote) o.push -= sep;
      r.shockT = Math.max(r.shockT, 0.28);
      o.shockT = Math.max(o.shockT, 0.28);
      this.emit('clash', { r, o, x: (r.x + o.x) * 0.5, z: (r.z + o.z) * 0.5, side: k.side, sep: 2.6 });
      return;
    }

    const chg = 1 + (k.charge || 0) * 0.5;
    const spdMul = 1 + clamp(Math.max(0, r.v - o.v) / 35, 0, 0.35);
    let dmg = spec.dmg * chg * spdMul;
    let bikeDmg = spec.bikeDmg * chg;
    if (r.ai && !r.isHuman) {
      dmg *= r.ai.dmgMul;
      bikeDmg *= r.ai.dmgMul;
    }
    let push = (k.side * spec.push * (1 + (k.charge || 0) * 0.45)) / o.weight;
    if (o.wheelie > 0.65) {
      push *= 1.45;
      o.shockT = Math.max(o.shockT, 0.5);
    }

    // block / guard reduces damage & shoves, blocks steal
    if (o.blockT > 0) {
      dmg *= 0.25;
      bikeDmg *= 0.25;
      push *= 0.45;
      const appliedBikeDmg = bikeDmg * (o.isHuman ? 1 : 0.75);
      o.health = Math.max(0, o.health - dmg);
      o.dmg += appliedBikeDmg;
      o.hitT = 0.2;
      o.lastHitBy = r;
      o.lastHitAt = this.time;
      o.shockT = Math.max(o.shockT, 0.15);
      r.shockT = Math.max(r.shockT, 0.22);
      const rPush = -k.side * 1.4;
      if (!o.remote) o.push += push;
      if (!r.remote) r.push += rPush;
      const bikeWrecked = o.dmg >= o.armor && !o.isCop;
      const ko = o.health <= 0 || bikeWrecked;
      this.emit('block', {
        r,
        o,
        side: k.side,
        dmg,
        bikeDmg: appliedBikeDmg,
        h: o.health,
        push,
        rPush,
        wrecked: bikeWrecked,
        ko,
      });
      if (ko) {
        o.koBy = r;
        if (r.isHuman && !o.isCop) r.ko++;
        if (r.isHuman && o.isCop && !o.copBountyPaid) {
          o.copBountyPaid = true;
          r.copKos++;
          const bounty = 250 + this.level * 100;
          r.bounty += bounty;
          this.emit('copKo', { r, o, bounty });
        }
        if (o.weapon && !o.isCop) this.dropWeapon(o, k.side);
        if (o.remote) o.koLockAt = this.time + 0.55;
        this.crash(o, bikeWrecked ? 'wall' : 'ko', k.side);
        if (bikeWrecked) {
          o.wrecked = true;
          if (o.remote) o.out = true;
        }
        this.emit('ko', { r, o, steal: null, side: k.side });
      }
      return;
    }

    // punch someone mid wind-up and the weapon is yours
    let steal = null;
    if (k.kind === 'punch' && !r.weapon && o.atk && o.atk.kind === 'swing' && !o.atk.done && o.weapon) {
      steal = r.weapon = o.weapon;
      o.weapon = null;
      o.atk = null;
      r.steals++;
      this.emit('steal', { r, o, weapon: steal });
    }

    const appliedBikeDmg = bikeDmg * (o.isHuman ? 1 : 0.75);
    o.health = Math.max(0, o.health - dmg);
    o.dmg += appliedBikeDmg;
    o.hitT = 0.3;
    o.lastHitBy = r;
    o.lastHitAt = this.time;
    o.charge = 0;
    o.chargeSide = 0;
    o.shockT = Math.max(o.shockT, spec.shock);
    if (o.isHuman) o.hitCool = 0.6;
    const slow = k.kind === 'kick' ? 0.95 : 0.985;
    if (!o.remote) {
      o.push += push;
      o.v *= slow;
    }
    if (o.ai && !o.isHuman) {
      o.ai.angry = r;
      o.ai.angryT = 6;
    }
    if (o.isCop) {
      o.cop.angry = r;
      o.cop.angryT = 10;
    }

    const bikeWrecked = o.dmg >= o.armor && !o.isCop;
    const ko = o.health <= 0 || bikeWrecked;
    if (ko && k.kind === 'punch' && !r.weapon && o.weapon) {
      steal = r.weapon = o.weapon;
      o.weapon = null;
      r.steals++;
    }
    this.emit('hit', {
      r,
      o,
      kind: k.kind,
      weapon: w ? r.weapon : null,
      dmg,
      charge: k.charge || 0,
      bikeDmg: appliedBikeDmg,
      wrecked: bikeWrecked,
      push,
      slow,
      side: k.side,
      health: o.health,
    });
    if (ko) {
      o.koBy = r;
      if (r.isHuman && !o.isCop) r.ko++;
      if (r.isHuman && o.isCop && !o.copBountyPaid) {
        o.copBountyPaid = true;
        r.copKos++;
        const bounty = 250 + this.level * 100;
        r.bounty += bounty;
        this.emit('copKo', { r, o, bounty });
      }
      if (o.weapon && !o.isCop) this.dropWeapon(o, k.side);
      if (o.remote) o.koLockAt = this.time + 0.55;
      this.crash(o, bikeWrecked ? 'wall' : 'ko', k.side);
      if (bikeWrecked) {
        o.wrecked = true;
        if (o.remote) o.out = true;
      }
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
        if (Math.abs(a.yb - b.yb) > 1.3) continue;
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
            const fv = front.v;
            if (!front.remote) front.v += rel * 0.35 * (back.weight / front.weight);
            if (!back.remote) {
              back.v = Math.max(0, fv - 0.5);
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
          if (a.rubCool <= 0 || b.rubCool <= 0) {
            a.rubCool = b.rubCool = 0.18;
            this.emit('rub', { r: a, o: b });
          }
        }
      }
    }

    // traffic via O(log N) spatial lane scan
    const t = this.track;
    for (let i = 0; i < rs.length; i++) {
      const r = rs[i];
      if (r.out || r.remote || r.finished) continue;
      const z = r.riding ? r.z : r.rz;
      const ground = t.heightAt(z);
      const airH = r.riding ? r.yb - ground : r.ry - ground;
      this.traffic.forEachNear(z - 8, z + 24, (c) => {
        const dz = z - c.z;
        const rx = r.riding ? r.x : r.rx;
        // mark brake lights when a rider is close ahead in the same lane
        if (c.v > 0 && dz > 0 && dz < 22 && Math.abs(rx - c.x) < c.wid * 0.5 + 0.7) c.braking = true;
        if (dz > c.len / 2 + 1.2 || dz < -c.len / 2 - 1.2) return false;
        const carH = c.type === 'truck' ? 2.8 : 1.7;
        if (airH >= carH) return false;
        if (r.riding) {
          if (Math.abs(r.x - c.x) > c.wid / 2 + 0.35) return false;
          if (r.safeT > 0) return false;
          const rel = r.v - c.v;
          if (Math.abs(rel) > 9) {
            this.crash(r, 'car', Math.sign(r.x - c.x) || 1, Math.max(0, -c.v * 0.5));
            return true;
          }
          // side graze deflects laterally instead of snapping to bumper
          if (Math.abs(dz) < c.len / 2 + 0.2) {
            const side = Math.sign(r.x - c.x) || 1;
            r.x = c.x + side * (c.wid / 2 + 0.42);
            r.push += side * 2.5;
            r.v *= 0.94;
            r.dmg += 0.4;
            if (r.rubCool <= 0) {
              r.rubCool = 0.2;
              this.emit('rub', { r, o: null });
            }
          } else if (rel > 0) {
            r.v = Math.max(0, c.v - 1);
            r.z = c.z - c.len / 2 - 1.0;
          } else {
            r.z = c.z + c.len / 2 + 1.0;
            r.v = c.v + 1;
          }
        } else if (r.state !== 'fly' && r.state !== 'mount' && r.state !== 'busted' && r.state !== 'wreck') {
          if (Math.abs(r.rx - c.x) > c.wid / 2 + 0.3 || Math.abs(dz) > c.len / 2 + 0.5) return false;
          r.state = 'fly';
          r.st = 0;
          r.rvz = c.v * 0.6;
          r.rvx = (Math.sign(r.rx - c.x) || 1) * 4;
          r.rvy = 4;
          r.rz = c.z + Math.sign(c.v) * (c.len / 2 + 0.6);
          r.rspin = 8;
          r.rspinY = 5;
          r.rspinZ = 4;
          r.injuries++;
          if (r.isHuman && this.authority) r.health = Math.max(1, r.health - 15);
          this.emit('runover', { r });
          return true;
        }
        return false;
      });
    }

    // horns for the local rider via O(log N) scan
    const p = this.local;
    if (p && p.riding) {
      this.traffic.forEachNear(p.z - 25, p.z + 70, (c) => {
        if (c.honk > 0 || Math.abs(c.x - p.x) > 2.5) return false;
        const dz = c.z - p.z;
        if ((c.v < 0 && dz > 0 && dz < 70) || (c.v > 0 && dz < 0 && dz > -25 && c.v > p.v)) {
          c.honk = 4;
          this.emit('horn', { c });
        }
        return false;
      });
    }
  }

  rank() {
    const f = this._rankScratch;
    f.length = 0;
    let dnfPlace = 0;
    for (let i = 0; i < this.field.length; i++) {
      const r = this.field[i];
      const active = !r.out && r.state !== 'wreck' && r.state !== 'busted';
      if (active || r.finished) f.push(r);
      else dnfPlace++;
    }
    f.sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished) return a.finishTime - b.finishTime;
      return b.progress - a.progress;
    });
    for (let i = 0; i < f.length; i++) f[i].place = i + 1;
    if (dnfPlace > 0) {
      for (let i = 0; i < this.field.length; i++) {
        const r = this.field[i];
        if (!r.finished && (r.out || r.state === 'wreck' || r.state === 'busted')) r.place = this.field.length;
      }
    }
    if (this.local) {
      let near = Infinity;
      for (let i = 0; i < this.cops.length; i++) {
        const c = this.cops[i];
        if (c.cop.mode === 'chase' && !c.out) near = Math.min(near, Math.abs(c.z - this.local.progress));
      }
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
      return {
        id: r.id,
        name: r.name,
        time,
        dnf,
        why,
        human: r.isHuman,
        ko: r.ko,
        steals: r.steals || 0,
        copKos: r.copKos || 0,
        bounty: r.bounty || 0,
      };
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
    for (let i = 0; i < this.racers.length; i++) {
      const o = this.racers[i];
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
