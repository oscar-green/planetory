# World descriptions

A world is a flat JSON object. `format: "planetory-world"`, `version: 1`, `kind`
and an unsigned 32-bit integer `seed` are required. Every other field is optional;
absence selects the versioned default for that kind, style and seed.

```json
{
  "format": "planetory-world", "version": 1,
  "kind": "islands", "style": "stormy", "seed": 42,
  "seaLevel": 0.6, "cloudCover": 0.3, "moons": 2,
  "rings": [{ "inner": 1.4, "outer": 2.1, "opacity": 0.6, "color": "#c8b89a" }],
  "colors": { "ocean": "#13677e", "clouds": "#fff4e0" }
}
```

Kinds are continents, monsoon, steppe, islands, alien, desert, ice, dark, giant,
ice-giant and hot-giant. `WORLD_KINDS` lists their styles. `NUMBER_FIELDS` and
`COLOR_FIELDS` in [world.ts](../src/world.ts) define applicable fields, units,
ranges, labels and help. These tables are the range authority.

`parseWorld` and `worldFromJson` reject unknown fields, wrong
versions, invalid colours, out-of-range values and fields that do not apply to a
kind. Moons are whole counts; rings have an outer edge beyond the inner edge.
A `WorldError` names the field and the violated rule. Text input is bounded.

Two counts choose how many of the seed's features a world has:

- `plates` (solid kinds, 4 to 32): tectonic plates. Without it the seed picks
  11 to 17 plates, or 18 to 24 for ocean islands. The seed places plates in a
  fixed order, so a count keeps the seed's first plates and adds or drops the
  last ones. Continents are still chosen to cover the land the sea level leaves.
- `stormCount` (gas kinds, 0 to 10): long-lived storms. Without it the seed
  picks 4 to 8. As with plates, a count keeps the seed's storms in order and
  adds or drops from the end.

Setting a count to the seed's own number builds the same planet as leaving it
out; `resolveWorld(world).defaults` reports the seed's numbers. Omitting these fields selects the seeded counts.

`worldToJson` and `worldToParams` normalize field order and lower-case colours,
keeping overrides only. The first style is omitted. Address colours use
`c.<name>=rrggbb`; rings use `inner:outer:opacity:rrggbb` separated by commas.
The lab's camera, clock, quality and feature settings are separate from the world.

Generator definitions are resolved, versioned data rather than editable presets.
Persist the resolved result to retain exact geography across changes to authoring
defaults. Visual quality never changes canonical land/water or region identity.

`worldFromParams` validates known world parameters and ignores unrelated query keys.
