// The player's truck: a cab-over tractor with an articulated trailer.
// Physics is kinematic (no-slip bicycle model + trailer that follows the kingpin) with a proper
// engine/gearbox/brake model, so weight and hills matter.
import * as THREE from 'three';
import { clamp, lerp, wrapAngle } from './util.js';

const G = 9.81;
const WHEEL_R = 0.52;
const L1 = 3.8; // tractor wheelbase
const KINGPIN = 0.35; // fifth wheel ahead of the rear axle
const RATIOS = [14.9, 11.7, 9.0, 7.1, 5.6, 4.4, 3.4, 2.6, 2.0, 1.6, 1.26, 1.0];
const REVERSE = 10.5;
const FINAL = 2.85;
const IDLE = 620,
  REDLINE = 2100;
const MAX_STEER = 0.62;
// Real trucks take a minute to reach highway speed with a full load: more fun with a bit more go.
const POWER_BOOST = 1.6;
const SHIFT_UP = 0.25,
  SHIFT_DOWN = 0.2; // seconds without drive during a gear change
const TRACTOR_MASS = 8200;
export const TANK = 500;
export const ENGINES = [
  { name: 'HX 420', hp: 420, torque: 2100, price: 0 },
  { name: 'HX 500', hp: 500, torque: 2500, price: 18000 },
  { name: 'HX 580', hp: 580, torque: 2900, price: 42000 },
  { name: 'HX 660 V8', hp: 660, torque: 3300, price: 80000 },
];
export const PAINTS = [
  '#c8322f',
  '#f2f2ef',
  '#1f4f9c',
  '#1d1f22',
  '#e8a317',
  '#2f8f4e',
  '#6b3fa0',
  '#e46f1b',
  '#4a5b6c',
  '#8fb8d8',
];

function torqueCurve(rpm, peak) {
  // flat peak 1000–1450 rpm, falling off either side
  if (rpm < 1000) return peak * (0.62 + 0.38 * clamp((rpm - IDLE) / (1000 - IDLE), 0, 1));
  if (rpm < 1450) return peak;
  return peak * Math.max(0.15, 1 - ((rpm - 1450) / (REDLINE - 1450)) * 0.45 - Math.max(0, rpm - REDLINE) / 200);
}

export const TRAILERS = {
  box: { length: 13.6, L2: 10.0, mass: 6800 },
  reefer: { length: 13.6, L2: 10.0, mass: 7600 },
  tanker: { length: 12.8, L2: 9.6, mass: 6200 },
  flatbed: { length: 13.6, L2: 10.0, mass: 5600 },
  container: { length: 12.6, L2: 9.6, mass: 4800 },
};

