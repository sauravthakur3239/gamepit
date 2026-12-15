// Shared movement physics. Used by the browser (local player prediction)
// and the server (bots), so both move identically.

export const TILE = 32;
export const PW = 22; // player hitbox width
export const PH = 44; // player hitbox height
export const HEAD = 13; // top N px of the hitbox count as head
export const GRAVITY = 1500;
export const RUN_SPEED = 270;
export const GROUND_ACCEL = 2600;
export const AIR_ACCEL = 1500;
export const JET_ACCEL = 4300;
export const MAX_RISE = 650;
export const JET_SIDE_SPEED = 520; // top sideways speed when jetting along a stick angle
export const JET_DIVE_SPEED = 750; // top downward speed when jetting downward
export const MAX_FALL = 950;
export const FUEL_MAX = 100;
export const FUEL_DRAIN = 26;
export const FUEL_REGEN = 38;
export const MAX_HP = 100;

export function solidAt(map, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return true;
  return map.tiles[ty * map.w + tx] === 1;
}
export function platAt(map, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return false;
  return map.tiles[ty * map.w + tx] === 2;
}
export function solidPx(map, x, y) {
  return solidAt(map, Math.floor(x / TILE), Math.floor(y / TILE));
}

export function newBody(x, y) {
  return { x, y, vx: 0, vy: 0, fuel: FUEL_MAX, onGround: false, jetting: false, groundTime: 0 };
}

// input: { mx: -1..1, jet: bool, down: bool }
export function stepBody(p, input, dt, map) {
  // Directional jetpack (controller stick): input.jx/jy is a unit vector in any direction.
  // The pack steers you toward that direction (it also holds you up against gravity), so
  // up-diagonals climb, sideways dashes fly level and downward pushes dive.
  // Without jx (keyboard, bots, Ⓐ alone) the jetpack pushes straight up as before.
  const dirJet = input.jet && p.fuel > 0 && input.jx !== undefined && input.jy !== undefined;
  if (dirJet) {
    const target = input.jx * JET_SIDE_SPEED;
    const push = JET_ACCEL * Math.abs(input.jx) * dt,
      brake = AIR_ACCEL * dt;
    if (p.vx < target) p.vx = Math.min(target, p.vx + (target > 0 ? push : brake));
    else if (p.vx > target) p.vx = Math.max(target, p.vx - (target < 0 ? push : brake));
  } else {
    const target = input.mx * RUN_SPEED;
    const acc = (p.onGround ? GROUND_ACCEL : AIR_ACCEL) * dt;
    if (p.vx < target) p.vx = Math.min(target, p.vx + acc);
    else if (p.vx > target) p.vx = Math.max(target, p.vx - acc);
  }

  p.jetting = false;
  if (input.jet && p.fuel > 0) {
    if (!dirJet) {
      p.vy -= JET_ACCEL * dt;
      if (p.vy < -MAX_RISE) p.vy = -MAX_RISE;
    } else {
      // target vertical speed along the stick; never brake a faster rise or dive harshly
      const ty = input.jy < 0 ? input.jy * MAX_RISE : input.jy * JET_DIVE_SPEED;
      const acc = (JET_ACCEL - GRAVITY) * dt; // same net climb accel as a straight-up jet
      if (p.vy > ty) p.vy = Math.max(ty, p.vy - acc);
      else if (p.vy < ty) p.vy = Math.min(ty, p.vy + (ty > 0 ? acc : GRAVITY * dt));
    }
    p.fuel = Math.max(0, p.fuel - FUEL_DRAIN * dt);
    p.jetting = true;
  }
  if (!(dirJet && p.jetting)) p.vy += GRAVITY * dt;
  if (p.vy > MAX_FALL) p.vy = MAX_FALL;

  if (p.onGround) p.groundTime += dt;
  else p.groundTime = 0;
  if (!p.jetting && p.groundTime > 0.15) p.fuel = Math.min(FUEL_MAX, p.fuel + FUEL_REGEN * dt);
  else if (!p.jetting) p.fuel = Math.min(FUEL_MAX, p.fuel + FUEL_REGEN * 0.25 * dt);

  // --- X axis
  p.x += p.vx * dt;
  const hw = PW / 2,
    hh = PH / 2;
  let top = Math.floor((p.y - hh) / TILE),
    bot = Math.floor((p.y + hh - 0.01) / TILE);
  if (p.vx > 0) {
    const tx = Math.floor((p.x + hw) / TILE);
    for (let ty = top; ty <= bot; ty++)
      if (solidAt(map, tx, ty)) {
        p.x = tx * TILE - hw;
        p.vx = 0;
        break;
      }
  } else if (p.vx < 0) {
    const tx = Math.floor((p.x - hw) / TILE);
    for (let ty = top; ty <= bot; ty++)
      if (solidAt(map, tx, ty)) {
        p.x = (tx + 1) * TILE + hw;
        p.vx = 0;
        break;
      }
  }

  // --- Y axis
  const prevBottom = p.y + hh;
  p.y += p.vy * dt;
  const left = Math.floor((p.x - hw) / TILE),
    right = Math.floor((p.x + hw - 0.01) / TILE);
  p.onGround = false;
  if (p.vy > 0) {
    const ty = Math.floor((p.y + hh) / TILE);
    for (let tx = left; tx <= right; tx++) {
      const plat = platAt(map, tx, ty) && !input.down && prevBottom <= ty * TILE + 0.5;
      if (solidAt(map, tx, ty) || plat) {
        p.y = ty * TILE - hh;
        p.vy = 0;
        p.onGround = true;
        break;
      }
    }
  } else if (p.vy < 0) {
    const ty = Math.floor((p.y - hh) / TILE);
    for (let tx = left; tx <= right; tx++)
      if (solidAt(map, tx, ty)) {
        p.y = (ty + 1) * TILE + hh;
        p.vy = 0;
        break;
      }
  }
  // Standing still exactly on a surface: probe one px below
  if (!p.onGround && p.vy >= 0) {
    const ty = Math.floor((p.y + hh + 1) / TILE);
    for (let tx = left; tx <= right; tx++) {
      if (solidAt(map, tx, ty) || (platAt(map, tx, ty) && !input.down && Math.abs(p.y + hh - ty * TILE) < 1)) {
        p.onGround = true;
        break;
      }
    }
  }
}

