import * as THREE from 'three'
import { CELESTIAL_EMITTER_LAYER } from '../layers.js'
import { acquireLimbRingGeometry } from './geometry.js'
import type { PlanetAir } from './airTables.js'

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

/** Scattering phase for a sun/view pair: broad Rayleigh plus a forward lobe for backlit halos. */
export function airPhase(cosTheta: number) {
  const g = 0.72,
    hg = (1 - g * g) / (1 + g * g - 2 * g * cosTheta) ** 1.5
  return 0.75 * (1 + cosTheta * cosTheta) + 0.06 * hg
}

export function atmosphereUniforms(air: PlanetAir) {
  return {
    uAirScatter: { value: new THREE.Vector3(...air.scatter) },
    uAirTwilight: { value: new THREE.Vector3(...air.twilight) },
    uAirDensity: { value: air.density },
    uAirHeight: { value: air.height },
    uAirPhase: { value: airPhase(0) },
    uShellScale: { value: atmosphereShellScale(air) },
  }
}

/*
 * The celestial camera is orthographic, so every view ray is parallel to uView.
 * In planet radii, a ray's closest approach to the centre fixes its optical
 * depth analytically: an exponential profile for rays that miss the planet, and
 * a Chapman-style grazing column for rays that end on the surface. There is no
 * ray march, lookup texture or hard shell edge. Rays that miss the planet lie on
 * a flat ring facing the camera; rays that hit it are shaded by the surface pass.
 */
const airDepth = /* glsl */ `
uniform vec3 uAirScatter, uAirTwilight;
uniform float uAirDensity, uAirHeight, uAirPhase;
/** Long, reddened light paths in a narrow band at the terminator. */
vec3 airTint(float sunDot, float strength) {
  return mix(vec3(1.0),uAirTwilight,strength*exp(-pow((sunDot-0.02)/0.08,2.0)));
}
/** Scattered display-space light and extinction for a column in limb units. */
vec4 airScatter(float tau, float sunDot, float reach, float warmth) {
  vec3 light=(1.0-exp(-tau*uAirDensity*uAirScatter*2.4))*airTint(sunDot,warmth)*smoothstep(-reach,0.2,sunDot)*uAirPhase;
  return vec4(light,1.0-exp(-tau*uAirDensity*0.55));
}
`

/** Surface lighting shares the air: a soft, reddened terminator. */
export const surfaceAir = airDepth

/*
 * Appended after a surface's display-space output. Only the near half of the
 * grazing path lies in front of the ground: about height/mu straight down and
 * half the limb column at the edge, blended to the full limb over a pixel so the
 * disc edge meets the ring without a step. Sky targets hold display-encoded
 * colour, so the air is added in display space on every path.
 */
export const surfaceAirComposite = /* glsl */ `
  {
    float mu=max(dot(n,uView),0.0),rc=sqrt(1.0-mu*mu);
    float column=0.5/(1.0+mu/(2.0*sqrt(uAirHeight/6.2831853)));
    column=mix(1.0,column,smoothstep(0.0,max(fwidth(rc)*1.5,1e-4),1.0-rc));
    vec4 air=airScatter(column,dot(n,uSun),0.1,0.35);
    gl_FragColor.rgb=gl_FragColor.rgb*(1.0-air.a)+air.rgb;
  }
`

export const atmosphereVertex = /* glsl */ `
uniform float uShellScale;
varying vec2 vPlane;
void main() {
  // The shared unit ring's inner edge just fills the sphere's polygon
  // silhouette; its outer edge reaches this world's air height.
  float r=length(position.xy);
  vPlane=position.xy/r*(r>1.5?uShellScale:0.99);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(vPlane,0.0,1.0);
}`

export const atmosphereFragment = /* glsl */ `
uniform vec3 uSunRing;
uniform float uShellScale;
varying vec2 vPlane;
${airDepth}
void main() {
  // The ring lies through the planet centre facing the camera, so its own
  // radius is each ray's closest approach. The planet's depth hides it inside
  // the disc; the inner edge only fills the sphere's polygon silhouette.
  float rc=length(vPlane),altitude=max(rc-1.0,0.0);
  // Dense low air plus a faint, three times taller haze tail, faded out
  // before the ring's outer edge.
  float tau=(exp(-altitude/uAirHeight)+0.12*exp(-altitude/(uAirHeight*3.0)))
    *(1.0-smoothstep(uShellScale-uAirHeight*3.0,uShellScale,rc));
  // High air stays sunlit a little beyond the ground terminator.
  vec4 air=airScatter(tau,dot(vec3(vPlane/rc,0.0),uSunRing),0.2,1.0);
  // Display-space light, not tone mapped: a bright backlit limb exceeds 1.0
  // and joins the celestial glow. Premultiplied, it also dims what lies behind.
  gl_FragColor=air;
}`

/** One camera-facing ring per planet; `update` keeps it facing the viewer. */
/** fragmentShader: the analytic ring by default; worlds with scattering tables pass theirs. */
export function createAtmosphere(
  radius: number,
  uniforms: ReturnType<typeof atmosphereUniforms> & Record<string, THREE.IUniform>,
  fragmentShader = atmosphereFragment,
) {
  const sunRing = { value: new THREE.Vector3(0, 0, 1) }
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uSunRing: sunRing },
    vertexShader: atmosphereVertex,
    fragmentShader,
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
  const shape = acquireLimbRingGeometry()
  const mesh = new THREE.Mesh(shape.geometry, material)
  // The ring's real extent comes from the shader; keep culling conservative.
  mesh.frustumCulled = false
  mesh.name = 'planet-atmosphere'
  mesh.scale.setScalar(radius)
  // Rings and other transparent layers in front draw over the air.
  mesh.renderOrder = -1
  mesh.layers.enable(CELESTIAL_EMITTER_LAYER)
  const facing = new THREE.Vector3(0, 0, 1),
    inverse = new THREE.Quaternion()
  return {
    mesh,
    /** Sun and view in the planet's local frame. */
    update(sun: THREE.Vector3, view: THREE.Vector3) {
      mesh.quaternion.setFromUnitVectors(facing, view)
      sunRing.value.copy(sun).applyQuaternion(inverse.copy(mesh.quaternion).invert())
      uniforms.uAirPhase.value = airPhase(-view.dot(sun))
    },
    dispose() {
      shape.release()
      material.dispose()
    },
  }
}
