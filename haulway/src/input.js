// Keyboard, mouse, gamepad and touch, merged into one driving state plus one-shot actions.
import { clamp } from './util.js';

const KEYMAP = {
  KeyE: 'interact',
  Enter: 'interact',
  KeyF: 'interact',
  KeyV: 'camera',
  KeyM: 'map',
  KeyL: 'lights',
  KeyC: 'cruise',
  KeyQ: 'indL',
  KeyR: 'indR',
  KeyH: 'horn',
  KeyX: 'hazard',
  Escape: 'pause',
  KeyP: 'pause',
  Tab: 'map',
  Equal: 'cruiseUp',
  NumpadAdd: 'cruiseUp',
  Minus: 'cruiseDown',
  NumpadSubtract: 'cruiseDown',
  Digit1: 'cam1',
  Digit2: 'cam2',
  Digit3: 'cam3',
};

// controller buttons while driving, and while a menu is open
const PAD_DRIVE = {
  0: 'interact',
  2: 'lights',
  3: 'camera',
  4: 'indL',
  5: 'indR',
  8: 'map',
  9: 'pause',
  11: 'hazard',
  12: 'cruisePad',
  13: 'cruiseDown',
  14: 'indL',
  15: 'indR',
};
const PAD_MENU = { 0: 'ok', 1: 'back', 8: 'back', 9: 'back', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
const NAV_KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

export class Input {
  constructor(canvas, touchRoot) {
    this.keys = new Set();
    this.actions = new Set();
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.handbrake = false;
    this.analog = false;
    this.horn = false;
    this.lookX = 0;
    this.lookY = 0;
    this.zoom = 0;
    this.kbSteer = 0;
    this.kbThr = 0;
    this.kbBrk = 0;
    this.touch = matchMedia('(pointer: coarse)').matches;
    this.usingPad = false;
    this.padPrev = {}; // buttons held on each controller last frame
    this.navHeld = null; // menu direction held on the stick, and when it repeats
    this.navIn = 0;
    this.touchState = { steer: 0, steerId: null, x0: 0, gas: false, brake: false, horn: false };
    this.enabled = true; // driving; otherwise a menu has the keys

    addEventListener('keydown', (e) => {
      const field = e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT';
      this.usingPad = false;
      if (!this.enabled) {
        // menus: the browser handles Tab, Enter and Space; Escape works even in a field
        if (NAV_KEYS[e.code] && !field) {
          this.actions.add(NAV_KEYS[e.code]);
          e.preventDefault();
        } else if (e.code === 'Escape') this.actions.add('back');
        else if (!e.repeat && !field && KEYMAP[e.code] && !(e.code === 'Enter' && e.target.closest?.('button')))
          this.actions.add(KEYMAP[e.code]);
        return;
      }
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (!e.repeat && KEYMAP[e.code]) this.actions.add(KEYMAP[e.code]);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.release());

    // mouse drag looks around; wheel zooms
    let drag = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      drag = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      this.lookX += (e.clientX - drag.x) * 0.006;
      this.lookY += (e.clientY - drag.y) * 0.004;
      drag = { x: e.clientX, y: e.clientY };
    });
    const end = () => {
      drag = null;
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener(
      'wheel',
      (e) => {
        this.zoom += Math.sign(e.deltaY);
        e.preventDefault();
      },
      { passive: false },
    );

    if (touchRoot) this.bindTouch(touchRoot, canvas);
  }

  bindTouch(root, canvas) {
    const ts = this.touchState;
    const wheelZone = root.querySelector('#tWheel');
    this.wheelImg = root.querySelector('#tWheelImg');
    this.pedals = root.querySelectorAll('#tPedals button');
    wheelZone.addEventListener('pointerdown', (e) => {
      ts.steerId = e.pointerId;
      ts.x0 = e.clientX;
      wheelZone.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    wheelZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== ts.steerId) return;
      ts.steer = clamp((e.clientX - ts.x0) / 95, -1, 1);
    });
    const release = (e) => {
      if (e.pointerId === ts.steerId) {
        ts.steerId = null;
        ts.steer = 0;
      }
    };
    wheelZone.addEventListener('pointerup', release);
    wheelZone.addEventListener('pointercancel', release);
    const hold = (el, key) => {
      el.addEventListener('pointerdown', (e) => {
        ts[key] = true;
        el.classList.add('on');
        el.setPointerCapture(e.pointerId);
        e.preventDefault();
      });
      const up = () => {
        ts[key] = false;
        el.classList.remove('on');
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    };
    hold(root.querySelector('#tGas'), 'gas');
    hold(root.querySelector('#tBrake'), 'brake');
    hold(root.querySelector('#tHorn'), 'horn');
    for (const el of root.querySelectorAll('[data-act]')) {
      el.addEventListener('pointerdown', (e) => {
        this.actions.add(el.dataset.act);
        e.preventDefault();
        e.stopPropagation();
      });
    }
    // drag on empty screen to look around
    let look = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') look = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!look || look.id !== e.pointerId) return;
      this.lookX += (e.clientX - look.x) * 0.008;
      this.lookY += (e.clientY - look.y) * 0.005;
      look.x = e.clientX;
      look.y = e.clientY;
    });
    const endLook = (e) => {
      if (look && look.id === e.pointerId) look = null;
    };
    canvas.addEventListener('pointerup', endLook);
    canvas.addEventListener('pointercancel', endLook);
  }

  take(name) {
    if (this.actions.has(name)) {
      this.actions.delete(name);
      return true;
    }
    return false;
  }
  clearActions() {
    this.actions.clear();
  }
  // let go of everything (the window lost focus, or a menu opened under the player's fingers)
  release() {
    this.keys.clear();
    Object.assign(this.touchState, { steer: 0, steerId: null, gas: false, brake: false, horn: false });
    for (const p of this.pedals || []) p.classList.remove('on');
  }

  update(dt) {
    const k = this.keys;
    // keyboard: smoothed so taps make small corrections
    const left = k.has('KeyA') || k.has('ArrowLeft'),
      right = k.has('KeyD') || k.has('ArrowRight');
    const kt = (right ? 1 : 0) - (left ? 1 : 0);
    if (kt !== 0)
      this.kbSteer = clamp(this.kbSteer + kt * dt * (Math.sign(kt) !== Math.sign(this.kbSteer) ? 4 : 1.8), -1, 1);
    else this.kbSteer -= Math.sign(this.kbSteer) * Math.min(Math.abs(this.kbSteer), dt * 3.2);
    const gas = k.has('KeyW') || k.has('ArrowUp'),
      brk = k.has('KeyS') || k.has('ArrowDown');
    this.kbThr = clamp(this.kbThr + (gas ? dt * 3 : -dt * 6), 0, 1);
    this.kbBrk = clamp(this.kbBrk + (brk ? dt * 3.5 : -dt * 8), 0, 1);

    let steer = this.kbSteer,
      thr = this.kbThr,
      br = this.kbBrk,
      analog = false;
    let hand = k.has('Space'),
      horn = k.has('KeyH');

    // gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let nav = null;
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const b = (i) => (p.buttons[i] ? p.buttons[i].value : 0);
      const ax = (i) => {
        const v = p.axes[i] || 0;
        return Math.abs(v) < 0.08 ? 0 : v;
      };
      const sx = ax(0),
        rt = b(7),
        lt = b(6);
      const any =
        Math.abs(sx) > 0 || Math.abs(ax(1)) > 0.5 || rt > 0.05 || lt > 0.05 || p.buttons.some((x) => x.pressed);
      if (any) this.usingPad = p.index;
      if (this.usingPad !== p.index) continue;
      const prev = (this.padPrev[p.index] ||= []);
      p.buttons.forEach((x, i) => {
        const pressed = x.value > 0.5;
        const act = (this.enabled ? PAD_DRIVE : PAD_MENU)[i];
        if (pressed && !prev[i] && act) this.actions.add(act);
        prev[i] = pressed;
      });
      if (!this.enabled) {
        if (Math.abs(p.axes[0]) > 0.6) nav = p.axes[0] > 0 ? 'right' : 'left';
        if (Math.abs(p.axes[1]) > 0.6) nav = p.axes[1] > 0 ? 'down' : 'up';
        break;
      }
      if (Math.abs(sx) > 0) {
        steer = Math.sign(sx) * sx * sx;
        analog = true;
      }
      thr = Math.max(thr, rt);
      br = Math.max(br, lt);
      hand = hand || b(1) > 0.5;
      horn = horn || b(10) > 0.5;
      this.lookX += ax(2) * 0.05;
      this.lookY += ax(3) * 0.03;
      break;
    }
    // the stick moves through menus too, repeating while held
    this.navIn -= dt;
    if (nav && (nav !== this.navHeld || this.navIn <= 0)) {
      this.actions.add(nav);
      this.navIn = nav === this.navHeld ? 0.13 : 0.4;
    }
    this.navHeld = nav;
    // touch
    const ts = this.touchState;
    if (ts.steerId !== null || ts.gas || ts.brake) {
      if (ts.steerId !== null) {
        steer = ts.steer;
        analog = true;
      }
      if (ts.gas) thr = 1;
      if (ts.brake) br = 1;
    }
    horn = horn || ts.horn;
    const turn = Math.round(ts.steer * 120);
    if (this.wheelImg && turn !== this.wheelTurn) {
      this.wheelTurn = turn;
      this.wheelImg.style.transform = `rotate(${turn}deg)`;
    }

    if (!this.enabled) {
      steer = 0;
      thr = 0;
      br = 0;
      hand = false;
      horn = false;
    }
    this.steer = steer;
    this.throttle = thr;
    this.brake = br;
    this.handbrake = hand;
    this.analog = analog;
    this.horn = horn;
  }

  consumeLook() {
    const r = { x: this.lookX, y: this.lookY, zoom: this.zoom };
    this.lookX = this.lookY = this.zoom = 0;
    return r;
  }
}
