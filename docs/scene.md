# Put a planet in your scene

Use your renderer and camera. `createPlanetSystem` creates a scene containing the planet, atmosphere, companions and its own lights. You can add that scene as a child of your scene, then draw everything with `renderer.render(scene, camera)` for shared depth. The example's cube passes in front of the planet.

[Run this example](../examples/scene/index.html?mute=1). The [shared host](../examples/host.js) creates the renderer, resizes the camera, waits for readiness and cleans up on page exit.

<!-- example: examples/scene/main.js -->
```js
import * as THREE from 'three'
import { newWorld } from 'planetory'
import { show } from '../host.js'

const host = await show(newWorld('continents', 7), { sky: false })
const scene = new THREE.Scene()
// The system retains ownership of its contents, even when its scene is a child.
scene.add(host.system.scene)
scene.background = new THREE.Color('#101219')
const light = new THREE.DirectionalLight('#ffffff', 3)
light.position.set(20, 30, 40)
scene.add(light, new THREE.AmbientLight('#aabbcc', 1))
const cube = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), new THREE.MeshStandardMaterial({ color: '#ecaa56' }))
cube.position.set(host.system.radius * 0.8, 0, host.system.radius * 1.5)
scene.add(cube)
// One ordinary render gives all objects the same depth buffer. No Planetory bloom.
host.draw = () => host.renderer.render(scene, host.camera)
host.beforeDraw = time => {
  cube.rotation.y = time * 0.3
}
addEventListener(
  'pagehide',
  () => {
    scene.remove(host.system.scene)
    cube.geometry.dispose()
    cube.material.dispose()
  },
  { once: true },
)
```

## Draw order and light

Call `system.update(camera, seconds)` before drawing. The high-level surface has its own sun direction and shader lighting; your scene lights illuminate your other objects and can also affect standard-material moons and rings. Use world sunlight fields to change the surface's sun.

The ordinary render above skips Planetory's reduced-resolution compositor and bloom. Calling `system.render(camera)` instead draws the system through that compositor; it clears its destination and is not a transparent overlay. Do not render a host scene first and expect it to survive that call. Drawing another scene after it with a cleared depth buffer creates a foreground overlay, not physically correct occlusion.

## Sizes and ownership

The planet is centred at the origin. `PLANET_RADIUS` is the base scene radius; `system.radius` includes the body's scale. Place cameras and host objects relative to `system.radius`. Generator radii use reference-planet units, not metres or pixels. World ring radii are multiples of planet radius; world tilt and sun angles are degrees; resolved angles are radians; `update` time is seconds.

Keep the system at the origin. `root` supports rotation, but moving or scaling it does not update every shadow/compositor assumption. For arbitrary placement, use [advanced parts](api-parts.md) and supply coherent positions, lights, shadows and preparation yourself.

Stop your render loop before disposal. The system disposes its own surface, companions, stars and compositor, including shared-resource leases. You dispose your objects' geometries/materials/textures, controls and renderer. Removing an object from a scene does not dispose it. Avoid disposing the system's resources by traversing the host scene.

For manual surface ownership, [run the advanced parts example](../examples/parts/index.html?mute=1) and see [the parts reference](api-parts.md).
