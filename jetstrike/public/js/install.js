// "Play full screen" tip in the main menu.
//  - iPhone / iPad: web pages can't go fullscreen, but a page added to the Home Screen opens as a
//    full-screen app (see manifest.webmanifest), so explain the two taps.
//  - Android / desktop Chrome & Edge: the browser offers a real install prompt; show an Install button.
// Hidden when already running as an installed app, and for two weeks after "Got it".
import { load, save } from './store.js';
const $ = (id) => document.getElementById(id);
const KEY = 'js_installTip';
const SNOOZE_MS = 14 * 864e5;

export const isInstalledApp = () =>
  navigator.standalone === true ||
  matchMedia('(display-mode: standalone)').matches ||
  matchMedia('(display-mode: fullscreen)').matches;
export const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPadOS reports itself as a Mac

function snoozed() {
  return Date.now() - (+load(KEY) || 0) < SNOOZE_MS;
}

export function showInstallTip(kind) {
  const tip = $('installTip');
  if (kind === 'ios') {
    $('installText').innerHTML =
      '<b>Play full screen:</b> tap <b>Share</b> <svg class="it-share" viewBox="0 0 24 24" aria-label="share icon"><path d="M12 3v12M8 7l4-4 4 4M7 10H6v10h12V10h-1"/></svg> then <b>Add to Home Screen</b>, and open JetStrike from its icon.';
    $('installBtn').classList.add('hidden');
  } else {
    $('installText').innerHTML = '<b>Install JetStrike</b> as an app: full screen, one tap from your home screen.';
    $('installBtn').classList.remove('hidden');
  }
  tip.classList.remove('hidden');
}
function hideTip(snooze) {
  $('installTip').classList.add('hidden');
  if (snooze) save(KEY, Date.now());
}

export function setupInstallTip() {
  if (isInstalledApp()) return;
  $('installClose').onclick = () => hideTip(true);
  if (isIOS()) {
    if (!snoozed()) showInstallTip('ios');
    return;
  }
  let deferred = null;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own button instead of the browser's mini bar
    deferred = e;
    if (!snoozed()) showInstallTip('prompt');
  });
  $('installBtn').onclick = async () => {
    if (!deferred) return;
    deferred.prompt();
    try {
      await deferred.userChoice;
    } catch {
      /* prompt dismissed */
    }
    deferred = null;
    hideTip(false);
  };
  addEventListener('appinstalled', () => hideTip(true));
}
