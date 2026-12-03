# Renderer ownership

## Geography and presentation

Every planet has a resolved versioned definition. All quality settings use the
same canonical solid height, climate, clouds, biome and ice fields, pinned
reconstruction and saved sea level. CPU placement and shader land/water
classification must agree. Shore antialiasing changes visible smoothness, never
classification; frozen water is still water. Geography does not acquire mipmaps.

Detail, colour, lighting and presentation density may vary. Seed, radius,
topology, coastlines and placement coordinates may not. Keep existing generator
and sampler versions or their canonical data: an optimization must not silently
change occupied geography under the same version. Complete encoded field identity
includes rounding, interpolation order and deterministic random streams, not just
similar screenshots.

Solid worlds use the plate-based `tectonic-v1` generator
([tectonic.ts](../../src/generator/tectonic.ts)). Plates place continents,
mountain belts with foothills and draining valleys, trenches, island arcs, ridges
and rifts; fractal coastal detail adds bays, peninsulas, fjords and small islands;
island-family worlds stay archipelagos. A world's land share follows from its saved
sea level and contrast. Prevailing winds carry moisture and leave rain shadows.
Generation first measures a plan on a coarse grid (plates, smooth inputs, coast
height, hypsometry, winds); field rows, helper bands and point queries (surveys,
previews) evaluate the same code from that plan, so they agree up to the field's
byte rounding. The field keeps the RGBA8 height/moisture/ridge/cloud and biome
layout, so the renderer and sampler versions are unchanged.

Solid worlds show mixed biomes, shelves, ocean highlights, relief and drifting
clouds. Colour-only detail can sharpen biome appearance without moving canonical
ice or land/water. Relief follows the reconstructed height or its deliberately
cosmetic detail, not hardware-filtering steps that become streaks close up.
Unresolved ridges and shore detail fade without changing magnified samples or
land/water masks. Ocean depth keeps the authored colour under shared lighting.
Open water has a wind-roughened sun glint with sky reflection
([ocean.ts](../../src/surface/ocean.ts)); wind and roughness read the
same velocity texture that advects the clouds, including travelling lows.
Sun glint is attenuated along both cloud-crossing paths. Pack ice breaks into
floes that fade when unresolved. A colour
grade ([planetGrade.ts](../../src/surface/planetGrade.ts)) sets land
chroma, olive greens, ocean depth, fill and cold shadows; it never changes saved
palettes or land/water. Grade, air, surface look and night side form a
[style](../../src/surface/style.ts) that the caller passes in; the
renderer never chooses one from a world's identity. The host chooses its own mapping from body identity to style.

Gas worlds have bands and storms but no buildable surface. Surface views and the lab
share a prepared cloud texture: seeded spherical advection supplies folded bands,
while perceptually blended colour, filtered fine streaks, spiral storm interiors,
collars, wakes and polar cyclones supply cosmetic detail. Resolution and advection
steps stay the same across quality tiers. Low omits animated fine streaks; high
adds a subtle two-sample drift to the baked cloud deck. These cosmetic fields may
change appearance and are not canonical geography or a cross-device pixel promise.
The saved gas definition and canonical CPU weather sampler remain unchanged.
Devices without renderable float colour targets use the canonical cloud shader
with the available cosmetic detail. Ring detail preserves the coarse profile and
seeded identity. Gas programs do not multiply for solid-only settings.

Gas preparation runs before reveal and prepared-destination adoption, in yielded
slices with bounded pass counts. Temporary advection targets release after resolve;
each surface owns its retained mipmapped colour texture. Context loss invalidates
the texture immediately. Rebuilding waits for interrupted compilation to settle;
disposal keeps shader inputs alive until pending compilation settles. Host development options can disable features for comparison; defaults enable them.

Solid weather is simulated into a cube texture
([weatherSim.ts](../../src/surface/weatherSim.ts)): a seeded,
divergence-free wind of jets, eddies, cyclones and travelling lows advects a
seeded pattern whose fronts, comma tails, convective clusters and clear
subtropics are its sources and sinks. Each snapshot is a pure function of shared
time and the planet's cloud seed, at one resolution on every tier, so late joins,
quality changes and context restoration show the same sky; snapshots ahead of
need are drawn one cube face per frame. Entry and destination preparation
compile weather and bake its initial faces in yielded slices before reveal,
using the effective shared clock even for off-scene destinations;
cancellation retains inputs until compilation settles. The surface reads cloud along the view
ray at the cloud-top shell, casts its shadow along the sun ray and lights tops
from a coarser mip; per-pixel octaves keep edges sharp when magnified. Fine
billows remain inside existing cloud masses and fade when unresolved, without
creating clouds in clear regions. Shared noise is cosmetic: it cannot supply
canonical height or land/water. Direct cloud light respects ring/moon shadows
while ambient night fill remains. Cloud ambient light uses a restrained world
grade independently of ground skylight; air composites over both. Ground
coupling reads the current canonical height and moisture, including plate terrain;
no weather snapshot is pinned to a former terrain field.
Moon detail stays in the moon's own frame without changing seeded celestial draws.

