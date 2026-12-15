# Put a planet in your scene

`system.scene` holds the planet, its air, moons and ring. Add it to your scene and render as usual. Your objects and the planet share one depth buffer.

[Run this example](../examples/scene/index.html). The cube passes in front of the planet.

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

- `renderer.render(yourScene, camera)`: the planet among your objects, without the background sky or bloom. Your scene provides the background.
- `system.render(camera)`: the system alone, with stars and bloom. It clears the canvas, so it is not an overlay.

Call `system.update(camera, seconds)` before either.

## Position and size

- Move, turn and scale `system.scene` like any object. Keep the scale the same on every axis.
- `system.radius` is the planet's radius before your scale. Position objects relative to it.
- Any camera works, perspective or orthographic, from any distance outside the air.
- Ring radii are multiples of the planet radius. World angles are degrees.

## Light

A world with `kind: 'star'` emits its own colour, even with `sky: false`. Its corona draws in your scene on every quality. To light another Planetory world, point its `sun` vector toward the star and set its `colors.sun` to the desired tint. Add your own three.js light for other meshes.

The planet, its moons and ring are lit by one sun, and by nothing else. The system adds no lights to your scene, and your lights, environment and fog do not reach it.

By default the sun comes from the world: `sunAzimuth` and `sunElevation`, in world space. To light the planet from your own star, pass a direction and keep it up to date:

```js
const sun = new THREE.Vector3()
const system = createPlanetSystem(renderer, world, { sun })

// Each frame, before system.update: from the planet toward your star.
sun.subVectors(star.position, system.scene.position)
```

## Planetary system

[Explore four orbiting planets](../examples/system/index.html) or [read the source](../examples/system/main.js). Select a planet to follow it. **Reset view** brings the whole system back into frame.

- On a touchscreen, drag with one finger to rotate, drag with two to pan, and pinch to zoom.
- With a mouse, drag to rotate, right-drag to pan, and scroll to zoom.

**Quality** cycles through [Low, Medium and High](quality.md). The example starts at High. It also caps the renderer's pixel ratio at 1, 1.5 and 2 respectively to limit the cost on high-density screens.

Each body starts as a translucent sphere with a moving highlight around its rim. The [example source](../examples/system/main.js) defines the shared sphere geometry and `ghostMaterial`. The group carries the orbit, so the finished planet replaces its sphere in place.

