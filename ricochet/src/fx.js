// Visual effects: sparks, smoke, flying robot parts, a flash light, impact marks and the bullet with its trail.
import * as THREE from 'three';
import { makeBulletMesh, makeWake, holeTexture, scrapeTexture, dentTexture, BULLET_LEN } from './bullet.js';

const MAX_DECALS = 70;

const MAX_SPARKS = 700;
const LITTER_LIFE = 4; // seconds before chips and glass shards shrink away

const down = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, -1, 0);

export class FX {
  constructor(scene) {
    this.scene = scene;
    // sparks: one Points object, recycled
    const geo = new THREE.BufferGeometry();
    this.sPos = new Float32Array(MAX_SPARKS * 3);
    this.sCol = new Float32Array(MAX_SPARKS * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.sPos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.sCol, 3));
    this.sVel = new Float32Array(MAX_SPARKS * 3);
    this.sLife = new Float32Array(MAX_SPARKS);
    this.sMax = new Float32Array(MAX_SPARKS);
    this.sBase = new Float32Array(MAX_SPARKS * 3);
    this.sNext = 0;
    this.sparkT = 0; // time until the last spark has gone out
    const dot = document.createElement('canvas');
    dot.width = dot.height = 32;
    const dg = dot.getContext('2d');
    const grad = dg.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.8)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    dg.fillStyle = grad;
    dg.fillRect(0, 0, 32, 32);
    this.points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        size: 0.12,
        map: new THREE.CanvasTexture(dot),
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.points.frustumCulled = false;
    scene.add(this.points);
    for (let i = 0; i < MAX_SPARKS; i++) this.sPos[i * 3 + 1] = -9999;

    this.debris = [];
    this.colliders = []; // the level's solid surfaces, so parts land on whatever is really below them
    this.smokes = [];
    // soft, lumpy smoke puffs drawn as camera-facing sprites
    const smokeTex = puffTexture();
    this.smokeTint = 1; // darker smoke on dusk/night levels (sprites aren't lit)
    for (let i = 0; i < 48; i++) {
      const m = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: smokeTex, color: '#8d9096', transparent: true, opacity: 0, depthWrite: false }),
      );
      m.visible = false;
      m.raycast = () => {};
      scene.add(m);
      this.smokes.push({ m, life: 0, max: 1, v: new THREE.Vector3(), size: 1, alpha: 0.32, drag: 0 });
    }
    this.smokeNext = 0;

    // fireballs for barrel explosions
    this.fireballs = [];
    const fbGeo = new THREE.IcosahedronGeometry(1, 1);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(
        fbGeo,
        new THREE.MeshBasicMaterial({
          color: '#ffb347',
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      m.visible = false;
      m.raycast = () => {};
      scene.add(m);
      this.fireballs.push({ m, t: 0, max: 0.7, size: 4 });
    }
    this.fbNext = 0;
    // expanding shockwave rings on barrel explosions (visualises the blast radius)
    this.waves = [];
    const waveGeo = new THREE.RingGeometry(0.84, 1, 48);
    waveGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(
        waveGeo,
        new THREE.MeshBasicMaterial({
          color: '#ffd080',
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      m.visible = false;
      m.raycast = () => {};
      scene.add(m);
      this.waves.push({ m, t: 0, max: 0.55, size: 5 });
    }
    this.waveNext = 0;
    this.shardGeo = new THREE.BoxGeometry(0.35, 0.35, 0.02);
    this.shardMat = new THREE.MeshStandardMaterial({
      color: '#cdeeff',
      transparent: true,
      opacity: 0.6,
      roughness: 0.05,
      metalness: 0.3,
      side: THREE.DoubleSide,
    });
    this.chunkGeo = new THREE.BoxGeometry(0.4, 0.25, 0.08);

    this.flashLight = new THREE.PointLight('#ffb060', 0, 14, 1.5);
    scene.add(this.flashLight);
    this.flashT = 0;

    // bullet: group (position + heading) > tumble (wobble after ricochets) > spin (rifling) > model
    this.bullet = new THREE.Group();
    this.tumble = new THREE.Group();
    this.spin = new THREE.Group();
    this.slug = makeBulletMesh();
    this.spin.add(this.slug);
    this.tumble.add(this.spin);
    this.wake = makeWake();
    this.bullet.add(this.tumble, this.wake);
    this.bullet.visible = false;
    this.bullet.traverse((o) => {
      o.raycast = () => {};
    });
    scene.add(this.bullet);
    // a small key light that follows the bullet so the copper reads even at night (always in the
    // scene, so turning it on never makes the renderer rebuild its shaders)
    this.bulletLight = new THREE.PointLight('#fff1dc', 0, 1.6, 2);
    scene.add(this.bulletLight);
    this.bState = { wobble: 0, wobbleT: 0, lastRing: null, cam: false };

    // rings of disturbed air left behind the bullet during the bullet cam
    this.rings = [];
    const ringGeo = new THREE.RingGeometry(0.86, 1, 40);
    for (let i = 0; i < 26; i++) {
      const m = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: '#e9f1f7',
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      m.visible = false;
      m.raycast = () => {};
      scene.add(m);
      this.rings.push({ m, t: 0, max: 0.05 });
    }
    this.ringNext = 0;

    // muzzle flash: a stretched star of hot gas
    const mf = document.createElement('canvas');
    mf.width = mf.height = 64;
    const mg = mf.getContext('2d');
    const mgr = mg.createRadialGradient(32, 32, 0, 32, 32, 32);
    mgr.addColorStop(0, 'rgba(255,250,220,1)');
    mgr.addColorStop(0.25, 'rgba(255,190,90,0.9)');
    mgr.addColorStop(1, 'rgba(255,120,30,0)');
    mg.fillStyle = mgr;
    mg.fillRect(0, 0, 64, 64);
    this.muzzleMat = new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(mf),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.muzzleSprites = [0, 1, 2].map(() => {
      const sp = new THREE.Sprite(this.muzzleMat);
      sp.visible = false;
      sp.raycast = () => {};
      scene.add(sp);
      return sp;
    });
    this.muzzleT = 0;

    // impact marks (bullet holes, scrapes, dents), stuck to whatever was hit
    this.decalTex = { hole: holeTexture(), scrape: scrapeTexture(), dent: dentTexture() };
    this.decalMats = {
      hole: new THREE.MeshStandardMaterial({
        map: this.decalTex.hole,
        transparent: true,
        depthWrite: false,
        roughness: 1,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      }),
      scrape: new THREE.MeshStandardMaterial({
        map: this.decalTex.scrape,
        transparent: true,
        depthWrite: false,
        metalness: 0.9,
        roughness: 0.25,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      }),
      dent: new THREE.MeshStandardMaterial({
        map: this.decalTex.dent,
        transparent: true,
        depthWrite: false,
        metalness: 0.8,
        roughness: 0.3,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      }),
    };
    this.decalGeo = new THREE.PlaneGeometry(1, 1);
    this.decals = [];
    this.chipGeo = new THREE.BoxGeometry(0.035, 0.025, 0.03);
    this.chipMats = {};

    this.TRAIL = 70;
    const tg = new THREE.BufferGeometry();
    this.tPos = new Float32Array(this.TRAIL * 3);
    this.tCol = new Float32Array(this.TRAIL * 3);
    tg.setAttribute('position', new THREE.BufferAttribute(this.tPos, 3));
    tg.setAttribute('color', new THREE.BufferAttribute(this.tCol, 3));
    this.trail = new THREE.Line(
      tg,
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.trail.frustumCulled = false;
    this.trail.visible = false;
    scene.add(this.trail);
    this.trailPts = [];
  }

  // Draw one of everything, once, in front of the camera (`render`): the graphics driver then builds every effect's
  // shader while the level loads, not in the middle of the first shot.
  warmUp(camera, render) {
    const at = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(3).add(camera.position);
    const temp = [
      ...Object.values(this.decalMats).map((m) => new THREE.Mesh(this.decalGeo, m)),
      new THREE.Mesh(this.shardGeo, this.shardMat),
      new THREE.Mesh(this.chipGeo, this.chipMat('#9d968b')),
    ];
    const pooled = [this.smokes, this.fireballs, this.waves, this.rings].map((pool) => pool[0].m);
    const all = [...temp, ...pooled, this.muzzleSprites[0], this.bullet, this.trail, this.points];
    for (const o of temp) this.scene.add(o);
    for (const o of all) {
      o.visible = true;
      if (o !== this.trail && o !== this.points) o.position.copy(at);
    }
    render();
    for (const o of all) o.visible = false;
    for (const o of temp) this.scene.remove(o);
  }

  chipMat(color) {
    return (this.chipMats[color] ||= new THREE.MeshStandardMaterial({ color, roughness: 1 }));
  }

  sparks(pos, normal, count, speed, color = '#ffd27a') {
    const c = new THREE.Color(color);
    this.points.visible = true;
    this.sparkT = 1.35;
    for (let n = 0; n < count; n++) {
      const i = this.sNext;
      this.sNext = (this.sNext + 1) % MAX_SPARKS;
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      if (v.dot(normal) < 0) v.reflect(normal);
      v.addScaledVector(normal, 0.6)
        .normalize()
        .multiplyScalar(speed * (0.3 + Math.random()));
      this.sPos.set([pos.x, pos.y, pos.z], i * 3);
      this.sVel.set([v.x, v.y, v.z], i * 3);
      const k = 0.7 + Math.random() * 0.5;
      this.sBase.set([c.r * k, c.g * k, c.b * k], i * 3);
      this.sMax[i] = this.sLife[i] = 0.4 + Math.random() * 0.9;
    }
  }

  // opts: color, size (1 = metre-wide puffs), spread, vel (base velocity), alpha, life, drag
  smoke(pos, count, opts = {}) {
    const { color = '#8d9096', size = 1, spread = 0.6, vel = null, alpha = 0.32, life = 1.6, drag = 0 } = opts;
    for (let n = 0; n < count; n++) {
      const s = this.smokes[this.smokeNext];
      this.smokeNext = (this.smokeNext + 1) % this.smokes.length;
      s.m.visible = true;
      s.m.material.color.set(color).multiplyScalar(this.smokeTint);
      s.m.material.rotation = Math.random() * Math.PI * 2;
      s.spinRate = (Math.random() - 0.5) * 0.8;
      s.m.position
        .copy(pos)
        .add(
          new THREE.Vector3(
            (Math.random() - 0.5) * spread,
            Math.random() * spread * 0.8,
            (Math.random() - 0.5) * spread,
          ),
        );
      s.v.set((Math.random() - 0.5) * 1.2 * size, (0.6 + Math.random()) * size, (Math.random() - 0.5) * 1.2 * size);
      if (vel) s.v.addScaledVector(vel, 0.6 + Math.random() * 0.8);
      s.max = s.life = life + Math.random() * life * 0.9;
      s.size = size;
      s.alpha = alpha;
      s.drag = drag;
    }
  }

  // Muzzle blast where the shot leaves the rifle: flash, then a cone of smoke pushed forward.
  muzzle(pos, dir) {
    this.muzzleT = 0.07;
    this.muzzleSprites.forEach((sp, i) => {
      sp.visible = true;
      sp.position.copy(pos).addScaledVector(dir, 0.35 + i * 0.28);
      sp.scale.setScalar(0.55 - i * 0.12);
    });
    this.flashLight.position.copy(pos).addScaledVector(dir, 0.5);
    this.flashT = 0.05;
    // smoke rolls out to the sides of the line of fire, not across the camera's view
    const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    for (const k of [-1, 1]) {
      this.smoke(
        pos
          .clone()
          .addScaledVector(dir, 0.9)
          .addScaledVector(side, 0.35 * k),
        2,
        {
          color: '#c9c6c0',
          size: 0.22,
          spread: 0.12,
          vel: dir
            .clone()
            .multiplyScalar(2.5)
            .addScaledVector(side, 1.2 * k),
          alpha: 0.14,
          life: 1,
          drag: 3,
        },
      );
    }
  }

  // Concrete or wood chips knocked off a surface.
  chips(point, normal, color, n = 6) {
    const mat = this.chipMat(color);
    for (let i = 0; i < n; i++) {
      const c = new THREE.Mesh(this.chipGeo, mat);
      c.position.copy(point).addScaledVector(normal, 0.03);
      c.scale.setScalar(0.5 + Math.random());
      c.raycast = () => {};
      this.scene.add(c);
      const v = normal
        .clone()
        .multiplyScalar(2 + Math.random() * 4)
        .add(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2.5, (Math.random() - 0.5) * 3));
      this.addDebris(c, v, 0, true);
    }
  }

  // A mark where a bullet struck: 'hole' (concrete etc.), 'scrape' (glanced off steel along `dir`),
  // 'dent' (stopped in steel). It sticks to `object`, so it moves with moving plates.
  mark(object, point, normal, dir, kind) {
    if (!object || !object.parent) return;
    const d = new THREE.Mesh(this.decalGeo, this.decalMats[kind]);
    d.raycast = () => {};
    const z = normal.clone().normalize();
    // x runs along the bullet's direction across the surface (for the stretched scrape)
    let x = dir ? dir.clone().addScaledVector(z, -dir.dot(z)) : new THREE.Vector3();
    if (x.lengthSq() < 1e-4) x = new THREE.Vector3(1, 0, 0).cross(z);
    if (x.lengthSq() < 1e-4) x = new THREE.Vector3(0, 1, 0).cross(z);
    x.normalize();
    if (kind !== 'scrape') x.applyAxisAngle(z, Math.random() * Math.PI * 2);
    const y = new THREE.Vector3().crossVectors(z, x);
    d.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    d.position.copy(point).addScaledVector(z, 0.004);
    const s = kind === 'hole' ? 0.36 + Math.random() * 0.08 : kind === 'scrape' ? 0.24 : 0.14;
    d.scale.set(kind === 'scrape' ? s * 1.6 : s, s, 1);
    d.renderOrder = 2;
    object.attach(d);
    this.decals.push(d);
    if (this.decals.length > MAX_DECALS) this.decals.shift().removeFromParent();
  }

  flash(pos) {
    this.flashLight.position.copy(pos);
    this.flashT = 0.5;
  }

  fireball(pos, size = 4.5) {
    const f = this.fireballs[this.fbNext];
    this.fbNext = (this.fbNext + 1) % this.fireballs.length;
    f.m.position.copy(pos);
    f.m.visible = true;
    f.t = 0;
    f.size = size;
    f.m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    const w = this.waves[this.waveNext];
    this.waveNext = (this.waveNext + 1) % this.waves.length;
    w.m.position.set(pos.x, Math.max(0.08, pos.y - 0.45), pos.z);
    w.m.visible = true;
    w.t = 0;
    w.size = size * 1.15;
  }

  // Break a glass pane into flying shards.
  shatter(mesh, point, dir) {
    const box = new THREE.Box3().setFromObject(mesh);
    const size = box.getSize(new THREE.Vector3());
    const n = Math.min(26, 8 + Math.round(size.x * size.y * 0.6 + size.z * size.y * 0.6));
    for (let i = 0; i < n; i++) {
      const s = new THREE.Mesh(this.shardGeo, this.shardMat);
      s.scale.setScalar(0.5 + Math.random() * 1.2);
      // shards near the impact point fly fastest
      s.position.set(
        THREE.MathUtils.lerp(box.min.x, box.max.x, Math.random()),
        THREE.MathUtils.lerp(box.min.y, box.max.y, Math.random()),
        THREE.MathUtils.lerp(box.min.z, box.max.z, Math.random()),
      );
      s.position.lerp(point, 0.5 * Math.random());
      s.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      s.raycast = () => {};
      this.scene.add(s);
      const v = dir
        .clone()
        .multiplyScalar(3 + Math.random() * 6)
        .add(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3));
      this.addDebris(s, v, Math.max(0, box.min.y - 0.2), true); // lands on the floor under the pane
    }
    this.sparks(point, dir, 40, 5, '#e6f7ff');
  }

  // Bits of a barrel after it explodes.
  chunks(pos, material, n = 6) {
    for (let i = 0; i < n; i++) {
      const c = new THREE.Mesh(this.chunkGeo, material);
      c.position
        .copy(pos)
        .add(new THREE.Vector3((Math.random() - 0.5) * 0.6, Math.random() * 0.6, (Math.random() - 0.5) * 0.6));
      c.castShadow = true;
      c.raycast = () => {};
      this.scene.add(c);
      const v = new THREE.Vector3((Math.random() - 0.5) * 14, 5 + Math.random() * 8, (Math.random() - 0.5) * 14);
      this.addDebris(c, v, pos.y - 0.55);
    }
  }

  // `small`: litter that shrinks away after a few seconds.
  addDebris(mesh, v, groundY, small = false) {
    this.debris.push({
      mesh,
      v,
      w: new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14),
      groundY,
      rest: false,
      small,
      age: 0,
      scale: mesh.scale.x,
    });
  }

  // Environment reflections for the bullet's copper jacket (a capture of the current level).
  setEnv(tex) {
    for (const m of [this.slug.material, this.decalMats.scrape, this.decalMats.dent]) {
      if (!m.envMap) m.needsUpdate = true; // only the first one changes the shader
      m.envMap = tex;
    }
  }

  // `cam`: the bullet cam is following this shot (show the air wake and rings).
  startTrail(cam = false) {
    this.trailPts.length = 0;
    this.trail.visible = !cam; // in the bullet cam the trail appears once the bullet has landed
    this.bullet.visible = true;
    this.wake.visible = false; // the air cone read as a light beam; rings show the air instead
    const b = this.bState;
    b.cam = cam;
    b.wobble = 0;
    b.wobbleT = 0;
    b.lastRing = null;
    this.slug.scale.set(1, 1, 1);
    this.tumble.rotation.set(0, 0, 0);
  }

  // Place the bullet. `realDt` drives the rifling spin; `camPos` places its key light.
  moveBullet(pos, dir, realDt, camPos) {
    const b = this.bState;
    this.bullet.position.copy(pos);
    this.bullet.lookAt(pos.x + dir.x, pos.y + dir.y, pos.z + dir.z);
    this.spin.rotation.z += realDt * (b.cam ? 9 : 40);
    // after a ricochet the bullet tumbles, less and less
    b.wobbleT += realDt;
    b.wobble *= Math.exp(-realDt * 0.6);
    this.tumble.rotation.x = Math.sin(b.wobbleT * 7.3) * b.wobble;
    this.tumble.rotation.y = Math.cos(b.wobbleT * 5.1) * b.wobble * 0.8;
    if (camPos && b.cam) {
      this.bulletLight.position
        .copy(camPos)
        .lerp(pos, 0.55)
        .add(new THREE.Vector3(0, 0.12, 0));
      this.bulletLight.intensity = 0.06;
    }
    if (b.cam) {
      if (!b.lastRing) b.lastRing = pos.clone();
      if (b.lastRing.distanceTo(pos) > 0.55) {
        b.lastRing.copy(pos);
        const r = this.rings[this.ringNext];
        this.ringNext = (this.ringNext + 1) % this.rings.length;
        r.m.visible = true;
        r.m.position.copy(pos).addScaledVector(dir, -BULLET_LEN * 0.4);
        r.m.lookAt(r.m.position.clone().add(dir));
        r.t = 0;
      }
    }
  }

  // The bullet glanced off steel: it starts to tumble and its nose deforms a little.
  ricochet() {
    const b = this.bState;
    b.wobble = Math.min(0.9, b.wobble + 0.35);
    this.slug.scale.z *= 0.93;
    this.slug.scale.x *= 1.05;
    this.slug.scale.y *= 1.05;
  }

  pushTrail(p) {
    this.trailPts.push(p.clone());
    if (this.trailPts.length > this.TRAIL) this.trailPts.shift();
  }

  endBullet() {
    this.bullet.visible = false;
    this.bulletLight.intensity = 0;
  }

  updateSparks(dt) {
    for (let i = 0; i < MAX_SPARKS; i++) {
      if (this.sLife[i] <= 0) continue;
      this.sLife[i] -= dt;
      const j = i * 3;
      if (this.sLife[i] <= 0) {
        this.sPos[j + 1] = -9999;
        continue;
      }
      this.sVel[j + 1] -= 9.8 * dt;
      this.sPos[j] += this.sVel[j] * dt;
      this.sPos[j + 1] += this.sVel[j + 1] * dt;
      this.sPos[j + 2] += this.sVel[j + 2] * dt;
      if (this.sPos[j + 1] < 0.02) {
        this.sPos[j + 1] = 0.02;
        this.sVel[j + 1] *= -0.3;
      }
      const f = this.sLife[i] / this.sMax[i];
      this.sCol[j] = this.sBase[j] * f;
      this.sCol[j + 1] = this.sBase[j + 1] * f;
      this.sCol[j + 2] = this.sBase[j + 2] * f;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
    this.sparkT -= dt;
    if (this.sparkT <= 0) this.points.visible = false;
  }

  update(dt) {
    if (this.sparkT > 0) this.updateSparks(dt);

    for (const s of this.smokes) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.m.visible = false;
        continue;
      }
      const f = s.life / s.max;
      if (s.drag) s.v.multiplyScalar(Math.exp(-s.drag * dt));
      s.m.position.addScaledVector(s.v, dt);
      s.m.scale.setScalar((0.45 + (1 - f) * 1.6) * s.size * 1.15);
      s.m.material.rotation += s.spinRate * dt;
      s.m.material.opacity = s.alpha * f * Math.min(1, (1 - f) * 12); // fade in quickly, out slowly
    }

    let gone = false;
    for (const d of this.debris) {
      if (d.small) {
        d.age += dt;
        const k = 1 - (d.age - LITTER_LIFE) / 0.6;
        if (k <= 0) {
          this.scene.remove(d.mesh);
          gone = d.gone = true;
          continue;
        }
        if (k < 1) d.mesh.scale.setScalar(d.scale * k);
      }
      if (d.rest) continue;
      d.v.y -= 9.8 * dt;
      d.mesh.position.addScaledVector(d.v, dt);
      d.mesh.rotation.x += d.w.x * dt;
      d.mesh.rotation.y += d.w.y * dt;
      d.mesh.rotation.z += d.w.z * dt;
      if (d.mesh.position.y < d.groundY + 0.08) {
        // flew off the edge of a roof or container? Then the floor is further down: keep falling
        const g = d.small ? d.groundY : this.floorBelow(d.mesh.position, d.groundY);
        if (g < d.groundY - 0.05) {
          d.groundY = g;
          continue;
        }
        const floor = d.groundY + 0.08;
        d.mesh.position.y = floor;
        d.v.y *= -0.35;
        d.v.x *= 0.6;
        d.v.z *= 0.6;
        d.w.multiplyScalar(0.6);
        if (d.v.lengthSq() < 0.3) d.rest = true;
      }
    }
    if (gone) this.debris = this.debris.filter((d) => !d.gone);

    for (const f of this.fireballs) {
      if (!f.m.visible) continue;
      f.t += dt;
      const k = f.t / f.max;
      if (k >= 1) {
        f.m.visible = false;
        continue;
      }
      f.m.scale.setScalar(0.3 + f.size * Math.sqrt(k));
      f.m.material.opacity = 0.75 * (1 - k);
      f.m.material.color.setHSL(0.08 - k * 0.06, 1, 0.42 - k * 0.2);
    }

    for (const w of this.waves) {
      if (!w.m.visible) continue;
      w.t += dt;
      const k = w.t / w.max;
      if (k >= 1) {
        w.m.visible = false;
        continue;
      }
      w.m.scale.setScalar(0.4 + w.size * (1 - (1 - k) ** 2));
      w.m.material.opacity = 0.65 * (1 - k);
    }

    for (const r of this.rings) {
      if (!r.m.visible) continue;
      r.t += dt;
      const k = r.t / r.max;
      if (k >= 1) {
        r.m.visible = false;
        continue;
      }
      r.m.scale.setScalar(0.02 + 0.16 * Math.sqrt(k));
      r.m.material.opacity = 0.2 * (1 - k) * Math.min(1, k * 6);
    }
    if (this.muzzleT > 0) {
      this.muzzleT -= dt;
      this.muzzleMat.opacity = Math.max(0, this.muzzleT / 0.07);
      this.muzzleMat.rotation = Math.random() * 6;
      for (const sp of this.muzzleSprites) sp.visible = this.muzzleT > 0;
    }

    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flashLight.intensity = Math.max(0, this.flashT) * 160;
    }

    if (this.trail.visible) this.updateTrail();
  }

  // Height of the surface under a part that has dropped to `y` (0 = the ground).
  floorBelow(p, y) {
    down.set(new THREE.Vector3(p.x, y + 0.3, p.z), DOWN);
    down.far = y + 1;
    const hit = down.intersectObjects(this.colliders, false)[0];
    return hit ? hit.point.y : 0;
  }

  // trail: newest point bright, oldest dark
  updateTrail() {
    const n = this.trailPts.length;
    for (let i = 0; i < this.TRAIL; i++) {
      const p = this.trailPts[Math.min(i, n - 1)] || this.bullet.position;
      this.tPos.set([p.x, p.y, p.z], i * 3);
      const f = n ? Math.min(i, n - 1) / Math.max(1, n - 1) : 0;
      this.tCol.set([0.62 * f, 0.6 * f, 0.56 * f], i * 3);
    }
    this.trail.geometry.attributes.position.needsUpdate = true;
    this.trail.geometry.attributes.color.needsUpdate = true;
  }

  fadeTrail(dt) {
    if (this.trailPts.length) {
      this.trailPts.splice(0, Math.max(1, Math.round(dt * 120)));
      if (!this.trailPts.length) this.trail.visible = false;
    }
  }

  clear() {
    const shared = new Set([this.shardGeo, this.chunkGeo, this.chipGeo]);
    const toDispose = new Set();
    for (const d of this.debris) {
      this.scene.remove(d.mesh);
      d.mesh.traverse((o) => {
        if (o.geometry && !shared.has(o.geometry) && !o.geometry.userData?.shared) toDispose.add(o.geometry);
      });
    }
    for (const g of toDispose) g.dispose();
    for (const f of this.fireballs) f.m.visible = false;
    for (const w of this.waves) w.m.visible = false;
    this.debris.length = 0;
    this.sLife.fill(0);
    this.sparkT = 0;
    this.points.visible = false;
    for (let i = 0; i < MAX_SPARKS; i++) this.sPos[i * 3 + 1] = -9999;
    for (const s of this.smokes) {
      s.life = 0;
      s.m.visible = false;
    }
    this.trailPts.length = 0;
    this.trail.visible = false;
    this.bullet.visible = false;
    this.bulletLight.intensity = 0;
    for (const r of this.rings) r.m.visible = false;
    for (const sp of this.muzzleSprites) sp.visible = false;
    this.muzzleT = 0;
    for (const d of this.decals) d.removeFromParent();
    this.decals.length = 0;
    this.flashT = 0;
    this.flashLight.intensity = 0;
  }
}

// A smoke puff: several overlapping soft blobs, so it isn't a perfect circle.
function puffTexture() {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * Math.PI * 2,
      d = Math.random() * S * 0.18;
    const x = S / 2 + Math.cos(a) * d,
      y = S / 2 + Math.sin(a) * d;
    const r = S * (0.18 + Math.random() * 0.16);
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.32)');
    grad.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
  }
  return new THREE.CanvasTexture(c);
}
