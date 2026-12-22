// Sculpted humanoid tactical sentinel/operator with shared PBR materials/geometries,
// analytical two-bone arm IK gripping the rifle, and invisible head/body hitboxes
// aligned with src/ballistics.js.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { armorTexture, fabricTexture, shieldTexture } from './textures.js';

let M = null;
let G = null;

function share(geo) {
  geo.userData.shared = true;
  return geo;
}

function mats() {
  if (M) return M;
  const armorTex = armorTexture();
  armorTex.repeat.set(1.5, 1.5);
  const fabricTex = fabricTexture();
  fabricTex.repeat.set(2, 2);
  const shTex = shieldTexture();

  M = {
    // Matte tactical composite armor (brightened base so map*color reads as crisp slate-steel)
    polymer: new THREE.MeshStandardMaterial({
      color: '#5a6877',
      map: armorTex,
      bumpMap: armorTex,
      bumpScale: 0.008,
      roughness: 0.56,
      metalness: 0.28,
      envMapIntensity: 0.65,
    }),
    // Secondary slightly lighter armor plates (sternum, knee pads, helmet rim, cheek guards)
    polymerLight: new THREE.MeshStandardMaterial({
      color: '#768697',
      map: armorTex,
      roughness: 0.5,
      metalness: 0.34,
      envMapIntensity: 0.75,
    }),
    // Ballistic ripstop undersuit (sleeves, thighs, abdomen)
    fabric: new THREE.MeshStandardMaterial({
      color: '#434f5b',
      map: fabricTex,
      bumpMap: fabricTex,
      bumpScale: 0.006,
      roughness: 0.88,
      metalness: 0.05,
      envMapIntensity: 0.28,
    }),
    // Brushed gunmetal steel (rifle barrel, buckles, ear yokes, vents, joint caps)
    gunmetal: new THREE.MeshStandardMaterial({
      color: '#8895a3',
      roughness: 0.28,
      metalness: 0.84,
      envMapIntensity: 1.05,
    }),
    // Anodized dark weapon metal (rifle receiver, handguard, stock, scope)
    gunDark: new THREE.MeshStandardMaterial({
      color: '#343b45',
      roughness: 0.38,
      metalness: 0.74,
      envMapIntensity: 0.85,
    }),
    // Cordura utility pouches, straps, neck gaiter
    pouch: new THREE.MeshStandardMaterial({
      color: '#4c545b',
      map: fabricTex,
      roughness: 0.84,
      metalness: 0.04,
      envMapIntensity: 0.24,
    }),
    // Semi-matte leather/rubber tactical gloves & combat boots
    leather: new THREE.MeshStandardMaterial({
      color: '#31373e',
      roughness: 0.55,
      metalness: 0.14,
      envMapIntensity: 0.38,
    }),
    // High-contrast tactical burnt-orange markings (chest chevron, pauldron rim, helmet crest)
    accent: new THREE.MeshStandardMaterial({
      color: '#f27222',
      roughness: 0.42,
      metalness: 0.22,
      emissive: '#e65008',
      emissiveIntensity: 0.32,
      envMapIntensity: 0.45,
    }),
    // Recessed glossy smoked ballistic visor glass sitting over the glowing optic strip
    visorGlass: new THREE.MeshPhysicalMaterial({
      color: '#102636',
      roughness: 0.05,
      metalness: 0.55,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 1.0,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      envMapIntensity: 1.75,
      side: THREE.DoubleSide,
    }),
    // Glowing tactical optic strip (flips to visorAlert on alert)
    visor: new THREE.MeshBasicMaterial({ color: '#64f7ff', side: THREE.DoubleSide }),
    visorAlert: new THREE.MeshBasicMaterial({ color: '#ff3040', side: THREE.DoubleSide }),
    // Rifle scope lens
    lens: new THREE.MeshPhysicalMaterial({
      color: '#25668c',
      roughness: 0.06,
      metalness: 0.9,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMapIntensity: 1.5,
    }),
    // Ballistic steel riot shield (bullets bounce off this)
    shield: new THREE.MeshStandardMaterial({
      map: shTex,
      color: '#bcd1df',
      metalness: 0.72,
      roughness: 0.28,
      emissive: '#0b2234',
      emissiveIntensity: 0.45,
      envMapIntensity: 1.0,
    }),
    shieldViewport: new THREE.MeshPhysicalMaterial({
      color: '#142c40',
      roughness: 0.07,
      metalness: 0.85,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.6,
    }),
    shieldEdge: new THREE.LineBasicMaterial({ color: '#7fe6ff', transparent: true, opacity: 0.8 }),
    hit: new THREE.MeshBasicMaterial({ visible: false }),
  };
  return M;
}

export function setRobotEnvMap(tex) {
  const m = mats();
  for (const k of [
    'polymer',
    'polymerLight',
    'fabric',
    'gunmetal',
    'gunDark',
    'accent',
    'leather',
    'visorGlass',
    'lens',
    'shield',
    'shieldViewport',
  ]) {
    if (!m[k].envMap) m[k].needsUpdate = true; // only the first one changes the shader
    m[k].envMap = tex;
  }
}

// Create a beveled extruded 2D shape centered on Z.
function beveledPlate(pts, depth, bevel = 0.012) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 4,
  });
  g.translate(0, 0, -depth / 2);
  g.computeVertexNormals();
  return share(g);
}

const UPPER_LEN = 0.28;
const FORE_LEN = 0.27;

