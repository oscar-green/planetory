# Rendering review, December 2026

A review of every rendering algorithm on 2026-12-11, followed by six experiments, each in its own branch.
This file records what was found, what went in, what was left out and why, so the experiment branches can be deleted.
How the renderer works today is in [renderer.md](renderer.md).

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
