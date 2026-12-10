import { lookLiteral } from './lookTuning.js'
import { weatherSimSampling } from './weatherSim.js'

/*
 * Surface side of the simulated weather (weatherSim.ts). Still one pass on the
 * planet sphere: the cloud at each pixel is read where the view ray crosses the
 * cloud-top shell (parallax), its cast shadow where the sun ray crosses it, and
 * its tops are lit from a smooth height read from a coarser mip of the same
 * texture. Thresholds, ragged edges and fine billows stay per pixel, so clouds
 * keep crisp edges at any magnification.
 *
 * Expects the solid planet shader's helpers: terrainNoise, noised, airTint and
 * gradeFill and gradeExposure.
 */

/** Fine billows inside existing cloud only: they shape its interior and tops
 * but never create cloud in clear sky. Both octaves fade before they become
 * smaller than a pixel. */
export const weatherFineDetail = /* glsl */ `
  float billows=cloudDetail(CLOUD_TURN2*p+5.8,16.47,footprint*0.5)*0.09+cloudDetail(turn*p-9.2,32.99,footprint*0.5)*0.045;
  weather+=billows*gain.y*smoothstep(threshold,threshold+0.08,weather);
`

/** Replaces cloudSampling when the weather texture is the source. */
export const weatherCloudSampling = /* glsl */ `
${weatherSimSampling}
// Cloud tops sit a little above the ground (planet radius 1). Exaggerated over
// Earth's ~0.002 so parallax and shadows read at presentation scale.
const mat3 CLOUD_TURN=mat3(0.0,0.8,0.6,-0.8,0.36,-0.48,-0.6,-0.48,0.64);
const mat3 CLOUD_TURN2=CLOUD_TURN*CLOUD_TURN, CLOUD_TURN3=CLOUD_TURN2*CLOUD_TURN;
const float CLOUD_TOP=0.0055, CLOUD_SHADOW_REACH=0.03, CLOUD_PARALLAX_LIMIT=0.016;
float cloudThreshold() { return mix(0.59,0.37,uClouds); }
float cloudDetail(vec3 p, float frequency, float footprint) {
  float fade=1.0-smoothstep(0.18,0.65,footprint*frequency);
  return (terrainNoise(p*frequency)-0.5)*fade;
}
/** Weather-frame point to the coordinates the fine detail is defined in. */
vec3 cloudStreets(vec3 w) {
  return vec3(w.x,w.y*1.65,w.z)*15.0+uCloudSeed;
}
/** The day's weather at one place, from the local hour and the ground below:
 * x afternoon towers over warm, moist land, y their anvils spreading in the
 * evening, z dawn stratus and sea fog (negative: land clearing through the
 * night and morning, most over dry ground), w fair-weather cumulus through the
 * late morning. The planet turns about y, so the sun crosses the planet frame
 * along (-z,x). Off without PLANET_CLOUD_DAILY. */
vec4 cloudDay(vec3 n, float land, float moisture, float altitude, float cold) {
#ifdef PLANET_CLOUD_DAILY
  float hour=12.0+atan(n.x*uSun.z-n.z*uSun.x,dot(n.xz,uSun.xz))*3.8197;
  // How high the sun stands at local noon: tilt and latitude set the heating.
  float noon=length(n.xz)*length(uSun.xz)+n.y*uSun.y;
  // Near the poles the hour is undefined and the day barely turns.
  float turns=smoothstep(0.05,0.35,length(n.xz))*smoothstep(0.0,0.25,uClouds)*(1.0-uTar);
  float heat=smoothstep(0.3,0.85,noon)*smoothstep(0.45,0.95,uWarmth)*(1.0-cold);
  // Wetter ground feeds convection; mountains set it off even when drier.
  float convection=land*heat*min(1.0,smoothstep(0.2,0.65,moisture)+smoothstep(0.05,0.25,altitude)*0.5);
  float towers=convection*smoothstep(11.0,15.5,hour)*(1.0-smoothstep(16.0,18.5,hour));
  float anvils=convection*smoothstep(15.0,17.5,hour)*(1.0-smoothstep(18.5,22.0,hour));
  float cumulus=land*heat*smoothstep(0.15,0.4,moisture)*smoothstep(8.5,11.0,hour)*(1.0-smoothstep(13.0,15.0,hour));
  // Fog builds through the night over cool seas and the low plains along their
  // coasts, then burns off in the morning, over land first. Shifted clock: 0 at 18h.
  float latitude=abs(n.y),clock=mod(hour+6.0,24.0);
  float cool=smoothstep(0.22,0.45,latitude)*(1.0-smoothstep(0.8,0.95,latitude));
  float lowland=land*(1.0-smoothstep(0.0,0.06,altitude));
  float fog=mix(1.0-land,lowland*0.7,land)*(cool*0.8+0.2)*(1.0-cold*0.6)
    *smoothstep(1.0,10.0,clock)*(1.0-smoothstep(13.5-land*1.5,17.0-land*1.5,clock));
  // Cooling ground is stable: land clears from evening until the morning sun
  // stirs it again.
  float quiet=smoothstep(19.0,23.0,hour)+1.0-smoothstep(8.0,11.0,hour);
  return vec4(towers,anvils,fog-(land-lowland)*(1.0-moisture*0.5)*quiet,cumulus)*turns;
#else
  return vec4(0.0);
#endif
}
/** Noise that fades to its mean before it is smaller than footprint; skipped
 * once it has. */
float cloudDayNoise(vec3 p, float frequency, float footprint) {
  float fade=1.0-smoothstep(0.18,0.65,footprint*frequency);
  return fade>0.0?(terrainNoise(p*frequency)-0.5)*fade:0.0;
}
/** Smooth lift the day adds at weather-frame point w. It only moves broad
 * masses across the threshold; their edges and puffs come from the detail,
 * erosion and billows that cloudDayGain turns up. Towers swell from clusters
 * and clear the gaps between them, anvils widen around the same clusters, fog
 * lies in sheets that open holes as it thins. footprint is in radians. */
float cloudDayLift(vec3 w, vec4 day, float footprint) {
#ifdef PLANET_CLOUD_DAILY
  if(dot(abs(day),vec4(1.0))<=0.0) return 0.0;
  vec3 q=w+uCloudSeed*0.03+uCloudEvolution*0.004;
  float cluster=cloudDayNoise(CLOUD_TURN2*q+3.7,17.0,footprint)+cloudDayNoise(CLOUD_TURN*q,41.0,footprint)*0.6;
  float sheet=day.z>0.0?cloudDayNoise(q-2.6,7.0,footprint)+cloudDayNoise(CLOUD_TURN3*q+1.3,19.0,footprint)*0.6:0.0;
  return day.x*(0.08+cluster*0.6)+day.y*(0.04+cluster*0.2)+day.w*0.05
    +max(day.z,0.0)*(0.2+sheet*0.6)+min(day.z,0.0)*0.09;
#else
  return 0.0;
#endif
}
/** How strongly the day works the edges: x the octave just below the texture
 * (popcorn cumulus), y fine billows (cauliflower towers; flat fog and anvils),
 * z erosion (decaying anvils and clearing skies fray). */
vec3 cloudDayGain(vec4 day) {
  float fog=max(day.z,0.0);
  return vec3(1.0+day.w*1.3+day.x*0.6,(1.0+day.x*1.5)*(1.0-fog*0.7)*(1.0-day.y*0.5),1.0+day.y*1.5+max(-day.z,0.0)*2.0);
}
/** Cloud above the planet direction n, minus the threshold: the texture plus a
 * per-pixel lift and the day's shapes, then ragged edges and fine billows. */
float cloudDensity(vec3 n, float lift, vec4 day, out float feather) {
  feather=0.012;
  if(uClouds<=0.0) return 0.0;
  vec3 wind=weatherFrame(n);
  vec3 p=cloudStreets(wind);
  float footprint=max(length(dFdx(p)),length(dFdy(p)));
  mat3 turn=CLOUD_TURN;
  // The texture holds the pattern down to a few texels; its next octave is
  // evaluated here so edges stay sharp when magnified.
  vec3 gain=cloudDayGain(day);
  float weather=weatherField(wind)+lift+cloudDayLift(wind,day,footprint/15.0)+cloudDetail(CLOUD_TURN3*p+2.3,8.21,footprint)*0.1*gain.x;
  float threshold=cloudThreshold();
  // Ragged, eroded edges where masses thin out; cores stay solid. This comes
  // before the fine billows, which only ever add inside existing cloud.
  // Evaluate derivatives for every fragment before masking the edge. A
  // divergent branch here gives thin twilight edges unstable dark holes.
  float erosion=max(0.0,cloudDetail(turn*p*1.7+3.1,12.3,footprint));
  float edgeBand=1.0-smoothstep(threshold,threshold+0.1,weather);
  weather-=edgeBand*erosion*0.22*gain.z;
  // Feather only the disappearing edge, measured before the fine billows so
  // they can only add density, never sharpen an edge into new cloud.
  feather=max(0.012,fwidth(weather));
  ${weatherFineDetail}
  return max(0.0,weather-threshold);
}
float cloudsAt(vec3 n) {
  float feather;
  float density=cloudDensity(n,0.0,vec4(0.0),feather);
  return (1.0-exp(-density*6.0))*smoothstep(0.0,feather,density)*smoothstep(0.0,0.08,uClouds);
}
/** Distance along unit ray d from the unit-sphere point n to the shell at 1+height. */
float cloudShellDistance(vec3 n, vec3 d, float height) {
  float b=dot(n,d);
  return sqrt(max(b*b+height*(2.0+height),0.0))-b;
}
/** Per-pixel weather from the ground below: wet land and high ground cloud
 * over, deserts clear, and stratocumulus decks fill the subtropical oceans
 * (not tar).
 * Ground is (land share, moisture, high ground). */
float cloudLift(vec3 ground, float latitude) {
  float cover=smoothstep(0.0,0.25,uClouds);
  float deck=exp(-pow((latitude-0.38)/0.1,2.0))*(1.0-ground.x)*(1.0-uTar)*cover*0.05;
  return ground.x*((ground.y-0.45)*0.12+ground.z*0.07)+deck;
}
/** Smooth cloud-top height for lighting, from a coarser mip so it has no
 * pixel-sized slopes. Saturates so thick cores keep gentle slopes. */
float cloudTop(vec3 n, float lod, float lift, vec4 day) {
  vec3 w=weatherFrame(n);
  float rise=weatherNear(w,lod)+lift+cloudDayLift(w,day,WEATHER_TEXEL*exp2(lod))-cloudThreshold()+0.03;
  return 1.0-exp(-(rise+sqrt(rise*rise+0.003))*2.5);
}
/** Planet-frame slope of the per-pixel detail octaves on cloud tops, from the
 * noise's exact gradient, so close-up billows are lit without the 2x2 pixel
 * blocks of screen-space slopes. Amplitudes and fades match cloudDensity's. */
vec3 cloudDetailSlope(vec3 n, int octaves, vec3 gain) {
  vec3 p=cloudStreets(weatherFrame(n));
  float footprint=max(length(dFdx(p)),length(dFdy(p)));
  // d/dp of a*(N((M*p+c)*k)-0.5) is a*k*transpose(M)*grad N; noised() returns 2*grad N.
  vec3 g=(noised((CLOUD_TURN3*p+2.3)*8.21).yzw*CLOUD_TURN3)*(0.5*8.21*0.1*gain.x*(1.0-smoothstep(0.18,0.65,footprint*8.21)));
  if(octaves>1) g+=(noised((CLOUD_TURN2*p+5.8)*16.47).yzw*CLOUD_TURN2)*(0.5*16.47*0.03*gain.y*(1.0-smoothstep(0.1,0.3,footprint*16.47)));
  // Back through the street stretch to the weather frame, then to the planet frame.
  vec3 gw=vec3(g.x*15.0,g.y*24.75,g.z*15.0);
  vec3 gp=vec3(gw.x*uCloudDrift.x+gw.z*uCloudDrift.y,gw.y,-gw.x*uCloudDrift.y+gw.z*uCloudDrift.x);
  return gp-n*dot(gp,n);
}
/** Henyey-Greenstein phase for scattering angle cosine c. */
float cloudPhase(float c, float g) {
  float g2=g*g;
  return (1.0-g2)/(12.566*pow(max(1.0+g2-2.0*g*c,1e-4),1.5));
}
`

