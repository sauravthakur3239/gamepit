// Mouse + keyboard on PC; touch drag, buttons and phone tilt (gyroscope) on phones.
import * as THREE from 'three';

const q = new THREE.Quaternion();
const q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // camera looks out of the back of the phone
const q0 = new THREE.Quaternion();
const euler = new THREE.Euler();
const zee = new THREE.Vector3(0, 0, 1);
const fwd = new THREE.Vector3();
const DEG = Math.PI / 180;

function screenAngle() {
  if (screen.orientation && typeof screen.orientation.angle === 'number') return screen.orientation.angle;
  return typeof window.orientation === 'number' ? window.orientation : 0;
}

export class Input {
  constructor(canvas, touchLayer) {
    this.canvas = canvas;
    this.layer = touchLayer;
    this.mouseLook = { x: 0, y: 0 }; // pixels (game scales by zoom)
    this.dragLook = { x: 0, y: 0 }; // pixels from touch drag
    this.gyroLook = { x: 0, y: 0 }; // radians from phone tilt
    this.events = [];
    this.breath = false;
    this.gyroOn = false;
    this.gyroSeen = false;
    this.locked = false;
    this.enabled = false; // only while aiming
    // phones and tablets: their main pointer is a finger (touchscreen laptops keep mouse controls)
    this.touch = matchMedia('(pointer: coarse)').matches;
    this.lastGyro = null;
    this.aimPointer = null;

    // --- mouse / keyboard ---
    // If the browser refuses pointer lock, fall back to: drag to aim, click (without dragging) to fire.
    this.lockFailed = false;
    this.clickLock = false; // the pending lock request came from a click on the game
    this.unlockedAt = -1e9;
    this.wheelAt = 0;
    this.drag = null;
    const mouseDown = (e) => {
      if (!this.enabled) {
        this.events.push('skip');
        return;
      }
      if (e.button === 2) {
        this.events.push('zoom');
        return;
      }
      if (e.button !== 0) return;
      if (this.locked) {
        this.events.push('fire');
        return;
      }
      if (!this.lockFailed && !this.touch) {
        this.requestLock(true);
        return;
      }
      this.drag = { x: e.clientX, y: e.clientY, moved: false };
    };
    canvas.addEventListener('mousedown', mouseDown);
    addEventListener('mousemove', (e) => {
      const d = this.drag;
      if (!d || this.locked) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) d.moved = true;
      if (d.moved) {
        this.dragLook.x += e.movementX;
        this.dragLook.y += e.movementY;
      }
    });
    addEventListener('mouseup', (e) => {
      const d = this.drag;
      this.drag = null;
      if (d && !d.moved && e.button === 0 && this.enabled) this.events.push('fire');
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === canvas;
      if (was && !this.locked) {
        this.unlockedAt = performance.now();
        this.events.push('unlocked');
      }
    });
    document.addEventListener('pointerlockerror', () => this.lockRefused()); // browsers without a promise
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseLook.x += e.movementX;
      this.mouseLook.y += e.movementY;
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        // a trackpad sends dozens of these per swipe: one zoom step at a time
        const now = performance.now();
        if (now - this.wheelAt < 180 || Math.abs(e.deltaY) < 2) return;
        this.wheelAt = now;
        this.events.push(e.deltaY < 0 ? 'zoomIn' : 'zoomOut');
      },
      { passive: false },
    );
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (e.key === 'Shift') this.breath = true;
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        this.events.push('pause');
        return;
      }
      if (!this.enabled) {
        if (e.code === 'Space' || e.key === 'Enter') this.events.push('skip');
        if (e.key === 'r' || e.key === 'R') this.events.push('restart');
        return;
      }
      if (e.code === 'Space') {
        this.events.push('fire');
        e.preventDefault();
      }
      if (e.key === 'z' || e.key === 'Z' || e.key === 'q' || e.key === 'Q') this.events.push('zoom');
      if (e.key === 'r' || e.key === 'R') this.events.push('restart');
    });
    addEventListener('keyup', (e) => {
      if (e.key === 'Shift') this.breath = false;
    });
    addEventListener('blur', () => {
      this.breath = false;
    });

    // --- touch: one finger aims (drag) and, with tilt on, tapping the screen fires ---
    touchLayer.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') {
        mouseDown(e);
        return;
      }
      if (!this.enabled) {
        this.events.push('skip');
        return;
      }
      if (this.aimPointer) return;
      this.aimPointer = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
      if (this.gyroOn) this.breath = true;
      try {
        touchLayer.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    });
    touchLayer.addEventListener('pointermove', (e) => {
      const p = this.aimPointer;
      if (!p || p.id !== e.pointerId) return;
      if (Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 22) p.moved = true;
      if (p.moved) {
        this.dragLook.x += e.clientX - p.x;
        this.dragLook.y += e.clientY - p.y;
      }
      p.x = e.clientX;
      p.y = e.clientY;
    });
    const end = (e) => {
      const p = this.aimPointer;
      if (!p || p.id !== e.pointerId) return;
      this.aimPointer = null;
      if (this.gyroOn) {
        this.breath = false;
        if (!p.moved && e.type === 'pointerup' && this.enabled) this.events.push('fire');
      }
    };
    touchLayer.addEventListener('pointerup', end);
    touchLayer.addEventListener('pointercancel', end);

    addEventListener('deviceorientation', (e) => this.onOrientation(e));
  }

  // A refusal only counts when it answers a click on the game: browsers also refuse without a recent click (resuming
  // with Esc) and for a moment after Esc released the mouse. Then the next click simply asks again.
  requestLock(fromClick = false) {
    this.clickLock = fromClick;
    try {
      const p = this.canvas.requestPointerLock();
      if (p && p.catch) p.catch(() => this.lockRefused());
    } catch {
      this.lockRefused();
    }
  }

  lockRefused() {
    if (!this.clickLock || this.lockFailed || performance.now() - this.unlockedAt < 1500) return;
    this.lockFailed = true;
    this.events.push('dragmode');
  }

  // Waiting for a click before the mouse can aim?
  get needsClick() {
    return !this.touch && !this.locked && !this.lockFailed;
  }

  exitLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  // Must be called from a tap (iPhone only shows its permission prompt after a user gesture).
  async enableGyro() {
    const DOE = window.DeviceOrientationEvent;
    if (!DOE) return false;
    if (typeof DOE.requestPermission === 'function') {
      try {
        if ((await DOE.requestPermission()) !== 'granted') return false;
      } catch {
        return false;
      }
    }
    this.gyroOn = true;
    this.lastGyro = null;
    // wait briefly for a reading: desktops "support" the event but never send data
    for (let i = 0; i < 15 && !this.gyroSeen; i++) await new Promise((r) => setTimeout(r, 50));
    if (!this.gyroSeen) this.gyroOn = false;
    return this.gyroOn;
  }

  disableGyro() {
    this.gyroOn = false;
    this.breath = false;
  }

  onOrientation(e) {
    if (e.alpha == null && e.beta == null) return;
    this.gyroSeen = true;
    if (!this.gyroOn) return;
    euler.set((e.beta || 0) * DEG, (e.alpha || 0) * DEG, -(e.gamma || 0) * DEG, 'YXZ');
    q.setFromEuler(euler);
    q.multiply(q1);
    q.multiply(q0.setFromAxisAngle(zee, -screenAngle() * DEG));
    fwd.set(0, 0, -1).applyQuaternion(q);
    const yaw = Math.atan2(-fwd.x, -fwd.z);
    const pitch = Math.asin(THREE.MathUtils.clamp(fwd.y, -1, 1));
    if (this.lastGyro && Math.abs(fwd.y) < 0.97) {
      let dy = yaw - this.lastGyro.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const dp = pitch - this.lastGyro.pitch;
      // ignore sudden jumps (sensor glitches or the phone flipping over)
      if (Math.abs(dy) < 0.5 && Math.abs(dp) < 0.5) {
        this.gyroLook.x += dy;
        this.gyroLook.y += dp;
      }
    }
    this.lastGyro = { yaw, pitch };
  }

  take() {
    const out = {
      mouse: { ...this.mouseLook },
      drag: { ...this.dragLook },
      gyro: { ...this.gyroLook },
      events: this.events.splice(0),
    };
    this.mouseLook.x = this.mouseLook.y = this.dragLook.x = this.dragLook.y = this.gyroLook.x = this.gyroLook.y = 0;
    return out;
  }
}
