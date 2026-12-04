const blobs = new Map<string, string>()

/**
 * A browser will not start a module worker from another origin, such as a CDN.
 * When Planetory itself was loaded from one, start a same-origin blob worker that
 * imports the script instead. Same origin returns undefined: the caller then uses
 * the plain `new Worker(new URL(...))` pattern that bundlers rewrite.
 */
export function crossOriginWorker(name: string, base: string) {
  const here = globalThis.location?.origin
  if (!here || new URL(base).origin === here) return undefined
  const href = new URL(name, base).href
  let blob = blobs.get(href)
  if (!blob) {
    blob = URL.createObjectURL(new Blob([`import ${JSON.stringify(href)}`], { type: 'text/javascript' }))
    blobs.set(href, blob)
  }
  return new Worker(blob, { type: 'module' })
}
