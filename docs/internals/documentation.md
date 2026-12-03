# Documentation maintenance

VitePress builds the Markdown guide into HTML under `/docs/`. Its default theme supplies search, prefetching, client navigation, the sidebar, outline, previous/next and highlighted code with copy buttons. Configuration lives in `docs/.vitepress/config.mjs`; the small theme extension uses the same `theme/tokens.css` colours and system fonts as the lab and examples. The theme is always dark.

## Run the whole site

```sh
npm ci
npm run build
npm run lab -- --port 5356 --docs-port 5357
```

Open `/docs/?mute=1` or `/lab/planet-viewer.html?mute=1` on port 5356. The lab Vite server proxies `/docs/` to the VitePress backend on 5357. Without flags, the lab uses 5353 and the docs backend uses 5357. Both servers stop together.

```sh
npm run build:site
npm run preview:site -- --port 5356
```

The static output is `site/`: the lab and examples beside `site/docs/`. The preview is a plain HTTP server with extensionless HTML resolution; a deployment server must also map `/docs/name` to `/docs/name.html`. Old `/lab/docs/index.html?page=name` links redirect to the corresponding guide page. Source files linked from the guide are copied individually for on-demand reading. The package build in `dist/` is separate from the site.

## Content checks

Code fences preceded by `<!-- example: path -->` are exact copies of the named example file. A `#Lfirst-Llast` suffix selects a dedented line range for a short reference example; the full example remains linked. Run `npm run docs:generate` after edits. Tests reject stale snippets, JavaScript syntax errors and broken local Markdown links.

The generator reads TypeScript's built public declarations, including type-only and star exports. Descriptions come from declaration comments or `scripts/api-descriptions.json`. The `public-exports` marker separates task-oriented examples from the exhaustive reference; tests compare the exact export sets, signatures and descriptions.

`npm run test:browser` checks the wizard, editor and zoom, then all examples and the guide in development and on a plain static server. It crawls guide links, verifies pre-rendered articles with JavaScript disabled, tests search and copy, checks the header at three scroll positions on desktop and phone, and records cache-disabled first paints at 6x CPU slowdown plus five navigation timings at normal speed and Fast 3G/4x CPU. Evidence is under `.artifacts/docs-site` and `.artifacts/docs`.

`npm run test:install` packs the built package, creates an empty project outside the repository, reads the npm commands from Getting started and substitutes only the local tarball for the registry package name. It copies the exact documented files and checks the drawn planet in Chrome.

`npm run test:compatibility` records fixed-camera, fixed-clock stills for three kinds, with and without companions, and canonical hashes for all kinds under `.artifacts/compatibility/<three version>`. Record 0.185.1 first, then run `npm run test:compatibility -- --compare` with the candidate version. Bare surfaces must match exactly; companion differences must stay within the measured three-channel-step bound. Inspect the stills and differences and run the complete suites before changing supported peer releases.
