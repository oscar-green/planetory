import { newWorld } from 'planetory'
import { show } from '../host.js'
import { change } from './changes.js'
let world = newWorld('continents', 7)
const host = await show(world, { liveColours: true })
// Serialize UI requests. The host also rejects stale replacement results.
let queue = Promise.resolve()
const edit = transform => {
  queue = queue.then(async () => {
    world = await change(host, world, transform(world))
  })
}
document.querySelector('#live').onclick = () => edit(w => ({ ...w, sunAzimuth: (w.sunAzimuth ?? 70) === 70 ? -40 : 70 }))
document.querySelector('#rebuild').onclick = () => edit(w => ({ ...w, seed: w.seed + 1 }))
