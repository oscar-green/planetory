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

type Program = { isReady?(): boolean; getUniforms?(): unknown }

/**
 * Draw `object` once into a small canvas-like buffer and wait, without blocking, until the GPU has
 * finished. Linking is not the end of a driver's work: it builds the pipeline on a program's first
 * draw (hundreds of milliseconds for the surface on Metal), and the next call that reads from the
 * context waits for that. Compile first: this takes into use only the programs already linked.
 */
export async function drawAhead(renderer: THREE.WebGLRenderer, object: THREE.Object3D, camera: THREE.Camera, cancelled: () => boolean) {
  const gl = renderer.getContext() as WebGL2RenderingContext
  // Three reads a program's uniforms on its first draw. Read them all before any draw is queued.
  for (const program of (renderer.info.programs ?? []) as Program[]) if (program.isReady?.()) program.getUniforms?.()
  // Match the compositor. Without float targets it draws straight to the
  // canvas, so warm the canvas programs on a plain byte buffer.
  const float = renderer.extensions.has('EXT_color_buffer_float')
  const target = new THREE.WebGLRenderTarget(4, 4, {
    type: float ? THREE.HalfFloatType : THREE.UnsignedByteType,
    colorSpace: THREE.SRGBColorSpace,
    depthBuffer: true,
    samples: float ? 4 : 0,
  })
  ;(target as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true
  let sync: WebGLSync | null = null
  try {
    // A host may be drawing its own scene into its own target on this renderer.
    const restore = preserveRenderTarget(renderer)
    try {
      renderer.setRenderTarget(target)
      renderer.render(object, camera)
    } finally {
      restore()
    }
    if (cancelled() || gl.isContextLost()) return
    if (typeof gl.fenceSync === 'function') sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl.flush()
    // The status only changes between tasks. A lost context never signals, so the wait is bounded.
    const end = performance.now() + 10_000
    while (
      sync &&
      !cancelled() &&
      !gl.isContextLost() &&
      performance.now() < end &&
      gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED
    )
      await new Promise(resolve => setTimeout(resolve, 8))
  } finally {
    if (sync && !gl.isContextLost()) gl.deleteSync(sync)
    target.dispose()
  }
}
