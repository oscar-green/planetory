# Rendering review, December 2026

A review of every rendering algorithm on 2026-12-11, followed by six experiments, each in its own branch.
This file records what was found, what went in, what was left out and why, so the experiment branches can be deleted.
How the renderer works today is in [renderer.md](renderer.md).

## December 15 cloud, ocean and gas detail

The experimental Max preset (`225d6d8`) was too slow for interactive use. At pixel ratio 2 it shaded about 4.9 times as many source pixels per frame as High, from (2 / 0.9)². It also took up to 152 cloud density samples per lit pixel across the view ray, cloud lighting and ground shadow. These are workload counts. We did not isolate the frame cost of each effect.

We kept the regular render resolutions and moved selected effects into the existing surface draw (`38b4b13`). Removing Max (`67e1238`) also removed its volumetric clouds, 32-step terrain shadows, extra aurora samples and 4096 × 2048 gas colour map. Low stayed unchanged.

### What the comparisons showed

The percentages below are median changes in elapsed draw time at 1.2× and 3.5× zoom, respectively. Positive values mean slower draws. Each comparison used the original preset as its baseline.

- Medium, islands seed 42, +0.5% and 0.0%. A finer weather mip and closer spacing sharpened cloud crests with the same three height samples. Sandbanks reused ripples and currents already sampled for shallow water. Changes this small are within timing noise.
- High, continents seed 7, +4.7% and +3.8%. Sampling both sides of each axis gave narrow billows more even lighting. The water reflected moving clouds with blur set by roughness and distance. The same sandbanks and the three-sample cloud treatment alone cost +0.3% and +1.7% on this scene.
- High, giant seed 7, +4.3% and +3.6%. Two nearby colour samples lit the edges of bright bands. An extra noise octave split the storm arms into finer strands that were easiest to see up close. The colour map stayed at 2048 × 1024.

### Measurement limits and next check

Chromium used SwiftShader software WebGL. Each pair swapped only the fragment shader on the same prepared scene with the clock paused, sky and moons off, at 400 × 400 pixels. After two warm-up draws per variant, each batch timed four draws and a one-pixel readback to wait for completion. The order alternated over 14 pairs for the three-sample version and 10 for each fuller version. We took the median of the relative changes within pairs. These timings exclude temporal reconstruction, bloom and presentation. They cannot predict frame rate on a hardware GPU.

For a hardware check, compare `fdd4193` with `67e1238` in the [Lab](../lab/planet-viewer.html?kind=continents&seed=7&quality=high&zoom=3.5). Keep window size and pixel ratio fixed. Repeat the scenes above with playback and camera movement, checking GPU time, frame p95 and shimmer along narrow cloud crests.

## December 13 CPU preparation

Compared with `2358c35` on macOS arm64, Node 24.22.2. These are medians of 13 warm runs per build, alternating which build went first, using the inputs from `npm run bench:generator`. They measure individual CPU stages. Which ones run depends on the world, style and cache.

