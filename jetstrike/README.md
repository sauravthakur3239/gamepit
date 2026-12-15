# Jetstrike

An original 2D jetpack arena shooter for the browser. Fly with a jetpack, grab weapons, and play free-for-all or team deathmatch with friends on your LAN or over the internet. Bots fill the room, and keyboard/mouse and gamepads both work.

## Run it

```bash
npm install      # first time only, from the repo root (npm workspaces)
npm start        # from this folder, or `npm start -w jetstrike` from the root; PORT=4000 npm start for another port
```

The server prints its addresses:

- **You:** open `http://localhost:3000`
- **Friends on the same Wi‑Fi/LAN:** open the `http://192.168.x.x:3000` address it prints, and enter the **same room code**

All players in a room share one match. Room settings (mode, map, bots, bot skill, minutes, score limit) come from whoever creates the room.

**Modes:** Free-for-all, or Team Deathmatch (Red vs Blue, no friendly fire, bots balance the teams).

**Maps:** Highland Outpost (hills and towers), Deep Foundry (tight caves and shafts), Sky Docks (floating islands over acid), Frostbite Peak (a tall snowy mountain with tunnels) and Neon District (rooftops, rooms and a skybridge at night).

## Hosting on Cloudflare (always online)

The game also runs on Cloudflare Workers: each room is a Durable Object running the same `server/game.js`, and a lobby object keeps the open-room list. Nothing has to run on your PC.

```bash
npm run dev          # run the Cloudflare version locally on http://localhost:8793
npx wrangler login   # once, for deploying by hand: opens your browser to authorize your Cloudflare account
npm run deploy       # builds assets and deploys; prints the https://jetstrike.<you>.workers.dev URL
```

