import { blueprintBuffers, createBlueprint, type WorldDescription } from 'planetory'
import { createArt, type Art } from './art.js'

/*
 * Builds a world's blueprint and its line art off the page, so the drawing on
 * screen stays up and responsive while a choice regenerates the data.
 */
export type WizardRequest = { id: number; world: WorldDescription }
export type WizardResult =
  | { id: number; blueprint: ReturnType<typeof createBlueprint>; art: Art; timings: { blueprint: number; art: number } }
  | { id: number; error: string }

function artBuffers(art: Art): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>()
  const visit = (value: unknown) => {
    if (ArrayBuffer.isView(value)) buffers.add(value.buffer as ArrayBuffer)
    else if (value && typeof value === 'object') Object.values(value).forEach(visit)
  }
  visit(art)
  return [...buffers]
}

self.onmessage = (event: MessageEvent<WizardRequest>) => {
  const { id, world } = event.data
  try {
    const started = performance.now()
    const blueprint = createBlueprint(world)
    const built = performance.now()
    const art = createArt(blueprint)
    const timings = { blueprint: built - started, art: performance.now() - built }
    const result: WizardResult = { id, blueprint, art, timings }
    self.postMessage(result, { transfer: [...new Set([...blueprintBuffers(blueprint), ...artBuffers(art)])] })
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies WizardResult)
  }
}