/**
 * Replaces the solid shader's cloud evaluation. Defines `cloud` (opacity) and
 * `cloudGroundLight` (direct sun reaching the ground through cloud shadow).
 */
export const cloudLookEvaluation = () => /* glsl */ `
  // Parallax: the cloud seen at this pixel lies along the view ray at cloud-top
  // height. Grazing rays near the limb are capped so clouds do not smear along it.
  float cloudParallax=cloudShellDistance(n,toViewer,CLOUD_TOP);
  cloudParallax=CLOUD_PARALLAX_LIMIT*(1.0-exp(-cloudParallax/CLOUD_PARALLAX_LIMIT));
  vec3 cloudN=normalize(n+toViewer*cloudParallax);
  // Ground coupling from the canonical field already sampled here. Everything
  // varies smoothly: pixel-sharp coastlines would print into the weather.
  float landShare=smoothstep(uSea-0.03,uSea+0.08,h);
  float cloudLiftHere=cloudLift(vec3(landShare,field.g,smoothstep(0.08,0.3,altitude)*0.8),abs(n.y));
  vec4 cloudDayHere=cloudDay(n,landShare,field.g,altitude,biome.a);
  float cloudFeather;
  float cloudDense=cloudDensity(cloudN,cloudLiftHere,cloudDayHere,cloudFeather);
  float cloudTau=cloudDense*12.0*smoothstep(0.0,cloudFeather,cloudDense)*smoothstep(0.0,0.08,uClouds);
  float cloud=(1.0-exp(-cloudTau))*uCloudAmount;
  // Mip level where one weather texel spans about a pixel; lighting and
  // shadow read coarser than that, so their slopes stay smooth.
  float cloudLod=max(log2(surfaceFootprint/WEATHER_TEXEL),0.0);
  // The cast shadow: cloud where the sun ray crosses the cloud-top shell, as
  // thick as the cloud it stands for and fading where only thin cloud lies.
  vec3 shadowN=normalize(n+uSun*min(cloudShellDistance(n,uSun,CLOUD_TOP),CLOUD_SHADOW_REACH));
  vec3 shadowW=weatherFrame(shadowN);
  float shadowDense=max(0.0,weatherNear(shadowW,cloudLod+1.0)+cloudLiftHere
    +cloudDayLift(shadowW,cloudDayHere,WEATHER_TEXEL*exp2(cloudLod+1.0))-cloudThreshold()-0.015);
  float shadowTau=shadowDense*7.0*smoothstep(0.0,0.08,uClouds);
  // Some skylight still reaches shadowed ground.
  float cloudGroundLight=mix(1.0,exp(-shadowTau*0.6),${lookLiteral('cloudShadow', '0.72')}*uCloudAmount);
  // Specular sunlight must cross both paths, without the diffuse skylight floor.
  float cloudGlintTransmission=exp(-shadowTau-cloudTau);
`