export class Truck {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.x = 0;
    this.z = 0;
    this.y = 0;
    this.heading = 0;
    this.v = 0; // signed speed along heading, m/s
    this.steer = 0; // front wheel angle, + = right
    this.gear = 1; // -1 reverse, 1..12
    this.rpm = IDLE;
    this.shift = 0; // time left in a gear change
    this.throttle = 0;
    this.brake = 0;
    this.fuel = TANK;
    this.damage = 0; // 0..1 truck wear
    this.engineIdx = opts.engine || 0;
    this.paint = opts.paint || PAINTS[0];
    this.lights = false;
    this.indicator = 0; // -1 left, 1 right
    this.cruise = 0; // target speed m/s, 0 = off
    this.parking = false;
    this.wasParking = false;
    this.hazard = false;
    this.trailer = null;
    this.articulation = 0;
    this.jackknife = false;
    this.jakeActive = false;
    this.reverseHold = 0;
    this.pitch = 0;
    this.roll = 0;
    this.offroad = false;
    this.surface = null;
    this.scrape = 0; // 0..1 for sound
    this.events = []; // 'crash', 'airbrake', 'hitch' ... consumed by the game
    this.distance = 0;
    this.wheelSpin = 0;
    this.time = 0;
    this.model = buildTractor(this.paint);
    scene.add(this.model.root);
  }

  get engine() {
    return ENGINES[this.engineIdx];
  }
  get mass() {
    return TRACTOR_MASS + (this.trailer ? this.trailer.spec.mass + this.trailer.cargoMass : 0);
  }
  get speedKmh() {
    return Math.abs(this.v) * 3.6;
  }
  get fwdX() {
    return Math.sin(this.heading);
  }
  get fwdZ() {
    return Math.cos(this.heading);
  }

  setPaint(hex) {
    this.paint = hex;
    this.model.paint.color.set(hex);
  }

  // put the truck somewhere (rear axle at x,z), trailer straight behind
  place(x, z, heading) {
    this.x = x;
    this.z = z;
    this.heading = heading;
    this.v = 0;
    this.steer = 0;
    this.gear = 1;
    this.cruise = 0;
    if (this.trailer) this.straightenTrailer();
    this.prevCircles = null;
  }
  straightenTrailer() {
    const t = this.trailer;
    t.heading = this.heading;
    const kx = this.x + this.fwdX * KINGPIN,
      kz = this.z + this.fwdZ * KINGPIN;
    t.ax = kx - Math.sin(t.heading) * t.spec.L2;
    t.az = kz - Math.cos(t.heading) * t.spec.L2;
  }

  attachTrailer(job) {
    this.detachTrailer();
    const spec = TRAILERS[job.trailer];
    const model = buildTrailer(job);
    this.scene.add(model.root);
    this.trailer = {
      spec,
      job,
      model,
      cargoMass: job.weight * 1000,
      heading: this.heading,
      ax: 0,
      az: 0,
      y: 0,
      pitch: 0,
      roll: 0,
    };
    this.straightenTrailer();
  }
  detachTrailer() {
    if (!this.trailer) return;
    const { root, disposables } = this.trailer.model;
    this.scene.remove(root);
    root.traverse((o) => {
      if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
    });
    if (disposables) for (const d of disposables) d.dispose();
    this.trailer = null;
  }

  // circles approximating the rig for collisions: [x, z, r, part, offsetAlong]
  circles() {
    const out = [];
    const fx = this.fwdX,
      fz = this.fwdZ;
    for (const o of [-1.0, 1.4, 3.85]) out.push([this.x + fx * o, this.z + fz * o, 1.25, 0, o]);
    if (this.trailer) {
      const t = this.trailer,
        tx = Math.sin(t.heading),
        tz = Math.cos(t.heading);
      const kx = this.x + fx * KINGPIN,
        kz = this.z + fz * KINGPIN;
      const n = 6,
        len = t.spec.length - 1.3 - 1.2;
      for (let k = 0; k < n; k++) {
        const o = 0.2 - (len * k) / (n - 1);
        out.push([kx + tx * o, kz + tz * o, 1.3, 1, o]);
      }
    }
    return out;
  }

  // input: { steer -1..1 (+right), throttle 0..1, brake 0..1, handbrake bool }
  update(dt, input, world) {
    this.time += dt;
    this.stepDt = dt;
    const M = this.mass;
    const eng = this.engine;
    const power = (1 - Math.max(0, this.damage - 0.5) * 0.8) * (this.fuel > 0 ? 1 : 0);

    // --- pedals: S brakes, then reverses once stopped (and W the other way round)
    let thr = input.throttle,
      brk = input.brake;
    const stopped = Math.abs(this.v) < 0.4;
    if (this.gear > 0) {
      if (stopped && brk > 0.5 && thr < 0.1) {
        this.reverseHold += dt;
        if (this.reverseHold > 0.25) {
          this.gear = -1;
          this.reverseHold = 0;
        }
      } else this.reverseHold = 0;
    } else {
      [thr, brk] = [brk, thr];
      if (stopped && brk > 0.5 && thr < 0.1) {
        this.reverseHold += dt;
        if (this.reverseHold > 0.25) {
          this.gear = this.startGear();
          this.reverseHold = 0;
        }
      } else this.reverseHold = 0;
    }
    // cruise control
    if (this.cruise > 0) {
      if (input.brake > 0.05 || this.gear < 0 || input.handbrake) this.cruise = 0;
      else if (thr < 0.05) {
        const err = this.cruise - this.v;
        thr = clamp(err * 0.6 + 0.35, 0, 1);
        if (err < -1.5) brk = clamp(-err * 0.15, 0, 0.4);
      }
    }
    if (input.handbrake) brk = 1;
    // speed limiter
    const vmax = this.gear < 0 ? 3.6 : 25;
    if (Math.abs(this.v) > vmax) thr = 0;
    else if (Math.abs(this.v) > vmax - 1) thr *= vmax - Math.abs(this.v);
    this.throttle = lerp(this.throttle, thr, 1 - Math.exp(-dt * 8));
    this.brake = brk;
    this.parking = !!input.handbrake;
    if (this.parking !== this.wasParking) {
      this.events.push('park');
      this.wasParking = this.parking;
    }

    // --- gearbox
    const ratio = this.gear < 0 ? REVERSE : RATIOS[this.gear - 1];
    const wheelRpm = (Math.abs(this.v) / (2 * Math.PI * WHEEL_R)) * 60;
    const rawRpm = wheelRpm * ratio * FINAL; // engine speed if the clutch were fully engaged
    let rpm = rawRpm;
    const clutch = rpm < 900;
    if (clutch) rpm = Math.max(rpm, IDLE + this.throttle * 650);
    if (this.shift > 0) {
      this.shift -= dt;
      rpm = lerp(this.rpm, Math.max(IDLE, rpm), 0.2);
    }
    this.rpm = lerp(this.rpm, clamp(rpm, IDLE - 40, REDLINE + 120), 1 - Math.exp(-dt * 12));
    if (this.gear > 0 && this.shift <= 0) {
      // off the throttle (coasting, braking) hold the gear for engine braking; only shift up near the redline
      const up = this.throttle < 0.1 ? 1850 : 1380 + this.throttle * 320,
        down = this.throttle > 0.85 ? 1050 : 880;
      if (stopped && this.gear > this.startGear()) this.gear = this.startGear();
      else if (rawRpm > up && this.gear < 12 && this.v > 0 && brk < 0.1) {
        let g = this.gear + 1;
        // skip a gear when lightly loaded
        if (g < 12 && M < 22000 && this.throttle < 0.9 && wheelRpm * RATIOS[g] * FINAL > 1100) g++;
        this.gear = g;
        this.shift = SHIFT_UP;
      } else if (rawRpm < down && this.gear > 1) {
        // after hard braking drop several gears at once, to the one that puts the engine back in its band
        let g = this.gear - 1;
        while (g > 1 && wheelRpm * RATIOS[g - 1] * FINAL < 1150) g--;
        this.gear = g;
        this.shift = SHIFT_DOWN;
      }
    }

    // --- forces
    const slope = this.slope || 0; // sin of the road angle, + = uphill
    let drive = 0;
    if (this.shift <= 0 && this.throttle > 0.01 && power > 0) {
      const tq = torqueCurve(this.rpm, eng.torque) * this.throttle * power * POWER_BOOST;
      drive = (tq * ratio * FINAL * 0.9) / WHEEL_R;
      const grip = (this.offroad ? 0.5 : 0.8) * G * (TRACTOR_MASS + 0.4 * (M - TRACTOR_MASS));
      drive = Math.min(drive, grip) * (this.gear < 0 ? -1 : 1);
      // power limit (hp)
      const pmax = eng.hp * 745.7 * power * POWER_BOOST;
      if (Math.abs(this.v) > 1) drive = clamp(drive, -pmax / Math.abs(this.v), pmax / Math.abs(this.v));
    }
    const grav = -M * G * slope;
    const brakeDecel = 6.2 * clamp(26000 / M, 0.62, 1.15);
    let resist = brk * brakeDecel * M;
    if (stopped && this.throttle < 0.05) resist += 0.35 * brakeDecel * M; // hill hold
    resist += (this.offroad ? 0.05 : 0.0075) * M * G;
    resist += 0.5 * 1.2 * (this.trailer ? 6.2 : 4.6) * this.v * this.v;
    this.jakeActive =
      this.throttle < 0.05 &&
      this.gear > 0 &&
      !clutch &&
      this.shift <= 0 &&
      this.rpm > 1050 &&
      this.brake > 0.05 &&
      this.v > 3;
    if (this.throttle < 0.05 && this.gear > 0 && !clutch && this.shift <= 0) resist += 2500 + this.rpm * 3.2; // engine brake
    const push = drive + grav;
    if (stopped && Math.abs(push) <= resist + 1) {
      this.v = 0;
    } else {
      let v = this.v + (push / M) * dt;
      const dv = (resist / M) * dt;
      if (Math.abs(v) <= dv) v = 0;
      else v -= Math.sign(v) * dv;
      this.v = v;
    }
    if (this.wasMoving && Math.abs(this.v) < 0.05 && brk > 0.3) this.events.push('airbrake');
    this.wasMoving = Math.abs(this.v) > 0.6;

    // --- steering: the faster you go, the less lock you get (keeps lateral grip believable)
    const av = Math.abs(this.v);
    const latMax = 3.6;
    const speedLock = av > 1 ? Math.atan((L1 * latMax) / (av * av)) : MAX_STEER;
    const lock = Math.min(MAX_STEER, speedLock * 1.1);
    const target = clamp(input.steer, -1, 1) * lock;
    const rate = (input.analog ? 3 : 1.25) * (0.5 + lock);
    this.steer += clamp(target - this.steer, -rate * dt, rate * dt);

    // --- move the tractor (rear axle) and the trailer
    const prevX = this.x,
      prevZ = this.z;
    this.heading = wrapAngle(this.heading - ((this.v * Math.tan(this.steer)) / L1) * dt);
    this.x += this.fwdX * this.v * dt;
    this.z += this.fwdZ * this.v * dt;
    this.followTrailer();
    this.collide(world, dt);
    const moved = Math.hypot(this.x - prevX, this.z - prevZ);
    this.distance += moved;
    this.wheelSpin += (this.v * dt) / WHEEL_R;

    // --- ground following
    this.updateHeights(world, dt);

    // --- fuel
    const burn = 0.012 + 0.42 * this.throttle * (this.rpm / 1800) * (0.6 + (0.4 * M) / 40000) * (eng.hp / 500);
    this.fuel = Math.max(0, this.fuel - burn * dt);
    this.scrape = Math.max(0, this.scrape - dt * 3);
  }

  startGear() {
    return this.mass < 18000 ? 3 : this.mass < 30000 ? 2 : 1;
  }

  followTrailer() {
    const t = this.trailer;
    if (!t) {
      this.articulation = 0;
      this.jackknife = false;
      return;
    }
    const kx = this.x + this.fwdX * KINGPIN,
      kz = this.z + this.fwdZ * KINGPIN;
    let dx = kx - t.ax,
      dz = kz - t.az;
    const d = Math.hypot(dx, dz) || 1;
    t.heading = Math.atan2(dx / d, dz / d);
    // jackknife limit
    let art = wrapAngle(t.heading - this.heading);
    const lim = 1.4;
    if (Math.abs(art) > lim) {
      t.heading = this.heading + Math.sign(art) * lim;
      art = Math.sign(art) * lim;
      this.jackknife = true;
      this.scrape = 1;
      if (Math.abs(this.v) > 1.5) this.v *= Math.pow(0.97, (this.stepDt || 1 / 60) * 60);
    } else {
      this.jackknife = Math.abs(art) > 1.05;
    }
    this.articulation = art;
    t.ax = kx - Math.sin(t.heading) * t.spec.L2;
    t.az = kz - Math.cos(t.heading) * t.spec.L2;
  }

  collide(world, _dt) {
    const col = world.colliders;
    for (let iter = 0; iter < 2; iter++) {
      for (const [cx, cz, r, part, off] of this.circles()) {
        const hit = col.resolve(cx, cz, r);
        if (!hit) continue;
        this.applyHit(hit.nx, hit.nz, hit.depth, part, off, iter === 0);
      }
    }
    // stay on the map
    const lim = world.playHalf;
    if (Math.abs(this.x) > lim || Math.abs(this.z) > lim) {
      this.x = clamp(this.x, -lim, lim);
      this.z = clamp(this.z, -lim, lim);
      this.v *= 0.5;
      this.followTrailer();
    }
  }

  // push the rig out of something it hit. part 0 = tractor, 1 = trailer
  applyHit(nx, nz, depth, part, off, report) {
    let dirX = this.fwdX,
      dirZ = this.fwdZ;
    if (part === 1) {
      dirX = Math.sin(this.trailer.heading);
      dirZ = Math.cos(this.trailer.heading);
    }
    const along = dirX * nx + dirZ * nz;
    // velocity of the contact point into the obstacle
    const vn = this.v * along;
    if (part === 0 || Math.abs(along) > 0.55) {
      this.x += nx * depth;
      this.z += nz * depth;
      if (vn < 0) this.v *= Math.abs(along) > 0.6 ? 0.15 : 1 - Math.abs(along) * 0.7;
      this.followTrailer();
    } else {
      // side hit on the trailer: swing it about the kingpin
      const t = this.trailer;
      t.ax += nx * depth * 1.1;
      t.az += nz * depth * 1.1;
      this.followTrailer();
      if (Math.abs(this.v) > 0.5) this.v *= Math.pow(0.9, (this.stepDt || 1 / 60) * 60);
      this.scrape = Math.max(this.scrape, 0.6);
    }
    const impact = Math.max(0, -vn);
    if (report && impact > 1.8) this.crash(impact);
    else if (report && Math.abs(this.v) > 0.5) this.scrape = Math.max(this.scrape, 0.5);
  }

  crash(impact) {
    this.cruise = 0;
    const dmg = (impact - 1.5) * 0.012;
    this.damage = clamp(this.damage + dmg, 0, 1);
    if (this.trailer)
      this.trailer.job.cargoDamage = clamp(
        (this.trailer.job.cargoDamage || 0) + dmg * (this.trailer.job.fragile ? 2.5 : 1.2),
        0,
        1,
      );
    this.events.push({ type: 'crash', impact });
  }

  updateHeights(world, dt) {
    const fx = this.fwdX,
      fz = this.fwdZ,
      rx = -fz,
      rz = fx;
    const h = (x, z) => world.heightAt(x, z);
    const yr = h(this.x, this.z),
      yf = h(this.x + fx * L1, this.z + fz * L1);
    const yl = h(this.x + fx * 1.9 - rx * 1.1, this.z + fz * 1.9 - rz * 1.1),
      yri = h(this.x + fx * 1.9 + rx * 1.1, this.z + fz * 1.9 + rz * 1.1);
    const k = 1 - Math.exp(-dt * 14);
    const snap = !this.yInit;
    this.y = snap ? yr : lerp(this.y, yr, k);
    this.yInit = true;
    this.pitch = snap ? Math.atan2(yf - yr, L1) : lerp(this.pitch, Math.atan2(yf - yr, L1), k);
    this.roll = snap ? Math.atan2(yri - yl, 2.2) * 0.8 : lerp(this.roll, Math.atan2(yri - yl, 2.2) * 0.8, k);
    const s = world.surfaceAt(this.x + fx * 1.9, this.z + fz * 1.9);
    this.surface = s;
    this.offroad = !s.kind;
    let slope = Math.sin(this.pitch) * TRACTOR_MASS;
    const t = this.trailer;
    if (t) {
      const ty = h(t.ax, t.az);
      const ky = this.y + Math.sin(this.pitch) * KINGPIN;
      t.y = snap ? ty : lerp(t.y ?? ty, ty, k);
      t.ky = ky;
      t.pitch = Math.atan2(ky - t.y, t.spec.L2);
      const tx = Math.sin(t.heading),
        tz = Math.cos(t.heading);
      const tl = h(t.ax - -tz * 1.1, t.az - tx * 1.1),
        tr = h(t.ax + -tz * 1.1, t.az + tx * 1.1);
      t.roll = snap ? Math.atan2(tr - tl, 2.2) * 0.6 : lerp(t.roll, Math.atan2(tr - tl, 2.2) * 0.6, k);
      slope += Math.sin(t.pitch) * (t.spec.mass + t.cargoMass) * Math.cos(wrapAngle(t.heading - this.heading));
    }
    this.slope = slope / this.mass;
  }

  // ---------- visuals ----------
  render(_dt, _nightLights) {
    const m = this.model;
    m.root.position.set(this.x, this.y, this.z);
    m.root.rotation.set(0, 0, 0);
    m.root.rotateY(this.heading);
    m.root.rotateX(-this.pitch);
    m.root.rotateZ(-this.roll);
    for (const w of m.wheels) w.rotation.x = this.wheelSpin;
    for (const s of m.steerPivots) s.rotation.y = -this.steer;
    if (m.wheel) m.wheel.rotation.z = this.steer * 6.5;
    if (m.driverHead) {
      m.driverHead.rotation.y = -this.steer * 0.28;
      m.driverHead.rotation.z = this.steer * 0.06;
    }
    if (m.armRig) m.armRig.rotation.z = clamp(this.steer * 1.15, -0.58, 0.58);
    if (m.wiperA && m.wiperB) {
      // subtle live idle sway on wipers only when parked/off: keep resting cleanly at base
      const wOff = 0;
      m.wiperA.rotation.z = 0.06 + wOff;
      m.wiperB.rotation.z = 0.06 + wOff;
    }
    // lights
    const braking = this.brake > 0.1;
    m.brakeMat.emissiveIntensity = braking ? 3.2 : this.lights ? 0.9 : 0.08;
    m.headMat.emissiveIntensity = this.lights ? 3.4 : 0.35;
    m.drlMat.emissiveIntensity = this.lights ? 2.6 : 0.75;
    m.reverseMat.emissiveIntensity = this.gear < 0 ? 2.8 : 0;
    this.blink = Math.floor(this.time * 2.6) % 2 === 0; // the dashboard arrows use this too
    m.indL.emissiveIntensity = this.blink && (this.indicator < 0 || this.hazard) ? 4 : 0;
    m.indR.emissiveIntensity = this.blink && (this.indicator > 0 || this.hazard) ? 4 : 0;
    m.spot.intensity = this.lights ? 140 : 0;
    if (m.dashMat) m.dashMat.emissiveIntensity = this.lights ? 1.15 : 0.78;
    const t = this.trailer;
    if (t) {
      const tm = t.model;
      const kx = this.x + this.fwdX * KINGPIN,
        kz = this.z + this.fwdZ * KINGPIN;
      tm.root.position.set(kx, t.ky ?? this.y, kz);
      tm.root.rotation.set(0, 0, 0);
      tm.root.rotateY(t.heading);
      tm.root.rotateX(-t.pitch);
      tm.root.rotateZ(-t.roll);
      for (const w of tm.wheels) w.rotation.x = this.wheelSpin;
      tm.brakeMat.emissiveIntensity = braking ? 3.2 : this.lights ? 0.9 : 0.08;
      tm.revMat.emissiveIntensity = this.gear < 0 ? 2.8 : 0;
      tm.indL.emissiveIntensity = m.indL.emissiveIntensity;
      tm.indR.emissiveIntensity = m.indR.emissiveIntensity;
    }
  }

  setCabView(on) {
    this.model.exterior.visible = !on;
    this.model.interior.visible = on;
    if (this.model.driverBody) this.model.driverBody.visible = !on;
    if (this.model.cabHands) this.model.cabHands.visible = on;
    if (this.model.extArms) this.model.extArms.visible = !on;
    this.model.cabLight.intensity = on ? 0.9 : 0.18;
  }
}

