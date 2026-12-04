import * as THREE from 'three'
import { createMoonTextureRecipe, generateMoonPixels, MOON_TEXTURE_HEIGHT, MOON_TEXTURE_WIDTH } from './moonTextureData.js'
import { applyMoonSurface, moonKind } from './surface/moonSurface.js'
import { CELESTIAL_OCCLUDER_LAYER } from './layers.js'

/*
 * Rings, moons and the analytic shadows they and the planet cast on each
 * other. Independent scenes build them the same way.
 */
/* Likewise for what a planet is dressed with, so rings do not correlate with
   terrain colour or spin. Rings and moons draw from separate streams: sharing
   one would make whether a planet has moons depend on how many texels its ring
   texture happened to consume. */
/** Independent random-stream salt for ring layouts. */
export const PLANET_RING_SALT = 0x5bf03635
/** Independent random-stream salt for companion moon layouts. */
export const PLANET_MOON_SALT = 0x27d4eb2f

/*
 * Rings and moons are plain geometry in the planet's equatorial frame. They
 * need no camera-specific geometry: the vicinity is already a lit 3D scene,
 * so a tilted ring reads as an ellipse and the depth buffer still puts a moon
 * behind the planet.
 */
/** Default probability threshold for hosts choosing rings; high-level worlds use explicit bands. */
export const RING_CHANCE = 0.45
/** Default single-ring inner radius as a multiple of planet radius. */
export const RING_INNER_SCALE = 1.32
/** Default single-ring outer radius as a multiple of planet radius. */
export const RING_OUTER_SCALE = 2.05
const RING_SEGMENTS = 160
const RING_TEXTURE_SIZE = 256
/** Fine ringlets are resolved at this multiple of the coarse profile. */
const RING_RINGLET_FACTOR = 4
const RING_GAPS_MIN = 2
const RING_GAPS_RANGE = 3
export const RING_OPACITY = 0.66
/** Peak forward-scattered ring glow when the sun is directly behind it. */
export const RING_BACKLIGHT = 1.1
/**
 * Default probability threshold for hosts choosing a first moon; high-level worlds use explicit
 * counts.
 */
export const MOON_CHANCE = 0.62
/** Default probability threshold for hosts choosing a second moon. */
export const MOON_SECOND_CHANCE = 0.35
const MOON_SEGMENTS = 64
/* Fractions of the planet's radius. Small: the planet is mostly out of frame,
   so anything above about a tenth of it reads as a second planet. */
const MOON_RADIUS_MIN = 0.04
const MOON_RADIUS_RANGE = 0.055
/* Multiples of the planet's radius. Kept close in so a moon spends its orbit
   around the planet rather than out beyond the frame. */
const MOON_ORBIT_MIN = 1.5
const MOON_ORBIT_RANGE = 0.5
/** Separation between a first and second moon, so their paths cannot overlap. */
const MOON_ORBIT_SPACING = 0.55
/** Clearance a moon keeps outside a ring, when the planet has one. */
const MOON_RING_CLEARANCE = 0.18
const MOON_ORBIT_SECONDS = 1120
const MOON_ORBIT_SPEED_MIN = 0.6
const MOON_ORBIT_SPEED_RANGE = 0.9

/** The small seeded stream rings and moons draw from. */
export function seededRandom(seed: number) {
  let value = seed >>> 0
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0
    return value / 0x100000000
  }
}

/*
 * ---------------------------------------------------------------- shadows ---
 *
 * The vicinity's shadows are solved in the fragment shader rather than with a
 * shadow map. A shadow map spends its texels over a frustum that has to cover
 * the whole ring system, so the ring's own bands — the thing worth seeing on
 * the planet — land on a handful of texels and come out as mush; the usual
 * answers for astronomical scale intersect the shapes directly instead, since
 * a ring is an annulus in a plane and a planet is a sphere, both of which a ray
 * can be tested against exactly. That is resolution-independent, needs no
 * second render pass, and lets the ring's shadow carry its real gap structure
 * because it samples the same texture the ring is drawn with.
 *
 * Every patched material shares one uniform block, written once a frame.
 */
