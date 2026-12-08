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
([tectonic.ts](../src/generator/tectonic.ts)). Plates place continents,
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
([ocean.ts](../src/surface/ocean.ts)); wind and roughness read the
same velocity texture that advects the clouds, including travelling lows.
Sun glint is attenuated along both cloud-crossing paths. Pack ice breaks into
floes that fade when unresolved. A colour
grade ([planetGrade.ts](../src/surface/planetGrade.ts)) sets land
chroma, olive greens, ocean depth, fill and cold shadows; it never changes saved
palettes or land/water. Grade, air, surface look and night side form a
[style](../src/surface/style.ts) that `resolveWorld` builds from the world;
the surface renderer never chooses one itself.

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

Gas preparation runs before `ready` resolves, in yielded
slices with bounded pass counts. Temporary advection targets release after resolve;
each surface owns its retained mipmapped colour texture. Context loss invalidates
the texture immediately. Rebuilding waits for interrupted compilation to settle;
disposal keeps shader inputs alive until pending compilation settles.

Solid weather is simulated into a cube texture
([weatherSim.ts](../src/surface/weatherSim.ts)): a seeded,
divergence-free wind of jets, eddies, cyclones and travelling lows advects a
seeded pattern whose fronts, comma tails, convective clusters and clear
subtropics are its sources and sinks. Each snapshot is a pure function of shared
time and the planet's cloud seed, at one resolution on every tier, so late joins,
quality changes and context restoration show the same sky; snapshots ahead of
need are drawn one cube face per frame. Preparation compiles weather and bakes
its initial faces in yielded slices before `ready` resolves;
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
Moon detail is drawn by the moon's shader in the moon's own frame
([moonSurface.ts](../src/surface/moonSurface.ts)). Moons are built like the
planets: one terrain of highlands, basins and impacts, a flood level that fills
its lowlands with plains (lava seas, clean ice, molten rock that glows), and a
kind that is only a palette and a few numbers over that shared geology. Craters
have ages; ones older than the plains survive there as ghosts. Sunlight on a
moon follows a lunar-Lambert law, so a full moon is not limb-darkened, and its
night side is nearly as dark as a planet's.

## Atmosphere

Air is cosmetic and comes with the caller's style; it never changes geography.
The limb, surface haze, twilight and backlighting agree with the sun and view.
Avoid a visible hard shell edge. Air dims what lies behind it while adding light;
ring/moon shadows shade surfaces and clouds but not the air. The canvas and a
post-processing chain must show the same colours, including bright limbs and
night-side fill ([output.ts](../src/surface/output.ts)).

Solid worlds take their air from precomputed single and multiple scattering
([airTables.ts](../src/surface/airTables.ts)): the surface worker
builds a 3D table and a ground-light table per kind of air, and install uploads
them as half floats shared by every view with the same optics. The limb shell,
the disc haze, reddened sunlight and skylight all read these tables. Gas giants
keep the analytic air in [atmosphere.ts](../src/surface/atmosphere.ts).
Fine relief fades out near the limb, where it can no longer be resolved.

Land detail on solid worlds is cosmetic and reads one terrain
([landMaps.ts](../src/surface/landMaps.ts),
[landDetail.ts](../src/surface/landDetail.ts)). The worker floods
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
default; in the lab, `?planetOff=<name>` or `?planetOff=all` compiles it out
for comparison ([features.ts](../src/surface/features.ts)). The off
switch keeps the plate geography; it does not restore the retired generator.

## Night side

Shared-time storms, lightning, lava, alien blooms and settlement lights are
presentation only, independent of any application state. Unresolved lights
preserve aggregate brightness and fade without search-boundary cutoffs.

Settlement lights draw from a settlement map the surface worker bakes beside the
land maps ([settlements.ts](../src/surface/settlements.ts)): cities placed by
habitability and ranked by size, least-cost roads between neighbours, towns
along roads and coasts. The map stores light density and each texel's nearest
road as a line, so roads stay thin when magnified. Magnified light gathers into soft
clusters and point lights that keep the baked mean; seen close, metro cores are
held below white so their fabric shows. `low` draws no point lights. The
`cityLights` strength stays live, and `cityClustering` reshapes the baked
light in the shader (packed into cities, or spread into towns, countryside and
roadsides) without moving a settlement or rebuilding the map.

