export function legacyTarget(raw) {
  const url = new URL(raw, 'http://localhost')
  const page = url.searchParams.get('page') ?? 'index'
  return `/docs/${page === 'index' || !/^[a-z0-9/-]+$/.test(page) ? '' : page}?mute=1${url.hash}`
}
export function legacyDocs() {
  return {
    name: 'legacy-docs',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith('/lab/docs/')) {
          res.writeHead(302, { Location: legacyTarget(req.url) }).end()
        } else next()
      })
    },
  }
}
