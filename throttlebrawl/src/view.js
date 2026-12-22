// Draws a RaceSim: bikes with spinning wheels/steering forks/brake & nitro FX, articulated riders,
// traffic variants with smooth hill pitching, dropped pickups, and zero-GC instanced 3D FX pools.
import * as THREE from 'three';
import { BIKES, ROAD_HALF, SHOULDER } from './sim/data.js';
import { BikeModel, carGeos, carPaint, carSharedMats, weaponGeo, vcMat } from './models.js';
import { blobShadow } from './shadow.js';
import { clamp, lerp } from './sim/util.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _c = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _s = new THREE.Vector3();
const _dir = new THREE.Vector3();

function smoothSlope(t, z) {
  const z0 = Math.max(0, z - 2);
  const z1 = Math.min(t.end, z + 2);
  const dz = z1 - z0;
  return dz > 0.01 ? (t.heightAt(z1) - t.heightAt(z0)) / dz : 0;
}

function bikeStyleFor(r) {
  if (r.isCop) return 'cop';
  if (r.style) return r.style;
  if (typeof r.bike === 'number') {
    const b = BIKES[r.bike];
    if (b && b.style) return b.style;
    return r.bike <= 1 ? 'rat' : r.bike <= 3 ? 'sport' : 'nitro';
  }
  if ((r.nitro || r.maxNitro) > 0) return 'nitro';
  if (r.rival !== undefined && r.rival % 3 === 1) return 'rat';
  return 'sport';
}

// ---------- zero-GC InstancedMesh FX Pool ----------
class FxPool {
  constructor(scene, dirtHex) {
    this.scene = scene;
    this.dirtCol = new THREE.Color(dirtHex || '#a89068');
    this._ownedGeos = [];
    this._ownedMats = [];

    // 1. Tire skid marks (ring buffer, static once laid)
    this.maxSkids = 256;
    this.skidHead = 0;
    const skidGeo = new THREE.PlaneGeometry(0.24, 1.0).rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: '#121216',
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, this.maxSkids);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 2;
    this.skidMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._zeroAll(this.skidMesh, this.maxSkids);
    this._ownedGeos.push(skidGeo);
    this._ownedMats.push(skidMat);