// ---------- shared helpers & materials ----------
function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
function cyl(r, len, mat, x, y, z, axis = 'x', seg = 16, rTop = r) {
  const g = new THREE.CylinderGeometry(rTop, r, len, seg);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
function extrudeProfile(pts, width, mat, bevel = 0.05) {
  const sh = new THREE.Shape();
  sh.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
  sh.closePath();
  const depth = Math.max(0.04, width - bevel * 2);
  const g = new THREE.ExtrudeGeometry(sh, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 4,
  });
  g.translate(0, 0, -depth / 2);
  g.rotateY(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  return m;
}

const tyreMat = new THREE.MeshStandardMaterial({ color: '#1b1d20', roughness: 0.88, metalness: 0.04 });
const rimMat = new THREE.MeshStandardMaterial({ color: '#d4d9df', roughness: 0.24, metalness: 0.85 });
const hubMat = new THREE.MeshStandardMaterial({ color: '#383d44', roughness: 0.45, metalness: 0.65 });
const darkMat = new THREE.MeshStandardMaterial({ color: '#20242a', roughness: 0.65, metalness: 0.2 });
const rubberMat = new THREE.MeshStandardMaterial({ color: '#16181b', roughness: 0.92, metalness: 0.02 });
const chromeMat = new THREE.MeshStandardMaterial({ color: '#e6eaee', roughness: 0.14, metalness: 0.96 });
const mirrorGlassMat = new THREE.MeshStandardMaterial({ color: '#cfd9e3', roughness: 0.04, metalness: 0.98 });
const glassMat = new THREE.MeshStandardMaterial({
  color: '#1f3344',
  roughness: 0.06,
  metalness: 0.65,
  transparent: true,
  opacity: 0.4,
  depthWrite: false,
});
const lampLensMat = new THREE.MeshStandardMaterial({
  color: '#dce8f2',
  roughness: 0.08,
  metalness: 0.35,
  transparent: true,
  opacity: 0.38,
});

// shared rounded tire & alloy wheel geometries (cached across tractor + all trailers!)
const sharedWheelCache = new Map();
function getWheelGeos(width) {
  const key = width.toFixed(2);
  if (sharedWheelCache.has(key)) return sharedWheelCache.get(key);
  const hw = width / 2;
  const rOut = WHEEL_R;
  const rRim = WHEEL_R * 0.58;
  const pts = [
    new THREE.Vector2(rRim, -hw * 0.94),
    new THREE.Vector2(rOut - 0.09, -hw),
    new THREE.Vector2(rOut, -hw * 0.72),
    new THREE.Vector2(rOut, hw * 0.72),
    new THREE.Vector2(rOut - 0.09, hw),
    new THREE.Vector2(rRim, hw * 0.94),
  ];
  const tyreGeo = new THREE.LatheGeometry(pts, 24);
  tyreGeo.rotateZ(Math.PI / 2);
  tyreGeo.userData.shared = true;
  const rimGeo = new THREE.CylinderGeometry(rRim, rRim, width * 0.92, 20);
  rimGeo.rotateZ(Math.PI / 2);
  rimGeo.userData.shared = true;
  const lipGeo = new THREE.TorusGeometry(rRim * 0.94, 0.022, 8, 24);
  lipGeo.rotateY(Math.PI / 2);
  lipGeo.userData.shared = true;
  const hubGeo = new THREE.CylinderGeometry(rRim * 0.38, rRim * 0.42, width + 0.05, 14);
  hubGeo.rotateZ(Math.PI / 2);
  hubGeo.userData.shared = true;
  const spokeGeo = new THREE.BoxGeometry(0.03, rRim * 0.96, 0.06);
  spokeGeo.userData.shared = true;
  const geos = { tyreGeo, rimGeo, lipGeo, hubGeo, spokeGeo };
  sharedWheelCache.set(key, geos);
  return geos;
}

function wheel(width) {
  const g = new THREE.Group();
  const spin = new THREE.Group();
  const { tyreGeo, rimGeo, lipGeo, hubGeo, spokeGeo } = getWheelGeos(width);
  const t = new THREE.Mesh(tyreGeo, tyreMat);
  t.castShadow = true;
  const r = new THREE.Mesh(rimGeo, rimMat);
  const h = new THREE.Mesh(hubGeo, hubMat);
  spin.add(t, r, h);
  for (const s of [-1, 1]) {
    const lip = new THREE.Mesh(lipGeo, chromeMat);
    lip.position.x = s * (width * 0.46);
    spin.add(lip);
    for (let i = 0; i < 4; i++) {
      const sp = new THREE.Mesh(spokeGeo, hubMat);
      sp.position.x = s * (width * 0.45);
      sp.rotation.x = (i * Math.PI) / 4;
      spin.add(sp);
    }
  }
  g.add(spin);
  g.userData.spin = spin;
  return g;
}

function emissiveMat(color, base = 0.1) {
  return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: base, roughness: 0.35 });
}

