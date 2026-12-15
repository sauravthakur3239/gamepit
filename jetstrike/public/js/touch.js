// On-screen controls for phones and tablets: two floating thumbsticks plus action buttons.
// They feed Input exactly like a gamepad (applyLeftStick / applyRightStick in input.js):
//   left stick  = move; push up or diagonally to jet that way; push hard in the air to jet any way
//   right stick = aim; push to the edge to fire; quick tap = one shot
// Buttons push one-shot "edges" into Input (grenade, reload, ...) or hold flags (scope, scores).

const ACTIONS = [
  // id, label, kind
  ['zoom', '🔭', 'hold'],
  ['pickup', '✋', 'edge'],
  ['swap', '⇄', 'edge'],
  ['reload', '⟳', 'edge'],
  ['melee', '👊', 'edge'],
  ['grenade', '💣', 'edge'],
];
const TOP = [
  ['score', '🏆', 'hold'],
  ['chat', '💬', 'tap'],
  ['menu', '⏸', 'edge'],
];
import { controls } from './controls.js';
import { safe } from './compat.js';

const TAP_MS = 220,
  TAP_PX = 12;
// keep receiving moves after the finger slides off; harmless if the browser refuses
const capture = (el, e) => {
  try {
    el.setPointerCapture(e.pointerId);
  } catch {
    /* pointer already gone */
  }
};

export class TouchControls {
  constructor(input) {
    this.input = input;
    input.touch = this;
    // phones/tablets start in touch mode; a touchscreen laptop switches on first touch
    this.active = matchMedia('(pointer: coarse)').matches;
    this.left = this.blankStick();
    this.right = this.blankStick();
    this.held = { zoom: false, score: false };
    this.tapFire = false;
    this.visible = false;
    this.state = {};
    this.build();
    const markTouch = (e) => {
      if (e.pointerType !== 'touch') return;
      input.lastTouch = performance.now();
      if (!this.active) {
        this.active = true;
        document.body.classList.add('touch');
      }
      input.device = 'touch';
    };
    addEventListener('pointerdown', markTouch, true);
    if (this.active) {
      document.body.classList.add('touch');
      input.device = 'touch';
    }
  }

  blankStick() {
    return { id: null, x: 0, y: 0, ox: 0, oy: 0, t0: 0, moved: 0 };
  }

  // stick radius: scales with the screen, then by the player's "Stick size" setting
  radius() {
    return Math.max(46, Math.min(78, Math.min(innerWidth, innerHeight) * 0.15)) * controls.feel.touchStick;
  }

