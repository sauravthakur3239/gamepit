// The Controls screen: one tab per device (keyboard & mouse, controller, touch).
// Each tab has its sensitivity / feel settings and the full list of actions; keyboard and
// controller actions can be rebound by clicking a box and pressing the new key or button.
import {
  controls,
  ACTIONS,
  FIXED,
  setFeel,
  setBinding,
  resetControls,
  keyLabel,
  padLabel,
  padFamily,
  padTone,
  onControlsChange,
} from './controls.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const pct = (v) => Math.round(v * 100) + '%';
const times = (v) => (+v).toFixed(2).replace(/0$/, '') + '×';
const ASSIST_OPTS = [
  [0, 'Off'],
  [1, 'Low'],
  [2, 'Normal'],
  [3, 'High'],
];
const SMOOTH_OPTS = [
  [0, 'Off (instant)'],
  [1, 'Low'],
  [2, 'Medium'],
  [3, 'High'],
];

// Settings rows per tab. when(): row is only usable if this returns true (otherwise shown dimmed with `off`).
const FEEL = {
  kbm: [
    {
      k: 'mouseMode',
      type: 'select',
      name: 'Mouse aim',
      desc: 'Cursor follows your computer’s mouse speed. Locked keeps the mouse inside the game and uses the sensitivity setting.',
      opts: [
        ['cursor', 'Cursor'],
        ['locked', 'Locked'],
      ],
    },
    {
      k: 'mouseSens',
      type: 'range',
      name: 'Mouse sensitivity',
      min: 0.2,
      max: 3,
      step: 0.05,
      fmt: times,
      when: (f) => f.mouseMode === 'locked',
      off: 'Set “Mouse aim” to Locked to use this. In Cursor mode your computer’s mouse speed applies.',
    },
  ],
  pad: [
    {
      k: 'padMove',
      type: 'range',
      name: 'Move stick sensitivity',
      desc: 'Higher = less push needed to run and to jet.',
      min: 0.5,
      max: 2,
      step: 0.05,
      fmt: times,
    },
    {
      k: 'padSmooth',
      type: 'select',
      name: 'Aim smoothing',
      desc: 'Steadier aim that turns a little slower.',
      opts: SMOOTH_OPTS,
    },
    {
      k: 'padAssist',
      type: 'select',
      name: 'Aim assist',
      desc: 'Gently pulls your aim onto enemies near the crosshair.',
      opts: ASSIST_OPTS,
    },
    { k: 'padStickFire', type: 'check', name: 'Fire by pushing the aim stick to the edge' },
    {
      k: 'padFire',
      type: 'range',
      name: 'Fire push',
      desc: 'How far to push the aim stick before it shoots.',
      min: 0.5,
      max: 1,
      step: 0.05,
      fmt: pct,
      when: (f) => f.padStickFire,
      off: 'Turn on “Fire by pushing the aim stick” to use this.',
    },
    {
      k: 'padDead',
      type: 'range',
      name: 'Stick dead zone',
      desc: 'Raise it if your player drifts with the stick untouched.',
      min: 0.05,
      max: 0.4,
      step: 0.01,
      fmt: pct,
    },
    { k: 'padSwap', type: 'check', name: 'Swap sticks (aim with left, move with right)' },
    { k: 'padVibe', type: 'check', name: 'Vibration' },
  ],
  touch: [
    {
      k: 'touchMove',
      type: 'range',
      name: 'Move stick sensitivity',
      desc: 'Higher = less thumb travel to run and to jet.',
      min: 0.5,
      max: 2,
      step: 0.05,
      fmt: times,
    },
    { k: 'touchStick', type: 'range', name: 'Stick size', min: 0.75, max: 1.3, step: 0.05, fmt: pct },
    {
      k: 'touchSmooth',
      type: 'select',
      name: 'Aim smoothing',
      desc: 'Steadier aim that turns a little slower.',
      opts: SMOOTH_OPTS,
    },
    {
      k: 'touchAssist',
      type: 'select',
      name: 'Aim assist',
      desc: 'Gently pulls your aim onto enemies near the crosshair.',
      opts: ASSIST_OPTS,
    },
    { k: 'touchStickFire', type: 'check', name: 'Fire by pushing the aim stick to the edge' },
    {
      k: 'touchFire',
      type: 'range',
      name: 'Fire push',
      desc: 'How far to drag the aim stick before it shoots.',
      min: 0.4,
      max: 1,
      step: 0.05,
      fmt: pct,
      when: (f) => f.touchStickFire,
      off: 'Turn on “Fire by pushing the aim stick” to use this.',
    },
    { k: 'tapFire', type: 'check', name: 'Quick tap on the right side fires one shot' },
    { k: 'touchBtn', type: 'range', name: 'Button size', min: 0.8, max: 1.3, step: 0.05, fmt: pct },
    { k: 'touchAlpha', type: 'range', name: 'Controls opacity', min: 0.3, max: 1, step: 0.05, fmt: pct },
    { k: 'touchVibe', type: 'check', name: 'Vibration (Android)' },
  ],
};

