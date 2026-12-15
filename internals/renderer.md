# Renderer ownership

For measurements and comparison scenes, see the [December rendering review](rendering-review-2026-12.md#december-12-results).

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
steps stay the same across quality tiers. Low omits animated fine streaks and the
magnified per-pixel look. High adds one filtered octave to storm interiors and
compares two samples of the colour map along the projected sunlight to shade
raised bands. These cosmetic fields may change appearance and are not
canonical geography or a cross-device pixel promise. The saved gas definition and
canonical CPU weather sampler remain unchanged. Devices without renderable float
colour targets use the canonical cloud shader with the available cosmetic detail.
Ring detail preserves the coarse profile and seeded identity. Gas programs do not
multiply for solid-only settings.

Gas weather is a pure function of shared time and seed
([gasSim.ts](../src/surface/gasSim.ts)). Time is cut into 12.5 s steps; each
step composes one short back-trace along a piecewise-steady curl wind (a new
seeded field every 32 steps) onto an origin map. A young map holds the current
half cycle of 96 steps and restarts from the identity; a frozen map holds the
half cycle before, so frozen∘young is gas twice as old. The look cross-fades from
the old gas to the young as the young map ages, and at a restart the young map
becomes the frozen one with the picture unchanged. The two share their recent
folds, so the fade does not double edges, and between steps each pixel moves the
rest of the way along the retained wind, so nothing pops. Origins blend in
latitude and unwrapped longitude: gas sheared along a jet sits at longitudes far
apart in neighbouring texels, and blending chords pulled it off its latitude, a
zigzag at every shear line that each step mixed in further. Storm spirals turn at
their own rate. On medium and high, fine filaments turn with each storm. A
full turn preserves the orientation of asymmetric eddies when the clock wraps.
Filtering in the storm's own ellipse keeps large spirals visible from orbit
and fades smaller filaments as they shrink below a pixel. With `gaslive` off
time is held at step 0, which is the old single bake.

Gas preparation runs before `ready` resolves, in yielded slices of at most eight
passes: up to two half cycles of steps for the prepared time (100 to 194 passes).
After ready the next step costs one compose and one resolve; a jump in time
rebuilds in the same slices while the last colour stays on screen. Each surface
keeps its mipmapped colour texture, the wind (1024×512 RGBA16F) and three origin
maps (young, frozen and a spare, 1024×512 RGBA32F, 8 MiB each): about 39 MiB, 20 MiB
more than one frozen bake. Those maps are all the resolve pass needs beyond
uniforms and the weather field, so a palette, contrast, streaks or haze edit
re-runs only resolve (about 1 ms on the GPU, drawn from the mesh's
`onBeforeRender`) and matches a fresh build exactly. A bake still running reads
the new uniforms itself. Context loss invalidates the texture immediately.
Rebuilding waits for interrupted compilation to settle; disposal keeps shader
inputs alive until pending compilation settles.

Magnified gas does not read the colour texture alone. Once a colour texel covers
more than about three pixels the surface evaluates the look itself at the pixel's
origin (a B-spline lookup of the maps, so no creases at map texels, and the
palette averaged over the pixel's footprint), so band edges and folds stay crisp
close up. Under-resolved shear lines, where neighbouring map texels hold gas
from far apart, still show faint beading at the closest zoom; fading them to the
colour texture by local stretch made blocky patches.

Live edits reach a built surface through one seam, `SurfaceView.restyle(body,
style)`: it takes a body and style that differ from the built ones only in
presentation and sets the uniforms construction would set from them, so a live
edit matches a rebuild. It only touches uniforms, so it works before `install`.
A colour can be live only if nothing baked (worker maps, field bytes, GPU
preparation) reads it, or the bake can be redone from what it retains; the deep
sea colour reaches only `uOcean`, and gas colours redo the gas resolve pass.

Land colours are live through the biome weights. Beside the baked biome colours
the generator writes the seven weights that mixed them (`Field.biomeWeights`,
eight bytes a texel, rounded to sum to 255 so a remix stays within a byte of the
bake). A freshly built surface shows the baked map, so untouched worlds are
unchanged. After a land palette edit, `restyle` sets the palette uniforms and the
surface's onBeforeRender draws one full-screen pass mixing the weights with the
new palette into a render target shaped like the baked map (ice copied from it);
the weights upload then, and a restored context redraws. Back on the built
palette it shows the baked map again. Mixing in the main shader instead would add
bicubic taps to every pixel of every frame; remixing on the CPU costs ~25 ms and
an upload per edit, which stutters while dragging. Nothing baked reads the land
colours any more: drainage, lava and sea glow read only ice, and settlements
read the weights (below).

Solid weather is simulated into a cube texture
([weatherSim.ts](../src/surface/weatherSim.ts)): a seeded,
divergence-free wind of jets, eddies, cyclones and travelling lows advects a
seeded pattern whose fronts, comma tails, convective clusters and clear
subtropics are its sources and sinks. The [wind profile](cloud-circulation.md)
is relative to the rotating surface. Wind speed advances the traces and storm
tracks. Weather evolution advances cloud distortion, spells and storm life
cycles. Editing a rate anchors both clocks to the current sky. The faster
clock sets the spacing of snapshots. Close-up billows follow two short traces
through the local wind. At 1× Wind speed each lasts six clock minutes, with a three-minute
overlap. A dying storm fades both the cloud pattern and its fronts. Its
influence tapers with distance so neighbouring storms have no hard boundary.
The two clock readings and the planet's cloud seed determine the snapshots.
All tiers use the same resolution. Snapshots ahead of need are drawn one
cube face per frame. Preparation compiles weather and bakes
its initial faces in yielded slices before `ready` resolves;
cancellation retains inputs until compilation settles. The surface reads cloud along the view
ray at the cloud-top shell and casts its shadow along the sun ray. Medium
estimates the cloud slope from three heights. High uses four heights for
centred differences along both axes. Per-pixel octaves keep edges sharp when magnified. Fine
billows remain inside existing cloud masses and fade when unresolved, without
creating clouds in clear regions. Shared noise is cosmetic: it cannot supply
canonical height or land/water. Direct cloud light respects ring/moon shadows
while ambient night fill remains. Cloud ambient light uses a restrained world
grade independently of ground skylight: night clouds take only the sky's faint
fill, darker than by day and tinted by the air; air composites over both. Ground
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
Air colour and density are live: `restyle` asks a worker for the new kind's
tables alone (about 150 ms of pure JS, too long for the main thread) and, when
they arrive, swaps the lease, the table uniforms and the analytic air uniforms
in one step. Analytic air still lights clouds, seas and night fill, so it must
never change ahead of the tables. One request is in flight at a time and only
the newest air is asked for, so a drag never queues stale builds; the worker
keeps a few recent tables, not every colour it was shown.
Fine relief fades out near the limb, where it can no longer be resolved.

Open water reads as it does from orbit: one even, dark colour from the
authored ocean that shifts gently with temperature and nutrients, with no
depth showing past the shelf and no hard edges. Its variety comes from the
sea-glow tile (below), sampled the same way the night glow samples it: silt
plumes follow the baked river plumes along the coast and turn green as they
age, blooms grow only where nutrients are, and the tile's fourth channel holds
shelf breadth, so bright sand banks spread over broad shelves and steep coasts
drop off within a texel. Medium and High reuse sand ripples and eddies to
shade channels between banks. In warm, clear water, a broken reef follows
a depth contour. Gaps in its crest carry darker water into the lagoon.
Near river mouths, the shader samples the same plume again at a point
displaced by four small eddies. It blends the resulting sediment streaks
back into the original plume as the view pulls away.
High samples the weather along the reflected
view ray, with roughness and distance setting the blur. The bottom shows through shallow water by depth along
the view path; less light leaves the water toward the limb, where the sky's
reflection takes over. Lakes are depth-shaded the same way. The earlier eddy
marbling read as oil or camouflage; `?planetOff=orbitsea` shows it.

At close range the visible wet edge can wander slightly either side of the
placement coast. Sand, shallow water, breakers, reflections and night glow
follow the same pattern. Five bands of noise on the sphere fade independently
as the view pulls back. Local slope sets the height range so steep shores keep
their detail. The effect tapers away under ice. Tar leaves patchy stains along
the bank in place of sand. On Medium and High, tar lakes and seas share a
mottled crust that fades with distance. On seas the crust also softens the
sun's reflection. The height used for placement, drainage and relief stays
unchanged.

Land detail on solid worlds is cosmetic and reads one terrain
([landMaps.ts](../src/surface/landMaps.ts),
[landDetail.ts](../src/surface/landDetail.ts)). The worker floods
depressions in the canonical height, routes rain-weighted flow to the coast and
carves valleys along it. Rivers start in wet uplands, join and reach the sea; the
largest basins hold a few lakes; dry worlds show pale dry beds and salt pans,
cold worlds frozen channels and lakes buried under snow, tar worlds tar in their large
channels. A seeded resistance per cell breaks up regular steps across filled
basins. Downhill paths favour softer beds and cannot cross an existing diagonal.
On medium and high, resolved channels shade banks, sediment and deeper water
from the same distance to the edge. Width varies along the mapped centreline
and increases near sea level. A sandbar can split a wide channel when both
sides are visible. Colour, glint and night glow share the resulting coverage.
Rivers fade to their mean cover at a distance.
Gullies are carved down the slope of the same carved height, strongest on
rugged ranges, faint on plains and absent under ice sheets and dune seas; their
scale varies by region and they fade before a stripe would be under a few pixels.
Ranges show bare rock on their crests and, except on hot worlds, snow. Horizons baked from that height
shade the ground near the terminator and darken enclosed valleys; finer relief
lifts peaks out of the baked shadow. Lakes and rivers stay land for placement and
the land/water decision. `low` draws no river lines or terrain shadows and fewer
gully octaves.

Relief is lit from the exact gradient of the canonical cubic height (the same
16 texels the height reads), plus forward differences of the valley map, not
from screen-space derivatives: those are constant over each 2x2 pixel quad, so
at grazing sun they stepped into blocks near the poles and combed along ranges,
and they changed with render density. A range is only one to three field
texels wide, so its flanks are far steeper than the hills around it: the
tilt, fine relief included, passes a soft clamp (proportional below a cap,
approaching it above) and the baked horizons are compressed the same way, so
flanks keep some light, shadows agree with shading, and gentle slopes are
lifted a little so plains are not flat at midday. Gullies follow the broad
slope plus a share of the exact local one, so narrow ranges are carved too,
and resolved gullies have sharp crests between rounded floors.

Biome edges are ecotones, not lines: the detail blend keeps the canonical
transition width under a wide fractal and regional perturbation, so a broad
zone becomes a soft-edged mosaic of both biomes. River corridors, valley and
gully floors push toward the wetter biome and ridges toward the drier and
colder one; bare rock keeps narrower, crisper edges. The canonical colour
still decides the layout (the exact blend is subtracted as before), and the
palette stays live. On medium and high, the same noise used for close-up
rock slopes also opens patches of grass in moist forests. This fades with
the projected pixel size and sits below snow and beach colours.

Every renderer feature (`cost`, `ocean`, `orbitsea`, `limbfix`, `air`, `lookdev`, `weather`,
`cloudlight`, `billows`, `gassim`, `gasflow`, `gassharp`, `gaslive`, `erosion`, `crags`, `rivers`,
`shadows`, `relief`, `ecotones`, `night`, `temporal`) is on by default.
In the lab, `?planetOff=<name>` or `?planetOff=all` turns it off
for comparison ([features.ts](../src/surface/features.ts)). The off
switch keeps the plate geography; it does not restore the retired generator.

## Night side

Shared-time storms, lightning, lava, alien blooms and settlement lights are
presentation only, independent of any application state. Unresolved lights
preserve aggregate brightness and fade without search-boundary cutoffs.

On solid worlds `aurora` controls emission in a shell from 0.85 to 4 air scale heights.
The surface integrates the near segment above the ground. The limb also sees the
far segment where the planet does not block it. Both use the same seeded pole,
noise texture and wrapped night clock. Once per view update, the clock sets the
oval’s centre and radius and the direction of a travelling bright arc. The
shader carries folds with the expanding and contracting belt, so they move
over the landscape even at zero spin. The moving curtains leave the static
scattering tables untouched. Zero strength (the default) or zero air density
skips both integrations. See [aurora.ts](../src/surface/aurora.ts).

Settlement lights draw from a settlement map the surface worker bakes beside the
land maps ([settlements.ts](../src/surface/settlements.ts)): cities placed by
habitability and ranked by size, least-cost roads between neighbours, towns
along roads and coasts. The map stores light density and each texel's nearest
road as a line, so roads stay thin when magnified. Magnified light gathers into soft
clusters and point lights that keep the baked mean; seen close, metro cores are
held below white so their fabric shows. `low` draws no point lights. The
`cityLights` strength stays live, and `cityClustering` reshapes the baked
light in the shader (packed into cities, or spread into towns, countryside and
roadsides) without moving a settlement or rebuilding the map. Barren ground
(snow, tundra, rock, desert) is judged from the biome weights, never colours, so
recolouring the land cannot move a city; `smoothstep(0.6, 1, weight)` per biome
keeps cities about where the colour test it replaced put them (land maps v5).

Lava is one volcanic system drawn from a lava map baked beside the settlements
([lava.ts](../src/surface/lava.ts)). A seeded handful of vents on high ground
and mountain belts, and a few rifts traced as bent arcs along the belts, each
with its own vigour, feed flows: many steepest-descent paths on the
depression-filled height, each over slightly perturbed ground, so they follow
valleys, braid on flats and end at their length, at the shore, in a sea or in a
hollow they fill as a lake. Molten seas flood the low basins of the hottest
provinces, a few percent of the dry land. Heat is baked from causes: channels
cool downstream from their vent; a sea is hottest where flows pour in or melt
wells up and cools with distance from there, so unfed seas are nearly crusted
over. The shader reads heat as the crust's state. Seas, lakes and craters share
one crust of three warped plate levels whose seams live or heal by heat: cool
crust merges into large plates with a few dull cracks, hot crust breaks into
rafts between wide yellow seams and tears open into melt at the source.
Channels are rivers with a hot thread, crusted banks, pools and roofed-over
stretches; narrower than a pixel they fade to their baked mean light. A
temperature ramp tinted by the `lava` colour turns heat into light, steeply, so
a few fierce places outshine many quiet ones. By day lava is black basalt with
dull red seams; at night hot lava warms the ground around it and lights cloud
and dust from below. The map is one RGBA8 texture (1.5 MB at 1024×512, the
solid shader's last sampler): a filtered, mipmapped area tile (distance to a
pool's shore, basalt cover, mean channel light, heat) above a line tile that
stores each channel cell like the rivers. `low` draws no river lines, rubble or
cracks. The `lava` strength stays live: lower values calm the system, 0 shows
nothing.

Bioluminescent seas ([nightSide.ts](../src/surface/nightSide.ts)) take where
they glow and how brightly from a sea-glow map
([seaGlow.ts](../src/surface/seaGlow.ts)), and their structure from the ocean's
current eddies. In the bake, runoff from the drainage feeds every coast and
parcels traced from each river mouth fan out, turn along the coast and bend
with seeded eddies: great rivers send long plumes, sheltered bays and wide
shelves hold the glow, dry or steep coasts stay dark and small enclosed seas
are capped. The map is the fourth tile of the land light map, so it needs no
sampler: mean glow, a wide haze of it, how far the water has travelled and
shelf breadth, which the day ocean reads.
Inside that soft footprint the shader draws the plankton that colours the
water by day, on the same eddies: a milky wash, swirls, filaments along the
eddies' contours, then beads and (not on `low`) sparks. Every term averages
one and an unresolved filament widens to a pixel at the same light, so
brightness holds from orbit to the closest zoom. Wind, storms and surf make it
flash; tidal pulses run down the plumes. Large rivers and lake margins glow
faintly, and cloud over glowing water is lit softly from below. `shallowGlow`
stays live and a chosen `shallows` colour tints the glow; at 0 nothing is
added.

Why they are built this way, from comparing variants side by side:

- A noise contour is not a feature. The first lava was the isoline of one
  noise octave and read as a maze; the first glow was a height band and read
  as a coastline outline.
- A baked map decides where and how bright; the shader supplies structure
  inside it. Shader-only variants had good texture but hard or arbitrary
  footprints; map-only variants had good placement but looked like blobs.
- Variety must come from causes (distance from a vent or inflow, age), not from
  noise on top. One crust at one heat everywhere looked uniform however
  detailed it was.
- Light rises steeply with heat, or the planet shows evenly lit patches from
  orbit.
- Budgets are tight. The solid shader is at 16 texture units on `high`, so a
  new map must share an existing texture. The surface cache holds about 14 MB
  of its 16 MB. Lava is a few percent of GPU frame time on a globe, but a
  close-up of a hot sea reaches about 17 percent.

Cloud occlusion and atmospheric tint remain visible. World-specific tar, ice,
desert, vegetation and storm treatments dress existing features without moving
canonical land, water or biomes.

## Temporal super-resolution

On `high`, the system's own canvas draw shades the sky below native density
([glow.ts](../src/glow.ts)) and jitters it by a sub-pixel Halton offset each
frame. `low` and `medium` keep the half refresh, at half the GPU time. A resolve pass at native size blends each pixel's nearby samples into a
history reprojected analytically: points on the planet's sphere turn with it
and are projected with the previous camera, everything else follows the
planet's screen position and size. While it runs, the surface and air shaders
scale their derivatives by the sample density
([footprint.ts](../src/surface/footprint.ts)), so every detail fade, filter
width and texture level is chosen for the native pixel; "fades before it is
smaller than a pixel" means that pixel. Render targets and a host's own scene
draw with a footprint of 1.

Clouds drift and evolve with the clock, which no rigid reprojection follows.
History is clamped to a smooth neighbourhood box (a min/max box steps at the
reduced grid and shows it), loses weight where a sample landing close by
disagrees with it, and is shortened, with the footprint back at 1, while the
clock turns the surface faster than about half a pixel per frame. With the
clock stopped the clamp is wider, history runs four times longer and
disagreement costs less: one-pixel rivers fall between samples, and that is
not motion. A still picture keeps a ripple of a few levels on thin rivers.

History is two native RGBA8 buffers holding display colour, 8 bytes per pixel;
the resolve rounds at random in proportion, so small updates do not stick at
one level. Samples go to a reduced half-float target without multisampling
(jitter does the antialiasing). At 1280×900 and pixel ratio 2 that is about
48 MB, against about 60 MB for the multisampled half-refresh buffers. The final
copy adds a fixed one-level triangular dither, so the outer limb glow has no
steps. Giants stay on this path: drawn natively they cost two to three times
as much. Uncapped on an M-series Mac the sky costs about 1.1 ms of GPU per frame against
0.55 ms for the half refresh, which shades only half its pixels a frame.
`planetOff=temporal` restores the half refresh for comparison.

For orthographic close-ups, [planetCoversSky](../src/sky.ts) checks that the
opaque planet covers all four canvas corners. When it does, the system skips
the star field, its full-size depth pass and the limb bloom chain. The surface
still shades the air over the ground. Perspective views, extra bloom emitters
and views with any visible horizon keep the full path.

## Preparation and ownership

A loader reuses one idle surface worker. Nested helpers split terrain and horizon
rows and join them byte for byte; failure falls back to one worker. A new kind of
air's tables cost about as much as the field, so one helper builds them while the
rest generate it. After drainage, which every other land map reads, helpers build
lava, sea glow and horizon bands while the owner settles the world and measures
relief. Each helper takes one request at a time, posted at once when it is idle:
a request queued behind a microtask would wait for the owner's own long share. Cache storage
is optional and bounded, validates full identity and dimensions, and stores copies
without detaching response buffers. Cancellation settles promises, terminates
abandoned work and ignores late replies. Invalid generation fails visibly.

Views own textures and materials while leasing immutable sphere geometry and noise.
Independent scenes share buffers, never mutable transforms or shadow state. The
last lease releases shared GPU resources. Preparation yields between
frames, warms actual targets and restores the host's target, viewport and
scissor after each job. Disposal rejects unfinished readiness and retains
shader inputs until compilation settles or context loss interrupts it.

Preparation starts with the system, not when the worker replies: the surface and
air programs (as the canvas draws them), the weather bake and the gas wind and
traces read no worker pixels. Only the gas resolve waits for the installed field.
The system waits for restoration if the context is lost during preparation and
repeats the interrupted GPU work. It uploads the installed surface textures
before `ready`, even if the host has never drawn a frame. While the context is
available, asynchronous compilation flushes the queued commands. Polling a
program's parallel-compile status leaves them queued until the next draw or the
browser's idle flush, about a second later in Chrome.

The first draw must not wait on the GPU. Before `ready` resolves the system
compiles every scene program asynchronously
([shaderPreparation.ts](../src/shaderPreparation.ts)), then draws the scene once
into a small canvas-like buffer and polls a fence until the GPU has finished.
Linking alone is not enough: the driver builds the pipeline on a program's first
draw (about 0.4 s for the surface on Metal), and three reads a program's uniforms
synchronously on its first use, which would wait behind that draw. A shader text
the driver has never seen still costs that GPU time, during which the browser
presents no frames, but no script waits for it.

`configurePlanetory` supplies the worker factory. It is read at construction;
changing it does not affect an existing system. The system owns its scene and disposes every view,
companion and glow compositor it created.

The lab hosts each planet in an iframe whose address holds only construction
settings (quality, sky, features off, look parameters). A world edit that needs
preparing rebuilds inside the visible frame, on the same renderer: a new page,
context and workers cost about a second and, in dev, hundreds of requests. The
old system stays drawn and untouched until the next one's `ready`; a newer build
number cancels it; failure keeps the old one. Changing construction settings
still prepares a new frame behind the visible one. Edits wait 120 ms after the
last input, so a moving slider starts one build, not one per event.

The Lab compares the effective world in each message with the last one applied.
Only a world change needs `apply`. Calling it on a clock tick or camera move
clears the temporal history every frame. The Lab defaults to high and the
package defaults to medium. The [density comparison](../docs/quality.md#compare-close-ups-in-the-lab)
uses a Lab URL parameter and leaves saved worlds unchanged.

## Blueprint authoring

`createBlueprint(world)` exposes the renderer's resolved layers as plain data for
worker-driven authoring. Its seeded companion layouts and generator inputs match
the rendered world. See [wizard and blueprint](wizard.md) for coordinates, helpers
and approximation boundaries.
