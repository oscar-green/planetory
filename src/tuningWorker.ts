import { buildLandMaps } from './surface/landMaps.js'
import type { ValleyRequest } from './tuning.js'

self.onmessage = (event: MessageEvent<ValleyRequest>) => {
  try {
    const r = event.data
    self.postMessage({
      land: buildLandMaps(r.field, r.biomes, r.weights, r.width, r.height, r.sea, r.seed, r.climateSeed, r.valleyStrength),
    })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
