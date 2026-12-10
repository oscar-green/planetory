/** What `configurePlanetory` accepts. */
export type PlanetoryOptions = {
  /** Makes the surface worker, when your bundler cannot emit it. See the workers guide. */
  surfaceWorker?: () => Worker
  /** Schedule a preparation step on a host frame; return a function that cancels it. Defaults to requestAnimationFrame. */
  requestFrame?: (callback: FrameRequestCallback) => () => void
}
let options: PlanetoryOptions = {}
let developmentOption: ((name: string) => string | undefined) | undefined

/** Set package-wide options. Call it before creating a system. Pass `{}` to restore the defaults. */
export function configurePlanetory(value: PlanetoryOptions) {
  options = { ...value }
}
export function configuredSurfaceWorker() {
  return options.surfaceWorker?.()
}

/** For this repository's lab and tests only: named switches that turn features off and tune looks. Not part of the package's API. */
export function configureDevelopment(read?: (name: string) => string | undefined) {
  developmentOption = read
}
export function devOption(name: string) {
  return developmentOption?.(name)
}

export function configuredRequestFrame(callback: FrameRequestCallback) {
  if (options.requestFrame) return options.requestFrame(callback)
  const id = requestAnimationFrame(callback)
  return () => cancelAnimationFrame(id)
}
