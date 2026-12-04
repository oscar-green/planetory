# Put a planet in your scene

`system.scene` holds the planet, its air, moons and ring. Add it to your scene and render as usual. Your objects and the planet share one depth buffer.

[Run this example](../examples/scene/index.html?mute=1). The cube passes in front of the planet.

<!-- example: examples/scene/main.js#L5-L21 -->
```js
// show() creates the renderer, camera and system, and calls system.update every frame.
const host = await show(newWorld('continents', 7))
const { system, renderer, camera } = host

const scene = new THREE.Scene()
scene.background = new THREE.Color('#101219')
scene.add(system.scene)

// Your lights are for your objects. The planet has its own sun.
const light = new THREE.DirectionalLight('#ffffff', 3)
light.position.set(20, 30, 40)
const cube = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), new THREE.MeshStandardMaterial({ color: '#ecaa56' }))
cube.position.set(system.radius * 0.8, 0, system.radius * 1.5)
scene.add(light, new THREE.AmbientLight('#aabbcc', 1), cube)

// One ordinary render: the cube and the planet share a depth buffer.
host.draw = () => renderer.render(scene, camera)
```

## Two ways to draw

- `renderer.render(yourScene, camera)`: the planet among your objects. No stars and no bloom: the sky is yours.
- `system.render(camera)`: the system alone, with stars and bloom. It clears the canvas, so it is not an overlay.

Call `system.update(camera, seconds)` before either.

## Position and size

- Move, turn and scale `system.scene` like any object. Keep the scale the same on every axis.
- `system.radius` is the planet's radius before your scale. Place things relative to it.
- Any camera works, perspective or orthographic, from any distance outside the air.
- Ring radii are multiples of the planet radius. World angles are degrees.

## Light

The planet, its moons and ring are lit by one sun, and by nothing else. The system adds no lights to your scene, and your lights, environment and fog do not reach it.

By default the sun comes from the world: `sunAzimuth` and `sunElevation`, in world space. To light the planet from your own star, pass a direction and keep it up to date:

```js
const sun = new THREE.Vector3()
const system = createPlanetSystem(renderer, world, { sun })

// Each frame, before system.update: from the planet toward your star.
sun.subVectors(star.position, system.scene.position)
```

## Renderer settings

The planet looks the same however your renderer is set up:

- Tone mapping: none or ACES filmic give the authored look. Another curve grades the planet like the rest of your scene.
- Post-processing: in a chain that ends with an output pass, such as `EffectComposer` with `OutputPass`, the planet matches its direct picture closely.
- Depth: logarithmic and reversed depth buffers work.

## Disposal

Stop drawing, then call `system.dispose()`. It frees everything the system created. Do not dispose the system's resources by traversing your scene.
