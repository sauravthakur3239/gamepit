// Level data. Boxes are [x, bottomY, z, width, height, depth, material, rotationY, { move, spin }].
// Materials: metal (bounces bullets), glass (bullets break through), concrete, dark, crate, hazard (stop bullets).
// move: { axis, amp, speed (cycles/s), phase } slides a box; spin: radians/s turns it.
// barrels: [[x, y, z]] explode when shot, destroying robots nearby and setting off barrels close by.
// The sniper looks down -Z. Robots: { p: [x, y, z], patrol: [x, z], shield: true, cover: [x, z] } (all optional).

// A metal deflector plate at (x, z) angled so a bullet arriving from `from` bounces toward `to`.
function plate(x, z, from, to, { w = 3.2, h = 4, y = 0 } = {}) {
  const ax = from[0] - x,
    az = from[1] - z;
  const bx = to[0] - x,
    bz = to[1] - z;
  const la = Math.hypot(ax, az),
    lb = Math.hypot(bx, bz);
  const nx = ax / la + bx / lb,
    nz = az / la + bz / lb;
  return [x, y, z, w, h, 0.3, 'metal', Math.atan2(nx, nz)];
}

// A row of glass panes along x (an office facade), one per `w` metres.
function glassRow(x0, x1, y, z, h, w = 8) {
  const out = [];
  for (let x = x0; x < x1 - 0.01; x += w) out.push([x + w / 2, y, z, w, h, 0.12, 'glass']);
  return out;
}

// Shipping container (metal). Long side along x unless `turned`.
function container(x, z, { y = 0, len = 12, high = false, turned = false } = {}) {
  const h = high ? 5.2 : 2.6;
  return turned ? [x, y, z, 2.5, h, len, 'metal'] : [x, y, z, len, h, 2.5, 'metal'];
}

