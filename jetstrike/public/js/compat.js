// Small fallbacks so the game also runs on older phone browsers.
// Imported first by main.js, before anything draws.

// ctx.roundRect arrived in Chrome 99, Safari / iOS 16 and Firefox 112. Without it every frame
// would throw, so older phones get this version built from arcTo.
if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function roundRect(x, y, w, h, radii = 0) {
    if (w < 0) {
      x += w;
      w = -w;
    }
    if (h < 0) {
      y += h;
      h = -h;
    }
    let r = Array.isArray(radii) ? (radii[0] ?? 0) : radii;
    if (typeof r === 'object' && r) r = r.x ?? 0;
    r = Math.max(0, Math.min(+r || 0, w / 2, h / 2));
    this.moveTo(x + r, y);
    this.arcTo(x + w, y, x + w, y + h, r);
    this.arcTo(x + w, y + h, x, y + h, r);
    this.arcTo(x, y + h, x, y, r);
    this.arcTo(x, y, x + w, y, r);
    this.closePath();
    return this;
  };
}

// Fullscreen with the older WebKit names (iPad Safari before 16.4). iPhones have no fullscreen for pages at all.
export const fullscreen = {
  supported: !!(document.fullscreenEnabled || document.webkitFullscreenEnabled),
  element: () => document.fullscreenElement || document.webkitFullscreenElement || null,
  request(el = document.documentElement) {
    const fn = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!fn) return Promise.reject(new Error('no fullscreen'));
    try {
      return Promise.resolve(fn.call(el, { navigationUI: 'hide' }));
    } catch (err) {
      return Promise.reject(err);
    }
  },
  exit() {
    const fn = document.exitFullscreen || document.webkitExitFullscreen;
    try {
      return Promise.resolve(fn?.call(document));
    } catch (err) {
      return Promise.reject(err);
    }
  },
};

// Screen edges hidden by notches / rounded corners / the home bar (iPhone in landscape).
// The page uses viewport-fit=cover, so the game world fills the whole screen and only the HUD keeps clear.
// --sa-t/r/b/l (style.css) are the larger of the browser's own insets and the ones a host page
// (the arcade's full-screen player) sends in, since browsers don't always pass them into a frame.
const probe = document.createElement('div');
probe.style.cssText =
  'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
  'padding:var(--sa-t) var(--sa-r) var(--sa-b) var(--sa-l)';
document.documentElement.appendChild(probe);
addEventListener('message', (e) => {
  const d = e.data;
  if (parent === window || e.source !== parent || d?.type !== 'arcade:safe-area') return;
  for (const k of ['t', 'r', 'b', 'l'])
    document.documentElement.style.setProperty(`--host-sa-${k}`, Math.max(0, Math.min(120, +d[k] || 0)) + 'px');
  dispatchEvent(new Event('resize')); // the game re-reads the insets and re-lays out the HUD
});
export const safe = { t: 0, r: 0, b: 0, l: 0 };
export function readSafeArea() {
  const cs = getComputedStyle(probe);
  safe.t = parseFloat(cs.paddingTop) || 0;
  safe.r = parseFloat(cs.paddingRight) || 0;
  safe.b = parseFloat(cs.paddingBottom) || 0;
  safe.l = parseFloat(cs.paddingLeft) || 0;
  return safe;
}
readSafeArea();
