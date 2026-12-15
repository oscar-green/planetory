import * as THREE from 'three'
import { seedFor } from '../generator/noise.js'
import { NIGHT_PERIOD_SECONDS } from './nightPeriod.js'
import { DETAIL_NOISE_SIZE } from './detailNoise.js'
import type { PlanetNight } from './nightSide.js'

/** Magnetic north in the planet's frame. The opposite pole shares the same axis. */
function magneticPole(seed: number) {
  const azimuth = (seedFor(seed, 'aurora:longitude') / 2 ** 32) * 2 * Math.PI
  const tilt = 0.12 + (seedFor(seed, 'aurora:tilt') / 2 ** 32) * 0.17
  return new THREE.Vector3().setFromSphericalCoords(1, tilt, azimuth)
}

/** Move the oval across the magnetic cap without moving the magnetic pole.
 * The small and large excursions have different periods, all wrapping with
 * the night clock. Evaluate them once per view, shared by disc and limb. */
export function createAurora(seed: number, initial: PlanetNight) {
  const pole = magneticPole(seed)
  const east = new THREE.Vector3(pole.z, 0, -pole.x).normalize()
  const north = new THREE.Vector3().crossVectors(pole, east)
  const phase = (seedFor(seed, 'aurora:activity') / 2 ** 32) * 2 * Math.PI
  const centre = new THREE.Vector3(),
    oval = new THREE.Vector4(),
    arc = new THREE.Vector3()
  const uniforms = {
    uMagneticPole: { value: pole },
    uAuroraOval: { value: oval },
    uAuroraArc: { value: arc },
    uAuroraBase: { value: new THREE.Vector3() },
    uAuroraTop: { value: new THREE.Vector3() },
    uAuroraWidth: { value: 1 },
    uAuroraMotion: { value: 1 },
  }
  let spread = 1
  function update(time: number) {
    const motion = uniforms.uAuroraMotion.value
    const radius = 0.385 + 0.26 * (spread - 1)
    if (!motion) {
      oval.set(pole.x, pole.y, pole.z, radius)
      arc.copy(east)
      return
    }
    const t = (time / NIGHT_PERIOD_SECONDS) * 2 * Math.PI
    const activity = 0.055 * Math.sin(113 * t + phase) + 0.023 * Math.sin(181 * t - phase)
    centre
      .copy(pole)
      .addScaledVector(east, motion * 0.058 * Math.cos(71 * t + phase))
      .addScaledVector(north, motion * 0.042 * Math.sin(89 * t - phase))
      .normalize()
    oval.set(centre.x, centre.y, centre.z, radius + motion * activity)
    const angle = 137 * t + phase + 0.5 * Math.sin(53 * t)
    arc.copy(east).multiplyScalar(Math.cos(angle)).addScaledVector(north, Math.sin(angle))
  }
  function restyle(night: PlanetNight, time: number) {
    // Keep the relative intensity of each layer independent of its tint.
    uniforms.uAuroraBase.value.set(...night.auroraBase).multiplyScalar(1.25)
    uniforms.uAuroraTop.value.set(...night.auroraTop).multiplyScalar(0.38)
    uniforms.uAuroraWidth.value = night.auroraWidth
    uniforms.uAuroraMotion.value = night.auroraMotion
    spread = night.auroraSpread
    update(time)
  }
  restyle(initial, 0)
  return { uniforms, update, restyle }
}

