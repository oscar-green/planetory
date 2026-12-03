import { newWorld, sampleClimate } from 'planetory'
import { show } from '../host.js'
const world = newWorld('continents', 7)
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
worker.onmessage = ({ data: blueprint }) => {
  const { width, height, data } = blueprint.height
  const canvas = document.querySelector('#map')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  const pixels = context.createImageData(width, height)
  // Blueprint row zero is south; canvas row zero is north.
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const v = data[(height - 1 - y) * width + x]
      const i = (y * width + x) * 4
      pixels.data.set(v > blueprint.seaLevel ? [v * 200, v * 240, v * 140, 255] : [20, 60, 100, 255], i)
    }
  context.putImageData(pixels, 0, 0)
  canvas.dataset.ready = 'true'
  canvas.title = JSON.stringify(sampleClimate(blueprint, [1, 0, 0]))
  worker.terminate()
}
worker.postMessage(world)
addEventListener('pagehide', () => worker.terminate(), { once: true })
await show(world)
