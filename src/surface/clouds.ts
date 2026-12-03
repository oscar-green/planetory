import { seedFor } from '../generator/noise.js'

const WEATHER_PERIOD_SECONDS = 7200

/** Cosmetic weather only. Shared time keeps it continuous across joins and quality changes. */
export function cloudMotion(time: number) {
  const phase = ((time % WEATHER_PERIOD_SECONDS) / WEATHER_PERIOD_SECONDS) * Math.PI * 2
  return {
    drift: [Math.cos(phase * 3), Math.sin(phase * 3)] as const,
    evolution: [Math.cos(phase * 2), Math.sin(phase * 2), Math.sin(phase)] as const,
  }
}

export function cloudSeedOffset(seed: number) {
  return ['x', 'y', 'z'].map(axis => (seedFor(seed, `weather:${axis}`) / 0xffffffff) * 32) as [number, number, number]
}

export const CYCLONE_SLOTS = 3

/**
 * A few seeded cyclones in the drifting weather frame: unit centre and
 * angular radius, signed by hemisphere so they turn the right way. Mid
 * latitudes only, like real storm tracks; unused slots have radius 0.
 */
export function cyclones(seed: number, coverage: number, storminess = 1) {
  const unit = (label: string) => seedFor(seed, `cyclone:${label}`) / 0xffffffff
  const count = coverage <= 0 ? 0 : Math.min(CYCLONE_SLOTS, 1 + Math.floor(unit('count') * CYCLONE_SLOTS) + (storminess > 1 ? 1 : 0))
  return Array.from({ length: CYCLONE_SLOTS }, (_, index) => {
    if (index >= count) return [0, 1, 0, 0] as const
    const hemisphere = unit(`${index}:hemisphere`) < 0.5 ? -1 : 1
    const latitude = hemisphere * (0.32 + unit(`${index}:latitude`) * 0.5)
    const longitude = unit(`${index}:longitude`) * Math.PI * 2
    const radius = (0.12 + unit(`${index}:radius`) * 0.1) * storminess * hemisphere
    return [Math.cos(latitude) * Math.cos(longitude), Math.sin(latitude), Math.cos(latitude) * Math.sin(longitude), radius] as const
  })
}

/** Close-view billows retain the broad weather pattern. Both octaves fade to
 * their zero mean before they become smaller than a pixel. */
export const cloudFineDetail = /* glsl */ `
  float billows=cloudDetail(turn*p-9.2,16.47,footprint*0.5)*0.075
    +cloudDetail(turn*turn*p+5.8,32.99,footprint*0.5)*0.04;
  // Fine erosion belongs inside the existing masses, so it does not spawn
  // disconnected specks in clear sky as the filtered octaves come and go.
  weather+=billows*smoothstep(threshold,threshold+0.08,weather);
`

/** Seamless 3D weather, evaluated per fragment rather than enlarged RGBA8 texels.
 * Expects terrainNoise; one density feeds both cloud colour and ground shadows.
 * Weather follows zonal circulation: a cloudy equatorial convergence band,
 * clear subtropical highs and stormy mid-latitudes, with cloud streets stretched
 * along the wind and a few seeded cyclones twisting the field into spirals. */
