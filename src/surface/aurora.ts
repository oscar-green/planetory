import * as THREE from 'three'
import { seedFor } from '../generator/noise.js'
import { NIGHT_PERIOD_SECONDS } from './nightPeriod.js'
import { DETAIL_NOISE_SIZE } from './detailNoise.js'

/** Magnetic north in the planet's frame. The opposite pole shares the same axis. */
export function magneticPole(seed: number) {
  const azimuth = (seedFor(seed, 'aurora:longitude') / 2 ** 32) * 2 * Math.PI
  const tilt = 0.12 + (seedFor(seed, 'aurora:tilt') / 2 ** 32) * 0.17
  return new THREE.Vector3().setFromSphericalCoords(1, tilt, azimuth)
}

// Following Lawlor & Genetti's curtain model, factor emission into a moving
// footprint and a vertical profile. Both the disc and the off-disc shell use
// this same volume, in planet radii. Sample the existing periodic noise lattice
// at explicit LOD because neighbouring rays can take different numbers of steps.
export const auroraSampling = /* glsl */ `
uniform float uAurora;
uniform vec3 uMagneticPole;
float auroraNoise(vec3 p) {
  return textureLod(uSurfaceNoise,p/${DETAIL_NOISE_SIZE.toFixed(1)},0.0).r;
}
vec3 auroraSegment(vec3 plane, float start, float end, vec3 drift) {
  if(end<=start) return vec3(0.0);
  vec3 a=plane+start*toViewer,b=plane+end*toViewer;
  // A segment missing both magnetic caps or entirely in daylight is dark.
  if(max(abs(dot(a,uMagneticPole)),abs(dot(b,uMagneticPole)))<0.80 ||
     min(dot(a,uSun),dot(b,uSun))>=0.0) return vec3(0.0);
  float span=end-start;
  // Keep the spacing continuous as the view turns. Only the last step
  // shortens when a grazing path needs one fewer sample.
  float steps=clamp(span/0.006,8.0,48.0);
  float ds=span/steps;
  vec3 light=vec3(0.0);
  for(int i=0;i<48;i++) {
    float weight=min(steps-float(i),1.0);
    if(weight<=0.0) break;
    vec3 p=plane+(start+(float(i)+0.5*weight)*ds)*toViewer;
    float r=length(p);
    vec3 n=p/r;
    float h=(r-1.0)/uAirHeight;
    // Distance from the magnetic axis, continuous across the longitude seam.
    float radius=length(cross(n,uMagneticPole));
    if(radius<0.22 || radius>0.59) continue;
    float night=1.0-smoothstep(-0.25,0.0,dot(n,uSun));
    float fold=auroraNoise(6.0*n+drift);
    float curl=auroraNoise(20.0*n+fold*2.2-drift.zxy);
    float d=radius-0.40+0.17*(fold-0.5)+0.055*(curl-0.5)-0.007*(h-1.0);
    // Two folded sheets, with a diffuse skirt and brighter vertical rays.
    float sheet=min(abs(d),abs(d-0.049-0.018*curl)*1.6);
    float ribbon=exp2(-sheet*sheet*5100.0)+0.16*exp2(-d*d*230.0);
    float rays=auroraNoise(115.0*n+curl*3.0+drift*4.0);
    float flux=ribbon*(0.14+1.7*rays*rays)*smoothstep(0.16,0.64,fold)*night;
    // A sharp green lower edge gives way to high diffuse violet light.
    float base=smoothstep(0.85,1.20,h);
    vec3 colour=vec3(0.055,1.25,0.60)*exp2(-1.58*(h-1.2))
               +vec3(0.26,0.048,0.38)*exp2(-1.6*(h-2.84)*(h-2.84));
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
  vec3 drift=vec3(cos(t),sin(t),0.38*sin(3.0*t));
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
