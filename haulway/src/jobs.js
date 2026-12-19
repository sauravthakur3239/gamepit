// Freight: what can be hauled, the job offers at each yard, and what a delivery pays.
import { mulberry32 } from './util.js';

// trailer: box | reefer | tanker | flatbed | container. model = flatbed load shape.
export const CARGO = {
  containers: { name: 'Shipping container', trailer: 'container', w: [10, 24], rate: 1.0 },
  machinery: {
    name: 'Construction machinery',
    trailer: 'flatbed',
    model: 'machine',
    color: '#e0a21b',
    w: [16, 26],
    rate: 1.35,
    heavy: true,
    level: 3,
  },
  electronics: { name: 'Electronics', trailer: 'box', w: [5, 12], rate: 1.45, fragile: true, level: 2 },
  tyres: { name: 'Tyres', trailer: 'box', w: [6, 12], rate: 1.0 },
  lumber: { name: 'Sawn lumber', trailer: 'flatbed', model: 'lumber', color: '#c79a5b', w: [14, 22], rate: 1.05 },
  furniture: { name: 'Furniture', trailer: 'box', w: [6, 13], rate: 1.15, fragile: true, level: 2 },
  logs: { name: 'Logs', trailer: 'flatbed', model: 'logs', color: '#7a5634', w: [18, 25], rate: 1.1, heavy: true },
  paper: { name: 'Paper rolls', trailer: 'box', w: [12, 20], rate: 1.0 },
  coils: {
    name: 'Steel coils',
    trailer: 'flatbed',
    model: 'coils',
    color: '#a9b1ba',
    w: [20, 26],
    rate: 1.3,
    heavy: true,
    level: 3,
  },
  pipes: { name: 'Steel pipes', trailer: 'flatbed', model: 'pipes', color: '#8f989f', w: [12, 20], rate: 1.15 },
  groceries: { name: 'Groceries', trailer: 'box', w: [8, 16], rate: 1.05 },
  medical: { name: 'Medical supplies', trailer: 'reefer', w: [4, 9], rate: 1.6, fragile: true, urgent: true, level: 4 },
  stone: {
    name: 'Granite blocks',
    trailer: 'flatbed',
    model: 'stone',
    color: '#9b9690',
    w: [20, 26],
    rate: 1.2,
    heavy: true,
    level: 2,
  },
  cement: { name: 'Cement', trailer: 'tanker', tank: '#c9c9c2', w: [18, 24], rate: 1.15 },
  gravel: { name: 'Gravel', trailer: 'container', w: [18, 25], rate: 0.95 },
  produce: { name: 'Fresh produce', trailer: 'reefer', w: [8, 16], rate: 1.3, urgent: true },
  milk: { name: 'Milk', trailer: 'tanker', tank: '#eef1f4', w: [14, 22], rate: 1.2, urgent: true, level: 2 },
  grain: { name: 'Grain', trailer: 'container', w: [16, 24], rate: 0.95 },
  fuel: { name: 'Diesel fuel', trailer: 'tanker', tank: '#d9dde2', w: [18, 25], rate: 1.55, fragile: true, level: 4 },
  chemicals: {
    name: 'Industrial chemicals',
    trailer: 'tanker',
    tank: '#e6c84a',
    w: [14, 22],
    rate: 1.6,
    fragile: true,
    level: 5,
  },
  frozen: { name: 'Frozen food', trailer: 'reefer', w: [10, 18], rate: 1.3, urgent: true },
  drinks: { name: 'Bottled drinks', trailer: 'box', w: [14, 22], rate: 1.05, fragile: true },
};
const CONTAINER_COLORS = ['#1f6fb2', '#b23a2a', '#2f8a57', '#d08b1f', '#6b6f75', '#7c3f8e'];

export function xpForLevel(level) {
  return Math.round(800 * Math.pow(level - 1, 1.55));
}
export function levelFromXp(xp) {
  let l = 1;
  while (xp >= xpForLevel(l + 1)) l++;
  return l;
}

// Offers at a city's yard. They change every 6 game hours (and after each delivery via `salt`).
export function makeOffers(net, cityId, gameMin, salt, routeLen, level = 1) {
  const city = net.nodes[cityId];
  const period = Math.floor(gameMin / 360);
  const rng = mulberry32(cityId * 1000 + period * 7 + salt * 131);
  const others = net.nodes.filter((n) => n.kind === 'ring' && n.city && n.id !== cityId);
  const offers = [];
  const seen = new Set();
  for (let k = 0; k < 6; k++) {
    // the first four are always jobs the player can take
    const pool = k < 4 ? city.cargo.filter((c) => (CARGO[c].level || 1) <= level) : city.cargo;
    let key, dest;
    for (let tries = 0; tries < 12; tries++) {
      key = pool[Math.floor(rng() * pool.length)];
      dest = others[Math.floor(rng() * others.length)];
      if (!seen.has(key + dest.id)) break;
    }
    seen.add(key + dest.id);
    const c = CARGO[key];
    const weight = Math.round(c.w[0] + rng() * (c.w[1] - c.w[0]));
    const dist = routeLen(city.yard.id, dest.yard.id);
    const km = dist / 1000;
    const pay = Math.round(((350 + km * 260) * c.rate * (1 + weight / 45)) / 10) * 10;
    // time limit at an average of 52 km/h (urgent: 62) plus slack. Game minutes pass at 1 per real second.
    const avg = c.urgent ? 62 : 52;
    const minutes = Math.round((km / avg) * 3600 + (c.urgent ? 90 : 180));
    offers.push({
      id: `${cityId}-${period}-${salt}-${k}`,
      cargo: key,
      cargoName: c.name,
      trailer: c.trailer,
      cargoModel: c.model,
      cargoColor: c.color,
      tank: c.tank,
      color: c.trailer === 'container' ? CONTAINER_COLORS[Math.floor(rng() * CONTAINER_COLORS.length)] : city.color,
      weight,
      fragile: !!c.fragile,
      urgent: !!c.urgent,
      heavy: !!c.heavy,
      level: c.level || 1,
      from: cityId,
      to: dest.id,
      fromCompany: city.company,
      toCompany: dest.company,
      dist,
      pay,
      xp: Math.round(km * 90 + weight * 4 + (c.fragile ? 60 : 0) + (c.urgent ? 60 : 0)),
      minutes,
      bay: Math.floor(rng() * 6),
    });
  }
  offers.sort((a, b) => b.pay - a.pay);
  return offers;
}

// What a finished delivery pays.
export function settle(job, now, parkedPerfect) {
  const lines = [];
  let total = job.pay;
  lines.push(['Delivery fee', job.pay]);
  const late = now > job.deadline;
  if (late) {
    const pen = -Math.round(job.pay * 0.3);
    lines.push([`Late by ${Math.round(now - job.deadline)} min`, pen]);
    total += pen;
  }
  const dmg = job.cargoDamage || 0;
  if (dmg > 0.005) {
    const pen = -Math.round(job.pay * Math.min(1, dmg));
    lines.push([`Cargo damage ${Math.round(dmg * 100)}%`, pen]);
    total += pen;
  }
  total = Math.max(0, total);
  let xp = job.xp;
  if (parkedPerfect) {
    const bonus = Math.round(job.pay * 0.1);
    lines.push(['Parking bonus', bonus]);
    total += bonus;
    xp += 150;
  }
  const cleanBonus = !late && dmg < 0.01;
  if (cleanBonus) xp = Math.round(xp * 1.2);
  return { lines, total, xp, late, parkedPerfect, cleanBonus };
}
