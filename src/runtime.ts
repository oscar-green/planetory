/** What `configurePlanetory` accepts. */
export type PlanetoryOptions = {
  /** Makes the surface worker, when your bundler cannot emit it. See the workers guide. */
  surfaceWorker?: () => Worker
}
let options: PlanetoryOptions = {}
let developmentOption: ((name: string) => string | undefined) | undefined

/** Set before creating a system. Pass `{}` to restore the defaults. */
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
