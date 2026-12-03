# Change a planet while it runs

Keep drawing the current system while a candidate prepares. Swap only after its `ready` promise resolves, then dispose the old system. On failure, keep the old picture and show the error. The [shared host](../examples/host.js) implements cancellation, stale-result rejection and teardown; [run the editing example](../examples/editing/index.html?mute=1).

## Decide whether to rebuild

`NUMBER_FIELDS` and `COLOR_FIELDS` mark live fields. Live edits include spin, tilt, sun position, companion counts, rings, cloud tint and presentation strengths. Seed, kind, style, liquid, climate, plates, air optics and baked palette colours require preparation. Quality and star-sky options also require a replacement.

In this release, `system.canApply` checks colour-program compatibility only. It does **not** check whether a seed or terrain field changed, and `apply` retains the old body. Use the preparation-field comparison below as well. `liveColours: true` builds the optional colour uniforms up front; it does not make baked terrain colours live.

<!-- example: examples/editing/changes.js -->
```js
import { COLOR_FIELDS, NUMBER_FIELDS, parseWorld } from 'planetory'

// canApply checks colour-program support; also compare the preparation fields.
export function preparationKey(input) {
  const world = { ...parseWorld(input) }
  for (const field of NUMBER_FIELDS) if (field.live) delete world[field.key]
  delete world.rings
  world.colors = Object.fromEntries(Object.entries(world.colors ?? {}).filter(([key]) => !COLOR_FIELDS.find(f => f.key === key).live))
  return JSON.stringify(world)
}
export async function change(host, previous, next) {
  next = parseWorld(next)
  if (preparationKey(previous) === preparationKey(next) && host.system.canApply(next)) {
    host.system.apply(next)
  } else {
    // replace keeps drawing the current system until the candidate's ready resolves.
    await host.replace(next, { liveColours: true })
  }
  return next
}
```

## Keep requests in order

The buttons serialize changes so an older asynchronous edit cannot overwrite a newer world value. `host.replace` also rejects late candidates by revision. In a slider UI, debounce expensive replacements and handle rejected readiness promises.

<!-- example: examples/editing/main.js -->
```js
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
```

`dispose()` cancels pending work. Attach a rejection handler to `ready` before cancellation. A candidate and the visible system coexist briefly, so allow memory for both. In applications with independent renderer ownership, the lab's separate-frame approach is another option.
