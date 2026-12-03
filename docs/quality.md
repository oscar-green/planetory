# Choose a quality level

Use `low`, `medium` or `high` at construction. Start with medium. [Run the measurement page](../examples/quality/index.html?mute=1) on the devices you support.

Low omits bloom, river lines, terrain shadows and animated fine gas streaks. Medium and high increase cosmetic detail and sky density; high adds gas drift. All tiers keep the same canonical geography and weather identities. A lower tier does not make terrain generation disappear.

The compositor uses fewer sky pixels than the full drawing buffer. Your renderer pixel ratio affects the rest of the application too; this example deliberately uses pixel ratio 1. Benchmark at a fixed viewport and camera. Rebuild to change quality.

## Measurements

See the measured table below. Preparation includes generation/cache reads, uploads and shader readiness. Frame intervals are animation-frame wall time, not isolated GPU timings. They include scheduling and may be limited by display cadence or headless Chrome. Resource counts are three.js counts, not GPU memory bytes. Do not treat these as cross-device performance promises.

<!-- measurements -->
Measured on this machine: Apple M5 Max (18 CPU cores), 64 GiB RAM, macOS 27.2, Chrome 157.0.8103.81 in headless mode, on 2026-12-03. World: continents, seed 7. Viewport: 1000 × 760; pixel ratio 1. These are warm replacements after an initial medium preparation, one run per tier, 120 frame intervals each.

| Tier | Ready (ms) | Median frame (ms) | p95 frame (ms) | Textures | Geometries |
| --- | ---: | ---: | ---: | ---: | ---: |
| low | 216.2 | 16.7 | 16.8 | 15 | 6 |
| medium | 217.1 | 16.7 | 16.8 | 23 | 6 |
| high | 215.5 | 16.7 | 16.8 | 23 | 6 |

All three hit the roughly 60 Hz frame cap. This run cannot rank their GPU headroom; it does show the extra texture count for medium/high. Cold generation, another device and simultaneous workloads can take longer. [Raw measurements](quality-measurements.json).
<!-- /measurements -->

## Measurement code

<!-- example: examples/quality/main.js -->
```js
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
```
