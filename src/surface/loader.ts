import { configuredSurfaceWorker } from '../runtime.js'
import { crossOriginWorker } from '../crossOrigin.js'
import { planetBodyKey, type PlanetBody } from '../generator/body.js'
import { validPlanetReply, type PlanetPixels } from './data.js'
import type { AirReply, AirRequest, SurfaceRequest, SurfaceTiming } from './workerRuntime.js'
import { airOptics, airOpticsKey, validAirTables, type PlanetAir } from './airTables.js'

// Reuse the warmed worker from one planet to the next. Keep only one idle worker.
let idle: Worker | undefined
function release(worker: Worker) {
  worker.onmessage = worker.onerror = worker.onmessageerror = null
  if (idle) worker.terminate()
  else idle = worker
}

function requestPixels<T>(input: unknown, validate: (value: unknown) => value is T, onTiming?: (timing: SurfaceTiming) => void) {
  let worker: Worker | undefined, deadline: ReturnType<typeof setTimeout> | undefined
  let attempts = 0,
    settled = false
  let reject!: (error: Error) => void
  const stop = () => {
    clearTimeout(deadline)
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      worker.terminate()
      worker = undefined
    }
  }
  const data = new Promise<T>((resolve, fail) => {
    reject = fail
    const start = () => {
      if (settled) return
      attempts++
      const failed = (reason?: unknown) => {
        stop()
        if (settled) return
        if (attempts < 2) start()
        else {
          settled = true
          fail(new Error('Planet generation failed. Reload the view to retry.', { cause: reason }))
        }
      }
      try {
        worker =
          idle ??
          configuredSurfaceWorker() ??
          crossOriginWorker('./worker.js', import.meta.url) ??
          new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
        idle = undefined
        const owner = worker
        worker.onmessage = (event: MessageEvent<{ data?: unknown; error?: string; timing?: SurfaceTiming }>) => {
          if (settled || worker !== owner) return
          if (event.data.timing) onTiming?.(event.data.timing)
          if (!validate(event.data.data)) {
            failed(event.data.error ?? 'Invalid pixel response')
            return
          }
          settled = true
          clearTimeout(deadline)
          worker = undefined
          release(owner)
          resolve(event.data.data)
        }
        worker.onerror = worker.onmessageerror = failed
        deadline = setTimeout(failed, 12_000)
        worker.postMessage(input)
      } catch {
        failed()
      }
    }
    queueMicrotask(start)
  })
  // Owners still receive rejection; cancellation before adoption is not unhandled.
  void data.catch(() => {})
  return {
    data,
    cancel() {
      if (settled) return
      settled = true
      stop()
      reject(new Error('Planet preparation cancelled'))
    },
  }
}

/** A world's canonical pixels; solid worlds dressed in `air` also get its scattering tables. */
export function requestPlanetPixels(body: PlanetBody, air?: PlanetAir) {
  const input: SurfaceRequest = { kind: 'surface', body, air }
  return { key: planetBodyKey(body), ...requestPixels<PlanetPixels>(input, value => validPlanetReply(value, body)) }
}
/** Preparation benches: the real worker path, with the worker's per-phase timing. */
export function requestPlanetPixelsTimed(body: PlanetBody, air?: PlanetAir) {
  let timing: SurfaceTiming | undefined
  const input: SurfaceRequest = { kind: 'surface', body, air }
  const request = requestPixels<PlanetPixels>(
    input,
    value => validPlanetReply(value, body),
    value => (timing = value),
  )
  return { ...request, timing: () => timing }
}
/** Only the scattering tables of `air`, for a live air edit on a built surface. */
export function requestAirTables(air: PlanetAir) {
  const key = airOpticsKey(airOptics(air)),
    input: AirRequest = { kind: 'air', air }
  return requestPixels<AirReply>(input, (value): value is AirReply => {
    const reply = value as AirReply | undefined
    return reply?.key === key && validAirTables(reply.tables)
  })
}
