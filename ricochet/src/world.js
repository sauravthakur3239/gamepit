// Builds a level's 3D scene: sky, lights, ground, boxes (the things bullets hit) and robots.
import * as THREE from 'three';
import {
  metalTexture,
  concreteTexture,
  crateTexture,
  groundTexture,
  windowsTexture,
  hazardTexture,
} from './textures.js';
import { Robot, setRobotEnvMap } from './robot.js';

export const THEMES = {
  day: {
    top: '#4f93dd',
    horizon: '#f2dcb8',
    fog: '#e6d5ba',
    fogNear: 140,
    fogFar: 420,
    sun: '#fff0d4',
    sunI: 2.6,
    sunDir: [0.5, 0.8, 0.35],
    hemiSky: '#cfe3ff',
    hemiGround: '#7a6a55',
    hemiI: 1.1,
    ground: '#7c7468',
  },
  dusk: {
    top: '#2a2b62',
    horizon: '#ff9558',
    fog: '#cf8463',
    fogNear: 120,
    fogFar: 380,
    sun: '#ffb47a',
    sunI: 2.4,
    sunDir: [-0.7, 0.35, -0.6],
    hemiSky: '#ffc9a8',
    hemiGround: '#4a3550',
    hemiI: 0.9,
    ground: '#6b5e5a',
  },
  night: {
    top: '#03060f',
    horizon: '#1f3358',
    fog: '#13203a',
    fogNear: 90,
    fogFar: 330,
    sun: '#a9c2ff',
    sunI: 1.1,
    sunDir: [0.3, 0.7, 0.5],
    hemiSky: '#5f7fbf',
    hemiGround: '#1a1a24',
    hemiI: 0.75,
    ground: '#3e4047',
  },
};

let mats = null;
function materials() {
  if (mats) return mats;
  const metalTex = metalTexture();
  const concTex = concreteTexture();
  const winTex = windowsTexture();
  mats = {
    metal: new THREE.MeshStandardMaterial({
      map: metalTex,
      color: '#a9c4d8',
      metalness: 0.55,
      roughness: 0.38,
      emissive: '#0b2233',
      emissiveIntensity: 0.6,
    }),
    concrete: new THREE.MeshStandardMaterial({ map: concTex, color: '#ffffff', roughness: 0.95 }),
    dark: new THREE.MeshStandardMaterial({ map: concTex, color: '#6d6a72', roughness: 1 }),
    crate: new THREE.MeshStandardMaterial({ map: crateTexture(), roughness: 0.9 }),
    hazard: new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.7 }),
    windows: new THREE.MeshStandardMaterial({
      map: winTex,
      emissive: '#ffffff',
      emissiveMap: winTex,
      emissiveIntensity: 0.6,
      roughness: 1,
    }),
    lampHead: new THREE.MeshBasicMaterial({ color: '#ffd9a0' }),
    edge: new THREE.LineBasicMaterial({ color: '#7fe6ff', transparent: true, opacity: 0.55 }),
    glass: new THREE.MeshStandardMaterial({
      color: '#a8dcff',
      transparent: true,
      opacity: 0.26,
      roughness: 0.05,
      metalness: 0.2,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    glassEdge: new THREE.LineBasicMaterial({ color: '#e6f7ff', transparent: true, opacity: 0.5 }),
    barrel: new THREE.MeshStandardMaterial({
      color: '#d4372b',
      roughness: 0.55,
      metalness: 0.3,
      emissive: '#3a0500',
      emissiveIntensity: 0.4,
    }),
    barrelBand: new THREE.MeshStandardMaterial({
      color: '#ffc21a',
      roughness: 0.6,
      emissive: '#3a2a00',
      emissiveIntensity: 0.3,
    }),
  };
  return mats;
}

// A box whose texture keeps the same size whatever the box's size (UVs in metres / tile).
function boxGeometry(w, h, d, tile) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  // face order: +x, -x, +y, -y, +z, -z (4 vertices each)
  const dims = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    for (let i = 0; i < 4; i++) {
      const k = f * 4 + i;
      uv.setXY(k, (uv.getX(k) * dims[f][0]) / tile, (uv.getY(k) * dims[f][1]) / tile);
    }
  }
  return g;
}

