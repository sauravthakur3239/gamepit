// Every action a player can perform, its default bindings on keyboard/mouse and controller,
// and the "feel" settings (sensitivity, dead zone, aim smoothing, aim assist, touch layout...).
// Saved in localStorage as js_controls. Input, TouchControls and the Controls screen all read
// the one live `controls` object, so a change applies on the very next frame.

// group: heading on the Controls screen. pad:false = not offered for controllers.
export const ACTIONS = [
  { id: 'left', name: 'Move left', group: 'Movement', hold: true },
  { id: 'right', name: 'Move right', group: 'Movement', hold: true },
  { id: 'jet', name: 'Jetpack', group: 'Movement', hold: true },
  { id: 'down', name: 'Drop through floor', group: 'Movement', hold: true },
  { id: 'fire', name: 'Fire', group: 'Combat', hold: true },
  { id: 'zoom', name: 'Scope (sniper)', group: 'Combat', hold: true },
  { id: 'reload', name: 'Reload', group: 'Combat' },
  { id: 'melee', name: 'Melee', group: 'Combat' },
  { id: 'grenade', name: 'Throw grenade', group: 'Combat' },
  { id: 'nade', name: 'Switch grenade type', group: 'Combat' },
  { id: 'swap', name: 'Swap weapon', group: 'Weapons' },
  { id: 'slot0', name: 'Main weapon', group: 'Weapons' },
  { id: 'slot1', name: 'Sidearm', group: 'Weapons' },
  { id: 'pickup', name: 'Pick up weapon', group: 'Weapons' },
  { id: 'score', name: 'Scoreboard (hold)', group: 'Other', hold: true },
  { id: 'chat', name: 'Chat', group: 'Other', pad: false },
  { id: 'menu', name: 'Menu / pause', group: 'Other' },
  { id: 'perf', name: 'FPS / network stats', group: 'Other' },
];
export const ACTION = Object.fromEntries(ACTIONS.map((a) => [a.id, a]));

// Codes are KeyboardEvent.code, plus Mouse0..4 (buttons) and Wheel. Pad entries are
// W3C "standard" gamepad button indexes. Two slots per action; null = empty.
const DEF_KB = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jet: ['KeyW', 'Space'],
  down: ['KeyS', 'ArrowDown'],
  fire: ['Mouse0', null],
  zoom: ['Mouse2', 'ShiftLeft'],
  reload: ['KeyR', null],
  melee: ['KeyF', null],
  grenade: ['KeyG', null],
  nade: ['KeyH', 'Digit3'],
  swap: ['KeyQ', 'Wheel'],
  slot0: ['Digit1', null],
  slot1: ['Digit2', null],
  pickup: ['KeyE', null],
  score: ['Tab', null],
  chat: ['Enter', 'KeyT'],
  menu: ['Escape', null],
  perf: ['F3', null],
};
const DEF_PAD = {
  left: [14, null],
  right: [15, null],
  jet: [0, null],
  down: [13, null],
  fire: [7, null],
  zoom: [6, null],
  reload: [2, null],
  melee: [1, 11],
  grenade: [4, null],
  nade: [12, null],
  swap: [5, null],
  slot0: [null, null],
  slot1: [null, null],
  pickup: [3, null],
  score: [8, null],
  menu: [9, null],
  perf: [null, null],
};
// The first slot of these can't be changed, so the menu is always reachable.
export const FIXED = { kbm: { menu: 'Escape' }, pad: { menu: 9 } };

export const FEEL_DEFAULTS = {
  mouseMode: 'cursor',
  mouseSens: 1,
  padMove: 1,
  padSmooth: 0,
  padAssist: 2,
  padStickFire: true,
  padFire: 0.9,
  padDead: 0.22,
  padSwap: false,
  padVibe: true,
  touchMove: 1,
  touchStick: 1,
  touchSmooth: 0,
  touchAssist: 2,
  touchStickFire: true,
  touchFire: 0.75,
  tapFire: true,
  touchBtn: 1,
  touchAlpha: 1,
  touchVibe: true,
};
// aim assist levels: how close (radians) a target must be, and how hard aim is pulled toward it
export const ASSIST = [null, { cone: 0.1, pull: 0.25 }, { cone: 0.16, pull: 0.45 }, { cone: 0.22, pull: 0.65 }];
// aim smoothing levels: how fast (per second) aim catches up with the stick; 0 = instant
export const SMOOTH = [0, 28, 16, 9];

const KEY = 'js_controls';
const listeners = new Set();
export const controls = load();

function slots(saved, def) {
  const out = Array.isArray(saved) ? saved.slice(0, 2) : (def || [null, null]).slice();
  while (out.length < 2) out.push(null);
  return out.map((v) => (v === undefined ? null : v));
}

function load() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    /* storage unavailable */
  }
  const c = { kbm: {}, pad: {}, feel: { ...FEEL_DEFAULTS, ...(saved?.feel || {}) } };
  for (const a of ACTIONS) {
    c.kbm[a.id] = slots(saved?.kbm?.[a.id], DEF_KB[a.id]);
    if (a.pad !== false) c.pad[a.id] = slots(saved?.pad?.[a.id], DEF_PAD[a.id]);
  }
  c.kbm.menu[0] = FIXED.kbm.menu;
  c.pad.menu[0] = FIXED.pad.menu;
  if (!saved) {
    // carry over the two control options that used to live in the pause menu
    try {
      const old = JSON.parse(localStorage.getItem('js_settings') || '{}');
      if (old.assist === false) c.feel.padAssist = c.feel.touchAssist = 0;
      if (old.stickFire === false) c.feel.padStickFire = c.feel.touchStickFire = false;
    } catch {
      /* storage unavailable */
    }
  }
  return c;
}

