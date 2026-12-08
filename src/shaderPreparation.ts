import * as THREE from 'three'

/**
 * Start asynchronous shader compilation against a render target while the application continues
 * rendering. Three keys canvas and offscreen programs separately. Restore the target immediately:
 * compilation polls asynchronously while the caller keeps rendering.
 *
 * Flush once compilation is queued. Polling KHR_parallel_shader_compile's status does not flush, so
 * in a context that has drawn nothing yet the compile commands can wait client-side for the
 * browser's own idle flush: about a second in Chrome with an antialiased canvas at device pixel ratio 2.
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
    const compiled = renderer.compileAsync(object, camera, scene)
    renderer.getContext().flush()
    return compiled
  } finally {
    renderer.setRenderTarget(previous, face, mip)
  }
}
