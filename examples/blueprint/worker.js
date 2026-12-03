import { createBlueprint, blueprintBuffers } from 'planetory'
self.onmessage = event => {
  const blueprint = createBlueprint(event.data)
  self.postMessage(blueprint, { transfer: blueprintBuffers(blueprint) })
}
