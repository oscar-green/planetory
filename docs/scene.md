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


## Own the planet's orientation

Pass a quaternion from planet-local space to `system.scene` space. Mutate the same object before every update; the system copies and normalizes it instead of applying the world's axis and spin. Parent transforms still apply. The actual transform drives the sun, night side, atmosphere, weather lighting and analytic shadows. The time argument still drives weather and moon orbits.

```js
const orientation = new THREE.Quaternion()
const system = createPlanetSystem(renderer, world, { orientation })
// Each frame:
orientation.copy(yourPlanetOrientation)
system.update(camera, seconds)
```

## An independent companion plane

`companionPlane` is the normal to the shared ring and moon-orbit plane, in system space. Supply a finite, nonzero vector; it is normalized on every update. The ring's shadow and the planet's shadow on the ring use this plane too. The system tilts the world's equatorial frame onto the requested normal by the shortest rotation, preserving its orbital phase reference; supplying the default normal leaves moon positions unchanged. Without it, companions use the world's tilted equator, even when you supply `orientation`.

```js
const companionPlane = new THREE.Vector3(0, 1, 0)
const system = createPlanetSystem(renderer, world, { companionPlane })
companionPlane.copy(orbitalNormal) // before system.update
```

## Visibility and the shadow escape hatch

Setting `system.ring.visible = false` or a moon's `visible = false` is supported. The next `update` removes that companion from analytic shadow calculations. Restore `visible = true` to restore drawing and shadows. `apply` can rebuild companions, so reacquire them from the system after companion edits.

```js
if (system.ring) system.ring.visible = false
for (const moon of system.moons) moon.visible = false
system.update(camera, seconds)
```

For drivers that cannot compile the analytic patches, build with `{ shadows: false }`. The planet omits analytic companion shadows; moons and rings use unpatched `MeshStandardMaterial`. This also removes the moon surface patch and the companions' private sunlight: light those stock materials with your host's lights. Planet terrain/cloud shading and the planet's own procedural material remain. The default is `true` and retains the existing private sun and shadows.

```js
const system = createPlanetSystem(renderer, world, { shadows: false })
hostScene.add(system.scene, new THREE.AmbientLight(0xffffff, 1))
await system.ready
```

## Select emitters for your bloom pass

`CELESTIAL_EMITTER_LAYER` is the supported layer index for glow sources (currently atmosphere limbs). These objects also keep layer 0 for ordinary drawing. It identifies intended bloom contributors, not every bright or night-lit pixel. Use it to classify meshes for selective bloom:

```js
import { CELESTIAL_EMITTER_LAYER } from 'planetory'
system.scene.traverse(object => {
  if (object.layers.isEnabled(CELESTIAL_EMITTER_LAYER)) bloomSelection.add(object)
})
```

`system.planet` and `system.moons` are the opaque bodies to mask bloom. Enabling extra layers on these objects is supported; call `layers.enable(yourLayer)` to preserve their existing layers. Planetory reserves layers 3 and 4 for its own bloom. Reapply your layer to new moons after companion edits. The emitter marker is the same mechanism used by `system.render`.

```js
system.planet.layers.enable(hostOccluderLayer)
for (const moon of system.moons) moon.layers.enable(hostOccluderLayer)
// Keep layer 0 and Planetory's own layers enabled.
```

Keep these objects and your opaque host objects as black/depth occluders in that pass, so glow cannot shine through them. Use `options.sun` (or `system.resolved.sunDirection`) and `system.radius` when your compositor needs the sunlight direction and unscaled planet radius. No mesh names or shader uniforms are part of this contract. A camera restricted to the emitter layer alone cannot supply that occlusion. Restore any replaced materials and camera layer mask before the ordinary draw. Your bloom pass owns its render targets, composition and output conversion. `system.render` remains a standalone draw that clears its destination.

## Prepare for the host's clock

Set `initialTime` to the clock time, in seconds, when the planet will first be shown. It accepts finite numbers, including negative times, and defaults to zero. `ready` prepares solid weather for that time in the usual yielded steps, using your configured `requestFrame` scheduler. Choose the expected arrival time, not the time when construction starts.

```js
const system = createPlanetSystem(renderer, world, { initialTime: arrivalSeconds })
await system.ready
system.update(camera, arrivalSeconds)
renderer.render(system.scene, camera)
```

You can prepare off-scene and warm your host output during loading. For those warm-up draws, call `update` with the arrival time too; drawing a different, distant time can replace the prepared weather. `initialTime` does not replace your clock or change spin, moon orbits, or subsequent `update` calls. `preloadPlanet` needs no time: its CPU field, air and land data are independent of the animation clock.

### Simulation work per draw

For solid worlds, `ready` prepares the two visible weather snapshots and the next snapshot. A first draw at `initialTime` or shortly after it (up to one second later) needs no weather catch-up. In continuous forward playback, each draw renders **at most one additional weather cube face**, sometimes none; finishing a cube also updates its mipmaps. Keep a regular cadence with at least six draws per ten seconds of clock advancement so the lookahead finishes before it is needed. This is a bound on simulation passes, not GPU milliseconds or total scene draw calls.

A large clock jump, a long pause without drawing, sparse rendering, or a lost/replaced renderer context can exhaust or invalidate that lookahead. The next draw then completes missing visible snapshots synchronously, preserving the existing behaviour. An old `ready` promise does not certify readiness after those events. Prepare for the expected first-visible time and resume drawing near it; if the arrival time changes substantially, construct a replacement with the new `initialTime`.

Gas giants have no clock-dependent snapshot bake. Their initial advection bake is independent of clock time; after `ready`, animation updates shader uniforms and adds **no simulation render passes**, even on clock jumps. Unsupported floating-point targets use the canonical shader fallback. Context restoration can require a new gas bake.

A host can compare arrival and ordinary frames through three.js's public `renderer.info`: temporarily set `info.autoReset = false`, call `info.reset()` before each complete frame, and read `info.render.calls` afterwards. Include nested simulation draws, keep the same scene/camera/output, and compare against several ordinary frames so the sample includes a lookahead face. Restore `autoReset` afterwards. Texture uploads and output-program compilation are separate costs; warm those as described below.

## What ready prepares, and how to warm your output

`system.ready` installs and uploads worker surface textures and prepares weather/gas simulation states for `initialTime`. Preparation starts while the worker is running. It compiles the surface, air, moon, ring and optional star programs for canvas output, draws the system scene once into a small canvas-like buffer, and waits asynchronously for that GPU work. Simulation programs use their internal offscreen targets (or the supported fallback). Context loss during preparation waits for restoration and repeats interrupted work. Standalone stars/bloom and custom host output passes may still need warming.

After `ready`, attach the system to your final scene, set camera and renderer options, and call `update` at the arrival time. For additional host textures, you can traverse that scene to call `renderer.initTexture(texture)` on material texture properties and shader uniform texture values. Skip render-target textures, which their rendering passes own. This moves remaining upload cost into loading; yield between uploads using your frame scheduler when needed.

Compile with the destination bound, using your real camera and scene. three.js keys canvas and offscreen output programs separately. Restore the target immediately so asynchronous compilation does not disturb ongoing frames:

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

Compilation does not upload geometry or run `onBeforeRender` hooks. During loading, render one full host frame into the actual target (before presenting it), including your post-processing passes; that exercises those remaining paths. A scratch target must have the same output colour space, format/type and depth configuration as the real target. Repeat warming when changing materials, lights, renderer settings or output configuration. This reduces first-frame work; no API can guarantee driver scheduling or all future frames are hitch-free. Traversal and three.js's existing methods suffice, so Planetory adds no target-warming API.
