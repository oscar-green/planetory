import * as THREE from 'three'
import { forgeNoise } from './procedural/noise.js'
import { forgeCraters } from './procedural/craters.js'

/** Presentation-only moon character; geometry, orbit and seeded draws are unchanged. */
export const MOON_KINDS = ['grey', 'rust', 'icy', 'volcanic', 'dark'] as const
export type MoonKind = (typeof MOON_KINDS)[number]
const KIND_WEIGHTS: Readonly<Record<MoonKind, number>> = { grey: 0.35, rust: 0.2, icy: 0.2, volcanic: 0.1, dark: 0.15 }

/** Derives a kind from the planet seed and moon index without consuming seeded draws. */
export function moonKind(planetSeed: number, index: number): MoonKind {
  let hash = Math.imul((planetSeed >>> 0) ^ Math.imul(index + 1, 0x9e3779b1), 0x85ebca6b)
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)
  let roll = ((hash ^ (hash >>> 16)) >>> 0) / 0x100000000
  for (const kind of MOON_KINDS) {
    roll -= KIND_WEIGHTS[kind]
    if (roll <= 0) return kind
  }
  return 'grey'
}

/*
 * Procedural albedo and exactly-lit relief for a moon, evaluated per fragment
 * in the moon's own frame. Multi-scale impact craters (bowls, rims, peaks,
 * ejecta, rays), plus per-kind features: Europa-like lineae, Io-like calderas,
 * Mars-like dust, or dark carbonaceous regolith. Craters fade before they would
 * be smaller than a pixel.
 */
const moonSampling = /* glsl */ `
uniform int uMoonKind;
uniform float uMoonSeed;
uniform vec3 uMoonTint;
${forgeNoise}
${forgeCraters}
vec3 moonSurface(vec3 b, float fp, out vec3 grad) {
  vec3 o = forgeHash3(vec3(uMoonSeed, 7.0, 1.0)) * 64.0;
  float fresh = 0.0, floorMask = 0.0;
  float density = uMoonKind == 2 ? 0.12 : uMoonKind == 3 ? 0.0 : 1.0;
  vec4 h = fbmd(b + o, 2.5, 6, 0.5, fp) * 0.008;
  float maria = uMoonKind == 0 ? smoothstep(0.0, 0.18, fbmd(b + o + 40.0, 1.1, 4, 0.55, fp).x) : 0.0;
  if (density > 0.0) {
    h += craterOctave(b, 3.0, 0.45 * density, uMoonSeed + 1.0, fp, fresh, floorMask);
    h += craterOctave(b, 7.0, 0.45 * density, uMoonSeed + 2.0, fp, fresh, floorMask) * (1.0 - maria * 0.8);
    h += craterOctave(b, 16.0, 0.55 * density, uMoonSeed + 3.0, fp, fresh, floorMask);
    h += craterOctave(b, 37.0, 0.65 * density, uMoonSeed + 4.0, fp, fresh, floorMask);
    h += craterOctave(b, 85.0, 0.7 * density, uMoonSeed + 5.0, fp, fresh, floorMask);
  }
  vec4 mottle = fbmd(b + o + 90.0, 12.0, 5, 0.55, fp);
  vec3 albedo = uMoonTint * (0.85 + 0.3 * (mottle.x * 0.5 + 0.5));
  if (uMoonKind == 0) albedo = mix(albedo, albedo * vec3(0.45, 0.46, 0.5), maria);
  if (uMoonKind == 1) albedo *= mix(vec3(1.25, 0.72, 0.5), vec3(0.75, 0.48, 0.36), smoothstep(-0.1, 0.25, fbmd(b + o + 20.0, 1.8, 5, 0.55, fp).x));
  if (uMoonKind == 4) albedo *= vec3(0.42, 0.4, 0.38);
  if (uMoonKind == 2) {
    albedo = mix(vec3(0.7, 0.62, 0.52), vec3(0.78, 0.8, 0.82), smoothstep(-0.2, 0.5, mottle.x)) * (uMoonTint.g + 0.3);
    for (int i = 0; i < 6; i++) {
      float f = 1.4 * pow(1.7, float(i)), width = (0.012 + 0.006 * float(i % 2)) * (4.0 / (4.0 + float(i) * 2.0));
      if (width < fp * 0.8) break;
      vec4 n = noised(b * f + o + float(i) * 13.1);
      float d = abs(n.x) / max(length(n.yzw), 1e-4);
      albedo = mix(albedo, vec3(0.42, 0.24, 0.14), (1.0 - smoothstep(width * 0.4, width, d)) * (0.85 - float(i) * 0.08));
    }
  }
  if (uMoonKind == 3) {
    vec4 t = fbmd(b + o + 30.0, 2.2, 6, 0.55, fp);
    albedo = mix(vec3(0.8, 0.66, 0.22), vec3(0.72, 0.36, 0.12), smoothstep(-0.2, 0.4, t.x));
    vec3 cell;
    vec2 v = voronoi(b * 5.0 + o, cell);
    vec3 r = forgeHash3(cell + 5.0);
    if (r.x < 0.4) {
      float d = v.x / (0.06 + 0.06 * r.y);
      albedo = mix(albedo, vec3(0.62, 0.16, 0.06), exp(-pow((d - 3.0) / 1.0, 2.0)) * step(0.55, r.z) * 0.85);
      albedo = mix(albedo, vec3(0.03, 0.025, 0.02), 1.0 - smoothstep(0.85, 1.05, d));
    }
  }
  albedo *= 1.0 - floorMask * 0.08;
  albedo = mix(albedo, albedo * 1.5, clamp(fresh, 0.0, 1.0) * 0.5);
  grad = h.yzw;
  return albedo;
}
`

export function applyMoonSurface(material: THREE.MeshStandardMaterial, kind: MoonKind, seed: number, tint: THREE.Color) {
  const uniforms = {
    uMoonKind: { value: MOON_KINDS.indexOf(kind) },
    uMoonSeed: { value: (seed % 997) + 1 },
    uMoonTint: { value: new THREE.Vector3(tint.r, tint.g, tint.b) },
  }
  const previous = material.onBeforeCompile.bind(material)
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMoonDir, vMoonX, vMoonY, vMoonZ;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
  vMoonDir = normalize(position);
  vMoonX = normalMatrix * vec3(1.0, 0.0, 0.0); vMoonY = normalMatrix * vec3(0.0, 1.0, 0.0); vMoonZ = normalMatrix * vec3(0.0, 0.0, 1.0);`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vMoonDir, vMoonX, vMoonY, vMoonZ;\n${moonSampling}`)
      .replace(
        '#include <map_fragment>',
        `
  vec3 moonDir = normalize(vMoonDir), moonGrad;
  float moonFootprint = max(length(dFdx(moonDir)), length(dFdy(moonDir)));
  diffuseColor.rgb *= moonSurface(moonDir, moonFootprint, moonGrad);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
  // Exact relief: tilt the view-space normal by the surface gradient. Crater
  // slopes are steep, so a small tilt keeps the barren, very low relief look
  // instead of saturating into a golf ball near the terminator.
  vec3 moonGradView = moonGrad.x * vMoonX + moonGrad.y * vMoonY + moonGrad.z * vMoonZ;
  normal = normalize(normal - (moonGradView - normal * dot(moonGradView, normal)) * 0.12);`,
      )
  }
  const previousKey = material.customProgramCacheKey.bind(material)
  // One program for every moon: kind and seed are uniforms.
  material.customProgramCacheKey = () => `${previousKey()}|procedural-moon`
  return material
}
