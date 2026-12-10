# Wizard and blueprint

The site calls the wizard the **Builder**. Code, file names and the `wizard=` address keep the older name.

## Site front door

`/` is the landing page (`index.html`, `lab/landing/`): the headline over a
live planet drawn by the package, eight pictures of worlds, what the package
does, the first-planet code and links to the builder, the lab and the docs.

The page's own layout comes first. The markup, the style sheet and a still of
the planet (`hero.webp`, in `.hero-planet`) are all the first paint needs.
`main.ts` is a few lines; it fetches `planet.ts`, three.js and the package only
after the window's `load` event and an idle moment, and not at all when the
visitor asked to save data. The live planet is drawn where the layout puts
`.hero-planet`, with an orthographic camera and the clock at zero, so its first
frame is the still at any window size; the canvas fades in under the still and
the still then fades out. Without WebGL or scripts the still stays.
Leaving the page (`pagehide`) removes the planet and its canvas, so a page kept
for the back button holds only the still; coming back (`pageshow`, persisted)
builds the planet again. A spinner marks the wait, and says what it is when
pointed at.

Each picture links to its world in the lab. `node scripts/landingShots.mjs`
redraws the pictures from those links and the still from the page itself.
The name in the lab's and the guide's header links back to `/`.

## Lab front door

`/lab/planet-viewer.html` opens the wizard.
A world in the address opens the editor. `wizard=<step>` opens a shared step; invalid worlds or unavailable steps
start at the first step. The editor's **New planet** button keeps the kind and
chooses a new seed. **All layers** and **Skip to lab** remain available.

Solid steps cover seed, plates, terrain, climate, water, axis, air, weather,
companions and all layers. Gas steps cover seed, bands, flow, storms, axis, companions
and all layers. No step asks for the seed: an address with no world gets the
first kind and a random seed, written to the address at once so a refresh shows
the same planet; the seed can be set in the editor. Choices edit the world
description. The plates step asks for a number of plates and the storms step for
a number of storms (`plates` and `stormCount`, see the world format). The field
states its minimum and maximum, − and + switch off at the ends, and a typed
number outside the range clamps to the nearest end. Typing the seed's own number
leaves the world a default world.

Every step but the reveal has technical notes, **How it works**
(`lab/viewer/wizard/tech.ts`): a sentence of context and the named techniques
the package uses for that layer of the real planet (not for the wizard's
illustrations), short enough to read in the step and specific enough to look
up. A note links its terms and sources where they appear in the sentence,
written `[label](https://…)` in the text: Wikipedia for a concept, the paper or
its open implementation for a method, the project for a library. Links open in
a new tab. A note must describe what the code does; when a generator or shader
changes, its note changes with it.

On a desktop the left column holds the step card at the top and How it works
at the bottom. The card is the same size on every step, the tallest any step of
a solid or a gas world needs (measured, not a constant), so its title and its
Back and Next buttons never move. How it works is as tall as its text, or as
the room under the card when that is less, and then its text scrolls inside
the box with the scrollbar clear of the rounded corners; its heading folds the
box down to that heading and the choice is remembered (`localStorage`,
`planetory.wizard.tech`). At phone width there is no second box: the card has
two tabs, **Step** and **How it works**, and the second replaces the step's
text and choices with the notes. The card keeps one size there too (at most 58%
of the screen) and only its body scrolls; the title, the tabs and the buttons
stay still. The tab is kept from step to step.

In **All layers** each sheet, with its label, is a button that opens its step;
on the layer steps each row of the legend does the same. They take pointer
hover, keyboard focus (Tab, then Enter) and taps, and the sheet or row under
them is drawn in the accent colour.

Opening **All layers** unfolds the current globe into a tube, unrolls it into
flat sheets, then separates them into the labelled stack. Choosing a sheet
gathers the stack back into that layer's globe, keeping the chosen sheet
highlighted. Changing direction mid-fold reverses from the current pose;
reduced motion cuts directly to the target. While **All layers** is unfolding,
the wizard defers starting new editor preparation until the sheets settle.

### Illustrations, not the generated planet

The wizard's drawings are illustrations. They look like a planet with the
chosen settings; they are not the planet the editor generates, and they do not
have to match it. Choices still write the real world description, which the
editor renders at the end. The wizard asks the package only for
`resolveWorld` (the description's settings, cheap) and the common data (moons,
rings, axis, sun, air, through `createBlueprint(world, { reuse })` over an
empty surface). Every layer is drawn from cheap seeded stand-ins
(`lab/viewer/wizard/illustrate.ts` and `sketch.ts`), all on one 256 × 128
grid:

- **Land** is warped value noise from the terrain's seed, scale and warp,
  cut at a sea level that leaves a share of land set by the sea level choice.
  A lower sea keeps all the land there was and adds more.
- **Plates** are warped cells around seeded centres, one stream per plate, so
  another count keeps the plates both counts have. A plate is continental when
  most of it is land.
- **Climate** follows latitude, height and the warmth and wetness settings,
  with wet belts at the equator and near 60° and dry ones near 25°; each land
  texel gets one biome by simple rules.
- **Rivers** run downhill on the illustrated land, flooded inward from the sea
  so each reaches the sea or the river it joins, through a lake where it
  crosses a basin.
- **Weather** is seeded storm spots whose number and size follow the
  storminess, three circulation cells with a seeded meander, and cloud drawn
  as scalloped arcs where a cloud potential (wind convergence, storms, belts
  and a seeded texture) is above the level the cover sets. Clear keeps a few
  wisps; overcast closes in.
- **Gas bands** are stripes per the band count, contrast and turbulence,
  swirled around the description's own storms; jets alternate between them.

