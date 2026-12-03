/** Host integration. Configure before constructing a system or surface. */
export type PlanetoryOptions = {
  developmentOption?: (name: string) => string | undefined
  requestFrame?: (callback: FrameRequestCallback) => () => void
  surfaceWorker?: () => Worker
  tuningWorker?: () => Worker
  diagnostics?: (name: string, value: unknown) => void
}
let options: PlanetoryOptions = {}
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
export function configuredTuningWorker() {
  return options.tuningWorker?.()
}
export function reportDiagnostic(name: string, value: unknown) {
  options.diagnostics?.(name, value)
}
