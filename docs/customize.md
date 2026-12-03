# Choose a world

Start with `newWorld(kind, seed)`, then validate overrides with `parseWorld`. The same saved inputs select the same geography. A quality change does not change it.

[Run islands and the ringed giant](../examples/customize/index.html?mute=1).

<!-- example: examples/customize/worlds.js -->
```js
import { newWorld, parseWorld } from 'planetory'

export const islands = parseWorld({
  ...newWorld('islands', 42),
  warmth: 0.9,
  moisture: 0.65,
  seaLevel: 0.55,
  plates: 18,
  cloudCover: 0.3,
  moons: 2,
  colors: { ocean: '#13677e', forest: '#456842', clouds: '#fff4e0' },
})
export const giant = parseWorld({
  ...newWorld('giant', 19),
  bands: 12,
  stormCount: 3,
  moons: 2,
  axisTilt: 28,
  rings: [{ inner: 1.4, outer: 2.4, opacity: 0.7, color: '#c8b89a' }],
  colors: { band1: '#634f43', band2: '#ab8560', band3: '#dec49a', band4: '#fff0d2' },
})
```

## Kinds and styles

`WORLD_KINDS` lists continents, monsoon, steppe, islands, alien, desert, ice, dark, giant, ice-giant and hot-giant. Each kind lists its starting styles. Pass a style ID as the third argument to `newWorld`. `changeKind` drops overrides that do not apply to the new body and drops the former style.

Seeds are whole numbers from 0 to 4294967295. Save the seed rather than inventing a new one on every render. Defaults come from the kind, style and seed; `resolveWorld(world).defaults` tells you what an omitted field means.

## Climate and colour

`warmth`, `moisture`, `seaLevel`, `cloudCover` and `plates` change solid-world generation. `warmth` and `moisture` are generator controls, not degrees Celsius or rainfall in millimetres. Read limits and help from `NUMBER_FIELDS`, and filter with `appliesTo(field, kind)`. Gas worlds use bands, turbulence, contrast and stormCount instead.

Colours are six-digit sRGB hex strings. `COLOR_FIELDS` lists supported names and body restrictions. Do not preconvert these hex values to linear light; resolution does that. Some colours are baked into generated data, so use the [editing pattern](editing.md).

## Companions

`moons` selects zero to four seeded moons; `moonSize` scales them. Ring bands specify inner and outer radii in planet-radius multiples, opacity and colour. At most four bands are accepted. `outer` must exceed `inner`. Rings and moons follow the equatorial tilt. A giant has no rings unless you supply them. Frame the camera far enough back to include their outer radii.
