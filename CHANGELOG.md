# Changelog

What changed for people who use Planetory, newest first. Planetory is in 0.x: until 1.0, any release can change the API or how a world looks.

## 0.2.0

2026-12-15

- **Stars.** The new kind `star` draws a glowing surface of churning plasma with a corona. Pick `solar`, `red`, `white` or `blue`, then adjust `colors.star`, `intensity`, `corona` and `rays` live. Stars add no three.js light to your scene.
- **Auroras.** On solid worlds, set `aurora` from 0 to 1 for moving polar curtains on the night side. Shape them with `auroraSpread`, `auroraWidth` and `auroraMotion`, and tint them with `colors.aurora` and `colors.auroraTop`.
- **River networks.** `riverNetwork(blueprint.drainage.rivers)` follows each river past its junctions to its outlet, with Strahler order and Shreve magnitude for every vertex.
- **Faster surveys.** `samplePlanetPoints(body, directions)` samples many points at once. Blueprints, drainage, terrain shadows and gas maps build faster.
- **Medium and High look sharper.** Medium adds sandbars, sediment plumes and reefs close up, and crisper cloud tops. High adds cloud reflections on open water, better light on cloud crests, sunlit gas bands and finer strands in gas storms.
- City lights follow downtowns, roads and coastal suburbs, and resolve into single lamps up close. Lava fields have cracked crust, branching channels and glowing vents. Ocean shores and tar pools have less regular edges.
- Added a planetary system example: four planets orbiting a star, with touch and mouse controls.

**Upgrading from 0.1.12:** TypeScript code that switches on `Blueprint`, `body` or `PlanetBody` must handle stars too. Use `isStarBody` to narrow. Cached land maps rebuild once, and lava, city lights and coasts look different for the same seed.

## 0.1.12

2026-12-12

- **Gas giant weather now follows the clock.** Storms and bands evolve in 12.5-second steps. Set `initialTime` to the time of your first frame. After a large or backward jump, the last frame stays visible while the weather catches up.
- **High quality builds a sharper image over several frames.** Fine details can soften while you move the camera. Close-ups skip drawing stars and the glow around the planet when the planet fills the canvas.
- Rivers branch across floodplains, shallow water reveals sandbars, and forests blend more gradually into nearby terrain. Clouds look darker on the night side.
- The Lab shows frame timing and draw counts. Choose **Share → Report a problem** to include the world link and rendering details in a GitHub issue.
- Added a Vite starter project and a React Three Fiber example in the scene guide.

**Upgrading from 0.1.11** rebuilds cached land maps once. Rivers, valleys and lights along rivers can move for the same seed. Coastlines and placement data stay fixed.

## 0.1.11

2026-12-10

- **Weather changes over time.** Regions have cloudy and clear spells with fronts along their edges, and cover and storminess swing slowly. Storms are born, wind up, travel and fill in.
- **New field `weatherChange`**, 0 to 2. It sets how much the weather changes. `0` keeps the steady sky of 0.1.10.
- **`cloudCover`, `storms` and `weatherChange` change in place.** `apply` no longer needs a rebuild for them.
- Cyclones have tighter cores and a clear ring around them.
- Coasts no longer sparkle while the planet turns.
- Lighting and shadows blend between weather snapshots instead of popping.
- A blueprint that differs only in weather reuses its surface: about 7 ms instead of 700 ms.

**Looks different from 0.1.10:** the sky of every solid world now changes with the clock. Set `weatherChange: 0` to keep it steady.

## 0.1.10

2026-12-10

The first public release.
