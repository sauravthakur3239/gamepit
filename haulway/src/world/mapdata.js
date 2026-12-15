// The map: cities, junctions and the roads between them. Coordinates are metres; x = east, z = south.
// Every node is a roundabout. Cities also get a freight yard (with a fuel station and garage) on a short spur road.

export const WORLD_HALF = 3400; // terrain extends this far; mountains wall off the edge
export const PLAY_HALF = 3000; // the truck can't leave this square

export const NODES = [
  {
    id: 0,
    name: 'Northport',
    x: -200,
    z: -2450,
    city: true,
    company: 'Northport Container Terminal',
    short: 'NCT',
    color: '#2f7fd8',
    cargo: ['containers', 'machinery', 'electronics', 'tyres'],
  },
  {
    id: 1,
    name: 'Ashford',
    x: -2250,
    z: -1550,
    city: true,
    company: 'Ashford Timberworks',
    short: 'ATW',
    color: '#3f9c4a',
    cargo: ['lumber', 'furniture', 'logs', 'paper'],
  },
  {
    id: 2,
    name: 'Kelby',
    x: 2050,
    z: -1800,
    city: true,
    company: 'Kelby Steel',
    short: 'KS',
    color: '#8a8f99',
    cargo: ['coils', 'pipes', 'machinery', 'tyres'],
  },
  {
    id: 3,
    name: 'Marlow',
    x: -150,
    z: -650,
    city: true,
    company: 'Marlow Distribution',
    short: 'MD',
    color: '#e0662e',
    cargo: ['groceries', 'drinks', 'electronics', 'medical', 'furniture'],
  },
  { id: 4, name: 'Brennan Cross', x: 1250, z: -100, city: false },
  {
    id: 5,
    name: 'Stonebridge',
    x: -2450,
    z: 650,
    city: true,
    company: 'Stonebridge Quarry',
    short: 'SQ',
    color: '#b9a37a',
    cargo: ['stone', 'cement', 'gravel', 'machinery'],
  },
  {
    id: 6,
    name: 'Riverton',
    x: 2450,
    z: 500,
    city: true,
    company: 'Riverton Farms',
    short: 'RF',
    color: '#7cb342',
    cargo: ['produce', 'milk', 'grain', 'groceries'],
  },
  {
    id: 7,
    name: 'Dunmore',
    x: -1250,
    z: 2250,
    city: true,
    company: 'Dunmore Chemicals',
    short: 'DC',
    color: '#c0392b',
    cargo: ['fuel', 'chemicals', 'paper', 'pipes'],
  },
  {
    id: 8,
    name: 'Halden',
    x: 1450,
    z: 2300,
    city: true,
    company: 'Halden Foods',
    short: 'HF',
    color: '#d4a017',
    cargo: ['frozen', 'drinks', 'produce', 'groceries'],
  },
  { id: 9, name: 'Elm Junction', x: 100, z: 1150, city: false },
  { id: 10, name: 'Westgate', x: -1450, z: -450, city: false },
];

// [a, b, kind]: highway = two lanes each way (90 km/h), local = one lane each way (70 km/h)
export const LINKS = [
  [0, 1, 'highway'],
  [0, 2, 'highway'],
  [0, 3, 'highway'],
  [1, 10, 'local'],
  [10, 3, 'highway'],
  [10, 5, 'local'],
  [3, 4, 'highway'],
  [4, 2, 'highway'],
  [4, 6, 'highway'],
  [3, 9, 'highway'],
  [9, 4, 'local'],
  [9, 7, 'highway'],
  [9, 8, 'highway'],
  [5, 7, 'local'],
  [6, 8, 'highway'],
  [2, 6, 'local'],
];

export const ROAD = {
  highway: { halfW: 8, lanes: [1.95, 5.65], limit: 90 },
  local: { halfW: 4.6, lanes: [1.9], limit: 70 },
  spur: { halfW: 4.6, lanes: [1.9], limit: 30 },
};
export const CITY_LIMIT = 50;
export const CITY_ZONE = 320; // metres from a city centre where the 50 limit applies
export const RING_R = 24; // roundabout outer radius
export const ISLAND_R = 9; // roundabout island radius
export const SPUR_LEN = 90; // roundabout edge to yard gate
export const YARD_W = 84,
  YARD_D = 64;
