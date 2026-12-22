// Menus without a mouse: arrow keys or a controller move the focus to the nearest control in that direction,
// press it, and change sliders and lists.
const usable = (root) =>
  [...root.querySelectorAll('button, select, input, a.btn, [tabindex="0"]')].filter(
    (el) => !el.disabled && el.getClientRects().length,
  );

// put the focus on what most people want next
export function focusMain(root) {
  const all = usable(root);
  const pick = (sel) => all.find((el) => el.matches(sel));
  (pick('.track:not(.q)') || pick('.primary') || pick('button, a.btn') || all[0])?.focus({ preventScroll: true });
}

function adjust(el, by) {
  if (el.tagName === 'SELECT') el.selectedIndex = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + by));
  else if (el.type === 'range') by > 0 ? el.stepUp() : el.stepDown();
  else return false;
  for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
  return true;
}

export function moveFocus(root, dir) {
  const all = usable(root);
  const from = document.activeElement;
  if (!all.includes(from)) return focusMain(root);
  const across = dir === 'left' || dir === 'right';
  const sign = dir === 'right' || dir === 'down' ? 1 : -1;
  if (across && adjust(from, sign)) return;
  const mid = (el) => {
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2, r.height / 2];
  };
  const [fx, fy, fh] = mid(from);
  let best = null,
    bestScore = Infinity;
  for (const el of all) {
    const [x, y, h] = mid(el);
    if (across && Math.abs(y - fy) > Math.max(h, fh)) continue; // left and right stay in the row
    const ahead = (across ? x - fx : y - fy) * sign;
    const score = ahead + Math.abs(across ? y - fy : x - fx) * (across ? 3 : 0.6);
    if (ahead > 4 && score < bestScore) {
      best = el;
      bestScore = score;
    }
  }
  best?.focus({ preventScroll: true });
  best?.scrollIntoView({ block: 'nearest' });
}

export function pressFocused(root) {
  const el = document.activeElement;
  if (usable(root).includes(el)) el.click();
  else focusMain(root);
}