function geos() {
  if (G) return G;

  // Sculpted athletic human torso profile (LatheGeometry, scaled oval)
  const torsoPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.145, 0.0),
    new THREE.Vector2(0.165, 0.08),
    new THREE.Vector2(0.155, 0.2), // tapered waist
    new THREE.Vector2(0.188, 0.36), // lower ribs
    new THREE.Vector2(0.228, 0.55), // broad chest / lats
    new THREE.Vector2(0.215, 0.67), // shoulder shelf / trapezius
    new THREE.Vector2(0.125, 0.74), // collar base
    new THREE.Vector2(0.0, 0.74),
  ];
  const torsoCore = share(new THREE.LatheGeometry(torsoPts, 18));
  torsoCore.scale(1.16, 1, 0.74);

  // Tapered sculpted ballistic helmet dome
  const helmetPts = [
    new THREE.Vector2(0.144, -0.022),
    new THREE.Vector2(0.16, 0.0),
    new THREE.Vector2(0.164, 0.045),
    new THREE.Vector2(0.158, 0.095),
    new THREE.Vector2(0.136, 0.14),
    new THREE.Vector2(0.094, 0.172),
    new THREE.Vector2(0.036, 0.188),
    new THREE.Vector2(0.0, 0.19),
  ];
  const helmetShell = share(new THREE.LatheGeometry(helmetPts, 22));
  helmetShell.scale(0.95, 1.0, 1.06);

  // Front armored ballistic chest plate (trapezoidal cut for shoulder mobility)
  const chestPlate = beveledPlate(
    [
      [-0.14, 0.28],
      [0.14, 0.28],
      [0.178, 0.44],
      [0.165, 0.59],
      [0.092, 0.65],
      [-0.092, 0.65],
      [-0.165, 0.59],
      [-0.178, 0.44],
    ],
    0.042,
    0.015,
  );

  // Sculpted back plate
  const backPlate = beveledPlate(
    [
      [-0.14, 0.27],
      [0.14, 0.27],
      [0.172, 0.46],
      [0.158, 0.62],
      [0.09, 0.66],
      [-0.09, 0.66],
      [-0.158, 0.62],
      [-0.172, 0.46],
    ],
    0.036,
    0.014,
  );

  // Contoured pelvic / groin armor flap (tasset)
  const groinPlate = beveledPlate(
    [
      [-0.072, -0.14],
      [0.072, -0.14],
      [0.102, -0.02],
      [0.095, 0.03],
      [-0.095, 0.03],
      [-0.102, -0.02],
    ],
    0.024,
    0.01,
  );

  // Compact tactical backpack
  const backpack = beveledPlate(
    [
      [-0.125, 0.23],
      [0.125, 0.23],
      [0.14, 0.45],
      [0.115, 0.56],
      [-0.115, 0.56],
      [-0.14, 0.45],
    ],
    0.1,
    0.018,
  );

  // Sleek tapered mandible / jaw guard wrapping cleanly under the cheekbones
  const jawGuard = beveledPlate(
    [
      [-0.056, -0.078],
      [0.056, -0.078],
      [0.1, -0.024],
      [0.094, 0.008],
      [-0.094, 0.008],
      [-0.1, -0.024],
    ],
    0.044,
    0.013,
  );

  // Curved visor outer smoked glass & inner glowing optic bar (bright cyan/red strip clearly visible)
  const visorGlass = share(
    new THREE.CylinderGeometry(0.156, 0.15, 0.074, 20, 1, true, -Math.PI * 0.36, Math.PI * 0.72),
  );
  const visorStrip = share(
    new THREE.CylinderGeometry(0.15, 0.149, 0.022, 18, 1, true, -Math.PI * 0.31, Math.PI * 0.62),
  );
  // Pre-oriented arcs so they sit flush with zero roll error
  const visorBrow = share(new THREE.TorusGeometry(0.156, 0.01, 6, 20, Math.PI * 0.76));
  visorBrow.rotateX(Math.PI / 2);
  visorBrow.rotateY(Math.PI * 0.12);
  const helmetCrest = share(new THREE.TorusGeometry(0.168, 0.012, 6, 16, Math.PI * 0.52));
  helmetCrest.rotateY(-Math.PI / 2);
  helmetCrest.rotateX(-Math.PI * 0.24);
  const PAULDRON_R = 0.11;
  const PAULDRON_PHI = Math.PI * 0.56;
  const PAULDRON_RIM_R = PAULDRON_R * Math.sin(PAULDRON_PHI);
  const PAULDRON_RIM_Y = PAULDRON_R * Math.cos(PAULDRON_PHI);
  const pauldronRim = share(new THREE.TorusGeometry(PAULDRON_RIM_R, 0.011, 8, 22));
  pauldronRim.rotateX(Math.PI / 2);
  const pauldronCap = share(new THREE.CircleGeometry(PAULDRON_RIM_R, 18));
  pauldronCap.rotateX(Math.PI / 2);

  G = {
    torsoCore,
    chestPlate,
    backPlate,
    groinPlate,
    backpack,
    sternum: beveledPlate(
      [
        [-0.045, 0.33],
        [0.045, 0.33],
        [0.062, 0.52],
        [0.042, 0.595],
        [-0.042, 0.595],
        [-0.062, 0.52],
      ],
      0.018,
      0.008,
    ),
    // Flush tactical chest chevron insignia sized to fit inside the raised sternum plate
    chestMark: beveledPlate(
      [
        [-0.044, 0.0],
        [0.0, 0.026],
        [0.044, 0.0],
        [0.044, 0.016],
        [0.0, 0.042],
        [-0.044, 0.016],
      ],
      0.008,
      0.002,
    ),
    abSlat: share(new THREE.BoxGeometry(0.24, 0.052, 0.034)),
    strap: share(new THREE.BoxGeometry(0.054, 0.028, 0.25)),
    buckle: share(new THREE.BoxGeometry(0.052, 0.046, 0.026)),
    pouchMag: share(new THREE.BoxGeometry(0.062, 0.118, 0.052)),
    pouchSide: share(new THREE.BoxGeometry(0.056, 0.11, 0.09)),
    belt: share(new THREE.CylinderGeometry(0.19, 0.195, 0.072, 16)),
    beltBuckle: share(new THREE.BoxGeometry(0.072, 0.058, 0.036)),
    packStrap: share(new THREE.BoxGeometry(0.028, 0.3, 0.018)),
    packAnt: share(new THREE.CylinderGeometry(0.006, 0.009, 0.26, 6)),
    packLed: share(new THREE.BoxGeometry(0.022, 0.022, 0.016)),
    collar: share(new THREE.CylinderGeometry(0.126, 0.165, 0.095, 16)),
    neckTube: share(new THREE.CylinderGeometry(0.094, 0.116, 0.14, 14)),
    cranium: share(new THREE.SphereGeometry(0.142, 18, 12)),
    helmetShell,
    helmetRim: share(new THREE.TorusGeometry(0.155, 0.011, 6, 22, Math.PI * 1.48)),
    helmetCrest,
    visorBrow,
    nvgMount: share(new THREE.BoxGeometry(0.056, 0.04, 0.026)),
    jawGuard,
    cheekPlate: share(new THREE.BoxGeometry(0.028, 0.072, 0.11)),
    grilleSlot: share(new THREE.BoxGeometry(0.014, 0.042, 0.014)),
    respiratorPod: share(new THREE.CylinderGeometry(0.018, 0.024, 0.03, 10)),
    visorGlass,
    visorStrip,
    earCup: share(new THREE.CylinderGeometry(0.044, 0.042, 0.038, 14)),
    earYoke: share(new THREE.BoxGeometry(0.02, 0.062, 0.018)),
    boomMic: share(new THREE.CylinderGeometry(0.005, 0.005, 0.1, 6)),
    antWhip: share(new THREE.CylinderGeometry(0.005, 0.008, 0.17, 6)),
    antTip: share(new THREE.SphereGeometry(0.013, 8, 8)),

    // Shoulders, arms & hands (aligned along -Y from shoulder/elbow pivot for exact 2-bone IK)
    shoulderJoint: share(new THREE.SphereGeometry(0.082, 12, 10)),
    pauldron: share(new THREE.SphereGeometry(PAULDRON_R, 18, 10, 0, Math.PI * 2, 0, PAULDRON_PHI)),
    pauldronCap,
    pauldronRim,
    pauldronRimY: PAULDRON_RIM_Y,
    upperArm: share(new THREE.CylinderGeometry(0.064, 0.054, UPPER_LEN, 12)),
    bicepPlate: share(new THREE.BoxGeometry(0.038, 0.125, 0.088)),
    elbowJoint: share(new THREE.SphereGeometry(0.058, 12, 10)),
    elbowPad: share(new THREE.BoxGeometry(0.064, 0.074, 0.054)),
    forearm: share(new THREE.CylinderGeometry(0.052, 0.042, FORE_LEN, 12)),
    bracer: share(new THREE.BoxGeometry(0.056, 0.145, 0.064)),
    hand: share(new THREE.BoxGeometry(0.058, 0.072, 0.068)),

    // Pelvis, legs, knee pads & combat boots
    pelvis: share(new THREE.BoxGeometry(0.32, 0.14, 0.22)),
    hipJoint: share(new THREE.SphereGeometry(0.085, 12, 8)),
    thigh: share(new THREE.CylinderGeometry(0.1, 0.076, 0.39, 12)),
    thighPlate: share(new THREE.BoxGeometry(0.044, 0.21, 0.112)),
    thighStrap: share(new THREE.CylinderGeometry(0.092, 0.086, 0.028, 12)),
    kneeJoint: share(new THREE.SphereGeometry(0.068, 10, 8)),
    kneePad: share(new THREE.BoxGeometry(0.095, 0.105, 0.062)),
    calf: share(new THREE.CylinderGeometry(0.074, 0.056, 0.35, 12)),
    shinGuard: share(new THREE.BoxGeometry(0.084, 0.22, 0.046)),
    bootAnkle: share(new THREE.CylinderGeometry(0.064, 0.068, 0.1, 10)),
    bootFoot: share(new THREE.BoxGeometry(0.122, 0.082, 0.23)),
    bootToe: share(new THREE.SphereGeometry(0.06, 10, 8)),
    bootSole: share(new THREE.BoxGeometry(0.128, 0.026, 0.25)),

    // Tactical marksman rifle / carbine
    rReceiver: share(new THREE.BoxGeometry(0.058, 0.086, 0.3)),
    rRail: share(new THREE.BoxGeometry(0.032, 0.014, 0.48)),
    rHandguard: share(new THREE.CylinderGeometry(0.028, 0.03, 0.26, 8)),
    rBarrel: share(new THREE.CylinderGeometry(0.012, 0.014, 0.28, 10)),
    rSuppressor: share(new THREE.CylinderGeometry(0.022, 0.022, 0.14, 10)),
    rStock: share(new THREE.BoxGeometry(0.042, 0.09, 0.19)),
    rButtpad: share(new THREE.BoxGeometry(0.046, 0.108, 0.028)),
    rGrip: share(new THREE.BoxGeometry(0.036, 0.105, 0.044)),
    rForegrip: share(new THREE.CylinderGeometry(0.016, 0.014, 0.085, 8)),
    rMag: share(new THREE.BoxGeometry(0.032, 0.135, 0.064)),
    rScopeBody: share(new THREE.CylinderGeometry(0.021, 0.021, 0.175, 12)),
    rScopeBell: share(new THREE.CylinderGeometry(0.027, 0.021, 0.052, 12)),
    rScopeMount: share(new THREE.BoxGeometry(0.03, 0.034, 0.026)),
    rLens: share(new THREE.CircleGeometry(0.022, 12)),

    // Shield & hitboxes (exact hitbox dimensions preserved for ballistics.js)
    shield: share(new THREE.BoxGeometry(1.05, 2.3, 0.1)),
    shieldEdgeGeo: share(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.05, 2.3, 0.1))),
    shieldRail: share(new THREE.BoxGeometry(0.075, 2.26, 0.13)),
    shieldBar: share(new THREE.BoxGeometry(1.06, 0.08, 0.125)),
    shieldFrame: share(new THREE.BoxGeometry(0.68, 0.24, 0.135)),
    shieldSlit: share(new THREE.BoxGeometry(0.58, 0.13, 0.142)),
    bodyBox: share(new THREE.BoxGeometry(0.95, 1.6, 0.6)),
    headBox: share(new THREE.BoxGeometry(0.58, 0.5, 0.58)),
  };

  // Orient cylindrical weapon components forward along +Z
  G.rHandguard.rotateX(Math.PI / 2);
  G.rBarrel.rotateX(Math.PI / 2);
  G.rSuppressor.rotateX(Math.PI / 2);
  G.rScopeBody.rotateX(Math.PI / 2);
  G.rScopeBell.rotateX(Math.PI / 2);
  G.respiratorPod.rotateX(Math.PI / 2);
  G.earCup.rotateZ(Math.PI / 2);
  G.helmetRim.rotateX(Math.PI / 2);

  return G;
}