    // 2. Additive sparks
    this.maxSparks = 192;
    this.sparkPos = new Float32Array(this.maxSparks * 3);
    this.sparkVel = new Float32Array(this.maxSparks * 3);
    this.sparkLife = new Float32Array(this.maxSparks);
    this.sparkMax = new Float32Array(this.maxSparks);
    this.sparkHead = 0;
    const sparkGeo = new THREE.BoxGeometry(0.055, 0.055, 0.46);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, this.maxSparks);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.renderOrder = 4;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._initColors(this.sparkMesh, this.maxSparks);
    this._zeroAll(this.sparkMesh, this.maxSparks);
    this._ownedGeos.push(sparkGeo);
    this._ownedMats.push(sparkMat);

    // 3. Dust / offroad dirt / exhaust / smoke puffs
    this.maxPuffs = 240;
    this.puffPos = new Float32Array(this.maxPuffs * 3);
    this.puffVel = new Float32Array(this.maxPuffs * 3);
    this.puffLife = new Float32Array(this.maxPuffs);
    this.puffMax = new Float32Array(this.maxPuffs);
    this.puffSize = new Float32Array(this.maxPuffs);
    this.puffHead = 0;
    const puffGeo = new THREE.IcosahedronGeometry(0.28, 0);
    const puffMat = new THREE.MeshLambertMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    this.puffMesh = new THREE.InstancedMesh(puffGeo, puffMat, this.maxPuffs);
    this.puffMesh.frustumCulled = false;
    this.puffMesh.renderOrder = 3;
    this.puffMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._initColors(this.puffMesh, this.maxPuffs);
    this._zeroAll(this.puffMesh, this.maxPuffs);
    this._ownedGeos.push(puffGeo);
    this._ownedMats.push(puffMat);

    // 4. Crash & prop debris shards
    this.maxDebris = 96;
    this.debPos = new Float32Array(this.maxDebris * 3);
    this.debVel = new Float32Array(this.maxDebris * 3);
    this.debRot = new Float32Array(this.maxDebris * 3);
    this.debLife = new Float32Array(this.maxDebris);
    this.debMax = new Float32Array(this.maxDebris);
    this.debHead = 0;
    const debGeo = new THREE.BoxGeometry(0.22, 0.12, 0.28);
    const debMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
    this.debMesh = new THREE.InstancedMesh(debGeo, debMat, this.maxDebris);
    this.debMesh.frustumCulled = false;
    this.debMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._initColors(this.debMesh, this.maxDebris);
    this._zeroAll(this.debMesh, this.maxDebris);
    this._ownedGeos.push(debGeo);
    this._ownedMats.push(debMat);

    // 5. 3D speed lines around high-speed player
    this.maxLines = 40;
    this.lineOff = new Float32Array(this.maxLines * 3);
    for (let i = 0; i < this.maxLines; i++) {
      const a = (i / this.maxLines) * Math.PI * 2 + (i % 3) * 0.4;
      const rad = 3.6 + (i % 5) * 0.9;
      this.lineOff[i * 3] = Math.cos(a) * rad;
      this.lineOff[i * 3 + 1] = 0.8 + Math.sin(a) * rad * 0.65;
      this.lineOff[i * 3 + 2] = (i / this.maxLines) * 34;
    }
    const lineGeo = new THREE.BoxGeometry(0.032, 0.032, 3.6);
    const lineMat = new THREE.MeshBasicMaterial({
      color: '#e8f6ff',
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.lineMesh = new THREE.InstancedMesh(lineGeo, lineMat, this.maxLines);
    this.lineMesh.frustumCulled = false;
    this.lineMesh.renderOrder = 4;
    this.lineMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.lineMesh.visible = false;
    this._ownedGeos.push(lineGeo);
    this._ownedMats.push(lineMat);

    scene.add(this.skidMesh, this.sparkMesh, this.puffMesh, this.debMesh, this.lineMesh);
  }

  _initColors(mesh, count) {
    for (let i = 0; i < count; i++) mesh.setColorAt(i, _c.setHex(0xffffff));
    mesh.instanceColor.needsUpdate = true;
  }

  _zeroAll(mesh, count) {
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, _m);
    mesh.instanceMatrix.needsUpdate = true;
  }

  addSkid(x0, y0, z0, x1, y1, z1, slope, yaw) {
    const dx = x1 - x0,
      dy = y1 - y0,
      dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.08 || len > 8) return;
    const i = this.skidHead;
    this.skidHead = (this.skidHead + 1) % this.maxSkids;
    _v.set((x0 + x1) * 0.5, (y0 + y1) * 0.5 + 0.032, (z0 + z1) * 0.5);
    const segYaw = Math.atan2(dx, dz);
    _e.set(-Math.atan(slope), Number.isFinite(segYaw) ? segYaw : yaw, 0, 'YXZ');
    _q.setFromEuler(_e);
    _s.set(1, 1, len + 0.14);
    _m.compose(_v, _q, _s);
    this.skidMesh.setMatrixAt(i, _m);
    this.skidMesh.instanceMatrix.needsUpdate = true;
  }

  emitSparks(x, y, z, vx, vy, vz, count, hot = false) {
    for (let k = 0; k < count; k++) {
      const i = this.sparkHead;
      this.sparkHead = (this.sparkHead + 1) % this.maxSparks;
      const o = i * 3;
      this.sparkPos[o] = x + (Math.random() - 0.5) * 0.25;
      this.sparkPos[o + 1] = y + Math.random() * 0.2;
      this.sparkPos[o + 2] = z + (Math.random() - 0.5) * 0.25;
      this.sparkVel[o] = vx + (Math.random() - 0.5) * 9;
      this.sparkVel[o + 1] = vy + 1.5 + Math.random() * 5.5;
      this.sparkVel[o + 2] = vz + (Math.random() - 0.5) * 9;
      this.sparkMax[i] = this.sparkLife[i] = 0.18 + Math.random() * 0.24;
      const r = Math.random();
      if (hot) _c.set(r < 0.4 ? '#9ae8ff' : r < 0.8 ? '#fff6b0' : '#ff9824');
      else _c.set(r < 0.35 ? '#fff8c4' : r < 0.75 ? '#ffaa2a' : '#ff5218');
      this.sparkMesh.setColorAt(i, _c);
    }
    this.sparkMesh.instanceColor.needsUpdate = true;
  }

  emitPuff(x, y, z, vx, vy, vz, size, life, col) {
    const i = this.puffHead;
    this.puffHead = (this.puffHead + 1) % this.maxPuffs;
    const o = i * 3;
    this.puffPos[o] = x;
    this.puffPos[o + 1] = y;
    this.puffPos[o + 2] = z;
    this.puffVel[o] = vx;
    this.puffVel[o + 1] = vy;
    this.puffVel[o + 2] = vz;
    this.puffSize[i] = size;
    this.puffMax[i] = this.puffLife[i] = life;
    this.puffMesh.setColorAt(i, col);
    this.puffMesh.instanceColor.needsUpdate = true;
  }

  emitDebris(x, y, z, vx, vy, vz, count, hex) {
    for (let k = 0; k < count; k++) {
      const i = this.debHead;
      this.debHead = (this.debHead + 1) % this.maxDebris;
      const o = i * 3;
      this.debPos[o] = x + (Math.random() - 0.5) * 0.4;
      this.debPos[o + 1] = y + 0.3 + Math.random() * 0.4;
      this.debPos[o + 2] = z + (Math.random() - 0.5) * 0.4;
      this.debVel[o] = vx + (Math.random() - 0.5) * 10;
      this.debVel[o + 1] = vy + 3 + Math.random() * 6;
      this.debVel[o + 2] = vz + (Math.random() - 0.5) * 10;
      this.debRot[o] = Math.random() * 6;
      this.debRot[o + 1] = Math.random() * 6;
      this.debRot[o + 2] = Math.random() * 6;
      this.debMax[i] = this.debLife[i] = 0.9 + Math.random() * 0.7;
      _c.set(k % 3 === 0 ? '#24262c' : k % 3 === 1 ? '#8a929a' : hex || '#ff5a1f');
      this.debMesh.setColorAt(i, _c);
    }
    this.debMesh.instanceColor.needsUpdate = true;
  }

  update(dt, target, track) {
    // sparks
    let sparkDirty = false;
    for (let i = 0; i < this.maxSparks; i++) {
      const lf = this.sparkLife[i];
      if (lf <= 0) continue;
      sparkDirty = true;
      const nLf = lf - dt;
      this.sparkLife[i] = nLf;
      if (nLf <= 0) {
        _m.makeScale(0, 0, 0);
        this.sparkMesh.setMatrixAt(i, _m);
        continue;
      }
      const o = i * 3;
      this.sparkVel[o + 1] -= 18 * dt;
      this.sparkPos[o] += this.sparkVel[o] * dt;
      this.sparkPos[o + 1] += this.sparkVel[o + 1] * dt;
      this.sparkPos[o + 2] += this.sparkVel[o + 2] * dt;
      const frac = nLf / this.sparkMax[i];
      _v.set(this.sparkPos[o], this.sparkPos[o + 1], this.sparkPos[o + 2]);
      _dir.set(this.sparkVel[o], this.sparkVel[o + 1], this.sparkVel[o + 2]);
      if (_dir.lengthSq() > 0.01) {
        _dir.normalize();
        _q.setFromUnitVectors(_v2.set(0, 0, 1), _dir);
      } else {
        _q.identity();
      }
      _s.set(frac, frac, 0.5 + frac * 1.4);
      _m.compose(_v, _q, _s);
      this.sparkMesh.setMatrixAt(i, _m);
    }
    if (sparkDirty) this.sparkMesh.instanceMatrix.needsUpdate = true;

    // puffs
    let puffDirty = false;
    for (let i = 0; i < this.maxPuffs; i++) {
      const lf = this.puffLife[i];
      if (lf <= 0) continue;
      puffDirty = true;
      const nLf = lf - dt;
      this.puffLife[i] = nLf;
      if (nLf <= 0) {
        _m.makeScale(0, 0, 0);
        this.puffMesh.setMatrixAt(i, _m);
        continue;
      }
      const o = i * 3;
      this.puffPos[o] += this.puffVel[o] * dt;
      this.puffPos[o + 1] += this.puffVel[o + 1] * dt;
      this.puffPos[o + 2] += this.puffVel[o + 2] * dt;
      this.puffVel[o] *= 1 - Math.min(0.9, 3 * dt);
      this.puffVel[o + 2] *= 1 - Math.min(0.9, 3 * dt);
      const t = 1 - nLf / this.puffMax[i];
      const sc = this.puffSize[i] * (0.65 + t * 1.35) * (1 - t * t);
      _v.set(this.puffPos[o], this.puffPos[o + 1], this.puffPos[o + 2]);
      _q.identity();
      _s.set(sc, sc, sc);
      _m.compose(_v, _q, _s);
      this.puffMesh.setMatrixAt(i, _m);
    }
    if (puffDirty) this.puffMesh.instanceMatrix.needsUpdate = true;

    // debris
    let debDirty = false;
    for (let i = 0; i < this.maxDebris; i++) {
      const lf = this.debLife[i];
      if (lf <= 0) continue;
      debDirty = true;
      const nLf = lf - dt;
      this.debLife[i] = nLf;
      if (nLf <= 0) {
        _m.makeScale(0, 0, 0);
        this.debMesh.setMatrixAt(i, _m);
        continue;
      }
      const o = i * 3;
      this.debVel[o + 1] -= 16 * dt;
      this.debPos[o] += this.debVel[o] * dt;
      this.debPos[o + 1] += this.debVel[o + 1] * dt;
      this.debPos[o + 2] += this.debVel[o + 2] * dt;
      this.debRot[o] += 9 * dt;
      this.debRot[o + 1] += 7 * dt;
      const frac = Math.min(1, (nLf / this.debMax[i]) * 2.5);
      _v.set(this.debPos[o], this.debPos[o + 1], this.debPos[o + 2]);
      _e.set(this.debRot[o], this.debRot[o + 1], this.debRot[o + 2], 'YXZ');
      _q.setFromEuler(_e);
      _s.set(frac, frac, frac);
      _m.compose(_v, _q, _s);
      this.debMesh.setMatrixAt(i, _m);
    }
    if (debDirty) this.debMesh.instanceMatrix.needsUpdate = true;

    // 3D speed lines around high-speed player
    const speedOn = target && target.riding && (target.v > 42 || target.nitroT > 0);
    this.lineMesh.visible = !!speedOn;
    if (speedOn) {
      const yaw = track.yawAt(target.z);
      const sl = smoothSlope(track, target.z);
      const intensity = clamp((target.v - 40) / 30, 0.25, 1.4) + (target.nitroT > 0 ? 0.5 : 0);
      _e.set(-Math.atan(sl), yaw, 0, 'YXZ');
      _q.setFromEuler(_e);
      track.toWorld(target.z, target.x, 0, _v2);
      _v2.y = target.yb;
      const fwdX = Math.sin(yaw),
        fwdZ = Math.cos(yaw);
      const rightX = -Math.cos(yaw),
        rightZ = Math.sin(yaw);
      for (let i = 0; i < this.maxLines; i++) {
        const o = i * 3;
        let zOff = this.lineOff[o + 2] - target.v * 1.45 * dt;
        if (zOff < -4) zOff += 34;
        this.lineOff[o + 2] = zOff;
        const lx = this.lineOff[o];
        const ly = this.lineOff[o + 1];
        _v.set(_v2.x + rightX * lx + fwdX * zOff, _v2.y + ly + sl * zOff, _v2.z + rightZ * lx + fwdZ * zOff);
        _s.set(1, 1, 0.7 + intensity * 0.9);
        _m.compose(_v, _q, _s);
        this.lineMesh.setMatrixAt(i, _m);
      }
      this.lineMesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    this.scene.remove(this.skidMesh, this.sparkMesh, this.puffMesh, this.debMesh, this.lineMesh);
    this.skidMesh.dispose();
    this.sparkMesh.dispose();
    this.puffMesh.dispose();
    this.debMesh.dispose();
    this.lineMesh.dispose();
    for (const g of this._ownedGeos) g.dispose();
    for (const m of this._ownedMats) m.dispose();
  }
}