export const cloudSampling = /* glsl */ `
uniform float uClouds;
uniform vec2 uCloudDrift;
uniform vec3 uCloudSeed, uCloudEvolution;
uniform vec4 uCyclones[${CYCLONE_SLOTS}];
float cloudDetail(vec3 p, float frequency, float footprint) {
  float fade=1.0-smoothstep(0.18,0.65,footprint*frequency);
  return (terrainNoise(p*frequency)-0.5)*fade;
}
/** Rodrigues rotation of v about unit axis k. */
vec3 cloudTwist(vec3 v, vec3 k, float angle) {
  float c=cos(angle),s=sin(angle);
  return v*c+cross(k,v)*s+k*dot(k,v)*(1.0-c);
}
float cloudsAt(vec3 n) {
  if(uClouds<=0.0) return 0.0;
  // Rotate weather around the planet independently of the ground. Working in
  // three dimensions avoids UV seams and stretched pixels at either pole.
  vec3 wind=vec3(n.x*uCloudDrift.x-n.z*uCloudDrift.y,n.y,
                 n.x*uCloudDrift.y+n.z*uCloudDrift.x);
  // Cyclones wind the field into spiral arms that tighten toward a clear eye.
  // A modest twist curls the field; explicit log-spiral arms give the bands.
  float storm=0.0,eye=0.0,arms=0.0;
  for(int i=0;i<${CYCLONE_SLOTS};i++) {
    vec4 cyclone=uCyclones[i];
    float radius=abs(cyclone.w);
    if(radius<=0.0) continue;
    vec3 centre=cyclone.xyz;
    // Chord length matches the angle closely at storm scale and avoids acos.
    float distance2=2.0*max(0.0,1.0-dot(wind,centre))/(radius*radius);
    if(distance2>14.0) continue;
    float distance=sqrt(distance2),core=exp(-distance2),reach=exp(-distance2*0.45);
    vec3 east=normalize(cross(vec3(0.0,1.0,0.0),centre)),north=cross(centre,east);
    float angle=atan(dot(wind,north),dot(wind,east));
    float spiral=0.5+0.5*cos(2.0*angle+sign(cyclone.w)*5.5*log(distance+0.08));
    wind=cloudTwist(wind,centre,sign(cyclone.w)*1.3*core);
    arms=max(arms,reach*(spiral-0.45)*smoothstep(0.15,0.6,distance));
    storm=max(storm,reach);
    eye=max(eye,exp(-distance2*40.0));
  }
  // Cloud streets: features stretch along the zonal wind.
  vec3 p=vec3(wind.x,wind.y*1.65,wind.z)*15.0+uCloudSeed;
  vec3 evolution=uCloudEvolution*0.65;
  vec3 warp=vec3(terrainNoise(p*0.55+evolution),
                 terrainNoise(p*0.55+evolution+11.7),
                 terrainNoise(p*0.55+evolution-8.3));
  p+=(warp-0.5)*1.1;
  float footprint=max(length(dFdx(p)),length(dFdy(p)));
  mat3 turn=mat3(0.0,0.8,0.6,-0.8,0.36,-0.48,-0.6,-0.48,0.64);
  float weather=0.5+cloudDetail(p,1.0,footprint)*0.45
    +cloudDetail(turn*p+7.1,2.03,footprint)*0.29
    +cloudDetail(turn*turn*p-4.7,4.11,footprint)*0.17
    +cloudDetail(turn*turn*turn*p+2.3,8.21,footprint)*0.09;
  // Zonal circulation by sine of latitude: equatorial convergence, subtropical
  // highs near 25 degrees, storm tracks near 50 degrees.
  float latitude=abs(wind.y);
  float zonal=0.085*exp(-pow(latitude/0.13,2.0))
    -0.085*exp(-pow((latitude-0.43)/0.12,2.0))
    +0.06*exp(-pow((latitude-0.76)/0.13,2.0));
  weather+=zonal*smoothstep(0.0,0.25,uClouds)+storm*0.07+arms*0.22-eye*0.35;
  float threshold=mix(0.59,0.37,uClouds);
  // Ragged, eroded edges where masses thin out; cores stay solid. This comes
  // before the fine billows, which only ever add inside existing cloud.
  if(weather>threshold-0.02&&weather<threshold+0.1) {
    float edgeBand=1.0-smoothstep(threshold,threshold+0.1,weather);
    weather-=edgeBand*max(0.0,cloudDetail(turn*p*1.7+3.1,12.3,footprint))*0.35;
  }
  // Feather only the disappearing edge, measured before the fine billows so
  // they can only add density, never sharpen an edge into new cloud.
  float feather=max(0.012,fwidth(weather));
  ${cloudFineDetail}
  float density=max(0.0,weather-threshold);
  // Optical density keeps interiors translucent and textured instead of
  // clipping broad patches to flat white.
  return (1.0-exp(-density*6.0))*smoothstep(0.0,feather,density)
    *smoothstep(0.0,0.08,uClouds);
}
`