  build() {
    const root = (this.root = document.createElement('div'));
    root.id = 'touch';
    root.className = 'hidden';
    root.innerHTML = `
      <div class="tzone tleft"></div><div class="tzone tright"></div>
      <div class="tstick tsl"><div class="tknob"></div></div>
      <div class="tstick tsr"><div class="tfire"></div><div class="tknob"></div></div>
      <div class="tbtns"></div><div class="ttop"></div>`;
    document.body.appendChild(root);
    this.els = {
      lz: root.querySelector('.tleft'),
      rz: root.querySelector('.tright'),
      ls: root.querySelector('.tsl'),
      rs: root.querySelector('.tsr'),
    };
    this.btn = {};
    const make = (wrap, [id, label, kind]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tbtn t-' + id;
      b.innerHTML = `<span>${label}</span><i></i>`;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        capture(b, e);
        b.classList.add('down');
        if (kind === 'hold') this.held[id] = true;
        else if (kind === 'edge') this.input.edges.add(id);
        if ((id === 'grenade' || id === 'melee') && controls.feel.touchVibe && navigator.userActivation?.hasBeenActive)
          navigator.vibrate?.(15);
      });
      const up = (e) => {
        e.preventDefault();
        b.classList.remove('down');
        if (kind === 'hold') this.held[id] = false;
      };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      // 'tap' buttons act on the click itself: iOS only opens the keyboard from inside a real tap
      if (kind === 'tap')
        b.addEventListener('click', (e) => {
          e.preventDefault();
          this['on' + id[0].toUpperCase() + id.slice(1)]?.();
        });
      wrap.appendChild(b);
      this.btn[id] = b;
    };
    ACTIONS.forEach((a) => make(root.querySelector('.tbtns'), a));
    TOP.forEach((a) => make(root.querySelector('.ttop'), a));
    // small grenade-type cycle button tucked onto the grenade button
    const cyc = document.createElement('button');
    cyc.type = 'button';
    cyc.className = 'tcycle';
    cyc.textContent = '⇵';
    cyc.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.input.edges.add('nade');
    });
    this.btn.grenade.appendChild(cyc);

    this.bindStick(this.els.lz, this.left, this.els.ls, false);
    this.bindStick(this.els.rz, this.right, this.els.rs, true);
    addEventListener('resize', () => this.placeIdle());
    this.placeIdle();
  }

  bindStick(zone, st, el, isRight) {
    const R = () => this.radius();
    const knob = el.querySelector('.tknob');
    const move = (e) => {
      const r = R();
      let dx = e.clientX - st.ox,
        dy = e.clientY - st.oy;
      st.moved = Math.max(st.moved, Math.hypot(dx, dy));
      const m = Math.hypot(dx, dy);
      if (m > r) {
        dx *= r / m;
        dy *= r / m;
      }
      st.x = dx / r;
      st.y = dy / r;
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    zone.addEventListener('pointerdown', (e) => {
      if (st.id !== null) return;
      e.preventDefault();
      capture(zone, e);
      const r = R();
      st.id = e.pointerId;
      st.t0 = performance.now();
      st.moved = 0;
      // the stick appears under the thumb (kept fully on screen)
      st.ox = Math.max(r + 6, Math.min(innerWidth - r - 6, e.clientX));
      st.oy = Math.max(r + 6, Math.min(innerHeight - r - 6, e.clientY));
      this.placeStick(el, st.ox, st.oy, true);
      move(e);
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId === st.id) {
        e.preventDefault();
        move(e);
      }
    });
    const end = (e) => {
      if (e.pointerId !== st.id) return;
      if (isRight && controls.feel.tapFire && performance.now() - st.t0 < TAP_MS && st.moved < TAP_PX)
        this.tapFire = true;
      this.releaseStick(st, el);
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
  }

  releaseStick(st, el) {
    st.id = null;
    st.x = st.y = 0;
    el.querySelector('.tknob').style.transform = '';
    el.classList.remove('firing');
    this.placeIdle();
  }

  placeStick(el, x, y, held) {
    const r = this.radius();
    el.style.width = el.style.height = r * 2 + 'px';
    el.style.left = x - r + 'px';
    el.style.top = y - r + 'px';
    el.classList.toggle('held', held);
  }

  // resting spots (faint) so players can see where the sticks live
  placeIdle() {
    const r = this.radius(),
      y = innerHeight - r - Math.max(18, innerHeight * 0.06);
    if (this.left.id === null) this.placeStick(this.els.ls, safe.l + r + Math.max(24, innerWidth * 0.06), y, false);
    if (this.right.id === null)
      this.placeStick(this.els.rs, innerWidth - safe.r - r - Math.max(24, innerWidth * 0.2), y, false);
    const base = Math.max(46, Math.min(78, Math.min(innerWidth, innerHeight) * 0.15));
    this.tbtn = Math.round(Math.max(42, Math.min(58, base * 0.78)) * controls.feel.touchBtn);
    this.root.style.setProperty('--tbtn', this.tbtn + 'px');
    this.root.style.setProperty('--tui', controls.feel.touchAlpha);
  }

  // screen space the buttons take (CSS px from the safe-area edge), so the HUD can stay clear of them
  get buttonColumnWidth() {
    return 10 + 2 * (this.tbtn || 50) + 9;
  }
  get topRowWidth() {
    return 10 + 3 * 44 + 2 * 8;
  }

  reset() {
    if (this.left.id !== null) this.releaseStick(this.left, this.els.ls);
    if (this.right.id !== null) this.releaseStick(this.right, this.els.rs);
    this.held.zoom = this.held.score = false;
    this.tapFire = false;
    for (const b of Object.values(this.btn)) b.classList?.remove('down');
  }

  setVisible(on) {
    on = !!on && this.active;
    if (on === this.visible) return;
    this.visible = on;
    this.root.classList.toggle('hidden', !on);
    if (!on) this.reset();
  }

  // per-frame HUD hints; only touches the DOM when something changed
  update(st) {
    const set = (key, val, fn) => {
      if (this.state[key] !== val) {
        this.state[key] = val;
        fn(val);
      }
    };
    set('firing', this.right.id !== null && this.input.touchStick.firing, (v) =>
      this.els.rs.classList.toggle('firing', v),
    );
    set('scope', st.scope, (v) => this.btn.zoom.classList.toggle('hidden', !v));
    // only there when a weapon is in reach, so the button column stays small the rest of the time
    set('pick', st.canPickup, (v) => this.btn.pickup.classList.toggle('hidden', !v));
    set('reload', st.needReload, (v) => this.btn.reload.classList.toggle('hot', v));
    set('nades', st.nadeText, (v) => {
      this.btn.grenade.querySelector('i').textContent = v;
    });
    set('swap', st.hasSwap, (v) => this.btn.swap.classList.toggle('dim', !v));
  }
}