// ---------- canvas textures for cab gauges, sat-nav & trailer details ----------
function makeClusterTexture() {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 192;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#090d12';
  ctx.fillRect(0, 0, cv.width, cv.height);
  const drawDial = (cx, cy, r, maxLbl, redStart, col) => {
    ctx.strokeStyle = '#25303d';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI * 0.78, Math.PI * 2.22);
    ctx.stroke();
    ctx.strokeStyle = col;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI * 0.78, Math.PI * (0.78 + redStart * 1.44));
    ctx.stroke();
    ctx.strokeStyle = '#e53935';
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI * (0.78 + redStart * 1.44), Math.PI * 2.22);
    ctx.stroke();
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * (0.78 + (i / 10) * 1.44);
      ctx.strokeStyle = i >= Math.round(redStart * 10) ? '#ff5a4e' : '#d8e2ec';
      ctx.lineWidth = i % 2 === 0 ? 3 : 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 12), cy + Math.sin(a) * (r - 12));
      ctx.lineTo(cx + Math.cos(a) * (r - 2), cy + Math.sin(a) * (r - 2));
      ctx.stroke();
    }
    ctx.fillStyle = '#9db4cc';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(maxLbl, cx, cy + 36);
    // needle
    const na = Math.PI * (0.78 + 0.34 * 1.44);
    ctx.strokeStyle = '#ff981a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(na) * (r - 16), cy + Math.sin(na) * (r - 16));
    ctx.stroke();
    ctx.fillStyle = '#cfd8e3';
    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.fill();
  };
  drawDial(108, 106, 72, 'KM/H', 0.85, '#46b3ff');
  drawDial(404, 106, 72, 'RPM', 0.8, '#ffaa28');
  // center LCD screen
  ctx.fillStyle = '#0e1b2a';
  ctx.fillRect(194, 34, 124, 124);
  ctx.strokeStyle = '#2d4763';
  ctx.lineWidth = 3;
  ctx.strokeRect(194, 34, 124, 124);
  ctx.fillStyle = '#ffaa28';
  ctx.font = 'bold 46px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('D', 256, 86);
  ctx.fillStyle = '#6ce07a';
  ctx.fillRect(210, 102, 92, 10);
  ctx.fillStyle = '#4fb3ff';
  ctx.fillRect(210, 120, 70, 10);
  ctx.fillStyle = '#9bb0c4';
  ctx.font = 'bold 11px sans-serif';
  ctx.fillText('OK · 88°C', 256, 146);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeNavTexture() {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 160;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#18241c';
  ctx.fillRect(0, 0, cv.width, cv.height);
  // subtle map roads
  ctx.strokeStyle = '#4b5560';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(0, 120);
  ctx.lineTo(120, 95);
  ctx.lineTo(256, 42);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(120, 95);
  ctx.lineTo(160, 160);
  ctx.stroke();
  // active route line
  ctx.strokeStyle = '#ffaa1c';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(128, 155);
  ctx.lineTo(120, 95);
  ctx.lineTo(220, 56);
  ctx.stroke();
  // truck arrow
  ctx.fillStyle = '#4fd1ff';
  ctx.beginPath();
  ctx.moveTo(126, 122);
  ctx.lineTo(136, 140);
  ctx.lineTo(116, 140);
  ctx.closePath();
  ctx.fill();
  // top bar
  ctx.fillStyle = '#1d4f9c';
  ctx.fillRect(0, 0, 256, 30);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 16px sans-serif';
  ctx.fillText('GPS · ROUTE ACTIVE', 10, 20);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeDotTapeTexture() {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 16;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#f2f3f5';
  ctx.fillRect(0, 0, 128, 16);
  ctx.fillStyle = '#d92626';
  ctx.fillRect(128, 0, 128, 16);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(10, 1);
  return t;
}

function makeWoodDeckTexture() {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 256;
  const ctx = cv.getContext('2d');
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#6f4e37' : '#654530';
    ctx.fillRect(i * 32, 0, 32, 256);
    ctx.fillStyle = '#472f1f';
    ctx.fillRect(i * 32, 0, 2, 256);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 5);
  return t;
}

