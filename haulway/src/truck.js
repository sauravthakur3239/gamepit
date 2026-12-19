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
    this.scene.remove(this.trailer.model.root);
    this.trailer.model.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
    });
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
    if (m.wheel) m.wheel.rotation.z = this.steer * 7;
    // lights
    const braking = this.brake > 0.1;
    m.brakeMat.emissiveIntensity = braking ? 3 : this.lights ? 0.8 : 0.05;
    m.headMat.emissiveIntensity = this.lights ? 3 : 0.15;
    m.reverseMat.emissiveIntensity = this.gear < 0 ? 2.5 : 0;
    const blink = this.indicator && Math.floor(this.time * 2.6) % 2 === 0;
    m.indL.emissiveIntensity = (blink && this.indicator < 0) || (this.hazard && blink) ? 4 : 0;
    m.indR.emissiveIntensity = (blink && this.indicator > 0) || (this.hazard && blink) ? 4 : 0;
    m.spot.intensity = this.lights ? 140 : 0;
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
      tm.brakeMat.emissiveIntensity = braking ? 3 : this.lights ? 0.8 : 0.05;
      tm.revMat.emissiveIntensity = this.gear < 0 ? 2.5 : 0;
      tm.indL.emissiveIntensity = m.indL.emissiveIntensity;
      tm.indR.emissiveIntensity = m.indR.emissiveIntensity;
    }
  }

  setCabView(on) {
    this.model.exterior.visible = !on;
    this.model.interior.visible = on;
    this.model.cabLight.intensity = on ? 0.6 : 0;
  }
}

// ---------- models ----------
function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
function cyl(r, len, mat, x, y, z, axis = 'x', seg = 16) {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

const tyreMat = new THREE.MeshStandardMaterial({ color: '#1b1b1d', roughness: 0.9 });
const rimMat = new THREE.MeshStandardMaterial({ color: '#c9ccd1', roughness: 0.35, metalness: 0.7 });
const darkMat = new THREE.MeshStandardMaterial({ color: '#202326', roughness: 0.7 });
const chromeMat = new THREE.MeshStandardMaterial({ color: '#dfe3e8', roughness: 0.2, metalness: 0.9 });
const glassMat = new THREE.MeshStandardMaterial({
  color: '#1c2a36',
  roughness: 0.08,
  metalness: 0.6,
  transparent: true,
  opacity: 0.85,
});

function wheel(width, dual = false) {
  const g = new THREE.Group();
  const spin = new THREE.Group();
  const t = cyl(WHEEL_R, width, tyreMat, 0, 0, 0, 'x', 20);
  const r = cyl(WHEEL_R * 0.58, width + 0.02, rimMat, 0, 0, 0, 'x', 12);
  spin.add(t, r);
  // a mark so you can see the wheel turn
  spin.add(box(width + 0.04, 0.08, WHEEL_R * 0.9, darkMat, 0, 0, 0));
  g.add(spin);
  g.userData.spin = spin;
  if (dual) t.scale.y = 1;
  return g;
}

function emissiveMat(color, base = 0.1) {
  return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: base, roughness: 0.4 });
}