const TILE = { metal: 2.5, concrete: 3, dark: 3, crate: 1.2, hazard: 1, windows: 14 };

// Things that only depend on the time of day are made once and kept, so restarting a level is quick.
const kept = {};
function keep(key, make) {
  return (kept[key] ||= make());
}

// Sky dome: a gradient with a bright band at the horizon, a glow round the sun (or moon) and, at night, stars.
function makeSky(theme, night) {
  const geo = new THREE.SphereGeometry(900, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new THREE.Color(theme.top) },
      horizon: { value: new THREE.Color(theme.horizon) },
      sunCol: { value: new THREE.Color(theme.sun) },
      sunDir: { value: new THREE.Vector3(...theme.sunDir).normalize() },
      stars: { value: night ? 1 : 0 },
    },
    vertexShader:
      'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform vec3 top; uniform vec3 horizon; uniform vec3 sunCol; uniform vec3 sunDir; uniform float stars;
      varying vec3 vP;
      void main(){
        float h = clamp(vP.y * 1.6, 0.0, 1.0);
        vec3 c = mix(horizon, top, pow(h, 0.7));
        c += horizon * 0.22 * exp(-abs(vP.y) * 18.0);
        float d = max(dot(vP, sunDir), 0.0);
        c += sunCol * (pow(d, 12.0) * 0.28 + pow(d, 90.0) * 0.5 + smoothstep(0.9993, 0.9996, d) * (1.0 - stars * 0.4));
        if (stars > 0.5) {
          vec3 q = floor(vP * 260.0);
          float n = fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          c += vec3(0.75, 0.82, 1.0) * step(0.9975, n) * (n - 0.9975) * 300.0 * smoothstep(0.06, 0.35, vP.y);
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  geo.userData.shared = true;
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = -10;
  return m;
}

export function buildLevel(level, scene, { mobile }) {
  const M = materials();
  const theme = THEMES[level.time] || THEMES.day;
  const root = new THREE.Group();
  scene.add(root);

  scene.fog = new THREE.Fog(theme.fog, theme.fogNear, theme.fogFar);
  scene.background = new THREE.Color(theme.horizon);
  root.add(keep(`sky-${level.time}`, () => makeSky(theme, level.time === 'night')));

  const hemi = new THREE.HemisphereLight(theme.hemiSky, theme.hemiGround, theme.hemiI);
  root.add(hemi);
  const sun = new THREE.DirectionalLight(theme.sun, theme.sunI);
  const center = new THREE.Vector3(...(level.center || [0, 0, -50]));
  sun.position.copy(center).add(new THREE.Vector3(...theme.sunDir).multiplyScalar(80));
  sun.target.position.copy(center);
  sun.castShadow = true;
  sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -70;
  sc.right = sc.top = 70;
  sc.near = 1;
  sc.far = 220;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.04;
  root.add(sun, sun.target);
  // Subtle opposing rim light (no shadows) to separate sculpted character silhouettes from backgrounds.
  const rim = new THREE.DirectionalLight(
    level.time === 'night' ? '#8ab8ff' : '#d8ebff',
    level.time === 'night' ? 0.95 : 0.7,
  );
  rim.position.copy(center).add(new THREE.Vector3(-theme.sunDir[0], 0.45, -theme.sunDir[2]).multiplyScalar(70));
  rim.target.position.copy(center);
  root.add(rim, rim.target);

  const colliders = [];

  // ground
  const groundMat = keep(`ground-${level.time}`, () => {
    const map = groundTexture(theme.ground);
    map.repeat.set(160, 160);
    return new THREE.MeshStandardMaterial({ map, roughness: 1 });
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  ground.userData.mat = 'concrete';
  root.add(ground);
  colliders.push(ground);

  // level boxes: [x, yBottom, z, w, h, d, material, rotY, { move, rock }]
  // move: { axis: 'x' | 'y' | 'z', amp, speed (cycles per second), phase } slides it back and forth
  // rock: { amp, period } swings it `2 * amp` radians away from rotY and back, lingering at both ends
  const movers = [];
  for (const b of level.boxes) {
    const [x, y, z, w, h, d, mat = 'concrete', rot = 0, opts = null] = b;
    const glass = mat === 'glass';
    const mesh = new THREE.Mesh(boxGeometry(w, h, d, TILE[mat] || 3), M[mat] || M.concrete);
    mesh.position.set(x, y + h / 2, z);
    mesh.rotation.y = rot;
    mesh.castShadow = !glass;
    mesh.receiveShadow = !glass;
    mesh.userData.mat = mat === 'metal' ? 'metal' : glass ? 'glass' : 'solid';
    if (mat === 'metal' || glass) {
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), glass ? M.glassEdge : M.edge);
      edges.raycast = () => {};
      mesh.add(edges);
    }
    if (glass) mesh.renderOrder = 5;
    if (opts && (opts.move || opts.rock)) movers.push({ mesh, base: mesh.position.clone(), rot, ...opts });
    root.add(mesh);
    colliders.push(mesh);
  }

  // explosive barrels: [x, bottomY, z]
  const barrels = [];
  const barrelGeo = new THREE.CylinderGeometry(0.42, 0.42, 1.1, 14);
  const bandGeo = new THREE.CylinderGeometry(0.435, 0.435, 0.16, 14);
  for (const [x, y, z] of level.barrels || []) {
    const mesh = new THREE.Mesh(barrelGeo, M.barrel);
    mesh.position.set(x, y + 0.55, z);
    mesh.castShadow = mesh.receiveShadow = true;
    for (const by of [-0.25, 0.25]) {
      const band = new THREE.Mesh(bandGeo, M.barrelBand);
      band.position.y = by;
      band.raycast = () => {};
      mesh.add(band);
    }
    const barrel = { mesh, pos: mesh.position.clone(), alive: true };
    mesh.userData = { mat: 'barrel', barrel };
    barrels.push(barrel);
    root.add(mesh);
    colliders.push(mesh);
  }

  // distant city skyline (scenery only, bullets don't need to test it)
  M.windows.emissiveIntensity = level.time === 'day' ? 0.12 : level.time === 'dusk' ? 0.5 : 0.9;
  const rnd = mulberry(level.id.length * 97 + 13);
  for (let i = 0; i < 40; i++) {
    const dist = 330 + rnd() * 200;
    const w = 25 + rnd() * 40,
      h = 25 + rnd() * (level.time === 'day' ? 60 : 110),
      d = 25 + rnd() * 25;
    const ang = -Math.PI / 2 + (i / 39 - 0.5) * 2.8 + (rnd() - 0.5) * 0.08;
    const m = new THREE.Mesh(boxGeometry(w, h, d, TILE.windows), M.windows);
    m.position.set(Math.cos(ang) * dist, h / 2, Math.sin(ang) * dist);
    m.lookAt(0, h / 2, 0);
    m.raycast = () => {};
    root.add(m);
  }

  // lamps (night levels): emissive heads + a few real lights
  if (level.lamps) {
    level.lamps.forEach(([x, y, z], i) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, y, 6), M.dark);
      pole.position.set(x, y / 2, z);
      pole.castShadow = true;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.25, 0.5), M.lampHead);
      head.position.set(x, y, z);
      head.raycast = () => {};
      root.add(pole, head);
      if (i < (mobile ? 3 : 5)) {
        const l = new THREE.PointLight('#ffc98a', 60, 28, 1.6);
        l.position.set(x, y - 0.6, z);
        root.add(l);
      }
    });
  }

  // sniper's own perch (purely visual parapet in front of the camera)
  const [sx, sy, sz] = level.sniper.pos;
  const perch = new THREE.Mesh(boxGeometry(8, 0.8, 0.5, 3), M.dark);
  perch.position.set(sx, sy - 1.9, sz - 1.4);
  perch.rotation.y = level.sniper.yaw || 0;
  root.add(perch);
  const roof = new THREE.Mesh(boxGeometry(8, sy - 2.1, 6, 3), M.dark);
  roof.position.set(sx, (sy - 2.1) / 2, sz + 1.8);
  root.add(roof);

  const sniperPos = new THREE.Vector3(sx, sy, sz);
  const robots = level.robots.map((def) => {
    const r = new Robot(def, sniperPos);
    root.add(r.group);
    return r;
  });

  const dust = makeDust(level, mobile ? 110 : 240);
  root.add(dust.points);

  root.updateMatrixWorld(true);
  const world = { root, colliders, robots, barrels, movers, sniperPos, theme, sun, dust: dust.points, clock: 0 };
  world.update = (dt, moveWorld = true) => {
    if (moveWorld) updateMovers(world, dt);
    dust.update(dt);
  };
  return world;
}

