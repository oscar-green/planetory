# Put a planet in your scene

`createPlanetSystem` builds its own scene: planet, air, moons, rings and a sun light. Add `system.scene` to yours and render as usual. Your objects and the planet then share one depth buffer.

[Run this example](../examples/scene/index.html?mute=1). The cube passes in front of the planet.

<!-- example: examples/scene/main.js#L5-L20 -->
```js
// show() creates the renderer, camera and system, and calls system.update every frame.
const host = await show(newWorld('continents', 7), { sky: false })
const { system, renderer, camera } = host

const scene = new THREE.Scene()
scene.background = new THREE.Color('#101219')
scene.add(system.scene)

const light = new THREE.DirectionalLight('#ffffff', 3)
light.position.set(20, 30, 40)
const cube = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), new THREE.MeshStandardMaterial({ color: '#ecaa56' }))
cube.position.set(system.radius * 0.8, 0, system.radius * 1.5)
scene.add(light, new THREE.AmbientLight('#aabbcc', 1), cube)

// One ordinary render: the cube and the planet share a depth buffer.
host.draw = () => renderer.render(scene, camera)
```

## Two ways to draw

- `renderer.render(yourScene, camera)`: the planet among your objects. No star sky compositing, no bloom.
- `system.render(camera)`: the system alone, with reduced-resolution sky and bloom. It clears the canvas, so it is not an overlay.

Call `system.update(camera, seconds)` before either.

## Position and size

- The planet starts at the origin. Move it with `system.scene.position`.
- `system.radius` is the visible radius in scene units. Place things relative to it.
- `system.root` can rotate. Scaling is not supported: it breaks shadows.
- Ring radii are multiples of the planet radius. World angles are degrees.

## Light

The surface is lit by the world's own sun: set `sunAzimuth` and `sunElevation` on the world. Your scene lights do not reach the surface. They do light the moons and rings.

## Disposal

Stop drawing, then call `system.dispose()`. It frees everything the system created. You dispose your own objects and the renderer. Do not dispose the system's resources by traversing your scene.
