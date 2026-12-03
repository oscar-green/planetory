import { buildLandMaps } from 'planetory/parts'
self.onmessage = ({ data: r }) => {
  try {
    self.postMessage({ land: buildLandMaps(r.field, r.biomes, r.width, r.height, r.sea, r.seed, r.valleyStrength) })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
