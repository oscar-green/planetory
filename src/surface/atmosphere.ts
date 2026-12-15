import * as THREE from 'three'
import { footprint, FOOTPRINT_GLSL } from './footprint.js'
import { CELESTIAL_EMITTER_LAYER } from '../layers.js'
import { acquireLimbShellGeometry } from './geometry.js'
import type { PlanetAir } from './airTables.js'
import { limbAurora, limbAuroraComposite } from './aurora.js'
import { planetAirOutput, planetOutput } from './output.js'

export type { PlanetAir }

function linear(hex: string) {
  const colour = new THREE.Color(hex)
  return [colour.r, colour.g, colour.b] as const
}

/** Gas giants wear a deep, high haze in their own lightest band colour. */
export function gasAir(palette: readonly string[]): PlanetAir {
  const [r, g, b] = linear(palette[2]),
    peak = Math.max(r, g, b, 1e-4)
  return Object.freeze({
    scatter: [r / peak, g / peak, b / peak] as const,
    twilight: [1, 0.55, 0.32] as const,
    density: 1.4,
    height: 0.035,
    aerosol: 'earth' as const,
  })
}

/** The limb ring reaches far enough for the exponential glow to vanish smoothly. */
export const atmosphereShellScale = (air: PlanetAir) => 1 + air.height * 10

export function atmosphereUniforms(air: PlanetAir) {
  return {
    uAirScatter: { value: new THREE.Vector3(...air.scatter) },
    uAirTwilight: { value: new THREE.Vector3(...air.twilight) },
    uAirDensity: { value: air.density },
    uAirHeight: { value: air.height },
    uShellScale: { value: atmosphereShellScale(air) },
  }
}

/** Writes `air` into uniforms made by `atmosphereUniforms`, which the surface and its limb share. */
export function updateAtmosphere(uniforms: ReturnType<typeof atmosphereUniforms>, air: PlanetAir) {
  uniforms.uAirScatter.value.set(...air.scatter)
  uniforms.uAirTwilight.value.set(...air.twilight)
  uniforms.uAirDensity.value = air.density
  uniforms.uAirHeight.value = air.height
  uniforms.uShellScale.value = atmosphereShellScale(air)
}

/*
 * In planet radii, a view ray's closest approach to the centre fixes its
 * optical depth analytically: an exponential profile for rays that miss the
 * planet, and a Chapman-style grazing column for rays that end on the surface.
 * There is no ray march, lookup texture or hard shell edge. Every fragment
 * takes its own ray to the camera, so the air is right for perspective and
 * orthographic cameras at any distance outside it.
 */
const airDepth = /* glsl */ `
uniform vec3 uAirScatter, uAirTwilight;
uniform float uAirDensity, uAirHeight;
/** Long, reddened light paths in a narrow band at the terminator. */
vec3 airTint(float sunDot, float strength) {
  return mix(vec3(1.0),uAirTwilight,strength*exp(-pow((sunDot-0.02)/0.08,2.0)));
}
/** Scattering phase for a sun/view pair: broad Rayleigh plus a forward lobe (g 0.72) for backlit halos. */
float airPhase(float cosTheta) {
  return 0.75*(1.0+cosTheta*cosTheta)+0.06*0.4816/pow(1.5184-1.44*cosTheta,1.5);
}
/** Scattered display-space light and extinction for a column in limb units. */
vec4 airScatter(float tau, float sunDot, float reach, float warmth, float phase) {
  vec3 light=(1.0-exp(-tau*uAirDensity*uAirScatter*2.4))*airTint(sunDot,warmth)*smoothstep(-reach,0.2,sunDot)*phase;
  return vec4(light,1.0-exp(-tau*uAirDensity*0.55));
}
`

/** Surface lighting shares the air: a soft, reddened terminator. */
export const surfaceAir = airDepth

/*
 * Appended after a surface's display-space output. Only the near half of the
 * grazing path lies in front of the ground: about height/mu straight down and
 * half the limb column at the edge, blended to the full limb over a pixel so the
 * disc edge meets the limb without a step. Sky targets hold display-encoded
 * colour, so the air is added in display space on every path.
 */
