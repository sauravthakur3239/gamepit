// Traces a bullet's whole path when it is fired: straight lines that bounce off metal (and robot shields),
// pass through robots and glass (so one bullet can do several things), stop on barrels and anything else.
import * as THREE from 'three';

const ray = new THREE.Raycaster();
const nrm = new THREE.Matrix3();

export const MAX_BOUNCES = 3;
const MAX_RANGE = 420;

function surfaceNormal(hit) {
  const n = hit.face.normal.clone();
  nrm.getNormalMatrix(hit.object.matrixWorld);
  return n.applyMatrix3(nrm).normalize();
}

// Returns { points: [Vector3...], events: [{ s, type, point, normal, robot, part }], length }
// `s` is the distance along the path where the event happens.
export function tracePath(origin, direction, colliders, robots, maxBounces = MAX_BOUNCES) {
  const targets = colliders.slice();
  for (const r of robots) {
    if (!r.alive) continue;
    r.group.updateMatrixWorld(true);
    targets.push(...r.hitboxes);
    if (r.shield) targets.push(r.shield);
  }

  const points = [origin.clone()];
  const events = [];
  const hitRobots = new Set();
  const passed = new Set(); // glass panes already gone through
  let pos = origin.clone();
  let dir = direction.clone().normalize();
  let s = 0;
  let bounces = 0;
  let remaining = MAX_RANGE;

  for (let guard = 0; guard < 20; guard++) {
    ray.set(pos, dir);
    ray.far = remaining;
    const hits = ray.intersectObjects(targets, false);
    let hit = null;
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const r = h.object.userData.robot;
      if (r && (hitRobots.has(r) || !r.alive)) continue;
      if (passed.has(h.object) || h.object.userData.broken) continue;
      if (h.distance < 1e-4) continue;
      // If the ray grazes the tiny chin/neck overlap between bodyBox and headBox, award the headshot.
      if (r && h.object.userData.part === 'body') {
        for (let j = i + 1; j < hits.length; j++) {
          const h2 = hits[j];
          if (h2.distance - h.distance > 0.15) break;
          if (h2.object.userData.robot === r && h2.object.userData.part === 'head') {
            hit = h2;
            break;
          }
        }
        if (hit) break;
      }
      hit = h;
      break;
    }
    if (!hit) {
      const end = pos.clone().addScaledVector(dir, remaining);
      s += remaining;
      points.push(end);
      events.push({ s, type: 'end', point: end });
      break;
    }
    s += hit.distance;
    remaining -= hit.distance;
    const robot = hit.object.userData.robot;
    if (robot) {
      hitRobots.add(robot);
      events.push({
        s,
        type: 'robot',
        point: hit.point.clone(),
        robot,
        part: hit.object.userData.part,
        dir: dir.clone(),
        bounces,
      });
      // keep flying straight through
      pos = hit.point.clone().addScaledVector(dir, 0.01);
      continue;
    }
    const mat = hit.object.userData.mat;
    if (mat === 'glass') {
      passed.add(hit.object);
      events.push({ s, type: 'glass', point: hit.point.clone(), mesh: hit.object, dir: dir.clone() });
      pos = hit.point.clone().addScaledVector(dir, 0.01);
      continue;
    }
    if (mat === 'barrel') {
      points.push(hit.point.clone());
      events.push({
        s,
        type: 'barrel',
        point: hit.point.clone(),
        barrel: hit.object.userData.barrel,
        dir: dir.clone(),
        bounces,
      });
      break;
    }
    const normal = surfaceNormal(hit);
    if (normal.dot(dir) > 0) normal.negate();
    points.push(hit.point.clone());
    if (mat === 'metal' && bounces < maxBounces) {
      bounces++;
      events.push({ s, type: 'bounce', point: hit.point.clone(), normal, dir: dir.clone(), object: hit.object });
      dir = dir.clone().reflect(normal).normalize();
      pos = hit.point.clone().addScaledVector(normal, 0.005);
      continue;
    }
    events.push({
      s,
      type: 'stop',
      point: hit.point.clone(),
      normal,
      dir: dir.clone(),
      metal: mat === 'metal',
      object: hit.object,
    });
    break;
  }
  return { points, events, length: s };
}

// Position and direction at distance `s` along a traced path.
export function pointAt(path, s, outPos, outDir) {
  const pts = path.points;
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const seg = pts[i].distanceTo(pts[i + 1]);
    if (s <= acc + seg || i === pts.length - 2) {
      const t = seg > 0 ? Math.min(1, Math.max(0, (s - acc) / seg)) : 1;
      outPos.lerpVectors(pts[i], pts[i + 1], t);
      if (outDir) outDir.subVectors(pts[i + 1], pts[i]).normalize();
      return i;
    }
    acc += seg;
  }
  outPos.copy(pts[pts.length - 1]);
  return pts.length - 2;
}
