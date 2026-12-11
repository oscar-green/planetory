import type * as THREE from 'three'

/**
 * How large a drawn pixel is in the pixels it ends up as: 1 normally, below 1
 * while the sky draws jittered samples that build up a sharper picture. The
 * surface and air shaders scale their derivatives (and with them every
 * detail fade, filter width and texture level) by it, so their samples are
 * filtered for the final pixel, not the reduced one.
 */
export const footprint: THREE.IUniform<number> = { value: 1 }

/** Put first in a fragment shader whose uniforms include `uFootprint: footprint`. */
export const FOOTPRINT_GLSL = /* glsl */ `
uniform float uFootprint;
#define dFdx(x) (dFdx(x)*uFootprint)
#define dFdy(x) (dFdy(x)*uFootprint)
#define fwidth(x) (fwidth(x)*uFootprint)
#define texture(s,p) texture(s,p,log2(uFootprint))
`
