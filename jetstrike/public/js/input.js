// Unified keyboard/mouse + gamepad + touch input.
// Gamepad uses the W3C "standard" mapping (Xbox / PlayStation / most generic pads).
// Which key/button does what, and every sensitivity setting, comes from controls.js.
import { controls, ACTION, SMOOTH } from './controls.js';

const DEAD = 0.22;
// Left stick jetpack: on when pushed past JET_PUSH anywhere within ~65° of straight up,
// or pushed past JET_HARD at any other angle while airborne (sideways dash, downward dive).
const JET_CONE = -0.42,
  JET_PUSH = 0.5,
  JET_HARD = 0.9;
const AIM_DEAD = 0.3; // aim stick must be pushed this far before it turns your aim
const FIRE_HYST_PAD = 0.1,
  FIRE_HYST_TOUCH = 0.15; // fire stops this far below the fire push

// Dead zone + sensitivity: below `dead` the stick is ignored (stops drift); above it the push
// is multiplied by `sens` and capped at full, so 1.5 means two-thirds of a push counts as full.
export function shapeStick(x, y, dead, sens) {
  const m = Math.hypot(x, y);
  if (m <= dead) return [0, 0];
  const k = Math.min(sens, 1 / m);
  return [x * k, y * k];
}

// Left stick (gamepad or on-screen): walk, and jet along the stick angle. Returns true if used.
export function applyLeftStick(s, lx, ly, dead = DEAD) {
  const lmag = Math.hypot(lx, ly);
  if (lmag <= dead) return false;
  const nx = lx / lmag,
    ny = ly / lmag; // stick direction (unit vector)
  if (ny < JET_CONE && lmag > JET_PUSH) {
    // Pushed anywhere in the upper cone: jetpack on, and drift sideways in proportion
    // to the stick angle, so up-left / up-right fly diagonally at full speed.
    s.jet = true;
    s.mx = Math.max(-1, Math.min(1, nx * 1.4));
    s.jx = nx;
    s.jy = ny; // thrust direction for the physics
  } else {
    if (Math.abs(lx) > dead)
      s.mx = Math.max(-1, Math.min(1, ((Math.abs(lx) - dead) / (1 - dead)) * Math.sign(lx) * 1.15));
    // Hard push sideways / downward: jet that way, but only once airborne (main.js decides),
    // so a full push on the ground still just runs.
    if (lmag > JET_HARD) {
      s.airJet = true;
      s.jx = nx;
      s.jy = ny;
    }
  }
  if (ly > 0.6) s.down = true;
  return true;
}

const angleDiff = (a, b) => {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
};