function part(geo, mat, x, y, z, name, shadow = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = shadow;
  m.name = name || '';
  return m;
}

// A robot is modelled from about 110 little parts. Parts that share a material and move together are joined into one
// mesh, which halves the draw calls. Every robot joins up the same way, so the joined geometry is made once.
const joined = new Map();
function joinParts(groups, loose) {
  const moving = new Set(groups);
  groups.forEach((group, gi) => {
    group.updateMatrixWorld(true);
    const toGroup = group.matrixWorld.clone().invert();
    const sets = new Map();
    const collect = (o) => {
      for (const c of o.children) {
        if (moving.has(c) || loose.has(c)) continue;
        if (c.isMesh) {
          const key = `${gi}|${c.material.uuid}|${c.renderOrder}`;
          if (!sets.has(key)) sets.set(key, []);
          sets.get(key).push(c);
        }
        collect(c);
      }
    };
    collect(group);
    for (const [key, parts] of sets) {
      if (parts.length < 2) continue;
      if (!joined.has(key)) {
        const geos = parts.map((p) => {
          const g = p.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toGroup, p.matrixWorld));
          if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
          return g;
        });
        joined.set(key, share(mergeGeometries(geos)));
        for (const g of geos) g.dispose();
      }
      const m = new THREE.Mesh(joined.get(key), parts[0].material);
      m.name = parts[0].name;
      m.renderOrder = parts[0].renderOrder;
      m.castShadow = parts.some((p) => p.castShadow);
      m.receiveShadow = parts.some((p) => p.receiveShadow);
      for (const p of parts) p.removeFromParent();
      group.add(m);
    }
  });
}

