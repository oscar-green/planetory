import { build } from 'esbuild'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
const outdir = '.artifacts/esbuild'
await mkdir(outdir, { recursive: true })
await build({
  entryPoints: ['examples/workers/main.js', 'examples/workers/surface.js', 'examples/workers/tuning.js'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outdir,
  minify: false,
})
const html = (await readFile('examples/workers/index.html', 'utf8'))
  .replace('../example.css', './example.css')
  .replace(/<a href="\/docs\/[^"]*">[^<]*<\/a>/g, '')
await writeFile(`${outdir}/index.html`, html)
await writeFile(`${outdir}/example.css`, (await readFile('examples/example.css', 'utf8')).replace('../theme/', './theme/'))

await mkdir(`${outdir}/theme`, { recursive: true })
await copyFile('theme/tokens.css', `${outdir}/theme/tokens.css`)
