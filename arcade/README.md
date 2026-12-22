# Arcade

One page that lists every game, with live "players online" counts and one-tap Join buttons for open rooms.
It runs on Cloudflare Workers (free plan). Each game stays its own Worker; this portal just links to them.

```
public/games.json   the list of games (edit this to add one)
public/img/         screenshots (16:9, ~960×540 .webp) and share.jpg (1200×630, the picture shown with shared links)
public/             the page itself (index.html, style.css, app.js), the player that opens a game (play.html, play.js),
                    the service worker (sw.js) and cache rules (_headers)
worker/index.js     /api/live: asks each game who is playing (cached 10 s)
wrangler.jsonc      Worker config + one service binding per live game
```

## Test locally, then publish

```bash
npm install          # once, from the repo root
npm run dev          # http://localhost:8790
npm run deploy       # publishes https://arcade.<your-subdomain>.workers.dev
```

Pushing to `main` deploys this automatically through GitHub Actions (see the [root README](../README.md#deployment)); `npm run deploy` is the manual way.

For live counts locally, also run the game's own `wrangler dev` in its folder (on another port); the two find each other automatically.

## Adding a game

1. Deploy the game as its own Worker (or anywhere else).
2. Put 2–3 screenshots in `public/img/`. The first fills the big banner (keep its subject right of the middle: the text sits on the left), the second is the banner's small tile, and the card shows them all.
3. Add an entry to `games` in `public/games.json`:

```json
{
  "id": "mygame",
  "title": "My Game",
  "logo": ["MY", "GAME"],
  "pitch": "One line for the card.",
  "description": "Two sentences for when it's featured.",
  "url": "https://mygame.<your-subdomain>.workers.dev",
  "images": ["/img/mygame-1.webp", "/img/mygame-2.webp"],
  "tags": ["Solo", "Puzzle", "Mobile"],
  "players": "1 player",
  "accent": "#5fd0ff",
  "added": "2027-01-20"
}
```

- `featured: true` puts it in the big banner (only one game should have it).
- `logo` is optional: the second word is drawn in the accent colour.
- Games added in the last 30 days get a NEW badge.
- Lower `comingSoon` to 0 to hide the "Next game in the works" card.
- `fullBleed: true` lets the game fill the whole screen in the installed app's player (`/play`), under the notch and home bar, and parks the ☰ button in the empty strip beside the notch. Only set it for a game that keeps its own HUD clear of those areas: the player sends it the inset sizes as a `{ type: 'arcade:safe-area', t, r, b, l }` message (CSS px), since browsers don't reliably pass `env(safe-area-inset-*)` into a frame. JetStrike reads it in `public/js/compat.js`.

**Pausing behind the ☰ menu:** when the player's menu opens or closes, the game gets a `{ type: 'arcade:menu', open: true | false }` message. A game that can pause should freeze and go silent, answer `{ type: 'arcade:paused' }` (the menu then says the game is paused), and on `open: false` resume only what the menu paused. Ricochet, Haulway and Throttle Brawl do this; accept the message only from `window.parent`.

**Pictures** are cached for an hour (`public/_headers`), so a replaced screenshot can take that long to show for returning visitors.

**Live player counts (optional, multiplayer games):** the game needs an endpoint returning
`{ "rooms": [{ "code": "ABCD", "humans": 2, "bots": 3, "map": "…", "mode": "ffa" }] }`
(JetStrike's `/api/rooms` already does). Then:

- add `"live": { "service": "MYGAME", "path": "/api/rooms" }` and `"joinParam": "room"` to its entry, and
- add `{ "binding": "MYGAME", "service": "<the game's Worker name>" }` to `services` in `wrangler.jsonc`.

Workers on the same account can't fetch each other's `workers.dev` address directly, which is why a service binding is used.
A game hosted somewhere else can use `"live": { "url": "https://…/api/rooms" }` instead.
