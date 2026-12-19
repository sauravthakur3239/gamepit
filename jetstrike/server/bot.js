// Bot AI. Produces the same input shape a human client would.
import { WEAPONS } from '../shared/weapons.js';
import { lineOfSight, segTiles, solidPx, platAt, hazardAt, TILE, PH } from '../shared/physics.js';
import { angleDiff } from '../shared/weapons-util.js';
import { nextWaypoint, landingWaypoint } from './nav.js';

const PREF_DIST = {
  shotgun: 140,
  flamer: 120,
  sniper: 800,
  rail: 700,
  rocket: 450,
  pistol: 330,
  smg: 260,
  rifle: 400,
  minigun: 300,
  burst: 420,
  dmr: 650,
  lobber: 360,
  plasma: 330,
  ripper: 300,
};
const SKILL = { easy: [0.2, 0.4], normal: [0.5, 0.7], hard: [0.82, 0.97] };

export class BotBrain {
  constructor(p, room) {
    this.p = p;
    this.room = room;
    const [lo, hi] = SKILL[room.difficulty] || SKILL.normal;
    this.skill = lo + Math.random() * (hi - lo);
    this.reset();
  }
  reset() {
    this.target = null;
    this.retargetIn = 0;
    this.goal = null;
    this.goalIsHp = false;
    this.hpScan = false;
    this.goalIn = 0;
    this.aim = this.p.aim || 0;
    this.aimErr = 0.5;
    this.seeT = 0;
    this.stuckT = 0;
    this.lastX = this.p.x;
    this.lastY = this.p.y;
    this.escapeT = 0;
    this.jetLock = false;
    this.strafe = Math.random() < 0.5 ? -1 : 1;
    this.strafeT = 0;
    this.burstT = 0;
    this.losT = 0;
    this.sees = false;
  }
  onHurt(attacker) {
    if (
      attacker &&
      attacker !== this.p &&
      this.room.isEnemy(this.p, attacker) &&
      (!this.target || Math.random() < 0.6)
    ) {
      this.target = attacker;
      this.retargetIn = 1.2;
      this.losT = 0;
    }
  }