function makeCorrugatedTexture(hex) {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 128;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, 512, 128);
  for (let x = 0; x < 512; x += 16) {
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(x, 0, 5, 128);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x + 6, 0, 4, 128);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- sculpted 3D truck driver ----------
function buildDriver() {
  const skinMat = new THREE.MeshStandardMaterial({ color: '#d4a382', roughness: 0.62, metalness: 0.02 });
  const capMat = new THREE.MeshStandardMaterial({ color: '#1b3152', roughness: 0.78 });
  const jacketMat = new THREE.MeshStandardMaterial({ color: '#2b3948', roughness: 0.82 });
  const hivisMat = new THREE.MeshStandardMaterial({ color: '#d8e330', roughness: 0.7, metalness: 0.05 });
  const reflectMat = new THREE.MeshStandardMaterial({ color: '#e2e8ed', roughness: 0.25, metalness: 0.65 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: '#283442', roughness: 0.86 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: '#24211f', roughness: 0.8 });
  const hairMat = new THREE.MeshStandardMaterial({ color: '#3b2c20', roughness: 0.85 });

  // driver sits at x = +0.62 (left-hand drive facing +z)
  const driverBody = new THREE.Group();
  driverBody.position.set(0.62, 0, 3.96);

  // pelvis & thighs on seat cushion
  const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.14, 6, 12), pantsMat);
  pelvis.rotation.z = Math.PI / 2;
  pelvis.position.set(0, 2.52, -0.02);
  driverBody.add(pelvis);
  for (const s of [-1, 1]) {
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.34, 6, 10), pantsMat);
    thigh.rotation.x = Math.PI / 2 - 0.12;
    thigh.position.set(s * 0.115, 2.55, 0.2);
    driverBody.add(thigh);
    const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.32, 6, 10), pantsMat);
    calf.rotation.x = 0.2;
    calf.position.set(s * 0.115, 2.34, 0.42);
    driverBody.add(calf);
  }

  // torso with layered high-vis work vest over dark flannel/jacket
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.185, 0.34, 8, 14), jacketMat);
  torso.scale.set(1.16, 1.0, 0.72);
  torso.position.set(0, 2.81, -0.04);
  torso.rotation.x = 0.08;
  driverBody.add(torso);

  const vest = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.2, 0.36, 16), hivisMat);
  vest.scale.set(1.06, 1, 0.68);
  vest.position.set(0, 2.79, -0.035);
  vest.rotation.x = 0.08;
  driverBody.add(vest);
  // center zipper strip on vest
  const zip = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.365, 0.02), darkMat);
  zip.position.set(0, 2.79, 0.112);
  zip.rotation.x = 0.08;
  driverBody.add(zip);
  // reflective safety stripes on vest
  for (const ry of [2.69, 2.78]) {
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.218, 0.214, 0.032, 16), reflectMat);
    stripe.scale.set(1.07, 1, 0.7);
    stripe.position.set(0, ry, -0.035);
    stripe.rotation.x = 0.08;
    driverBody.add(stripe);
  }
  // blended shoulders & collar
  for (const s of [-1, 1]) {
    const sh = new THREE.Mesh(new THREE.SphereGeometry(0.082, 12, 10), jacketMat);
    sh.scale.set(1.1, 0.85, 0.95);
    sh.position.set(s * 0.205, 2.95, -0.02);
    driverBody.add(sh);
  }
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.11, 0.05, 12), jacketMat);
  collar.position.set(0, 3.01, -0.015);
  driverBody.add(collar);

  // neck & sculpted head turning gently into corners
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.08, 0.13, 12), skinMat);
  neck.position.set(0, 3.07, 0.0);
  driverBody.add(neck);

  const driverHead = new THREE.Group();
  driverHead.position.set(0, 3.19, 0.01);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.128, 16, 14), skinMat);
  skull.scale.set(0.92, 1.08, 1.0);
  driverHead.add(skull);
  // jawline, nose bridge, subtle eyes/brows, ears & hair nape
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.098, 12, 10), skinMat);
  jaw.scale.set(0.88, 0.78, 0.92);
  jaw.position.set(0, -0.065, 0.035);
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.04, 0.04), skinMat);
  nose.position.set(0, -0.008, 0.122);
  nose.rotation.x = -0.22;
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#1b1d20', roughness: 0.2 });
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.013, 8, 8), eyeMat);
    eye.position.set(s * 0.04, 0.018, 0.112);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.009, 0.014), hairMat);
    brow.position.set(s * 0.04, 0.036, 0.114);
    driverHead.add(eye, brow);
  }
  const hairBack = new THREE.Mesh(new THREE.SphereGeometry(0.126, 14, 10), hairMat);
  hairBack.scale.set(0.94, 0.92, 0.9);
  hairBack.position.set(0, 0.01, -0.035);
  driverHead.add(jaw, nose, hairBack);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 8), skinMat);
    ear.scale.set(0.55, 1.0, 0.85);
    ear.position.set(s * 0.116, -0.008, -0.005);
    driverHead.add(ear);
  }
  // trucker cap with slightly raised curved visor brim so face & eyes stay visible
  const capCrown = new THREE.Mesh(new THREE.SphereGeometry(0.134, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), capMat);
  capCrown.scale.set(0.96, 1.0, 1.06);
  capCrown.position.set(0, 0.042, -0.006);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.125, 0.016, 16, 1, false, -1.05, 2.1), capMat);
  brim.position.set(0, 0.058, 0.105);
  brim.rotation.x = -0.06;
  driverHead.add(capCrown, brim);
  driverBody.add(driverHead);

  // articulated arms mathematically anchored shoulder -> elbow -> wrist gripping wheel rim
  const extArms = new THREE.Group();
  extArms.position.set(0.62, 0, 3.96);
  const addLimb = (p0, p1, r, mat) => {
    const a = new THREE.Vector3(...p0),
      b = new THREE.Vector3(...p1);
    const len = a.distanceTo(b);
    const seg = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.02, len - r * 2), 6, 10), mat);
    seg.position.copy(a).add(b).multiplyScalar(0.5);
    seg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
    extArms.add(seg);
  };
  for (const s of [-1, 1]) {
    const sh = [s * 0.21, 2.95, -0.02];
    const el = [s * 0.24, 2.72, 0.16];
    const wr = [s * 0.21, 2.74, 0.42];
    addLimb(sh, el, 0.056, jacketMat);
    addLimb(el, wr, 0.044, skinMat);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), gloveMat);
    hand.position.set(...wr);
    extArms.add(hand);
  }

  // gloved hands on steering wheel rim (visible in cab view V, well below eye line y=3.20!)
  const cabHands = new THREE.Group();
  cabHands.visible = false;
  for (const s of [-1, 1]) {
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), gloveMat);
    hand.scale.set(0.92, 0.78, 1.25);
    hand.position.set(s * 0.215, 0.02, -0.02);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.052, 0.16, 10), jacketMat);
    cuff.rotation.x = Math.PI / 2 - 0.25;
    cuff.position.set(s * 0.225, -0.03, -0.11);
    cabHands.add(hand, cuff);
  }

  return { driverBody, driverHead, extArms, cabHands };
}

