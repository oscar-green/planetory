import { gzipSync } from 'node:zlib'
import { legacyTarget } from './siteRouting.mjs'
import { createServer as createLab, build as buildLab } from 'vite'
import { createServer as createDocs, build as buildDocs, createMarkdownRenderer } from 'vitepress'
import { readFile, mkdir, writeFile, copyFile, stat } from 'node:fs/promises'
import { readdirSync, existsSync } from 'node:fs'
import { resolve, extname, dirname, sep } from 'node:path'
import { createServer as httpServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const loopback = '127.0.0.1'

export async function startSite({ host = loopback, port, docsPort } = {}) {
  // macOS can exhaust native watchers while Vite continues serving cached modules.
  const watch =
    process.platform === 'darwin'
      ? { usePolling: true, interval: 300, ignored: ['**/.artifacts/**', '**/site/**', '**/dist/**'] }
      : undefined
  const docs = await createDocs('docs', { host: loopback, port: docsPort ?? 5357, strictPort: Boolean(docsPort), watch })
  await docs.listen()
  const actualDocsPort = docs.httpServer.address().port
  let lab
  try {
    lab = await createLab({
      resolve: {
        alias: {
          'planetory/worker': resolve('src/worker.ts'),
          'planetory/generator': resolve('src/generator/index.ts'),
          planetory: resolve('src/index.ts'),
          '../../dist': resolve('src'),
        },
      },
      server: {
        host,
        port: port ?? 5353,
        strictPort: Boolean(port),
        open: false,
        watch,
        proxy: { '/docs/': `http://${loopback}:${actualDocsPort}` },
      },
    })
    await lab.listen()
    const [origin, ...networkOrigins] = [...lab.resolvedUrls.local, ...lab.resolvedUrls.network].map(url => new URL(url).origin)
    return {
      origin,
      networkOrigins,
      docsPort: actualDocsPort,
      close: async () => {
        await lab.close()
        await docs.close()
      },
    }
  } catch (error) {
    await Promise.all([lab?.close(), docs.close()])
    throw error
  }
}
export async function buildSite() {
  const { markdownFiles } = await import('./docs.mjs')
  await buildLab()
  await buildDocs('docs')
  if (process.env.OGRE_STATS === '1') {
    for (const file of ['site/index.html', 'site/lab/planet-viewer.html']) {
      const html = await readFile(file, 'utf8')
      await writeFile(file, html.replace('</head>', '<script defer src="/_ogre/measure.js"></script></head>'))
    }
  }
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
  // The guide writes its own sitemap. This one lists the pages beside it.
  const examples = readdirSync('examples', { withFileTypes: true }).filter(d => existsSync(`site/examples/${d.name}/index.html`))
  const pages = ['/', '/lab/planet-viewer.html', ...examples.map(d => `/examples/${d.name}/`)]
  await writeFile(
    'site/sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map(page => `  <url><loc>https://planetory.ogre.se${page}</loc></url>`).join('\n')}\n</urlset>\n`,
  )
  const legacy = resolve('site/lab/docs/index.html')
  await mkdir(dirname(legacy), { recursive: true })
  await writeFile(
    legacy,
    `<!doctype html><html><head><meta charset="utf-8"><style>html{background:#121213;color:#e6e6e6;font-family:system-ui,sans-serif}</style><script>location.replace((${legacyTarget.toString()})(location.href))</script></head><body><a href="/docs/">Planetory documentation</a></body></html>`,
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
  const mode = process.argv[2]
  if (mode === 'build') await buildSite()
  else {
    const args = process.argv.slice(3).map((arg, index, allArgs) => {
      const next = allArgs[index + 1]
      return arg === '--host' && (next === undefined || next.startsWith('-')) ? '--host=0.0.0.0' : arg
    })
    const { values } = parseArgs({
      args,
      options: { host: { type: 'string' }, port: { type: 'string' }, 'docs-port': { type: 'string' } },
    })
    if (values.host === '') throw new Error('--host requires an address')
    const port = values.port === undefined ? undefined : Number(values.port)
    const docsPort = values['docs-port'] === undefined ? undefined : Number(values['docs-port'])
    const site = mode === 'dev' ? await startSite({ host: values.host, port, docsPort }) : await staticServer('site', port ?? 5356)
    console.log(`Planetory: ${site.origin}/lab/planet-viewer.html`)
    for (const origin of site.networkOrigins ?? []) console.log(`  Network: ${origin}/lab/planet-viewer.html`)
    for (const signal of ['SIGINT', 'SIGTERM'])
      process.once(signal, async () => {
        await site.close()
        process.exit(0)
      })
  }
}
