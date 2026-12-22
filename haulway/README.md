# Haulway

A truck driving sim for the browser. Pick up freight at a town's yard, haul it along highways and country roads,
back the trailer into a loading bay at the destination, get paid, and spend the money on fuel, repairs, engines and paint.
Works on PC (keyboard or controller) and phones (on-screen wheel and pedals).

## Run it

```bash
npm install      # once, from the repo root
npm run dev      # http://localhost:8792 (rebuilds src/ into public/game.js on every change)
npm run deploy   # publishes https://haulway.<your-subdomain>.workers.dev
```

Pushing to `main` deploys this automatically through GitHub Actions (see the [root README](../README.md#deployment)); `npm run deploy` is the manual way.

Add `?dev` to the URL for a debug handle (`H` in the browser console) and load-time logs.

## Controls

|                           | Keyboard                                    | Controller      | Phone          |
| ------------------------- | ------------------------------------------- | --------------- | -------------- |
| Drive / brake             | W / S (hold S when stopped to reverse)      | RT / LT         | GAS / BRAKE    |
| Steer                     | A / D                                       | left stick      | drag the wheel |
| Parking brake             | Space                                       | B               |                |
| Interact (yard, deliver)  | F or Enter                                  | A               | Open button    |
| Camera (chase, cab, wide) | V or 1 / 2 / 3, drag to look, wheel to zoom | Y, right stick  | 🎥             |
| Map                       | M or Tab                                    | Back            | 🗺️             |
| Cruise control            | C, then + / −                               | D-pad up / down | ⏩             |
| Lights / horn             | L / H                                       | X / L3          | 💡 / 📯        |
| Indicators / hazards      | Q / R / X                                   | LB / RB         |                |
| Menu                      | Esc                                         | Start           | ☰             |

## How it plays

- 8 towns and 3 junctions, joined by roads with roundabouts. Each town has a freight yard (jobs, fuel, workshop, garage).
- Jobs have a weight, trailer type (box, refrigerated, tanker, flatbed, container), a deadline and sometimes "fragile" or "urgent".
  Heavier and harder jobs unlock as you level up.
- Pay drops for cargo damage and late delivery. Parking the trailer in the green bay adds 10%.
- Speed cameras where highways slow down for a town fine you above the limit; driving into traffic costs a fine too.
- Every menu works with the arrow keys and Enter, or the controller's D-pad and A (B goes back).
- The game pauses when its window loses focus, and while the arcade's menu is open (messages `arcade:menu` / `arcade:paused`).
- One real second is one game minute, so a day lasts 24 minutes. Turn your lights on at night.
- Progress saves automatically in the browser (localStorage).

## Files

```
src/main.js          game flow, cameras, HUD, yards, jobs, saving
src/truck.js         truck physics (engine, 12-speed gearbox, brakes, trailer) and 3D models
src/traffic.js       AI cars, vans and trucks (lane following, roundabouts, keep distance)
src/jobs.js          cargo list, job offers, payouts
src/menunav.js       menus by keyboard and controller; src/store.js safe localStorage
src/minimap.js       GPS minimap and the full map
src/world/mapdata.js the map: towns, companies, roads  ← edit this to change the world
src/world/network.js roads as smooth curves, lanes, roundabout paths, routing
src/world/terrain.js hills and the ground under the roads
src/world/roads.js   road, roundabout and yard meshes
src/world/scenery.js buildings, trees, signs, lamps, wind turbines, speed cameras, colliders
src/sky.js           day/night cycle; src/audio.js synthesized engine and sounds; src/input.js controls
public/              index.html, style.css and the built game.js
```