export function buildTractor(paintHex) {
  const root = new THREE.Group();
  const exterior = new THREE.Group();
  const interior = new THREE.Group();
  interior.visible = false;
  root.add(exterior, interior);
  const paint = new THREE.MeshStandardMaterial({ color: paintHex, roughness: 0.35, metalness: 0.25 });
  const wheels = [],
    steerPivots = [];

  // chassis (always visible)
  root.add(box(1.0, 0.32, 7.0, darkMat, 0, 0.95, 1.85));
  root.add(box(2.48, 0.45, 0.35, chromeMat, 0, 0.95, 5.05)); // bumper
  root.add(box(1.5, 0.12, 1.3, darkMat, 0, 1.2, KINGPIN)); // fifth wheel
  // fuel tank & air tanks
  root.add(cyl(0.34, 1.4, chromeMat, 0.92, 0.95, 1.85, 'z'));
  root.add(box(0.6, 0.55, 1.3, darkMat, -0.95, 0.95, 1.85));
  // exhaust stack behind the cab
  root.add(cyl(0.1, 2.4, chromeMat, -1.0, 2.9, 2.55, 'y', 10));
  // mudguards
  root.add(box(2.5, 0.08, 1.4, darkMat, 0, 1.28, 0));
  // rear lights
  const brakeMat = emissiveMat('#ff2a1a', 0.05);
  const reverseMat = emissiveMat('#ffffff', 0);
  const indL = emissiveMat('#ffa31a', 0),
    indR = emissiveMat('#ffa31a', 0);
  root.add(box(0.3, 0.15, 0.06, brakeMat, 0.95, 0.95, -1.62), box(0.3, 0.15, 0.06, brakeMat, -0.95, 0.95, -1.62));
  root.add(box(0.12, 0.15, 0.06, reverseMat, 0.7, 0.95, -1.62), box(0.12, 0.15, 0.06, reverseMat, -0.7, 0.95, -1.62));
  root.add(box(0.14, 0.15, 0.06, indL, 1.18, 0.95, -1.62), box(0.14, 0.15, 0.06, indR, -1.18, 0.95, -1.62));

  // cab
  exterior.add(box(2.5, 2.55, 2.25, paint, 0, 2.55, 3.9));
  exterior.add(box(2.5, 0.42, 2.05, paint, 0, 4.03, 3.8)); // high roof
  exterior.add(box(2.4, 0.15, 0.3, darkMat, 0, 3.7, 5.08)); // sun visor
  exterior.add(box(2.26, 1.0, 0.06, glassMat, 0, 3.05, 5.04)); // windscreen
  exterior.add(box(0.06, 0.75, 1.1, glassMat, 1.255, 3.0, 4.35), box(0.06, 0.75, 1.1, glassMat, -1.255, 3.0, 4.35));
  exterior.add(box(1.8, 0.95, 0.06, darkMat, 0, 1.95, 5.04)); // grille
  for (let k = 0; k < 4; k++) exterior.add(box(1.7, 0.05, 0.03, chromeMat, 0, 1.6 + k * 0.22, 5.08));
  exterior.add(box(2.5, 0.5, 0.25, darkMat, 0, 1.45, 3.15)); // step / skirt
  const headMat = emissiveMat('#fff3d6', 0.15);
  exterior.add(box(0.5, 0.2, 0.05, headMat, 0.92, 1.1, 5.23), box(0.5, 0.2, 0.05, headMat, -0.92, 1.1, 5.23));
  exterior.add(box(0.14, 0.14, 0.05, indL, 1.2, 1.1, 5.23), box(0.14, 0.14, 0.05, indR, -1.2, 1.1, 5.23));
  exterior.add(box(0.06, 0.14, 0.2, indL, 1.26, 2.0, 4.9), box(0.06, 0.14, 0.2, indR, -1.26, 2.0, 4.9));
  // roof lights
  for (let k = -2; k <= 2; k++) exterior.add(box(0.14, 0.1, 0.1, headMat, k * 0.3, 4.28, 4.82));
  // mirrors (visible from the cab too)
  for (const s of [1, -1]) {
    root.add(box(0.5, 0.05, 0.05, darkMat, s * 1.45, 3.05, 4.75));
    root.add(box(0.12, 0.62, 0.28, darkMat, s * 1.7, 2.9, 4.75));
  }
  // wheels
  const front = [];
  for (const s of [1, -1]) {
    const pivot = new THREE.Group();
    pivot.position.set(s * 1.03, WHEEL_R, L1);
    const w = wheel(0.34);
    pivot.add(w);
    root.add(pivot);
    steerPivots.push(pivot);
    wheels.push(w.userData.spin);
    front.push(pivot);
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

  // interior for the cab view (lit by the sky, not shadowed by itself)
  const dash = new THREE.MeshLambertMaterial({ color: '#4a5058' });
  const trim = new THREE.MeshLambertMaterial({ color: '#8d939b' });
  const dark = new THREE.MeshLambertMaterial({ color: '#2b2f35' });
  interior.add(box(2.4, 0.6, 0.62, dash, 0, 2.25, 4.74));
  interior.add(box(0.9, 0.16, 0.36, dark, 0.62, 2.6, 4.74)); // instrument hood
  interior.add(box(0.12, 1.1, 0.12, dark, 1.18, 3.1, 5.0), box(0.12, 1.1, 0.12, dark, -1.18, 3.1, 5.0)); // A pillars
  interior.add(box(2.5, 0.2, 2.2, trim, 0, 4.05, 3.95)); // roof lining
  interior.add(box(2.5, 0.12, 0.3, dark, 0, 3.68, 5.02)); // header
  interior.add(box(0.08, 0.85, 2.1, trim, 1.24, 2.1, 3.9), box(0.08, 0.85, 2.1, trim, -1.24, 2.1, 3.9)); // doors
  interior.add(box(0.08, 1.5, 0.4, dark, 1.24, 3.2, 3.05), box(0.08, 1.5, 0.4, dark, -1.24, 3.2, 3.05)); // B pillars
  interior.add(box(2.5, 2.8, 0.1, trim, 0, 2.7, 2.85)); // back wall
  const steering = new THREE.Group();
  steering.position.set(0.62, 2.84, 4.4);
  steering.rotation.x = -0.85;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.03, 8, 28), dark);
  steering.add(rim, box(0.42, 0.04, 0.05, dark, 0, 0, 0), box(0.04, 0.2, 0.05, dark, 0, -0.1, 0));
  interior.add(steering);
  // gauges glow a little
  const gaugeMat = new THREE.MeshStandardMaterial({ color: '#0b0f14', emissive: '#3aa0ff', emissiveIntensity: 0.35 });
  interior.add(box(0.62, 0.1, 0.02, gaugeMat, 0.62, 2.62, 4.555));
  const cabLight = new THREE.PointLight('#ffe7c4', 0, 3, 2);
  cabLight.position.set(0, 3.4, 3.8);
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
  return {
    root,
    exterior,
    interior,
    paint,
    wheels,
    steerPivots,
    wheel: steering,
    brakeMat,
    headMat,
    reverseMat,
    indL,
    indR,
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
  const L = spec.length,
    front = 1.3,
    rear = front - L;
  const brakeMat = emissiveMat('#ff2a1a', 0.05),
    revMat = emissiveMat('#ffffff', 0);
  const indL = emissiveMat('#ffa31a', 0),
    indR = emissiveMat('#ffa31a', 0);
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
  root.add(box(2.5, 0.08, 4.2, darkMat, 0, 1.12, -spec.L2)); // mudguard
  // landing legs
  root.add(box(0.12, 1.0, 0.12, darkMat, 0.8, 0.75, -1.6), box(0.12, 1.0, 0.12, darkMat, -0.8, 0.75, -1.6));
  // rear lights & bumper
  root.add(box(2.4, 0.18, 0.15, darkMat, 0, 0.75, rear + 0.1));
  root.add(
    box(0.36, 0.16, 0.05, brakeMat, 0.95, 1.0, rear - 0.02),
    box(0.36, 0.16, 0.05, brakeMat, -0.95, 1.0, rear - 0.02),
  );
  root.add(box(0.14, 0.16, 0.05, indL, 1.2, 1.0, rear - 0.02), box(0.14, 0.16, 0.05, indR, -1.2, 1.0, rear - 0.02));
  root.add(
    box(0.14, 0.16, 0.05, revMat, 0.55, 1.0, rear - 0.02),
    box(0.14, 0.16, 0.05, revMat, -0.55, 1.0, rear - 0.02),
  );
  const mid = (front + rear) / 2;
  const accent = new THREE.MeshStandardMaterial({ color: job.color, roughness: 0.5 });
  if (job.trailer === 'box' || job.trailer === 'reefer') {
    const body = new THREE.MeshStandardMaterial({ color: '#eceae4', roughness: 0.6 });
    root.add(box(2.55, 2.75, L, body, 0, 2.8, mid));
    const tex = liveryTexture(job);
    const side = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(L - 0.4, 2.6), side);
    pl.position.set(1.28, 2.8, mid);
    pl.rotation.y = Math.PI / 2;
    const pr = pl.clone();
    pr.position.x = -1.28;
    pr.rotation.y = -Math.PI / 2;
    root.add(pl, pr);
    root.add(box(2.4, 2.6, 0.04, darkMat, 0, 2.8, rear - 0.01)); // rear doors
    if (job.trailer === 'reefer')
      root.add(box(2.0, 1.6, 0.5, new THREE.MeshStandardMaterial({ color: '#d3d6da' }), 0, 3.3, front + 0.25));
  } else if (job.trailer === 'tanker') {
    const steel = new THREE.MeshStandardMaterial({ color: job.tank || '#d9dde2', roughness: 0.25, metalness: 0.8 });
    const tank = cyl(1.2, L - 1.0, steel, 0, 2.65, mid, 'z', 24);
    root.add(tank);
    for (const zz of [front - 0.5, rear + 0.5]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(1.2, 18, 10), steel);
      cap.scale.z = 0.3;
      cap.position.set(0, 2.65, zz);
      root.add(cap);
    }
    root.add(box(0.6, 0.08, L - 2, darkMat, 0, 3.9, mid));
    root.add(box(2.46, 0.3, L - 1.4, accent, 0, 1.7, mid));
  } else if (job.trailer === 'container') {
    root.add(
      box(2.5, 2.6, 12.0, new THREE.MeshStandardMaterial({ color: job.color, roughness: 0.7 }), 0, 2.75, mid + 0.1),
    );
    for (let k = 0; k < 24; k++) root.add(box(2.54, 2.5, 0.06, darkMat, 0, 2.75, mid - 5.8 + k * 0.5));
  } else {
    // flatbed
    root.add(box(2.5, 0.2, L, new THREE.MeshStandardMaterial({ color: '#6b4a34', roughness: 0.9 }), 0, 1.5, mid));
    const c = job.cargoModel;
    const mat = new THREE.MeshStandardMaterial({
      color: job.cargoColor || '#888',
      roughness: 0.5,
      metalness: c === 'coils' || c === 'pipes' ? 0.7 : 0.1,
    });
    if (c === 'coils') for (const zz of [-2, -6, -10]) root.add(cyl(0.9, 1.6, mat, 0, 2.5, zz, 'x', 20));
    else if (c === 'pipes')
      for (let r = 0; r < 3; r++)
        for (let k = 0; k < 4 - r; k++)
          root.add(cyl(0.3, 12, mat, (k - (3 - r) / 2) * 0.62, 1.92 + r * 0.52, mid, 'z', 10));
    else if (c === 'logs')
      for (let r = 0; r < 3; r++)
        for (let k = 0; k < 4 - r; k++)
          root.add(cyl(0.32, 12.5, mat, (k - (3 - r) / 2) * 0.64, 1.93 + r * 0.55, mid, 'z', 8));
    else if (c === 'stone') for (const zz of [-1.5, -5, -8.5]) root.add(box(2.2, 1.4, 2.8, mat, 0, 2.3, zz));
    else if (c === 'lumber') for (const zz of [-3, -9]) root.add(box(2.3, 1.6, 5.4, mat, 0, 2.4, zz));
    else {
      // machinery: a yellow tracked machine
      root.add(box(2.4, 0.6, 5, darkMat, 0, 1.9, mid));
      root.add(box(2.2, 1.6, 3, mat, 0, 3.0, mid - 0.6));
      root.add(box(1.0, 1.2, 1.1, glassMat, 0.55, 4.0, mid + 0.2));
      root.add(box(0.4, 0.4, 4.5, mat, -0.3, 3.4, mid + 2.6));
    }
    // straps
    for (let k = 0; k < 5; k++)
      root.add(box(2.56, 0.05, 0.06, new THREE.MeshStandardMaterial({ color: '#e0a11b' }), 0, 1.62, -1 - k * 2.6));
  }
  root.traverse((o) => {
    if (o.isMesh) o.castShadow = true;
  });
  return { root, wheels, brakeMat, revMat, indL, indR };
}