/*
 * Stand-in bound whenever the vicinity has no ring. A sampler always needs a
 * live texture: leaving the previous planet's ring bound would point the shader
 * at a texture that has since been disposed, which desktop drivers shrug off
 * and mobile ones need not.
 */
function createEmptyRingTexture() {
  const texture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat)
  texture.needsUpdate = true
  return texture
}

/**
 * Shared empty ring texture for a system without rings. Do not dispose this shared fallback
 * yourself.
 */
export const EMPTY_RING_TEXTURE = createEmptyRingTexture()

/**
 * Create uniforms for planet, moon and ring shadowing. Keep positions and radii updated in the
 * host's frame.
 */
export function createVicinityShadows() {
  return {
    /** Unit vector from the vicinity toward the sun. */
    uSunDirection: { value: new THREE.Vector3(0, 0, 1) },
    uPlanetCenter: { value: new THREE.Vector3() },
    uPlanetRadius: { value: 0 },
    /** Ring plane normal in world space; radii are zero when there is no ring. */
    uRingNormal: { value: new THREE.Vector3(0, 1, 0) },
    uRingInner: { value: 0 },
    uRingOuter: { value: 0 },
    uRingDensity: { value: RING_OPACITY },
    uRingTexture: { value: EMPTY_RING_TEXTURE as THREE.Texture },
    /** Moons as xyz centre plus w radius; a zero radius is an absent moon. */
    uMoonA: { value: new THREE.Vector4() },
    uMoonB: { value: new THREE.Vector4() },
  }
}
/** The uniforms returned by `createVicinityShadows`. */
export type VicinityShadows = ReturnType<typeof createVicinityShadows>

/*
 * Everything below works in planet-relative coordinates, not world ones. The
 * vicinity sits wherever the ship has flown to, so world positions here run to
 * thousands of units, and a fragment shader that falls back to medium precision
 * — which is a mobile driver's call, not ours — cannot hold that and a metre of
 * surface detail in the same number. Subtracting the planet centre in the
 * vertex shader keeps every value in this file inside a couple of hundred.
 */
/** GLSL declarations and functions that read companion-shadow uniforms. */
export const VICINITY_SHADOW_GLSL = /* glsl */ `
varying vec3 vVicinityPos;
uniform vec3 uSunDirection;
uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform vec3 uRingNormal;
uniform float uRingInner;
uniform float uRingOuter;
uniform float uRingDensity;
uniform sampler2D uRingTexture;
uniform vec4 uMoonA;
uniform vec4 uMoonB;

/* How much of the sun a sphere blocks from a point. The softened edge stands in
   for the sun's angular size, which is what gives a real umbra its soft rim. */
float vicinitySphereShade(vec3 position, vec4 sphere) {
  if (sphere.w <= 0.0) return 1.0;
  vec3 toCenter = sphere.xyz - position;
  float along = dot(toCenter, uSunDirection);
  if (along <= 0.0) return 1.0;
  float offset = sqrt(max(dot(toCenter, toCenter) - along * along, 0.0));
  return smoothstep(sphere.w * 0.86, sphere.w * 1.14, offset);
}

/* Where the ray to the sun crosses the ring plane, and how dense the ring is
   there. Sampling the ring's own texture is what puts its gaps in the shadow. */
float vicinityRingShade(vec3 position) {
  if (uRingOuter <= uRingInner) return 1.0;
  float facing = dot(uRingNormal, uSunDirection);
  if (abs(facing) < 1e-4) return 1.0;
  float distance = dot(uRingNormal, -position) / facing;
  if (distance <= 0.0) return 1.0;
  vec3 hit = position + uSunDirection * distance;
  float across = (length(hit) - uRingInner) / (uRingOuter - uRingInner);
  if (across <= 0.0 || across >= 1.0) return 1.0;
  return 1.0 - texture2D(uRingTexture, vec2(across, 0.5)).a * uRingDensity;
}
`

export type VicinityOccluders = {
  ring?: boolean
  planet?: boolean
  moons?: boolean
}