Lava is one volcanic system drawn from a lava map baked beside it
([lava.ts](../src/surface/lava.ts)). A seeded handful of vents on high ground
and mountain belts and a few fissure rifts traced as bent arcs along the belts
heat the provinces around them. Molten seas flood the low basins of the hottest
provinces, capped at a few percent of the dry land, and grow where flows feed
them. Flows are Monte Carlo steepest descent on the depression-filled height,
each path on its own small perturbation, so they follow valleys, braid on flats
and end at their length, at the shore, in a sea they feed or in a hollow they
fill as a lake; older eruptions leave cooled basalt fields. Each vent has a
seeded vigour, so a few erupt fiercely and most are waning. Seas, lakes and
summit craters are one kind of pool under one crust, and its heat is baked: a
sea is hottest where flows pour in and where melt wells up (more upwellings in
fed, large seas) and cools with the distance travelled inside the sea from
them, over a seeded background, so unfed old seas are nearly crusted over. The
shader reads heat as the crust's state: three warped levels of plates, whose
seams each live or heal by their own draw against a share alive that heat
sets, so cool crust merges into large irregular plates with a few dull cracks
and hot crust breaks into small rafts and rubble between wide yellow seams;
seams vary in width and heat between and along themselves; where hottest the
crust tears open into melt under drifting skins, white only at the source. The map
is one RGBA8 texture half the field's width and 1.5 times its height (1.5 MB at
1024×512, one sampler): a filtered, mipmapped area tile at half resolution
(signed distance to a pool's shore, basalt cover, the channels' mean light and
heat) above a line tile that stores each channel cell like the rivers (a point
and a step downstream, heat and width). Channels run white at a fierce vent and
cool downstream. Up close they are rivers with a hot thread down a duller body,
crusted banks, banks that pinch and swell into pools, brighter and darker
stretches, cooler stretches roofed over and lit through skylights, and slow
crust rafts drifting downstream; when a channel is
narrower than a pixel it fades to the baked mean light, so aggregate brightness
holds across zoom; moving melt is brighter than a pool's skin, so active rivers
read from orbit. Heat drives a temperature ramp the `lava` colour tints, and
light rises steeply with it, so a few fierce places outshine many quiet ones. By
day flows are black basalt and pools dark crust with dull red seams; the glow
takes over through twilight, spills softly onto the ground around hot rivers
and hot seas (hardly around crusted ones) and lights cloud and dust from below
through a blurred tap. Motion (rafts, seam pulses,
crust drift) is periodic in shared time. `low` draws no river lines and no
rubble or cracks. The `lava` strength stays live: lower values
calm the system (cooler, more crust, dimmer), 0 shows nothing.

Bioluminescent seas ([nightSide.ts](../src/surface/nightSide.ts)) take where
they glow and how brightly from a sea-glow map baked with the land maps
([seaGlow.ts](../src/surface/seaGlow.ts)), and their structure from the
ocean's current eddies. In the bake, runoff from the drainage feeds every
coast, parcels traced from each river mouth fan out as a jet, turn along the
coast (coast on the right in the north) and bend with seeded eddies, so great
rivers send long plumes and dry or steep coasts stay dark; sheltered bays and
wide shelves hold the glow and small enclosed seas are capped. The map is the
fourth tile of the land light map (no sampler of its own): the mean glow over
each texel's water, a wide haze of it and how far the water has travelled.
The shader reads the mean as a cubic B-spline, drawn a little along the large
eddies' flow so plume edges curl, plus a faint haze that shows from orbit
which coasts are fed. Inside it, the plankton that colours the water by day
blooms on the same eddies (re-evaluated with float interpolation, since
filtered 8-bit noise steps when magnified, and a gentler warp, since the day's
folds stretch them into stacked streaks): a milky wash, swirls on the largest
eddies and one family of filaments along the stream function's contours,
whose level wanders between regions and which keep out of slack water and the
remaining folds, so contours never stack into parallel bands; then
beads and, on `high` and `medium`, sparks on the filaments. Each term averages
one at every footprint: an unresolved filament widens to a pixel at the same
light and is divided by its expected value for the eddies' spread, and only
the smooth level is compressed before the structure multiplies it, so the
light a pixel averages holds from orbit to the closest zoom. Wind, storms and
surf make it flash; tidal pulses run down the plumes and filaments drift, all
on wrapped shared time. Big rivers (less on dry land) and the shallow margins
of lakes glow faintly; cloud over glowing water is lit softly from below by
the haze. `shallowGlow` and the colour stay live; a chosen `shallows` colour
tints the glow too. At 0 nothing is added and rivers and lakes look as they do
by day. `low` reads the map bilinearly, draws two eddy octaves and no sparks.

Cloud occlusion and atmospheric tint remain visible. World-specific tar, ice,
desert, vegetation and storm treatments dress existing features without moving
canonical land, water or biomes.

## Preparation and ownership

A loader reuses one idle surface worker. Nested helpers split terrain and horizon
rows and join them byte for byte; failure falls back to one worker. Cache storage
is optional and bounded, validates full identity and dimensions, and stores copies
without detaching response buffers. Cancellation settles promises, terminates
abandoned work and ignores late replies. Invalid generation fails visibly.

Views own textures and materials while leasing immutable sphere geometry and noise.
Independent scenes share buffers, never mutable transforms or shadow state. The
last lease releases shared GPU resources. Preparation yields between
frames, warms actual targets and retains inputs until compilation settles.
Context restoration rebuilds GPU readiness. Disposal rejects unfinished readiness.

`configurePlanetory` supplies the worker factory. It is read at construction;
changing it does not affect an existing system. The system owns its scene and disposes every view,
companion and glow compositor it created.

## Blueprint authoring

`createBlueprint(world)` exposes the renderer's resolved layers as plain data for
worker-driven authoring. Its seeded companion layouts and generator inputs match
the rendered world. See [wizard and blueprint](wizard.md) for coordinates, helpers
and approximation boundaries.
