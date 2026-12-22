// GPS minimap (rotates with the truck) and the full map screen.
import { TAU } from './util.js';

const ROAD_COL = { highway: '#d9dde3', local: '#b9bec6', spur: '#9aa0a8' };

export class MapView {
  constructor(net) {
    this.net = net;
    // simplified polylines for drawing
    this.lines = net.edges.map((e) => {
      const pts = [];
      for (let i = 0; i < e.n; i += 4) pts.push(e.x[i], e.z[i]);
      pts.push(e.x[e.n - 1], e.z[e.n - 1]);
      let minX = Infinity,
        maxX = -Infinity,
        minZ = Infinity,
        maxZ = -Infinity;
      for (let i = 0; i < pts.length; i += 2) {
        minX = Math.min(minX, pts[i]);
        maxX = Math.max(maxX, pts[i]);
        minZ = Math.min(minZ, pts[i + 1]);
        maxZ = Math.max(maxZ, pts[i + 1]);
      }
      return { e, pts, minX, maxX, minZ, maxZ };
    });
  }

  // transform: world → canvas with centre (cx, cz), scale px/m, rotation rot (radians)
  drawNetwork(ctx, cx, cz, scale, rot, w, h, route, widthMul = 1) {
    const cos = Math.cos(rot),
      sin = Math.sin(rot);
    const T = (x, z) => {
      const dx = (x - cx) * scale,
        dz = (z - cz) * scale;
      return [w / 2 + dx * cos - dz * sin, h / 2 + dx * sin + dz * cos];
    };
    const view = Math.hypot(w, h) / 2 / scale + 50;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const pass of [0, 1]) {
      for (const L of this.lines) {
        if (L.maxX < cx - view || L.minX > cx + view || L.maxZ < cz - view || L.minZ > cz + view) continue;
        const e = L.e;
        const wpx = Math.max(pass ? 1.6 : 3, e.halfW * 2 * scale * (pass ? 0.55 : 1)) * widthMul;
        ctx.strokeStyle = pass ? ROAD_COL[e.kind] : 'rgba(10,14,20,0.75)';
        ctx.lineWidth = wpx + (pass ? 0 : 2.5);
        ctx.beginPath();
        for (let i = 0; i < L.pts.length; i += 2) {
          const [x, y] = T(L.pts[i], L.pts[i + 1]);
          if (i) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
    }
    // roundabouts & yards
    for (const n of this.net.nodes) {
      const [x, y] = T(n.kind === 'yard' ? n.cx : n.x, n.kind === 'yard' ? n.cz : n.z);
      if (x < -40 || y < -40 || x > w + 40 || y > h + 40) continue;
      if (n.kind === 'ring') {
        ctx.fillStyle = '#d9dde3';
        ctx.beginPath();
        ctx.arc(x, y, Math.max(3, n.R * scale) * widthMul, 0, TAU);
        ctx.fill();
      } else {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.atan2(n.uz, n.ux) + rot);
        ctx.fillStyle = '#8f96a0';
        ctx.fillRect(-n.hd * scale, -n.hw * scale, n.hd * 2 * scale, n.hw * 2 * scale);
        ctx.restore();
      }
    }
    // route
    if (route && route.line && route.line.length > 3) {
      ctx.strokeStyle = '#ffb02e';
      ctx.lineWidth = Math.max(3, 6 * scale * 1.2) * widthMul;
      ctx.beginPath();
      for (let i = 0; i < route.line.length; i += 2) {
        const [x, y] = T(route.line[i], route.line[i + 1]);
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    return T;
  }

  drawMini(ctx, truck, route, traffic, cameras, dest, w, h) {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w / 2, 0, TAU);
    ctx.clip();
    ctx.fillStyle = '#2a3a2a';
    ctx.fillRect(0, 0, w, h);
    const speed = Math.abs(truck.v);
    const scale = 0.42 - Math.min(0.18, speed * 0.007);
    // heading up: rotate so the truck's forward points to the top of the canvas
    const rot = Math.PI + truck.heading;
    // put the truck a bit below centre
    const fx = Math.sin(truck.heading),
      fz = Math.cos(truck.heading);
    const cx = truck.x + (fx * (h * 0.18)) / scale,
      cz = truck.z + (fz * (h * 0.18)) / scale;
    const T = this.drawNetwork(ctx, cx, cz, scale, rot, w, h, route);
    // traffic
    ctx.fillStyle = '#ff6a5a';
    for (const c of traffic.cars) {
      const [x, y] = T(c.x, c.z);
      if (x > 0 && y > 0 && x < w && y < h) ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    for (const cam of cameras) {
      const [x, y] = T(cam.x, cam.z);
      if (x > 0 && y > 0 && x < w && y < h) {
        ctx.fillStyle = '#ffd23f';
        ctx.strokeStyle = '#181408';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.rect(x - 5.5, y - 4, 11, 8);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#181408';
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, TAU);
        ctx.fill();
      }
    }
    if (dest && dest.bayX != null) {
      const [bx, by] = T(dest.bayX, dest.bayZ);
      if (bx > 0 && by > 0 && bx < w && by < h) {
        ctx.fillStyle = '#5fbf3f';
        ctx.strokeStyle = '#0d2608';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(bx, by, 5, 0, TAU);
        ctx.fill();
        ctx.stroke();
      }
    }
    if (dest) {
      const [x, y] = T(dest.x, dest.z);
      const r = Math.hypot(x - w / 2, y - h / 2),
        max = w / 2 - 10;
      const k = r > max ? max / r : 1;
      flag(ctx, w / 2 + (x - w / 2) * k, h / 2 + (y - h / 2) * k);
    }
    // truck arrow
    const [tx, ty] = T(truck.x, truck.z);
    ctx.translate(tx, ty);
    ctx.fillStyle = '#4fd1ff';
    ctx.strokeStyle = '#06121c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(8, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-8, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    // compass N
    const nAng = rot; // north (−z) direction on canvas
    const nx = w / 2 + Math.sin(nAng) * (w / 2 - 12),
      ny = h / 2 - Math.cos(nAng) * (h / 2 - 12);
    ctx.fillStyle = '#0d141c';
    ctx.beginPath();
    ctx.arc(nx, ny, 9, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny + 1);
  }

  // `w`, `h` and `view.scale` are in CSS pixels; the caller scales the context for sharp screens
  drawFull(ctx, w, h, view, truck, route, dest) {
    ctx.fillStyle = '#25331f';
    ctx.fillRect(0, 0, w, h);
    const T = this.drawNetwork(ctx, view.x, view.z, view.scale, 0, w, h, route, 1.4);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const small = view.scale < 0.1; // zoomed right out: only the towns, so the names don't run together
    for (const n of this.net.nodes) {
      if (n.kind !== 'ring' || (small && !n.city)) continue;
      const [x, y] = T(n.x, n.z);
      ctx.font = n.city ? '700 15px Barlow, sans-serif' : '600 12px Barlow, sans-serif';
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.strokeText(n.name, x, y - 18);
      ctx.fillStyle = n.city ? '#fff' : '#c8d0d8';
      ctx.fillText(n.name, x, y - 18);
      if (n.city && !small) {
        ctx.font = '600 12px Barlow, sans-serif';
        ctx.strokeText(n.company, x, y + 20);
        ctx.fillStyle = '#ffcf7a';
        ctx.fillText(n.company, x, y + 20);
      }
    }
    if (dest) flag(ctx, ...T(dest.x, dest.z));
    const [tx, ty] = T(truck.x, truck.z);
    ctx.save();
    ctx.translate(tx, ty);
    ctx.rotate(Math.PI - truck.heading);
    ctx.fillStyle = '#4fd1ff';
    ctx.strokeStyle = '#06121c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -13);
    ctx.lineTo(9, 10);
    ctx.lineTo(0, 5);
    ctx.lineTo(-9, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function flag(ctx, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#ffb02e';
  ctx.strokeStyle = '#1a1206';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 9, 0, TAU);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#1a1206';
  ctx.fillRect(-1, -5, 2, 10);
  ctx.beginPath();
  ctx.moveTo(1, -5);
  ctx.lineTo(6, -2.5);
  ctx.lineTo(1, 0);
  ctx.fill();
  ctx.restore();
}
