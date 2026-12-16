# Instructions for AI coding agents

This file is for any AI assistant working in this repository (Claude, Codex, Cursor, Gemini and others). Read it, and the root [README.md](README.md), before changing anything.

## What this is

Gamepit is an npm-workspaces monorepo of browser games plus the arcade portal that lists them, all hosted on Cloudflare Workers (free plan):

| Folder           | What it is                                                      | Local dev                                                                   |
| ---------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `arcade/`        | The portal site and its `/api/live` endpoint                    | `npm run dev:arcade` (port 8790)                                            |
| `ricochet/`      | Single-player 3D game                                           | `npm run dev:ricochet` (port 8791)                                          |
| `haulway/`       | Single-player 3D game                                           | `npm run dev:haulway` (port 8792)                                           |
| `jetstrike/`     | Multiplayer 2D game: Node server + Cloudflare Durable Objects   | `npm start -w jetstrike` (port 3000) or `npm run dev:jetstrike` (port 8793) |
| `throttlebrawl/` | 3D combat racing, solo career + online races on Durable Objects | `npm run dev:throttlebrawl` (port 8794)                                     |

Each project has its own README with its file layout. Run `npm install` at the repository root only (one shared `package-lock.json` and `node_modules`).

## Pushing to `main` deploys to production

The repository is public, and `.github/workflows/deploy.yml` deploys every project whose folder changed as soon as a commit lands on `main`. Nothing waits for CI. So:

1. Before starting work, run `git pull` so you build on the latest `main`.
2. Test the change locally in a browser before committing.
3. Run `npm run check` at the root. It must pass (ESLint, Prettier, build, dry-run deploy). `npm run lint:fix` and `npm run format` fix most failures.
4. Commit only the files you changed for this task (`git add <paths>`, never `git add -A` blindly). Other work in progress may be sitting in the folder.
5. Push to `main` only when the user asks you to. Then confirm the **Deploy** run in GitHub Actions succeeded and that the live site works.

If a push breaks the live site, revert the commit (`git revert`) and push again rather than rewriting history. Never force-push `main`.

## Never commit

- Secrets: API keys, tokens, passwords, `.dev.vars`, Cloudflare account details. Deploy credentials live in GitHub repository secrets only.
- Personal details: email addresses, local machine paths, private IP addresses, tunnel URLs.
- Build output and local state: `node_modules/`, `.wrangler/`, `**/.cf-assets/`, `**/public/game.js`, `jetstrike/worker/build.gen.js` (all git-ignored).

## Project rules

- Plain JavaScript ES modules, no framework. Keep dependencies to a minimum. Prettier owns formatting.
- Work on one game at a time, and don't edit the same game from two tools or sessions at once.
- Games must be original: a genre or mechanics in common with other games is fine, a copy of a specific existing game (its name, characters, art, levels or look) is not.
- **JetStrike** is multiplayer and runs in two runtimes: the Node server (`server/server.js`) and Cloudflare Durable Objects (`worker/index.js`). Game rules live in `server/game.js`, used by both, and `shared/` is used by the server and the browser. After a JetStrike change, play a real match locally (a test room such as `PADTEST`, with bots) on Node, and for server or worker changes also under `npm run dev:jetstrike`. After a bot change, compare `node jetstrike/scripts/botsim.mjs` numbers before and after.
- **Adding a game:** follow "Adding a game" in the root README (workspace entry, deploy.yml filter and manual list, arcade `games.json` entry with screenshots).