/**
 * Patch a standard material so the vicinity's own bodies shade its direct
 * light. Only direct light is attenuated: something blocking the sun does not
 * block the sky, so ambient stays put and shadowed ground keeps its fill.
 */
export function applyVicinityShadows(
  material: THREE.MeshStandardMaterial,
  occluders: VicinityOccluders,
  vicinityShadows: VicinityShadows,
  enabled: boolean,
) {
  const defines = [
    occluders.ring ? 'VICINITY_RING' : '',
    occluders.planet ? 'VICINITY_PLANET' : '',
    occluders.moons ? 'VICINITY_MOONS' : '',
  ].filter(Boolean)
  if (defines.length === 0 || !enabled) return material

  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, vicinityShadows)

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vVicinityPos;\nuniform vec3 uPlanetCenter;')
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\n\tvVicinityPos = (modelMatrix * vec4(transformed, 1.0)).xyz - uPlanetCenter;',
      )

    const shade = [
      'float vicinityShade = 1.0;',
      occluders.ring ? 'vicinityShade *= vicinityRingShade(vVicinityPos);' : '',
      // The planet is the origin of this space, so its centre is simply zero.
      occluders.planet ? 'vicinityShade *= vicinitySphereShade(vVicinityPos, vec4(0.0, 0.0, 0.0, uPlanetRadius));' : '',
      occluders.moons ? 'vicinityShade *= vicinitySphereShade(vVicinityPos, uMoonA);' : '',
      occluders.moons ? 'vicinityShade *= vicinitySphereShade(vVicinityPos, uMoonB);' : '',
      'reflectedLight.directDiffuse *= vicinityShade;',
      'reflectedLight.directSpecular *= vicinityShade;',
      // Light scattered through a backlit ring is sunlight too.
      'totalEmissiveRadiance *= vicinityShade;',
    ]
      .filter(Boolean)
      .join('\n\t')

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${VICINITY_SHADOW_GLSL}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n\t${shade}`)
  }

  // Materials patched with different occluders must not share a compiled
  // program, and three cannot see the difference from the material alone.
  material.customProgramCacheKey = () => `vicinity:${defines.join(',')}`
  return material
}

/*
 * One row of texels read outward across the ring: soft at both edges, with a
 * few darker gaps cut through it. Sampling it radially is what turns a flat
 * annulus into something that reads as banded debris rather than a disc.
 */
export function createRingTexture(random: () => number) {
  // The coarse profile keeps its original random draws in the original order,
  // so the ring's identity and the rest of the seeded sequence are unchanged.
  const size = RING_TEXTURE_SIZE
  const alphas = new Float32Array(size),
    shades = new Float32Array(size)
  const gapCount = RING_GAPS_MIN + Math.floor(random() * RING_GAPS_RANGE)
  const gaps = Array.from({ length: gapCount }, () => ({
    center: 0.15 + random() * 0.7,
    width: 0.015 + random() * 0.05,
    depth: 0.45 + random() * 0.5,
  }))
  const tint = 0.72 + random() * 0.28

  for (let index = 0; index < size; index += 1) {
    const across = index / (size - 1)
    // Fades at both rims, so the ring has no hard cut against space.
    let alpha = Math.min(1, Math.min(across, 1 - across) * 7)
    alpha *= 0.55 + 0.45 * Math.sin(across * Math.PI * (3 + tint * 4)) ** 2
    for (const gap of gaps) {
      const distance = Math.abs(across - gap.center) / gap.width
      if (distance < 1) alpha *= 1 - gap.depth * (1 - distance)
    }
    alphas[index] = alpha
    shades[index] = 190 + Math.round(random() * 40)
  }

  // Fine ringlets and a radial colour drift, derived from the profile alone:
  // dusty and warm inside, cleaner and cooler toward the outer edge.
  const fine = size * RING_RINGLET_FACTOR
  const data = new Uint8Array(fine * 4)
  for (let index = 0; index < fine; index += 1) {
    const across = index / (fine - 1),
      at = across * (size - 1)
    const low = Math.floor(at),
      high = Math.min(size - 1, low + 1),
      blend = at - low
    const ringlets =
      0.78 +
      0.22 * Math.sin(across * (97 + tint * 40)) * Math.sin(across * (311 + tint * 90) + 1.7) +
      0.04 * Math.sin(across * 1531 + tint * 9)
    const alpha = THREE.MathUtils.lerp(alphas[low], alphas[high], blend) * ringlets
    const shade = THREE.MathUtils.lerp(shades[low], shades[high], blend) * (0.82 + across * 0.22)
    const offset = index * 4
    data[offset] = Math.round(Math.min(255, shade * (1.04 - across * 0.1)))
    data[offset + 1] = Math.round(Math.min(255, shade * (0.94 + tint * 0.06)))
    data[offset + 2] = Math.round(Math.min(255, shade * (0.8 + tint * 0.1 + across * 0.12)))
    data[offset + 3] = Math.round(THREE.MathUtils.clamp(alpha, 0, 1) * 255)
  }

  const texture = new THREE.DataTexture(data, fine, 1, THREE.RGBAFormat)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

/**
 * Build a seeded single ring mesh and texture for advanced composition. The caller disposes its
 * resources.
 */
export function createRing(planetRadius: number, random: () => number, vicinityShadows: VicinityShadows, shadowsEnabled: boolean) {
  const inner = planetRadius * RING_INNER_SCALE
  const outer = planetRadius * RING_OUTER_SCALE
  const geometry = new THREE.RingGeometry(inner, outer, RING_SEGMENTS, 1)

  // RingGeometry's own UVs are planar, which would smear the band pattern
  // across the disc. Rewriting u as the radial fraction samples it outward.
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  for (let index = 0; index < position.count; index += 1) {
    const radius = Math.hypot(position.getX(index), position.getY(index))
    uv.setXY(index, (radius - inner) / (outer - inner), 0.5)
  }
  uv.needsUpdate = true

  const texture = createRingTexture(random)
  const material = applyVicinityShadows(
    new THREE.MeshStandardMaterial({
      map: texture,
      // Forward-scattered sunlight when the ring is backlit; driven per frame.
      emissiveMap: texture,
      emissive: 0x000000,
      transparent: true,
      opacity: RING_OPACITY,
      side: THREE.DoubleSide,
      // This planar annulus needs one draw for both visible faces.
      forceSinglePass: true,
      roughness: 1,
      metalness: 0,
      // The half of the ring behind the planet is still depth-tested away; not
      // writing depth keeps its own two halves from culling each other.
      depthWrite: false,
    }),
    { planet: true, moons: true },
    vicinityShadows,
    shadowsEnabled,
  )

  const ring = new THREE.Mesh(geometry, material)
  // Built in the XY plane, laid down into the planet's equatorial plane.
  ring.rotation.x = -Math.PI / 2
  return ring
}

/*
 * A cratered grey body, built small and used as both colour and bump map: a
 * smooth lattice for the broad light and dark patches, then craters punched
 * over it as a dark floor with a bright rim. Cheap enough to raise at the swap
 * alongside the geometry.
 */
export function createMoonTexture(random: () => number, tint: THREE.Color, defer = false) {
  return moonTexture(createMoonTextureRecipe(random, tint), defer)
}
function moonTexture(recipe: ReturnType<typeof createMoonTextureRecipe>, defer: boolean) {
  const pixels = defer ? undefined : generateMoonPixels(recipe)
  const texture = new THREE.DataTexture(pixels?.field ?? new Uint8Array(0), MOON_TEXTURE_WIDTH, MOON_TEXTURE_HEIGHT, THREE.RGBAFormat)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.wrapS = THREE.RepeatWrapping
  texture.generateMipmaps = true
  texture.needsUpdate = !defer
  return { texture, recipe }
}

/**
 * Where a moon orbits and how big it is, drawn from the moon stream in the
 * fixed order a seed always gives the same moons with. Plain numbers, in the
 * units of `planetRadius`; the texture recipe consumes its share of the stream.
 */
export function moonLayout(options: {
  planetRadius: number
  random: () => number
  index: number
  /** The planet has a ring the moon must orbit outside of. */
  ringed: boolean
  /** That ring's outer edge in planet radii, when it is not the seeded ring's. */
  ringOuter?: number
  /** Multiplies the seeded size. */
  size?: number
  /** Replaces the seeded rock colour, in linear light. */
  tint?: { r: number; g: number; b: number }
}) {
  const { planetRadius, random, index } = options
  const radius = planetRadius * (MOON_RADIUS_MIN + random() * MOON_RADIUS_RANGE) * (options.size ?? 1)
  const shade = 0.55 + random() * 0.3
  // Rocky bodies are never neutral grey: a little warm or a little cold.
  const temperature = random() * 2 - 1
  const seeded = { r: shade * (1 + Math.max(0, temperature) * 0.16), g: shade, b: shade * (1 + Math.max(0, -temperature) * 0.2) }
  const recipe = createMoonTextureRecipe(random, options.tint ?? seeded)
  return {
    radius,
    seeded,
    recipe,
    // A second moon is spaced outside the first so their paths cannot
    // overlap, and a ring pushes both clear of its outer edge — raising the
    // floor rather than scaling, which would fling them out of frame.
    orbitRadius:
      planetRadius *
      Math.max(
        MOON_ORBIT_MIN + index * MOON_ORBIT_SPACING + random() * MOON_ORBIT_RANGE,
        options.ringed ? (options.ringOuter ?? RING_OUTER_SCALE) + MOON_RING_CLEARANCE + index * MOON_ORBIT_SPACING : 0,
      ),
    /** Radians per second of clock time. */
    speed: ((Math.PI * 2) / MOON_ORBIT_SECONDS) * (MOON_ORBIT_SPEED_MIN + random() * MOON_ORBIT_SPEED_RANGE),
    phase: random() * Math.PI * 2,
  }
}

/** One moon, drawing from the moon stream in a fixed order so a seed always gives the same moons. */
export function createMoon(options: {
  planetRadius: number
  random: () => number
  seed: number
  index: number
  shadows: VicinityShadows
  shadowsEnabled: boolean
  /** The planet has a ring the moon must orbit outside of. */
  ringed: boolean
  /** That ring's outer edge in planet radii, when it is not the seeded ring's. */
  ringOuter?: number
  deferTexture?: boolean
  /** Multiplies the seeded size. */
  size?: number
  /** Replaces the seeded rock colour, in linear light. */
  tint?: THREE.Color
}) {
  const { seed, index } = options
  const layout = moonLayout(options)
  const { radius, recipe } = layout
  const tint = options.tint ?? new THREE.Color(layout.seeded.r, layout.seeded.g, layout.seeded.b)
  const { texture } = moonTexture(recipe, options.deferTexture ?? false)
  // Procedural craters and relief replace sampling the baked texture; the
  // texture still prepares through the worker so preparation is unchanged.
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(radius, MOON_SEGMENTS, MOON_SEGMENTS / 2),
    applyMoonSurface(
      applyVicinityShadows(
        new THREE.MeshStandardMaterial({
          map: texture,
          roughness: 1,
          metalness: 0,
        }),
        { planet: true, ring: true },
        options.shadows,
        options.shadowsEnabled,
      ),
      moonKind(seed, index),
      seed + index * 131,
      tint,
    ),
  )
  mesh.layers.enable(CELESTIAL_OCCLUDER_LAYER)
  return { mesh, texture, recipe, radius, orbitRadius: layout.orbitRadius, speed: layout.speed, phase: layout.phase }
}
/** A moon mesh, texture, radius and seeded orbit parameters. The host owns cleanup. */
export type Moon = ReturnType<typeof createMoon>

export type RingBandSpec = Readonly<{ inner: number; outer: number; opacity: number; color: string }>

/**
 * Each band's seeded gaps (centre and width as fractions across the band,
 * depth as lost opacity) and ringlet tint, drawn from the ring stream in the
 * order the ring texture uses them. Plain numbers.
 */
export function ringLayout(bands: readonly RingBandSpec[], random: () => number) {
  return bands.map(band => {
    const gaps = Array.from({ length: RING_GAPS_MIN + Math.floor(random() * RING_GAPS_RANGE) }, () => ({
      center: 0.15 + random() * 0.7,
      width: 0.015 + random() * 0.05,
      depth: 0.45 + random() * 0.5,
    }))
    const tint = 0.72 + random() * 0.28
    return { band, gaps, tint }
  })
}

/**
 * Several ring bands as one annulus from the innermost to the outermost edge,
 * so the planet and moons are shadowed by all of them through one texture.
 * Each band draws its own gaps and ringlets from the ring stream; colour and
 * opacity are baked into the texture, so the material is fully opaque.
 */
export function createBandedRing(
  planetRadius: number,
  bands: readonly RingBandSpec[],
  random: () => number,
  vicinityShadows: VicinityShadows,
) {
  const inner = Math.min(...bands.map(b => b.inner)),
    outer = Math.max(...bands.map(b => b.outer))
  const profiles = ringLayout(bands, random).map(profile => ({ ...profile, colour: new THREE.Color(profile.band.color) }))
  const size = RING_TEXTURE_SIZE * RING_RINGLET_FACTOR
  const data = new Uint8Array(size * 4)
  const colour = new THREE.Color()
  for (let index = 0; index < size; index += 1) {
    const radius = inner + ((outer - inner) * index) / (size - 1)
    let alpha = 0
    colour.setRGB(0, 0, 0)
    for (const { band, gaps, tint, colour: base } of profiles) {
      const across = (radius - band.inner) / (band.outer - band.inner)
      if (across < 0 || across > 1) continue
      let a = Math.min(1, Math.min(across, 1 - across) * 7)
      a *= 0.55 + 0.45 * Math.sin(across * Math.PI * (3 + tint * 4)) ** 2
      for (const gap of gaps) {
        const distance = Math.abs(across - gap.center) / gap.width
        if (distance < 1) a *= 1 - gap.depth * (1 - distance)
      }
      a *= 0.78 + 0.22 * Math.sin(across * (97 + tint * 40)) * Math.sin(across * (311 + tint * 90) + 1.7)
      a = THREE.MathUtils.clamp(a * band.opacity, 0, 1)
      // Overlapping bands: the denser one shows its colour.
      if (a > alpha) {
        const shade = 0.86 + across * 0.18
        colour.copy(base).multiplyScalar(shade)
        alpha = a
      }
    }
    const srgb = colour.clone().convertLinearToSRGB()
    data[index * 4] = Math.round(THREE.MathUtils.clamp(srgb.r, 0, 1) * 255)
    data[index * 4 + 1] = Math.round(THREE.MathUtils.clamp(srgb.g, 0, 1) * 255)
    data[index * 4 + 2] = Math.round(THREE.MathUtils.clamp(srgb.b, 0, 1) * 255)
    data[index * 4 + 3] = Math.round(alpha * 255)
  }
  const texture = new THREE.DataTexture(data, size, 1, THREE.RGBAFormat)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  const geometry = new THREE.RingGeometry(planetRadius * inner, planetRadius * outer, RING_SEGMENTS, 1)
  const position = geometry.getAttribute('position'),
    uv = geometry.getAttribute('uv')
  for (let index = 0; index < position.count; index += 1) {
    const r = Math.hypot(position.getX(index), position.getY(index)) / planetRadius
    uv.setXY(index, (r - inner) / (outer - inner), 0.5)
  }
  uv.needsUpdate = true
  const material = applyVicinityShadows(
    new THREE.MeshStandardMaterial({
      map: texture,
      emissiveMap: texture,
      emissive: 0x000000,
      transparent: true,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      roughness: 1,
      metalness: 0,
      depthWrite: false,
    }),
    { planet: true, moons: true },
    vicinityShadows,
    true,
  )
  const ring = new THREE.Mesh(geometry, material)
  ring.rotation.x = -Math.PI / 2
  return { ring, inner, outer, texture }
}
