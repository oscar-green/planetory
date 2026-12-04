# Save and load worlds

Save the world, not the three.js scene. `worldToJson` validates and normalises it. `worldFromJson` validates text and throws `WorldError` for the first bad field.

[Run this example](../examples/saving/index.html?mute=1). Try a seed of `-1` or the colour `blue`.

<!-- example: examples/saving/main.js#L12-L25 -->
```js
text.value = worldToJson(world)
document.querySelector('#save').onclick = () => {
  text.value = worldToJson(world)
}
document.querySelector('#load').onclick = async () => {
  try {
    const next = worldFromJson(text.value)
    await host.replace(next)
    world = next
    error.textContent = ''
  } catch (problem) {
    error.textContent = problem instanceof WorldError ? problem.message : String(problem)
  }
}
```

Saved worlds hold `format`, `version`, `kind`, `seed` and your overrides only. Defaults are not written out.

## URLs

`worldToParams` returns `URLSearchParams`. `worldFromParams` reads them back and ignores parameters it does not know.

- Colours: `c.ocean=13677e`.
- Rings: `inner:outer:opacity:rrggbb`, separated by commas.
- A missing kind or seed means `continents` and `1`.

Camera, quality and time are yours to save separately.

## Keeping a planet for years

Defaults can change between package versions. To keep exact geography, also save `resolveWorld(world).body`. It is the complete, versioned input of the [generator](generator.md).
