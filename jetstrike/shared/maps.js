// Map builder. Each map is authored as its LEFT half; every op is mirrored
// to the right half so the arena is perfectly symmetric and fair.
// Tile values: 0 = air, 1 = solid, 2 = one-way platform, 3 = hazard (acid / lava)
// bg layer: 1 = back wall (caves, building interiors) drawn behind the action.
import { TILE, PH } from './physics.js';

function build(def) {
  const { w, h } = def;
  const tiles = new Uint8Array(w * h);
  const bg = new Uint8Array(w * h);
  const spawns = [],
    weapons = [],
    health = [];
  const set = (arr, x, y, v) => {
    if (x >= 0 && y >= 0 && x < w && y < h) arr[y * w + x] = v;
  };
  const rect = (arr, x0, y0, x1, y1, v) => {
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        set(arr, x, y, v);
        set(arr, w - 1 - x, y, v);
      }
  };
  const pt = (list, x, y) => {
    list.push({ x: (x + 0.5) * TILE, y: (y + 1) * TILE });
    if (w - 1 - x !== x) list.push({ x: (w - 1 - x + 0.5) * TILE, y: (y + 1) * TILE });
  };
  const api = {
    solid: (x0, y0, x1, y1) => rect(tiles, x0, y0, x1, y1, 1),
    clear: (x0, y0, x1, y1) => rect(tiles, x0, y0, x1, y1, 0),
    room: (x0, y0, x1, y1) => {
      rect(tiles, x0, y0, x1, y1, 0);
      rect(bg, x0, y0, x1, y1, 1);
    },
    back: (x0, y0, x1, y1) => rect(bg, x0, y0, x1, y1, 1),
    plat: (x, y, len) => rect(tiles, x, y, x + len - 1, y, 2),
    hazard: (x0, y0, x1, y1) => rect(tiles, x0, y0, x1, y1, 3),
    spawn: (x, y) => pt(spawns, x, y),
    wpn: (x, y) => pt(weapons, x, y),
    hp: (x, y) => pt(health, x, y),
  };
  if (def.filled) {
    tiles.fill(1);
    bg.fill(1);
  }
  def.layout(api);
  for (let x = 0; x < w; x++) {
    tiles[x] = 1;
    tiles[(h - 1) * w + x] = 1;
  }
  for (let y = 0; y < h; y++) {
    tiles[y * w] = 1;
    tiles[y * w + w - 1] = 1;
  }
  for (const s of spawns) s.y -= PH / 2 + 1;
  for (const p of weapons) p.y -= 16;
  for (const p of health) p.y -= 14;
  return {
    id: def.id,
    name: def.name,
    desc: def.desc,
    w,
    h,
    tiles,
    bg,
    spawns,
    weapons,
    health,
    theme: def.theme,
    pw: w * TILE,
    ph: h * TILE,
  };
}

