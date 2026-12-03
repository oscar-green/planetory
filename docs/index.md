# Put a planet in your project

Planetory draws a procedural planet with air, weather, moons and rings on your three.js renderer. A small world description selects its kind and seed. You own the camera, clock and application.

![A generated Planetory world](images/planet.png)

## Your first planet

<!-- example: examples/smallest/main.js -->
```js
import * as THREE from 'three'
import { createPlanetSystem, newWorld } from 'planetory'

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.outputColorSpace = THREE.SRGBColorSpace
renderer.toneMapping = THREE.ACESFilmicToneMapping
document.body.append(renderer.domElement)
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000)
const world = newWorld('islands', 42)
const system = createPlanetSystem(renderer, world, { quality: 'medium' })
camera.position.set(0, 0, system.radius * 3.5)
camera.lookAt(0, 0, 0)
function resize() {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
resize()
addEventListener('resize', resize)
await system.ready
renderer.setAnimationLoop(time => {
  system.update(camera, time / 1000)
  system.render(camera)
})
document.querySelector('#status')?.replaceChildren('Ready')
addEventListener(
  'pagehide',
  () => {
    removeEventListener('resize', resize)
    renderer.setAnimationLoop(null)
    void system.dispose()
    renderer.dispose()
  },
  { once: true },
)
```

[Draw your first planet](getting-started.md), then [open the live example](../examples/smallest/index.html?mute=1).

## Build and change

- [Your scene](scene.md): cameras, lights, objects, depth and ownership.
- [Kinds and companions](customize.md): seeds, colours, climate, plates, moons and ringed giants.
- [Live changes](editing.md): apply edits or prepare a replacement without a blank frame.
- [Quality](quality.md): measured preparation and frame costs.
- [Save and load](saving.md): JSON, URLs and validation errors.
- [World format](world-format.md): fields, defaults, limits and versions.
- [Generate in Node](generator.md): canonical data without drawing.
- [Blueprint layers](blueprint.md): data for maps and custom drawings.
- [Bundlers and workers](workers.md): Vite and a working plain esbuild setup.
- [Troubleshooting](troubleshooting.md): blank canvases, workers, colour and slow startup.

## Reference

- [planetory](api-planetory.md): worlds, systems and blueprints.
- [planetory/generator](api-generator.md): CPU-only generation and sampling.
- [planetory/parts](api-parts.md): advanced rendering pieces.

<details>
<summary>Internals</summary>

[Renderer contract](internals/renderer.md), [wizard contract](internals/wizard.md), and [documentation checks](internals/documentation.md).

</details>
