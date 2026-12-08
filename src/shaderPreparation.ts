import * as THREE from 'three'

/** Capture the host's currently bound target and its active raster state. */
export function preserveRenderTarget(renderer: THREE.WebGLRenderer) {
  const target = renderer.getRenderTarget()
  const face = renderer.getActiveCubeFace()
  const level = renderer.getActiveMipmapLevel()
  const gl = renderer.getContext()
  // The canvas restores the renderer's settings itself. With a target bound,
  // setViewport/setScissor can override that target's defaults for this binding.
  if (!target)
    return () => {
      if (!gl.isContextLost()) renderer.setRenderTarget(null, face, level)
    }
  const viewport = renderer.getCurrentViewport(new THREE.Vector4())
  const scissor = new THREE.Vector4().fromArray(gl.getParameter(gl.SCISSOR_BOX))
  const scissorTest = gl.isEnabled(gl.SCISSOR_TEST)
  return () => {
    if (gl.isContextLost()) return
    if (viewport.equals(target.viewport) && scissor.equals(target.scissor) && scissorTest === target.scissorTest) {
      renderer.setRenderTarget(target, face, level)
      return
    }
    const defaults = [target.viewport, target.scissor, target.scissorTest] as const
    target.viewport = viewport
    target.scissor = scissor
    target.scissorTest = scissorTest
    try {
      renderer.setRenderTarget(target, face, level)
    } finally {
      ;[target.viewport, target.scissor, target.scissorTest] = defaults
    }
  }
}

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
  const gl = renderer.getContext()
  if (gl.isContextLost()) return Promise.reject(new Error('Shader preparation context lost'))
  const restore = preserveRenderTarget(renderer)
  try {
    renderer.setRenderTarget(target)
    // three.js before 0.158 only compiles synchronously, and takes the lights from the object itself.
    if (typeof renderer.compileAsync !== 'function') {
      renderer.compile(object, camera)
      return Promise.resolve(object)
    }
    const compiled = renderer.compileAsync(object, camera, scene)
    // Three polls the program until it is ready or its material is disposed.
    // A lost context cannot finish compiling. Let the owner release its inputs.
    let lost!: () => void
    const interrupted = new Promise<never>((_, reject) => {
      lost = () => reject(new Error('Shader preparation context lost'))
      renderer.domElement.addEventListener('webglcontextlost', lost, { once: true })
      if (gl.isContextLost()) lost()
    })
    if (!gl.isContextLost()) gl.flush()
    return Promise.race([compiled, interrupted]).finally(() => renderer.domElement.removeEventListener('webglcontextlost', lost))
  } finally {
    restore()
  }
}
