# Contributing

Thanks for helping out! Bug reports, ideas and pull requests are all welcome.

## Workflow

1. Fork the repository and create a branch from `main`.
2. `npm install` at the repository root, then `npm run dev:<project>` to try your change locally (on a phone too, if it affects touch controls: each game has a `dev:phone` script).
3. Run `npm run check` before opening a pull request. It runs the same steps as CI: ESLint, Prettier, the build and a dry-run deploy. `npm run lint:fix` and `npm run format` fix most problems.
4. Open a pull request describing what changed and how you tested it. Screenshots or a short clip help for anything visual.

Merging to `main` deploys the changed projects straight to the live site, so `main` must always be playable.

## Code style

- Plain JavaScript ES modules, no framework. Keep dependencies to a minimum.
- Formatting is Prettier's job (`.prettierrc.json`); don't hand-format.
- Comments explain _why_, and the units of numbers (metres, seconds, radians) where it isn't obvious.
- Each project's README lists its files; update it when you add or move one.

## Reporting bugs

Open an issue with the game, browser and device, what you expected and what happened. For the games, the `?dev` URL flag turns on extra logging that is useful to include.
