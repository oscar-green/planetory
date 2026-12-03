import { blueprintBuffers, createBlueprint, createBlueprintPreview, type BlueprintPreview, type WorldDescription } from 'planetory'
import { createArt, type Art } from './art.js'
import { fieldBuffers, fieldsOf, type Fields } from './fields.js'

/*
 * Builds a world's blueprint, its line art and its morph fields off the page,
 * so the drawing on screen keeps moving while a choice regenerates the data.
 * Asked for a preview, it first answers with the quick coarse pass (plates,
 * climate and a coarse terrain), then with the whole blueprint.
 */
export type WizardRequest = { id: number; world: WorldDescription; preview: boolean }
export type WizardResult =
  | { id: number; stage: 'preview'; preview: BlueprintPreview; fields: Fields; ms: number }
  | {
      id: number
      stage: 'full'
      blueprint: ReturnType<typeof createBlueprint>
      art: Art
      fields: Fields
      timings: { preview: number; blueprint: number; art: number }
    }
  | { id: number; stage: 'error'; error: string }

function buffersOf(value: unknown): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>()
  const visit = (v: unknown) => {
    if (ArrayBuffer.isView(v)) buffers.add(v.buffer as ArrayBuffer)
    else if (v && typeof v === 'object') Object.values(v).forEach(visit)
  }
  visit(value)
  return [...buffers]
}

self.onmessage = (event: MessageEvent<WizardRequest>) => {
  const { id, world, preview } = event.data
  try {
    const started = performance.now()
    let previewMs = 0
    if (preview) {
      const first = createBlueprintPreview(world)
      const fields = fieldsOf(first)
      previewMs = performance.now() - started
      const message: WizardResult = { id, stage: 'preview', preview: first, fields, ms: previewMs }
      self.postMessage(message, { transfer: [...new Set([...buffersOf(first), ...fieldBuffers(fields)])] })
    }
    const begun = performance.now()
    const blueprint = createBlueprint(world)
    const built = performance.now()
    const art = createArt(blueprint)
    const fields = fieldsOf(blueprint)
    const timings = { preview: previewMs, blueprint: built - begun, art: performance.now() - built }
    const result: WizardResult = { id, stage: 'full', blueprint, art, fields, timings }
    self.postMessage(result, { transfer: [...new Set([...blueprintBuffers(blueprint), ...buffersOf(art), ...fieldBuffers(fields)])] })
  } catch (error) {
    self.postMessage({ id, stage: 'error', error: error instanceof Error ? error.message : String(error) } satisfies WizardResult)
  }
}
