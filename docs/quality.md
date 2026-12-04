# Choose a quality

Pass `quality: 'low'`, `'medium'` or `'high'` to `createPlanetSystem`. The default is `'medium'`.

- Low: no bloom, river lines, terrain shadows or fine gas streaks.
- Medium: adds those, with more detail and a denser sky.
- High: more detail again, plus gas drift.

Geography and weather are identical on every quality. So is the time spent generating terrain. Quality changes only what the GPU draws.

To change quality, build a new system. See [live changes](editing.md).

## Measure it

Numbers from one machine do not transfer. [Run the measurement page](../examples/quality/index.html?mute=1) on the devices you support. It reports time to ready and frame intervals for each quality. [Source](../examples/quality/main.js).

Your renderer's pixel ratio matters as much as the quality. The example uses 1.