export function saveControls() {
  try {
    localStorage.setItem(KEY, JSON.stringify(controls));
  } catch {
    /* storage unavailable */
  }
  for (const fn of listeners) fn(controls);
}
export const onControlsChange = (fn) => {
  listeners.add(fn);
};

export function setFeel(k, v) {
  controls.feel[k] = v;
  saveControls();
}

// Put `code` on action/slot. Any other action that used it loses it; returns those action ids.
export function setBinding(dev, action, slot, code) {
  const map = controls[dev],
    moved = [];
  if (code !== null) {
    for (const [id, arr] of Object.entries(map)) {
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] !== code || (id === action && i === slot)) continue;
        if (FIXED[dev][id] === code && i === 0) return { refused: id }; // e.g. Esc stays on Menu
        arr[i] = null;
        moved.push(id);
      }
    }
  }
  map[action][slot] = code;
  saveControls();
  return { moved };
}

export function resetControls(dev) {
  if (dev === 'kbm') for (const a of ACTIONS) controls.kbm[a.id] = DEF_KB[a.id].slice();
  if (dev === 'pad') for (const a of ACTIONS) if (a.pad !== false) controls.pad[a.id] = DEF_PAD[a.id].slice();
  const pre = { kbm: 'mouse', pad: 'pad', touch: 'touch' }[dev];
  for (const k of Object.keys(FEEL_DEFAULTS))
    if (k.startsWith(pre) || (dev === 'touch' && k === 'tapFire')) controls.feel[k] = FEEL_DEFAULTS[k];
  saveControls();
}

// ------------------------------------------------------------------ labels
const KEY_NAMES = {
  Space: 'Space',
  Enter: 'Enter',
  Tab: 'Tab',
  Escape: 'Esc',
  Backspace: 'Backspace',
  CapsLock: 'Caps Lock',
  ShiftLeft: 'Left Shift',
  ShiftRight: 'Right Shift',
  ControlLeft: 'Left Ctrl',
  ControlRight: 'Right Ctrl',
  AltLeft: 'Left Alt',
  AltRight: 'Right Alt',
  MetaLeft: 'Left ⌘/Win',
  MetaRight: 'Right ⌘/Win',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Insert: 'Insert',
  Delete: 'Delete',
  Home: 'Home',
  End: 'End',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  NumpadEnter: 'Num Enter',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
  Mouse0: 'Left click',
  Mouse1: 'Middle click',
  Mouse2: 'Right click',
  Mouse3: 'Mouse back',
  Mouse4: 'Mouse forward',
  Wheel: 'Mouse wheel',
};
const SHORT = {
  Mouse0: 'LMB',
  Mouse1: 'MMB',
  Mouse2: 'RMB',
  Mouse3: 'M4',
  Mouse4: 'M5',
  Wheel: 'Wheel',
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl',
  AltLeft: 'Alt',
  AltRight: 'Alt',
};
export function keyLabel(code, short = false) {
  if (code == null) return '';
  if (short && SHORT[code]) return SHORT[code];
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}

export const padFamily = (id) =>
  /054c|playstation|dualshock|dualsense|wireless controller/i.test(id || '') ? 'ps' : 'xbox';
const PADN = {
  xbox: [
    'A',
    'B',
    'X',
    'Y',
    'LB',
    'RB',
    'LT',
    'RT',
    'View',
    'Menu',
    'LS click',
    'RS click',
    'D-pad ↑',
    'D-pad ↓',
    'D-pad ←',
    'D-pad →',
    'Guide',
  ],
  ps: [
    '✕',
    '○',
    '□',
    '△',
    'L1',
    'R1',
    'L2',
    'R2',
    'Share',
    'Options',
    'L3',
    'R3',
    'D-pad ↑',
    'D-pad ↓',
    'D-pad ←',
    'D-pad →',
    'PS',
  ],
};
const PAD_SHORT = { xbox: { 0: 'Ⓐ', 1: 'Ⓑ', 2: 'Ⓧ', 3: 'Ⓨ', 10: 'L3', 11: 'R3' }, ps: {} };
export function padLabel(i, fam = 'xbox', short = false) {
  if (i == null) return '';
  if (short && PAD_SHORT[fam][i]) return PAD_SHORT[fam][i];
  return PADN[fam][i] ?? `Button ${i}`;
}
// colour hint for face buttons on the Controls screen
export const padTone = (i, fam) =>
  i > 3 ? '' : fam === 'ps' ? ['ps-x', 'ps-o', 'ps-s', 'ps-t'][i] : ['xb-a', 'xb-b', 'xb-x', 'xb-y'][i];

// First bound control for an action, for HUD prompts like "RELOAD [R]".
export function bindLabel(action, dev, fam) {
  if (dev === 'pad') {
    const b = controls.pad[action]?.find((v) => v != null);
    return b == null ? '' : padLabel(b, fam, true);
  }
  const k = controls.kbm[action]?.find((v) => v != null);
  return k == null ? '' : keyLabel(k, true);
}
