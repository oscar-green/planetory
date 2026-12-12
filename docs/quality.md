# Choose a quality

Pass `quality: 'low'`, `'medium'` or `'high'` to `createPlanetSystem`. The default is `'medium'`.

- Low: no bloom, river lines, terrain shadows, fine gas streaks or extra gas detail close up.
- Medium: adds those, with more detail and a denser sky.
- High: more detail again, and a picture that sharpens to the screen's full resolution over a few frames. The sky costs about twice the GPU time of medium.

Geography and weather are identical on every quality. So is the time spent generating terrain. Quality changes only what the GPU draws.

To change quality, build a new system. See [live changes](editing.md).

## Measure it

Performance varies by device. [Run the measurement page](../examples/quality/index.html) on the devices you support. It reports time to ready and frame intervals for each quality. [Source](../examples/quality/main.js).

Your renderer's pixel ratio matters as much as the quality. The example uses 1.

## Compare close-ups in the Lab

Open [High](../lab/planet-viewer.html?kind=continents&seed=7&quality=high&zoom=4) and [High at 80% density](../lab/planet-viewer.html?kind=continents&seed=7&quality=high&zoom=4&p.skyDensity=0.8) at the same window size. Both show the same continent at 4× zoom. The lighter setting shades 36% fewer source pixels and still builds a full-resolution image over several frames. Check fine rivers while dragging, when the picture can soften.

The Lab footer shows the frame interval that 95% of frames met or beat in the last second. For 120 Hz, look for a **frame p95** near 8.3 ms. The density multiplier belongs to the Lab. The package still offers three quality levels.
