// Bundles src/ (game code + Three.js) into public/game.js. Wrangler runs this before dev and deploy.
import { build } from 'esbuild';
await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2020', 'safari14.1'],
  outfile: 'public/game.js',
  sourcemap: process.env.SOURCEMAP ? 'linked' : false, // SOURCEMAP=1 npm run dev for debugging
  logLevel: 'info',
});
