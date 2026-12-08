import * as THREE from 'three'
import { vi } from 'vitest'

/** No GPU: keep the target state used by real preparation and allow recording its draws. */
export function testRenderer(float = false) {
  let target: THREE.WebGLRenderTarget | null = null,
    face = 0,
    mip = 0
  const gl = {
    isContextLost: () => false,
    flush: vi.fn(),
    getParameter: () => (target?.scissor ?? new THREE.Vector4()).toArray(),
    isEnabled: () => target?.scissorTest ?? false,
  }
  return {
    autoClear: true,
    extensions: { has: () => float },
    capabilities: { getMaxAnisotropy: () => 1 },
    domElement: new EventTarget(),
    info: { programs: [] },
    getContext: () => gl,
    getPixelRatio: () => 1,
    getRenderTarget: () => target,
    getActiveCubeFace: () => face,
    getActiveMipmapLevel: () => mip,
    getCurrentViewport: (value: THREE.Vector4) => value.copy(target?.viewport ?? new THREE.Vector4()),
    setRenderTarget: (value: THREE.WebGLRenderTarget | null, f = 0, m = 0) => {
      target = value
      face = f
      mip = m
    },
    compileAsync: vi.fn(async () => {}),
    initTexture: vi.fn(),
    render: vi.fn(),
  } as unknown as THREE.WebGLRenderer
}