// Touch can't be remapped (the buttons are their own labels), so its tab lists what each one does.
const TOUCH_MAP = [
  [
    'Left thumb',
    'Move · push up or diagonally to jetpack that way · in the air, push fully any way to jet · pull down to drop',
  ],
  ['Right thumb', 'Aim · push to the edge to fire · quick tap fires one shot'],
  ['💣', 'Throw grenade'],
  ['⇵', 'Switch grenade type (small button on 💣)'],
  ['⟳', 'Reload'],
  ['⇄', 'Swap weapon'],
  ['👊', 'Melee'],
  ['✋', 'Pick up weapon (glows when you can)'],
  ['🔭', 'Scope (hold; sniper only)'],
  ['🏆', 'Scoreboard (hold)'],
  ['💬', 'Chat'],
  ['⏸', 'Menu / pause'],
];
const PAD_STICKS = [
  [
    'Left stick',
    'Move · push up or diagonally to jetpack that way · in the air, push fully any way to jet · pull down to drop',
  ],
  ['Right stick', 'Aim · push to the edge to fire (if turned on above)'],
];

let input = null,
  tab = 'kbm',
  cap = null,
  onClose = null,
  padTick = 0;
export const controlsOpen = () => !$('controls').classList.contains('hidden');
export const controlsCapturing = () => !!cap;

export function setupControlsUI(inp) {
  input = inp;
  for (const b of document.querySelectorAll('#ctlTabs button'))
    b.onclick = () => {
      stopCapture();
      tab = b.dataset.tab;
      render();
    };
  $('ctlClose').onclick = () => closeControls();
  $('ctlReset').onclick = () => {
    stopCapture();
    resetControls(tab);
    hint(`${tabName(tab)} controls reset to defaults.`);
    render();
  };
  const body = $('ctlBody');
  body.addEventListener('input', onFeel);
  body.addEventListener('change', onFeel);
  body.addEventListener('click', (e) => {
    const b = e.target.closest('.bkey');
    if (!b || b.disabled) return;
    if (cap && cap.el === b) {
      stopCapture();
      hint('');
      return;
    } // clicking the same box again cancels
    startCapture(b);
  });

  // key / mouse capture runs before everything else, so the game never sees these presses
  addEventListener(
    'keydown',
    (e) => {
      if (!controlsOpen()) return;
      if (!cap) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          closeControls();
        }
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') {
        stopCapture();
        hint('Cancelled.');
        return;
      }
      if (cap.dev === 'pad') return;
      if (e.code === 'Backspace' || e.code === 'Delete') {
        assign(null);
        return;
      }
      assign(e.code);
    },
    true,
  );
  addEventListener(
    'mousedown',
    (e) => {
      // (ignored right after a touch: phones send a fake mouse click for every tap)
      if (!cap || cap.dev !== 'kbm' || performance.now() - cap.t0 < 120 || performance.now() - input.lastTouch < 1000)
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // swallow the click that follows, so it doesn't also press whatever button is under the mouse
      // (only the left button produces a click; for the others it would eat the next real click)
      if (e.button === 0)
        addEventListener(
          'click',
          (c) => {
            c.preventDefault();
            c.stopImmediatePropagation();
          },
          { capture: true, once: true },
        );
      assign('Mouse' + e.button);
    },
    true,
  );
  addEventListener(
    'contextmenu',
    (e) => {
      if (cap) e.preventDefault();
    },
    true,
  );
  addEventListener(
    'wheel',
    (e) => {
      if (cap?.dev === 'kbm') {
        e.preventDefault();
        assign('Wheel');
      }
    },
    { capture: true, passive: false },
  );
  onControlsChange(() => {
    input.buildKeyMap();
    input.touch?.placeIdle();
    refreshHelp();
  });
  refreshHelp();
}

export function openControls(startTab, closed) {
  tab = startTab || (input.device === 'pad' ? 'pad' : input.device === 'touch' ? 'touch' : 'kbm');
  onClose = closed;
  $('controls').classList.remove('hidden');
  input.menuOpen = true;
  input.syncPad();
  hint('');
  render();
  const first = document.querySelector(`#ctlTabs button[data-tab="${tab}"]`);
  first?.focus({ preventScroll: true });
  if (input.device === 'pad') first?.classList.add('padfocus');
}

export function closeControls() {
  stopCapture();
  $('controls').classList.add('hidden');
  document.querySelectorAll('.padfocus').forEach((e) => e.classList.remove('padfocus'));
  input.syncPad();
  onClose?.();
}

