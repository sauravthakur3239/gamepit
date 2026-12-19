// On-screen controls for phones and tablets: two floating thumbsticks plus action buttons.
// They feed Input exactly like a gamepad (applyLeftStick / applyRightStick in input.js):
//   left stick  = move; push up or diagonally to jet that way; push hard in the air to jet any way
//   right stick = aim; push to the edge to fire; quick tap = one shot
// Buttons push one-shot "edges" into Input (grenade, reload, ...) or hold flags (scope, scores).
// Sizes come from the screen (shorter side) and the player's size settings, so the same layout
// fits a small 16:9 phone, a tall 20:9 Android and an iPhone with a notch.

const ACTIONS = [
  // id, label, kind
  ['zoom', '🔭', 'hold'],
  ['pickup', '✋', 'edge'],
  ['swap', '⇄', 'edge'],
  ['reload', '⟳', 'edge'],
  ['melee', '👊', 'edge'],
  ['grenade', '💣', 'edge'],
  ['nade', '⇵', 'edge'], // switch grenade type
];
// Where each action sits around the right stick's resting spot. The inner ring holds the
// always-there buttons; the outer ring holds the ones that come and go, in the gaps between them.
// slot = steps round the ring from straight left, going up (one step = one button plus the gap).
const RING = {
  melee: [0, 0],
  reload: [0, 1],
  grenade: [0, 2],
  swap: [0, 3],
  pickup: [1, 0.5],
  zoom: [1, 1.5],
  nade: [1, 2.5],
};
const TOP = [
  ['score', '🏆', 'hold'],
  ['chat', '💬', 'tap'],
  ['arcade', '☰', 'tap'], // only inside the arcade's player (see arcade/public/play.js)
  ['menu', '⏸', 'edge'],
];
const GAP = 8; // minimum space between two buttons, and between a button and the stick
import { controls } from './controls.js';
import { safe, readSafeArea } from './compat.js';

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
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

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
    this.arcade = null; // the arcade player's origin, once it agreed to let us show its ☰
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
    // a notification, an edge swipe or an app switch can swallow a finger's pointerup:
    // let go of everything rather than leave a stick or button stuck down
    addEventListener('blur', () => this.reset());
    document.addEventListener('visibilitychange', () => document.hidden && this.reset());
    this.linkArcade();
  }

  blankStick() {
    return { id: null, x: 0, y: 0, ox: 0, oy: 0, t0: 0, moved: 0 };
  }

  // stick radius: scales with the screen, then by the player's "Stick size" setting
  radius() {
    return clamp(Math.min(innerWidth, innerHeight) * 0.14, 44, 76) * controls.feel.touchStick;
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
        if (kind !== 'tap') e.preventDefault();
        e.stopPropagation();
        if (kind !== 'tap') capture(b, e);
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
      b.addEventListener('lostpointercapture', up);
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
    this.btn.arcade.classList.add('hidden');
    this.btn.arcade.setAttribute('aria-label', 'Arcade menu');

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
      st.ox = clamp(e.clientX, r + 6, innerWidth - r - 6);
      st.oy = clamp(e.clientY, r + 6, innerHeight - r - 6);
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
      if (
        e.type === 'pointerup' &&
        isRight &&
        controls.feel.tapFire &&
        performance.now() - st.t0 < TAP_MS &&
        st.moved < TAP_PX
      )
        this.tapFire = true;
      this.releaseStick(st, el);
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
    zone.addEventListener('lostpointercapture', end);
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

  // Resting spots (faint) so players can see where the sticks live, and the action buttons
  // laid out in rings around the right stick's resting spot, clear of each other and of the stick.
  placeIdle() {
    readSafeArea(); // this can run before the game's own resize handler has read the new insets
    const W = innerWidth,
      H = innerHeight,
      short = Math.min(W, H);
    const r = this.radius();
    // buttons: at least 44 px to hit with a thumb, whatever the size setting
    const b = (this.tbtn = Math.round(Math.max(44, clamp(short * 0.125, 44, 58) * controls.feel.touchBtn)));
    const mb = safe.b + Math.max(12, H * 0.045);
    const ly = H - mb - r;
    if (this.left.id === null) this.placeStick(this.els.ls, safe.l + r + Math.max(20, W * 0.05), ly, false);
    const cx = W - safe.r - r - Math.max(16, W * 0.03),
      cy = ly;
    if (this.right.id === null) this.placeStick(this.els.rs, cx, cy, false);

    const a1 = r + GAP + b / 2,
      a2 = a1 + b + GAP,
      step = 2 * Math.asin(Math.min(1, (b + GAP) / (2 * a1)));
    let left = W,
      top = H;
    for (const [id, [ring, slot]] of Object.entries(RING)) {
      const rad = ring ? a2 : a1,
        ang = Math.PI + slot * step; // straight left, then up and round
      const x = cx + Math.cos(ang) * rad,
        y = cy + Math.sin(ang) * rad;
      const el = this.btn[id];
      el.style.left = x - b / 2 + 'px';
      el.style.top = y - b / 2 + 'px';
      left = Math.min(left, x - b / 2);
      top = Math.min(top, y - b / 2);
    }
    this.cluster = { left, top };
    this.root.style.setProperty('--tbtn', b + 'px');
    this.root.style.setProperty('--tui', controls.feel.touchAlpha);
  }

  // screen space the controls take (CSS px), so the canvas HUD can stay clear of them
  get topRowWidth() {
    const n = TOP.filter(([id]) => !this.btn[id].classList.contains('hidden')).length;
    return 10 + n * 44 + (n - 1) * 8;
  }
  get topRowBottom() {
    return 8 + 44;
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
    this.tellArcade();
  }

  // Inside the arcade's full-screen player its floating ☰ would sit on top of this HUD.
  // If the player agrees, the ☰ moves into our top bar while the touch controls are up.
  linkArcade() {
    if (parent === window) return;
    addEventListener('message', (e) => {
      if (e.source !== parent || e.data?.type !== 'arcade:menu-ok') return;
      this.arcade = e.origin;
      this.btn.arcade.classList.remove('hidden');
      this.tellArcade();
    });
    parent.postMessage({ type: 'arcade:menu-request' }, '*'); // carries nothing private
  }
  tellArcade() {
    if (this.arcade) parent.postMessage({ type: 'arcade:menu-button', hidden: this.visible }, this.arcade);
  }
  onArcade() {
    if (this.arcade) parent.postMessage({ type: 'arcade:open-menu' }, this.arcade);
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
    // only there when a weapon is in reach, so the screen stays clear the rest of the time
    set('pick', st.canPickup, (v) => this.btn.pickup.classList.toggle('hidden', !v));
    set('reload', st.needReload, (v) => this.btn.reload.classList.toggle('hot', v));
    set('nades', st.nadeText, (v) => {
      this.btn.grenade.querySelector('i').textContent = v;
    });
    set('nadeType', st.nadeType || 'frag', (v) => {
      this.btn.grenade.dataset.nade = v;
    });
    set('swap', st.hasSwap, (v) => this.btn.swap.classList.toggle('dim', !v));
    // while dead the buttons fade back so the death card can be read across the screen
    set('dead', !!st.dead, (v) => this.root.classList.toggle('tdead', v));
  }
}
