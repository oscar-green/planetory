# Choose a quality

Pass `quality: 'low'`, `'medium'`, `'high'` or `'max'` to `createPlanetSystem`. The default is `'medium'`.

- Low: no bloom, river lines, terrain shadows, fine gas streaks or extra gas detail close up.
- Medium: adds those, with more detail and a denser sky.
- High: more detail again, and a picture that sharpens to the screen's full resolution over a few frames. The sky costs about twice the GPU time of medium.
- Max draws every pixel of the drawing buffer on every frame. It trades frame rate and GPU memory for detail. Use it for stills, close-ups and visual comparisons.

All four levels use the same geography and weather simulation. The planet seed, coasts, river network and storm tracks stay fixed.

## What Max adds

On solid worlds, Max traces the view and sunlight through clouds. Look for shadows between cloud towers, reflections on open water and city lights illuminating clouds from below. Mountains cast shadows along the sun’s direction. Zoom in to see finer ridges, forest canopy and sandbanks in warm shallows. Auroras use three times as many samples across both the disc and the limb.

Gas giants use a colour map up to 4096 × 2048, finer filaments in the jets and storms, and directional light on the cloud bands.

Compare [High](../lab/planet-viewer.html?kind=continents&seed=7&zoom=1.2&play=0) and [Max](../lab/planet-viewer.html?kind=continents&seed=7&zoom=1.2&play=0&quality=max) with the clock paused. Try [a giant storm](../lab/planet-viewer.html?kind=giant&seed=7&zoom=1.2&play=0&quality=max) or [the night side](../lab/planet-viewer.html?kind=continents&seed=8&style=lit&view=night&aurora=1&zoom=1.2&play=0&quality=max).

The Lab uses a pixel ratio of at least 2 and enables canvas antialiasing on Max. At a pixel ratio of 2, Max shades about five times as many pixels per frame as High before the extra lighting work. The package leaves your renderer’s pixel ratio and antialiasing settings alone.

To change quality, build a new system. See [live changes](editing.md).

## Measure it

Performance varies by device. [Run the measurement page](../examples/quality/index.html) on the devices you support. It reports time to ready and frame intervals for each quality. [Source](../examples/quality/main.js).

Your renderer's pixel ratio matters as much as the quality. The example uses 1.

## Compare close-ups in the Lab

Open [High](../lab/planet-viewer.html?kind=continents&seed=7&quality=high&zoom=4) and [High at 80% density](../lab/planet-viewer.html?kind=continents&seed=7&quality=high&zoom=4&p.skyDensity=0.8) at the same window size. Both show the same continent at 4× zoom. The lighter setting shades 36% fewer source pixels and still builds a full-resolution image over several frames. Check fine rivers while dragging, when the picture can soften.

The Lab footer shows the frame interval that 95% of frames met or beat in the last second. For 120 Hz, look for a **frame p95** near 8.3 ms. The density multiplier belongs to the Lab. Max always renders at the full drawing-buffer resolution.
