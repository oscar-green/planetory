# Contributing

Start with the [renderer design](internals/renderer.md) and the [December rendering review](internals/rendering-review-2026-12.md#december-12-results). The review records the zoom experiments, GPU measurements and how to repeat the 120 Hz Lab comparison.

## Setup

```sh
yarn install
npm run build
```

## Docs

The README is the complete quick reference. It ships in the npm package, so it must stand alone: coding agents read it from `node_modules`. The guide under `docs/` adds one page per task. Keep both short.

### What is generated

Run `npm run build` then `npm run docs:generate` after any change. Tests fail on stale output.

- **Snippets.** A code fence after `<!-- example: path -->` is a copy of that example file. `#L3-L9` selects lines.
- **Tables.** `<!-- table: kinds|numbers|colors -->` blocks come from `WORLD_KINDS`, `NUMBER_FIELDS` and `COLOR_FIELDS`.
- **Reference.** `api-*.md` come from the built type declarations. Descriptions are the doc comments in `src/`. Every export needs one.

### Run the site

```sh
npm run lab
```

Open the builder URL printed in the terminal. The lab serves the current checkout and reloads as you edit. It uses port 5353, or a free port if that one is taken. The guide is at `/docs/` on the same server.

To reach the lab from another device, add `--host` to listen on all IPv4 interfaces, or pass one address:

```sh
npm run lab -- --host
npm run lab -- --host 192.168.1.20
```

To build and preview the static site:

```sh
npm run build:site
npm run preview:site -- --port 5356
```

The static output is `site/`. A host must map `/docs/name` to `/docs/name.html`.

## Checks

- `npm test`: snippets, tables and reference are current, snippets parse, local links resolve.
- Run `npm run bench:generator` after building to compare generation times and output hashes. It reports the median of seven warm runs in Node. Compare on the same machine and Node version.
- `npm run test:browser`: every example draws a planet, and the guide works in development and as a static site. It also draws one system moved, scaled, under a host's lights and from close by, and compares the pictures.
- `npm run test:install`: packs the package, installs it in an empty project with the commands from the start page, and draws a planet with Vite, and with Planetory and three.js loaded from another origin, as from a CDN.
- `npm run test:compatibility`: draws the same planets with the oldest supported three.js release and the newest published one, and compares them with the installed release. Add `-- --all` for every release in between. Run it before changing the peer range.

## Releases

1. Add a section for the new version at the top of [CHANGELOG.md](CHANGELOG.md): what changed for users, and anything that looks or behaves differently.
2. Run `npm version patch` (or `minor`), then `git push --follow-tags`.
3. Run `npm publish`.

The pushed tag becomes a GitHub release with that section as its notes. `npm test` fails while the package version has no section.

The README's pictures are files in `lab/landing/`, linked by their address on GitHub. `node scripts/landingShots.mjs` redraws the stills and `node scripts/readmeLoop.mjs` the moving one.
