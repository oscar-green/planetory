# Save and load worlds

Save the world, not the three.js scene. `worldToJson` validates and normalises it. `worldFromJson` validates text and throws `WorldError` for the first bad field.

[Run this example](../examples/saving/index.html). Try a seed of `-1` or the colour `blue`.

<!-- example: examples/saving/main.js#L12-L25 -->
```js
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
```

Saved worlds hold `format`, `version`, `kind`, `seed` and your overrides only. Defaults are not written out.

## URLs

`worldToParams` returns `URLSearchParams`. `worldFromParams` reads them back and ignores parameters it does not know.

- Colours: `c.ocean=13677e`.
- Rings: `inner:outer:opacity:rrggbb`, separated by commas.
- A missing kind or seed means `continents` and `1`.

Camera, quality and time are not included. Save them separately.

## Keep exact geography

Defaults can change between package versions. To keep the exact geography, also save `resolveWorld(world).body`. It is the complete, versioned input of the [generator](generator.md).

To draw a saved body under a world's look, pass it as `options.body`. Solid and gas bodies both work:

```js
import { parsePlanetBody } from 'planetory/generator'
import { createPlanetSystem, resolveWorld } from 'planetory'

const body = parsePlanetBody(JSON.parse(savedBodyJson))
const system = createPlanetSystem(renderer, world, { body })
const resolved = resolveWorld(world, body) // the same body and look, without constructing a system
```

- The body supplies terrain, climate, cloud coverage, gas bands, storms and generator seeds. World overrides for those are ignored, but the world is still validated.
- The world supplies the kind and style, colours, moons, rings and axis. Colour overrides recolour the body without changing its geography.
- A gas body with a solid kind, or the reverse, throws `WorldError`. Different solid families are allowed.
- `apply` keeps the saved geography. `canApply` still returns false for changes to generator fields.

Without a world, pass the body itself. It keeps its own palette and gets the plain look of its family or gas palette:

```js
const system = createPlanetSystem(renderer, body)
const plainStyle = resolveWorld(body).style
await system.ready
```

A system built from a body alone takes its default moons, rings and axis from the body's seed. A later `apply(world)` switches to that world's look.
