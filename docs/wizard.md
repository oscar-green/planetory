# Wizard and blueprint

## Lab front door

`/lab/planet-viewer.html?mute=1` opens the wizard. A world in the address opens the
editor. `wizard=<step>` opens a shared step; invalid worlds or unavailable steps
start at the first step. The editor's **New planet** button keeps the kind and
chooses a new seed. **All layers** and **Skip to editor** remain available.

Solid steps cover seed, plates, terrain, climate, water, light, air, weather,
companions and all layers. Gas steps cover seed, bands, flow, storms, companions
and all layers. Only the first step offers the seed. Choices edit the world
description. The plates step asks for a number of plates and the storms step for
a number of storms (`plates` and `stormCount`, see the world format); until the
reader picks one the seed's own number is shown, with a link back to it.

The layer drawings and their numbers come from a blueprint and line art computed
in workers. The wizard never shows loading text or a spinner: the drawing answers
a click on the next frame and moves to the new world while the data follows.

- Fields on fixed grids (height above sea, relief, temperature, biome weights,
  sea ice, plate regions, gas brightness) are blended texel by texel and the
  lines are retraced from the blend every frame, so a coast, contour, isotherm
  or band edge flows to its new place instead of cross-fading.
- A new seed, kind or plate count blends the same way; plate outlines blend when
  the seed and kind match, and plates only one side has grow in or shrink away.
  Other line layers that cannot blend (rivers, wind, storms) draw back out and
  draw in again on the new data.
- The globe's turn, axis and sun, moons (by orbit, size and phase) and rings
  (by edges and opacity) are interpolated at once, from the resolved world.
- Until the full blueprint arrives the blend heads for a quick preview
  (`createBlueprintPreview`: plates and climate exact, elevation at half
  resolution), then settles on the full data and its line art without a pop.
- Changes that keep the surface (moons, rings, tilt, sun, air) reuse the shown
  blueprint (`createBlueprint(world, { reuse })`) and need no worker.

While a step is read, idle workers prepare its other options, the neighbouring
counts and seeds, then other kinds; work for worlds nobody asks for any more is
cancelled, and results are kept per world (the last 16). Reduced motion cuts
straight to the new drawing, still without text.

The page's first frame is in the HTML itself: the dark background and the
header bar paint before any script, so a refresh never flashes white.

The final sheets curl into the globe and fade into the editor with the exact same
world, globe framing and clock zero, paused. The editor prepares underneath the
last step; the reveal waits for readiness. Back from the editor returns to the
layers step. Reduced motion disables drawing animations, sliding and curling;
the reveal cuts to the prepared editor. At phone width the drawing sits above a
card with a sticky Next action.

## `createBlueprint(world, options?)`

The main `planetory` entry exports `createBlueprint`, `createBlueprintPreview`, `BIOMES`,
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

`createBlueprint(world, { reuse })` takes over the surface layers of `reuse`
when both worlds resolve to the same body and storminess (they differ only in
moons, rings, axis, sun or air) and recomputes only the common data; any other
`reuse` is ignored. The result shares typed arrays with `reuse`.
`createBlueprintPreview(world)` returns a solid world's plates and climate exactly
as the blueprint has them, plus the elevation on their 256 × 128 grid, in about a
third of the time; a gas world's preview is its full blueprint.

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

`npm run test:browser` checks the wizard's solid and gas walks, choices and
counts that change the drawing on the next frame with no loading text, history,
shared links, reveal world identity, phone width, reduced motion and continuously
visible stage, then the editor and zoom/seam checks in real Chrome.
`npm run test:browser -- --only zoom --repeat 3` repeats the unchanged seam limit
three times. Measurements and failure records are written to `.artifacts/browser`.
The unit tests compare blueprint data and seeded layouts with the renderer,
coast alignment, axis transforms, every choice and count and address round trips,
the preview against the blueprint and reuse against a fresh build.
