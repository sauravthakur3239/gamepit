# Gamepit

Free browser games, plus the arcade portal that lists them. Everything runs on [Cloudflare Workers](https://developers.cloudflare.com/workers/) (free plan) and plays on desktop and phones.

| Project                            | What it is                                                                                           | Live                                      |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| [`arcade/`](arcade/)               | The portal: one page listing every game, with live player counts. Installable as a web app.          | https://arcade.gamepit.workers.dev        |
| [`haulway/`](haulway/)             | Truck driving sim: haul freight between towns, back into loading bays, upgrade your truck.           | https://haulway.gamepit.workers.dev       |
| [`jetstrike/`](jetstrike/)         | Online jetpack arena shooter: free-for-all or team deathmatch with friends and bots.                 | https://jetstrike.gamepit.workers.dev     |
| [`ricochet/`](ricochet/)           | Trick-shot sniper: bank bullets off metal and ride the slow-motion bullet cam.                       | https://ricochet.gamepit.workers.dev      |
| [`throttlebrawl/`](throttlebrawl/) | Combat motorbike racing: fight a pack of 15 for the lead, solo career or online with up to 8 riders. | https://throttlebrawl.gamepit.workers.dev |

Each project is its own Worker and has its own README with controls, file layout and how to extend it.

## Getting started

You need [Node.js](https://nodejs.org/) 22 or newer (`nvm use` picks the version from `.nvmrc`).

```bash
git clone https://github.com/sauravthakur3239/gamepit.git
cd gamepit
npm install            # installs every project (npm workspaces)

npm run dev:arcade     # http://localhost:8790
npm run dev:ricochet   # http://localhost:8791
npm run dev:haulway    # http://localhost:8792
npm run dev:jetstrike  # http://localhost:8793 (or `npm start -w jetstrike` for the plain Node server on :3000)
npm run dev:throttlebrawl  # http://localhost:8794
```

The games are written as plain ES modules in `src/` and bundled with [esbuild](https://esbuild.github.io/) into `public/game.js`; Wrangler rebuilds it automatically on every change while `dev` is running. [Three.js](https://threejs.org/) does the 3D. No framework, no other runtime dependencies. JetStrike is different: a multiplayer 2D game whose browser code is served as-is (no bundle) and whose rooms run as Durable Objects.

## Scripts

Run these from the repository root.

| Command                           | What it does                                                             |
| --------------------------------- | ------------------------------------------------------------------------ |
| `npm run dev:<project>`           | Local dev server for one project                                         |
| `npm run build`                   | Bundles the games into `public/game.js`                                  |
| `npm run lint` / `lint:fix`       | ESLint                                                                   |
| `npm run format` / `format:check` | Prettier                                                                 |
| `npm run deploy:dry`              | Validates every Worker config and bundle without publishing              |
| `npm run check`                   | Everything CI runs: lint, format check, build, dry-run deploy            |
| `npm run deploy -w <project>`     | Publishes one project to Cloudflare by hand (needs `npx wrangler login`) |

## Repository layout

```
arcade/      portal Worker: public/ (the site), worker/ (the /api/live endpoint), games.json (the game list)
haulway/     game: src/ (code), public/ (HTML, CSS, built bundle), scripts/build.mjs
ricochet/    game: same layout as haulway
jetstrike/   multiplayer game: server/ (game rules, bots), shared/ (used by server and browser), public/ (client), worker/ (Durable Objects)
throttlebrawl/  game with online races: src/sim/ (race rules, used by browser and server), src/ (3D client), worker/ (Durable Objects)
.github/     CI, deploy workflow, Dependabot
```

## Deployment

Pushing to `main` deploys automatically ([`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)):

- Only projects whose folder changed are deployed. A change to `package-lock.json` or the workflow itself deploys all of them.
- Run the **Deploy** workflow by hand from the Actions tab to redeploy everything.
- Pull requests and pushes also run [CI](.github/workflows/ci.yml): lint, format check, build and a dry-run deploy.

To set this up on your own fork, the repository needs:

| Name                    | Kind             | Value                                                                     |
| ----------------------- | ---------------- | ------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | Actions secret   | A Cloudflare API token made from the **Edit Cloudflare Workers** template |
| `CLOUDFLARE_ACCOUNT_ID` | Actions variable | Your account ID (`npx wrangler whoami` shows it)                          |

The Worker URLs use your account's `workers.dev` subdomain. The arcade's [`games.json`](arcade/public/games.json) links to the games by URL and its `wrangler.jsonc` binds to the `jetstrike` and `throttlebrawl` Workers for live player counts, so deploy those first (or remove those bindings).

## Adding a game

1. Make a new folder next to the others (copying `ricochet/` is the quickest start), give it a unique `name` in `package.json` and `wrangler.jsonc`, and add it to `workspaces` in the root `package.json`. Keep the small script above `game.js` in `index.html` and the `window.gameReady` lines in `src/main.js`: right after a deploy, old and new files can be served together for a moment, and they make the game load itself once more instead of getting stuck.
2. Add it to the filters in `.github/workflows/deploy.yml` and the "Deploy everything" list there.
3. List it in the arcade: screenshots in `arcade/public/img/` and an entry in `arcade/public/games.json` (see [`arcade/README.md`](arcade/README.md#adding-a-game)).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
