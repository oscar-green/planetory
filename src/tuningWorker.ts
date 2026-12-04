import { buildLandMaps } from './surface/landMaps.js'
import type { ValleyRequest } from './tuning.js'

self.onmessage = (event: MessageEvent<ValleyRequest>) => {
  try {
    const r = event.data
    self.postMessage({ land: buildLandMaps(r.field, r.biomes, r.width, r.height, r.sea, r.seed, r.valleyStrength, r.palette) })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
