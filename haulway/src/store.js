// localStorage that can't break the game: with site data blocked or full, settings just don't stick.
export const store = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, String(value));
    } catch {
      /* blocked or full */
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* blocked */
    }
  },
  json(key, fallback) {
    try {
      return JSON.parse(this.get(key)) ?? fallback;
    } catch {
      return fallback;
    }
  },
};