// Analytical 2-bone limb solver: orients upper arm & forearm so the gloved hand locks onto `target`.
const _negY = new THREE.Vector3(0, -1, 0);
const _tmpA = new THREE.Vector3();
const _tmpB = new THREE.Vector3();
const _tmpC = new THREE.Vector3();
const _tmpD = new THREE.Vector3();
const _tmpQ = new THREE.Quaternion();

function solveArmIK(armGroup, forearmGroup, targetLocalToTorso, poleDir) {
  const sh = armGroup.position;
  _tmpA.subVectors(targetLocalToTorso, sh);
  const maxReach = UPPER_LEN + FORE_LEN - 0.004;
  const dist = THREE.MathUtils.clamp(_tmpA.length(), 0.12, maxReach);
  const dir = _tmpA.normalize();

  // Law of cosines for shoulder angle away from straight line to target
  const cosA = THREE.MathUtils.clamp(
    (UPPER_LEN * UPPER_LEN + dist * dist - FORE_LEN * FORE_LEN) / (2 * UPPER_LEN * dist),
    -1,
    1,
  );
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  // Build bend direction orthogonal to `dir` leaning toward `poleDir`
  _tmpB.copy(poleDir).addScaledVector(dir, -poleDir.dot(dir));
  if (_tmpB.lengthSq() < 1e-5) _tmpB.set(0, -1, 0);
  _tmpB.normalize();

  // Elbow direction (unit vector from shoulder to elbow)
  _tmpC.copy(dir).multiplyScalar(cosA).addScaledVector(_tmpB, sinA).normalize();
  armGroup.quaternion.setFromUnitVectors(_negY, _tmpC);

  // Forearm direction in world/torso space -> convert into armGroup local space
  _tmpD.copy(sh).addScaledVector(_tmpC, UPPER_LEN);
  _tmpD.subVectors(targetLocalToTorso, _tmpD).normalize();
  _tmpQ.copy(armGroup.quaternion).invert();
  _tmpD.applyQuaternion(_tmpQ).normalize();
  forearmGroup.quaternion.setFromUnitVectors(_negY, _tmpD);
}

function buildRifle(g, m) {
  const rifle = new THREE.Group();
  // Receiver + top rail (flush along top)
  rifle.add(part(g.rReceiver, m.gunDark, 0, 0, 0.04, 'body'));
  rifle.add(part(g.rRail, m.gunmetal, 0, 0.049, 0.16, 'body', false));
  // Collapsible tactical stock + rubber buttpad
  rifle.add(part(g.rStock, m.gunDark, 0, -0.006, -0.17, 'body'));
  rifle.add(part(g.rButtpad, m.leather, 0, -0.012, -0.268, 'body', false));
  // Angled pistol grip & curved magazine
  const grip = part(g.rGrip, m.leather, 0, -0.08, -0.048, 'body', false);
  grip.rotation.x = 0.28;
  rifle.add(grip);
  const mag = part(g.rMag, m.gunDark, 0, -0.098, 0.11, 'body', false);
  mag.rotation.x = -0.22;
  rifle.add(mag);
  // M-LOK handguard + vertical foregrip
  rifle.add(part(g.rHandguard, m.gunDark, 0, 0.008, 0.305, 'body'));
  rifle.add(part(g.rForegrip, m.leather, 0, -0.056, 0.31, 'body', false));
  // Brushed gunmetal barrel + suppressor
  rifle.add(part(g.rBarrel, m.gunmetal, 0, 0.008, 0.54, 'body'));
  rifle.add(part(g.rSuppressor, m.gunDark, 0, 0.008, 0.695, 'body'));
  // Elevated tactical optic scope with gunmetal mounts & reflective lens
  rifle.add(part(g.rScopeMount, m.gunmetal, 0, 0.072, 0.0, 'body', false));
  rifle.add(part(g.rScopeMount, m.gunmetal, 0, 0.072, 0.1, 'body', false));
  rifle.add(part(g.rScopeBody, m.gunDark, 0, 0.102, 0.04, 'body', false));
  rifle.add(part(g.rScopeBell, m.gunDark, 0, 0.102, 0.142, 'body', false));
  rifle.add(part(g.rLens, m.lens, 0, 0.102, 0.169, 'body', false));
  return rifle;
}

