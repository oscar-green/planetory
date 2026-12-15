# Describe a world

A world is a flat JSON object: a kind, a seed and optional overrides. `{ kind: 'islands', seed: 42 }` is a whole world. The same description gives the same world on every quality.

[Run islands and the ringed giant](../examples/customize/index.html).

<!-- example: examples/customize/worlds.js -->
```js
export const islands = {
  kind: 'islands',
  seed: 42,
  warmth: 0.9,
  moisture: 0.65,
  seaLevel: 0.55,
  plates: 18,
  cloudCover: 0.3,
  moons: 2,
  colors: { ocean: '#13677e', forest: '#456842', clouds: '#fff4e0' },
}
export const giant = {
  kind: 'giant',
  seed: 19,
  bands: 12,
  stormCount: 3,
  moons: 2,
  axisTilt: 28,
  rings: [{ inner: 1.4, outer: 2.4, opacity: 0.7, color: '#c8b89a' }],
  colors: { band1: '#634f43', band2: '#ab8560', band3: '#dec49a', band4: '#fff0d2' },
}
```

## Kinds

<!-- table: kinds -->
| Kind | Body | Styles | Description |
| --- | --- | --- | --- |
| `continents` | solid | `wild`, `lit` | Temperate continents with a mixed climate. |
| `monsoon` | solid | `lush` | Warm, wet and lush, with heavy storms. |
| `steppe` | solid | `khaki` | Ice caps over dry, cold plains. |
| `islands` | solid | `sunny`, `stormy` | Mostly sea, with fragmented coasts. |
| `alien` | solid | `teal`, `violet` | Vegetation in unearthly colours. |
| `desert` | solid | `tar` | Dust storms, tar basins and volcanoes feeding lava rivers and molten seas. |
| `ice` | solid | `glacier` | Glaciers, crevasses and frozen seas. |
| `dark` | solid | `sulphur` | Dim, dry and cold, under sulphur haze. |
| `giant` | gas | `teal`, `violet`, `emerald` | Gas giant with storms and folded bands. |
| `ice-giant` | gas | `blue`, `slate` | Soft, hazy gas giant with faint bands. |
| `hot-giant` | gas | `burgundy` | Gas giant glowing on its night side. |
| `star` | star | `solar`, `red`, `white`, `blue` | A glowing surface of churning plasma surrounded by a luminous corona. |
<!-- /table -->

Set `style` to pick one: `{ kind: 'islands', seed: 42, style: 'stormy' }`. The first style is the default. `changeKind(world, kind)` keeps the seed and drops overrides the new kind does not take.

Seeds are whole numbers from 0 to 4294967295.

## Stars

Start with `solar`, `red`, `white` or `blue`. The seed sets the surface pattern. Rotation and plasma motion follow your clock.

```js
const star = { kind: 'star', seed: 7, style: 'blue' }
const system = createPlanetSystem(renderer, star)
await system.ready
system.apply({ ...star, colors: { star: '#ff7099' }, intensity: 1.2, corona: 0.8, rays: 0.15 })
```

The colour tints the surface and its surrounding plasma. In the Star panel, **Glow** (`corona`) controls the smooth halo and rim. **Rays** (`rays`) controls the strength and reach of individual plumes. It defaults to 0.2. Set `rays` to zero for a smooth glow or set both controls to zero for a bare disc. `intensity` scales all three together.

Stars have no day or night side, moons or rings. Their shader runs without terrain or weather workers. Save the world description to recreate a star. The `options.body` argument is for saved planets.

## Number fields

Every field is optional. Leave one out and the kind, style and seed decide it. `resolveWorld(world).defaults` holds the values they chose.

In these tables, `planet` covers both solid and gas planets. `any` includes stars too.

"Live" fields apply to a running system without a rebuild. See [live changes](editing.md).

