# Save and load worlds

Save the world description, not a three.js scene. JSON stores the format, version, kind, seed and overrides. `worldToJson` validates and normalizes it; `worldFromJson` validates imported text and throws `WorldError` for the first bad field.

[Run this example](../examples/saving/index.html?mute=1). Try an invalid seed or a colour such as `blue`; the old picture stays visible when validation fails.

<!-- example: examples/saving/main.js -->
```js
import { newWorld, worldFromJson, worldToJson, worldFromParams, worldToParams, WorldError } from 'planetory'
import { show } from '../host.js'
let world = newWorld('islands', 42)
const error = document.querySelector('#error')
try {
  if (new URLSearchParams(location.search).has('kind')) world = worldFromParams(new URLSearchParams(location.search))
} catch (problem) {
  error.textContent = problem.message
}
const host = await show(world)
const text = document.querySelector('#json')
text.value = worldToJson(world)
document.querySelector('#save').onclick = () => {
  text.value = worldToJson(world)
}
document.querySelector('#load').onclick = async () => {
  try {
    const next = worldFromJson(text.value)
    await host.replace(next)
    world = next
    error.textContent = ''
  } catch (problem) {
    error.textContent = problem instanceof WorldError ? problem.message : String(problem)
  }
}
document.querySelector('#address').onclick = () => {
  const query = worldToParams(world)
  query.set('mute', '1')
  history.replaceState(null, '', `?${query}`)
}
```

## Address-bar form

`worldToParams` returns URLSearchParams. `worldFromParams` reads known world parameters and ignores unrelated parameters such as `mute`. Unlike object/JSON validation, it does not reject unknown query keys. Colours use `c.name=rrggbb`; rings use comma-separated `inner:outer:opacity:rrggbb` bands. Missing kind/seed default to continents/1.

Camera, quality and time are application settings; save them separately. An empty ring list means no rings, the same as the default. The URL form omits empty rings, so normalized objects need not be byte-for-byte identical even when they describe the same picture.

## Long-lived data

Keep the world format version and the package version used to generate it. For durable geometry, also retain the resolved body returned by `resolveWorld(world).body` and its generator/sampler versions, or retain canonical data. Authoring defaults and cosmetic rendering are different contracts. See [world format](world-format.md) and [Node generation](generator.md).