export const cloudLookShading = () => /* glsl */ `
  // Tops: a smooth height field, its slope taken from three texture reads a
  // fixed distance apart on the sphere rather than from 2x2 pixel blocks, which
  // print a dot grid into steep storm cores.
#if PLANET_DETAIL_LAYERS >= 2
  float topLod=cloudLod+1.5,topStep=WEATHER_TEXEL*exp2(topLod);
  vec3 topEast=normalize(cross(abs(cloudN.y)<0.9?vec3(0.0,1.0,0.0):vec3(1.0,0.0,0.0),cloudN)),topNorth=cross(cloudN,topEast);
  float top=cloudTop(cloudN,topLod,cloudLiftHere,cloudDayHere);
  vec2 topSlope=vec2(cloudTop(normalize(cloudN+topEast*topStep),topLod,cloudLiftHere,cloudDayHere)-top,
                     cloudTop(normalize(cloudN+topNorth*topStep),topLod,cloudLiftHere,cloudDayHere)-top)/topStep;
  // Billows on the tops: exact slopes of the per-pixel detail, two octaves on
  // high and one on medium.
  vec3 billowSlope=cloudDetailSlope(cloudN,PLANET_DETAIL_LAYERS>=3?2:1,cloudDayGain(cloudDayHere))*smoothstep(0.0,0.15,cloudDense);
  vec3 cloudNormal=normalize(n-(topEast*topSlope.x+topNorth*topSlope.y)*${lookLiteral('cloudRelief', '0.012')}-billowSlope*${lookLiteral('cloudRelief', '0.005')});
#else
  vec3 cloudNormal=n;
#endif
  float cloudSunDot=dot(cloudN,uSun);
  float topReach=0.12;
  float cloudLit=clamp((dot(cloudNormal,uSun)+topReach)/(1.0+topReach),0.0,1.0)
    *smoothstep(-topReach,0.03,cloudSunDot);
  // Powder (Schneider 2015): thin cloud with the sun behind the viewer looks
  // grey, thick cores bright. Toward the sun the effect fades.
  float powder=mix(1.0,1.0-exp(-cloudTau*1.6),0.65*(0.5+0.5*dot(toViewer,uSun)));
  // Long reddened path at the terminator: warm tops and pink thin edges.
  float twilight=1.0-smoothstep(-0.06,0.07,cloudSunDot);
  vec3 warm=mix(vec3(1.0),mix(vec3(1.0,0.7,0.45),vec3(1.0,0.55,0.6),(1.0-cloud)*smoothstep(0.02,-0.06,cloudSunDot)),twilight*min(uAirDensity,1.0));
  vec3 cloudSunlight=airTint(cloudSunDot,0.35*min(uAirDensity,1.0))*warm*shadow*gradeExposure();
  // Cloud tops see the sky, not the ground's blue skylight term. Keep the
  // world's gentle fill grade without painting a blue belt at the terminator.
  vec3 cloudAmbient=gradeFill(vec3(0.032*uAmbient));
  cloudAmbient=mix(vec3(dot(cloudAmbient,vec3(0.2126,0.7152,0.0722))),cloudAmbient,0.25);
  vec3 cloudColour=uCloudTint*vec3(0.97,0.98,1.0)*(cloudAmbient+cloudLit*1.5*powder*cloudSunlight);
  // Forward-scattered silver on thin edges when looking toward the sun.
  float silver=cloudPhase(dot(toViewer,-uSun),0.65)*exp(-cloudTau*0.7)*smoothstep(-0.05,0.1,cloudSunDot);
  cloudColour+=uCloudTint*cloudSunlight*silver*3.0;
`
