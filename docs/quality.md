---
description: "Choose low, medium or high quality for a Planetory planet, and see which effects each level adds."
---

# Choose a quality

Pass `quality: 'low'`, `'medium'` or `'high'` to `createPlanetSystem`. The default is `'medium'`.

- Low skips bloom, river lines, terrain shadows, fine gas streaks and extra gas detail close up.
- Medium adds those effects, a denser sky and sharper cloud tops. Zoom in to see sandbars in wide rivers, sediment curling out to sea and broken reefs in warm, clear shallows.
- High adds cloud reflections on open water and more precise lighting on cloud crests. Gas giants gain sunlit cloud bands and finer strands in storms. The picture sharpens to full screen resolution over a few frames. The sky costs about twice the GPU time of Medium.

All three settings use the same geography and weather simulation. The planet seed, coasts, river network and storm tracks stay fixed.

Compare [Medium](../lab/planet-viewer.html?kind=continents&seed=7&zoom=3.5&play=0&quality=medium) and [High](../lab/planet-viewer.html?kind=continents&seed=7&zoom=3.5&play=0&quality=high) with the clock paused. Look along the edges of clouds for the change in lighting. Try [a gas giant on High](../lab/planet-viewer.html?kind=giant&seed=7&zoom=3.5&play=0&quality=high) to see how sunlight picks out the folds in the bands.

To change quality, build a new system. See [live changes](editing.md).

## Measure it

Performance varies by device. [Run the measurement page](../examples/quality/index.html) on the devices you support. It reports time to ready and frame intervals for each quality. [Source](../examples/quality/main.js).

Your renderer's pixel ratio matters as much as the quality. The example uses 1.

## Compare close-ups in the Lab

Open [High](../lab/planet-viewer.html?kind=continents&seed=7&quality=high&zoom=4) and [High at 80% density](../lab/planet-viewer.html?kind=continents&seed=7&quality=high&zoom=4&p.skyDensity=0.8) at the same window size. Both show the same continent at 4× zoom. The lighter setting shades 36% fewer source pixels and still builds a full-resolution image over several frames. Check fine rivers while dragging, when the picture can soften.

The Lab footer shows the frame interval that 95% of frames met or beat in the last second. For 120 Hz, look for a **frame p95** near 8.3 ms. The density multiplier belongs to the Lab.
