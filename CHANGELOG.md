# Changelog

What changed for people who use Planetory, newest first. Planetory is in 0.x: until 1.0, any release can change the API or how a world looks.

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