The legend shows only numbers that the description decides: kind, seed,
plate and storm counts, sea level, warmth and moisture, liquid and ice, cloud
cover and storminess, bands, contrast and turbulence, the storms' sizes, axis,
sun, air, and moon and ring counts and orbits. Nothing generated is counted.

A world is sketched on the page, in steps of a few milliseconds run inside the
animation frame (at most 8 ms of sketching per frame, the first slice in the click itself), so no frame waits on
it: there are no workers and nothing is prepared ahead. A solid world takes
about 40 to 80 ms of work in all, spread over a handful of frames; a giant
about 30. Changes of weather, air, sun, axis or companions are rebuilt at the
click from the sketch on screen. The last 24 sketches are kept.

### The turning globe

On every layer step the globe turns slowly about its own axis, once in two
minutes, under a sun that stays where it is on screen: the terminator holds
still and the ground passes under it, and the limb section follows the ground.
Moons and rings stay at clock zero.

The turn never stops for the pointer. The legend's leaders are drawn while a
legend row is under the pointer or the keyboard focus, from their anchors to
the rows, and draw back when nothing points at the legend. A leader keeps its
anchor and rides with it as the globe turns. As the anchor nears the limb the
leader draws back into it, and the row's next anchor draws a new one in. A row
also gives its anchor up for a clearly better placed one, or when its leader
would cross another: the old leader draws back while the new one draws in. So
a leader never slides or jumps from one anchor to another. A phone has no
hover: its one leader is not drawn while the globe turns.

A fold to **All layers** undoes the turn the short way round while the tube is
still rolled, so the sheets and the reveal always show the planet at clock
zero. Reduced motion never turns the globe and keeps its leaders.

While the turn is all that moves the wizard draws 30 frames a second (a whole
plate takes 1 to 4 ms to draw); a morph, a fold, a draw-in or flow dashes draw
every frame.

### How a change moves

The drawing answers a click on the next frame and never shows loading text or
a spinner. There is no fade anywhere: a change ends on its target's drawing
exactly, and lines on screen never lose opacity.

- Numbers move from the click: the globe's turn, axis and sun, air, moons (by
  orbit, size and phase), ring bands (by edges and opacity), cloud cover and
  storminess. Cover thickens or thins the cloud in place; storms grow, shrink,
  appear from a point and vanish into one.
- Changing weather has no drawing of its own: the sketch is the sky at clock
  zero, and spells and storm lives show on the planet at the reveal.
- Fields both worlds have (height above sea, relief, temperature, biome
  weights, sea ice, plate regions, cloud potential, gas brightness) blend texel
  by texel once the target's sketch is there (a few frames after the click),
  and their lines are retraced from the blend every frame, so a coast,
  contour, isotherm or band edge flows to its new place. Plate outlines blend
  when the seed and kind match; plates only one side has grow in or shrink
  away.
- Lines no blend can carry (rivers, lakes, wind, storms of another seed, gas
  belts and flow, plates across seeds, a change of kind) swap line by line on
  the same clock: lines only the new world has draw in while lines only the old
  one had draw back, and lines both share stay where they are.
- Layers whose data a change leaves alone do not move at all.
- Every globe step shows the spin axis at the selected angle from vertical.
  Only the Axis step changes that angle. The view looks about 20° above the
  equator so the ring plane stays visible. On the moons step the globe
  resizes to fit its companions. The reveal rolls up into the editor's pose.

Reduced motion cuts straight to the new drawing, still without text.

The page's first frame is in the HTML itself: the dark background and the
header bar paint before any script, so a refresh never flashes white.

The final sheets curl into the globe and fade into the editor with the exact same
world, globe framing and clock zero, paused. The editor prepares underneath the
last step; the reveal waits for readiness. Back from the editor returns to the
layers step. Reduced motion disables drawing animations, sliding and curling;
the reveal cuts to the prepared editor. At phone width the drawing sits above a
card whose Back and Next stay at its foot.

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

- In the wizard, every drawing (see "Illustrations" above): they follow the
  seed and the choices and are not the generated planet.
- In the blueprint, solid wind mirrors the GPU jets, lattice curl and storm
  spins on the CPU using the same scalar noise lattice. GPU filtering precision
  and velocity-texture quantisation are not reproduced.
- Gas wind combines jets and simplified shielded vortices, omitting simulated
  curl-noise eddies.
- Weather, moons and drawings represent clock zero. The editor handoff starts
  there; only line-art draw-in, flow dashes and the globe's turn animate before
  the reveal, and the turn is undone before the sheets.
- Plate outlines use the coarser ownership grid.

## Verification

`npm run test:browser` checks the wizard's solid and gas walks, a globe that
keeps turning and draws its leaders while a legend row is pointed at (by
pointer or keyboard), choices and
counts that change the drawing on the next frame with no loading text, counts
that clamp and switch their buttons off at the ends, sheets and legend rows
that open their steps by pointer, keyboard and tap, a card whose title and
buttons stay in place on every step, how it works (under the card, folded and
unfolded on a desktop; as the card's second tab on a phone, where only the body
scrolls), a front door that picks its own seed, history,
shared links, reveal world identity, phone width, reduced motion (no turn) and
continuously visible stage, then the editor and zoom/seam checks in real Chrome.
`npm run test:browser -- --only zoom --repeat 3` repeats the unchanged seam limit
three times. Measurements and failure records are written to `.artifacts/browser`.
The unit tests compare blueprint data and seeded layouts with the renderer,
coast alignment, axis transforms, every choice and count and address round trips,
the preview against the blueprint and reuse against a fresh build, and the
wizard's illustrations (more land keeps the land there was, counts are kept,
warmer is warmer, a sketch built in steps equals one built at once).
