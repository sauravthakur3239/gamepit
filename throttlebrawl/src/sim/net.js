// Online protocol shared by the race server and the browser: racer state packed into short number arrays.
//
// client -> server   hi {name, bike, helmet}   cfg {track, level} (host)   start (host)   bike {bike}
//                    s {d: own state}   atk {side, kick}   ping {c}
// server -> client   room {...lobby}   go {track, level, roster, startAt}   snap {now, r: [...]}
//                    ev {e: [...]}   res {rows, track, level}   pong {c, now}   full {}
export const PROTO = 1;
export const MAX_HUMANS = 8;
export const STATES = ['ride', 'fly', 'slide', 'lie', 'run', 'mount', 'wreck', 'busted', 'gone'];
export const WEAPON_LIST = [null, 'club', 'chain', 'pipe', 'baton'];
const ATK = [null, 'punch', 'kick', 'swing'];
const COP = ['wait', 'chase', 'gone'];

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
    STATES.indexOf(r.state),
    r2(r.rz),
    r2(r.rx),
    r2(r.ry),
    r2(r.rrot),
    r2(r.bz),
    r2(r.bx),
    r2(r.bfall),
    r.bside,
    Math.round(r.dmg),
    (r.air ? 1 : 0) | (r.finished ? 2 : 0) | (r.nitroT > 0 ? 4 : 0),
    r2(r.rvz || 0),
    r2(r.rvx || 0),
    r2(r.runDir || 0),
    r2(r.vy),
  ];
}
export function unpackMotion(r, d) {
  [r.z, r.x, r.v, r.vx, r.yb, r.lean] = d;
  r.state = STATES[d[6]] || 'ride';
  [r.rz, r.rx, r.ry, r.rrot, r.bz, r.bx, r.bfall, r.bside, r.dmg] = d.slice(7, 16);
  r.air = !!(d[16] & 1);
  r.nitroT = d[16] & 4 ? 0.2 : 0;
  r.rvz = d[17];
  r.rvx = d[18];
  r.runDir = d[19];
  r.vy = d[20] || 0;
  return !!(d[16] & 2);
}

// a snapshot row: motion plus what the server owns (health, weapon, attack in progress, police mode, finish)
export function packRacer(r) {
  const a = r.atk;
  return [
    r.id,
    packMotion(r),
    Math.round(r.health),
    WEAPON_LIST.indexOf(r.weapon),
    a ? ATK.indexOf(a.kind) : 0,
    a ? a.side : 0,
    a ? r2(a.t) : 0,
    r.cop ? COP.indexOf(r.cop.mode) : 0,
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
    const time = kind === 'kick' ? 0.5 : kind === 'swing' ? 0.56 : 0.4;
    if (!r.atk || r.atk.kind !== kind || Math.abs(r.atk.t - at) > 0.15)
      r.atk = { kind, side, t: at, time, at: time, done: true };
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