  pickTarget() {
    let best = null,
      bd = 1e9;
    for (const o of this.room.players.values()) {
      if (!o.alive || !this.room.isEnemy(this.p, o)) continue;
      let d = Math.hypot(o.x - this.p.x, o.y - this.p.y);
      if (!lineOfSight(this.room.map, this.p.x, this.p.y - 8, o.x, o.y - 8)) d += 700;
      if (this.room.now < o.protUntil) d += 400;
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }

  randomGoal() {
    const pts = [...this.room.map.spawns, ...this.room.pickups.filter((p) => p.active)];
    const g = pts[Math.floor(Math.random() * pts.length)];
    return g ? { x: g.x, y: g.y } : null;
  }

  // tiles from the feet down to acid/lava in this column (-1: none within depth, or ground first)
  hazardBelow(depth, dx = 0) {
    const map = this.room.map,
      tx = Math.floor((this.p.x + dx) / TILE);
    const ty0 = Math.floor((this.p.y + PH / 2) / TILE);
    for (let ty = ty0; ty < ty0 + depth; ty++) {
      if (hazardAt(map, tx, ty)) return ty - ty0;
      if (solidPx(map, this.p.x + dx, ty * TILE + 2) || platAt(map, tx, ty)) return -1;
    }
    return -1;
  }

  think(dt) {
    const p = this.p,
      room = this.room,
      map = room.map;
    const inp = {
      mx: 0,
      jet: false,
      down: false,
      aim: this.aim,
      fire: false,
      grenade: false,
      melee: false,
      pickup: false,
    };
    const slot = p.slots[p.cur];
    const wid = slot ? slot.id : 'pistol';
    const w = WEAPONS[wid];

    this.retargetIn -= dt;
    if (this.retargetIn <= 0 || (this.target && (!this.target.alive || !room.players.has(this.target.id)))) {
      const prevT = this.target;
      this.target = this.pickTarget();
      this.retargetIn = 0.4 + Math.random() * 0.3;
      if (this.target !== prevT) this.losT = 0;
    }
    const t = this.target && this.target.alive ? this.target : null;
    // line of sight is the expensive bit: refresh it ~10x per second
    this.losT -= dt;
    if (this.losT <= 0) {
      this.losT = 0.1;
      this.sees = !!t && lineOfSight(map, p.x, p.y - 8, t.x, t.y - 8);
    }
    const sees = t && this.sees;
    const dist = t ? Math.hypot(t.x - p.x, t.y - p.y) : 1e9;

    const lowHp = p.hp < 40;
    const wantPickup = !p.slots[0] || p.cur === 1 || lowHp;
    const needGoal = !this.goal || this.goalIn <= 0 || (lowHp && !this.goalIsHp && !this.hpScan);
    if (wantPickup && needGoal) {
      this.hpScan = lowHp;
      let best = null,
        bd = 900;
      for (const pk of room.pickups) {
        if (!pk.active || (pk.type === 'hp' && !lowHp)) continue;
        const d = Math.hypot(pk.x - p.x, pk.y - p.y);
        if (d < bd) {
          bd = d;
          best = pk;
        }
      }
      if (best) {
        this.goal = { x: best.x, y: best.y };
        this.goalIsHp = best.type === 'hp';
        this.goalIn = 4;
      }
    } else if (!lowHp) this.hpScan = false;

    // opportunistically grab a nearby gun to mix things up
    if (!wantPickup && Math.random() < 0.01) {
      for (const pk of room.pickups) {
        if (pk.active && pk.type === 'wpn' && pk.weapon !== wid && Math.hypot(pk.x - p.x, pk.y - p.y) < 160) {
          this.goal = { x: pk.x, y: pk.y };
          this.goalIsHp = false;
          this.goalIn = 2.5;
          this.grab = true;
          break;
        }
      }
    }
    let gx,
      gy,
      pathing = false;
    if (t && sees && dist < Math.min(w.range * 1.1, 1500)) {
      this.seeT += dt;
      const pref = PREF_DIST[wid] || 350;
      const dx = t.x - p.x;
      this.strafeT -= dt;
      if (this.strafeT <= 0) {
        this.strafe = -this.strafe;
        this.strafeT = 0.5 + Math.random() * 1.2;
      }
      if (Math.abs(dx) > pref + 90) inp.mx = Math.sign(dx);
      else if (Math.abs(dx) < pref - 90) inp.mx = -Math.sign(dx);
      else inp.mx = this.strafe * (0.5 + this.skill * 0.4);
      gx = p.x + inp.mx * 100;
      gy = t.y - 20;
      if (lowHp && this.goalIsHp && this.goal && Math.hypot(this.goal.x - p.x, this.goal.y - p.y) < 350) {
        gx = this.goal.x;
        gy = this.goal.y;
        inp.mx = Math.abs(gx - p.x) > 16 ? Math.sign(gx - p.x) : 0;
      }
      const spd = w.speed || 99999;
      const lead = w.kind === 'rail' ? 0 : (dist / Math.max(700, spd)) * this.skill;
      const want = Math.atan2(t.y + t.vy * lead - 6 - (p.y - 8), t.x + t.vx * lead - p.x);
      const floor = 0.025 + (1 - this.skill) * 0.16;
      this.aimErr = Math.max(floor, this.aimErr - dt * 0.45 * this.skill);
      const err = Math.sin(room.now * 3.1 + p.id) * this.aimErr;
      this.aim += angleDiff(want + err, this.aim) * Math.min(1, dt * (4 + this.skill * 10));
      this.aim = Math.atan2(Math.sin(this.aim), Math.cos(this.aim)); // keep within ±π
      inp.aim = this.aim;
      const react = 0.75 - this.skill * 0.55;
      const unsafeExplosive =
        (w.kind === 'rocket' || w.kind === 'lobber') &&
        (dist < (w.radius || 110) * 1.15 ||
          segTiles(
            map,
            p.x,
            p.y - 8,
            p.x + Math.cos(this.aim) * (w.radius || 110) * 0.9,
            p.y - 8 + Math.sin(this.aim) * (w.radius || 110) * 0.9,
          ) >= 0);
      if (this.seeT > react && Math.abs(angleDiff(want, this.aim)) < 0.35 && !unsafeExplosive) {
        if (w.auto) {
          this.burstT -= dt;
          if (this.burstT > -0.35) inp.fire = true;
          else if (this.burstT < -0.6 - (1 - this.skill) * 0.6) this.burstT = 0.4 + Math.random() * 0.8;
        } else inp.fire = Math.random() < 0.15 + this.skill * 0.2 || (w.burst && p.burstN > 0 && p.burstN < w.burst);
      }
      if (dist < 60 && (unsafeExplosive || Math.random() < 0.08)) inp.melee = true;
      if (
        p.nades.frag + p.nades.sticky + p.nades.emp > 0 &&
        dist > 180 &&
        dist < 520 &&
        Math.random() < 0.004 * this.skill
      ) {
        const throwA = this.aim - 0.25 * Math.sign(Math.cos(this.aim));
        if (segTiles(map, p.x, p.y - 10, p.x + Math.cos(throwA) * 140, p.y - 10 + Math.sin(throwA) * 140) < 0)
          inp.grenade = true;
      }
    } else {
      this.seeT = 0;
      this.aimErr = Math.min(0.5, this.aimErr + dt * 0.5);
      this.goalIn -= dt;
      if (!this.goal || this.goalIn <= 0 || Math.hypot(this.goal.x - p.x, this.goal.y - p.y) < 40) {
        this.goal = t && Math.random() < 0.75 ? { x: t.x, y: t.y } : this.randomGoal();
        this.goalIsHp = false;
        this.goalIn = 3 + Math.random() * 3;
      }
      gx = this.goal ? this.goal.x : p.x;
      gy = this.goal ? this.goal.y : p.y;
      // follow the route (around walls, out of rooms, under overhangs) instead of a straight line
      const wp = this.goal && nextWaypoint(map, p.x, p.y, gx, gy);
      if (wp) {
        gx = wp.x;
        gy = wp.y;
        pathing = true;
      }
      if (Math.abs(gx - p.x) > (pathing ? 6 : 24)) inp.mx = Math.sign(gx - p.x);
      const want = t ? Math.atan2(t.y - p.y, t.x - p.x) : inp.mx < 0 ? Math.PI : 0;
      this.aim += angleDiff(want, this.aim) * Math.min(1, dt * 5);
      this.aim = Math.atan2(Math.sin(this.aim), Math.cos(this.aim)); // keep within ±π
      inp.aim = this.aim;
    }

    // navigation
    const dir = inp.mx || Math.sign(gx - p.x) || 1;
    const wallAhead =
      solidPx(map, p.x + dir * 22, p.y) ||
      solidPx(map, p.x + dir * 22, p.y + PH / 2 - 4) ||
      solidPx(map, p.x + dir * 22, p.y - PH / 2 + 4);
    let wantJet = gy < p.y - (pathing ? 14 : 50) || wallAhead;
    if (!p.onGround && p.vy > 350 && gy < p.y + 80) wantJet = true;
    if (pathing && !p.onGround && p.vy > 120 && gy <= p.y + 8) wantJet = true; // hold height across gaps
    if (gy > p.y + (pathing ? 30 : 60) && p.onGround) {
      const ty = Math.floor((p.y + PH / 2 + 2) / TILE);
      if (platAt(map, Math.floor(p.x / TILE), ty)) inp.down = true;
    }
    // don't walk off a ledge into acid
    const hz0 = this.hazardBelow(8, 0),
      hz1 = this.hazardBelow(8, dir * 24);
    const danger = hz0 >= 0 || hz1 >= 0;
    // Over acid and under half a tank: stop whatever we were doing and fly to the nearest place to
    // land while there is still fuel to climb. (Waiting until empty used to leave bots hovering on
    // fumes forever in pits with no floor; one that does run dry now falls instead.)
    let landingMode = false;
    if (danger) {
      wantJet = true;
      inp.down = false;
      if (!p.onGround && p.fuel < 45) {
        landingMode = true;
        const nearAcid = Math.min(hz0 >= 0 ? hz0 : 99, hz1 >= 0 ? hz1 : 99) <= 1;
        const land = landingWaypoint(map, p.x, p.y);
        if (land) {
          inp.mx = Math.abs(land.x - p.x) > 6 ? Math.sign(land.x - p.x) : 0;
          wantJet = land.y < p.y - 14 || (p.vy > 150 && land.y <= p.y + 8) || nearAcid;
        } else inp.mx = Math.sign(map.pw / 2 - p.x) || 1;
      }
    }
    this.stuckT += dt;
    if (this.stuckT > 1.2) {
      if (Math.abs(p.x - this.lastX) < 24 && Math.abs(p.y - this.lastY) < 24 && inp.mx !== 0) {
        this.escapeT = 1.0;
        this.strafe = -this.strafe;
        this.goal = this.randomGoal();
        this.goalIsHp = false;
        this.goalIn = 3;
      }
      this.lastX = p.x;
      this.lastY = p.y;
      this.stuckT = 0;
    }
    if (this.escapeT > 0) {
      this.escapeT -= dt;
      wantJet = true;
      if (Math.random() < 0.5) inp.mx = this.strafe;
    }
    if (p.fuel < 8) this.jetLock = true;
    if (this.jetLock && (p.fuel > 45 || (p.onGround && p.fuel > 25))) this.jetLock = false;
    inp.jet = landingMode ? wantJet && p.fuel > 3 : (wantJet && !this.jetLock) || (danger && p.fuel > 0);
    if (t && sees && !inp.jet && p.fuel > 60 && Math.sin(room.now * 1.7 + p.id * 2) > 0.7) inp.jet = true;

    if ((wantPickup || this.grab) && this.goal && Math.hypot(this.goal.x - p.x, this.goal.y - p.y) < 50) {
      inp.pickup = true;
      this.grab = false;
    }
    return inp;
  }
}