<!-- table: numbers -->
| Field | Body | Range | Live | Meaning |
| --- | --- | --- | --- | --- |
| `seaLevel` | solid | 0.05 to 0.75 |  | Height of the sea; higher drowns more land. |
| `warmth` | solid | 0.4 to 1.3 |  | Warmer worlds have less ice and more desert. |
| `moisture` | solid | 0.1 to 0.9 |  | Wetter worlds grow forest and jungle. |
| `cloudCover` | solid | 0 to 1 | yes | Share of the sky under cloud. |
| `windSpeed` | solid | 0 to 3 | yes | How fast clouds travel across the ground. At 0× they stay in place but can still form and fade. |
| `weatherChange` | solid | 0 to 2 | yes | How quickly clouds form, change shape and fade. At 0× the wind can still carry and stretch them. |
| `storms` | solid | 0 to 3 | yes | Size and number of storms. Set to 0 to turn storms off. |
| `plates` | solid | 4 to 32, whole |  | Number of tectonic plates; the seed decides where they lie. |
| `ice` | solid | 0 to 1 | yes | Crevassed blue ice on snowfields and frozen seas. |
| `desert` | solid | 0 to 1 | yes | Dry land as canyons, sand seas and salt flats. |
| `vegetation` | solid | 0 to 1 | yes | How much of the biome map shows plant cover. |
| `dust` | solid | 0 to 1 | yes | Drifting dust over dry land. |
| `airDensity` | planet | 0 to 2.5 | yes | Thickness of the atmosphere and strength of its glow. Set to 0 for no atmospheric glow. |
| `aurora` | solid | 0 to 1 | yes | Moving curtains of light around the magnetic poles. Look on the night side with air density above zero. |
| `auroraSpread` | solid | 0.6 to 1.5 | yes | How far the oval reaches from the magnetic pole. Higher values move the lights toward the equator. |
| `auroraWidth` | solid | 0.5 to 2.5 | yes | Thickness of each luminous curtain. Narrow ribbons separate into fine strands and wide ones blend together. |
| `auroraMotion` | solid | 0 to 1.5 | yes | How far the curtains drift and swell. Set to 0 to hold them still relative to the planet. |
| `cityLights` | solid | 0 to 1 | yes | Lit cities along temperate coasts and lowlands. |
| `cityClustering` | solid | 0 to 1 | yes | Low spreads city light across towns and countryside; high packs it into dense cities. |
| `lava` | solid | 0 to 1 | yes | Volcanoes feeding lava rivers and crusted molten seas; black basalt by day. |
| `lightning` | solid | 0 to 3 | yes | Flash rate inside thick storm cells. |
| `shallowGlow` | solid | 0 to 1 | yes | Bioluminescent seas fed by the rivers; the shallows colour tints them. |
| `bands` | gas | 4 to 32, whole |  | Number of cloud bands. |
| `turbulence` | gas | 0 to 1 |  | How much the bands fold and mix. |
| `contrast` | gas | 0.5 to 1.5 | yes | Contrast between neighbouring bands. |
| `stormCount` | gas | 0 to 10, whole |  | Number of long-lived storms; the seed decides where they sit. |
| `streaks` | gas | 0 to 1 | yes | Thin streaks and curls along the bands. |
| `haze` | gas | 0 to 1 | yes | Ice-giant haze that softens the bands. |
| `glow` | gas | 0 to 1 | yes | Heat glow on the night side. |
| `intensity` | star | 0 to 4 | yes | Light emitted by the surface and its corona. |
| `corona` | star | 0 to 3 | yes | Strength of the smooth halo and bright rim around the star. |
| `rays` | star | 0 to 1 | yes | Strength and reach of the rays above the surface. Set to 0 for a smooth glow. |
| `axisTilt` | any | 0 to 90° | yes | Tilt of the spin axis; rings and moons follow it. |
| `spin` | any | 0 to 20 | yes | Turns per day; 1 is one turn every 40 minutes of clock time. |
| `sunAzimuth` | planet | -180 to 180° | yes | Where the sun stands around the planet, in world space: 0° is +z, 90° is +x. |
| `sunElevation` | planet | -80 to 80° | yes | How far the sun stands above (+y) or below the horizontal. |
| `ambient` | planet | 0 to 3 | yes | Starlight and skyglow on the night side, moons and rings; 0 leaves the night black but for its own lights. |
| `moons` | planet | 0 to 4, whole | yes | Number of moons; their size and orbit follow the seed. |
| `moonSize` | planet | 0.25 to 4 | yes | Multiplies every moon’s seeded size. |
| `moonDistance` | planet | 0.5 to 3 | yes | Multiplies every moon’s seeded orbit radius; farther moons orbit more slowly. |
<!-- /table -->

`plates` and `stormCount` keep the seed's own plates and storms in order, and add or drop from the end. `liquid` is `'water'` or `'tar'`.

The same data is exported as `NUMBER_FIELDS`. Filter it with `appliesTo(field, kind)` to build sliders.

## Colours

Colours go in `colors` as six-digit sRGB hex, such as `'#13677e'`. Do not convert them to linear light.

<!-- table: colors -->
| Body | Live | Rebuild |
| --- | --- | --- |
| solid | `desert`, `tundra`, `rock`, `snow`, `grass`, `forest`, `jungle`, `ocean`, `shallows`, `tar`, `air`, `clouds`, `aurora`, `auroraTop`, `cities`, `lava` |  |
| gas | `band1`, `band2`, `band3`, `band4`, `storm` |  |
| star | `star` |  |
| planet | `sun`, `moons` |  |
<!-- /table -->

The same data is exported as `COLOR_FIELDS`.

## Auroras

On solid worlds, open **Night** and raise **Auroras** above zero. The base colour lights the lower edge and the top colour tints the diffuse glow above it. For a blue oval with violet tips, try this world.

```js
const polarLights = {
  kind: 'continents', seed: 7, style: 'lit', sunAzimuth: 135,
  aurora: 1, auroraSpread: 1.35, auroraWidth: 1.75, auroraMotion: 1.2,
  colors: { aurora: '#29a7ff', auroraTop: '#c68aff' },
}
```

Spread changes how far the belt reaches toward the equator. Width changes the thickness of individual curtains. Set motion to zero to hold the lights over the same terrain while the planet turns. All three default to 1.

## Moons and rings

- `moons`: zero to four. Their sizes and orbits follow the seed: orbits start near 3 planet radii and step outward, and farther moons orbit more slowly.
- `moonSize` and `moonDistance` multiply every moon's seeded radius and orbit radius. A moon always stays clear of the planet, the rings and the moon inside it.
- `rings`: up to four bands of `{ inner, outer, opacity, color }`. Radii are multiples of the planet radius, and `outer` must exceed `inner`. `RING_LIMITS` has the ranges.
- A giant has no rings unless you add them. Moons and rings follow `axisTilt`.

Pull the camera back far enough to fit the outer ring and the moons you want in frame.

## Validation

`createPlanetSystem` and `parseWorld` reject unknown fields, values out of range and fields the kind does not take. They throw `WorldError`, whose message names the field and the rule.
