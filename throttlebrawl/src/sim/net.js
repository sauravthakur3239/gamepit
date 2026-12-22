// Online protocol shared by the race server and the browser: racer state packed into short number arrays.
//
// client -> server   hi {name, bike, sid}   cfg {track, level} (host)   start (host)   bike {bike}
//                    s {d: own state}   atk {side, kick, charge}   ping {c}
// server -> client   room {...lobby}   go {track, level, roster, startAt}   snap {now, r: [...]}
//                    ev {e: [...]}   res {rows, track, level}   pong {c, now}   full {}   old {}
//                    afk {idle}: taken out for sitting out a race, or because the lobby went unused
import { WEAPONS, PUNCH, KICK } from './data.js';

export const PROTO = 1;
export const MAX_HUMANS = 8;
export const STATES = ['ride', 'fly', 'slide', 'lie', 'run', 'mount', 'wreck', 'busted', 'gone'];
export const WEAPON_LIST = [null, 'club', 'chain', 'pipe', 'baton', 'crowbar'];
const ATK = [null, 'punch', 'kick', 'swing'];
const COP = ['wait', 'chase', 'gone'];

const STATE_IDX = Object.fromEntries(STATES.map((s, i) => [s, i]));
const WEAPON_IDX = Object.fromEntries(WEAPON_LIST.map((w, i) => [w, i]));
const ATK_IDX = Object.fromEntries(ATK.map((a, i) => [a, i]));
const COP_IDX = Object.fromEntries(COP.map((c, i) => [c, i]));

const r2 = (v) => Math.round(v * 100) / 100;

// motion and on-foot state, which the rider's own machine owns
export function packMotion(r) {
  return [
    r2(r.z),
    r2(r.x),
    r2(r.v),
    r2(r.vx),
    r2(r.yb),
    r2(r.lean),
    STATE_IDX[r.state] ?? 0,
    r2(r.rz),
    r2(r.rx),
    r2(r.ry),
    r2(r.rrot),
    r2(r.bz),
    r2(r.bx),
    r2(r.bfall),
    r.bside,
    Math.floor(r.dmg), // rounding up would scrap a bike that is still riding
    (r.air ? 1 : 0) |
      (r.finished ? 2 : 0) |
      (r.nitroT > 0 ? 4 : 0) |
      (r.blockT > 0 ? 8 : 0) |
      (r.ctl && r.ctl.brake > 0.1 ? 16 : 0),
    r2(r.rvz || 0),
    r2(r.rvx || 0),
    r2(r.runDir || 0),
    r2(r.vy),
    r2(r.bv || 0),
    r2(r.bvx || 0),
    r2(r.wheelie || 0),
    r2(r.steerAngle || 0),
    r2(r.skid || 0),
    r2(r.charge || 0),
    r2(r.rev || 0),
  ];
}
export function unpackMotion(r, d) {
  [r.z, r.x, r.v, r.vx, r.yb, r.lean] = d;
  r.state = STATES[d[6]] || 'ride';
  [r.rz, r.rx, r.ry, r.rrot, r.bz, r.bx, r.bfall, r.bside, r.dmg] = d.slice(7, 16);
  const flags = d[16] | 0;
  r.air = !!(flags & 1);
  r.nitroT = flags & 4 ? 0.2 : 0;
  r.blockT = flags & 8 ? 0.15 : 0;
  if (r.ctl) r.ctl.brake = flags & 16 ? 1 : 0;
  r.rvz = d[17];
  r.rvx = d[18];
  r.runDir = d[19];
  r.vy = d[20] || 0;
  if (d.length > 21) {
    r.bv = d[21] || 0;
    r.bvx = d[22] || 0;
    r.wheelie = d[23] || 0;
    r.steerAngle = d[24] || 0;
    r.skid = d[25] || 0;
    r.charge = d[26] || 0;
    r.rev = d[27] || 0;
  }
  return !!(flags & 2);
}

// a snapshot row: motion plus what the server owns (health, weapon, attack in progress, police mode, finish)
export function packRacer(r) {
  const a = r.atk;
  return [
    r.id,
    packMotion(r),
    Math.round(r.health),
    WEAPON_IDX[r.weapon] ?? 0,
    a ? (ATK_IDX[a.kind] ?? 0) : 0,
    a ? a.side : 0,
    a ? r2(a.t) : 0,
    r.cop ? (COP_IDX[r.cop.mode] ?? 0) : 0,
    r.finished ? r2(r.finishTime) : 0,
    r.out ? 1 : 0,
    r.place,
  ];
}
export function unpackServerOwned(r, row) {
  const [, , health, wi, atk, side, at, cop, fin, out, place] = row;
  r.health = health;
  r.weapon = WEAPON_LIST[wi] || null;
  if (atk) {
    const kind = ATK[atk];
    const time = kind === 'kick' ? KICK.time : kind === 'swing' ? (WEAPONS[r.weapon]?.time ?? 0.56) : PUNCH.time;
    const hitAt = time * (kind === 'kick' ? 0.4 : kind === 'swing' ? 0.5 : 0.42);
    if (!r.atk || r.atk.kind !== kind || Math.abs(r.atk.t - at) > 0.15) {
      r.atk = { kind, side, t: at, time, at: hitAt, done: at >= hitAt };
    } else if (at >= hitAt) {
      r.atk.done = true;
    }
  } else if (r.atk && r.remote) r.atk = null;
  if (r.cop) r.cop.mode = COP[cop] || 'wait';
  if (fin) {
    r.finished = true;
    r.finishTime = fin;
  }
  r.out = !!out;
  r.place = place;
}

export function cleanName(s) {
  return (
    String(s || '')
      .replace(/[^\p{L}\p{N} _.-]/gu, '')
      .trim()
      .slice(0, 16) || 'Rider'
  );
}
export function roomCode(s) {
  const c = String(s || '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 4);
  return c.length === 4 ? c : null;
}
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export function newCode(rnd = Math.random) {
  let c = '';
  for (let i = 0; i < 4; i++) c += LETTERS[Math.floor(rnd() * LETTERS.length)];
  return c;
}