// Following Lawlor & Genetti's curtain model, factor emission into a moving
// footprint and a vertical profile. Both the disc and the off-disc shell use
// this same volume, in planet radii. Sample the existing periodic noise lattice
// at explicit LOD because neighbouring rays can take different numbers of steps.
export const auroraSampling = /* glsl */ `
uniform float uAurora, uAuroraWidth, uAuroraMotion;
uniform vec3 uAuroraBase, uAuroraTop;
uniform vec3 uMagneticPole, uAuroraArc;
uniform vec4 uAuroraOval;
float auroraNoise(vec3 p) {
  return textureLod(uSurfaceNoise,p/${DETAIL_NOISE_SIZE.toFixed(1)},0.0).r;
}
vec3 auroraSegment(vec3 plane, float start, float end, vec3 drift) {
  if(end<=start) return vec3(0.0);
  vec3 a=plane+start*toViewer,b=plane+end*toViewer;
  // A segment missing both magnetic caps or entirely in daylight is dark.
  vec3 axis=uAuroraOval.xyz;
  // Enclose even the outer sheet at full spread, width and motion.
  float margin=0.24+0.035*max(uAuroraWidth-1.0,0.0);
  float reach=uAuroraOval.w+margin;
  float axial=max(abs(dot(a,axis)),abs(dot(b,axis)));
  if(axial*axial+reach*reach<1.0 ||
     min(dot(a,uSun),dot(b,uSun))>=0.0) return vec3(0.0);
  float span=end-start;
  // Keep the spacing continuous as the view turns. Only the last step
  // shortens when a grazing path needs one fewer sample.
#ifdef PLANET_MAX
  const int limit=144;
  float steps=clamp(span/0.002,24.0,float(limit));
#else
  const int limit=48;
  float steps=clamp(span/0.006,8.0,float(limit));
#endif
  float ds=span/steps;
  vec3 light=vec3(0.0);
  for(int i=0;i<limit;i++) {
    float weight=min(steps-float(i),1.0);
    if(weight<=0.0) break;
    vec3 p=plane+(start+(float(i)+0.5*weight)*ds)*toViewer;
    float r=length(p);
    vec3 n=p/r;
    float h=(r-1.0)/uAirHeight;
    float side=dot(n,axis);
    vec3 radial=n-side*axis;
    float radius=length(radial);
    if(abs(radius-uAuroraOval.w)>margin || radius<0.0001) continue;
    radial/=radius;
    // A bright sector sweeps along the oval and pushes part of it outward.
    float surge=uAuroraMotion*smoothstep(0.35,0.98,dot(radial,uAuroraArc));
    float belt=uAuroraOval.w+0.036*surge;
    // Carry the folds and rays with the moving belt in both hemispheres.
    vec3 q=n+sign(side)*(uMagneticPole-axis)+(0.40-belt)*radial;
    float night=1.0-smoothstep(-0.25,0.0,dot(n,uSun));
    float fold=auroraNoise(6.0*q+drift);
    float curl=auroraNoise(20.0*q+fold*2.2-drift.zxy);
    float d=radius-belt+0.17*(fold-0.5)+0.055*(curl-0.5)-0.007*(h-1.0);
    // Two folded sheets, with a diffuse skirt and brighter vertical rays.
    float sheet=min(abs(d),abs(d-0.049-0.018*curl)*1.6)/uAuroraWidth;
    float ribbon=exp2(-sheet*sheet*5100.0)+0.16*exp2(-d*d*230.0);
    float rays=auroraNoise(115.0*q+curl*3.0+drift*4.0);
    float flux=ribbon*(0.14+1.7*rays*rays)*smoothstep(0.16,0.64,fold)*night*(0.72+1.20*surge);
    // Fade at the pole where a tightly contracted oval loses its radial direction.
    flux*=smoothstep(0.0,0.08,radius);
    float base=smoothstep(0.85,1.20,h);
    vec3 colour=uAuroraBase*exp2(-1.58*(h-1.2))
               +uAuroraTop*exp2(-1.6*(h-2.84)*(h-2.84));
    light+=weight*colour*base*(1.0-smoothstep(3.5,4.0,h))*flux;
  }
  return light*(ds/uAirHeight);
}
vec3 auroraLight(vec3 origin, bool ground) {
  if(uAurora<=0.0 || uAirDensity<=0.0) return vec3(0.0);
  vec3 plane=origin-toViewer*dot(origin,toViewer);
  float rr=dot(plane,plane),outer=1.0+4.0*uAirHeight,inner=1.0+0.85*uAirHeight;
  if(rr>=outer*outer) return vec3(0.0);
  float hi=sqrt(outer*outer-rr),lo=sqrt(max(inner*inner-rr,0.0));
  float camera=uViewer.w>0.5?dot(uViewer.xyz,toViewer):hi;
  // A whole number of turns over the shared night clock's wrap interval.
  float t=6.28318530718*fract(uNightTime*60.0/${NIGHT_PERIOD_SECONDS.toFixed(1)});
  vec3 drift=uAuroraMotion*vec3(cos(t),sin(t),0.38*sin(3.0*t));
  vec3 light=auroraSegment(plane,lo,min(hi,camera),drift);
  if(!ground && rr>=1.0) light+=auroraSegment(plane,-hi,min(-lo,camera),drift);
  return 1.0-exp(-light*uAurora*min(1.0,2.0*uAirDensity));
}
`

export const limbAurora = /* glsl */ `
#ifdef PLANET_AURORA
uniform highp sampler3D uSurfaceNoise;
uniform float uNightTime;
${auroraSampling}
#endif
`

export const limbAuroraComposite = /* glsl */ `
#ifdef PLANET_AURORA
  gl_FragColor.rgb+=auroraLight(vShell,false);
#endif
`