// Slab test: segment (x0,y0)->(x1,y1) vs AABB. Returns entry t in [0,1] or -1.
export function segBox(x0, y0, x1, y1, bx0, by0, bx1, by1) {
  let tmin = 0,
    tmax = 1;
  const dx = x1 - x0,
    dy = y1 - y0;
  if (Math.abs(dx) < 1e-9) {
    if (x0 < bx0 || x0 > bx1) return -1;
  } else {
    let t1 = (bx0 - x0) / dx,
      t2 = (bx1 - x0) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return -1;
  }
  if (Math.abs(dy) < 1e-9) {
    if (y0 < by0 || y0 > by1) return -1;
  } else {
    let t1 = (by0 - y0) / dy,
      t2 = (by1 - y0) / dy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return -1;
  }
  return tmin;
}

// Exact 2D grid DDA traversal through tiles; returns t of first solid hit or -1.
export function segTiles(map, x0, y0, x1, y1) {
  let tx = Math.floor(x0 / TILE),
    ty = Math.floor(y0 / TILE);
  if (solidAt(map, tx, ty)) return 0;
  const ex = Math.floor(x1 / TILE),
    ey = Math.floor(y1 / TILE);
  if (tx === ex && ty === ey) return -1;
  const dx = x1 - x0,
    dy = y1 - y0;
  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const tDeltaX = stepX !== 0 ? Math.abs(TILE / dx) : Infinity;
  const tDeltaY = stepY !== 0 ? Math.abs(TILE / dy) : Infinity;
  let tMaxX = stepX > 0 ? ((tx + 1) * TILE - x0) / dx : stepX < 0 ? (tx * TILE - x0) / dx : Infinity;
  let tMaxY = stepY > 0 ? ((ty + 1) * TILE - y0) / dy : stepY < 0 ? (ty * TILE - y0) / dy : Infinity;
  let t;
  const maxSteps = Math.abs(ex - tx) + Math.abs(ey - ty) + 2;
  for (let i = 0; i < maxSteps; i++) {
    if (tMaxX < tMaxY) {
      t = tMaxX;
      tMaxX += tDeltaX;
      tx += stepX;
    } else {
      t = tMaxY;
      tMaxY += tDeltaY;
      ty += stepY;
    }
    if (t > 1) return -1;
    if (solidAt(map, tx, ty)) return Math.max(0, t - 1e-4);
    if (tx === ex && ty === ey) return -1;
  }
  return -1;
}

export function lineOfSight(map, x0, y0, x1, y1) {
  return segTiles(map, x0, y0, x1, y1) < 0;
}

// Grenade-style bouncing projectile step. Returns true if it bounced.
export function stepBouncer(g, dt, map) {
  g.vy += GRAVITY * 0.8 * dt;
  let bounced = false;
  const nx = g.x + g.vx * dt;
  if (solidPx(map, nx, g.y)) {
    g.vx *= -0.5;
    bounced = true;
  } else g.x = nx;
  const ny = g.y + g.vy * dt;
  if (solidPx(map, g.x, ny)) {
    g.vy *= -0.45;
    g.vx *= 0.8;
    bounced = true;
  } else g.y = ny;
  return bounced;
}

// Tile 3 = hazard (acid/lava). Non-solid, hurts bodies that touch it.
export function hazardAt(map, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return false;
  return map.tiles[ty * map.w + tx] === 3;
}
export function bodyInHazard(map, x, y) {
  const ty = Math.floor((y + PH / 2 - 6) / TILE);
  return (
    hazardAt(map, Math.floor((x - PW / 2 + 2) / TILE), ty) || hazardAt(map, Math.floor((x + PW / 2 - 2) / TILE), ty)
  );
}

// Ricocheting disc: axis-separated move that reflects off walls.
// Returns number of bounces this step.
export function stepDisc(b, dt, map) {
  let n = 0;
  const steps = Math.max(1, Math.ceil((Math.hypot(b.vx, b.vy) * dt) / 10));
  const sdt = dt / steps;
  for (let i = 0; i < steps; i++) {
    const nx = b.x + b.vx * sdt;
    if (solidPx(map, nx, b.y)) {
      b.vx = -b.vx;
      n++;
    } else b.x = nx;
    const ny = b.y + b.vy * sdt;
    if (solidPx(map, b.x, ny)) {
      b.vy = -b.vy;
      n++;
    } else b.y = ny;
  }
  return n;
}
