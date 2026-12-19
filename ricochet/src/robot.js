// A low-poly guard robot, with invisible head and body hitboxes.
import * as THREE from 'three';

let M = null;
function mats() {
  if (M) return M;
  M = {
    body: new THREE.MeshStandardMaterial({ color: '#3b424c', roughness: 0.55, metalness: 0.35, flatShading: true }),
    accent: new THREE.MeshStandardMaterial({
      color: '#ff7a2f',
      roughness: 0.5,
      emissive: '#ff5a10',
      emissiveIntensity: 0.25,
      flatShading: true,
    }),
    joint: new THREE.MeshStandardMaterial({ color: '#1c2026', roughness: 0.8 }),
    visor: new THREE.MeshBasicMaterial({ color: '#5ff3ff' }),
    visorAlert: new THREE.MeshBasicMaterial({ color: '#ff3040' }),
    shield: new THREE.MeshStandardMaterial({
      color: '#8fb0c8',
      metalness: 0.6,
      roughness: 0.3,
      emissive: '#0b2233',
      emissiveIntensity: 0.6,
    }),
    shieldEdge: new THREE.LineBasicMaterial({ color: '#7fe6ff', transparent: true, opacity: 0.7 }),
  };
  return M;
}

function part(geo, mat, x, y, z, name) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.name = name || '';
  return m;
}