export class Robot {
  constructor(def, sniperPos) {
    const m = mats();
    const g = geos();
    this.def = def;
    this.alive = true;
    this.alert = false;
    this.phase = Math.random() * 10;
    this.group = new THREE.Group();
    const [x, y, z] = def.p;
    this.base = new THREE.Vector3(x, y, z);
    this.group.position.copy(this.base);
    // Face the sniper unless told otherwise (+Z is forward).
    this.face = def.face ?? Math.atan2(sniperPos.x - x, sniperPos.z - z);
    this.group.rotation.y = this.face;

    const root = this.group;

    // ---------- hip & articulated legs (rest cleanly at y = 0.0) ----------
    this.hip = new THREE.Group();
    this.hip.position.y = 0.82;
    root.add(this.hip);

    const pelvisGroup = new THREE.Group();
    pelvisGroup.add(part(g.pelvis, m.fabric, 0, 0.01, 0, 'body'));
    const groin = part(g.groinPlate, m.polymer, 0, 0.02, 0.115, 'body');
    groin.rotation.x = 0.08;
    pelvisGroup.add(groin);
    this.hip.add(pelvisGroup);

    this.legL = new THREE.Group();
    this.legL.position.set(-0.14, 0, 0);
    this.legR = new THREE.Group();
    this.legR.position.set(0.14, 0, 0);
    this.hip.add(this.legL, this.legR);

    this.knees = [];
    for (const [idx, L] of [this.legL, this.legR].entries()) {
      const side = idx === 0 ? -1 : 1;
      L.add(part(g.hipJoint, m.fabric, 0, -0.02, 0, 'body', false));
      L.add(part(g.thigh, m.fabric, 0, -0.2, 0, 'body'));
      const tPlate = part(g.thighPlate, m.polymer, side * 0.088, -0.18, 0.01, 'body');
      tPlate.rotation.z = -side * 0.06;
      L.add(tPlate);
      L.add(part(g.thighStrap, m.pouch, 0, -0.16, 0, 'body', false));
      L.add(part(g.thighStrap, m.pouch, 0, -0.26, 0, 'body', false));

      const knee = new THREE.Group();
      knee.position.set(0, -0.39, 0);
      L.add(knee);
      this.knees.push(knee);
      knee.add(part(g.kneeJoint, m.gunmetal, 0, 0, 0, 'body', false));
      const kPad = part(g.kneePad, m.polymerLight, 0, 0.005, 0.072, 'body');
      kPad.rotation.x = -0.1;
      knee.add(kPad);

      knee.add(part(g.calf, m.fabric, 0, -0.185, -0.01, 'body'));
      const shin = part(g.shinGuard, m.polymer, 0, -0.185, 0.056, 'body');
      shin.rotation.x = 0.05;
      knee.add(shin);

      // Combat boot (sole bottom sits at y = -0.43 relative to knee -> world y = 0.0)
      knee.add(part(g.bootAnkle, m.leather, 0, -0.33, -0.015, 'body'));
      knee.add(part(g.bootFoot, m.leather, 0, -0.376, 0.048, 'body'));
      const toe = part(g.bootToe, m.leather, 0, -0.382, 0.148, 'body', false);
      toe.scale.set(0.95, 0.68, 1.0);
      knee.add(toe);
      knee.add(part(g.bootSole, m.gunDark, 0, -0.417, 0.05, 'body', false));
    }

    // ---------- torso, tactical vest, pouches & backpack ----------
    this.torso = new THREE.Group();
    this.torso.position.y = 0.82;
    root.add(this.torso);

    const torsoBody = new THREE.Group();
    this.torso.add(torsoBody);
    torsoBody.add(part(g.torsoCore, m.fabric, 0, 0.0, 0, 'body'));

    // Duty belt & quick-release buckle
    const belt = part(g.belt, m.pouch, 0, 0.075, 0, 'body');
    belt.scale.set(1.14, 1, 0.82);
    torsoBody.add(belt);
    torsoBody.add(part(g.beltBuckle, m.gunmetal, 0, 0.075, 0.168, 'body', false));

    // Curved front chest plate + sternum plate + flush orange chevron insignia
    torsoBody.add(part(g.chestPlate, m.polymer, 0, 0.0, 0.15, 'body'));
    torsoBody.add(part(g.sternum, m.polymerLight, 0, 0.0, 0.184, 'body'));
    torsoBody.add(part(g.chestMark, m.accent, 0, 0.47, 0.204, 'body', false));
    // Two abdomen armor slats
    torsoBody.add(part(g.abSlat, m.polymer, 0, 0.22, 0.145, 'body', false));
    torsoBody.add(part(g.abSlat, m.polymerLight, 0, 0.155, 0.143, 'body', false));

    // Tactical vest mag pouches & side utility pouches
    for (const px of [-0.092, 0, 0.092]) {
      torsoBody.add(part(g.pouchMag, m.pouch, px, 0.23, 0.188, 'body', false));
    }
    torsoBody.add(part(g.pouchSide, m.pouch, -0.215, 0.21, 0.02, 'body', false));
    torsoBody.add(part(g.pouchSide, m.pouch, 0.215, 0.21, 0.02, 'body', false));

    // Shoulder harness straps with gunmetal buckles
    for (const sx of [-0.12, 0.12]) {
      const strap = part(g.strap, m.pouch, sx, 0.675, 0.0, 'body', false);
      strap.rotation.z = sx > 0 ? -0.14 : 0.14;
      torsoBody.add(strap);
      torsoBody.add(part(g.buckle, m.gunmetal, sx, 0.59, 0.172, 'body', false));
    }

    // Back plate & compact tactical backpack
    torsoBody.add(part(g.backPlate, m.polymer, 0, 0.0, -0.145, 'body'));
    torsoBody.add(part(g.backpack, m.pouch, 0, 0.0, -0.22, 'body'));
    torsoBody.add(part(g.packStrap, m.gunDark, -0.07, 0.4, -0.285, 'body', false));
    torsoBody.add(part(g.packStrap, m.gunDark, 0.07, 0.4, -0.285, 'body', false));
    torsoBody.add(part(g.packAnt, m.gunmetal, -0.1, 0.68, -0.23, 'body', false));
    this.packBeacon = part(g.packLed, m.visor, 0.09, 0.52, -0.285, 'body', false);
    torsoBody.add(this.packBeacon);

    // Armored collar / gorget seated firmly around the lower neck/chin
    torsoBody.add(part(g.collar, m.polymerLight, 0, 0.745, 0.0, 'body'));

    // Pauldrons mounted on the torso (never flipped by 2-bone arm IK) with closed underside & flush rim
    for (const side of [-1, 1]) {
      const pGroup = new THREE.Group();
      pGroup.position.set(side * 0.256, 0.625, 0.0);
      pGroup.rotation.z = -side * 0.52;
      pGroup.scale.set(0.98, 1.0, 1.08);
      pGroup.add(part(g.pauldron, m.polymer, 0, 0, 0, 'body'));
      pGroup.add(part(g.pauldronCap, m.gunDark, 0, g.pauldronRimY, 0, 'body', false));
      pGroup.add(part(g.pauldronRim, m.accent, 0, g.pauldronRimY, 0, 'body', false));
      torsoBody.add(pGroup);
    }

    // ---------- shoulders, articulated arms & detailed rifle (locked with 2-bone IK) ----------
    this.armL = new THREE.Group();
    this.armL.position.set(-0.242, 0.615, 0.0);
    this.armR = new THREE.Group();
    this.armR.position.set(0.242, 0.615, 0.0);
    this.torso.add(this.armL, this.armR);

    this.forearmL = new THREE.Group();
    this.forearmR = new THREE.Group();

    const buildArm = (armGroup, forearmGroup, side) => {
      armGroup.add(part(g.shoulderJoint, m.fabric, 0, 0, 0, 'body', false));
      // Upper arm aligned along -Y
      armGroup.add(part(g.upperArm, m.fabric, 0, -UPPER_LEN * 0.5, 0, 'body'));
      armGroup.add(part(g.bicepPlate, m.polymerLight, side * 0.056, -UPPER_LEN * 0.48, 0, 'body', false));
      // Elbow pivot at (0, -UPPER_LEN, 0)
      forearmGroup.position.set(0, -UPPER_LEN, 0);
      armGroup.add(forearmGroup);
      forearmGroup.add(part(g.elbowJoint, m.gunmetal, 0, 0, 0, 'body', false));
      forearmGroup.add(part(g.elbowPad, m.polymer, 0, -0.005, -0.036, 'body', false));
      // Forearm & gloved hand aligned along -Y
      forearmGroup.add(part(g.forearm, m.fabric, 0, -FORE_LEN * 0.5, 0, 'body'));
      forearmGroup.add(part(g.bracer, m.polymer, side * 0.016, -FORE_LEN * 0.48, 0.022, 'body', false));
      forearmGroup.add(part(g.hand, m.leather, 0, -FORE_LEN, 0.006, 'body', false));
    };

    buildArm(this.armL, this.forearmL, -1);
    buildArm(this.armR, this.forearmR, 1);

    // Rifle tucked naturally into right shoulder pocket, angled forward slightly across chest
    this.rifle = buildRifle(g, m);
    if (def.shield) {
      // Hold rifle compactly upright behind the ballistic shield at a high-ready cant (zero clipping)
      this.rifle.position.set(0.22, 0.36, 0.08);
      this.rifle.rotation.set(-1.38, 0.14, -0.05);
      this.torso.add(this.rifle);
      this.rifle.updateMatrix();
      const gripTarget = new THREE.Vector3(0, -0.08, -0.048).applyMatrix4(this.rifle.matrix);
      const shieldHandTarget = new THREE.Vector3(-0.18, 0.44, 0.34);
      solveArmIK(this.armR, this.forearmR, gripTarget, new THREE.Vector3(0.6, -1.0, -0.35));
      solveArmIK(this.armL, this.forearmL, shieldHandTarget, new THREE.Vector3(-0.7, -0.8, -0.2));
    } else {
      this.rifle.position.set(0.14, 0.525, 0.29);
      this.rifle.rotation.set(-0.03, -0.14, 0);
      this.torso.add(this.rifle);
      this.rifle.updateMatrix();
      const gripTarget = new THREE.Vector3(0, -0.08, -0.048).applyMatrix4(this.rifle.matrix);
      const foreTarget = new THREE.Vector3(0, -0.048, 0.31).applyMatrix4(this.rifle.matrix);
      solveArmIK(this.armR, this.forearmR, gripTarget, new THREE.Vector3(0.55, -1.0, -0.5));
      solveArmIK(this.armL, this.forearmL, foreTarget, new THREE.Vector3(-0.55, -1.0, -0.35));
    }
    this.baseRiflePos = this.rifle.position.clone();
    this.baseArmLQ = this.armL.quaternion.clone();
    this.baseArmRQ = this.armR.quaternion.clone();

    // ---------- neck & sculpted helmeted head (seated snugly into armored collar) ----------
    this.neck = new THREE.Group();
    this.neck.position.y = 0.78;
    this.torso.add(this.neck);

    this.neck.add(part(g.neckTube, m.pouch, 0, 0.035, 0, 'head', false));

    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 0.135, 0);
    this.head = this.headGroup; // preserved alias for headshot launches
    this.neck.add(this.headGroup);

