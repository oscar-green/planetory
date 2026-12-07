# Save and load worlds

Save the world, not the three.js scene. `worldToJson` validates and normalises it. `worldFromJson` validates text and throws `WorldError` for the first bad field.

[Run this example](../examples/saving/index.html?mute=1). Try a seed of `-1` or the colour `blue`.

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

Camera, quality and time are yours to save separately.

## Keeping a planet for years

Defaults can change between package versions. To keep exact geography, also save `resolveWorld(world).body`. It is the complete, versioned input of the [generator](generator.md).


Draw saved geography under a world's look with `options.body`. Both solid and gas bodies work:

```js
import { parsePlanetBody } from 'planetory/generator'
import { createPlanetSystem, resolveWorld } from 'planetory'

const body = parsePlanetBody(JSON.parse(savedBodyJson))
const system = createPlanetSystem(renderer, world, { body })
const resolved = resolveWorld(world, body) // the same body and look, without constructing a system
```

The body supplies terrain, climate, cloud coverage, gas bands, storms and generator seeds. Those world overrides are ignored; the world is still validated. The world supplies kind/style, presentation, palette colour overrides, moons, rings, axis and companion seeds. Palette overrides recolour the body without changing geography. A gas body with a solid kind, or the reverse, throws `WorldError`; different solid families are allowed. Live `apply` keeps the saved geography. `canApply` remains conservative about generator fields.

With no kind chosen, pass the body itself. This preserves its palette and chooses the plain family look, or the gas palette's matching look (falling back to the ordinary giant look for an unknown palette):

```js
const system = createPlanetSystem(renderer, body)
const plainStyle = resolveWorld(body).style
await system.ready
```

Body-only systems use the body's seed for their default companions and axis. A later `apply(world)` explicitly selects that world's catalogue look.

### Compatibility with 0.1.3

Bodies generated at release commit `25912c9` still parse unchanged. Tests pin full 1024 × 512 field SHA-256 hashes for continental, island, cold-steppe and alien solids, plus a lagoon gas giant; solid biome buffers match too. Fixtures include both `createPlanetBody` and the former `createPlanetDefinition`. No geography change was found. These checks cover saved definitions, not an assurance that future catalogue defaults or rendering will stay visually identical.