Pushing to `main` deploys this automatically through GitHub Actions (see the [root README](../README.md#deployment)); `npm run deploy` is the manual way. Every build gets a new id, and open tabs from an older deploy reload themselves when they next (re)join. On the Workers Free plan Durable Objects allow 100,000 requests and 13,000 GB-s per day (reset 00:00 UTC), which is roughly 14 player-hours and 28 room-hours of play per day; the $5/month Workers Paid plan lifts that.

Files: `wrangler.jsonc` (config), `worker/index.js` (Worker + Durable Objects), `scripts/build-assets.mjs` (copies `public/` and `shared/` into `.cf-assets`), `server/connection.js` (socket handling shared with the Node server).

## Playing with friends over the internet

The game server is a normal Node app, so any of these work:

- **Tailscale / ZeroTier:** everyone joins the same tailnet and opens `http://<your-tailscale-ip>:3000`. This is the easiest option and needs no port forwarding.
- **Quick tunnel:** `cloudflared tunnel --url http://localhost:3000` gives you a public https URL to share (WebSockets work through it).
- **Port forward** TCP 3000 on your router and share `http://<your-public-ip>:3000`.
- **A VPS:** copy the folder, run `npm install && npm start`, and open the port in the firewall.

## Controls

Everything below is the default. **Controls & sensitivity** (main menu, or the pause menu in a match) has a tab each for keyboard & mouse, controller and touch:

- **Keyboard & mouse:** rebind any action (two keys each, mouse buttons and wheel included). _Mouse aim: Locked_ keeps the mouse inside the game and uses the **mouse sensitivity** slider; _Cursor_ uses your computer's mouse speed. Esc always opens the menu, and 1/2/3 always vote for the next map.
- **Controller:** rebind any button (Xbox or PlayStation names). Move-stick sensitivity, aim smoothing, aim assist (off/low/normal/high), fire-by-pushing-the-aim-stick plus how far to push, stick dead zone, swap sticks, vibration. Start always opens the menu.
- **Touch:** move-stick sensitivity, stick size, aim smoothing, aim assist, fire push, tap-to-fire, button size, controls opacity, vibration, and a list of what every on-screen button does.

Settings are saved in the browser (`js_controls` in localStorage). The HUD prompts and the menu help always show your own bindings.

| Action                           | Keyboard + Mouse    | Controller                                                                                                       |
| -------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Move                             | A / D               | Left stick / D‑pad                                                                                               |
| Jetpack                          | W / Space           | Ⓐ, or push left stick up / diagonally; in the air, push it fully in any direction (sideways dash, downward dive) |
| Drop through platform            | S                   | Left stick down / D‑pad down                                                                                     |
| Aim                              | Mouse               | Right stick                                                                                                      |
| Fire                             | Left click          | RT, or push the right stick all the way out                                                                      |
| Scope (DMR, Longshot, Arc Lance) | Right click / Shift | LT                                                                                                               |
| Swap weapon                      | Q / wheel / 1‑2     | RB                                                                                                               |
| Throw grenade                    | G                   | LB                                                                                                               |
| Switch grenade type              | H / 3               | D‑pad ↑                                                                                                          |
| Reload                           | R                   | Ⓧ                                                                                                                |
| Melee                            | F                   | Ⓑ / R3                                                                                                           |
| Pick up / swap weapon            | E                   | Ⓨ                                                                                                                |
| Scoreboard                       | Tab                 | Back / View                                                                                                      |
| Chat                             | Enter               | —                                                                                                                |
| Menu / pause                     | Esc                 | Start                                                                                                            |
| FPS / performance overlay        | F3                  | —                                                                                                                |

### Phones and tablets

Open the game URL in any mobile browser (Chrome, Safari, Firefox, Samsung Internet) and play in landscape. Touch controls appear automatically:

- **Left thumb** (anywhere on the left side): a floating stick. Move, push up or diagonally to jet that way; in the air, push it fully in any direction to dash or dive.
- **Right thumb** (anywhere on the right side): a floating aim stick. Push it past the dashed ring to fire; a quick tap fires one shot.
- **Buttons**: 💣 grenade (small ⇵ switches type) · ⟳ reload · ⇄ swap weapon · 👊 melee · ✋ pick up (glows when a weapon is in reach) · 🔭 scope (only for scoped weapons, hold).
- **Top right**: 🏆 hold for scores · 💬 chat · ⏸ menu.

On Android the game goes fullscreen and locks to landscape when you tap PLAY, and Chrome offers **Install** (an app icon that opens full screen). iPhones don't allow fullscreen for web pages: tap **Share → Add to Home Screen** and open JetStrike from its icon to play with no Safari bars (the menu shows this tip on iPhone). Turn the phone sideways to play. Touch players get the same aim assist as controllers (toggle in the pause menu).

Controllers use the browser Gamepad API "standard" mapping (Xbox, PlayStation, and most generic pads). Press any button once after plugging one in. The menus are fully navigable with the pad: D‑pad or stick to move, left/right to change a setting, Ⓐ to select, Ⓑ to go back, Start to play. Pads also get light aim assist, and pushing the right stick to its edge fires while you aim (toggle either in the pause menu). Rumble works on browsers that support it.

## Weapons

| Weapon       | Type                                |
| ------------ | ----------------------------------- |
| Sidearm      | Pistol, infinite ammo               |
| Hornet SMG   | Fast automatic                      |
| AR‑7 Carbine | Automatic rifle                     |
| Tri‑Burst    | Three‑round burst rifle             |
| Breacher     | Shotgun, knocks you back            |
| Marksman DMR | Semi‑auto with scope, big headshots |
| Longshot     | Sniper rifle with scope             |
| Buzzsaw      | Minigun                             |
| Arc Lance    | Railgun, pierces enemies            |
| Thumper RL   | Rocket launcher                     |
| Lobber GL    | Bouncing grenade launcher           |
| Pulse Caster | Automatic plasma bolts that splash  |
| Ripper       | Saw blades that ricochet off walls  |
| Scorcher     | Flamethrower                        |

**Grenades** (you get a random one for each kill):

- **Frag:** bounces, then a big explosion.
- **Sticky:** sticks to the first wall or player it touches.
- **EMP:** small damage, but jams jetpacks and slows everyone in a wide radius for 3 seconds.

Headshots deal bonus damage. Weapon crates respawn with a random gun, and dead players drop theirs. Some maps have acid or lava that hurts on contact.

## Performance

The world is drawn from cached tile chunks, glows are pre‑rendered sprites, and particles are batched, so a normal frame costs about 1 ms of CPU and a frame full of explosions about 2.5 ms. If the frame rate still drops on a slow machine, the game lowers render resolution and particle count on its own and raises them again when there's headroom. Press F3 to see FPS, frame time and render scale.

## Layout

- `server/`: authoritative game server (rooms, bullets, damage, pickups, bot AI)
- `shared/`: physics, maps and weapon stats, used by both server and browser
- `public/`: browser client (rendering, input, procedural audio, HUD)

Movement is predicted on the client for responsiveness. The server decides hits, damage, ammo, pickups and scores.

`node scripts/botsim.mjs [matches] [minutes] [bots] [difficulty|all] [ffa|tdm] [maps|all]` plays bot-only matches headless and reports kills per minute, stuck spots, spawn deaths and more per map. Run it after changing the bots or a map.

To add a map, add an entry to `shared/maps.js`. Maps are written as their left half and mirrored automatically, so they stay symmetric.
