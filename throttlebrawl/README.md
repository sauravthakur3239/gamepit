# Throttle Brawl

A combat motorbike racing game for the browser. Race a pack of 15 riders down coast roads, canyons, forests, desert flats and city streets, and fight them for the lead with fists, kicks, clubs, chains and pipes. Traffic comes both ways and the police patrol every race. Works on PC (keyboard or controller) and phones (touch).

**Career:** five levels of five tracks. Finish in the top 3 on every track of a level to move up; the tracks get longer, the rivals tougher and the police busier. Prize money buys faster bikes (the last two have nitro). Getting busted costs a fine, wrecking your bike costs a repair bill, and if you run out of money the career is over. Rivals remember who knocked them off.

**Online:** up to 8 people race together. AI riders fill the rest of the 15-rider grid, and the police and traffic are out as usual. **Quick race** puts you in a public room with whoever else is waiting; it starts by itself 20 seconds after the first rider arrives. **Private room** gives you a 4-letter code and an invite link; the host picks the track and difficulty and starts the race.

## Run it

```bash
npm install      # once, from the repo root
npm run dev      # http://localhost:8794 (rebuilds src/ into public/game.js on every change)
npm run deploy   # publishes https://throttlebrawl.<your-subdomain>.workers.dev
```

Pushing to `main` deploys this automatically through GitHub Actions (see the [root README](../README.md#deployment)). To race online locally, open the game in two browser windows; both connect to the rooms running inside `wrangler dev`.

Add `?dev` to the URL for test helpers in the console: `TB.auto = true` lets an autopilot ride, `TB.timeScale = 4` speeds a single-player race up.

## Controls

|                 | Keyboard      | Controller        | Phone        |
| --------------- | ------------- | ----------------- | ------------ |
| Steer           | ← → / A D     | left stick, D-pad | steering pad |
| Throttle, brake | ↑ ↓ / W S     | RT, LT            | GAS, BRAKE   |
| Hit left, right | Q / J, E / L  | X / LB, B / RB    | ◀ HIT, HIT ▶ |
| Kick            | X / K         | A                 | KICK         |
| Nitro           | Space / Shift | Y                 | N₂O          |
| Camera, mirror  | V, M          | Select (camera)   |              |
| Pause           | Esc / P       | Start             | II           |

Punch someone carrying a weapon while they wind up a swing, or knock them off with it, and the weapon is yours. If you come off the bike you run back to it by yourself; stay away from the police while you're on foot.

Menus work without a mouse: arrow keys or the stick move, Enter or A presses, Esc or B goes back. Single-player races pause when the window loses focus, when a phone is turned upright, and while the arcade's menu is open (messages `arcade:menu` / `arcade:paused`). Online races can't pause.

## How online races work

The room is a Durable Object (`worker/index.js`) that runs the same race code as the browser (`src/sim/`):

- The room simulates the AI riders and the police, and decides every hit: who was in reach, the damage, knockouts and stolen weapons. It sends a snapshot of all riders 10 times a second, and events (hits, knockouts, busts) as they happen.
- Each browser simulates its own bike, so steering has no delay, and reports it about 12 times a second. Other riders are moved forward from their last snapshot, and what a new snapshot corrects is spread over a tenth of a second, so they keep moving smoothly.
- The room doesn't take a browser's word for everything: a rider can't get further than a bike could have carried them, can only finish at the finish line, and can't flood the room with messages.
- A dropped connection rejoins the same room by itself and watches until the next race. A rider who stops reporting (phone locked) rolls to a stop, and is removed after 2.5 minutes. A private lobby nobody touches for 10 minutes is closed.
- Traffic is the same everywhere without being sent: each car's position is worked out from the race clock.

A `Lobby` object stores the list of public rooms for **Quick race** and for the arcade's live player count (`/api/rooms`).

## Files

```
src/sim/           race rules, shared by the browser and the room server (no Three.js)
  data.js          tracks, bikes, weapons, rivals, prizes and level settings
  track.js         builds a track's curves and hills from its seed
  layout.js        roadside walls, props and what you can crash into
  race.js          the race: riding, AI, fighting, crashes, police, standings
  traffic.js       oncoming and same-way traffic, worked out from the race clock
  net.js           the online message format
src/main.js        game flow, menus, career, HUD, camera and the online client
src/world.js       draws the road, terrain, scenery and sky in chunks around the camera
src/view.js        draws the riders and cars; src/models.js builds their meshes
src/input.js       keyboard, controller and touch; src/audio.js synthesized sound
src/menunav.js     moves through the menus with arrow keys or a controller
src/online.js      the WebSocket connection and server clock
worker/index.js    the Worker, the RaceRoom and Lobby Durable Objects
public/            index.html, style.css, fonts and the built game.js
```

## Free plan limits

Durable Objects on the Workers Free plan allow 100,000 requests a day, with 20 incoming WebSocket messages counted as one request. A rider sends about 12 messages a second, so a day allows roughly 45 rider-hours of online racing. Single-player races never touch the server.
