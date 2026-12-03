# Change a planet while it runs

Keep drawing the current system while a candidate prepares. Swap only after its `ready` promise resolves, then dispose the old system. On failure, keep the old picture and show the error. The [shared host](../examples/host.js) implements cancellation, stale-result rejection and teardown; [run the editing example](../examples/editing/index.html?mute=1).

## Decide whether to rebuild

`NUMBER_FIELDS` and `COLOR_FIELDS` mark live fields. Live edits include spin, tilt, sun position, companion counts, rings, cloud tint and presentation strengths. Seed, kind, style, liquid, climate, plates, air optics and baked palette colours require preparation. Quality and star-sky options also require a replacement.

Use `system.canApplyLive(next)` before `system.apply(next)`. It validates the world and checks every construction field plus the built shader's colour support. It is conservative: adding an explicit construction override can require a rebuild even when it equals the default. It returns false after disposal. The older `canApply` remains a colour-program check; new code should use `canApplyLive`.

`liveColours: true` builds optional colour uniforms up front. It does not make baked terrain colours live. Quality and sky are renderer options, outside the world; replacing either still requires a new system.

<!-- example: examples/editing/changes.js -->
```js
import { parseWorld } from 'planetory'

export async function change(host, next) {
  next = parseWorld(next)
  if (host.system.canApplyLive(next)) {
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
    world = await change(host, transform(world))
  })
}
document.querySelector('#live').onclick = () => edit(w => ({ ...w, sunAzimuth: (w.sunAzimuth ?? 70) === 70 ? -40 : 70 }))
document.querySelector('#rebuild').onclick = () => edit(w => ({ ...w, seed: w.seed + 1 }))
```

`dispose()` cancels pending work. Attach a rejection handler to `ready` before cancellation. A candidate and the visible system coexist briefly, so allow memory for both. In applications with independent renderer ownership, the lab's separate-frame approach is another option.
