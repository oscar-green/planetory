# Draw your first planet

You need Node.js supported by Vite and a browser with WebGL2. Create an empty project:

```sh
mkdir my-planet
cd my-planet
npm init -y
npm install planetory three
npm install --save-dev vite
```

The tested three.js releases are **0.185.1** and **0.187.0**. The peer dependency accepts those exact releases.

Save this as `vite.config.mjs`. It keeps worker URLs intact during development and uses one copy of three.js.

<!-- example: examples/vite.config.js -->
```js
import { defineConfig } from 'vite'
export default defineConfig({
  optimizeDeps: { exclude: ['planetory'] },
  resolve: { dedupe: ['three'] },
})
```

Save this as `index.html`:

<!-- example: examples/smallest/standalone.html -->
```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>My planet</title>
    <style>
      html,body{margin:0;background:#121213}canvas{display:block}
    </style>
  </head>
  <body>
    <script type="module" src="./main.js"></script>
  </body>
</html>
```

Save this as `main.js`:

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

Run `npx vite --host 127.0.0.1` and open its printed address with `?mute=1`. The first picture waits for generation and shader preparation. [Try the example](../examples/smallest/index.html?mute=1).

Next: [put it in your scene](scene.md) or [change its appearance](customize.md).
