# Ricochet

A trick-shot sniper game for the browser. Robots hide behind cover; bank your bullets off metal (anything with blue edges) to reach them, then ride the slow-motion bullet cam to the hit. Works on PC (mouse) and phones (move the phone to aim).

Ten levels, each adding something: bank shots, glass you can shoot through, red barrels that explode (and set each other off), robots with steel shields, moving and swinging plates, and robots that run for cover when they hear a shot. Level 1 has a short tutorial the first time you play.

Settings (from the title or pause screen): aim speed, tilt speed (phones), invert up/down, volume and graphics quality. Graphics on **Auto** drops to a lower quality by itself if the game runs below about 40 frames per second while aiming.

## Run it

```bash
npm install      # once, from the repo root
npm run dev      # http://localhost:8791 (rebuilds src/ into public/game.js on every change)
npm run deploy   # publishes https://ricochet.<your-subdomain>.workers.dev
```

Pushing to `main` deploys this automatically through GitHub Actions (see the [root README](../README.md#deployment)); `npm run deploy` is the manual way.

Tilt aiming needs HTTPS, so to try it on your phone over Wi‑Fi use `npm run dev:phone` and open `https://<your-pc-ip>:8791` (accept the certificate warning).

## Controls

|                  | PC                          | Phone                                                      |
| ---------------- | --------------------------- | ---------------------------------------------------------- |
| Aim              | mouse                       | move the phone (or drag)                                   |
| Fire             | click / Space               | let go of the screen (or the FIRE button when tilt is off) |
| Steady the scope | hold Shift                  | hold the screen / FIRE button                              |
| Zoom             | right-click, Z, mouse wheel | ZOOM button                                                |
| Pause / restart  | Esc / R                     | II button                                                  |

If the browser won't capture the mouse, it falls back to drag-to-aim and click-to-fire.

## Files

```
src/main.js        game flow, aiming, bullet cam, scoring, menus
src/levels.js      the levels (boxes, plates, robots) — edit this to make new ones
src/ballistics.js  traces a bullet's path: bounces off metal and shields, passes through robots and glass, stops on barrels
src/world.js       builds a level's 3D scene; src/robot.js the robots; src/fx.js effects
src/bullet.js      the bullet model (copper boat-tail round) and bullet-hole / scrape textures
src/input.js       mouse, keyboard, touch and gyroscope
src/audio.js       synthesized sound effects; src/clip.js records the bullet cam
public/            index.html, style.css and the built game.js
```

## Making levels

Boxes are `[x, bottomY, z, width, height, depth, material, rotationY, options]`; the sniper looks down −Z.

- Materials: `metal` bounces bullets, `glass` breaks and lets them through, `concrete`, `dark`, `crate`, `hazard` stop them.
- Options: `{ move: { axis: 'x' | 'y' | 'z', amp, speed, phase } }` slides a box back and forth (`speed` in cycles per second); `{ rock: { amp, period } }` swings it `2 * amp` radians away from `rotY` and back, lingering at both ends, so aim both ends at something.
- `plate(x, z, from, to)` places a metal plate angled to bounce a bullet arriving from `from` toward `to`. `glassRow(x0, x1, y, z, h)` makes a row of windows; `container(x, z)` a shipping container.
- `barrels: [[x, y, z], ...]`: a shot barrel destroys robots within 4.6 m and sets off barrels within 6.2 m.
- Robots: `{ p: [x, y, z], patrol: [x, z], shield: true, cover: [x, z] }`. A shield is a steel plate in front of the robot. A robot with `cover` runs there and crouches once a shot lands near it; add `via: [[x, z], …]` to route it round walls.

Open `http://localhost:8791/?dev&level=0` (level index) to test. In the browser console:

- `R.solve()` lists how each robot can be destroyed (direct, bank or blast) and with how few bounces (`Infinity` = unreachable right now). For moving plates, run it again after `R.G.world.update(0.5)` to check other moments.
- `R.findShot(i, minBounces, 'any' | 'blast')` finds a point to aim at; `R.aimAt(x, y, z)`, `R.step(0.1)` and `R.fire()` take the shot.
- `R.steady = true` turns off scope sway for testing.