// Dust drifting in the air between the sniper and the targets: catches the light and gives the scene depth.
let dustTex = null;
function makeDust(level, n) {
  if (!dustTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 32);
    dustTex = new THREE.CanvasTexture(c);
  }
  const s = new THREE.Vector3(...level.sniper.pos);
  const c = new THREE.Vector3(...(level.center || [0, 0, -50]));
  const along = c.clone().sub(s).setY(0);
  const len = along.length() * 1.15;
  along.normalize();
  const side = new THREE.Vector3(-along.z, 0, along.x);
  const rnd = mulberry(level.id.length * 31 + 7);
  const pos = new Float32Array(n * 3);
  const base = new Float32Array(n * 3);
  const seed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = 0.04 + rnd() * 0.96;
    const p = s
      .clone()
      .addScaledVector(along, t * len)
      .addScaledVector(side, (rnd() - 0.5) * (14 + 50 * t));
    p.y = 0.3 + rnd() * (3 + 16 * t);
    base.set([p.x, p.y, p.z], i * 3);
    seed[i] = rnd() * 100;
  }
  pos.set(base);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const night = level.time === 'night';
  const mat = keep(
    `dust-${level.time}`,
    () =>
      new THREE.PointsMaterial({
        size: 0.05,
        map: dustTex,
        color: night ? '#9fc4ff' : level.time === 'dusk' ? '#ffc394' : '#fff1d6',
        transparent: true,
        opacity: night ? 0.5 : 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: true,
      }),
  );
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.raycast = () => {};
  let t = 0;
  return {
    points,
    update(dt) {
      if (!points.visible) return;
      t += dt;
      for (let i = 0; i < n; i++) {
        const k = seed[i];
        const j = i * 3;
        // each speck drifts 12 m with the wind, then starts again (at its own moment, so nothing visibly jumps)
        pos[j] = base[j] + Math.sin(t * 0.21 + k) * 1.6 + ((t * 0.25 + k) % 12) - 6;
        pos[j + 1] = base[j + 1] + Math.sin(t * 0.33 + k * 1.7) * 0.6;
        pos[j + 2] = base[j + 2] + Math.cos(t * 0.17 + k * 0.6) * 1.6;
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
}

function updateMovers(world, dt) {
  world.clock += dt;
  for (const m of world.movers) {
    if (m.move) {
      const { axis = 'x', amp = 2, speed = 0.25, phase = 0 } = m.move;
      m.mesh.position[axis] = m.base[axis] + amp * Math.sin((world.clock * speed + phase) * Math.PI * 2);
    }
    if (m.rock) m.mesh.rotation.y = m.rot + m.rock.amp * (1 - Math.cos((world.clock * Math.PI * 2) / m.rock.period));
    m.mesh.updateMatrixWorld();
  }
}

// Reflections of the level's surroundings on steel, glass and paint.
export function setEnvMap(tex) {
  const m = materials();
  for (const [k, i] of [
    ['metal', 0.7],
    ['glass', 1.2],
    ['barrel', 0.45],
  ]) {
    if (!m[k].envMap) m[k].needsUpdate = true; // only the first one changes the shader
    m[k].envMap = tex;
    m[k].envMapIntensity = i;
  }
  setRobotEnvMap(tex);
}

// Turn shadows and drifting dust on or off (graphics quality).
export function setShadows(world, on) {
  world.sun.castShadow = on;
  world.dust.visible = on;
}

function mulberry(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function disposeLevel(world, scene) {
  scene.remove(world.root);
  world.sun.dispose(); // frees its shadow map
  world.root.traverse((o) => {
    if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose();
  });
}
