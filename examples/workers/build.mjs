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
  .replace('<a href="../../lab/docs/index.html?mute=1">Docs</a>', '<span>Planetory · esbuild</span>')
await writeFile(`${outdir}/index.html`, html)
await copyFile('examples/example.css', `${outdir}/example.css`)
