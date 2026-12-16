// Keyboard, gamepad and touch merged into one riding state plus one-shot actions (attacks, nitro, menus).
import { clamp } from './sim/util.js';

const KEYMAP = {
  KeyQ: 'attackL',
  KeyZ: 'attackL',
  KeyJ: 'attackL',
  KeyE: 'attackR',
  KeyC: 'attackR',
  KeyL: 'attackR',
  KeyX: 'kick',
  KeyK: 'kick',
  Space: 'nitro',
  ShiftLeft: 'nitro',
  ShiftRight: 'nitro',
  Escape: 'pause',
  KeyP: 'pause',
  KeyV: 'cam',
  KeyM: 'mirror',
  Enter: 'confirm',
};
const PAD = { 0: 'kick', 1: 'attackR', 2: 'attackL', 3: 'nitro', 4: 'attackL', 5: 'attackR', 8: 'cam', 9: 'pause' };

export class Input {
  constructor(touchRoot) {
    this.keys = new Set();
    this.actions = new Set();
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.kbSteer = 0;
    this.padPrev = [];
    this.usingPad = false;
    this.autoGas = false;
    this.touch = { steer: 0, id: null, x0: 0, gas: false, brake: false };
    addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (!e.repeat && KEYMAP[e.code]) this.actions.add(KEYMAP[e.code]);
      this.keys.add(e.code);
      this.usingPad = false;
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    if (touchRoot) this.bindTouch(touchRoot);
  }

  bindTouch(root) {
    const ts = this.touch;
    const pad = root.querySelector('#tSteer');
    const knob = root.querySelector('#tKnob');
    this.knob = knob;
    pad.addEventListener('pointerdown', (e) => {
      ts.id = e.pointerId;
      ts.x0 = e.clientX;
      ts.steer = 0;
      pad.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    pad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== ts.id) return;
      ts.steer = clamp((e.clientX - ts.x0) / 70, -1, 1);
    });
    const release = (e) => {
      if (e.pointerId !== ts.id) return;
      ts.id = null;
      ts.steer = 0;
    };
    pad.addEventListener('pointerup', release);
    pad.addEventListener('pointercancel', release);
    for (const el of root.querySelectorAll('[data-hold]')) {
      const key = el.dataset.hold;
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
    }
    for (const el of root.querySelectorAll('[data-act]')) {
      el.addEventListener('pointerdown', (e) => {
        this.actions.add(el.dataset.act);
        el.classList.add('on');
        setTimeout(() => el.classList.remove('on'), 120);
        e.preventDefault();
      });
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

  update(dt) {
    const k = this.keys;
    const left = k.has('KeyA') || k.has('ArrowLeft'),
      right = k.has('KeyD') || k.has('ArrowRight');
    const dir = (right ? 1 : 0) - (left ? 1 : 0);
    if (dir)
      this.kbSteer = clamp(this.kbSteer + dir * dt * (Math.sign(dir) !== Math.sign(this.kbSteer) ? 9 : 5), -1, 1);
    else this.kbSteer -= Math.sign(this.kbSteer) * Math.min(Math.abs(this.kbSteer), dt * 8);
    let steer = this.kbSteer;
    let thr = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
    let brk = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const b = (i) => (p.buttons[i] ? p.buttons[i].value : 0);
      const sx = Math.abs(p.axes[0] || 0) < 0.12 ? 0 : p.axes[0];
      if (sx || b(7) > 0.05 || b(6) > 0.05 || p.buttons.some((x) => x.pressed)) this.usingPad = true;
      if (!this.usingPad) continue;
      if (sx) steer = Math.sign(sx) * Math.min(1, Math.abs(sx) * 1.15);
      if (b(14) > 0.5) steer = -1;
      if (b(15) > 0.5) steer = 1;
      thr = Math.max(thr, b(7), b(12) > 0.5 ? 1 : 0);
      brk = Math.max(brk, b(6), b(13) > 0.5 ? 1 : 0);
      for (const i in PAD) {
        const pressed = b(i) > 0.5;
        if (pressed && !this.padPrev[i]) this.actions.add(PAD[i]);
        this.padPrev[i] = pressed;
      }
      break;
    }

    const ts = this.touch;
    if (ts.id !== null) steer = ts.steer;
    if (ts.gas) thr = 1;
    if (ts.brake) brk = 1;
    if (this.autoGas && !brk) thr = 1;
    if (this.knob) this.knob.style.transform = `translateX(${(ts.id !== null ? ts.steer : 0) * 46}px)`;

    this.steer = steer;
    this.throttle = thr;
    this.brake = brk;
  }
}
