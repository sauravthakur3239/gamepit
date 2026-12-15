import { WEAPONS } from './weapons.js';

export const SHOULDER_Y = -8;
export const GUN_SCALE = 1.2; // keep in step with drawGun in public/js/render.js

// Where bullets leave the gun, given body center and aim angle.
export function muzzle(x, y, a, wid) {
  const len = ((WEAPONS[wid]?.len || 16) + 12) * GUN_SCALE;
  return { x: x + Math.cos(a) * len, y: y + SHOULDER_Y + Math.sin(a) * len };
}

export function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
