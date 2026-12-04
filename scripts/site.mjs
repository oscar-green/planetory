import { gzipSync } from 'node:zlib'
import { legacyTarget } from './siteRouting.mjs'
import { createServer as createLab, build as buildLab } from 'vite'
import { createServer as createDocs, build as buildDocs, createMarkdownRenderer } from 'vitepress'
import { readFile, mkdir, writeFile, copyFile, stat } from 'node:fs/promises'
import { resolve, extname, dirname, sep } from 'node:path'
import { createServer as httpServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { markdownFiles } from './docs.mjs'

export async function startSite({ port = 5353, docsPort = 5357 } = {}) {
  const docs = await createDocs('docs', { host: '127.0.0.1', port: docsPort, strictPort: docsPort !== 0 })
  await docs.listen()
  const actualDocsPort = docs.httpServer.address().port
  let lab
  try {
    lab = await createLab({
      server: { port, strictPort: port !== 0, open: false, proxy: { '/docs/': `http://127.0.0.1:${actualDocsPort}` } },
    })
    await lab.listen()
    return {
      origin: `http://127.0.0.1:${lab.httpServer.address().port}`,
      docsPort: actualDocsPort,
      close: async () => {
        await lab.close()
        await docs.close()
      },
    }
  } catch (error) {
    await docs.close()
    throw error
  }
}
export async function buildSite() {
  await buildLab()
  await buildDocs('docs')
  // Only files linked by the guide are copied for on-demand source reading.
  const md = await createMarkdownRenderer(process.cwd())
  for (const file of markdownFiles()) {
    const tokens = md.parse(await readFile(file, 'utf8'), {})
    for (const token of tokens.flatMap(token => token.children ?? [])) {
      const href = token.type === 'link_open' && token.attrGet('href')
      if (!href || /^(https?:|mailto:|#)/.test(href)) continue
      const path = resolve(dirname(file), href.split(/[?#]/)[0])
      if (!['.js', '.mjs', '.ts', '.css', '.json'].includes(extname(path))) continue
      if (!path.startsWith(process.cwd() + sep)) throw new Error(`Source outside project: ${path}`)
      const target = resolve('site', path.slice(process.cwd().length + 1))
      await mkdir(dirname(target), { recursive: true })
      await copyFile(path, target)
    }
  }
  const legacy = resolve('site/lab/docs/index.html')
  await mkdir(dirname(legacy), { recursive: true })
  await writeFile(
    legacy,
    `<!doctype html><html><head><meta charset="utf-8"><style>html{background:#121213;color:#e6e6e6;font-family:system-ui,sans-serif}</style><script>location.replace((${legacyTarget.toString()})(location.href))</script></head><body><a href="/docs/?mute=1">Planetory documentation</a></body></html>`,
  )
}
export async function staticServer(root, port = 0) {
  root = resolve(root)
  const server = httpServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      let path = resolve(root, '.' + decodeURIComponent(url.pathname))
      if (!path.startsWith(root + sep) && path !== root) {
        res.writeHead(403).end()
        return
      }
      if ((await stat(path).catch(() => undefined))?.isDirectory()) path += '/index.html'
      else if (!extname(path)) path += '.html'
      const data = await readFile(path)
      // Like a CDN, so a test can load the package from another origin.
      res.setHeader('access-control-allow-origin', '*')
      res.setHeader(
        'content-type',
        {
          '.js': 'text/javascript',
          '.mjs': 'text/javascript',
          '.html': 'text/html',
          '.css': 'text/css',
          '.png': 'image/png',
          '.webp': 'image/webp',
          '.svg': 'image/svg+xml',
          '.json': 'application/json',
          '.ts': 'text/plain',
        }[extname(path)] ?? 'application/octet-stream',
      )
      if (data.length > 1024 && /gzip/.test(req.headers['accept-encoding'] ?? '') && /\.(html|css|js|mjs|json|ts)$/.test(path)) {
        res.setHeader('content-encoding', 'gzip')
        res.setHeader('vary', 'Accept-Encoding')
        res.end(gzipSync(data))
      } else res.end(data)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve))
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const option = (name, fallback) => (process.argv.includes(name) ? Number(process.argv[process.argv.indexOf(name) + 1]) : fallback)
  const mode = process.argv[2]
  if (mode === 'build') await buildSite()
  else {
    const site =
      mode === 'dev'
        ? await startSite({ port: option('--port', 5353), docsPort: option('--docs-port', 5357) })
        : await staticServer('site', option('--port', 5356))
    console.log(`Planetory: ${site.origin}; docs backend: ${site.docsPort ?? 'static'}`)
    for (const signal of ['SIGINT', 'SIGTERM'])
      process.once(signal, async () => {
        await site.close()
        process.exit(0)
      })
  }
}