export const surfaceAirComposite = /* glsl */ `
  {
    float mu=max(dot(n,toViewer),0.0),rc=sqrt(1.0-mu*mu);
    float column=0.5/(1.0+mu/(2.0*sqrt(uAirHeight/6.2831853)));
    column=mix(1.0,column,smoothstep(0.0,max(fwidth(rc)*1.5,1e-4),1.0-rc));
    vec4 air=airScatter(column,dot(n,uSun),0.1,0.35,airPhase(-dot(toViewer,uSun)));
    gl_FragColor.rgb=gl_FragColor.rgb*(1.0-air.a)+air.rgb;
  }
`

/*
 * The air beside the planet is drawn on the far side of a sphere just outside
 * it. The planet's depth hides it inside the disc, and the far side stays in
 * view wherever the camera is. The sphere only says which pixels to shade:
 * each takes its own ray, so the facets do not show.
 */
export const atmosphereVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform float uShellScale;
varying vec3 vShell;
void main() {
  // A little outside the air's top, so the facets' flat middles clear it too.
  vShell=position*uShellScale*1.03;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(vShell,1.0);
  #include <logdepthbuf_vertex>
}`

/** The view ray through a limb fragment: `toViewer`, and where it passes closest to the planet's centre. */
export const limbRay = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${planetOutput}
uniform vec4 uViewer;
uniform vec3 uSun;
varying vec3 vShell;
vec3 toViewer;
vec3 limbPoint() {
  toViewer=normalize(uViewer.xyz-vShell*uViewer.w);
  // A camera inside the air, looking out, is already past its closest approach.
  if(uViewer.w>0.5&&dot(uViewer.xyz,toViewer)<0.0) return uViewer.xyz;
  return vShell-toViewer*dot(vShell,toViewer);
}
`

export const atmosphereFragment = /* glsl */ `
${limbRay}
uniform float uShellScale;
${airDepth}
${limbAurora}
void main() {
  #include <logdepthbuf_fragment>
  // Rays that pass just inside radius 1 fill the gap at the planet's polygon silhouette.
  vec3 plane=limbPoint();
  float rc=length(plane),altitude=max(rc-1.0,0.0);
  // Dense low air plus a faint, three times taller haze tail, faded out
  // before the shell's edge.
  float tau=(exp(-altitude/uAirHeight)+0.12*exp(-altitude/(uAirHeight*3.0)))
    *(1.0-smoothstep(uShellScale-uAirHeight*3.0,uShellScale,rc));
  // High air stays sunlit a little beyond the ground terminator.
  vec4 air=airScatter(tau,dot(plane/rc,uSun),0.2,1.0,airPhase(-dot(toViewer,uSun)));
  // Display-space light, not tone mapped: a bright backlit limb exceeds 1.0
  // and joins the celestial glow. Premultiplied, it also dims what lies behind.
  gl_FragColor=air;
  ${limbAuroraComposite}
  ${planetAirOutput}
}`

/**
 * The air beside one planet. `uniforms` carries the surface's own uSun and
 * uViewer, so the limb follows the surface with no update of its own.
 * fragmentShader: the analytic air by default; worlds with scattering tables pass theirs.
 */
export function createAtmosphere(
  radius: number,
  uniforms: ReturnType<typeof atmosphereUniforms> & Record<string, THREE.IUniform>,
  fragmentShader = atmosphereFragment,
  max = false,
) {
  const material = new THREE.ShaderMaterial({
    uniforms: Object.assign(uniforms, { uFootprint: footprint }),
    defines: uniforms.uMagneticPole ? { PLANET_AURORA: 1, ...(max ? { PLANET_MAX: 1 } : {}) } : {},
    vertexShader: atmosphereVertex,
    fragmentShader: FOOTPRINT_GLSL + fragmentShader,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    // Premultiplied: add scattered light and attenuate what lies behind it.
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  })
  const shape = acquireLimbShellGeometry()
  const mesh = new THREE.Mesh(shape.geometry, material)
  // The shell's real extent comes from the shader; keep culling conservative.
  mesh.frustumCulled = false
  mesh.name = 'planet-atmosphere'
  mesh.scale.setScalar(radius)
  // Rings and other transparent layers in front draw over the air.
  mesh.renderOrder = -1
  mesh.layers.enable(CELESTIAL_EMITTER_LAYER)
  return {
    mesh,
    dispose() {
      shape.release()
      material.dispose()
    },
  }
}

export { planetAirOutput }
