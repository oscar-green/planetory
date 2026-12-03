# Planetory

Procedural planets, air, weather, moons and rings for three.js. MIT licensed, ESM, with TypeScript declarations. The CPU generator also runs in Node.

![A generated planet](docs/images/planet.png)

## Install

```sh
npm install planetory three
npm install three@0.185.1
```

The second line selects the supported three.js peer version.

## First planet

Use this in a page with a module script. The [getting-started guide](docs/getting-started.md) includes the HTML and Vite configuration.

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

[Guide](docs/index.md) · [Your scene](docs/scene.md) · [Change a world](docs/customize.md) · [Workers](docs/workers.md) · [Node generator](docs/generator.md) · [API](docs/api-planetory.md)