// ---------- RaceView ----------
export class RaceView {
  // range: how far riders and cars are drawn, which is where the fog hides them
  constructor(scene, sim, range = 720) {
    this.scene = scene;
    this.sim = sim;
    this.range = range;
    this.isDusk = sim.track.def.id === 'city';
    this.models = new Map();
    this.state = new Map();
    for (const r of sim.racers) this.add(r);

    const geos = carGeos();
    const carMats = carSharedMats();
    const isTimber = sim.track.def.id === 'timber';
    this.cars = sim.traffic.cars.map((c) => {
      const gKey =
        c.variant && geos[c.variant]
          ? c.variant
          : isTimber && c.type === 'truck'
            ? 'log'
            : geos[c.type]
              ? c.type
              : 'sedan';
      const g = geos[gKey];
      const obj = new THREE.Group();
      obj.rotation.order = 'YXZ';
      const pMat = gKey === 'taxi' ? carMats.taxiMat : carPaint(c.paint);
      const tailMesh = new THREE.Mesh(g.tail, carMats.tailDim);
      obj.add(
        new THREE.Mesh(g.paint, pMat),
        new THREE.Mesh(g.dark, vcMat),
        tailMesh,
        blobShadow(g.wid * 1.5, g.len * 1.15, false),
      );
      obj.userData.tail = tailMesh;
      obj.userData.len = g.len;
      obj.visible = false;
      scene.add(obj);
      return obj;
    });

    // pooled dropped weapon pickup visuals (up to 12 simultaneous)
    this.pickupPool = [];
    this.pickupRingGeo = new THREE.RingGeometry(0.45, 0.72, 16).rotateX(-Math.PI / 2);
    this.pickupRingMat = new THREE.MeshBasicMaterial({
      color: '#ffd23f',
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.pickupPrevTaken = new Set();
    this.hitDestructibles = new Set();
    for (let i = 0; i < 12; i++) {
      const grp = new THREE.Group();
      const ring = new THREE.Mesh(this.pickupRingGeo, this.pickupRingMat);
      ring.position.y = 0.05;
      grp.add(ring);
      grp.visible = false;
      scene.add(grp);
      this.pickupPool.push({ grp, weapon: null, kind: null });
    }

    // start gantry signal lights at z = 48
    this.startLampGeo = new THREE.SphereGeometry(0.18, 8, 8);
    this.startMatOff = new THREE.MeshBasicMaterial({ color: '#381010' });
    this.startMatRed = new THREE.MeshBasicMaterial({ color: '#ff2820' });
    this.startMatGo = new THREE.MeshBasicMaterial({ color: '#36ee60' });
    this.startLampsGrp = new THREE.Group();
    sim.track.toWorld(48, 0, 5.55, this.startLampsGrp.position);
    this.startLampsGrp.rotation.y = sim.track.yawAt(48);
    this.startLamps = [];
    for (let i = 0; i < 4; i++) {
      const lamp = new THREE.Mesh(this.startLampGeo, this.startMatRed);
      lamp.position.set((i - 1.5) * 0.85, 0, -0.25);
      this.startLampsGrp.add(lamp);
      this.startLamps.push(lamp);
    }
    scene.add(this.startLampsGrp);

    this.fx = new FxPool(scene, sim.track.def.dirt);
  }

  add(r) {
    const m = new BikeModel({ ...r.colors, cop: r.isCop, style: bikeStyleFor(r) });
    m.shadow = blobShadow(1.0, 2.6, true);
    m.riderShadow = blobShadow(0.78, 0.78, true);
    m.riderShadow.visible = false;
    m.setWeapon(r.weapon);
    this.scene.add(m.root, m.shadow, m.riderShadow);
    this.models.set(r.id, m);
    this.state.set(r.id, {
      prevRiding: r.riding,
      prevAir: r.air,
      prevAirT: 0,
      prevHitT: 0,
      prevBlockT: 0,
      prevPush: 0,
      prevLandT: 0,
      prevX: r.x,
      prevZ: r.z,
      prevY: r.yb,
      hasPrevSkid: false,
      skidX: 0,
      skidY: 0,
      skidZ: 0,
      landSquash: 0,
      diveVis: 0,
      wheelieVis: 0,
      fadeOut: 0,
      puffAcc: 0,
    });
  }

  sync(camZ, dt = 1 / 60) {
    const stepDt = clamp(dt, 0, 0.05);
    const sim = this.sim;
    const t = sim.track;
    const time = sim.time;
    const racers = sim.racers;

    for (let ri = 0; ri < racers.length; ri++) {
      const r = racers[ri];
      const m = this.models.get(r.id);
      const st = this.state.get(r.id);
      if (!m || !st) continue;

      if (r.riding && !m.mounted) m.mount();
      else if (!r.riding && m.mounted) m.dismount(this.scene);

      const z = r.riding ? r.z : r.bz;
      const distZ = Math.abs(z - camZ);

      // smooth exit grace for wrecked bikes and retiring cops so they don't pop out beside the camera
      let outHide = !!r.out;
      if ((r.wrecked || (r.isCop && r.cop && r.cop.mode === 'gone')) && r.out && z > camZ - 45 && distZ < 140) {
        st.fadeOut += stepDt;
        outHide = st.fadeOut > 4.5;
      }
      const hideCop = r.isCop && r.cop && r.cop.mode === 'gone' && (z < camZ - 35 || distZ > 140);

      m.root.visible = !outHide && !hideCop && distZ < this.range;
      m.shadow.visible = m.root.visible;
      if (!m.mounted) {
        m.rider.visible = !outHide && Math.abs(r.rz - camZ) < this.range;
        m.riderShadow.visible = m.rider.visible;
      } else {
        m.riderShadow.visible = false;
      }

      if (!m.root.visible && (m.mounted || !m.rider.visible)) {
        st.prevRiding = r.riding;
        st.prevAir = r.air;
        st.hasPrevSkid = false;
        continue;
      }

      m.setWeapon(r.weapon);
      const isVisibleClose = distZ < 220;

      // detect impact / landing / crash transitions for FX
      const crashedNow = st.prevRiding && !r.riding;
      const landedNow = st.prevAir && !r.air && r.riding;
      const hitNow = (r.hitT || 0) > st.prevHitT + 0.05;
      const blockNow = (r.blockT || 0) > st.prevBlockT + 0.05;
      const hardBump = Math.abs((r.push || 0) - st.prevPush) > 1.8 && r.riding;

      if (isVisibleClose) {
        if (crashedNow) {
          t.toWorld(r.z, r.x, 0, _v);
          this.fx.emitSparks(_v.x, r.yb + 0.45, _v.z, 0, 2.5, r.v * 0.25, 16, false);
          this.fx.emitDebris(_v.x, r.yb + 0.45, _v.z, 0, 2.0, r.v * 0.3, 10, r.colors.paint);
          for (let k = 0; k < 5; k++) {
            this.fx.emitPuff(
              _v.x + (Math.random() - 0.5) * 0.6,
              r.yb + 0.3,
              _v.z + (Math.random() - 0.5) * 0.6,
              (Math.random() - 0.5) * 3,
              1.2 + Math.random() * 2,
              (Math.random() - 0.5) * 3,
              1.1,
              0.7,
              _c.set('#78787c'),
            );
          }
        }
        if (landedNow && st.prevAirT > 0.16) {
          st.landSquash = clamp(st.prevAirT * 0.9, 0.25, 1.0);
          t.toWorld(r.z, r.x, 0, _v);
          for (let k = 0; k < 3; k++) {
            this.fx.emitPuff(
              _v.x + (Math.random() - 0.5) * 0.4,
              r.yb + 0.12,
              _v.z + (Math.random() - 0.5) * 0.4,
              (Math.random() - 0.5) * 2.5,
              0.8 + Math.random(),
              (Math.random() - 0.5) * 2.5,
              0.7,
              0.4,
              _c.set('#b8b4aa'),
            );
          }
        }
        if (hitNow || blockNow || hardBump) {
          t.toWorld(r.z, r.x, 0, _v);
          const hot = blockNow || (r.shockT || 0) > 0;
          this.fx.emitSparks(_v.x, r.yb + 0.9, _v.z, 0, 1.5, r.v * 0.2, hot ? 12 : 8, hot);
        }
      }

      if (r.riding) {
        const groundY = t.heightAt(r.z);
        const slope = smoothSlope(t, r.z);
        const yaw = t.yawAt(r.z);
        t.toWorld(r.z, r.x, 0, m.root.position);
        m.root.position.y = r.yb;
        m.root.rotation.y = yaw;

        // smooth wheelie + brake dive + air pitch + landing squat
        const targetWheelie =
          r.wheelie !== undefined
            ? r.wheelie
            : r.nitroT > 0
              ? 0.22
              : r.ctl.throttle > 0.75 && r.v > 4 && r.v < 18 && sim.started
                ? 0.14
                : 0;
        st.wheelieVis = lerp(st.wheelieVis, targetWheelie, Math.min(1, stepDt * 10));
        const targetDive = r.air ? 0 : r.ctl.brake * 0.08;
        st.diveVis = lerp(st.diveVis, targetDive, Math.min(1, stepDt * 12));
        st.landSquash = Math.max(0, st.landSquash - stepDt * 4.5);

        const basePitch = r.air ? -Math.atan2(r.vy, Math.max(5, r.v)) : -Math.atan(slope);
        const wheelieAng = st.wheelieVis * 0.45;
        m.root.rotation.x = basePitch - wheelieAng + st.diveVis;
        if (!r.air && wheelieAng > 0.01) {
          m.root.position.y += 0.34 * (1 - Math.cos(wheelieAng)) + 0.7 * Math.sin(wheelieAng);
        }

        const wobble = r.hitT > 0 ? Math.sin(r.hitT * 40) * 0.12 : 0;
        m.lean.rotation.z = r.lean + wobble;
        m.lean.rotation.y = -r.vx * 0.015;
        m.lean.position.y = -st.landSquash * 0.12;

        // steer fork & spin spoked wheels
        const steer =
          r.steerAngle !== undefined ? r.steerAngle : clamp(-r.ctl.steer * 0.22 + r.lean * 0.1, -0.35, 0.35);
        m.setWheels(r.v, stepDt, steer);
        m.setBraking(r.ctl.brake > 0.12 || (!sim.started && r.v < 0.2));
        m.setNitro(r.nitroT > 0, time);
        m.headPool.visible = this.isDusk && !r.air && distZ < 180;
        if (m.headPoolPivot) m.headPoolPivot.rotation.x = st.wheelieVis * 0.45 - st.diveVis;

        // independent ground-hugging bike shadow that shrinks & fades cleanly when airborne
        t.toWorld(r.z, r.x, 0, m.shadow.position);
        m.shadow.position.y = groundY + 0.04;
        m.shadow.rotation.set(-Math.atan(slope), yaw, 0, 'YXZ');
        const airH = Math.max(0, r.yb - groundY);
        const shScale = 1 / (1 + airH * 0.22);
        m.shadow.scale.set(m.shadow.userData.baseW * shScale, 1, m.shadow.userData.baseL * shScale);
        m.shadow.material.opacity = clamp(1 - airH * 0.18, 0.18, 1);

        // articulated rider pose
        const crouch = clamp(r.v / 60, 0, 1) * 0.4 + (r.nitroT > 0 ? 0.35 : 0);
        m.pose('ride', time, r.atk, {
          steer,
          lean: r.lean,
          wheelie: st.wheelieVis,
          hitT: r.hitT || 0,
          blockT: r.blockT || 0,
          charge: r.atk ? r.atk.charge || 0 : r.charge || 0,
          chargeSide: r.chargeSide || (r.ctl?.chargeL ? -1 : r.ctl?.chargeR ? 1 : 1),
          crouch,
        });
        if (!r.atk && !(r.charge > 0.05) && m.weaponMesh) m.weaponTo(1);

        // continuous riding FX (skid marks, offroad dust, engine damage smoke, rev exhaust)
        if (isVisibleClose && !r.air) {
          const skidVal =
            r.skid !== undefined ? r.skid : r.v > 10 && (r.ctl.brake > 0.4 || Math.abs(r.lean) > 0.58) ? 0.6 : 0;
          if (skidVal > 0.25 && Math.abs(r.x) <= ROAD_HALF + 0.2) {
            if (st.hasPrevSkid) {
              this.fx.addSkid(st.skidX, st.skidY, st.skidZ, m.root.position.x, groundY, m.root.position.z, slope, yaw);
            }
            st.skidX = m.root.position.x;
            st.skidY = groundY;
            st.skidZ = m.root.position.z;
            st.hasPrevSkid = true;
          } else {
            st.hasPrevSkid = false;
          }

          st.puffAcc += stepDt;
          const off = r.offroad || (Math.abs(r.x) > ROAD_HALF + 0.2 ? (Math.abs(r.x) > SHOULDER ? 2 : 1) : 0);
          if (off > 0 && r.v > 8 && st.puffAcc > 0.045) {
            st.puffAcc = 0;
            this.fx.emitPuff(
              m.root.position.x - Math.sin(yaw) * 0.7 + (Math.random() - 0.5) * 0.3,
              groundY + 0.18,
              m.root.position.z - Math.cos(yaw) * 0.7 + (Math.random() - 0.5) * 0.3,
              (Math.random() - 0.5) * 2.2,
              1.1 + Math.random() * 1.4,
              (Math.random() - 0.5) * 2.2,
              off > 1 ? 0.9 : 0.65,
              0.42,
              this.fx.dirtCol,
            );
          } else if (r.dmg > r.armor * 0.55 && st.puffAcc > 0.08) {
            st.puffAcc = 0;
            this.fx.emitPuff(
              m.root.position.x,
              r.yb + 0.65,
              m.root.position.z,
              (Math.random() - 0.5) * 0.8,
              1.8 + Math.random(),
              (Math.random() - 0.5) * 0.8,
              0.6 + (r.dmg / r.armor) * 0.4,
              0.55,
              _c.set('#2e3036'),
            );
          } else if (((!sim.started && (r.rev || 0) > 0.25) || r.nitroT > 0) && st.puffAcc > 0.06) {
            st.puffAcc = 0;
            this.fx.emitPuff(
              m.root.position.x - Math.sin(yaw) * 0.95,
              r.yb + 0.45,
              m.root.position.z - Math.cos(yaw) * 0.95,
              (Math.random() - 0.5) * 0.8,
              0.6 + Math.random() * 0.6,
              (Math.random() - 0.5) * 0.8,
              0.45,
              0.28,
              _c.set(r.nitroT > 0 ? '#7ad8ff' : '#969aa2'),
            );
          }
        } else {
          st.hasPrevSkid = false;
        }
      } else {
        // crashed bike lying/sliding on the road aligned to slope
        const groundB = t.heightAt(r.bz);
        const slopeB = smoothSlope(t, r.bz);
        const yawB = t.yawAt(r.bz) + (1 - Math.min(1, r.bv / 20)) * 0.4 * r.bside;
        t.toWorld(r.bz, r.bx, 0, m.root.position);
        m.root.position.y = groundB;
        m.root.rotation.y = yawB;
        m.root.rotation.x = -Math.atan(slopeB);
        m.lean.rotation.z = r.bside * 1.35 * r.bfall;
        m.lean.rotation.y = 0;
        m.lean.position.y = 0;
        m.setWheels(r.bv, stepDt, r.bside * 0.25);
        m.setBraking(false);
        m.setNitro(false, time);
        m.headPool.visible = false;

        // crashed bike shadow flat on ground
        m.shadow.position.set(m.root.position.x, groundB + 0.04, m.root.position.z);
        m.shadow.rotation.set(-Math.atan(slopeB), yawB, 0, 'YXZ');
        m.shadow.scale.set(m.shadow.userData.baseW * (1 + 0.5 * r.bfall), 1, m.shadow.userData.baseL);
        m.shadow.material.opacity = 0.85;

        // sliding bike scrape sparks & skid
        if (isVisibleClose && r.bv > 2.2) {
          if (st.hasPrevSkid) {
            this.fx.addSkid(st.skidX, st.skidY, st.skidZ, m.root.position.x, groundB, m.root.position.z, slopeB, yawB);
          }
          st.skidX = m.root.position.x;
          st.skidY = groundB;
          st.skidZ = m.root.position.z;
          st.hasPrevSkid = true;
          if (Math.random() < 0.65) {
            this.fx.emitSparks(m.root.position.x, groundB + 0.16, m.root.position.z, 0, 1.0, r.bv * 0.15, 2, false);
          }
        } else {
          st.hasPrevSkid = false;
        }
        if (isVisibleClose && r.wrecked && Math.random() < 0.25) {
          this.fx.emitPuff(
            m.root.position.x,
            groundB + 0.35,
            m.root.position.z,
            (Math.random() - 0.5) * 0.7,
            1.6,
            (Math.random() - 0.5) * 0.7,
            0.85,
            0.7,
            _c.set('#282a30'),
          );
        }

        // dismounted rider pose + shadow
        const rd = m.rider;
        const groundR = t.heightAt(r.rz);
        const slopeR = smoothSlope(t, r.rz);
        const yawR = t.yawAt(r.rz);
        t.toWorld(r.rz, r.rx, 0, rd.position);

        m.riderShadow.position.set(rd.position.x, groundR + 0.04, rd.position.z);
        m.riderShadow.rotation.set(-Math.atan(slopeR), yawR, 0, 'YXZ');
        const rAirH = Math.max(0, r.ry - groundR);
        const rSh = 1 / (1 + rAirH * 0.22);
        m.riderShadow.scale.set(m.riderShadow.userData.baseW * rSh, 1, m.riderShadow.userData.baseL * rSh);
        m.riderShadow.material.opacity = clamp(0.9 - rAirH * 0.15, 0.2, 0.9);

        if (r.state === 'fly') {
          rd.position.y = r.ry;
          rd.rotation.set(r.rrot, yawR + (r.rrotY || 0), r.rrotZ || 0);
          m.pose('fly', time + r.st);
        } else if (r.state === 'slide') {
          rd.position.y = Math.max(groundR + 0.28, r.ry);
          rd.rotation.set(-Math.PI / 2 + Math.sin(r.rrot) * 0.1, yawR, 0);
          m.pose('lie', time);
          if (isVisibleClose && Math.random() < 0.4) {
            this.fx.emitPuff(rd.position.x, groundR + 0.15, rd.position.z, 0, 0.7, 0, 0.55, 0.35, this.fx.dirtCol);
          }
        } else if (r.state === 'lie') {
          rd.position.y = Math.max(groundR + 0.28, r.ry);
          rd.rotation.set(-Math.PI / 2, yawR, 0);
          m.pose('lie', time);
        } else if (r.state === 'run') {
          rd.position.y = groundR + 0.77;
          // compute actual world direction from rider to bike so run direction is always toward bike
          const dxW = m.root.position.x - rd.position.x;
          const dzW = m.root.position.z - rd.position.z;
          const faceYaw = dxW * dxW + dzW * dzW > 0.04 ? Math.atan2(dxW, dzW) : yawR;
          rd.rotation.set(0, faceYaw, 0);
          m.pose('run', time + r.st);
        } else if (r.state === 'mount') {
          const mp = clamp(r.st / 0.45, 0, 1);
          rd.position.x = lerp(rd.position.x, m.root.position.x, mp);
          rd.position.z = lerp(rd.position.z, m.root.position.z, mp);
          rd.position.y = lerp(groundR + 0.77, groundB + 0.8, mp);
          rd.rotation.set(0, yawB, 0);
          m.pose('mount', time, null, { mountP: mp });
        } else {
          rd.position.y = groundR + 0.77;
          rd.rotation.set(0, yawR + Math.PI * 0.5 * r.bside, 0);
          m.pose('stand', time);
        }
      }

      // police strobe lights & ground pools
      if (r.isCop) {
        m.setCopLights(r.cop && r.cop.mode === 'chase' && r.riding, time);
      }

      // record frame-to-frame edge states
      st.prevRiding = r.riding;
      st.prevAir = r.air;
      st.prevAirT = r.airT || 0;
      st.prevHitT = r.hitT || 0;
      st.prevBlockT = r.blockT || 0;
      st.prevPush = r.push || 0;
      st.prevLandT = r.landT || 0;
      st.prevX = r.x;
      st.prevZ = r.z;
      st.prevY = r.yb;
    }

    // check bike-to-bike rubbing sparks (close pairs near player/camera)
    for (let i = 0; i < racers.length; i++) {
      const a = racers[i];
      if (!a.riding || a.out || Math.abs(a.z - camZ) > 160) continue;
      for (let j = i + 1; j < racers.length; j++) {
        const b = racers[j];
        if (!b.riding || b.out) continue;
        if (Math.abs(a.z - b.z) < 1.35 && Math.abs(a.x - b.x) < 0.85 && Math.abs(a.yb - b.yb) < 0.9) {
          if (Math.random() < 0.35) {
            t.toWorld((a.z + b.z) * 0.5, (a.x + b.x) * 0.5, 0, _v);
            this.fx.emitSparks(_v.x, (a.yb + b.yb) * 0.5 + 0.55, _v.z, 0, 1.2, a.v * 0.25, 2, false);
          }
        }
      }
    }

    // traffic sync with front/rear wheelbase pitch & braking taillights
    const cars = sim.traffic.cars;
    const carMats = carSharedMats();
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i],
        o = this.cars[i];
      const dz = c.z - camZ;
      const vis = Math.abs(dz) < this.range + 12;
      o.visible = vis;
      if (!vis) continue;
      const halfL = o.userData.len * 0.35;
      const yF = t.heightAt(Math.min(t.end, c.z + halfL));
      const yB = t.heightAt(Math.max(0, c.z - halfL));
      t.toWorld(c.z, c.x, 0, o.position);
      o.position.y = (yF + yB) * 0.5;
      const cSlope = (yF - yB) / (2 * halfL);
      o.rotation.y = t.yawAt(c.z) + (c.v < 0 ? Math.PI : 0);
      o.rotation.x = Math.atan(cSlope) * (c.v < 0 ? 1 : -1);
      const tail = o.userData.tail;
      if (tail) tail.material = c.braking ? carMats.tailBright : carMats.tailDim;
    }

    // dropped weapon pickups (sim.pickups if present)
    const pickups = sim.pickups || [];
    let pIdx = 0;
    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      if (p.taken) {
        if (!this.pickupPrevTaken.has(p.id)) {
          this.pickupPrevTaken.add(p.id);
          t.toWorld(p.z, p.x, 0.5, _v);
          this.fx.emitSparks(_v.x, _v.y, _v.z, 0, 2.0, 0, 10, true);
        }
        continue;
      }
      if (Math.abs(p.z - camZ) > 320 || pIdx >= this.pickupPool.length) continue;
      const slot = this.pickupPool[pIdx++];
      if (slot.kind !== p.kind) {
        if (slot.weapon) slot.grp.remove(slot.weapon);
        slot.weapon = new THREE.Mesh(weaponGeo(p.kind), vcMat);
        slot.weapon.rotation.order = 'YXZ';
        slot.weapon.position.set(0, 0.55, 0);
        slot.weapon.rotation.set(-0.45, 0, 0);
        slot.grp.add(slot.weapon);
        slot.kind = p.kind;
      }
      t.toWorld(p.z, p.x, 0, slot.grp.position);
      if (slot.weapon) {
        slot.weapon.position.y = 0.55 + Math.sin(time * 4.5 + i) * 0.1;
        slot.weapon.rotation.y = time * 3.0 + (p.rot || 0);
      }
      slot.grp.visible = true;
    }
    for (let i = pIdx; i < this.pickupPool.length; i++) {
      this.pickupPool[i].grp.visible = false;
    }