export const PAD = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  BACK: 8,
  START: 9,
  LS: 10,
  RS: 11,
  UP: 12,
  DOWN: 13,
  LEFT: 14,
  RIGHT: 15,
};

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.cfg = controls;
    this.keys = new Set(); // held keyboard codes + Mouse0..4
    this.edges = new Set(); // one-shot actions this frame
    this.mouse = { x: innerWidth / 2, y: innerHeight / 2 };
    this.device = 'kbm'; // 'kbm' | 'pad' | 'touch'
    this.padIndex = -1;
    this.padPrev = [];
    this.padAim = 0;
    this.padAimActive = false;
    this.aimT = 0;
    this.typing = false; // chat open -> ignore game keys
    this.padName = '';
    this.padStick = { firing: false };
    this.touchStick = { firing: false };
    this.touch = null; // TouchControls (touch.js) attaches itself here
    this.lastTouch = -1e9; // ignore the fake mouse events browsers send after a tap
    this.lockWanted = false; // "Locked" mouse mode: main.js says when the game wants the pointer
    this.lockLostAt = -1e9;
    this.releasing = false;
    this.lockFails = 0; // browsers/webviews that can't lock fall back to cursor aiming
    this.buildKeyMap();

    // a key or mouse button went down: start held state, and fire any one-shot actions bound to it
    const press = (code) => {
      this.keys.add(code);
      for (const id of this.codeMap.get(code) || []) {
        if (!ACTION[id].hold) this.edges.add(id);
        else if (id === 'fire') this.edges.add('firePress');
      }
    };
    addEventListener('keydown', (e) => {
      if (this.typing) return;
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      this.device = 'kbm';
      // map vote: 1 / 2 / 3 always work, whatever else those keys do
      const v = /^(?:Digit|Numpad)([123])$/.exec(e.code);
      if (v && !e.repeat) this.edges.add('vote' + (v[1] - 1));
      if (!this.menuOpen && (this.codeMap.has(e.code) || ['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)))
        e.preventDefault();
      if (e.repeat) return;
      press(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    const recentTouch = () => performance.now() - this.lastTouch < 1000;
    canvas.addEventListener('mousemove', (e) => {
      if (recentTouch()) return;
      if (this.locked()) {
        const k = this.cfg.feel.mouseSens;
        this.mouse.x = Math.max(0, Math.min(innerWidth, this.mouse.x + e.movementX * k));
        this.mouse.y = Math.max(0, Math.min(innerHeight, this.mouse.y + e.movementY * k));
      } else {
        this.mouse.x = e.clientX;
        this.mouse.y = e.clientY;
      }
      this.device = 'kbm';
    });
    canvas.addEventListener('mousedown', (e) => {
      if (recentTouch()) return;
      this.device = 'kbm';
      if (!this.locked()) {
        this.mouse.x = e.clientX;
        this.mouse.y = e.clientY;
      }
      // in Locked mode the first click only grabs the mouse; it doesn't shoot
      if (this.lockWanted && !this.locked()) {
        this.requestLock();
        return;
      }
      press('Mouse' + e.button);
    });
    // side buttons go Back/Forward in the browser: never while a match or the Controls screen is up
    const guardSide = () =>
      document.body.classList.contains('ingame') || !document.getElementById('controls')?.classList.contains('hidden');
    addEventListener('mouseup', (e) => {
      this.keys.delete('Mouse' + e.button);
      if (e.button > 2 && guardSide()) e.preventDefault();
    });
    addEventListener('auxclick', (e) => {
      if (e.button > 2 && guardSide()) e.preventDefault();
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    // A trackpad or smooth-scroll wheel sends dozens of small events per flick: one notch = one swap.
    let wheelAcc = 0,
      wheelLast = 0,
      wheelFired = 0;
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const now = performance.now();
        if (now - wheelLast > 250) wheelAcc = 0;
        wheelLast = now;
        wheelAcc += Math.abs(e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1);
        if (wheelAcc < 50 || now - wheelFired < 220) return;
        wheelAcc = 0;
        wheelFired = now;
        for (const id of this.codeMap.get('Wheel') || []) if (!ACTION[id].hold) this.edges.add(id);
      },
      { passive: false },
    );
    // a request made without a click/key (e.g. from the game loop) is refused by design: don't count it
    document.addEventListener('pointerlockerror', () => {
      if (this.lockReqActive) this.lockFails++;
    });
    document.addEventListener('pointerlockchange', () => {
      if (this.locked()) this.lockFails = 0;
      if (!this.locked() && !this.releasing && this.lockWanted) {
        this.lockLostAt = performance.now();
        this.onLockLost?.();
      }
      this.releasing = false;
    });
    addEventListener('gamepadconnected', (e) => {
      this.padIndex = e.gamepad.index;
      this.padName = e.gamepad.id;
      this.onPad?.(e.gamepad.id, true);
    });
    addEventListener('gamepaddisconnected', (e) => {
      if (e.gamepad.index !== this.padIndex) return;
      this.padIndex = -1;
      const wasPad = this.device === 'pad';
      if (wasPad) {
        this.device = 'kbm';
        this.padStick.firing = false;
      }
      this.onPad?.(e.gamepad.id, false, wasPad);
    });
  }

  // code -> [action ids]; rebuilt whenever bindings change
  buildKeyMap() {
    this.codeMap = new Map();
    for (const [id, codes] of Object.entries(this.cfg.kbm)) {
      for (const c of codes)
        if (c != null) {
          if (!this.codeMap.has(c)) this.codeMap.set(c, []);
          this.codeMap.get(c).push(id);
        }
    }
  }

  // ------------------------------------------------------------ locked mouse (pointer lock)
  locked() {
    return document.pointerLockElement === this.canvas;
  }
  requestLock() {
    if (!this.canvas.requestPointerLock || this.locked()) return;
    this.lockReqActive = navigator.userActivation ? navigator.userActivation.isActive : true;
    // a page that can never lock (some in-app browsers) says so with these errors: stop asking
    const quiet = (p) =>
      p?.catch?.((e) => {
        if (['WrongDocumentError', 'NotSupportedError'].includes(e?.name)) this.lockFails = 99;
      });
    try {
      // raw mouse movement where supported, so OS pointer acceleration doesn't fight the sensitivity
      const p = this.canvas.requestPointerLock({ unadjustedMovement: true });
      p?.catch?.((e) => {
        if (['WrongDocumentError', 'NotSupportedError'].includes(e?.name)) {
          this.lockFails = 99;
          return;
        }
        try {
          quiet(this.canvas.requestPointerLock());
        } catch {
          /* no pointer lock here */
        }
      });
    } catch {
      try {
        quiet(this.canvas.requestPointerLock());
      } catch {
        /* no pointer lock here */
      }
    }
  }
  setLockWanted(on) {
    this.lockWanted = !!on && this.cfg.feel.mouseMode === 'locked' && this.lockSupported;
    if (!this.lockWanted && this.locked()) {
      this.releasing = true;
      document.exitPointerLock?.();
    }
  }
  get lockSupported() {
    return !!this.canvas.requestPointerLock && this.lockFails < 3;
  }
  // HUD hint: the game wants the mouse but doesn't have it yet
  get needsLockClick() {
    return this.lockWanted && !this.locked() && this.device === 'kbm';
  }

  reset() {
    this.keys.clear();
    this.edges.clear();
    this.padStick.firing = this.touchStick.firing = false;
    this.touch?.reset();
  }

  // Aim stick (gamepad or on-screen): aim, and fire when pushed far enough.
  applyRightStick(s, rx, ry, src, dev) {
    const f = this.cfg.feel,
      pad = dev === 'pad';
    const [x, y] = shapeStick(rx, ry, pad ? Math.max(AIM_DEAD, f.padDead) : AIM_DEAD, 1);
    const rmag = Math.hypot(rx, ry);
    let any = false;
    const now = performance.now(),
      dt = Math.min(0.1, (now - this.aimT) / 1000);
    this.aimT = now;
    if (x || y) {
      const target = Math.atan2(y, x),
        k = SMOOTH[pad ? f.padSmooth : f.touchSmooth] || 0;
      // smoothing: ease toward the stick angle instead of snapping (steadier, slightly slower)
      this.padAim =
        k && this.padAimActive ? this.padAim + angleDiff(target, this.padAim) * (1 - Math.exp(-k * dt)) : target;
      this.padAimActive = true;
      this.padAimAt = now;
      any = true;
    }
    // Hysteresis keeps firing from flickering on/off right at the edge.
    if (pad ? f.padStickFire : f.touchStickFire) {
      const onAt = pad ? f.padFire : f.touchFire,
        offAt = onAt - (pad ? FIRE_HYST_PAD : FIRE_HYST_TOUCH);
      const on = rmag > (src.firing ? offAt : onAt);
      if (on && !src.firing) s.firePress = true;
      src.firing = on;
      if (on) {
        s.fire = true;
        s.stickFire = true;
        any = true;
      }
    } else src.firing = false;
    return any;
  }

  getPad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    if (this.padIndex >= 0 && pads[this.padIndex]) return pads[this.padIndex];
    for (const p of pads)
      if (p && p.connected) {
        this.padIndex = p.index;
        this.padName = p.id;
        return p;
      }
    return null;
  }

  rumble(strong, weak, ms) {
    const f = this.cfg.feel;
    if (this.device === 'touch') {
      if (f.touchVibe && strong >= 0.5 && navigator.userActivation?.hasBeenActive)
        navigator.vibrate?.(Math.min(ms, 200));
      return;
    }
    if (this.device !== 'pad' || !f.padVibe) return;
    const gp = this.getPad();
    gp?.vibrationActuator
      ?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak })
      .catch?.(() => {});
  }

  // Treat every button that is currently held as already seen, so a press that
  // opened/closed a screen does not also trigger an action on the next one.
  syncPad() {
    const gp = this.getPad();
    if (!gp) return;
    const st = gp.buttons.map((x) => x.pressed || x.value > 0.4);
    this.padPrev = st.slice();
    this.menuPrev = st.slice();
  }

  // Menu navigation from the gamepad (separate edge state from gameplay polling).
  pollMenu() {
    const out = { up: false, down: false, left: false, right: false, confirm: false, back: false, start: false };
    const gp = this.getPad();
    if (!gp) return out;
    const now = performance.now();
    const b = (i) => gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.5);
    this.menuPrev = this.menuPrev || [];
    const edge = (i) => b(i) && !this.menuPrev[i];
    const lx = gp.axes[0] || 0,
      ly = gp.axes[1] || 0;
    const dir =
      b(PAD.UP) || ly < -0.6
        ? 'up'
        : b(PAD.DOWN) || ly > 0.6
          ? 'down'
          : b(PAD.LEFT) || lx < -0.6
            ? 'left'
            : b(PAD.RIGHT) || lx > 0.6
              ? 'right'
              : null;
    if (dir) {
      if (dir !== this.navDir) {
        out[dir] = true;
        this.navDir = dir;
        this.navNext = now + 380;
      } else if (now > this.navNext) {
        out[dir] = true;
        this.navNext = now + 110;
      }
    } else this.navDir = null;
    out.confirm = edge(PAD.A);
    out.back = edge(PAD.B);
    out.start = edge(PAD.START);
    this.menuPrev = gp.buttons.map((x) => x.pressed || x.value > 0.5);
    if (Object.values(out).some(Boolean)) this.device = 'pad';
    return out;
  }

  // Call once per frame. Returns a snapshot of intentions.
  poll() {
    const k = this.keys,
      f = this.cfg.feel;
    const held = (id) => this.cfg.kbm[id].some((c) => c != null && k.has(c));
    const s = {
      mx: 0,
      jet: false,
      down: false,
      fire: false,
      firePress: false,
      zoom: false,
      swap: false,
      slot: -1,
      vote: -1,
      grenade: false,
      nade: false,
      perf: false,
      melee: false,
      reload: false,
      pickup: false,
      menu: false,
      chat: false,
      score: false,
      padAim: null,
      padConfirm: false,
      stickFire: false,
    };
    if (!this.typing) {
      if (held('left')) s.mx -= 1;
      if (held('right')) s.mx += 1;
      s.jet = held('jet');
      s.down = held('down');
      s.fire = held('fire');
      s.zoom = held('zoom');
      s.score = held('score');
    }
    const e = this.edges;
    s.firePress = e.has('firePress');
    s.swap = e.has('swap');
    s.grenade = e.has('grenade');
    s.melee = e.has('melee');
    s.reload = e.has('reload');
    s.pickup = e.has('pickup');
    s.menu = e.has('menu');
    s.chat = e.has('chat');
    s.nade = e.has('nade');
    s.perf = e.has('perf');
    if (e.has('slot0')) s.slot = 0;
    if (e.has('slot1')) s.slot = 1;
    for (let i = 0; i < 3; i++) if (e.has('vote' + i)) s.vote = i;
    e.clear();
    // Esc that released a locked mouse already paused the game; don't let it un-pause again
    if (s.menu && performance.now() - this.lockLostAt < 400) s.menu = false;

    // on-screen touch controls
    const t = this.touch;
    if (t && t.active) {
      let used = false;
      if (t.left.id !== null) {
        const [x, y] = shapeStick(t.left.x, t.left.y, 0, f.touchMove);
        applyLeftStick(s, x, y, DEAD * Math.min(1, f.touchMove));
        used = true;
      }
      if (t.right.id !== null) {
        this.applyRightStick(s, t.right.x, t.right.y, this.touchStick, 'touch');
        used = true;
      } else this.touchStick.firing = false;
      if (t.held.zoom) s.zoom = true;
      if (t.held.score) s.score = true;
      if (t.tapFire) {
        s.fire = true;
        s.firePress = true;
        t.tapFire = false;
      }
      if (used) this.device = 'touch';
    }

    const gp = this.getPad();
    if (gp) {
      const pb = this.cfg.pad;
      const b = (i) => gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.4);
      const pressed = (i) => b(i) && !this.padPrev[i];
      const hold = (id) => pb[id]?.some((i) => i != null && b(i));
      const tap = (id) => pb[id]?.some((i) => i != null && pressed(i));
      let lx = gp.axes[0] || 0,
        ly = gp.axes[1] || 0,
        rx = gp.axes[2] || 0,
        ry = gp.axes[3] || 0;
      if (f.padSwap) [lx, ly, rx, ry] = [rx, ry, lx, ly];
      const [mx, my] = shapeStick(lx, ly, f.padDead, f.padMove);
      let any = applyLeftStick(s, mx, my, f.padDead * Math.min(1, f.padMove));
      if (hold('left')) {
        s.mx = -1;
        any = true;
      }
      if (hold('right')) {
        s.mx = 1;
        any = true;
      }
      if (hold('down')) {
        s.down = true;
        any = true;
      }
      if (hold('jet')) {
        s.jet = true;
        any = true;
      }
      if (hold('fire')) {
        s.fire = true;
        any = true;
      }
      if (tap('fire')) s.firePress = true;
      if (hold('zoom')) {
        s.zoom = true;
        any = true;
      }
      if (hold('score')) {
        s.score = true;
        any = true;
      }
      for (const id of ['swap', 'grenade', 'reload', 'melee', 'pickup', 'nade', 'menu', 'perf'])
        if (tap(id)) {
          s[id] = true;
          any = true;
        }
      if (tap('slot0')) {
        s.slot = 0;
        any = true;
      }
      if (tap('slot1')) {
        s.slot = 1;
        any = true;
      }
      if (pressed(PAD.A) || pressed(PAD.START)) s.padConfirm = true;
      // Twin-stick fire: pushing the aim stick far enough also fires.
      if (this.applyRightStick(s, rx, ry, this.padStick, 'pad')) any = true;
      if (any) this.device = 'pad';
      this.padPrev = gp.buttons.map((x) => x.pressed || x.value > 0.4);
      if (this.device === 'pad') s.padAim = this.padAim;
    }
    // switching to a stick/touch keeps the current aim (main.js sets aimHint) instead of snapping to the old stick angle
    if (this.device !== this.lastDevice) {
      if (this.device !== 'kbm' && Number.isFinite(this.aimHint) && !(performance.now() - this.padAimAt < 60))
        this.padAim = this.aimHint;
      this.lastDevice = this.device;
    }
    if (this.device === 'pad') s.padAim = this.padAim;
    if (this.device === 'touch') s.padAim = this.padAim; // touch aims like a stick, not a mouse
    return s;
  }
}