    // Inner head/balaclava core
    const cranium = part(g.cranium, m.fabric, 0, 0.0, -0.006, 'head');
    cranium.scale.set(0.92, 1.06, 1.02);
    this.headGroup.add(cranium);

    // Contoured ballistic dome helmet
    const shell = part(g.helmetShell, m.polymer, 0, 0.008, -0.01, 'head');
    shell.rotation.x = -0.09;
    this.headGroup.add(shell);
    const rim = part(g.helmetRim, m.polymerLight, 0, 0.018, -0.02, 'head', false);
    rim.rotation.z = Math.PI * 0.76;
    this.headGroup.add(rim);
    // Low-profile curved orange crest strip hugging dome crown (pre-oriented in geos)
    this.headGroup.add(part(g.helmetCrest, m.accent, 0, 0.022, -0.014, 'head', false));
    // Forehead NVG bracket & horizontal curved visor brow ridge (pre-oriented in geos)
    this.headGroup.add(part(g.nvgMount, m.gunmetal, 0, 0.1, 0.156, 'head', false));
    this.headGroup.add(part(g.visorBrow, m.gunDark, 0, 0.064, 0.016, 'head', false));

    // Sleek jaw / chin guard with subtle angled respirator pods & vertical vent slots
    const jaw = part(g.jawGuard, m.polymer, 0, -0.044, 0.114, 'head');
    jaw.rotation.x = 0.24;
    this.headGroup.add(jaw);
    for (const sx of [-1, 1]) {
      const pod = part(g.respiratorPod, m.gunDark, sx * 0.064, -0.068, 0.142, 'head', false);
      pod.rotation.set(0.18, sx * 0.42, 0);
      this.headGroup.add(pod);
      const ck = part(g.cheekPlate, m.polymerLight, sx * 0.118, -0.036, 0.032, 'head', false);
      ck.rotation.y = sx * 0.28;
      this.headGroup.add(ck);
    }
    for (const gx of [-0.022, 0, 0.022]) {
      this.headGroup.add(part(g.grilleSlot, m.gunmetal, gx, -0.072, 0.156, 'head', false));
    }

