// Draws a RaceSim: a bike model per racer (rider detached when thrown off) and the traffic.
import * as THREE from 'three';
import { BikeModel, carGeos, carPaint, vcMat } from './models.js';
import { blobShadow } from './shadow.js';

const NEAR = 450;

export class RaceView {
  constructor(scene, sim) {
    this.scene = scene;
    this.sim = sim;
    this.models = new Map();
    for (const r of sim.racers) this.add(r);
    const geos = carGeos();
    this.cars = sim.traffic.cars.map((c) => {
      const g = geos[c.type];
      const obj = new THREE.Group();
      obj.rotation.order = 'YXZ';
      obj.add(
        new THREE.Mesh(g.paint, carPaint(c.paint)),
        new THREE.Mesh(g.dark, vcMat),
        blobShadow(g.wid * 1.5, g.len * 1.15),
      );
      obj.visible = false;
      scene.add(obj);
      return obj;
    });
  }

  add(r) {
    const m = new BikeModel({ ...r.colors, cop: r.isCop });
    m.shadow = blobShadow(1.0, 2.6);
    m.root.add(m.shadow);
    m.setWeapon(r.weapon);
    this.scene.add(m.root);
    this.models.set(r.id, m);
  }

  sync(camZ) {
    const sim = this.sim,
      t = sim.track,
      time = sim.time;
    for (const r of sim.racers) {
      const m = this.models.get(r.id);
      // keep the rider on the bike exactly while riding
      if (r.riding && !m.mounted) m.mount();
      else if (!r.riding && m.mounted) m.dismount(this.scene);
      const z = r.riding ? r.z : r.bz;
      const hideCop = r.isCop && r.cop.mode === 'gone';
      m.root.visible = !r.out && !hideCop && Math.abs(z - camZ) < NEAR;
      if (!m.mounted) m.rider.visible = !r.out && Math.abs(r.rz - camZ) < NEAR;
      if (!m.root.visible && (m.mounted || !m.rider.visible)) continue;
      m.setWeapon(r.weapon);
      if (r.riding) {
        t.toWorld(r.z, r.x, 0, m.root.position);
        m.root.position.y = r.yb;
        m.root.rotation.y = t.yawAt(r.z);
        m.root.rotation.x = r.air ? -Math.atan2(r.vy, Math.max(5, r.v)) : -Math.atan(t.slopeAt(r.z));
        const wobble = r.hitT > 0 ? Math.sin(r.hitT * 40) * 0.12 : 0;
        m.lean.rotation.z = r.lean + wobble;
        m.lean.rotation.y = -r.vx * 0.015;
        m.shadow.position.y = t.heightAt(r.z) - r.yb + 0.04;
        m.pose('ride', time, r.atk);
        if (!r.atk && m.weaponMesh) m.weaponTo(1);
      } else {
        // bike lying in the road
        t.toWorld(r.bz, r.bx, 0, m.root.position);
        m.root.position.y += 0.05;
        m.root.rotation.y = t.yawAt(r.bz) + (1 - Math.min(1, r.bv / 20)) * 0.4 * r.bside;
        m.root.rotation.x = 0;
        m.lean.rotation.z = r.bside * 1.35 * r.bfall;
        m.lean.rotation.y = 0;
        m.shadow.position.y = 0.04;
        const rd = m.rider;
        t.toWorld(r.rz, r.rx, 0, rd.position);
        rd.position.y = r.ry;
        const yaw = t.yawAt(r.rz);
        if (r.state === 'fly') {
          rd.rotation.set(r.rrot, yaw, 0);
          m.pose('fly', time);
        } else if (r.state === 'slide') {
          rd.rotation.set(-Math.PI / 2 + Math.sin(r.rrot) * 0.3, yaw, 0);
          m.pose('lie', time);
        } else if (r.state === 'lie') {
          rd.rotation.set(-Math.PI / 2, yaw, 0);
          m.pose('lie', time);
        } else if (r.state === 'run') {
          rd.rotation.set(0, yaw + (r.runDir || 0), 0);
          m.pose('run', time + r.st);
        } else {
          rd.rotation.set(0, yaw + Math.PI * 0.5 * r.bside, 0);
          m.pose('stand', time);
        }
      }
      if (m.lightR) {
        const on = r.cop.mode === 'chase';
        const ph = Math.floor(time * 8) % 2;
        m.lightR.visible = on && ph === 0;
        m.lightB.visible = on && ph === 1;
      }
    }
    const cars = sim.traffic.cars;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i],
        o = this.cars[i];
      const vis = Math.abs(c.z - camZ) < 650;
      o.visible = vis;
      if (!vis) continue;
      t.toWorld(c.z, c.x, 0, o.position);
      o.rotation.y = t.yawAt(c.z) + (c.v < 0 ? Math.PI : 0);
      o.rotation.x = Math.atan(t.slopeAt(c.z)) * (c.v < 0 ? 1 : -1);
    }
  }

  dispose() {
    for (const m of this.models.values()) {
      this.scene.remove(m.root);
      if (!m.mounted) this.scene.remove(m.rider);
    }
    for (const o of this.cars) this.scene.remove(o);
  }
}
