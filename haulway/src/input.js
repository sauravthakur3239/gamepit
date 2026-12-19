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
    this.padPrev = [];
    this.touchState = { steer: 0, steerId: null, x0: 0, gas: false, brake: false, horn: false };
    this.enabled = true;

    addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (!e.repeat && KEYMAP[e.code]) this.actions.add(KEYMAP[e.code]);
      this.keys.add(e.code);
      this.usingPad = false;
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());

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
    const wheelImg = root.querySelector('#tWheelImg');
    this.wheelImg = wheelImg;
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
      const any = Math.abs(sx) > 0 || rt > 0.05 || lt > 0.05 || p.buttons.some((x) => x.pressed);
      if (any) this.usingPad = true;
      if (!this.usingPad) continue;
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
      const map = {
        0: 'interact',
        2: 'lights',
        3: 'camera',
        4: 'indL',
        5: 'indR',
        9: 'pause',
        8: 'map',
        12: 'cruise',
        13: 'cruiseDown',
        14: 'indL',
        15: 'indR',
        11: 'hazard',
      };
      for (const i in map) {
        const pressed = b(i) > 0.5;
        if (pressed && !this.padPrev[i]) this.actions.add(map[i]);
        this.padPrev[i] = pressed;
      }
      break;
    }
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
    if (this.wheelImg) this.wheelImg.style.transform = `rotate(${(ts.steerId !== null ? ts.steer : 0) * 120}deg)`;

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
