// Keyboard, gamepad and touch merged into one riding state plus one-shot / charge actions.
import { clamp } from './sim/util.js';

const KEYMAP = {
  KeyX: 'kick',
  KeyK: 'kick',
  Space: 'nitro',
  ShiftLeft: 'nitro',
  ShiftRight: 'nitro',
  Escape: 'esc',
  KeyP: 'pause',
  KeyV: 'cam',
  KeyM: 'mirror',
  Enter: 'confirm',
};

const PAD_ONCE = {
  0: 'kick',
  3: 'nitro',
  8: 'cam',
  9: 'pause',
};
const PAD_MENU = { 0: 'confirm', 1: 'esc', 9: 'pause', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
const NAV_KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

const CHARGE_DELAY = 0.16;
const CHARGE_SPAN = 0.55;
const PAD_DZ = 0.12;
const ATK_L_KEYS = new Set(['KeyQ', 'KeyZ', 'KeyJ']);
const ATK_R_KEYS = new Set(['KeyE', 'KeyC', 'KeyL']);

export class Input {
  constructor(touchRoot) {
    this.touchRoot = touchRoot || null;
    this.keys = new Set();
    this.actions = new Set();
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.block = false;
    this.wheelie = false;
    this.lookBack = false;
    this.chargeL = false;
    this.chargeR = false;
    this.chargeAmtL = 0;
    this.chargeAmtR = 0;
    this.kbSteer = 0;
    this.padPrev = new Map();
    this.activePad = -1;
    this.usingPad = false;
    this.autoGas = false;
    this.auto = false; // the throttle is open because of autoGas, not because someone holds it
    this.enabled = false; // riding; otherwise a menu has the keys
    this.navHeld = null; // menu direction held on the stick, and when it repeats
    this.navIn = 0;
    this._knobX = 0;
    this._atkState = {
      L: { held: false, t: 0, charging: false },
      R: { held: false, t: 0, charging: false },
    };
    this._tapPending = { L: false, R: false };
    this._tapAt = { L: 0, R: 0 };
    this.touch = {
      steer: 0,
      id: null,
      x0: 0,
      span: 64,
      gas: false,
      brake: false,
      block: false,
      wheelie: false,
      lookBack: false,
      attackL: false,
      attackR: false,
    };

    addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') {
        if (e.code === 'Escape') {
          e.target.blur();
          this.actions.add('esc');
        }
        return;
      }
      this.usingPad = false;
      if (!this.enabled) {
        // menus: the browser handles Tab, Space, and Enter on a button
        if (NAV_KEYS[e.code]) {
          this.actions.add(NAV_KEYS[e.code]);
          e.preventDefault();
        } else if (!e.repeat && KEYMAP[e.code] && !(e.code === 'Enter' && e.target.closest?.('button, a')))
          this.actions.add(KEYMAP[e.code]);
        return;
      }
      if (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow')) e.preventDefault();
      if (!e.repeat) {
        if (KEYMAP[e.code]) this.actions.add(KEYMAP[e.code]);
        if (ATK_L_KEYS.has(e.code)) {
          this._tapPending.L = true;
          this._tapAt.L = performance.now();
        }
        if (ATK_R_KEYS.has(e.code)) {
          this._tapPending.R = true;
          this._tapAt.R = performance.now();
        }
      }
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      const now = performance.now();
      if (ATK_L_KEYS.has(e.code) && this._tapPending.L) {
        this._tapPending.L = false;
        if (!this._atkState.L.charging && now - this._tapAt.L < CHARGE_DELAY * 1000) this.actions.add('attackL');
      }
      if (ATK_R_KEYS.has(e.code) && this._tapPending.R) {
        this._tapPending.R = false;
        if (!this._atkState.R.charging && now - this._tapAt.R < CHARGE_DELAY * 1000) this.actions.add('attackR');
      }
    });
    addEventListener('blur', () => this.resetAll());
    if (touchRoot) this.bindTouch(touchRoot);
  }

  bindTouch(root) {
    const ts = this.touch;
    const pad = root.querySelector('#tSteer');
    this.knob = root.querySelector('#tKnob');
    if (pad) {
      pad.addEventListener('pointerdown', (e) => {
        ts.id = e.pointerId;
        ts.x0 = e.clientX;
        const r = pad.getBoundingClientRect();
        ts.span = Math.max(44, Math.min(68, r.width * 0.34));
        ts.steer = 0;
        try {
          pad.setPointerCapture(e.pointerId);
        } catch {
          /* ignore synthetic pointer events */
        }
        e.preventDefault();
      });
      pad.addEventListener('pointermove', (e) => {
        if (e.pointerId !== ts.id) return;
        if (e.clientX <= 14) ts.steer = -1;
        else ts.steer = clamp((e.clientX - ts.x0) / ts.span, -1, 1);
      });
      const release = (e) => {
        if (e.pointerId !== ts.id) return;
        ts.id = null;
        ts.steer = 0;
      };
      pad.addEventListener('pointerup', release);
      pad.addEventListener('pointercancel', release);
    }

    for (const el of root.querySelectorAll('[data-hold]')) {
      const key = el.dataset.hold;
      let pid = null;
      el.addEventListener('pointerdown', (e) => {
        pid = e.pointerId;
        ts[key] = true;
        el.classList.add('on');
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        e.preventDefault();
      });
      const up = (e) => {
        if (pid !== null && e.pointerId !== pid) return;
        pid = null;
        ts[key] = false;
        el.classList.remove('on');
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }

    for (const el of root.querySelectorAll('[data-act]')) {
      const act = el.dataset.act;
      if (act === 'attackL' || act === 'attackR') {
        const side = act === 'attackL' ? 'L' : 'R';
        let pid = null;
        el.addEventListener('pointerdown', (e) => {
          pid = e.pointerId;
          ts[act] = true;
          this._tapPending[side] = true;
          this._tapAt[side] = performance.now();
          el.classList.add('on');
          try {
            el.setPointerCapture(e.pointerId);
          } catch {
            /* ignore */
          }
          e.preventDefault();
        });
        const up = (e) => {
          if (pid !== null && e.pointerId !== pid) return;
          pid = null;
          ts[act] = false;
          el.classList.remove('on');
          if (this._tapPending[side]) {
            this._tapPending[side] = false;
            if (!this._atkState[side].charging && performance.now() - this._tapAt[side] < CHARGE_DELAY * 1000) {
              this.actions.add(act);
            }
          }
        };
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      } else {
        el.addEventListener('pointerdown', (e) => {
          this.actions.add(act);
          el.classList.add('on');
          setTimeout(() => el.classList.remove('on'), 120);
          e.preventDefault();
        });
      }
    }
  }

  resetAll() {
    this.keys.clear();
    this.actions.clear();
    this.kbSteer = 0;
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.block = false;
    this.wheelie = false;
    this.lookBack = false;
    this.chargeL = false;
    this.chargeR = false;
    this.chargeAmtL = 0;
    this.chargeAmtR = 0;
    this._atkState.L = { held: false, t: 0, charging: false };
    this._atkState.R = { held: false, t: 0, charging: false };
    this._tapPending.L = false;
    this._tapPending.R = false;
    // padPrev stays: a controller button still held must not count as pressed again
    const ts = this.touch;
    ts.steer = 0;
    ts.id = null;
    ts.gas = false;
    ts.brake = false;
    ts.block = false;
    ts.wheelie = false;
    ts.lookBack = false;
    ts.attackL = false;
    ts.attackR = false;
    if (this.touchRoot) {
      for (const el of this.touchRoot.querySelectorAll('.on')) el.classList.remove('on');
    }
    if (this.knob && this._knobX !== 0) {
      this._knobX = 0;
      this.knob.style.transform = 'translateX(0px)';
    }
  }

  take(name) {
    if (this.actions.has(name)) {
      this.actions.delete(name);
      return true;
    }
    return false;
  }

  clear() {
    this.actions.clear();
  }

  _stepHoldAttack(side, held, dt) {
    const st = this._atkState[side];
    const chargeAct = side === 'L' ? 'chargeL' : 'chargeR';
    const amtKey = side === 'L' ? 'chargeAmtL' : 'chargeAmtR';
    const atkName = side === 'L' ? 'attackL' : 'attackR';
    const relName = side === 'L' ? 'releaseL' : 'releaseR';
    if (held) {
      this._tapPending[side] = false;
      if (!st.held) {
        st.held = true;
        st.t = 0;
        st.charging = false;
      } else {
        st.t += dt;
        if (st.t >= CHARGE_DELAY) st.charging = true;
      }
      this[chargeAct] = st.charging;
      this[amtKey] = st.charging ? clamp((st.t - CHARGE_DELAY) / CHARGE_SPAN, 0, 1) : 0;
    } else if (st.held) {
      if (st.charging) this.actions.add(relName);
      else this.actions.add(atkName);
      st.held = false;
      st.t = 0;
      st.charging = false;
      this[chargeAct] = false;
      this[amtKey] = 0;
    } else {
      this[chargeAct] = false;
      this[amtKey] = 0;
    }
  }

  update(dt) {
    const k = this.keys;
    const left = k.has('KeyA') || k.has('ArrowLeft');
    const right = k.has('KeyD') || k.has('ArrowRight');
    const dir = (right ? 1 : 0) - (left ? 1 : 0);
    if (dir) {
      this.kbSteer = clamp(this.kbSteer + dir * dt * (Math.sign(dir) !== Math.sign(this.kbSteer) ? 9 : 5), -1, 1);
    } else {
      this.kbSteer -= Math.sign(this.kbSteer) * Math.min(Math.abs(this.kbSteer), dt * 8);
    }

    let steer = this.kbSteer;
    let thr = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
    let brk = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
    let heldL = k.has('KeyQ') || k.has('KeyZ') || k.has('KeyJ');
    let heldR = k.has('KeyE') || k.has('KeyC') || k.has('KeyL');
    let block = k.has('KeyF');
    let wheelie = k.has('KeyR');
    let lookBack = k.has('KeyB');

    // Poll all connected gamepads cleanly without locking out secondary pads
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let nav = null;
    let chosen = null;
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const b = (i) => (p.buttons[i] ? p.buttons[i].value : 0);
      const ax0 = p.axes[0] || 0;
      const ax3 = p.axes[3] || 0;
      const active =
        Math.abs(ax0) > PAD_DZ ||
        Math.abs(p.axes[1] || 0) > 0.6 ||
        Math.abs(ax3) > 0.45 ||
        b(7) > 0.05 ||
        b(6) > 0.05 ||
        p.buttons.some((x) => x.pressed);
      if (active) {
        this.usingPad = true;
        this.activePad = p.index;
        chosen = p;
        break;
      }
      if (this.usingPad && p.index === this.activePad) chosen = p;
    }

    if (this.usingPad && !chosen) {
      this.padPrev.delete(this.activePad);
      for (const p of pads) {
        if (p && p.connected) {
          this.activePad = p.index;
          chosen = p;
          break;
        }
      }
      if (!chosen) {
        this.activePad = -1;
        this.usingPad = false;
      }
    }

    if (this.usingPad && chosen) {
      const p = chosen;
      const b = (i) => (p.buttons[i] ? p.buttons[i].value : 0);
      const rawX = p.axes[0] || 0;
      const sx =
        Math.abs(rawX) < PAD_DZ ? 0 : Math.sign(rawX) * clamp(((Math.abs(rawX) - PAD_DZ) / (1 - PAD_DZ)) * 1.08, 0, 1);
      if (sx) steer = sx;
      if (b(14) > 0.5) steer = -1;
      if (b(15) > 0.5) steer = 1;
      thr = Math.max(thr, b(7), b(12) > 0.5 ? 1 : 0);
      brk = Math.max(brk, b(6), b(13) > 0.5 ? 1 : 0);
      if (b(2) > 0.5 || b(4) > 0.5) heldL = true;
      if (b(1) > 0.5 || b(5) > 0.5) heldR = true;
      if (b(10) > 0.5) block = true;
      const ry = p.axes[3] || 0;
      if (ry < -0.55) wheelie = true;
      if (ry > 0.55 || b(11) > 0.5) lookBack = true;

      let prev = this.padPrev.get(p.index);
      if (!prev) {
        prev = [];
        this.padPrev.set(p.index, prev);
      }
      const map = this.enabled ? PAD_ONCE : PAD_MENU;
      for (let i = 0; i < p.buttons.length; i++) {
        const pressed = b(i) > 0.5;
        if (pressed && !prev[i] && map[i]) this.actions.add(map[i]);
        prev[i] = pressed;
      }
      if (!this.enabled) {
        const nx = p.axes[0] || 0,
          ny = p.axes[1] || 0;
        if (Math.abs(ny) > 0.6) nav = ny > 0 ? 'down' : 'up';
        else if (Math.abs(nx) > 0.6) nav = nx > 0 ? 'right' : 'left';
      }
    }
    // the stick moves through menus too, repeating while held
    this.navIn -= dt;
    if (nav && (nav !== this.navHeld || this.navIn <= 0)) {
      this.actions.add(nav);
      this.navIn = nav === this.navHeld ? 0.13 : 0.4;
    }
    this.navHeld = nav;

    const ts = this.touch;
    if (ts.id !== null) steer = ts.steer;
    if (ts.gas) thr = 1;
    if (ts.brake) brk = 1;
    if (ts.attackL) heldL = true;
    if (ts.attackR) heldR = true;
    if (ts.block) block = true;
    if (ts.wheelie) wheelie = true;
    if (ts.lookBack) lookBack = true;
    this.auto = this.autoGas && !brk && !thr;
    if (this.auto) thr = 1;
    if (!this.enabled) {
      steer = thr = brk = 0;
      heldL = heldR = block = wheelie = lookBack = false;
    }

    if (this.knob) {
      const kx = Math.round((ts.id !== null ? ts.steer : 0) * 46);
      if (kx !== this._knobX) {
        this._knobX = kx;
        this.knob.style.transform = `translateX(${kx}px)`;
      }
    }

    this._stepHoldAttack('L', heldL, dt);
    this._stepHoldAttack('R', heldR, dt);

    this.steer = steer;
    this.throttle = thr;
    this.brake = brk;
    this.block = block;
    this.wheelie = wheelie;
    this.lookBack = lookBack;
  }
}