    // Glowing cyan/red optic strip clearly shining through recessed glossy smoked visor glass
    this.visor = new THREE.Mesh(g.visorStrip, m.visor);
    this.visor.position.set(0, 0.027, 0.018);
    this.visor.name = 'head';
    this.headGroup.add(this.visor);
    const visorGlass = part(g.visorGlass, m.visorGlass, 0, 0.026, 0.02, 'head', false);
    visorGlass.renderOrder = 2;
    this.headGroup.add(visorGlass);

    // Side tactical comms ear-pods, mounting yokes, boom mic & helmet whip antenna
    for (const sx of [-1, 1]) {
      this.headGroup.add(part(g.earCup, m.polymerLight, sx * 0.152, 0.012, -0.015, 'head', false));
      this.headGroup.add(part(g.earYoke, m.gunmetal, sx * 0.166, 0.052, -0.015, 'head', false));
    }
    const mic = part(g.boomMic, m.gunmetal, -0.106, -0.048, 0.072, 'head', false);
    mic.rotation.set(Math.PI * 0.44, 0, 0.52);
    this.headGroup.add(mic);
    const ant = part(g.antWhip, m.gunDark, 0.152, 0.135, -0.045, 'head', false);
    ant.rotation.z = -0.08;
    this.headGroup.add(ant);
    this.antBeacon = part(g.antTip, m.accent, 0.158, 0.222, -0.045, 'head', false);
    this.headGroup.add(this.antBeacon);

    joinParts(
      [
        ...[this.hip, pelvisGroup, this.legL, this.legR, ...this.knees, this.torso, torsoBody],
        ...[this.armL, this.armR, this.forearmL, this.forearmR, this.rifle, this.neck, this.headGroup],
      ],
      new Set([this.visor, this.packBeacon, this.antBeacon]), // these change colour on their own
    );

    // Collect every visual mesh for raycast metadata / dev aimPoints
    this.meshes = [];
    root.traverse((o) => {
      if (o.isMesh) {
        o.userData.robot = this;
        o.userData.part = o.name === 'head' ? 'head' : 'body';
        this.meshes.push(o);
      }
    });

    // Cohesive articulated assemblies that fly apart on destroy() (smooth on mobile & cinematic)
    this.debrisParts = [this.headGroup, torsoBody, this.armL, this.armR, this.rifle, pelvisGroup, this.legL, this.legR];

    // Invisible hitboxes, kept identical to ballistics.js expectations so trick shots stay exact.
    const bodyBox = new THREE.Mesh(g.bodyBox, m.hit);
    bodyBox.position.y = 0.8;
    bodyBox.userData = { robot: this, part: 'body' };
    const headBox = new THREE.Mesh(g.headBox, m.hit);
    headBox.position.y = 0.17;
    headBox.userData = { robot: this, part: 'head' };
    root.add(bodyBox);
    this.neck.add(headBox);
    this.hitboxes = [headBox, bodyBox];
    this.bodyBox = bodyBox;

