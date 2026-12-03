# Documentation maintenance

The Markdown guide is rendered by `lab/docs/` in development and static builds. Marked is an MIT-licensed development dependency. No remote Markdown or scripts are loaded. The sidebar is defined in `lab/docs/main.js`.

Code fences preceded by `<!-- example: path -->` are exact copies of the named example file. After an example edit run `npm run docs:generate`; `npm test` compares every marked fence against its file. The smallest example is also used in README and the tarball installation proof.

`npm run docs:generate` regenerates API signatures from the TypeScript compiler's exported symbols, including types and star re-exports. Descriptions come from declaration comments or `scripts/api-descriptions.json`. Tests compare the complete public export sets, signatures and descriptions with all three reference pages. Broken local Markdown links are rejected.

`npm run test:docs-browser` checks examples and rendered docs, interactions, pixels, errors, phone overflow, static output and the independent esbuild worker build. It records screenshots and quality measurements under `.artifacts/docs`. `npm run test:browser` includes this suite after the existing lab checks. `npm run test:install` builds a tarball, creates an empty project outside the repository, installs it with fresh Vite and follows the getting-started files literally. It saves a screenshot and the exact installation transcript.

The package build (`dist/`) and site build (`site/`) have separate output directories. `npm run build:site` builds the package before the lab. Only package files listed in package.json enter the tarball. Examples use `mute=1` in every browser check.
