import * as THREE from 'three'
import { seedFor } from '../generator/noise.js'
import { CELESTIAL_EMITTER_LAYER, CELESTIAL_OCCLUDER_LAYER } from '../layers.js'
import type { StarBody } from '../generator/body.js'
import { acquireSurfaceNoise, DETAIL_NOISE_SIZE } from './detailNoise.js'
import { acquireSurfaceGeometry } from './geometry.js'
import { planetOutput, planetToneMapping } from './output.js'

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vSphere, vRay;
void main() {
  vec4 view = modelViewMatrix * vec4(position, 1.);
  vSphere = normal;
  // Transform the view ray back to the spinning star's frame (uniform scale).
  vRay = (isOrthographic ? vec3(0.,0.,1.) : -view.xyz) * mat3(modelViewMatrix);
  gl_Position = projectionMatrix * view;
  #include <logdepthbuf_vertex>
}
`

const shell = 1.65
const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${planetOutput}
uniform highp sampler3D uNoise;
uniform vec3 uSeed, uStarColor, uDrift;
uniform float uIntensity, uCorona, uRays;
varying vec3 vSphere, vRay;

float grain(vec3 p) {
  return texture(uNoise, p / ${DETAIL_NOISE_SIZE}.0 + uSeed).r - 0.5;
}
vec3 curl(vec3 p) {
  return vec3(grain(p),grain(p+17.3),grain(p+39.1));
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 n = normalize(vSphere);
  vec3 ray = normalize(vRay);
  float mu = dot(n,ray);
#ifdef CORONA
  // Distance from the ray to the centre, in photosphere radii. The opaque
  // disc depth-tests away the far shell everywhere inside the silhouette.
  vec3 tangent = n - mu*ray;
  float h = max(0., length(tangent)*${shell} - 1.);
  vec3 p = tangent / max(length(tangent),0.001);
  vec3 wind = curl(p*6. + uDrift);
  vec3 q = p + wind*(0.03 + h*0.23) + 0.012*curl(p*21. + h*5. - uDrift);
  float plumes = grain(q*18. - uDrift) + 0.6*grain(q*44. + h*4.);
  float rays = 0.6 + grain(q*126. + h*8. + uDrift);
  // Shorter rays at low strength keep the glow smooth beyond the rim.
  float height = mix(0.45,1.,uRays) * (0.018 + 0.052*smoothstep(-0.2,0.5,plumes));
  float flame = exp(-h/height)*(0.35 + rays*rays*1.6);
  float halo = 0.21*exp(-h*6.) + 0.75*exp(-h*85.);
  vec3 light = uStarColor * (uCorona*halo + uRays*flame) * (1.-smoothstep(0.42,0.63,h));
#else
  // Convective cells at several scales, carried by a slower turbulent flow.
  vec3 flow = curl(n*5. + uDrift*0.3);
  vec3 p = n + flow*0.08;
  p += curl(p*18. - uDrift*0.6)*0.024;
  vec3 q = p + curl(p*48. + uDrift)*0.009;
  float regions = grain(p*8.) + 0.55*grain(p*22. + uDrift*0.25);
  float fine = 1.-smoothstep(0.003,0.016,length(fwidth(n)));
  float cells = grain(q*65. + uDrift) + fine*(0.65*grain(q*152. - uDrift) + 0.4*grain(q*321.));
  float spots = smoothstep(0.38,0.56,regions + cells*0.12);
  float heat = exp2(1.7*cells - 1.25*regions) * (1.-0.87*spots);
  // A longer path through cooler gas near the edge deepens the colour.
  float limb = 0.25 + 0.75*max(mu,0.);
  vec3 light = uStarColor * (1.45*heat*limb) * mix(uStarColor,vec3(1.),limb);
  light += uStarColor * uCorona * 0.75 * exp(-mu*mu*45.);
#endif
  gl_FragColor = vec4(uIntensity * light, 1.);
  ${planetToneMapping}
  #include <colorspace_fragment>
}
`

/** Both passes share the same live emission and seeded, seamless noise. */
export function createStarView(radius: number, body: StarBody) {
  const shape = acquireSurfaceGeometry(radius)
  const noise = acquireSurfaceNoise()
  const offset = (axis: string) => seedFor(body.seed, 'star:' + axis) / 4294967296
  const uniforms = {
    uNoise: { value: noise.texture },
    uSeed: { value: new THREE.Vector3(offset('x'), offset('y'), offset('z')) },
    uDrift: { value: new THREE.Vector3() },
    uStarColor: { value: new THREE.Color(body.color) },
    uIntensity: { value: body.intensity },
    uCorona: { value: body.corona },
    uRays: { value: body.rays },
  }
  const shader = { uniforms, vertexShader, fragmentShader }
  const mesh = new THREE.Mesh(shape.geometry, new THREE.ShaderMaterial(shader))
  mesh.name = 'star'
  mesh.visible = false
  mesh.layers.enable(CELESTIAL_EMITTER_LAYER)
  mesh.layers.enable(CELESTIAL_OCCLUDER_LAYER)
  const limb = new THREE.Mesh(
    shape.geometry,
    new THREE.ShaderMaterial({
      ...shader,
      defines: { CORONA: 1 },
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
    }),
  )
  limb.name = 'corona'
  limb.layers.enable(CELESTIAL_EMITTER_LAYER)
  limb.scale.setScalar(shell)
  mesh.add(limb)
  return {
    kind: 'star' as const,
    mesh,
    limb,
    restyle(next: StarBody) {
      uniforms.uStarColor.value.set(next.color)
      uniforms.uIntensity.value = next.intensity
      uniforms.uCorona.value = next.corona
      uniforms.uRays.value = next.rays
    },
    update(time: number) {
      const t = time * 0.025
      uniforms.uDrift.value.set(Math.sin(t), Math.cos(t), Math.sin(t * 0.7))
    },
    dispose() {
      mesh.material.dispose()
      limb.material.dispose()
      noise.release()
      shape.release()
    },
  }
}
