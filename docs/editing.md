---
description: "Change a Planetory planet while it renders. Light, colours, clouds and weather apply at once; other fields need a new planet system."
---

# Change a planet while it runs

Some fields apply immediately. The rest need a new system. Ask the system which:

<!-- example: examples/editing/changes.js -->
```js
import { parseWorld } from 'planetory'

export async function change(host, next) {
  next = parseWorld(next)
  if (host.system.canApply(next)) {
    host.system.apply(next)
  } else {
    // replace keeps drawing the current system until the candidate's ready resolves.
    await host.replace(next)
  }
  return next
}
```

`host.replace` in the [shared example host](../examples/host.js) builds the new system, keeps drawing the old one until `ready` resolves, then swaps and disposes. [Run the editing example](../examples/editing/index.html).

## Live or rebuild

- Live: spin, tilt, sun position, moons, rings, the strength fields, air density, gas band contrast, star style, intensity, glow, rays and every colour. The [field tables](customize.md#number-fields) mark each one.
- Rebuild: seed, kind, planet style, liquid, climate and plates. Also `quality` and `sky`, which are options, not world fields.

A new atmosphere colour or air density takes effect after about 0.2 s, once a worker has built its scattering tables. The old air stays on screen until then. If the request fails, the old air remains and a later edit can retry.

`canApply(next)` is conservative. It can ask for a rebuild when an override equals the default. It returns false after disposal.

## Replacing safely

- Keep drawing the old system until the new one is ready. On failure, keep the old one and show the error.
- Two systems exist briefly. Budget memory for both.
- Ignore a result that arrives after a newer request. The example host does this with a revision counter.
- `dispose()` cancels pending work and rejects `ready`. Attach a rejection handler first.
- Debounce sliders that trigger rebuilds.