    // Ballistic steel shield (exact hitbox dimensions preserved; decorative rails ignore raycast)
    this.shield = null;
    if (def.shield) {
      const sh = new THREE.Mesh(g.shield, m.shield);
      sh.position.set(0, 1.15, 0.44);
      sh.castShadow = true;
      sh.receiveShadow = true;
      sh.userData = { mat: 'metal', shieldOf: this };
      const edges = new THREE.LineSegments(g.shieldEdgeGeo, m.shieldEdge);
      edges.raycast = () => {};
      sh.add(edges);
      for (const tx of [-0.5, 0.5]) {
        const rail = new THREE.Mesh(g.shieldRail, m.gunDark);
        rail.position.set(tx, 0, 0);
        rail.raycast = () => {};
        sh.add(rail);
      }
      for (const ty of [0.34, -0.58]) {
        const bar = new THREE.Mesh(g.shieldBar, m.gunmetal);
        bar.position.set(0, ty, 0);
        bar.raycast = () => {};
        sh.add(bar);
      }
      const vFrame = new THREE.Mesh(g.shieldFrame, m.gunDark);
      vFrame.position.set(0, 0.62, 0);
      vFrame.raycast = () => {};
      sh.add(vFrame);
      const vSlit = new THREE.Mesh(g.shieldSlit, m.shieldViewport);
      vSlit.position.set(0, 0.62, 0.004);
      vSlit.raycast = () => {};
      sh.add(vSlit);

      root.add(sh);
      this.shield = sh;
    }

    // Operators with a cover spot sprint there (round the corners listed in `via`) and crouch when alerted.
    this.route = def.cover ? [...(def.via || []), def.cover].map(([cx, cz]) => new THREE.Vector3(cx, y, cz)) : null;
    this.crouch = 0;

    this.patrol = def.patrol ? new THREE.Vector3(def.patrol[0], y, def.patrol[1]) : null;
    this.walkT = Math.random();
    this.walkDir = 1;
    if (this.patrol) this.group.position.lerpVectors(this.base, this.patrol, this.walkT);
  }

  setAlert() {
    if (!this.alive || this.alert) return;
    this.alert = true;
    const m = mats();
    this.visor.material = m.visorAlert;
    this.packBeacon.material = m.visorAlert;
    this.antBeacon.material = m.visorAlert;
  }

  update(dt, time) {
    if (!this.alive) return;
    const scan = this.alert ? 2.4 : 0.6;
    this.neck.rotation.y = Math.sin(time * scan + this.phase) * (this.alert ? 0.72 : 0.45);
    let moving = false;
    if (this.route && this.alert) {
      const to = _tmpC.copy(this.route[0]).sub(this.group.position).setY(0);
      const dist = to.length();
      if (dist > 0.05) {
        const stepLen = Math.min(dist, 3.6 * dt);
        this.group.position.addScaledVector(to.normalize(), stepLen);
        this.turnTo(Math.atan2(to.x, to.z), dt);
        moving = true;
      } else if (this.route.length > 1) {
        this.route.shift();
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

    const step = time * (this.alert ? 9.2 : 5.2) + this.phase;
    const swing = moving ? Math.sin(step) * 0.48 : 0;
    const breathe = Math.sin(time * 1.7 + this.phase);

    if (this.crouch > 0) {
      this.legL.rotation.x = -this.crouch * 0.9;
      this.legR.rotation.x = -this.crouch * 0.82;
      this.knees[0].rotation.x = this.crouch * 1.05;
      this.knees[1].rotation.x = this.crouch * 0.95;
      this.bodyBox.scale.y = 1 - this.crouch * 0.32;
      this.bodyBox.position.y = 0.8 * this.bodyBox.scale.y;
    } else {
      this.legL.rotation.x = swing;
      this.legR.rotation.x = -swing;
      this.knees[0].rotation.x = moving ? Math.max(0, -Math.sin(step + 0.4)) * 0.55 : 0.04;
      this.knees[1].rotation.x = moving ? Math.max(0, Math.sin(step + 0.4)) * 0.55 : 0.04;
    }

    const rifleBob = moving ? Math.abs(Math.cos(step)) * 0.022 : breathe * 0.006;
    const pitchSway = moving ? Math.sin(step) * 0.035 : breathe * 0.01;
    this.rifle.position.y = this.baseRiflePos.y + rifleBob;
    this.rifle.rotation.z = moving ? Math.sin(step) * 0.03 : 0;
    _tmpQ.setFromAxisAngle(_tmpA.set(1, 0, 0), pitchSway);
    this.armR.quaternion.copy(this.baseArmRQ).premultiply(_tmpQ);
    this.armL.quaternion.copy(this.baseArmLQ).premultiply(_tmpQ);

    const bob = moving ? Math.abs(Math.cos(step)) * 0.045 : breathe * 0.01;
    const low = this.crouch * 0.5;
    this.torso.position.y = 0.82 + bob - low;
    this.hip.position.y = 0.82 + bob - low;
    this.torso.rotation.x = moving ? 0.08 : this.crouch * 0.14 + 0.02;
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

  // Break apart cleanly into major articulated armor/limb/weapon assemblies.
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
    for (const h of this.hitboxes) h.removeFromParent();
    for (const m of this.meshes) m.userData.robot = null;
    for (const partObj of this.debrisParts) {
      scene.attach(partObj);
      const wp = partObj.position;
      const isHead = partObj === this.headGroup;
      const away = wp.clone().sub(center);
      if (away.lengthSq() < 1e-4) away.set(Math.random() - 0.5, 0.5, Math.random() - 0.5);
      away.normalize();
      const v = away.multiplyScalar(1.5 + Math.random() * 2.5);
      if (isHead && partName === 'head') {
        v.addScaledVector(dir, 13).add(new THREE.Vector3(0, 5, 0));
      } else {
        v.addScaledVector(dir, (partName === 'head' ? 2 : 5 + Math.random() * 3) * force);
        v.y += (2 + Math.random() * 3) * force;
      }
      fx.addDebris(partObj, v, groundY);
    }
    fx.sparks(point, dir.clone().negate(), partName === 'head' ? 90 : 60, partName === 'head' ? 9 : 7, '#ffd27a');
    fx.sparks(point, dir, 40, 8, '#7ff3ff');
    fx.smoke(center, 3);
    fx.flash(center);
  }
}