- Atmosphere fell from 139.8 to 82.6 ms. Following the [precomputed scattering approach](https://ebruneton.github.io/precomputed_atmospheric_scattering/atmosphere/functions.glsl), reuse the camera path's densities and transmittance across all sun directions. Keep the samples in double precision until the final table write.
- Terrain relief fell from 26.0 to 11.6 ms. Two three-point min/max filters at strides one and three cover the nine samples along each axis exactly.
- Lava fell from 126.7 to 93.9 ms. Rank candidates in score buckets, sorting only the buckets reached before the spacing or area limit. Keep ties in cell order to preserve seeded placement.
- Sea glow fell from 76.9 to 55.5 ms. Use row noise, a typed flood queue and [partition selection](https://courses.cs.vt.edu/~cs3114/Summer17/Notes/Supplemental/p321-hoare.pdf) for the two coastal nutrient percentiles.

The raw floating-point atmosphere tables and three byte maps matched across two seeds for each of eight solid kinds. Full blueprints and drainage, which skip these stages, changed by less than 4% in either direction.

### Polar aurora experiment

The [aurora shader](../src/surface/aurora.ts) uses the moving footprint and vertical emission profile from [Lawlor and Genetti](https://www.cs.uaf.edu/~olawlor/papers/2010/aurora/lawlor_aurora_2010.pdf). It evaluates the footprint procedurally from the existing noise texture. The first implementation clips rays against a thin shell and rejects daylight and nonpolar segments. Try a distance field only if profiling shows a gain after accounting for the cost of updating it as the curtains fold.

Compare [seed 12 with the curtains on](../lab/planet-viewer.html?kind=continents&style=lit&seed=12&aurora=1&sunAzimuth=116&sunElevation=18&moons=0&spin=0) against the same view at zero strength. Seed 7 looks down on the oval and seed 2 shows the limb. Inspect both at the same clock time. GPU frame cost in the Lab remains unmeasured.

## December 12 results

- [Zoom detail](#zoom-experiments) in `f209d7c` fades ridges and cloud lighting in with projected pixel size. It also corrects the north slope and smooths transitions between noise scales.
- [Rivers, forests and giant storms](#rivers-forests-and-giant-storms) in `c7c2770` and `c55d255` improve drainage, banks, vegetation and rotating storm interiors. Land map version 7 refreshes cosmetic data once. Keep canonical geography and placement stable.
- [Frame cost](#120-hz-lab-investigation) in `055672f`, `d39a46c` and `8a4f9a1` fell by about 25% in GPU timer comparisons at 4× and 8× on the M5 Max. The 4× scene dropped from 19 draws to four. These changes keep the default sampling density.

### What to check next

The [80% density Lab view](../docs/quality.md#compare-close-ups-in-the-lab) received positive visual feedback. The original M1 report was about 80 fps when zoomed in. Sustained 120 Hz on that machine remains unverified. The lighter view uses `p.skyDensity=0.8` on high, multiplying the usual 0.9 source pixels per CSS pixel by 0.8 to give 0.72. The temporal history stays at native resolution. There is no automatic density adjustment.

Run `yarn lab` and compare the two links in the quality guide with the tab in front. Record the device, browser, viewport, pixel ratio, FPS and frame p95 during playback, drag and zoom. At 120 Hz a missed refresh can stretch an 8.33 ms interval to 16.67 ms. Check the river junction at 4×, the moving storm eye on giant seed 7 and the transition across the horizon. If a fixed setting still misses budget, compare adaptive density against both fixed settings before changing defaults. Watch for flicker during resizing and lost detail in motion.

The December 12 run passed 177 unit tests, lint and the build. Isolated Chromium checks covered live edits, clock history, moon tracking, a gas giant swap, both density settings and the hosting fixture. The full Playwright editor suite still needs a rerun on a host where Chrome can launch. Both local Chrome and the cached Chromium process aborted before the suite started.

## Summary

| Experiment                               | Outcome                                 | Where                               |
| ---------------------------------------- | --------------------------------------- | ----------------------------------- |
| A. Native-sharp sky (temporal)           | Merged, on `high` only                  | `e29f0ba`, gate in `bbe1820`        |
| B. Shader cost profile and lossless cuts | Merged                                  | `46b7d8a`                           |
| B. Baked climate noise                   | Not merged, needs a fresh check         | `room/exp-b-baked-climate-nqj8`     |
| C. Darker night clouds                   | Merged                                  | `7dac307`                           |
| C. Shorter advection phase               | Not merged, trades one flaw for another | `room/exp-c-cloud-fixes-dqgp`       |
| C. Cloud puffs when zoomed               | Not merged, marginal                    | `room/exp-c-clouds-from-orbit-dqgp` |
| D. Land relief, ranges and biome edges   | Merged                                  | `0dbbbc7`                           |
| E. Oceans from orbit                     | Merged                                  | `671b214`                           |
| F. Gas giants: sharp close up, live      | Merged                                  | `d49e170`                           |

The three branches named in the table hold the only work that is not on `main`. Keep them, or tag their heads, if the work may be picked up again.

## How to measure

GPU timer readings at 60 fps are wrong on an M-series Mac: under light load the GPU lowers its clock, and the same scene reads anywhere from 1.6 to 8 ms.
The first survey's "2 to 3 ms per frame" was this artefact.

- Run frames uncapped: `tests/browser.mjs --gpu` passes the Chrome flags.
- Take the 10th percentile of per-frame samples, not the mean.
- Interleave before and after, 5 to 10 repeats. Other work on the same GPU slows a run two to three times.
- Do not take screenshots during a timing run.

For "is the picture unchanged", compare paused frames (`play=0`) pixel by pixel. Paused frames repeat bit for bit across page loads (50 of 50 shots), so any difference is the change.

Figures below are for 1280×900 at pixel ratio 2 on an M-series Mac unless they say otherwise. Figures marked _60 fps_ were taken before this was known and are only indicative.

## What the survey found

- **Resolution was the biggest lever.** The sky was drawn at 0.9 pixels per CSS pixel on `high`: about 20% of the native pixels on a pixel-ratio-2 screen.
- **Generation is not worth chasing.** A solid world is ready in about 0.55 s uncached and 0.4 s cached.
- **The frame is cheap.** About 0.56 ms of GPU at the default density on `high`, about 1.66 ms at native density (after the cuts below).
- **Flaws seen:** flat smeared clouds, dark dashes one texel wide on mountain ranges, a blocky polar terminator, posterised biome patches, marbled ocean with a uniform turquoise rim, gas giants soft close up with frozen weather.
- **Good as it was:** city lights at zoom 8, the limb, rings, gas giants at globe scale.

## A. Native-sharp sky

A jittered reduced draw is resolved into a native-size history. See the temporal section of [renderer.md](renderer.md).

- **Gain:** one-pixel rivers and gas flow lines are crisp where the half refresh smears them. Gas giants close up gain the most.
- **Cost:** about twice the sky's GPU time. Continents close up 0.58 → 1.10 ms, globe 0.57 → 1.05 ms, giant close up 0.36 → 0.87 ms.
- **Memory:** about 48 MB against about 60 MB for the half refresh. Worked out from buffer sizes, not read from the driver.
- **Settling:** about 45% of the error is gone in 4 to 6 frames; the last half level takes about 60 frames.
- **On `high` only.** The cost doubles, and `low` and `medium` were not examined, so they keep the half refresh.

Tried and dropped:

- **Half-float history** (round 1): about 126 MB. Replaced by RGBA8 with stochastic rounding.
- **RGB10_A2 history:** the planet did not draw at all.
- **Drawing gas giants at native density with no history:** 2.26 ms against 0.88 ms close up.
- **A wider neighbourhood clamp for thin rivers:** no effect. A longer history with the clock stopped cut the ripple from 14.9 to 5.3 levels.
- **Sky density 0.7 with the resolve:** 0.83 ms and nearly as sharp when still, but blurrier than the half refresh at fast spin.

Still wrong:

- Gas giants shimmer more while turning (frame-to-frame change 0.20 against 0.07), because they now show fine detail.
- A still picture keeps a ripple of a few levels on thin rivers.
- The live land colour check runs with `off=temporal`: the picture keeps settling for one to two seconds after an edit. The swap check's limit was loosened from 0.002 to 0.1 for the same reason.
- Tested on one machine only.

## B. Shader cost

Share of the planet's fragment cost on `high` at native density, found by compiling each part out:

- land branch 66%
- gullies 22%, rivers 20%, all cloud work 20%, biome detail 18%
- night features 15%, water branch 14%, cloud light 14%
- glacier 12%, erosion 12%, weather 11%, cloud tops 11%, lava 10%
- everything else 9% or less

The cost is arithmetic and register pressure, not texture reads: the 16-tap height read, the cubic pair, glint, cloud shadow and sea ice are all within noise (±0.1 ms).

**Merged: eight cuts that skip work whose weight is zero** (faded octaves, cloud tops where no cloud shows, cloud shadow where no sun reaches, land detail in open water, gullies on uncarved ground, reef noise in deep water, glacier noise).

- All views, `high`, native density: 1.949 → 1.660 ms, ratio 0.887 over 10 paired repeats.
- `medium`, native density: 1.754 → 1.633 ms.
- `high`, default density: 0.580 → 0.562 ms. `medium`, default density: within noise.
- Picture: at most 10 channel values per frame differ, by one level of 255.

Rules these cuts follow, for the next one:

- A value needed by `dFdx`/`dFdy` is measured outside the branch and passed in.
- The detail noise texture has no mipmaps, so reading it inside a branch is safe.
- A skipped octave still adds its amplitude to the normalisation.

**Not merged: baked climate noise** (`db5bc67`). It bakes the biome detail's temperature noise into the relief tile's spare alpha channel instead of three octaves per land pixel.

- Saves a further 3 to 5%.
- Changes pixels by up to 3 levels; biome edges move by a few percent of their width.
- It was checked before the land rework (D) landed, which changed the biome edges it feeds. It needs new pictures at zoom 8 first.
- It needs `LAND_MAPS_VERSION` 7 now: the ocean work took 6.

## C. Clouds

Round 1 (shaded puffs, per-puff shadows, cirrus) looked better close up and worse from orbit: flat white masses, popcorn regularity, shingles at the grazing terminator. It was rejected.

Round 2:

- **Darker night clouds: merged.** Night clouds take only the sky's faint fill instead of glowing grey.
- **Advection phases of 15 minutes: not merged** (`4df327d`). Shear combs storms less, but the spiral structure goes with it and the cloud reads blobbier.
- **Puffs when zoomed: not merged** (head `025226a`, switches `cloudshape` and `cloudfine`).
  - A per-pixel share fades the puff model in between about 8 and 24 pixels per puff, so globe views are identical to `main` (48 of 48 views, largest difference 2 of 255).
  - From zoom 3 the edges are lobed puffs instead of a translucent smear.
  - Cost: up to +0.17 ms at zoom 4, nothing at globe scale. 240 lines.
  - Left out because the gain is small. Cold-air cells and motion were never checked in pictures.
- **Cirrus: removed.** It read a very coarse mip, which caused the shingles; it put grey streaks over the sea close up and was invisible from orbit.

Clouds from orbit are still the weakest part of the picture. No experiment made them better at globe scale.

## D. Land

One cause explained three flaws (polar blocks, dashes on ranges, comb streaks): the bump normal used screen-space `dFdx(h)`, which is constant across a 2×2 pixel quad. The exact B-spline gradient from the same 16 texels replaced it. Gullies now follow the local slope, the slope clamp is soft, and biome edges form a mosaic (switches `relief`, `ecotones`).

- No measurable change in GPU time, memory or time to ready.

Still wrong:

- Soft at zoom 8: there is no relief below a texel.
- Flat continents turn into a featureless snowfield at zoom 8.
- Parallel river tributaries read as hatching on monsoon plains.

## E. Oceans

Even deep-blue open water, shelf breadth baked into the unused alpha of the sea-glow tile, river plumes, blooms where nutrients are, depth-shaded lakes (switch `orbitsea`).

- About +0.1 ms (_60 fps_).
- `LAND_MAPS_VERSION` went from 5 to 6: stored land maps rebuild once.
- Checked after the merge: `low` and `medium`, alien night glow, and motion (no sparkle; frame-to-frame change is equal or lower than before).
- Not checked: the sea ice edge up close.

## F. Gas giants

- **`gassharp`:** when a colour texel covers more than about three pixels, the look is computed per pixel from the origin maps with a 16-tap B-spline. Off on `low`.
- **`gaslive`:** the weather follows the clock in steps of 12.5 seconds, a pure function of time and seed; a half cycle is 20 minutes.
- **Memory:** 18.7 → 38.7 MiB of GPU textures on a gas giant.
- **Time to ready:** 579 → 428 ms.
- **Per frame:** a draw that crosses a step adds a compose and a resolve; a third pass every 400 seconds.
- **Flicker:** paused frames are identical. While playing at zoom 6 the frame-to-frame change roughly doubles, in step with the doubled edge sharpness.

Not checked: devices without float render targets, clock speeds of 600× and above, the direction storms spiral.

Two browser checks encoded the old behaviour and were updated: the preparation fixture read an origin map that is the identity at time 0, and the hosting check assumed a gas giant never draws extra passes after it is ready.

## Time to load

Built site before the review (`cd8c46b`) against after the shader cuts (`97b5a73`), a fresh browser profile for each load, five interleaved repeats.

- **Navigation to a ready planet:** about 850 ms before and after, for continents, desert, ice, alien and gas giants, cold and warm.
- **Preparation alone:** continents 524 → 526 ms, ice 548 → 546 ms, gas giant 579 → 428 ms.
- **Download:** 679 → 687 KB of gzipped JS, HTML and CSS.
- **Shader source:** the solid fragment shader grew from 121,572 to 133,207 characters; the gas shader is unchanged in size.
- **Software rendering** (the only slow-GPU stand-in available, two repeats): continents 4.2 → 4.4 s, ice 4.0 → 4.5 s, gas giant 2.65 → 4.4 s. Live gas weather bakes more steps, which a real GPU does not notice.
- **Not measured: Windows.** Chrome there compiles shaders through Direct3D, which is much slower on large shaders. The compiled shader is cached, so the first load after each shader change pays. The lab's ⓘ button shows "prepared in" for a comparison on such a machine.
- **Not measured: the native-sharp sky's effect on load.** It adds one resolve program on `high`.

A dev lab makes about 390 requests per load against 23 for the built site. Over a tunnel it is slow for that reason alone; judge load time on the built site.

## Ideas not tried

- Rounder stars: they are hard two-pixel squares.
- Auroras and a Milky Way band.
- Rings: the backlit glow is uniform where dense rings should be dark, the planet's shadow on the rings is not visible, and the ring shadow on the planet shows moiré.
- Small orange smudges at the terminator near a gas giant's poles.
- Relief below a texel for zoom 8.
- Drainage that does not hatch on plains.
- The native-sharp sky on `medium`, perhaps at density 0.7.

## For the next release's changelog

- Gas giants' weather now changes with the clock.
- `high` sharpens to the screen's full resolution over a few frames, at about twice the sky's GPU time.
- Land: no dashes on ranges, no blocks at the polar terminator, softer biome edges.
- Oceans: even open water, real shelves, river plumes.
- Night clouds are darker.
- Stored land maps rebuild once.

## Follow-up on perspective views, filtering and WebGL2 fallbacks

A second pass viewed all eleven kinds from orbit on high at seed 7. It also checked a close view of continents, ringed giants at several sun angles, and the default medium perspective draw. These changes leave the generator, saved worlds, quality defaults and public API alone.

### Frame reuse

[glow.ts](../src/glow.ts) used the orthographic motion estimate for perspective cameras. It overestimated ordinary spin, yet missed a straight approach when the projected centre stayed fixed. The result could be a frame showing two different planet sizes. The motion estimate now accounts for the depth of the nearest surface. Perspective translation and scale changes force a full draw. Live edits and the later arrival of new scattering tables invalidate both kinds of history.

- At 1200×800, a 42° perspective camera moved from 3.5 to 2.9 radii. The first medium frame now matched the next stationary frame byte for byte on continents and giant. A live palette edit also refreshed both sides immediately.
- At a steady 3.5 radii, advancing the clock by 1/60 s per frame, the alternating half refresh ran on all 480 measured frames per world, up from zero. Over 16 frames the mean absolute RGB difference from redrawing every pixel was 0.016 levels on continents and 0.005 on giant, out of 255.
- GPU time for medium continents fell from 0.654 to 0.480 ms. Giant went from 0.238 to 0.169 ms with more variation. These are medians of six runs' 10th percentiles, alternating old and new compositors on the same prepared system. Each run skipped eight warm-up frames and timed 80 frames without screenshots. Seed 7, no stars, pixel ratio 1, same camera as above. This measures the system's canvas draw. Hosts drawing the scene directly bypass the compositor.

### Texture filtering

- [Gas weather](../src/surface/gasAppearance.ts) now unwraps longitude in the same units as the scaled derivatives. At a footprint of 0.45 a wrap used to look hundreds of texels wide. Moving the view by one pixel and realigning it changed the centre column by 30.13 levels on average. It now changes by 0.003. The same correction applies to the [simulation colour](../src/surface/gasSim.ts).
- [Ring shadows](../src/companions.ts) use the projected width of a pixel to choose a level from the ring's existing mipmaps. With the sun grazing the ring, the alternating clear and opaque texel test matched uniform half opacity. In a separate view of the seeded ring, mean absolute RGB error in a 500×35 strip fell from 8.83 to 6.46 against an 8× finer draw on each axis. This still leaves some softness. No extra texture or draw pass is needed.
- The [hosting checks](../tests/hosting.js) exercise both cases. The [host unit test](../tests/engineHost.test.ts) checks refresh decisions without a GPU.

### Devices without float targets

With both float colour buffer extensions withheld, the original warm-up tried to draw into an unsupported buffer. Gas weather also failed at WebGL mipmap generation. The [warm-up](../src/shaderPreparation.ts) now uses a byte buffer on this path. [Gas weather](../src/surface/view.ts) keeps the original half floats and builds the smaller levels once on the CPU. This costs about 1.33 MiB of retained CPU data per fallback giant and took 9–15 ms for a 1024×512 map in Node on this Mac. Both kinds reached ready and drew with no WebGL errors in the simulation.

All browser measurements above used Chromium through ANGLE Metal on one Apple M5 Max, in an isolated tab with scheduled tasks in place of animation frames. GPU timings exclude presentation. The extension test simulates missing capabilities on this GPU. Mobile and Windows measurements remain open.

### What to try next, in order

1. **Cloud shapes from orbit.** Seed 7 shows large smooth white streaks across several solid kinds. Compare wind shear and cloud-top lighting separately in [weatherSim.ts](../src/surface/weatherSim.ts) and [cloudLook.ts](../src/surface/cloudLook.ts). Judge the same storms in motion and at dusk. Keep an eye on the spiral structure the shorter advection experiment lost.
2. **River patterns at close range.** The seed 7 continents view at 1.6 radii showed parallel channels on the central plain. See the [river experiment](#rivers-forests-and-giant-storms) below.
3. **Low-end frame and preparation cost.** Repeat the camera test on mobile and Windows, including slow orbit, rapid clock changes and a fixed orientation with moving weather. Time the fallback mip build on the main thread. If it delays interaction, move that work to the surface worker. Keep the existing default tier until these measurements cover both motion quality and memory.

## Zoom experiments

Try seed 7 on medium or high, pause the clock and zoom from 1× to 8×. In the development Lab, toggle **Close-up ground detail** and **Close-up cloud light** independently, or append `&off=crags,billows` to an existing world URL. Leave simulated weather and sculpted cloud light enabled for the cloud comparison.

- [Rock relief](../src/surface/landDetail.ts) adds two fixed scales on medium and three on high. A broad warp breaks up the grid. Combining the bands before shaping a ridge keeps finer features connected. The effect is strongest on steep mountain flanks and fades across low desert basins. It changes the shading only.
- [Cloud light](../src/surface/cloudLook.ts) follows the same drifting noise as cloud density. Medium lights a second band and high lights a third. The slopes fade sooner than the density to avoid sparkling. An earlier, stronger version left dark pits in storm tops.
- Both use the projected footprint of a pixel, including the temporal resolution correction. Rock sampling starts around a projected radius of 792 pixels at the centre of an orthographic disc. The oblique limb resolves less. Neither experiment adds a draw, texture, cache entry or generator setting. Low skips both.

### Two corrections for all quality levels

The terrain's north tangent pointed south. Latitude increases towards +Y, so the correct tangent is east crossed with the radial vector. Correcting it aligns light, gully steering and horizon selection. On high continents with clouds disabled, a finite difference of height along latitude disagreed with the old slope at all 162,239 sampled land pixels above the noise threshold. It agreed at all of them after the change.

The previous fractal noise divisor stepped when another octave entered the loop, even when that octave contributed almost nothing. The divisor now fades with the numerator, with a floor so the first band still fades out. This also applies to the shared noise used by ice and moons. The [browser checks](../tests/hosting.js) compare slopes to actual height samples and straddle a detail cutoff.

In a fixed 120×96 patch of high continents centred at (0.06, 0.24) planet radii, 200 equal logarithmic steps in pixel footprint simulated projected radii from 300 to 4800 pixels. The largest mean absolute RGB change between adjacent steps fell from 1.88 to 0.15 levels out of 255 after smoothing the divisor. A cloudy patch at (−0.26, 0.09) went from 0.33 to 0.11. With both experiments on, moving the camera zoom to 6000 pixels and back to 400, 1600, 3200 and 4800 reproduced the pixels exactly at fixed time in both patches.

### Cost

Compared the complete solid fragment shader against `4851186` on the same prepared seed 7 continents scene. Chromium, ANGLE Metal, Apple M5 Max, 1200×800 sRGB target, orthographic camera, no stars or compositor. Each GPU timer query enclosed 80 draws after eight warm-ups. Each run alternated six batches per shader, waiting for completion between batches.

- In two runs, high land close-ups at 4000 pixels radius cost an extra 0.02–0.13 ms per draw by median batch time. High cloudy close-ups ranged from unchanged to +0.16 ms. Medium land added about 0.10 ms.
- The whole disc at 370 pixels radius varied by −0.01 to +0.06 ms on high and +0.11 to +0.16 ms on medium. The large spread between batches makes the small differences uncertain. These are isolated draw costs on one desktop GPU. Mobile, Windows and frame pacing under load remain unmeasured.

## Rivers, forests and giant storms

December 12 follow-up against `f209d7c`. Compare seed 7 on high. Turn clouds off for continents and zoom to 12× over a river junction. On the giant, watch the eye at 3.5× with the clock running.

- A uniform rise across filled depressions made parallel staircases. [Seeded resistance](../src/surface/landMaps.ts) breaks those up. Count each river cell where the next five steps all point the same way, including overlapping runs. Continents seed 7 went from 4,964 to 813 such cells, with the longest run down from 33 steps to 12. Counts fell by 69–86% across continents 7 and 12, monsoon 7, steppe 41 and desert 7. None of the five showed crossing diagonals. Total runoff on each matched to the nearest unit.
- Land map version 7 rebuilds the cosmetic cache once. Rivers, valleys and lights along rivers can move. Coastlines and placement data stay fixed. Shading the outside of joined river segments keeps bank highlights out of junctions. Lake interiors get no bank treatment.
- The [forest clearings](../src/surface/shaders.ts) reuse ridge samples. An independent layer of noise looked like camouflage. The [giant storms](../src/surface/gasFlow.ts) bend filaments around eddies before winding them into a spiral. Winding alone looked like concentric rings. Both effects run on medium and high without extra textures or draw calls.

### GPU cost

Chromium on ANGLE Metal, Apple M5 Max, 1920×1280 sRGB target, orthographic camera, seed 7, no sky, moons, solid cloud layer or compositor. Swapped fragment shaders on the same prepared scene to isolate drawing cost from map generation. Each shader ran six batches of 40 draws after eight warm-ups, alternating order.

Median high-quality GPU time per draw rose from 1.08 to 1.16 ms over the eye (1,450 pixel radius) and from 3.03 to 3.18 ms over the river (4,000 pixel radius). At a 600 pixel radius the giant cost about 0.34 ms either way. These timings cover one desktop GPU. Mobile and Windows still need measurements.

## 120 Hz Lab investigation

December 12 follow-up against `c55d255`. At 120 Hz the frame budget is 8.33 ms. The reported 80 fps on M1 corresponds to 12.5 ms, so the complete frame would have to get about a third shorter.

### Where a frame goes

The Lab posts the world, camera and clock to the render frame. A clock tick used to validate and resolve the world, restyle surfaces, compare companions, invalidate any edited land palette and discard temporal history. The frame now compares the cloned world with the last one applied. It still poses the scene, advances weather and updates lighting on every draw. Only the moon camera needs an extra update to locate its target. The text clock changes when the displayed second changes.

With continents seed 7, high, 1200×800 CSS pixels at pixel ratio 2, the steady 4× view used 19 GPU draws. The globe used 22 because a moon also drew in three passes. At 4× the original work was split as follows.

- Two draws at 1080×720 shade the ground and the atmosphere shell. The ground shader combines the field, biome, land or sea, relief, shadows, clouds, night light and air. Depth hides the far shell in this view.
- One 2400×1600 temporal resolve reprojects the previous frame, gathers a 3×3 neighbourhood, sharpens the current image and clamps the history. This part scales with the physical display size.
- Two 540×360 draws mask the planet and extract the limb. Six downsampling draws and five upsampling draws spread that light.
- One native canvas draw combines the result with glow. A full-size planet depth draw then hides stars behind the planet in the last draw.

The ordinary close-up keeps the first three draws and the canvas copy. [The coverage test](../src/sky.ts) checks all four corners in planet space, with a margin for the mesh. It keeps the original path for a visible limb, clip planes intersecting the planet, perspective views and extra bloom emitters. Custom render targets and direct scene rendering keep their original behaviour. Additional draws can still occur for visible companions, weather snapshot faces, gas simulation steps and palette changes.

High-DPI Lab canvases skip final multisampling. Planet detail already comes from an offscreen buffer. With the same valid history, the culling change matched every pixel at 1×, 4× and 8×. Disabling canvas MSAA matched both close-ups too. At 1× it changed star edges outside the disc. Low-DPI screens and raised density experiments keep MSAA.

### Shading experiments

At 1920×1280 with a 4000 pixel radius, disabling gully carving saved about 24% of a high terrain draw. Omitting river lines saved about 13% in another run. Removing close-up rocks and cloud lighting together saved about 8%. These experiments overlap. Combining the cubic height and gradient gathers gave no reliable win.

The [retained shader](../src/surface/landDetail.ts) computes the same eight waves per octave in two groups of four, projects the combined gradient once and replaces double integer modulo with a single longitude wrap on local river reads. It keeps all six high-quality gully octaves. On two paired runs without clouds, the river and upland draws fell by 9–11%. Orbit results varied in both directions. Across six 1200×800 high images at radii from 360 to 8000, including a longitude seam, seven pixels changed by one level out of 255.

### Combined cost and how to repeat

Two runs in Chromium through ANGLE Metal on an Apple M5 Max. Same scene as above, default clouds and stars, simulated 3× clock advancing 0.025 seconds per draw. Each option had seven batches of 30 frames after ten warm-ups with rotating order. Medians of WebGL GPU timer queries for the complete canvas draw, excluding browser presentation and display scheduling, were as follows.

- Globe fell from 2.87–2.93 to 2.48–2.61 ms.
- 4× fell from 4.12–4.16 to 3.10–3.11 ms. The optional 0.8 density multiplier measured 2.31–2.44 ms.
- 8× fell from 3.98–4.04 to 3.01–3.02 ms. The optional multiplier measured 2.22–2.25 ms.

GPU queries in this browser overlapped and could exceed wall time. Use them for relative comparisons only. In the 4× batches the elapsed time per frame including the GPU fence went from 1.65–1.67 to 1.38–1.40 ms. Neither number predicts M1 refresh rate.

Open `/lab/planet-viewer.html?kind=continents&seed=7&quality=high&zoom=4` at a fixed window size. Compare playback and dragging with and without `&p.skyDensity=0.8`. The latter shades 36% fewer source pixels with the same native history, which can soften fast motion. The footer shows median GPU time when available, average FPS, the 95th percentile of animation frame intervals over the last reporting window and draw calls for the last frame. Check for spikes even when the average looks good.
