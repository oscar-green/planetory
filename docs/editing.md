# Change a planet while it runs

Some fields apply at once. The rest need a new system. Ask the system which:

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

`host.replace` in the [shared example host](../examples/host.js) builds the new system, keeps drawing the old one until `ready` resolves, then swaps and disposes. [Run the editing example](../examples/editing/index.html?mute=1).

## Live or rebuild

- Live: spin, tilt, sun position, moons, rings, the strength fields, air density, gas band contrast, and the cloud, lava, deep sea, tar, shallows, atmosphere, city, gas band, storm and sunlight colours. The [field tables](customize.md#number-fields) mark each one.
- Rebuild: seed, kind, style, liquid, climate, plates and land colours. Also `quality` and `sky`, which are options, not world fields.

A new atmosphere colour or air density shows a moment later (about 0.2 s), once a worker has built its scattering tables. The old air stays on screen until then.

`canApply(next)` is conservative. It can ask for a rebuild when an override equals the default. It returns false after disposal.

## Replacing safely

- Keep drawing the old system until the new one is ready. On failure, keep the old one and show the error.
- Two systems exist for a moment. Allow memory for both.
- Ignore a result that arrives after a newer request. The example host does this with a revision counter.
- `dispose()` cancels pending work and rejects `ready`. Attach a rejection handler first.
- Debounce sliders that trigger rebuilds.