export const LEVELS = [
  {
    id: 'yard',
    name: 'Training Yard',
    sub: 'Learn to bank a shot',
    time: 'day',
    sniper: { pos: [0, 12, 0], yaw: 0, pitch: -0.16 },
    center: [0, 0, -52],
    bullets: 6,
    par: 4,
    hint: 'Blue-edged metal bounces bullets. Bank one off the angled plate to reach the robot hiding behind the block.',
    boxes: [
      // the hiding block and the plate that reaches behind it
      [6, 0, -51, 8, 4, 4, 'concrete'],
      plate(14, -56, [0, 0], [6, -55.5], { w: 3.4, h: 4.5 }),
      // container with a robot on top
      container(-14, -60),
      container(-18, -66, { high: true }),
      // crates and barriers for flavour
      [-4, 0, -36, 1.4, 1.4, 1.4, 'crate'],
      [-2.4, 0, -36.4, 1.4, 1.4, 1.4, 'crate'],
      [-3.2, 1.4, -36.2, 1.4, 1.4, 1.4, 'crate'],
      [10, 0, -40, 6, 1, 0.6, 'hazard'],
      [2, 0, -72, 30, 6, 1, 'dark'],
      [-26, 0, -50, 1, 6, 44, 'dark'],
      [26, 0, -50, 1, 6, 44, 'dark'],
      [20, 0, -66, 3, 3, 3, 'crate'],
    ],
    robots: [{ p: [-6, 0, -42] }, { p: [16, 0, -63], patrol: [23, -63] }, { p: [-14, 2.6, -60] }, { p: [6, 0, -55.5] }],
  },
  {
    id: 'rooftops',
    name: 'Rooftops',
    sub: 'Dusk over the city',
    time: 'dusk',
    sniper: { pos: [0, 30, 0], yaw: -0.05, pitch: -0.2 },
    center: [0, 18, -65],
    bullets: 7,
    par: 5,
    hint: 'Some guards only show their heads above a wall. Aim small.',
    boxes: [
      // building A (left)
      [-16, 0, -51, 14, 18, 20, 'dark'],
      [-20, 18, -56, 3, 3, 3, 'concrete'],
      [-16, 18, -41.2, 14, 0.8, 0.4, 'concrete'],
      // building B (right) with a stair hut hiding a guard and a plate to reach it
      [12, 0, -60, 16, 22, 16, 'dark'],
      [8, 22, -60, 4, 3.2, 3, 'concrete'],
      plate(17, -64, [0, 0], [8, -64], { w: 3.2, h: 3.4, y: 22 }),
      [16.5, 22, -55, 3, 1.6, 2.4, 'metal'],
      // building C (far) with parapet and billboard
      [-4, 0, -90, 22, 26, 14, 'dark'],
      [-4, 26, -83.3, 22, 1.5, 0.4, 'concrete'],
      [2, 26, -95, 12, 6, 0.4, 'metal'],
      [2, 26, -95.6, 0.4, 6, 0.4, 'dark'],
      // street level
      [0, 0, -30, 60, 0.3, 14, 'concrete'],
    ],
    robots: [
      { p: [-13, 18, -46] },
      { p: [6, 22, -55], patrol: [14, -55] },
      { p: [8, 22, -64] },
      { p: [-9, 26, -90] },
      { p: [-1, 26, -84.4] },
    ],
  },
  {
    id: 'trainyard',
    name: 'Train Yard',
    sub: 'Night shift, lots of steel',
    time: 'night',
    sniper: { pos: [0, 14, 0], yaw: 0, pitch: -0.18 },
    center: [2, 0, -58],
    bullets: 7,
    par: 5,
    hint: 'Every container is metal. Use the plates to turn bullets round corners.',
    lamps: [
      [-20, 7, -46],
      [20, 7, -46],
      [-6, 7, -70],
      [24, 7, -78],
      [8, 7, -34],
    ],
    boxes: [
      container(-14, -40),
      container(2, -40),
      container(-8, -52, { high: true }),
      container(10, -52),
      container(-2, -64),
      container(16, -64, { len: 10, high: true }),
      [0, 0, -76, 30, 3.4, 3, 'metal'],
      [-15.5, 0, -76, 1, 4.4, 3.2, 'dark'],
      plate(4.6, -56, [0, 0], [-8, -56], { w: 3, h: 3.6 }),
      plate(25, -70, [0, 0], [16, -70], { w: 3.4, h: 4 }),
      // rails
      [0, 0, -80.2, 70, 0.15, 0.2, 'dark'],
      [0, 0, -81.6, 70, 0.15, 0.2, 'dark'],
    ],
    robots: [
      { p: [-12, 0, -46], patrol: [6, -46] },
      { p: [-8, 0, -56] },
      { p: [12, 0, -58.5] },
      { p: [2, 3.4, -76], patrol: [-8, -76] },
      { p: [16, 0, -70] },
    ],
  },
  {
    id: 'scrapyard',
    name: 'Scrapyard',
    sub: 'Two bounces, one bullet',
    time: 'dusk',
    sniper: { pos: [0, 12, 0], yaw: 0.05, pitch: -0.14 },
    center: [0, 0, -62],
    bullets: 8,
    par: 5,
    hint: 'The guard in the garage can only be reached with two bounces: right plate, then the plate behind the garage.',
    boxes: [
      // garage: covered, open only at the back
      [0, 0, -58, 6.4, 3, 0.4, 'concrete'],
      [-3, 0, -62, 0.4, 3, 8, 'concrete'],
      [3, 0, -62, 0.4, 3, 8, 'concrete'],
      [0, 3, -62, 6.4, 0.4, 8.4, 'dark'],
      plate(14, -72, [0, 0], [0, -72], { w: 3.6, h: 5 }),
      plate(0, -72, [14, -72], [0, -60], { w: 3, h: 3.2 }),
      // scaffold tower
      [-18, 0, -62, 4, 8, 4, 'hazard'],
      [-18, 8, -62, 5, 0.3, 5, 'metal'],
      // wall with a guard behind it, and a side plate
      [-8, 0, -44, 8, 3.4, 0.6, 'concrete'],
      plate(-17, -48, [0, 0], [-9, -48], { w: 3, h: 3.6 }),
      // crate pile, guard's head peeks over
      [10, 0, -46, 4, 1.5, 1.4, 'crate'],
      [10, 1.5, -46, 2.8, 0.2, 1.4, 'crate'],
      // scrap piles
      [20, 0, -56, 5, 2.4, 4, 'metal', 0.5],
      [-26, 0, -40, 6, 2, 5, 'metal', -0.4],
      [6, 0, -84, 40, 7, 1, 'dark'],
    ],
    robots: [
      { p: [0, 0, -61] },
      { p: [-14, 0, -38], patrol: [-2, -38] },
      { p: [-18, 8.3, -62] },
      { p: [-9, 0, -48] },
      { p: [10, 0, -47.2] },
    ],
  },
  {
    id: 'glass',
    name: 'Glass Tower',
    sub: 'Shoot through the windows',
    time: 'day',
    sniper: { pos: [0, 10, 0], yaw: 0, pitch: -0.08 },
    center: [0, 6, -44],
    bullets: 7,
    par: 5,
    hint: 'Bullets go straight through glass, but breaking it makes noise. One guard hides behind a wall: bank off the steel panel.',
    boxes: [
      // office block: floors, back wall, side walls
      [0, 4, -44, 32, 0.4, 16, 'dark'],
      [0, 8, -44, 32, 0.4, 16, 'dark'],
      [0, 12, -44, 32, 0.4, 16, 'dark'],
      [0, 16, -44, 32, 0.5, 16, 'dark'],
      [0, 0, -52.2, 32, 16.5, 0.4, 'dark'],
      [-16.2, 0, -44, 0.4, 16.5, 16.8, 'dark'],
      [16.2, 0, -44, 0.4, 16.5, 16.8, 'dark'],
      ...glassRow(-16, 16, 0, -36, 4),
      ...glassRow(-16, 16, 4.4, -36, 3.6),
      ...glassRow(-16, 16, 8.4, -36, 3.6),
      ...glassRow(-16, 16, 12.4, -36, 3.6),
      // first floor: a partition hides a guard; a steel panel reaches behind it
      [-12, 4.4, -41, 7, 3.6, 0.3, 'concrete'],
      plate(-3, -47, [0, 0], [-12, -46], { w: 3, h: 3.6, y: 4.4 }),
      // desks and a reception counter
      [-6, 0, -43, 3, 1, 1.2, 'crate'],
      [6, 0, -40, 6, 1.1, 1, 'concrete'],
      [9, 8.4, -40, 2.4, 0.9, 1.2, 'crate'],
      [-9, 12.4, -45, 2.4, 0.9, 1.2, 'crate'],
      // the street and the building across from the sniper
      [0, 0, -22, 70, 0.2, 12, 'concrete'],
      [-26, 0, -44, 12, 22, 18, 'dark'],
      [26, 0, -44, 12, 19, 18, 'dark'],
    ],
    robots: [
      { p: [-8, 12.4, -42], patrol: [6, -42] },
      { p: [10, 8.4, -44] },
      { p: [-12, 4.4, -46] },
      { p: [4, 0, -46] },
      { p: [-6, 16.5, -37.6], patrol: [8, -37.6] },
    ],
  },
  {
    id: 'depot',
    name: 'Fuel Depot',
    sub: 'Red barrels go boom',
    time: 'dusk',
    sniper: { pos: [0, 12, 0], yaw: 0.05, pitch: -0.16 },
    center: [2, 0, -55],
    bullets: 6,
    par: 4,
    hint: 'Shoot a red barrel: it destroys every robot close by, and sets off barrels next to it.',
    barrels: [
      [-10, 0, -45],
      [-9.1, 0, -45.7],
      [-10.8, 0, -46.2],
      [8, 0, -48],
      [12, 0, -50],
      [16, 0, -52],
      [3, 0, -71],
    ],
    boxes: [
      // fuel tanks and pipes
      [-22, 0, -58, 6, 7, 6, 'metal'],
      [-22, 7, -58, 0.5, 9, 0.5, 'dark'],
      [24, 0, -66, 6, 6, 10, 'metal'],
      // wall hiding the pair at the end of the barrel line
      [16, 0, -54, 10, 3.2, 0.5, 'concrete'],
      // bunker: a wall in front, a steel plate off to the side to reach in
      [1, 0, -68, 10, 3.5, 0.6, 'concrete'],
      [-4.3, 0, -72, 0.6, 3.5, 8, 'concrete'],
      [1, 3.5, -72, 11.2, 0.4, 8.6, 'dark'],
      plate(13, -74, [0, 0], [3, -71], { w: 3.6, h: 4.4 }),
      // watch tower
      [-16, 0, -70, 4, 6, 4, 'hazard'],
      [-16, 6, -70, 5, 0.3, 5, 'metal'],
      [4, 0, -86, 60, 8, 1, 'dark'],
      [-6, 0, -36, 1.4, 1.4, 1.4, 'crate'],
    ],
    robots: [
      { p: [-12, 0, -44] },
      { p: [-8, 0, -46.6] },
      { p: [-11, 0, -48] },
      { p: [18, 0, -55.5] },
      { p: [14.5, 0, -56] },
      { p: [-16, 6.3, -70], patrol: [-14.5, -70] },
      { p: [0, 0, -72.5] },
    ],
  },
  {
    id: 'shields',
    name: 'Shield Wall',
    sub: 'Hit them where the steel is not',
    time: 'day',
    sniper: { pos: [0, 6, 0], yaw: 0, pitch: -0.08 },
    center: [0, 0, -55],
    bullets: 7,
    par: 4,
    hint: 'Shields are steel: shots bounce off the front. Bank off the side plates to hit guards from the side or behind.',
    boxes: [
      // side plate that sends a bullet along the shield line
      plate(15, -50, [0, 0], [-8, -50], { w: 3.6, h: 4 }),
      // plate behind the left guard
      plate(-5, -69, [0, 0], [-14, -62], { w: 3.4, h: 4 }),
      // platform for the patrolling guard
      [12, 0, -64, 12, 3, 4, 'concrete'],
      // walls and barriers
      [-14, 0, -57, 6, 1.4, 0.6, 'hazard'],
      [0, 0, -80, 50, 7, 1, 'dark'],
      [-24, 0, -58, 1, 5, 40, 'dark'],
      [24, 0, -58, 1, 5, 40, 'dark'],
      [-18, 0, -40, 3, 3, 3, 'crate'],
    ],
    robots: [
      { p: [-6, 0, -50], shield: true },
      { p: [0, 0, -50], shield: true },
      { p: [6, 0, -50], shield: true },
      { p: [-14, 0, -62], shield: true },
      { p: [8, 3, -64], patrol: [16, -64], shield: true },
    ],
  },
  {
    id: 'machines',
    name: 'Machine Yard',
    sub: 'Moving steel, perfect timing',
    time: 'night',
    sniper: { pos: [0, 12, 0], yaw: 0, pitch: -0.16 },
    center: [0, 0, -56],
    bullets: 7,
    par: 5,
    hint: 'The steel plates move. Watch the dashed line and fire when it ends on a robot.',
    lamps: [
      [-16, 7, -44],
      [16, 7, -48],
      [0, 7, -70],
      [-20, 7, -66],
    ],
    boxes: [
      // rocking deflector next to a walled pit: it lingers at the angle that reaches the guard
      [-12, 0, -54, 3.6, 3.6, 0.3, 'metal', -0.606, { rock: { amp: 0.5, period: 6 } }],
      [-22, 0, -48.3, 10, 3.4, 0.6, 'concrete'],
      [-27.3, 0, -52, 0.6, 3.4, 8, 'concrete'],
      // sliding plate on a rail, reaching behind the long wall
      [10, 0, -62, 3.4, 4, 0.3, 'metal', -0.75, { move: { axis: 'x', amp: 4, speed: 0.12 } }],
      [10, 0, -62.5, 12, 0.15, 0.4, 'hazard'],
      [2, 0, -58, 10, 3.4, 0.6, 'concrete'],
      // shutter that rises and falls in front of a guard
      [-4, 0, -72, 4, 4, 0.3, 'metal', 0, { move: { axis: 'y', amp: 2.3, speed: 0.15 } }],
      [-6.3, 0, -73, 0.6, 6.6, 3, 'dark'],
      [-1.7, 0, -73, 0.6, 6.6, 3, 'dark'],
      [-4, 6.6, -73, 5.2, 0.6, 3, 'dark'],
      // walkway with a patrolling guard and the back wall
      [14, 0, -44, 8, 2.4, 2.4, 'metal'],
      [0, 0, -84, 60, 8, 1, 'dark'],
    ],
    robots: [
      { p: [-23, 0, -52] },
      { p: [3, 0, -61] },
      { p: [-4, 0, -74] },
      { p: [10, 2.4, -44], patrol: [18, -44] },
      { p: [16, 0, -76], patrol: [24, -70] },
    ],
  },
  {
    id: 'spooked',
    name: 'Spooked',
    sub: 'They run when they hear you',
    time: 'dusk',
    sniper: { pos: [0, 12, 0], yaw: 0, pitch: -0.15 },
    center: [0, 0, -56],
    bullets: 7,
    par: 5,
    hint: 'Guards run for cover when a shot lands near them. Take out pairs in one shot, or bank round their cover.',
    boxes: [
      // left pair and their wall
      [-6.5, 0, -49, 9, 3, 0.6, 'concrete'],
      plate(-17, -53, [0, 0], [-6.5, -51], { w: 3.4, h: 4 }),
      // right guard runs behind a container
      container(12, -57, { len: 8 }),
      plate(22, -62, [0, 0], [12, -60], { w: 3.4, h: 4.2 }),
      // roof guard runs round the open end of a parapet and ducks behind it
      [-18, 0, -68.5, 10, 6, 11, 'dark'],
      [-19.2, 6, -66.3, 7.6, 2, 0.4, 'concrete'],
      plate(-15, -73, [0, 0], [-19, -68.5], { w: 3, h: 3.6, y: 6 }),
      // centre guard: no cover
      [4, 0, -68, 3, 1.2, 3, 'crate'],
      [0, 0, -84, 60, 8, 1, 'dark'],
      [26, 0, -60, 1, 5, 40, 'dark'],
    ],
    robots: [
      {
        p: [-9, 0, -45],
        via: [
          [-12, -46],
          [-12, -51],
        ],
        cover: [-8.5, -51],
      },
      {
        p: [-4, 0, -46],
        via: [
          [-1, -46],
          [-1, -51.2],
        ],
        cover: [-4.5, -51.2],
      },
      {
        p: [9, 0, -52],
        via: [
          [7, -53],
          [7, -60],
        ],
        cover: [12, -60],
      },
      {
        p: [-16, 6, -64],
        via: [
          [-14.2, -64.6],
          [-14.2, -68.5],
        ],
        cover: [-19, -68.5],
      },
      { p: [6, 0, -72], patrol: [10, -76] },
    ],
  },
  {
    id: 'foundry',
    name: 'Foundry',
    sub: 'Everything at once',
    time: 'night',
    sniper: { pos: [0, 11, 0], yaw: 0, pitch: -0.12 },
    center: [0, 2, -60],
    bullets: 9,
    par: 7,
    hint: 'Glass, barrels, shields, moving steel and guards who run. Plan every shot.',
    lamps: [
      [-14, 7, -46],
      [14, 7, -50],
      [0, 8, -72],
      [-24, 7, -66],
      [22, 7, -70],
    ],
    barrels: [
      [-9, 0, -50],
      [-7.6, 0, -51],
      [-12.6, 0, -53.2],
    ],
    boxes: [
      // control room with glass front, raised on legs
      [12, 5, -54, 12, 0.4, 8, 'dark'],
      [12, 5.4, -58.2, 12, 4, 0.4, 'dark'],
      [12, 9.4, -54, 12, 0.4, 8.6, 'dark'],
      [6, 5.4, -54, 0.4, 4, 8, 'dark'],
      [18, 5.4, -54, 0.4, 4, 8, 'dark'],
      ...glassRow(6, 18, 5.4, -50, 4, 6),
      [7, 0, -51, 0.6, 5, 0.6, 'dark'],
      [17, 0, -51, 0.6, 5, 0.6, 'dark'],
      // furnace wall; a rocking deflector off its left end reaches the guard behind it, then turns edge-on
      // to clear the way to the shield guard's plate
      [-4, 0, -66, 12, 5, 1, 'concrete'],
      [-13, 0, -70, 3.6, 3.6, 0.3, 'metal', 0.788, { rock: { amp: 0.48, period: 7 } }],
      // shield guard and the plate behind him
      plate(-14, -74, [0, 0], [-20, -66], { w: 3.4, h: 4 }),
      // cover-runner behind a container
      container(18, -70, { len: 8 }),
      plate(26, -76, [0, 0], [18, -73], { w: 3.4, h: 4 }),
      [0, 0, -88, 70, 10, 1, 'dark'],
      [-30, 0, -64, 1, 6, 48, 'dark'],
    ],
    robots: [
      { p: [-10, 0, -48] },
      { p: [-13, 0, -52.5] },
      { p: [12, 5.4, -55], patrol: [8, -55] },
      { p: [-4, 0, -68] },
      { p: [-20, 0, -66], shield: true },
      {
        p: [14, 0, -66],
        via: [
          [13, -67],
          [13, -73],
        ],
        cover: [18, -73],
      },
      { p: [4, 0, -76], patrol: [10, -80] },
    ],
  },
];
