// Copies the browser files into one folder for Cloudflare's static assets:
// public/* at the root and shared/* under /shared (same paths the Node server uses).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.cf-assets');
// A fresh id per build: open tabs from an older deploy notice the mismatch on (re)join and reload.
// Written only into build output (never into tracked sources): the browser's copy of
// shared/version.js in .cf-assets, and worker/build.gen.js for the Worker (both git-ignored).
const BUILD = Date.now().toString(36);
fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'public'), OUT, { recursive: true });
fs.cpSync(path.join(ROOT, 'shared'), path.join(OUT, 'shared'), { recursive: true });
const stamp = `export const BUILD = '${BUILD}'; // written by scripts/build-assets.mjs\n`;
fs.writeFileSync(path.join(OUT, 'shared', 'version.js'), stamp);
fs.writeFileSync(path.join(ROOT, 'worker', 'build.gen.js'), stamp);
console.log(`assets ready in .cf-assets (build ${BUILD})`);