const tabName = (t) => ({ kbm: 'Keyboard & mouse', pad: 'Controller', touch: 'Touch' })[t];
function hint(msg, warn = false) {
  const h = $('ctlHint');
  h.textContent = msg;
  h.classList.toggle('warn', warn);
}

function render() {
  for (const b of document.querySelectorAll('#ctlTabs button')) {
    b.classList.toggle('on', b.dataset.tab === tab);
    b.setAttribute('aria-selected', b.dataset.tab === tab);
  }
  const f = controls.feel;
  let h = `<h3>Sensitivity &amp; feel</h3><div class="crows">`;
  for (const r of FEEL[tab]) {
    const ok = !r.when || r.when(f),
      v = f[r.k];
    const desc = !ok && r.off ? r.off : r.desc || '';
    if (r.type === 'check') {
      h += `<label class="crow check"><input type="checkbox" data-k="${r.k}" ${v ? 'checked' : ''}><span>${esc(r.name)}</span></label>`;
      continue;
    }
    h += `<label class="crow${ok ? '' : ' off'}"><span class="cname">${esc(r.name)}${desc ? `<small>${esc(desc)}</small>` : ''}</span>`;
    if (r.type === 'range') {
      h += `<span class="cval"><input type="range" data-k="${r.k}" min="${r.min}" max="${r.max}" step="${r.step}" value="${v}" ${ok ? '' : 'disabled'}><output>${r.fmt(v)}</output></span>`;
    } else {
      h += `<select data-k="${r.k}" ${ok ? '' : 'disabled'}>${r.opts.map(([val, lbl]) => `<option value="${val}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lbl)}</option>`).join('')}</select>`;
    }
    h += `</label>`;
  }
  h += `</div>`;

  if (tab === 'touch') {
    h += `<h3>On-screen controls</h3><div class="tmap">${TOUCH_MAP.map(([k, d]) => `<div><b>${k}</b><span>${esc(d)}</span></div>`).join('')}</div>`;
    h += `<p class="hint">The buttons appear when you play on a phone or tablet. Hold it sideways (landscape).</p>`;
  } else {
    const pad = tab === 'pad',
      fam = padFamily(input.padName);
    h += `<h3>Buttons <small>${pad ? (input.getPad() ? esc(shortPadName(input.padName)) : 'No controller connected. Plug one in and press any button.') : 'Click a box, then press a key or mouse button'}</small></h3>`;
    if (pad)
      h += `<div class="tmap sticks">${PAD_STICKS.map(([k, d]) => `<div><b>${k}</b><span>${esc(d)}</span></div>`).join('')}</div>`;
    let group = '';
    h += `<div class="binds">`;
    for (const a of ACTIONS) {
      if (pad && a.pad === false) continue;
      if (a.group !== group) {
        group = a.group;
        h += `<div class="bgroup">${group}</div>`;
      }
      const slots = controls[pad ? 'pad' : 'kbm'][a.id];
      h += `<div class="brow"><span>${esc(a.name)}</span>`;
      for (let i = 0; i < 2; i++) {
        const v = slots[i],
          fixed = i === 0 && FIXED[tab][a.id] !== undefined;
        const lbl = v == null ? '' : pad ? padLabel(v, fam) : keyLabel(v);
        const tone = pad && v != null ? padTone(v, fam) : '';
        h += `<button type="button" class="bkey ${v == null ? 'empty' : ''} ${tone}" data-a="${a.id}" data-s="${i}" ${fixed ? 'disabled title="Always available"' : ''}>${v == null ? '—' : esc(lbl)}</button>`;
      }
      h += `</div>`;
    }
    h += `</div>`;
    h += `<p class="hint">${pad ? 'Select a box and press the new button. Start cancels.' : 'Esc cancels · Backspace clears a box · 1/2/3 always vote for the next map.'} A key used elsewhere moves to the action you pick.</p>`;
  }
  $('ctlBody').innerHTML = h;
  if (tab === 'kbm' && f.mouseMode === 'locked' && !input.lockSupported)
    hint('This browser can’t lock the mouse, so normal cursor aiming is used here.', true);
  $('ctlReset').textContent = `Reset ${tabName(tab).toLowerCase()} to defaults`;
}

const shortPadName = (id) =>
  '🎮 ' +
  (id || 'Controller')
    .replace(/\s*\(.*?\)\s*/g, ' ')
    .trim()
    .slice(0, 48);

