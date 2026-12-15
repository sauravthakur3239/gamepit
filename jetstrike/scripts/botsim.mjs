// Headless bot-only matches at full speed, for tuning the bot AI and maps.
//   node scripts/botsim.mjs [matches=4] [minutes=5] [bots=8] [difficulty=normal|easy|hard|all] [mode=ffa|tdm] [maps=all|id,id]
// Reports, per map: kill rate, how deaths happened (weapon / own explosive / acid-lava), spawn deaths,
// where bots get stuck, and how much of their time they spend fighting.
import { Room } from '../server/game.js';
import { MAP_LIST } from '../shared/maps.js';
import { TILE } from '../shared/physics.js';

const [matches = 4, minutes = 5, bots = 8, diffArg = 'normal', mode = 'ffa', mapArg = 'all'] = process.argv.slice(2);
const diffs = diffArg === 'all' ? ['easy', 'normal', 'hard'] : [diffArg];
const maps = mapArg === 'all' ? MAP_LIST.map((m) => m.id) : mapArg.split(',');
const quiet = console.log;
console.log = () => {}; // room chatter
const say = (...a) => quiet(...a);

const STUCK_WIN = 4; // s window
const STUCK_DIST = 40; // px moved in that window while not fighting = stuck
const SPAWN_DEATH = 4; // died within this many s of spawning

function runMatch(mapId, difficulty) {
  const room = new Room(
    'SIM',
    { map: mapId, bots: +bots, minutes: +minutes, killLimit: 200, mode, difficulty },
    () => {},
  );
  clearInterval(room.timer);
  const S = {
    kills: 0,
    weapon: 0,
    self: 0,
    hazard: 0,
    hazardCredited: 0,
    spawnDeaths: 0,
    deaths: 0,
    stuck: new Map(),
    stuckSecs: 0,
    aliveSecs: 0,
    fightSecs: 0,
    causes: {},
    byBot: new Map(),
    fallOut: 0,
    firstContact: [],
  };
  const spawnT = new Map(),
    track = new Map();
  const push = room.push.bind(room);
  room.push = (ev) => {
    if (ev.t === 'spawn') {
      spawnT.set(ev.id, room.now);
      track.set(ev.id, { x: ev.x, y: ev.y, t: room.now, contact: false });
    }
    if (ev.t === 'kill') {
      S.deaths++;
      const v = room.players.get(ev.v);
      if (ev.k && ev.k !== ev.v && ev.w !== 'hazard') {
        S.weapon++;
        S.kills++;
      } else if (ev.w === 'hazard') {
        if (ev.k && ev.k !== ev.v) {
          S.hazardCredited++;
          S.kills++;
        } else S.hazard++;
      } else S.self++;
      const key = ev.w === 'hazard' ? 'hazard' : ev.k === ev.v || !ev.k ? `self:${ev.w}` : ev.w;
      S.causes[key] = (S.causes[key] || 0) + 1;
      if (room.now - (spawnT.get(ev.v) ?? -99) < SPAWN_DEATH) S.spawnDeaths++;
      if (v) S.byBot.set(v.name, S.byBot.get(v.name) || 0);
      const k = room.players.get(ev.k);
      if (k && ev.k !== ev.v) S.byBot.set(k.name, (S.byBot.get(k.name) || 0) + 1);
    }
    push(ev);
  };
  let lastCheck = 0;
  while (room.state === 'playing') {
    room.tick();
    room.events.length = 0; // nobody to send them to
    if (room.now - lastCheck < 0.5) continue;
    lastCheck = room.now;
    for (const p of room.players.values()) {
      if (!p.alive) continue;
      S.aliveSecs += 0.5;
      const b = p.brain,
        t = b.target;
      const fighting = t && t.alive && b.sees;
      if (fighting) S.fightSecs += 0.5;
      const tr = track.get(p.id);
      if (!tr) continue;
      if (fighting && !tr.contact) {
        tr.contact = true;
        S.firstContact.push(room.now - spawnT.get(p.id));
      }
      if (p.y >= room.map.ph - 41) S.fallOut++;
      if (room.now - tr.t >= STUCK_WIN) {
        const moved = Math.hypot(p.x - tr.x, p.y - tr.y);
        if (moved < STUCK_DIST && !fighting && room.now - spawnT.get(p.id) > 2) {
          S.stuckSecs += STUCK_WIN;
          const cell = `${Math.floor(p.x / TILE)},${Math.floor(p.y / TILE)}`;
          S.stuck.set(cell, (S.stuck.get(cell) || 0) + 1);
        }
        tr.x = p.x;
        tr.y = p.y;
        tr.t = room.now;
      }
    }
  }
  room.destroy();
  return S;
}