## Atmosphere

Air is cosmetic and comes with the caller's style; it never changes geography.
The limb, surface haze, twilight and backlighting agree with the sun and view.
Avoid a visible hard shell edge. Air dims what lies behind it while adding light;
ring/moon shadows shade surfaces and clouds but not the air. Canvas and travel
colour handling must agree, including bright limbs and night-side fill.

Solid worlds take their air from precomputed single and multiple scattering
([airTables.ts](../../src/surface/airTables.ts)): the surface worker
builds a 3D table and a ground-light table per kind of air, and install uploads
them as half floats shared by every view with the same optics. The limb ring,
the disc haze, reddened sunlight and skylight all read these tables. Gas giants
keep the analytic air in [atmosphere.ts](../../src/surface/atmosphere.ts).
Fine relief fades out near the limb, where it can no longer be resolved.

Land detail on solid worlds is cosmetic and reads one terrain
([landMaps.ts](../../src/surface/landMaps.ts),
[landDetail.ts](../../src/surface/landDetail.ts)). The worker floods
depressions in the canonical height, routes rain-weighted flow to the coast and
carves valleys along it. Rivers start in wet uplands, join and reach the sea; the
largest basins hold a few lakes; dry worlds show pale dry beds and salt pans,
cold worlds frozen channels and lakes buried under snow, tar worlds tar in their large
channels. Rivers are sharp lines when resolved and fade to their mean cover when
not. Gullies are carved down the slope of the same carved height, strongest on
rugged ranges, faint on plains and absent under ice sheets and dune seas; their
scale varies by region and they fade before a stripe would be under a few pixels.
Ranges show bare rock on their crests and, except on hot worlds, snow. Horizons baked from that height
shade the ground near the terminator and darken enclosed valleys; finer relief
lifts peaks out of the baked shadow. Lakes and rivers stay land for placement and
the land/water decision. `low` draws no river lines or terrain shadows and fewer
gully octaves.

Every renderer feature (`cost`, `ocean`, `limbfix`, `air`, `lookdev`, `weather`,
`cloudlight`, `gassim`, `gasflow`, `erosion`, `rivers`, `shadows`) is on by
default; the host option `planetOff=<name>` or `planetOff=all` compiles it out
for comparison ([features.ts](../../src/surface/features.ts)). The off
switch keeps the plate geography; it does not restore the retired generator.

## Night side

Shared-time storms, lightning, lava, alien blooms and experimental settlement
lights are presentation only, independent of any application state.
Unresolved lights preserve aggregate brightness and fade without search-boundary
cutoffs. Cloud occlusion and atmospheric tint remain visible. World-specific tar,
ice, desert, vegetation and storm treatments dress existing features without
moving canonical land, water or biomes.


## Preparation and ownership

A loader reuses one idle surface worker. Nested helpers split terrain and horizon
rows and join them byte for byte; failure falls back to one worker. Cache storage
is optional and bounded, validates full identity and dimensions, and stores copies
without detaching response buffers. Cancellation settles promises, terminates
abandoned work and ignores late replies. Invalid generation fails visibly.

Views own textures and materials while leasing immutable sphere geometry and noise.
Independent scenes share buffers, never mutable transforms or shadow state. The
last lease releases shared GPU resources. Preparation yields through the supplied
frame clock, warms actual targets and retains inputs until compilation settles.
Context restoration rebuilds GPU readiness. Disposal rejects unfinished readiness.

`configurePlanetory` supplies diagnostics, tuning and worker factories. Options are
read at construction; changing them does not mutate an existing compiled view.
The high-level system owns its scene. Advanced hosts own scene ordering, readiness,
clock and adoption; they dispose every view, companion and glow compositor.

## Blueprint authoring

`createBlueprint(world)` exposes the renderer's resolved layers as plain data for
worker-driven authoring. Its seeded companion layouts and generator inputs match
the rendered world. See [wizard and blueprint](wizard.md) for coordinates, helpers
and approximation boundaries.