export function buildTractor(paintHex) {
  const root = new THREE.Group();
  const exterior = new THREE.Group();
  const interior = new THREE.Group();
  interior.visible = false;
  root.add(exterior, interior);
  const paint = new THREE.MeshStandardMaterial({ color: paintHex, roughness: 0.26, metalness: 0.38 });
  const accentDark = new THREE.MeshStandardMaterial({ color: '#1b1f25', roughness: 0.55, metalness: 0.35 });
  const wheels = [],
    steerPivots = [];

  // ----- chassis (always visible) -----
  root.add(box(1.02, 0.32, 7.1, darkMat, 0, 0.94, 1.8));
  root.add(box(0.86, 0.12, 6.8, darkMat, 0, 0.76, 1.8)); // frame lower lip
  root.add(box(2.5, 0.44, 0.36, chromeMat, 0, 0.92, 5.06)); // chrome bumper
  root.add(box(2.34, 0.14, 0.38, darkMat, 0, 0.7, 5.04)); // lower air dam
  root.add(box(1.56, 0.12, 1.36, darkMat, 0, 1.2, KINGPIN)); // fifth wheel plate
  root.add(box(1.62, 0.08, 0.38, accentDark, 0, 1.18, KINGPIN - 0.72)); // guide ramp

  // dual polished fuel tanks with brushed mounting straps
  for (const s of [1, -1]) {
    root.add(cyl(0.35, 1.52, chromeMat, s * 0.94, 0.92, 1.82, 'z', 20));
    for (const sz of [1.35, 1.82, 2.29]) {
      const strap = new THREE.Mesh(new THREE.TorusGeometry(0.358, 0.022, 8, 20), darkMat);
      strap.position.set(s * 0.94, 0.92, sz);
      root.add(strap);
    }
    // boarding steps under cab doors
    root.add(box(0.28, 0.05, 0.78, chromeMat, s * 1.16, 0.92, 3.8));
    root.add(box(0.26, 0.05, 0.72, chromeMat, s * 1.14, 1.28, 3.8));
  }
  // coiled suzie air lines behind cab
  const hoseRed = new THREE.MeshStandardMaterial({ color: '#c8322a', roughness: 0.6 });
  const hoseBlue = new THREE.MeshStandardMaterial({ color: '#2466b5', roughness: 0.6 });
  root.add(cyl(0.055, 1.0, hoseRed, 0.25, 1.95, 2.38, 'y', 10));
  root.add(cyl(0.055, 1.0, hoseBlue, -0.25, 1.95, 2.38, 'y', 10));
  root.add(box(1.2, 0.08, 0.28, chromeMat, 0, 1.32, 2.32)); // catwalk deck

  // dual vertical chrome exhaust stacks behind cab
  for (const s of [1, -1]) {
    root.add(cyl(0.095, 2.55, chromeMat, s * 1.06, 2.95, 2.58, 'y', 14));
    root.add(cyl(0.115, 1.15, darkMat, s * 1.06, 2.45, 2.58, 'y', 14)); // heat shield
    const tip = cyl(0.092, 0.34, chromeMat, s * 1.06, 4.24, 2.46, 'z', 12);
    tip.rotation.x = 0.55;
    root.add(tip);
  }

  // sculpted rear mudguards & mudflaps
  for (const s of [1, -1]) {
    const arch = new THREE.Mesh(
      new THREE.CylinderGeometry(0.68, 0.68, 0.74, 18, 1, true, -Math.PI / 2, Math.PI),
      rubberMat,
    );
    arch.rotation.z = Math.PI / 2;
    arch.position.set(s * 0.94, WHEEL_R, 0);
    arch.castShadow = true;
    root.add(arch);
    root.add(box(0.68, 0.52, 0.05, rubberMat, s * 0.94, 0.48, -0.78)); // mudflap
  }
  root.add(box(2.44, 0.14, 0.16, darkMat, 0, 0.94, -1.56)); // rear light bar

  // rear lights
  const brakeMat = emissiveMat('#ff2a1a', 0.08);
  const reverseMat = emissiveMat('#ffffff', 0);
  const indL = emissiveMat('#ffa31a', 0),
    indR = emissiveMat('#ffa31a', 0);
  root.add(box(0.32, 0.14, 0.06, brakeMat, 0.94, 0.94, -1.64), box(0.32, 0.14, 0.06, brakeMat, -0.94, 0.94, -1.64));
  root.add(box(0.12, 0.14, 0.06, reverseMat, 0.68, 0.94, -1.64), box(0.12, 0.14, 0.06, reverseMat, -0.68, 0.94, -1.64));
  root.add(box(0.15, 0.14, 0.06, indL, 1.16, 0.94, -1.64), box(0.15, 0.14, 0.06, indR, -1.16, 0.94, -1.64));

  // ----- sculpted aerodynamic cab exterior -----
  // lower skirt / fender block
  exterior.add(box(2.5, 1.12, 2.28, paint, 0, 1.9, 3.88));
  // front & rear walls framing open windshield/windows so driver & interior show clearly!
  exterior.add(box(2.5, 0.34, 2.22, paint, 0, 3.74, 3.86)); // upper roof crown
  exterior.add(box(2.46, 2.38, 0.22, paint, 0, 2.52, 2.86)); // cab rear wall
  exterior.add(box(0.14, 1.18, 0.2, paint, 1.18, 3.04, 4.92), box(0.14, 1.18, 0.2, paint, -1.18, 3.04, 4.92)); // A-pillars
  exterior.add(box(0.14, 1.24, 0.56, paint, 1.18, 3.02, 3.22), box(0.14, 1.24, 0.56, paint, -1.18, 3.02, 3.22)); // B-pillars
  // sloped lower door beltline
  exterior.add(box(0.12, 0.62, 1.22, paint, 1.19, 2.28, 4.18), box(0.12, 0.62, 1.22, paint, -1.19, 2.28, 4.18));
  // sculpted aerodynamic roof fairing / wind deflector
  exterior.add(
    extrudeProfile(
      [
        [2.78, 3.88],
        [4.78, 3.88],
        [4.46, 4.24],
        [2.95, 4.46],
        [2.78, 4.46],
      ],
      2.38,
      paint,
      0.06,
    ),
  );
  // side cab aerodynamic extenders behind B-pillars
  for (const s of [1, -1]) {
    exterior.add(box(0.08, 2.28, 0.42, paint, s * 1.22, 2.75, 2.66));
    // door handles
    exterior.add(box(0.05, 0.06, 0.22, chromeMat, s * 1.26, 2.18, 3.68));
    // front wheel arch flares
    const fArch = new THREE.Mesh(
      new THREE.CylinderGeometry(0.64, 0.64, 0.4, 16, 1, true, -Math.PI / 2, Math.PI),
      darkMat,
    );
    fArch.rotation.z = Math.PI / 2;
    fArch.position.set(s * 1.07, WHEEL_R, L1);
    exterior.add(fArch);
  }
  // sun visor & roof clearance pods + dual chrome air horns
  exterior.add(box(2.44, 0.16, 0.34, accentDark, 0, 3.68, 5.06));
  const headMat = emissiveMat('#fff4dc', 0.35);
  const drlMat = emissiveMat('#e8f4ff', 0.75);
  for (let k = -2; k <= 2; k++) exterior.add(box(0.14, 0.08, 0.1, drlMat, k * 0.32, 4.16, 4.6));
  for (const s of [1, -1]) {
    // dual roof air-horn trumpets
    const horn = cyl(0.065, 0.62, chromeMat, s * 0.78, 4.22, 4.16, 'z', 12, 0.025);
    exterior.add(horn);
  }

  // clear reflective windshield & side door glass
  exterior.add(box(2.22, 1.06, 0.04, glassMat, 0, 3.04, 4.98));
  exterior.add(box(0.04, 0.9, 1.18, glassMat, 1.22, 3.02, 4.18), box(0.04, 0.9, 1.18, glassMat, -1.22, 3.02, 4.18));

  // sculpted chrome grille with recessed honeycomb + louver slats + HX emblem
  exterior.add(box(1.9, 1.08, 0.08, accentDark, 0, 1.9, 5.01));
  for (let k = 0; k < 5; k++) exterior.add(box(1.78, 0.055, 0.05, chromeMat, 0, 1.48 + k * 0.21, 5.06));
  exterior.add(box(0.38, 0.16, 0.06, chromeMat, 0, 2.26, 5.07)); // brand badge plate
  // lower bumper intake
  exterior.add(box(1.42, 0.2, 0.06, accentDark, 0, 0.94, 5.23));

  // multi-element headlamps (housing + LED DRL strip + projector + clear lens + amber indicator)
  for (const s of [1, -1]) {
    exterior.add(box(0.56, 0.24, 0.08, accentDark, s * 0.92, 1.06, 5.22));
    exterior.add(box(0.46, 0.045, 0.04, drlMat, s * 0.92, 1.14, 5.25));
    exterior.add(box(0.24, 0.12, 0.04, headMat, s * 0.85, 1.03, 5.25));
    exterior.add(box(0.52, 0.2, 0.02, lampLensMat, s * 0.92, 1.06, 5.27));
    exterior.add(box(0.14, 0.16, 0.05, s > 0 ? indL : indR, s * 1.21, 1.06, 5.22));
    exterior.add(box(0.06, 0.14, 0.22, s > 0 ? indL : indR, s * 1.26, 2.02, 4.9));
  }

  // aerodynamic dual-arm side mirrors (visible from BOTH exterior & cab view V!)
  for (const s of [1, -1]) {
    root.add(box(0.52, 0.04, 0.04, darkMat, s * 1.44, 3.38, 4.76)); // upper arm at top edge
    root.add(box(0.52, 0.04, 0.04, darkMat, s * 1.44, 2.66, 4.76)); // lower arm at bottom edge
    root.add(box(0.14, 0.56, 0.28, accentDark, s * 1.68, 3.06, 4.76)); // main housing
    root.add(box(0.02, 0.5, 0.24, mirrorGlassMat, s * 1.68, 3.06, 4.615)); // main mirror face
    root.add(box(0.13, 0.2, 0.22, accentDark, s * 1.68, 2.64, 4.76)); // wide-angle pod
    root.add(box(0.02, 0.16, 0.18, mirrorGlassMat, s * 1.68, 2.64, 4.645));
  }

  // windshield wipers at bottom of windscreen (visible in BOTH exterior & cab view V!)
  const makeWiper = (x) => {
    const g = new THREE.Group();
    g.position.set(x, 2.71, 4.99);
    g.add(box(0.62, 0.022, 0.025, rubberMat, -0.3, 0.02, 0));
    g.add(box(0.46, 0.018, 0.02, darkMat, -0.2, 0.01, -0.01));
    root.add(g);
    return g;
  };
  const wiperA = makeWiper(0.95);
  const wiperB = makeWiper(-0.15);

  // wheels
  for (const s of [1, -1]) {
    const pivot = new THREE.Group();
    pivot.position.set(s * 1.03, WHEEL_R, L1);
    const w = wheel(0.34);
    pivot.add(w);
    root.add(pivot);
    steerPivots.push(pivot);
    wheels.push(w.userData.spin);
    const rw = wheel(0.62);
    rw.position.set(s * 0.93, WHEEL_R, 0);
    root.add(rw);
    wheels.push(rw.userData.spin);
  }

  // headlight beam
  const spot = new THREE.SpotLight('#fff2d8', 0, 110, 0.55, 0.5, 1.2);
  spot.position.set(0, 1.3, 5.4);
  spot.target.position.set(0, -2, 30);
  root.add(spot, spot.target);

  // ----- shared cab core: sculpted dashboard, seats, gauges, steering wheel & driver -----
  // visible in BOTH exterior view (through clear glass!) AND cab view V
  const dashMatBase = new THREE.MeshStandardMaterial({ color: '#3f4650', roughness: 0.68, metalness: 0.1 });
  const dashTrim = new THREE.MeshStandardMaterial({ color: '#78818e', roughness: 0.44, metalness: 0.35 });
  const seatMat = new THREE.MeshStandardMaterial({ color: '#333841', roughness: 0.85 });
  const pillarMat = new THREE.MeshStandardMaterial({ color: '#313740', roughness: 0.72 });
  const linerMat = new THREE.MeshStandardMaterial({ color: '#7f8690', roughness: 0.86 });

  // contoured dashboard fascia sweeping across full cab width
  root.add(
    extrudeProfile(
      [
        [4.52, 2.08],
        [5.0, 2.08],
        [5.0, 2.7],
        [4.68, 2.66],
        [4.5, 2.48],
      ],
      2.34,
      dashMatBase,
      0.03,
    ),
  );
  // raised instrument cluster binnacle hood over gauges
  root.add(
    extrudeProfile(
      [
        [4.56, 2.62],
        [4.96, 2.62],
        [4.94, 2.86],
        [4.64, 2.84],
      ],
      0.72,
      pillarMat,
      0.03,
    ),
  );
  root.children[root.children.length - 1].position.x = 0.62;
  // glowing canvas-textured instrument cluster
  const clusterTex = makeClusterTexture();
  const dashMat = new THREE.MeshStandardMaterial({
    map: clusterTex,
    emissiveMap: clusterTex,
    emissive: '#ffffff',
    emissiveIntensity: 0.85,
    roughness: 0.22,
  });
  const clusterFace = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.22), dashMat);
  clusterFace.position.set(0.62, 2.74, 4.555);
  clusterFace.rotation.y = Math.PI;
  clusterFace.rotation.x = 0.22;
  root.add(clusterFace);

  // center console + glowing sat-nav screen + rocker switches + air-brake valves + gear shift
  const navTex = makeNavTexture();
  const navMat = new THREE.MeshStandardMaterial({
    map: navTex,
    emissiveMap: navTex,
    emissive: '#ffffff',
    emissiveIntensity: 0.8,
    roughness: 0.18,
  });
  const navScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.2), navMat);
  navScreen.position.set(0.08, 2.64, 4.56);
  navScreen.rotation.y = Math.PI - 0.16;
  navScreen.rotation.x = 0.2;
  root.add(box(0.36, 0.24, 0.05, pillarMat, 0.08, 2.64, 4.59));
  root.add(navScreen);
  // iconic yellow & red air-brake valves on center dash
  const yellowValve = new THREE.MeshStandardMaterial({ color: '#f2b705', roughness: 0.45 });
  const redValve = new THREE.MeshStandardMaterial({ color: '#d6302a', roughness: 0.45 });
  root.add(box(0.045, 0.045, 0.06, yellowValve, 0.12, 2.46, 4.5));
  root.add(box(0.045, 0.045, 0.06, redValve, 0.04, 2.46, 4.5));
  // low console & sculpted gear shifter
  root.add(box(0.34, 0.44, 0.72, pillarMat, 0.04, 2.15, 4.22));
  root.add(cyl(0.016, 0.46, chromeMat, 0.12, 2.48, 4.24, 'y', 8));
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.046, 12, 10), pillarMat);
  knob.scale.set(0.9, 1.25, 0.9);
  knob.position.set(0.12, 2.72, 4.24);
  root.add(knob);
  // trim strip across passenger dash
  root.add(box(0.96, 0.04, 0.03, dashTrim, -0.58, 2.52, 4.51));

  // sculpted air-ride seats (driver + passenger)
  for (const sx of [0.62, -0.62]) {
    root.add(box(0.56, 0.14, 0.56, seatMat, sx, 2.42, 3.98)); // cushion
    const back = box(0.52, 0.78, 0.14, seatMat, sx, 2.84, 3.74);
    back.rotation.x = -0.1;
    root.add(back);
    root.add(box(0.28, 0.2, 0.12, seatMat, sx, 3.3, 3.69)); // headrest
  }

  // tilted steering column & 4-spoke steering wheel facing the driver cleanly!
  const column = new THREE.Group();
  column.position.set(0.62, 2.67, 4.44);
  column.rotation.x = 0.66; // top tilts forward toward windshield so wheel face aims up at driver
  column.add(cyl(0.052, 0.34, pillarMat, 0, 0, 0.16, 'z', 12)); // shroud
  column.add(box(0.22, 0.025, 0.025, darkMat, 0.14, 0.01, 0.08)); // turn signal stalk
  column.add(box(0.2, 0.025, 0.025, darkMat, -0.13, 0.01, 0.08)); // wiper stalk

  const steering = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.225, 0.024, 12, 36), pillarMat);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.082, 0.05, 16).rotateX(Math.PI / 2), pillarMat);
  const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.055, 12).rotateX(Math.PI / 2), chromeMat);
  steering.add(rim, hub, badge);
  for (const ang of [-0.28, Math.PI + 0.28, -Math.PI * 0.65, -Math.PI * 0.35]) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.036, 0.032), dashTrim);
    spoke.position.set(Math.cos(ang) * 0.11, Math.sin(ang) * 0.11, 0.005);
    spoke.rotation.z = ang;
    steering.add(spoke);
  }
  column.add(steering);
  root.add(column);

  // sculpted 3D driver (full body in exterior views; hands-only in cab view V!)
  const { driverBody, driverHead, extArms, cabHands } = buildDriver();
  const armRig = new THREE.Group();
  armRig.add(cabHands);
  column.add(armRig);
  root.add(driverBody, extArms);

  // ----- cab view V interior shell (hides exterior walls to avoid near-clip/obstruction) -----
  for (const s of [1, -1]) {
    interior.add(box(0.12, 1.15, 0.14, pillarMat, s * 1.18, 3.16, 4.98)); // A-pillar
    interior.add(cyl(0.018, 0.42, dashTrim, s * 1.11, 3.14, 4.9, 'y', 8)); // grab handle
    interior.add(box(0.08, 0.85, 2.1, dashMatBase, s * 1.24, 2.22, 3.9)); // door panel
    interior.add(box(0.14, 0.08, 0.7, pillarMat, s * 1.18, 2.58, 4.05)); // armrest
    interior.add(box(0.08, 1.5, 0.42, pillarMat, s * 1.24, 3.22, 3.05)); // B-pillar
    // sun visors tucked neatly above driver eye line
    interior.add(box(0.68, 0.16, 0.04, linerMat, s * 0.56, 3.63, 4.9));
  }
  interior.add(box(2.5, 0.22, 2.2, linerMat, 0, 4.06, 3.95)); // headliner
  interior.add(box(2.5, 0.14, 0.34, pillarMat, 0, 3.74, 5.0)); // windshield header
  interior.add(box(2.5, 2.8, 0.12, linerMat, 0, 2.7, 2.84)); // rear cab wall

  // lifted soft cab dome light
  const cabLight = new THREE.PointLight('#ffe9ca', 0.18, 3.5, 2);
  cabLight.position.set(0, 3.45, 4.0);
  root.add(cabLight);

  root.traverse((o) => {
    if (o.isMesh) o.castShadow = true;
  });
  interior.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });
  driverBody.traverse((o) => {
    if (o.isMesh) o.castShadow = false;
  });
  cabHands.traverse((o) => {
    if (o.isMesh) o.castShadow = false;
  });

  return {
    root,
    exterior,
    interior,
    driverBody,
    driverHead,
    extArms,
    cabHands,
    armRig,
    wiperA,
    wiperB,
    paint,
    wheels,
    steerPivots,
    wheel: steering,
    brakeMat,
    headMat,
    drlMat,
    reverseMat,
    indL,
    indR,
    dashMat,
    spot,
    cabLight,
  };
}

