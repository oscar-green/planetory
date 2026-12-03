import { newWorld } from 'planetory'
import { show } from '../host.js'
const world = newWorld('continents', 7)
const select = document.querySelector('#quality')
const host = await show(world, { quality: select.value })
select.onchange = () => host.replace(world, { quality: select.value })
const timer = setInterval(() => {
  const frames = host.frameTimes.sort((a, b) => a - b)
  const median = frames[Math.floor(frames.length / 2)] ?? 0
  const p95 = frames[Math.floor(frames.length * 0.95)] ?? 0
  document.querySelector('#measurements').textContent = JSON.stringify(
    {
      quality: select.value,
      readyMs: Number(document.body.dataset.readyMs),
      frames: frames.length,
      medianMs: +median.toFixed(2),
      p95Ms: +p95.toFixed(2),
      viewport: [innerWidth, innerHeight],
      pixelRatio: host.renderer.getPixelRatio(),
      geometries: host.renderer.info.memory.geometries,
      textures: host.renderer.info.memory.textures,
    },
    null,
    2,
  )
}, 250)
addEventListener('pagehide', () => clearInterval(timer), { once: true })