export class Robot {
  constructor(def, sniperPos) {
    const m = mats();
    this.def = def;
    this.alive = true;
    this.alert = false;
    this.phase = Math.random() * 10;
    this.group = new THREE.Group();
    const [x, y, z] = def.p;
    this.base = new THREE.Vector3(x, y, z);
    this.group.position.copy(this.base);
    // face the sniper unless told otherwise
    this.face = def.face ?? Math.atan2(sniperPos.x - x, sniperPos.z - z);
    this.group.rotation.y = this.face;

    const g = this.group;
    this.hip = new THREE.Group();
    this.hip.position.y = 0.82;
    g.add(this.hip);
    this.legL = new THREE.Group();
    this.legL.position.set(-0.15, 0, 0);
    this.legR = new THREE.Group();
    this.legR.position.set(0.15, 0, 0);
    this.hip.add(this.legL, this.legR);
    const legGeo = new THREE.BoxGeometry(0.2, 0.78, 0.24);
    const footGeo = new THREE.BoxGeometry(0.24, 0.1, 0.36);
    for (const L of [this.legL, this.legR]) {
      L.add(part(legGeo, m.body, 0, -0.39, 0, 'body'));
      L.add(part(footGeo, m.joint, 0, -0.77, 0.05, 'body'));
    }
    this.torso = new THREE.Group();
    this.torso.position.y = 0.82;
    g.add(this.torso);
    this.torso.add(part(new THREE.BoxGeometry(0.66, 0.72, 0.4), m.body, 0, 0.38, 0, 'body'));
    this.torso.add(part(new THREE.BoxGeometry(0.5, 0.12, 0.42), m.accent, 0, 0.5, 0.01, 'body'));
    this.torso.add(part(new THREE.BoxGeometry(0.28, 0.2, 0.3), m.joint, 0, 0.2, -0.28, 'body')); // backpack
    this.armL = new THREE.Group();
    this.armL.position.set(-0.42, 0.66, 0);
    this.armR = new THREE.Group();
    this.armR.position.set(0.42, 0.66, 0);
    const armGeo = new THREE.BoxGeometry(0.15, 0.62, 0.18);
    this.armL.add(part(armGeo, m.body, 0, -0.3, 0, 'body'));
    this.armR.add(part(armGeo, m.body, 0, -0.3, 0, 'body'));
    this.torso.add(this.armL, this.armR);

    this.neck = new THREE.Group();
    this.neck.position.y = 0.78;
    this.torso.add(this.neck);
    this.head = part(new THREE.BoxGeometry(0.42, 0.36, 0.4), m.body, 0, 0.2, 0, 'head');
    this.neck.add(this.head);
    this.visor = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.08, 0.02), m.visor);
    this.visor.position.set(0, 0.02, 0.205);
    this.visor.name = 'head';
    this.head.add(this.visor);
    const ant = part(new THREE.BoxGeometry(0.03, 0.22, 0.03), m.joint, 0.12, 0.28, -0.05, 'head');
    this.head.add(ant);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.06), m.accent);
    tip.position.y = 0.12;
    ant.add(tip);

    this.meshes = [];
    g.traverse((o) => {
      if (o.isMesh) {
        o.userData.robot = this;
        o.userData.part = o.name === 'head' ? 'head' : 'body';
        this.meshes.push(o);
      }
    });

    // Invisible hitboxes, a little bigger than the robot, so near-misses that look like hits count.
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const bodyBox = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.6, 0.6), hitMat);
    bodyBox.position.y = 0.8;
    bodyBox.userData = { robot: this, part: 'body' };
    const headBox = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.5, 0.58), hitMat);
    headBox.position.y = 0.2;
    headBox.userData = { robot: this, part: 'head' };
    g.add(bodyBox);
    this.neck.add(headBox);
    this.hitboxes = [headBox, bodyBox];
    this.bodyBox = bodyBox;

    // Shield robots carry a steel plate that covers them from the front: bullets bounce off it.
    this.shield = null;
    if (def.shield) {
      const sh = new THREE.Mesh(new THREE.BoxGeometry(1.05, 2.3, 0.1), m.shield);
      sh.position.set(0, 1.15, 0.44);
      sh.castShadow = true;
      sh.userData = { mat: 'metal', shieldOf: this };
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(sh.geometry), m.shieldEdge);
      edges.raycast = () => {};
      sh.add(edges);
      g.add(sh);
      this.shield = sh;
    }
    // Robots with a cover spot run there and crouch when they hear trouble.
    this.cover = def.cover ? new THREE.Vector3(def.cover[0], y, def.cover[1]) : null;
    this.crouch = 0;

    this.patrol = def.patrol ? new THREE.Vector3(def.patrol[0], y, def.patrol[1]) : null;
    this.walkT = Math.random();
    this.walkDir = 1;
    if (this.patrol) this.group.position.lerpVectors(this.base, this.patrol, this.walkT);
  }

  setAlert() {
    if (!this.alive || this.alert) return;
    this.alert = true;
    this.visor.material = mats().visorAlert;
  }

  update(dt, time) {
    if (!this.alive) return;
    const scan = this.alert ? 2.6 : 0.6;
    this.neck.rotation.y = Math.sin(time * scan + this.phase) * (this.alert ? 0.9 : 0.55);
    let moving = false;
    if (this.cover && this.alert) {
      // sprint to cover, then crouch facing the sniper
      const to = this.cover.clone().sub(this.group.position);
      to.y = 0;
      const dist = to.length();
      if (dist > 0.05) {
        const stepLen = Math.min(dist, 3.6 * dt);
        this.group.position.addScaledVector(to.normalize(), stepLen);
        this.turnTo(Math.atan2(to.x, to.z), dt);
        moving = true;
      } else {
        this.turnTo(this.face, dt);
        this.crouch = Math.min(1, this.crouch + dt * 4);
      }
    } else if (this.patrol) {
      const len = this.base.distanceTo(this.patrol);
      if (len > 1e-3) {
        const speed = (this.alert ? 2.6 : 1.1) * (this.def.speed || 1);
        this.walkT += (this.walkDir * speed * dt) / len;
        if (this.walkT > 1) {
          this.walkT = 1;
          this.walkDir = -1;
        }
        if (this.walkT < 0) {
          this.walkT = 0;
          this.walkDir = 1;
        }
        this.group.position.lerpVectors(this.base, this.patrol, this.walkT);
        const dir = this.walkDir > 0 ? this.patrol.clone().sub(this.base) : this.base.clone().sub(this.patrol);
        this.turnTo(Math.atan2(dir.x, dir.z), dt);
        moving = true;
      }
    }
    const step = time * (this.alert ? 9 : 5) + this.phase;
    const swing = moving ? Math.sin(step) * 0.5 : 0;
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;
    this.armL.rotation.x = -swing * 0.8;
    this.armR.rotation.x = swing * 0.8;
    const bob = moving ? Math.abs(Math.cos(step)) * 0.05 : Math.sin(time * 1.6 + this.phase) * 0.012;
    const low = this.crouch * 0.5;
    this.torso.position.y = 0.82 + bob - low;
    this.hip.position.y = 0.82 + bob - low;
    if (this.crouch > 0) {
      this.legL.rotation.x = this.legR.rotation.x = -this.crouch * 0.9;
      this.bodyBox.scale.y = 1 - this.crouch * 0.32;
      this.bodyBox.position.y = 0.8 * this.bodyBox.scale.y;
    }
  }

  turnTo(target, dt) {
    let d = target - this.group.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.group.rotation.y += d * Math.min(1, dt * 8);
  }

  // Thrown by an explosion at `from`.
  blast(from, fx, scene) {
    const c = this.group.position.clone().add(new THREE.Vector3(0, 1, 0));
    const dir = c.clone().sub(from).normalize();
    dir.y = Math.max(dir.y, 0.4);
    this.destroy('body', dir.normalize(), c, fx, scene, 2);
  }

  // Break apart. `dir` is the bullet's direction, `point` where it struck.
  destroy(partName, dir, point, fx, scene, force = 1) {
    if (!this.alive) return;
    this.alive = false;
    if (this.shield) {
      scene.attach(this.shield);
      this.shield.userData.mat = null;
      fx.addDebris(
        this.shield,
        dir
          .clone()
          .multiplyScalar(3 * force)
          .add(new THREE.Vector3(0, 2, 0)),
        this.group.position.y,
      );
    }
    this.group.updateMatrixWorld(true);
    const center = this.group.position.clone().add(new THREE.Vector3(0, 1.1, 0));
    const groundY = this.group.position.y;
    const pieces = this.meshes.filter((m) => m !== this.visor);
    for (const h of this.hitboxes) h.removeFromParent();
    for (const m of pieces) {
      scene.attach(m);
      m.userData.robot = null;
      const wp = m.position;
      const isHead = m === this.head;
      const away = wp.clone().sub(center).normalize();
      const v = away.multiplyScalar(1.5 + Math.random() * 2.5);
      if (isHead && partName === 'head') {
        v.addScaledVector(dir, 13).add(new THREE.Vector3(0, 5, 0));
      } else {
        v.addScaledVector(dir, (partName === 'head' ? 2 : 5 + Math.random() * 3) * force);
        v.y += (2 + Math.random() * 3) * force;
      }
      fx.addDebris(m, v, groundY);
    }
    fx.sparks(point, dir.clone().negate(), partName === 'head' ? 90 : 60, partName === 'head' ? 9 : 7, '#ffd27a');
    fx.sparks(point, dir, 40, 8, '#7ff3ff');
    fx.smoke(center, 3);
    fx.flash(center);
  }
}
