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
    // Rust-stained chaos regions, then lineae: long fractures that each follow
    // an arc of a great or small circle, gently bent, tapering to nothing at
    // both ends. Bands narrower than a pixel fade instead of breaking into dashes.
    albedo *= mix(vec3(1.0), vec3(0.8, 0.66, 0.55), smoothstep(-0.05, 0.45, fbmd(b + o + 55.0, 1.5, 5, 0.55, fp).x) * 0.55);
    vec3 bent = normalize(b + 0.035 * noised(b * 1.1 + o + 50.0).yzw + 0.003 * noised(b * 8.0 + o).yzw);
    float stain = 0.0;
    for (int i = 0; i < 22; i++) {
      vec3 r = forgeHash3(vec3(uMoonSeed, float(i), 3.0)), s = forgeHash3(vec3(uMoonSeed, float(i), 9.0));
      vec3 t = forgeHash3(vec3(uMoonSeed, float(i), 15.0));
      vec3 axis = normalize(r * 2.0 - 0.99);
      float offset = (s.x - 0.5) * 0.8;
      vec3 across = normalize(cross(axis, vec3(0.31, 1.0, 0.17)));
      vec3 mid = (across * cos(t.y * 6.2832) + cross(axis, across) * sin(t.y * 6.2832)) * sqrt(1.0 - offset * offset) + axis * offset;
      float span = mix(0.45, 1.9, s.z);
      float reach = smoothstep(cos(span), cos(span * 0.55), dot(bent, mid));
      float width = mix(0.0035, 0.02, t.x * t.x * t.x) * (0.35 + 0.65 * reach);
      float soft = max(width, fp * 1.2);
      float d = abs(dot(bent, axis) - offset);
      float band = (1.0 - smoothstep(soft * 0.4, soft, d)) * reach * width / soft;
      // Broad bands carry a paler stripe down the middle.
      band *= 1.0 - 0.5 * (1.0 - smoothstep(0.0, soft * 0.3, d)) * smoothstep(0.008, 0.015, width);
      stain = 1.0 - (1.0 - stain) * (1.0 - band * mix(0.3, 0.8, s.y));
    }
    albedo = mix(albedo, albedo * vec3(0.52, 0.35, 0.26), stain);
  }
  if (uMoonKind == 3) {
    vec4 t = fbmd(b + o + 30.0, 2.2, 6, 0.55, fp);
    albedo = mix(vec3(0.8, 0.66, 0.22), vec3(0.72, 0.36, 0.12), smoothstep(-0.2, 0.4, t.x));
    // Pale sulphur-dioxide frost plains.
    albedo = mix(albedo, vec3(0.86, 0.82, 0.66), smoothstep(0.1, 0.5, fbmd(b + o + 70.0, 3.1, 5, 0.55, fp).x) * 0.55);
    // Vents sit at hashed directions rather than in lattice cells, so a plume
    // ring is whole however far it reaches. Each is a ragged dark caldera in
    // an apron of cooled flows; about half also wear a ring of plume fallout.
    float flow = fbmd(b + o + 110.0, 9.0, 4, 0.55, fp).x;
    for (int i = 0; i < 20; i++) {
      vec3 r = forgeHash3(vec3(uMoonSeed, float(i), 21.0)), s = forgeHash3(vec3(uMoonSeed, float(i), 27.0));
      float size = mix(0.012, 0.038, s.x * s.x);
      float d = distance(b, normalize(r * 2.0 - 0.99)) / size;
      if (d > 8.0) continue;
      float ring = exp(-pow((d * (1.0 + 0.3 * flow) - mix(3.0, 4.6, s.z)) / 1.1, 2.0)) * step(0.5, s.y);
      albedo = mix(albedo, s.y > 0.85 ? vec3(0.9, 0.86, 0.72) : vec3(0.62, 0.17, 0.06), ring * 0.7);
      // Flows run out furthest where the noise dips, so no two aprons match.
      albedo *= 1.0 - 0.7 * (1.0 - smoothstep(0.0, 1.0, (d - 1.0) / 2.6 + flow * 1.6 + 0.25));
      float edge = max(0.15, fp / size);
      albedo = mix(albedo, vec3(0.05, 0.04, 0.035), 1.0 - smoothstep(1.0 - edge, 1.0 + edge, d * (1.0 + 0.4 * flow)));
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
