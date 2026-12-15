// localStorage that never throws: storage can be blocked (Safari "Block all cookies", some
// in-app browsers), full, or hold a corrupt value. The game then just forgets settings.
export function load(key, fallback = null) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
}
export function save(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    /* not saved */
  }
}
export function loadJSON(key, fallback = {}) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null');
    return v && typeof v === 'object' ? v : fallback;
  } catch {
    return fallback;
  }
}
export const session = {
  get(key) {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      sessionStorage.setItem(key, String(value));
    } catch {
      /* not saved */
    }
  },
};