function onFeel(e) {
  const el = e.target,
    k = el.dataset?.k;
  if (!k) return;
  const def = controls.feel[k];
  const v = el.type === 'checkbox' ? el.checked : typeof def === 'number' ? +el.value : el.value;
  setFeel(k, v);
  const out = el.parentElement.querySelector('output');
  const row = FEEL[tab].find((r) => r.k === k);
  if (out && row?.fmt) out.textContent = row.fmt(v);
  // a toggle / mode switch can enable or disable other rows: redraw, keeping focus on this control
  if (e.type === 'change' && FEEL[tab].some((r) => r.when)) {
    render();
    const again = $('ctlBody').querySelector(`[data-k="${k}"]`);
    again?.focus({ preventScroll: true });
    if (input.device === 'pad') again?.classList.add('padfocus');
  }
}

function startCapture(el) {
  stopCapture();
  cap = { el, dev: tab, a: el.dataset.a, s: +el.dataset.s, t0: performance.now(), prev: null };
  el.classList.add('capturing');
  el.textContent = tab === 'pad' ? 'Press a button…' : 'Press a key…';
  hint(
    tab === 'pad'
      ? 'Press the controller button for this action. Start cancels.'
      : 'Press a key or mouse button. Esc cancels, Backspace clears.',
  );
  if (tab === 'pad') {
    cancelAnimationFrame(padTick);
    padTick = requestAnimationFrame(pollPadCapture);
  }
}

function stopCapture() {
  if (!cap) return;
  cancelAnimationFrame(padTick);
  cap = null;
  input.syncPad();
  render();
}

// watch the controller for a fresh button press (one that wasn't already held when capture began)
function pollPadCapture() {
  if (!cap || cap.dev !== 'pad') return;
  const gp = input.getPad();
  if (gp) {
    const now = gp.buttons.map((b) => b.pressed || b.value > 0.5);
    if (cap.prev) {
      const i = now.findIndex((p, j) => p && !cap.prev[j]);
      if (i === 9) {
        stopCapture();
        hint('Cancelled.');
        return;
      }
      if (i >= 0) {
        assign(i);
        return;
      }
    }
    cap.prev = now;
  }
  padTick = requestAnimationFrame(pollPadCapture);
}

function assign(code) {
  const { dev, a, s } = cap;
  const res = setBinding(dev, a, s, code);
  const name = (id) => ACTIONS.find((x) => x.id === id).name;
  const lbl = code == null ? '' : dev === 'pad' ? padLabel(code, padFamily(input.padName)) : keyLabel(code);
  cap.el.blur();
  stopCapture();
  if (res.refused) hint(`${lbl} is reserved for ${name(res.refused)}.`, true);
  else if (code == null) hint(`${name(a)}: box cleared.`);
  else if (res.moved.length)
    hint(
      `${lbl} → ${name(a)}. It was taken off ${res.moved.map(name).join(', ')}, which may need a new ${dev === 'pad' ? 'button' : 'key'}.`,
      true,
    );
  else hint(`${lbl} → ${name(a)}.`);
  const el = $('ctlBody').querySelector(`.bkey[data-a="${a}"][data-s="${s}"]`);
  el?.focus({ preventScroll: true });
  if (input.device === 'pad') el?.classList.add('padfocus');
}

// Main-menu help text, written from the current bindings so it always matches.
function refreshHelp() {
  const k = (id) =>
    controls.kbm[id]
      .filter((c) => c != null)
      .map((c) => keyLabel(c, true))
      .join(' / ') || '—';
  const fam = padFamily(input?.padName);
  const p = (id) =>
    (controls.pad[id] || [])
      .filter((c) => c != null)
      .map((c) => padLabel(c, fam, true))
      .join(' / ') || '—';
  const kb = $('helpKbm'),
    pd = $('helpPad');
  if (kb)
    kb.innerHTML =
      `<b>Keyboard + Mouse</b><br>${k('left')} · ${k('right')} move · ${k('jet')} jetpack · ${k('down')} drop down<br>` +
      `Mouse aim · ${k('fire')} fire · ${k('zoom')} scope<br>${k('swap')} swap · ${k('reload')} reload · ${k('melee')} melee<br>` +
      `${k('grenade')} grenade · ${k('nade')} grenade type · ${k('pickup')} pick up<br>${k('score')} scores · ${k('chat')} chat · ${k('menu')} menu`;
  if (pd)
    pd.innerHTML =
      `<b>Controller</b><br>Left stick move · push up / diagonally = jetpack that way · ${p('jet')} jetpack<br>` +
      `Right stick aim${controls.feel.padStickFire ? ' (push fully to fire)' : ''} · ${p('fire')} fire · ${p('zoom')} scope<br>` +
      `${p('swap')} swap · ${p('grenade')} grenade · ${p('nade')} grenade type<br>${p('reload')} reload · ${p('melee')} melee · ${p('pickup')} pick up<br>` +
      `${p('score')} scores · ${p('menu')} menu · D-pad/stick + Ⓐ navigate menus`;
}
export { refreshHelp };
