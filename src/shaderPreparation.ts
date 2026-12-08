import * as THREE from 'three'

/**
 * Start asynchronous shader compilation against a render target while the application continues
 * rendering. Three keys canvas and offscreen programs separately. Restore the target immediately:
 * compilation polls asynchronously while the caller keeps rendering.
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
  // Canvas output and canvas programs, as for the glow's sky buffers.
  const target = new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType,
    colorSpace: THREE.SRGBColorSpace,
    depthBuffer: true,
    samples: 4,
  })
  ;(target as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true
  const previous = renderer.getRenderTarget()
  const face = renderer.getActiveCubeFace()
  const mip = renderer.getActiveMipmapLevel()
  try {
    renderer.setRenderTarget(target)
    renderer.render(object, camera)
  } finally {
    renderer.setRenderTarget(previous, face, mip)
  }
  const sync = typeof gl.fenceSync === 'function' ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null
  gl.flush()
  try {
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
    if (sync) gl.deleteSync(sync)
    target.dispose()
  }
}
