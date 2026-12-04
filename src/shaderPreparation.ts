import * as THREE from 'three'

/**
 * Add the supplied visible-scene light layout to a staging scene for shader preparation. Three
 * includes scene light counts in program keys even for unlit shaders. Use flight's exact visible
 * light layout for every staging draw.
 */
export function addPreparationLights(source: THREE.Scene, staging: THREE.Scene) {
  source.traverseVisible(object => {
    if (!(object instanceof THREE.Light)) return
    const light = object.clone(false)
    object.getWorldPosition(light.position)
    staging.add(light)
  })
}

/**
 * Start asynchronous shader compilation against a render target while the application continues
 * rendering. Three keys canvas and offscreen programs separately. Restore the target immediately:
 * compilation polls asynchronously while flight keeps rendering.
 */
export function compileForTarget(
  renderer: THREE.WebGLRenderer,
  target: THREE.WebGLRenderTarget | null,
  object: THREE.Object3D,
  camera: THREE.Camera,
  scene?: THREE.Scene,
) {
  const previous = renderer.getRenderTarget()
  const face = renderer.getActiveCubeFace()
  const mip = renderer.getActiveMipmapLevel()
  try {
    renderer.setRenderTarget(target)
    // three.js before 0.158 only compiles synchronously, and takes the lights from the object itself.
    if (typeof renderer.compileAsync !== 'function') {
      renderer.compile(object, camera)
      return Promise.resolve(object)
    }
    return renderer.compileAsync(object, camera, scene)
  } finally {
    renderer.setRenderTarget(previous, face, mip)
  }
}

/** Exercise actual programs/vertex uploads during transit without revealing the
 * prepared scene. Scissoring also covers the canvas's distinct output variant.
 */
export function drawPreparedScene(
  renderer: THREE.WebGLRenderer,
  target: THREE.WebGLRenderTarget | null,
  scene: THREE.Scene,
  camera: THREE.Camera,
) {
  const previous = renderer.getRenderTarget(),
    face = renderer.getActiveCubeFace(),
    mip = renderer.getActiveMipmapLevel()
  const autoClear = renderer.autoClear,
    viewport = renderer.getViewport(new THREE.Vector4())
  const scissor = renderer.getScissor(new THREE.Vector4()),
    scissorTest = renderer.getScissorTest()
  try {
    renderer.setRenderTarget(target)
    renderer.autoClear = false
    renderer.setScissor(0, 0, 1, 1)
    renderer.setScissorTest(true)
    renderer.clearDepth()
    renderer.render(scene, camera)
  } finally {
    renderer.autoClear = autoClear
    renderer.setViewport(viewport)
    renderer.setScissor(scissor)
    renderer.setScissorTest(scissorTest)
    renderer.setRenderTarget(previous, face, mip)
  }
}