const DEFS = {
  outpost: {
    id: 'outpost',
    name: 'Highland Outpost',
    desc: 'Grassy hills, a bunker and a central tunnel',
    w: 100,
    h: 52,
    theme: {
      backdrop: 'mountains',
      props: 'meadow',
      sky: ['#1b2a4a', '#3f5d8a', '#e9a66b'],
      far: '#2c3d5c',
      near: '#24324b',
      dirt: '#5a4632',
      dirtDark: '#3e3022',
      grass: '#6aa84f',
      grassDark: '#4d7f3a',
      plat: '#8a8f98',
      platDark: '#555a62',
      back: '#3a2d21',
    },
    layout(m) {
      m.solid(0, 46, 49, 51);
      m.solid(0, 40, 7, 45);
      m.solid(8, 43, 14, 45);
      m.solid(16, 37, 26, 38);
      m.solid(16, 37, 17, 42);
      m.solid(25, 37, 26, 41);
      m.back(18, 39, 24, 45);
      m.solid(36, 40, 49, 45);
      m.room(36, 42, 49, 44);
      m.solid(9, 31, 18, 32);
      m.plat(20, 35, 5);
      m.solid(28, 26, 34, 27);
      m.plat(36, 32, 6);
      m.solid(44, 20, 49, 21);
      m.plat(46, 14, 4);
      m.solid(1, 30, 6, 31);
      m.plat(5, 23, 5);
      m.solid(12, 14, 22, 15);
      m.plat(24, 19, 5);
      m.solid(30, 9, 36, 10);
      m.solid(40, 1, 41, 7);
      m.spawn(3, 39);
      m.spawn(11, 42);
      m.spawn(21, 45);
      m.spawn(14, 30);
      m.spawn(31, 25);
      m.spawn(17, 13);
      m.spawn(3, 29);
      m.spawn(31, 45);
      m.wpn(21, 36);
      m.wpn(48, 44);
      m.wpn(32, 25);
      m.wpn(46, 19);
      m.wpn(18, 13);
      m.wpn(33, 8);
      m.hp(22, 34);
      m.hp(48, 13);
      m.hp(4, 29);
    },
  },

  foundry: {
    id: 'foundry',
    name: 'Deep Foundry',
    desc: 'Tight industrial caves, shafts and corridors',
    w: 96,
    h: 48,
    filled: true,
    theme: {
      backdrop: 'cave',
      props: 'foundry',
      indoor: true,
      sky: ['#140f12', '#2b1d1c', '#5a2e1c'],
      far: '#2a1b18',
      near: '#21150f',
      dirt: '#4a4440',
      dirtDark: '#2d2826',
      grass: '#c27a2c',
      grassDark: '#8a5320',
      plat: '#b0884a',
      platDark: '#6b5230',
      back: '#241e1b',
    },
    layout(m) {
      m.clear(2, 30, 20, 44);
      m.clear(20, 36, 47, 44);
      m.clear(30, 24, 47, 35);
      m.clear(2, 10, 16, 29);
      m.clear(16, 6, 40, 14);
      m.clear(40, 2, 47, 23);
      m.clear(22, 14, 30, 26);
      m.solid(45, 31, 47, 32);
      m.solid(8, 40, 11, 44);
      m.solid(26, 41, 28, 44);
      m.plat(3, 37, 5);
      m.plat(12, 34, 6);
      m.plat(3, 24, 6);
      m.plat(9, 17, 5);
      m.plat(34, 30, 6);
      m.plat(41, 16, 6);
      m.plat(36, 40, 5);
      m.plat(23, 20, 5);
      m.spawn(5, 44);
      m.spawn(16, 44);
      m.spawn(33, 44);
      m.spawn(5, 23);
      m.spawn(19, 14);
      m.spawn(43, 15);
      m.spawn(11, 16);
      m.spawn(14, 33);
      m.wpn(9, 39);
      m.wpn(25, 19);
      m.wpn(46, 44);
      m.wpn(36, 29);
      m.wpn(44, 15);
      m.wpn(4, 36);
      m.hp(26, 26);
      m.hp(14, 33);
      m.hp(38, 39);
    },
  },

  skydocks: {
    id: 'skydocks',
    name: 'Sky Docks',
    desc: 'Floating islands over an acid sea, watch your fuel',
    w: 110,
    h: 56,
    theme: {
      backdrop: 'islands',
      props: 'sky',
      sky: ['#3d7fd1', '#8cc4f0', '#e6f3fb'],
      far: '#a9cde6',
      near: '#86b5d6',
      dirt: '#7a5a3a',
      dirtDark: '#54402a',
      grass: '#7ccf52',
      grassDark: '#5aa03a',
      plat: '#a8784a',
      platDark: '#6d4c2e',
      back: '#5a4430',
      hazard: '#45d66a',
      hazardDeep: '#1e7a3c',
    },
    layout(m) {
      m.hazard(1, 50, 54, 54);
      m.solid(3, 40, 16, 43);
      m.solid(5, 44, 14, 45);
      m.solid(8, 46, 11, 47);
      m.solid(22, 44, 32, 45);
      m.solid(24, 46, 30, 47);
      m.solid(40, 36, 54, 38);
      m.solid(43, 39, 54, 40);
      m.solid(47, 41, 54, 42);
      m.plat(17, 40, 5);
      m.plat(33, 44, 4);
      m.solid(9, 26, 18, 27);
      m.solid(11, 28, 16, 28);
      m.plat(21, 31, 6);
      m.solid(28, 21, 36, 22);
      m.solid(30, 23, 34, 23);
      m.plat(43, 27, 7);
      m.solid(48, 13, 54, 14);
      m.plat(2, 18, 6);
      m.solid(31, 33, 34, 34);
      m.plat(20, 12, 6);
      m.plat(38, 7, 4);
      m.spawn(8, 39);
      m.spawn(13, 39);
      m.spawn(27, 43);
      m.spawn(14, 25);
      m.spawn(32, 20);
      m.spawn(50, 35);
      m.spawn(4, 17);
      m.spawn(32, 32);
      m.wpn(10, 39);
      m.wpn(29, 43);
      m.wpn(51, 35);
      m.wpn(33, 20);
      m.wpn(52, 12);
      m.wpn(5, 17);
      m.hp(16, 25);
      m.hp(46, 26);
      m.hp(23, 30);
    },
  },

  frostpeak: {
    id: 'frostpeak',
    name: 'Frostbite Peak',
    desc: 'Tall snowy mountain with tunnels through the summit',
    w: 80,
    h: 72,
    theme: {
      backdrop: 'peaks',
      props: 'snow',
      sky: ['#6f8fb8', '#b9cce3', '#eef3f9'],
      far: '#c3d1e2',
      near: '#a3b7cf',
      dirt: '#6f7d8f',
      dirtDark: '#4f5b6b',
      grass: '#f4f8fc',
      grassDark: '#c9d6e6',
      plat: '#8b6a4a',
      platDark: '#5a4430',
      back: '#4a5566',
    },
    layout(m) {
      m.solid(0, 66, 39, 71);
      m.solid(26, 40, 39, 65);
      m.solid(20, 52, 25, 65);
      m.solid(14, 58, 19, 65);
      m.solid(34, 34, 39, 39);
      m.room(20, 55, 39, 59);
      m.room(26, 46, 39, 48);
      m.solid(1, 44, 6, 65);
      m.plat(8, 58, 5);
      m.plat(8, 50, 5);
      m.solid(10, 42, 18, 43);
      m.plat(16, 34, 5);
      m.solid(6, 26, 14, 27);
      m.plat(18, 20, 6);
      m.solid(26, 14, 32, 15);
      m.plat(36, 8, 4);
      m.plat(22, 28, 5);
      m.spawn(10, 65);
      m.spawn(22, 51);
      m.spawn(16, 57);
      m.spawn(12, 41);
      m.spawn(8, 25);
      m.spawn(28, 13);
      m.spawn(36, 33);
      m.spawn(34, 59);
      m.wpn(36, 59);
      m.wpn(14, 41);
      m.wpn(37, 33);
      m.wpn(10, 25);
      m.wpn(29, 13);
      m.wpn(3, 43);
      m.hp(35, 48);
      m.hp(20, 19);
      m.hp(9, 57);
    },
  },

  neon: {
    id: 'neon',
    name: 'Neon District',
    desc: 'Night-time rooftops, offices and a skybridge',
    w: 104,
    h: 50,
    theme: {
      backdrop: 'city',
      props: 'city',
      urban: true,
      sky: ['#0b0820', '#1c1240', '#3a1f5c'],
      far: '#1d1838',
      near: '#141029',
      dirt: '#3a3f52',
      dirtDark: '#23263a',
      grass: '#6a7090',
      grassDark: '#474c66',
      plat: '#9aa0b8',
      platDark: '#5d6280',
      back: '#1b1d2b',
      accents: ['#ff2fd0', '#2ff3ff', '#ffe14a', '#7cff6b'],
    },
    layout(m) {
      m.solid(0, 46, 51, 49);
      m.solid(3, 28, 14, 45);
      m.room(4, 34, 13, 37);
      m.room(4, 40, 13, 44);
      m.room(14, 41, 14, 44);
      m.room(14, 35, 14, 37);
      m.solid(20, 20, 30, 45);
      m.room(21, 24, 29, 27);
      m.room(21, 31, 29, 34);
      m.room(21, 38, 29, 44);
      m.room(20, 41, 20, 44);
      m.room(30, 41, 30, 44);
      m.room(20, 32, 20, 34);
      m.room(30, 25, 30, 27);
      m.solid(40, 34, 51, 45);
      m.room(41, 38, 51, 44);
      m.room(40, 41, 40, 44);
      m.solid(50, 22, 51, 33);
      m.plat(46, 24, 4);
      m.plat(31, 30, 9);
      m.plat(8, 18, 8);
      m.plat(34, 12, 8);
      m.plat(15, 32, 3);
      m.plat(15, 38, 3);
      m.spawn(8, 27);
      m.spawn(6, 37);
      m.spawn(8, 44);
      m.spawn(25, 19);
      m.spawn(25, 27);
      m.spawn(24, 34);
      m.spawn(36, 45);
      m.spawn(46, 33);
      m.wpn(9, 27);
      m.wpn(9, 44);
      m.wpn(26, 34);
      m.wpn(26, 44);
      m.wpn(48, 44);
      m.wpn(51, 21);
      m.wpn(37, 11);
      m.wpn(34, 29);
      m.hp(12, 37);
      m.hp(22, 27);
      m.hp(47, 23);
    },
  },
};

const cache = {};
export function getMap(id) {
  if (typeof id !== 'string' || !Object.hasOwn(DEFS, id)) id = 'outpost';
  return cache[id] || (cache[id] = build(DEFS[id]));
}
export const MAP_LIST = Object.values(DEFS).map((d) => ({ id: d.id, name: d.name, desc: d.desc }));
