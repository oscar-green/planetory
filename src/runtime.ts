/** Host integration. Configure before constructing a system or surface. */
export type PlanetoryOptions = {
  developmentOption?: (name: string) => string | undefined
  requestFrame?: (callback: FrameRequestCallback) => () => void
  surfaceWorker?: () => Worker
  diagnostics?: (name: string, value: unknown) => void
}
let options: PlanetoryOptions = {}
/**
 * Replace the realm's host adapters before construction. Pass `{}` to restore defaults.
 * `surfaceWorker` supplies the module worker when a bundler cannot emit it; see the workers guide.
 */
export function configurePlanetory(value: PlanetoryOptions) {
  options = { ...value }
}
export function devOption(name: string) {
  return options.developmentOption?.(name)
}
export function requestFrame(callback: FrameRequestCallback) {
  if (options.requestFrame) return options.requestFrame(callback)
  const id = requestAnimationFrame(callback)
  return () => cancelAnimationFrame(id)
}
export function configuredSurfaceWorker() {
  return options.surfaceWorker?.()
}
export function reportDiagnostic(name: string, value: unknown) {
  options.diagnostics?.(name, value)
}