Each planet spins around its own axis while it orbits the [solar star](customize.md#stars). The group sets the tilt in degrees. The `orientation` quaternion spins the surface, and `companionPlane` keeps the rings on the equator. Both `day` and `year` are in seconds. A full turn takes 20 to 36 seconds in this example.

<!-- example: examples/system/main.js#L87-L112 -->
```js
function body(name, world, radius, color) {
  const group = new THREE.Group()
  const ghost = new THREE.Mesh(sphere, ghostMaterial(color))
  ghost.scale.setScalar(radius)
  group.add(ghost)
  scene.add(group)
  return { name, world, radius, group, position: group.position, ghost }
}

const star = body('Sun', { kind: 'star', style: 'solar', seed: 7 }, 3.25, '#ffd28a')

const up = new THREE.Vector3(0, 1, 0)
function planet(name, world, radius, color, { orbit, phase, year, day, tilt }) {
  const planetBody = body(name, world, radius, color)
  // Tilt the whole group once. Spin the surface around its local vertical.
  planetBody.group.rotation.z = THREE.MathUtils.degToRad(tilt)
  const orientation = new THREE.Quaternion()
  const sun = new THREE.Vector3()
  function move(seconds) {
    const angle = phase + (seconds * 2 * Math.PI) / year
    planetBody.position.set(orbit * Math.cos(angle), 0, orbit * Math.sin(angle))
    orientation.setFromAxisAngle(up, (seconds * 2 * Math.PI) / day)
    sun.subVectors(star.position, planetBody.position)
  }
  return { ...planetBody, orbit, sun, orientation, move }
}
```

The first load prepares all five bodies in parallel. Each one replaces its sphere as soon as it is ready. Changing quality rebuilds one body at a time, keeping the previous version visible until its replacement is ready.

<!-- example: examples/system/main.js#L215-L239 -->
```js
async function loadBody(body, quality) {
  const system = createPlanetSystem(renderer, body.world, {
    quality,
    sky: false,
    sun: body.sun,
    orientation: body.orientation,
    companionPlane: up,
    initialTime: seconds,
  })
  body.pending = system
  try {
    await system.ready
    if (closed) return
    system.scene.scale.setScalar(body.radius / system.radius)
    body.group.clear().add(system.scene)
    if (body.system) void body.system.dispose()
    else body.ghost.material.dispose()
    body.system = system
  } catch (error) {
    void system.dispose()
    throw error
  } finally {
    body.pending = undefined
  }
}
```

Each frame, call `move(seconds)` for the planets and `update(camera, seconds)` for every ready system. Draw the scene once with `renderer.render(scene, camera)`.

## Renderer settings

The planet looks the same however your renderer is set up:

- Tone mapping: none or ACES filmic give the authored look. Another curve grades the planet like the rest of your scene.
- Post-processing: in a chain that ends with an output pass, such as `EffectComposer` with `OutputPass`, the planet matches its direct picture closely.
- Depth: logarithmic and reversed depth buffers work.

## Disposal

Stop drawing, then call `system.dispose()`. It frees everything the system created. Do not dispose the system's resources by traversing your scene.

## Your own orientation

Pass a quaternion and keep it. The system reads it on every update, in place of the world's axis and spin. It turns the planet inside `system.scene`, so parent transforms still apply. Light, weather and shadows follow it. The clock still drives weather and moon orbits.

```js
const orientation = new THREE.Quaternion()
const system = createPlanetSystem(renderer, world, { orientation })
// Each frame:
orientation.copy(yourPlanetOrientation)
system.update(camera, seconds)
```

## Your own ring and orbit plane

`companionPlane` is the normal of the plane that the ring and the moon orbits share, in `system.scene` space. Pass a nonzero vector and keep it. The system reads it on every update, and shadows follow it. Moons keep their place along their orbits.

Without it, the ring and moons follow the world's tilted equator, even when you pass `orientation`.

```js
const companionPlane = new THREE.Vector3(0, 1, 0)
const system = createPlanetSystem(renderer, world, { companionPlane })
companionPlane.copy(orbitalNormal) // before system.update
```

## Hide moons and rings

Set `visible = false` on `system.ring` or on a moon. The next `update` drops its shadows too. `apply` can rebuild moons and rings, so read them from the system again after an edit.

```js
if (system.ring) system.ring.visible = false
for (const moon of system.moons) moon.visible = false
system.update(camera, seconds)
```

## Without shadow shaders

Moons and rings draw with patched standard materials. If a driver cannot compile them, build with `{ shadows: false }`:

- Ring and moon shadows are off.
- Moons and rings use plain `MeshStandardMaterial`, without Planetory's sun or moon surface detail. Light them with your own lights.
- The planet itself is unchanged.

```js
const system = createPlanetSystem(renderer, world, { shadows: false })
hostScene.add(system.scene, new THREE.AmbientLight(0xffffff, 1))
await system.ready
```

## Your own bloom

`CELESTIAL_EMITTER_LAYER` marks the objects that should glow. These include the atmosphere at the limb, stellar surfaces and coronas. They stay on layer 0 too, so they draw as usual.

```js
import { CELESTIAL_EMITTER_LAYER } from 'planetory'
system.scene.traverse(object => {
  if (object.layers.isEnabled(CELESTIAL_EMITTER_LAYER)) bloomSelection.add(object)
})
```

- Mask the glow with `system.planet`, `system.moons` and your own opaque objects, drawn black with depth. Otherwise it shines through them. A camera that sees only the emitter layer cannot do this.
- You may enable your own layers on the planet and moons. Use `layers.enable`, which keeps the layers they have. Planetory reserves layers 3 and 4. Enable your layer again on new moons after an edit.
- `options.sun` or `system.resolved.sunDirection` gives the light direction. `system.radius` gives the unscaled radius. Mesh names and shader uniforms are not part of the API.
- Your pass owns its render targets, composition and output conversion. Restore replaced materials and the camera's layers before the ordinary draw.

```js
system.planet.layers.enable(hostOccluderLayer)
for (const moon of system.moons) moon.layers.enable(hostOccluderLayer)
```

## Preview sunrise and seasons in the Lab

[Open a planet with surface tracking on](../lab/planet-viewer.html?kind=continents&seed=1&follow=1&orbit=1&play=0). Drag the place you want to watch to the centre. Open **Sun and seasons** beside the speed slider, choose **Sunrise** or **Sunset**, then press **Play**. Both shortcuts turn on **Follow surface** so the same place stays in view.

**Orbit the sun** moves the light around the planet once per year. **Axis tilt** controls how far the light shifts between hemispheres. Near a pole, the sun can stay above or below the horizon all day.

With either switch on, **Day length** sets the mean solar day in clock seconds and overrides **Spin speed** in the preview. **Year length** counts those days. At 3× speed the defaults give a 20-second day and a four-minute year. Pause and copy the link to share the exact view. Exporting the world keeps its original spin and light settings.

## Start at a clock time

`initialTime` is the clock time, in seconds, of the first frame you will show. It defaults to 0 and may be negative. `ready` prepares weather for that time. Pick the time the planet appears, not the time you start building it.

```js
const system = createPlanetSystem(renderer, world, { initialTime: arrivalSeconds })
await system.ready
system.update(camera, arrivalSeconds)
renderer.render(system.scene, camera)
```

- Use the same time in warm-up draws. A distant time replaces the prepared weather.
- `initialTime` does not set your clock. Spin, moon orbits and later `update` calls are unchanged.
- `preloadPlanet` needs no time. Its data does not depend on the clock.

### Work per frame

Solid worlds:

- `ready` prepares the two weather snapshots on screen and the next one. A first draw within one second of `initialTime` needs no catch-up.
- After that, each draw renders at most one more weather cube face. Draw at least six times per ten seconds of clock time to stay ahead.
- A large clock jump, a long pause, sparse drawing or a lost context uses up that lead. The next draw then finishes the missing snapshots in one frame, which can cause a stutter.
- If the arrival time changes significantly, build a new system with the new `initialTime`.

Gas giants:

- Their weather follows the clock in steps of 12.5 seconds. `ready` prepares the weather for `initialTime`.
- After that, a draw that crosses a step adds two passes, and a third every 400 seconds. A draw up to three steps late catches up in that one frame.
- A larger clock jump, or a jump backwards, keeps the last picture still while the weather is rebuilt over several frames.
- A restored context can need a new bake. Devices without float render targets draw a simpler fallback.

To measure, read three.js's `renderer.info.render.calls` per frame: set `info.autoReset = false`, call `info.reset()` before each frame and read the count after it. Compare several frames, since only some render a weather face.

## Warm your own output

`ready` covers the planet. Its textures are uploaded, its weather is prepared, and its shaders are compiled and drawn once for canvas output. If the context is lost meanwhile, `ready` waits and repeats the work.

`ready` does not cover your scene, your post-processing or a render target of your own. three.js compiles separate programs for canvas and offscreen output, so compile with your real scene, camera and target:

```js
await system.ready
system.update(camera, seconds)
const previous = renderer.getRenderTarget()
const face = renderer.getActiveCubeFace()
const mip = renderer.getActiveMipmapLevel()
let compiled
try {
  renderer.setRenderTarget(hostTarget) // null for canvas
  compiled = renderer.compileAsync
    ? renderer.compileAsync(hostScene, camera)
    : renderer.compile(hostScene, camera) // older supported three.js
} finally {
  renderer.setRenderTarget(previous, face, mip)
}
await compiled
```

Then, before you show anything:

- Render one full frame to the real target, post-processing included. That uploads geometry and runs `onBeforeRender` hooks, which compiling does not. A stand-in target needs the same colour space, format, type and depth setup.
- Call `renderer.initTexture(texture)` for other textures of your own. Skip render-target textures.
- Warm again when you change materials, lights, renderer settings or output.

This reduces first-frame work. It cannot guarantee a smooth first frame on every driver.

## React Three Fiber

Create the system in an effect and add `system.scene` as a primitive. Checked with React 19 and React Three Fiber 9.

```jsx
import { useEffect, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { createPlanetSystem } from 'planetory'

export function Planet({ world }) {
  const renderer = useThree(state => state.gl)
  const [system, setSystem] = useState(null)
  useEffect(() => {
    const next = createPlanetSystem(renderer, world)
    // `ready` rejects when the effect is cleaned up first.
    next.ready.then(() => setSystem(next)).catch(() => {})
    return () => {
      setSystem(null)
      void next.dispose()
    }
  }, [renderer, world])
  useFrame(({ camera, clock }) => system?.update(camera, clock.elapsedTime))
  // A planet of radius 1 at the origin.
  return system ? <primitive object={system.scene} scale={1 / system.radius} /> : null
}
```

- Keep `world` the same object between renders, with a constant or `useMemo`. A new object builds a new planet.
- Put `<Planet world={world} />` inside your `<Canvas>`, beside your own meshes. They share one depth buffer.
- To change a planet in place, call `system.apply` as in [live changes](editing.md) instead of passing a new world.

