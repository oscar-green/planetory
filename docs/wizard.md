# Wizard and blueprint

## Lab front door

`/lab/planet-viewer.html?mute=1` opens the wizard. A world in the address opens the
editor. `wizard=<step>` opens a shared step; invalid worlds or unavailable steps
start at the first step. The editor's **New planet** button keeps the kind and
chooses a new seed. **All layers** and **Skip to editor** remain available.

Solid steps cover seed, plates, terrain, climate, water, light, air, weather,
companions and all layers. Gas steps cover seed, bands, flow, storms, companions
and all layers. Choices edit the world description. The layer drawings and their
numbers come from a blueprint and line art computed in a worker. While a new world
is computed, the previous drawing remains visible with a spinner. Results are
cached per world for navigation.

The final sheets curl into the globe and fade into the editor with the exact same
world, globe framing and clock zero, paused. The editor prepares underneath the
last step; the reveal waits for readiness. Back from the editor returns to the
layers step. Reduced motion disables drawing animations, sliding and curling;
the reveal cuts to the prepared editor. At phone width the drawing sits above a
card with a sticky Next action.

## `createBlueprint(world)`

The main `planetory` entry exports `createBlueprint`, `BIOMES`,
`BLUEPRINT_FORMAT`, `BLUEPRINT_VERSION`, `boundaryKind`, `sampleClimate`,
`sampleGrid`, `traceContours`, `blueprintBuffers`, and the corresponding types.
The result is plain data with transferable typed arrays. Solid blueprints take
substantial CPU time; call the synchronous function inside a worker.

Common data includes the input world, body radius, axis, sun, air, moon orbits and
ring profiles. `moonLayout` and `ringLayout` share the renderer's random streams.
The axis matrix is Rz(longitude) · Rx(tilt) · Ry(spin phase + time × rate).
Directions use the planet frame, with north on +y. Equirectangular grids sample
texel centres: longitude ((x + 0.5) / width − 0.5) × 2π and latitude
((y + 0.5) / height − 0.5) × π. Row zero is south.

Solid blueprints include height, sea level and land share; plate centres, poles,
ownership and boundaries; temperature, moisture, biome weights and ice; coasts,
rivers and lakes; weather storms, cover and wind. Gas blueprints include sampled
brightness, bands, jets, turbulence, contrast, storms and wind.

`sampleGrid` samples an equirectangular grid by direction. `sampleClimate` samples
the solid climate grids. `traceContours` uses marching squares with longitude
wrapping. `boundaryKind` classifies closing speed at a plate edge.
`blueprintBuffers` returns the distinct array buffers for a worker transfer;
transferring them relinquishes ownership in the sending realm.

## What is approximate

- Solid wind mirrors the GPU jets, lattice curl and storm spins on the CPU using
  the same scalar noise lattice. GPU filtering precision and velocity-texture
  quantisation are not reproduced.
- Gas wind combines jets and simplified shielded vortices, omitting simulated
  curl-noise eddies.
- Weather, moons and drawings represent clock zero. The editor handoff starts
  there; only line-art draw-in and flow dashes animate before the reveal.
- GPU-simulated cloud shapes are absent. Wind, storms and cloud-cover numbers
  describe weather without claiming the terrain field's cloud channel is the
  rendered cloud deck.
- Plate outlines use the coarser ownership grid. Coasts follow the drainage's
  lightly smoothed height; line art is an explanatory drawing, not GPU pixels.

## Verification

`npm run test:browser` checks the wizard's solid and gas walks, choices, history,
shared links, reveal world identity, phone width, reduced motion and continuously
visible stage, then the editor and zoom/seam checks in real Chrome.
`npm run test:browser -- --only zoom --repeat 3` repeats the unchanged seam limit
three times. Measurements and failure records are written to `.artifacts/browser`.
The unit tests compare blueprint data and seeded layouts with the renderer,
coast alignment, axis transforms, every choice and address round trips.