const pct = (a, b) => (b ? ((100 * a) / b).toFixed(0) + '%' : '-');
const t0 = Date.now();
const totals = [];
for (const difficulty of diffs)
  for (const mapId of maps) {
    const agg = {
      kills: 0,
      weapon: 0,
      self: 0,
      hazard: 0,
      hazardCredited: 0,
      spawnDeaths: 0,
      deaths: 0,
      stuckSecs: 0,
      aliveSecs: 0,
      fightSecs: 0,
      causes: {},
      stuck: new Map(),
      fallOut: 0,
      firstContact: [],
      spread: [],
    };
    for (let i = 0; i < +matches; i++) {
      const s = runMatch(mapId, difficulty);
      for (const k of [
        'kills',
        'weapon',
        'self',
        'hazard',
        'hazardCredited',
        'spawnDeaths',
        'deaths',
        'stuckSecs',
        'aliveSecs',
        'fightSecs',
        'fallOut',
      ])
        agg[k] += s[k];
      for (const [k, v] of Object.entries(s.causes)) agg.causes[k] = (agg.causes[k] || 0) + v;
      for (const [k, v] of s.stuck) agg.stuck.set(k, (agg.stuck.get(k) || 0) + v);
      agg.firstContact.push(...s.firstContact);
      const ks = [...s.byBot.values()];
      agg.spread.push(Math.max(...ks) - Math.min(...ks));
    }
    const mins = +matches * +minutes;
    const fc = agg.firstContact.sort((a, b) => a - b);
    const hot = [...agg.stuck]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([c, n]) => `${c}×${n}`)
      .join(' ');
    const causes = Object.entries(agg.causes)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([k, v]) => `${k} ${v}`)
      .join(', ');
    totals.push({ difficulty, mapId, killsPerMin: agg.kills / mins });
    say(`\n== ${mapId} (${difficulty}, ${mode}, ${bots} bots, ${matches}×${minutes} min)`);
    say(
      `  kills/min ${(agg.kills / mins).toFixed(1)}   deaths: weapon ${pct(agg.weapon, agg.deaths)}, own explosive ${pct(agg.self, agg.deaths)}, acid/lava ${pct(agg.hazard + agg.hazardCredited, agg.deaths)} (${agg.hazard} unforced)`,
    );
    say(
      `  died within ${SPAWN_DEATH}s of spawning: ${pct(agg.spawnDeaths, agg.deaths)}   time fighting: ${pct(agg.fightSecs, agg.aliveSecs)}   stuck: ${pct(agg.stuckSecs, agg.aliveSecs)} of alive time`,
    );
    say(
      `  first contact after spawn: median ${(fc[fc.length >> 1] ?? 0).toFixed(1)}s, slowest 10% ${(fc[Math.floor(fc.length * 0.9)] ?? 0).toFixed(1)}s   kill spread top-bottom bot: ${(agg.spread.reduce((a, b) => a + b, 0) / agg.spread.length).toFixed(1)}`,
    );
    say(`  top causes: ${causes}`);
    if (hot) say(`  stuck spots (tile x,y × times): ${hot}`);
    if (agg.fallOut) say(`  at bottom of map: ${agg.fallOut} samples`);
  }
say(`\n(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
process.exit(0);