// livery for box trailers: company name on a white panel
function liveryTexture(job) {
  const cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = 220;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = job.trailer === 'reefer' ? '#f4f6f8' : '#eceae4';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = job.color;
  ctx.fillRect(0, 168, cv.width, 30);
  ctx.beginPath();
  ctx.moveTo(0, 168);
  ctx.lineTo(220, 168);
  ctx.lineTo(120, 0);
  ctx.lineTo(0, 0);
  ctx.fill();
  ctx.fillStyle = '#1d2228';
  ctx.font = 'bold 78px "Segoe UI", Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(job.fromCompany.toUpperCase(), 250, 82, 740);
  ctx.font = '34px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = '#59616b';
  ctx.fillText(
    job.trailer === 'reefer' ? 'TEMPERATURE CONTROLLED · ' + job.cargoName.toUpperCase() : job.cargoName.toUpperCase(),
    254,
    140,
    740,
  );
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function buildTrailer(job) {
  const spec = TRAILERS[job.trailer];
  const root = new THREE.Group();
  const wheels = [];
  const disposables = [];
  const L = spec.length,
    front = 1.3,
    rear = front - L;
  const brakeMat = emissiveMat('#ff2a1a', 0.08),
    revMat = emissiveMat('#ffffff', 0);
  const indL = emissiveMat('#ffa31a', 0),
    indR = emissiveMat('#ffa31a', 0);
  disposables.push(brakeMat, revMat, indL, indR);
  // frame
  root.add(box(1.1, 0.3, L - 0.4, darkMat, 0, 1.25, (front + rear) / 2));
  // axles
  for (const o of [-1.31, 0, 1.31]) {
    for (const s of [1, -1]) {
      const w = wheel(0.62);
      w.position.set(s * 0.93, 0.5, -spec.L2 + o);
      w.scale.setScalar(0.5 / WHEEL_R);
      root.add(w);
      wheels.push(w.userData.spin);
    }
  }
  root.add(box(2.5, 0.08, 4.2, rubberMat, 0, 1.12, -spec.L2)); // mudguard
  for (const s of [1, -1]) {
    root.add(box(0.68, 0.52, 0.05, rubberMat, s * 0.93, 0.46, rear + 0.35)); // rear mudflaps
    // side underrun protection guard rails
    root.add(box(0.06, 0.1, 4.4, chromeMat, s * 1.18, 0.88, -4.6));
    root.add(box(0.06, 0.1, 4.4, chromeMat, s * 1.18, 1.16, -4.6));
  }
  // landing gear with cross brace, feet & crank handle
  for (const s of [1, -1]) {
    root.add(box(0.13, 0.92, 0.13, darkMat, s * 0.82, 0.82, -1.6));
    root.add(box(0.24, 0.06, 0.28, darkMat, s * 0.82, 0.36, -1.6));
  }
  root.add(box(1.64, 0.06, 0.06, darkMat, 0, 0.68, -1.6));
  root.add(box(0.24, 0.04, 0.04, chromeMat, 0.94, 0.84, -1.6));

  // rear underrun bumper & lights
  root.add(box(2.44, 0.2, 0.16, chromeMat, 0, 0.72, rear + 0.08));
  root.add(
    box(0.38, 0.16, 0.05, brakeMat, 0.94, 1.0, rear - 0.02),
    box(0.38, 0.16, 0.05, brakeMat, -0.94, 1.0, rear - 0.02),
  );
  root.add(box(0.15, 0.16, 0.05, indL, 1.2, 1.0, rear - 0.02), box(0.15, 0.16, 0.05, indR, -1.2, 1.0, rear - 0.02));
  root.add(
    box(0.15, 0.16, 0.05, revMat, 0.54, 1.0, rear - 0.02),
    box(0.15, 0.16, 0.05, revMat, -0.54, 1.0, rear - 0.02),
  );
  const dotTex = makeDotTapeTexture();
  const dotMat = new THREE.MeshStandardMaterial({ map: dotTex, roughness: 0.25, metalness: 0.35 });
  disposables.push(dotTex, dotMat);
  const mid = (front + rear) / 2;
  const accent = new THREE.MeshStandardMaterial({ color: job.color, roughness: 0.45, metalness: 0.15 });
  disposables.push(accent);
  // DOT reflective tape along lower side frame
  for (const s of [1, -1]) root.add(box(0.03, 0.07, L - 0.4, dotMat, s * 1.28, 1.44, mid));

  if (job.trailer === 'box' || job.trailer === 'reefer') {
    const body = new THREE.MeshStandardMaterial({ color: '#eceae4', roughness: 0.48, metalness: 0.12 });
    root.add(box(2.55, 2.75, L, body, 0, 2.8, mid));
    // brushed aluminum corner rails
    for (const s of [1, -1]) {
      root.add(box(0.07, 2.8, 0.08, chromeMat, s * 1.27, 2.8, front));
      root.add(box(0.07, 2.8, 0.08, chromeMat, s * 1.27, 2.8, rear));
      root.add(box(0.06, 0.08, L + 0.04, chromeMat, s * 1.27, 4.18, mid));
    }
    const tex = liveryTexture(job);
    const side = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.46, metalness: 0.08 });
    disposables.push(body, tex, side);
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(L - 0.4, 2.5), side);
    pl.position.set(1.28, 2.82, mid);
    pl.rotation.y = Math.PI / 2;
    const pr = pl.clone();
    pr.position.x = -1.28;
    pr.rotation.y = -Math.PI / 2;
    root.add(pl, pr);
    // rear double doors with vertical locking bars & dock bumpers
    root.add(box(2.42, 2.6, 0.04, body, 0, 2.8, rear - 0.01));
    root.add(box(0.03, 2.58, 0.05, darkMat, 0, 2.8, rear - 0.025));
    for (const lx of [-0.55, -0.22, 0.22, 0.55]) root.add(cyl(0.018, 2.5, chromeMat, lx, 2.8, rear - 0.04, 'y', 8));
    root.add(box(2.38, 0.07, 0.03, dotMat, 0, 1.46, rear - 0.025));
    for (const s of [1, -1]) root.add(box(0.14, 0.28, 0.1, rubberMat, s * 1.05, 1.38, rear - 0.04));
    if (job.trailer === 'reefer') {
      const unitMat = new THREE.MeshStandardMaterial({ color: '#d6dade', roughness: 0.4, metalness: 0.25 });
      disposables.push(unitMat);
      root.add(box(2.04, 1.66, 0.52, unitMat, 0, 3.3, front + 0.26));
      root.add(box(1.5, 0.58, 0.06, darkMat, 0, 3.55, front + 0.52)); // cooling louver grille
    }
  } else if (job.trailer === 'tanker') {
    const steel = new THREE.MeshStandardMaterial({ color: job.tank || '#dce0e5', roughness: 0.18, metalness: 0.92 });
    disposables.push(steel);
    const tank = cyl(1.2, L - 1.0, steel, 0, 2.65, mid, 'z', 28);
    root.add(tank);
    for (const zz of [front - 0.5, rear + 0.5]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(1.2, 20, 12), steel);
      cap.scale.z = 0.32;
      cap.position.set(0, 2.65, zz);
      root.add(cap);
    }
    // reinforcing stainless hoop rings
    for (let k = 0; k < 4; k++) {
      const zz = rear + 1.8 + (k * (L - 3.6)) / 3;
      const band = new THREE.Mesh(new THREE.TorusGeometry(1.21, 0.03, 8, 28), chromeMat);
      band.position.set(0, 2.65, zz);
      root.add(band);
    }
    root.add(box(0.62, 0.07, L - 1.8, darkMat, 0, 3.9, mid)); // catwalk
    for (const s of [1, -1]) root.add(box(0.03, 0.03, L - 2.0, chromeMat, s * 0.32, 4.18, mid)); // rail
    root.add(box(2.46, 0.3, L - 1.4, accent, 0, 1.68, mid));
    // rear ladder
    for (const s of [-0.22, 0.22]) root.add(cyl(0.02, 2.4, chromeMat, s, 2.65, rear + 0.06, 'y', 8));
    for (let r = 0; r < 6; r++) root.add(cyl(0.015, 0.44, chromeMat, 0, 1.7 + r * 0.36, rear + 0.06, 'x', 6));
  } else if (job.trailer === 'container') {
    const corrTex = makeCorrugatedTexture(job.color);
    const cMat = new THREE.MeshStandardMaterial({ map: corrTex, roughness: 0.62, metalness: 0.25 });
    disposables.push(corrTex, cMat);
    root.add(box(2.5, 2.6, 12.0, cMat, 0, 2.75, mid + 0.1));
    // corner ISO castings & rear door bars
    for (const s of [1, -1])
      for (const yy of [1.5, 4.0]) {
        root.add(box(0.18, 0.18, 0.18, darkMat, s * 1.21, yy, mid + 6.06));
        root.add(box(0.18, 0.18, 0.18, darkMat, s * 1.21, yy, mid - 5.86));
      }
    for (const lx of [-0.4, 0.4]) root.add(cyl(0.02, 2.45, chromeMat, lx, 2.75, mid - 5.93, 'y', 8));
  } else {
    // flatbed with planked timber deck texture
    const woodTex = makeWoodDeckTexture();
    const deckMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.88 });
    disposables.push(woodTex, deckMat);
    root.add(box(2.52, 0.2, L, deckMat, 0, 1.5, mid));
    const c = job.cargoModel;
    const mat = new THREE.MeshStandardMaterial({
      color: job.cargoColor || '#888',
      roughness: 0.42,
      metalness: c === 'coils' || c === 'pipes' ? 0.78 : 0.12,
    });
    const strapMat = new THREE.MeshStandardMaterial({ color: '#e0a11b', roughness: 0.7 });
    disposables.push(mat, strapMat);
    if (c === 'coils') for (const zz of [-2, -6, -10]) root.add(cyl(0.9, 1.6, mat, 0, 2.5, zz, 'x', 22));
    else if (c === 'pipes')
      for (let r = 0; r < 3; r++)
        for (let k = 0; k < 4 - r; k++)
          root.add(cyl(0.3, 12, mat, (k - (3 - r) / 2) * 0.62, 1.92 + r * 0.52, mid, 'z', 12));
    else if (c === 'logs')
      for (let r = 0; r < 3; r++)
        for (let k = 0; k < 4 - r; k++)
          root.add(cyl(0.32, 12.5, mat, (k - (3 - r) / 2) * 0.64, 1.93 + r * 0.55, mid, 'z', 10));
    else if (c === 'stone') for (const zz of [-1.5, -5, -8.5]) root.add(box(2.2, 1.4, 2.8, mat, 0, 2.3, zz));
    else if (c === 'lumber') for (const zz of [-3, -9]) root.add(box(2.3, 1.6, 5.4, mat, 0, 2.4, zz));
    else {
      // machinery: a yellow tracked excavator
      root.add(box(2.4, 0.6, 5, darkMat, 0, 1.9, mid));
      root.add(box(2.2, 1.6, 3, mat, 0, 3.0, mid - 0.6));
      root.add(box(1.0, 1.2, 1.1, glassMat, 0.55, 4.0, mid + 0.2));
      root.add(box(0.4, 0.4, 4.5, mat, -0.3, 3.4, mid + 2.6));
    }
    for (let k = 0; k < 5; k++) root.add(box(2.56, 0.05, 0.06, strapMat, 0, 1.62, -1 - k * 2.6));
  }
  root.traverse((o) => {
    if (o.isMesh) o.castShadow = true;
  });
  return { root, wheels, brakeMat, revMat, indL, indR, disposables };
}
