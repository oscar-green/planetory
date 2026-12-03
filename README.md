# Planetory

Procedural planets for the web. Describe a world in a few numbers and
Planetory builds it: continents from simulated plate tectonics, rivers,
oceans, weather, atmosphere, moons and rings, drawn in real time with
[three.js](https://threejs.org).

> **Status: being prepared.** This repository is the future home of the
> planet module and its viewer. The code has not been moved here yet.

## How a planet is built

```
description  ->  generator  ->  derived maps  ->  shader on a sphere  ->  picture
(kind, seed,     (terrain,      (rivers, light,   (every frame)
 colours)         climate)       air, weather)
```

1. **Description.** The kind of world, a seed, a colour palette and climate
   settings, as plain JSON. The same description always gives the same planet.
2. **Generator.** Simulated tectonic plates lay out continents, mountain
   ranges and island arcs; climate assigns moisture and biomes. The result is
   a pair of maps of the whole globe.
3. **Derived maps**, built in background threads and cached:
   - drainage: rivers, lakes and carved valleys;
   - a horizon map, so mountains cast shadows;
   - scattering tables for that world's atmosphere;
   - a small weather simulation that moves cloud systems with the wind.
4. **Shader.** The planet is a sphere. For every pixel one program reads the
   maps and adds the detail they are too coarse to hold: erosion, shorelines,
   waves, cloud relief, the glowing limb, city lights at night.

Gas giants replace the terrain with a flow simulation of bands and storms.

## Parts

| Part | What it does |
| --- | --- |
| Terrain generator | Continents, ranges, coasts, biomes |
| Land detail | Erosion, rivers and lakes, mountain shadows |
| Ocean | Depth colour, sun glint, wind roughness, pack ice |
| Atmosphere | The glowing limb, haze, reddened light at dusk |
| Clouds and weather | Simulated storm systems, lit and casting shadows |
| Night side | City lights, lava glow |
| Colour grade | Tone and colour per world |
| Gas giant | Flow simulation, bands, storms |
| Moons and rings | Separate bodies around the planet |

Every part can be switched off on its own, and three quality tiers trade
detail for speed.

## Planned layout

```
packages/planetory/   the module: world description in, three.js planet out
apps/lab/             Planet Lab: a guided "how a planet is made" walk-through
                      and an editor with every toggle, slider and colour
docs/                 the world description format and the renderer notes
```

## Planned use

```js
import { createPlanet } from 'planetory'

const planet = createPlanet(renderer, description) // description: plain JSON
scene.add(planet.object)
await planet.ready
// each frame
planet.update(camera, time)
```

The API above is a sketch and will change before the first release. Design a
world in the lab, export its description, and load it in your own scene.

## Licence

[MIT](LICENSE)