    // destructible prop debris bursts when sim marks d.hit = true
    const dests = sim.layout?.destructibles;
    if (dests) {
      for (let i = 0; i < dests.length; i++) {
        const d = dests[i];
        if (d.hit && !this.hitDestructibles.has(d)) {
          this.hitDestructibles.add(d);
          if (Math.abs(d.z - camZ) < 180) {
            t.toWorld(d.z, d.x, d.placement?.y ?? d.y ?? 0, _v);
            const dk = d.kind || d.type;
            const col = dk === 'cone' ? '#ff5a18' : dk === 'barrel' ? '#e65018' : '#9c6e3b';
            this.fx.emitDebris(_v.x, _v.y + 0.35, _v.z, 0, 3.8, 8, 12, col);
            this.fx.emitPuff(_v.x, _v.y + 0.3, _v.z, 0, 1.4, 0, 0.85, 0.45, _c.set('#b8b4aa'));
          }
        }
      }
    }

    // start gantry lights (sequential 3-2-1 red countdown -> all green on GO!)
    this.startLampsGrp.visible = camZ < 190;
    if (this.startLampsGrp.visible) {
      if (sim.started) {
        for (let i = 0; i < this.startLamps.length; i++) this.startLamps[i].material = this.startMatGo;
      } else if (typeof sim.countdown === 'number' && Number.isFinite(sim.countdown)) {
        const left = sim.countdown;
        const lit = left > 3 ? 0 : left > 2 ? 1 : left > 1 ? 2 : left > 0 ? 3 : 4;
        for (let i = 0; i < this.startLamps.length; i++) {
          this.startLamps[i].material = i < lit ? this.startMatRed : this.startMatOff;
        }
      } else {
        for (let i = 0; i < this.startLamps.length; i++) this.startLamps[i].material = this.startMatRed;
      }
    }

    this.fx.update(stepDt, sim.camTarget, t);
  }

  dispose() {
    for (const m of this.models.values()) {
      this.scene.remove(m.root, m.shadow, m.riderShadow);
      if (!m.mounted) this.scene.remove(m.rider);
      if (m.shadow?.userData.ownMat && m.shadow.material) m.shadow.material.dispose();
      if (m.riderShadow?.userData.ownMat && m.riderShadow.material) m.riderShadow.material.dispose();
    }
    this.models.clear();
    this.state.clear();

    for (const o of this.cars) this.scene.remove(o);
    this.cars.length = 0;

    for (const slot of this.pickupPool) this.scene.remove(slot.grp);
    this.pickupPool.length = 0;
    this.pickupPrevTaken.clear();
    this.hitDestructibles.clear();
    this.pickupRingGeo.dispose();
    this.pickupRingMat.dispose();

    this.scene.remove(this.startLampsGrp);
    this.startLampGeo.dispose();
    this.startMatOff.dispose();
    this.startMatRed.dispose();
    this.startMatGo.dispose();

    this.fx.dispose();
  }
}
