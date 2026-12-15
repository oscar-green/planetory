import { lookLiteral } from './lookTuning.js'
import { weatherSimSampling } from './weatherSim.js'

/*
 * Surface side of the simulated weather (weatherSim.ts). Still one pass on the
 * planet sphere: the cloud at each pixel is read where the view ray crosses the
 * cloud-top shell (parallax), its cast shadow where the sun ray crosses it, and
 * its tops are lit from a smooth height read from a coarser mip of the same
 * texture. Thresholds, ragged edges and fine billows stay per pixel, so clouds
 * keep crisp edges at any magnification. Max integrates the view and sun
 * paths through the layer.
 *
 * Expects the solid planet shader's helpers: terrainNoise, noised, airTint and
 * gradeFill and gradeExposure.
 */

/** Fine billows inside existing cloud only: they shape its interior and tops
 * but never create cloud in clear sky. Both octaves fade before they become
 * smaller than a pixel. */
export const weatherFineDetail = /* glsl */ `
  float billows=cloudDetail(CLOUD_TURN2*p+5.8,16.47,footprint*0.5)*0.09+cloudDetail(turn*p-9.2,32.99,footprint*0.5)*0.045;
  weather+=billows*smoothstep(threshold,threshold+0.08,weather);
`

/** Replaces cloudSampling when the weather texture is the source. */
export const weatherCloudSampling = /* glsl */ `
${weatherSimSampling}
// Cloud tops sit a little above the ground (planet radius 1). Exaggerated over
// Earth's ~0.002 so parallax and shadows read at presentation scale.
const mat3 CLOUD_TURN=mat3(0.0,0.8,0.6,-0.8,0.36,-0.48,-0.6,-0.48,0.64);
const mat3 CLOUD_TURN2=CLOUD_TURN*CLOUD_TURN, CLOUD_TURN3=CLOUD_TURN2*CLOUD_TURN;
const float CLOUD_TOP=0.0055, CLOUD_SHADOW_REACH=0.03, CLOUD_PARALLAX_LIMIT=0.016;
// The authored cover, swung slowly through cloudier and clearer periods.
float cloudThreshold() { return mix(0.59,0.37,clamp(uClouds*uCloudSwing,0.0,1.0)); }
float cloudDetail(vec3 p, float frequency, float footprint) {
  float fade=1.0-smoothstep(0.18,0.65,footprint*frequency);
  return (terrainNoise(p*frequency)-0.5)*fade;
}
/** Weather-frame point to the coordinates the fine detail is defined in. */
vec3 cloudStreets(vec3 w) {
  return vec3(w.x,w.y*1.65,w.z)*15.0+uCloudSeed;
}
/** Cloud above the planet direction n, minus the threshold: the texture plus a
 * per-pixel lift, then ragged edges and fine billows. */
float cloudDensity(vec3 n, float lift, out float feather) {
  feather=0.012;
  if(uClouds<=0.0) return 0.0;
  vec3 wind=weatherFrame(n);
  vec3 p=cloudStreets(wind);
  float footprint=max(length(dFdx(p)),length(dFdy(p)));
  mat3 turn=CLOUD_TURN;
  // The texture holds the pattern down to a few texels; its next octave is
  // evaluated here so edges stay sharp when magnified.
  float weather=weatherField(wind)+lift+cloudDetail(CLOUD_TURN3*p+2.3,8.21,footprint)*0.1;
  float threshold=cloudThreshold();
  // Ragged, eroded edges where masses thin out; cores stay solid. This comes
  // before the fine billows, which only ever add inside existing cloud.
  // Evaluate derivatives for every fragment before masking the edge. A
  // divergent branch here gives thin twilight edges unstable dark holes.
  float erosion=max(0.0,cloudDetail(turn*p*1.7+3.1,12.3,footprint));
  float edgeBand=1.0-smoothstep(threshold,threshold+0.1,weather);
  weather-=edgeBand*erosion*0.22;
  // Feather only the disappearing edge, measured before the fine billows so
  // they can only add density, never sharpen an edge into new cloud.
  feather=max(0.012,fwidth(weather));
  ${weatherFineDetail}
  return max(0.0,weather-threshold);
}
float cloudsAt(vec3 n) {
  float feather;
  float density=cloudDensity(n,0.0,feather);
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
float cloudTop(vec3 n, float lod, float lift) {
  float rise=weatherNear(weatherFrame(n),lod)+lift-cloudThreshold()+0.03;
  return 1.0-exp(-(rise+sqrt(rise*rise+0.003))*2.5);
}
/** Planet-frame slope of the per-pixel detail octaves on cloud tops, from the
 * noise's exact gradient, so close-up billows are lit without the 2x2 pixel
 * blocks of screen-space slopes. Fine slopes fade before the density. */
vec3 cloudDetailSlope(vec3 n, float footprint) {
  vec3 p=cloudStreets(weatherFrame(n));
  // d/dp of a*(N((M*p+c)*k)-0.5) is a*k*transpose(M)*grad N; noised() returns 2*grad N.
  vec3 g=(noised((CLOUD_TURN3*p+2.3)*8.21).yzw*CLOUD_TURN3)*(0.5*8.21*0.1*(1.0-smoothstep(0.18,0.65,footprint*8.21)));
#ifdef PLANET_BILLOWS
  // Follow the same two billows as the density. A lit slope needs more
  // pixels than the density itself, especially on the stretched limb.
  float fine=1.0-smoothstep(0.10,0.33,footprint*16.47);
  if(fine>0.0) g+=(noised((CLOUD_TURN2*p+5.8)*16.47).yzw*CLOUD_TURN2)*(0.5*16.47*0.048*fine);
  float micro=1.0-smoothstep(0.10,0.33,footprint*32.99);
  if(PLANET_DETAIL_LAYERS>=3 && micro>0.0) g+=(noised((CLOUD_TURN*p-9.2)*32.99).yzw*CLOUD_TURN)*(0.5*32.99*0.016*micro);
#else
  if(PLANET_DETAIL_LAYERS>=3) g+=(noised((CLOUD_TURN2*p+5.8)*16.47).yzw*CLOUD_TURN2)*(0.5*16.47*0.03*(1.0-smoothstep(0.1,0.3,footprint*16.47)));
#endif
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
#if defined(PLANET_MAX) && defined(PLANET_CLOUD_LIGHT)
// Lift the same drifting weather into a layer with a low flat base and
// rising towers. Distances are in planet radii, extinction per layer depth.
const float CLOUD_BASE=0.0012, CLOUD_DEPTH=0.008;
float cloudExtinction(vec3 point, float lift, float lod, float footprint) {
  float radius=length(point);
  float z=(radius-1.0-CLOUD_BASE)/CLOUD_DEPTH;
  vec3 wind=weatherFrame(point/radius);
  vec3 p=cloudStreets(wind);
  float excess=weatherNear(wind,lod)+lift-cloudThreshold();
  // Shear the small billows with height. Keep the larger weather features
  // anchored to the simulated column, including on the sun path.
  excess+=cloudDetail(CLOUD_TURN3*p+2.3,8.21,footprint)*0.1;
#ifdef PLANET_BILLOWS
  vec3 billow=CLOUD_TURN2*p+5.8+z*vec3(0.038,-0.05,0.024);
  excess+=cloudDetail(billow,16.47,footprint)*0.095+cloudDetail(CLOUD_TURN*billow,33.0,footprint)*0.05;
#endif
  float depth=0.22+0.78*(1.0-exp(-max(excess,0.0)*6.0));
  float layer=smoothstep(0.0,0.09,z)*(1.0-smoothstep(depth-0.18,depth+0.03,z));
  return layer*max(excess,0.0)*15.0/max(depth,0.25);
}
// Trace both the cast shadow and the light reaching an interior sample.
float cloudSunDepth(vec3 point, float lift, float lod, float footprint) {
  float r=length(point);
  float span=min(CLOUD_SHADOW_REACH,r*cloudShellDistance(point/r,uSun,(1.0+CLOUD_BASE+CLOUD_DEPTH)/r-1.0));
  float ds=span/8.0, sum=0.0;
  for(int j=0;j<8;j++)
    sum+=cloudExtinction(point+uSun*((float(j)+0.5)*ds),lift,lod,footprint);
  return sum*ds/CLOUD_DEPTH;
}
// Front-to-back integration. Weight the lighting by the fraction of light
// scattered toward the camera at each step, excluding hidden layers.
vec2 cloudVolume(vec3 n, float lift, float lod, float footprint, float cover) {
  float start=cloudShellDistance(n,toViewer,CLOUD_BASE+CLOUD_DEPTH);
  float end=cloudShellDistance(n,toViewer,CLOUD_BASE);
  float ds=(start-end)/16.0;
  float tau=0.0,lit=0.0;
  for(int i=0;i<16;i++) {
    vec3 point=n+toViewer*(start-(float(i)+0.5)*ds);
    float stepTau=cloudExtinction(point,lift,lod,footprint)*cover*ds/CLOUD_DEPTH;
    if(stepTau>0.0 && dot(point,uSun)>-0.12) {
      float sunDepth=cloudSunDepth(point,lift,lod,footprint)*cover;
      lit+=exp(-tau)*(1.0-exp(-stepTau))*exp(-sunDepth*0.85);
    }
    tau+=stepTau;
  }
  return vec2(tau,lit/max(1.0-exp(-tau),0.0001));
}
#endif
`

/**
 * Replaces the solid shader's cloud evaluation. Defines `cloud` (opacity) and
 * `cloudGroundLight` (direct sun reaching the ground through cloud shadow).
 * Reads the ground's `sunDot` and `diffuse`.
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
#ifdef PLANET_MAX
  float cloudCover=smoothstep(0.0,0.08,uClouds);
  // Filter by pixel area at cloud height to retain detail along the short
  // axis of the stretched footprint near the limb.
  vec3 shell=n+toViewer*cloudShellDistance(n,toViewer,CLOUD_TOP);
  float cloudPixel=sqrt(length(cross(dFdx(shell),dFdy(shell))));
  float cloudLod=max(log2(max(cloudPixel,1e-7)/WEATHER_TEXEL),0.0);
  float cloudFootprint=cloudPixel*17.0;
  vec2 volume=vec2(0.0);
  float shadowTau=0.0;
  if(cloudCover*uCloudAmount>0.0) {
    volume=cloudVolume(n,cloudLiftHere,cloudLod,cloudFootprint,cloudCover);
    if(diffuse>0.0||sunDot>0.0)
      shadowTau=cloudSunDepth(n,cloudLiftHere,cloudLod,cloudFootprint)*cloudCover;
  }
  float cloudTau=volume.x;
  float cloudDense=cloudTau/12.0;
#else
  float cloudLod=max(log2(surfaceFootprint/WEATHER_TEXEL),0.0);
  float cloudFeather;
  float cloudDense=cloudDensity(cloudN,cloudLiftHere,cloudFeather);
  float cloudTau=cloudDense*12.0*smoothstep(0.0,cloudFeather,cloudDense)*smoothstep(0.0,0.08,uClouds);
  // The cast shadow: cloud where the sun ray crosses the cloud-top shell, as
  // thick as the cloud it stands for and fading where only thin cloud lies.
  // Ground no direct sun reaches (no diffuse light, no glint) does not need it.
  float shadowDense=0.0;
  if(diffuse>0.0||sunDot>0.0) {
    vec3 shadowN=normalize(n+uSun*min(cloudShellDistance(n,uSun,CLOUD_TOP),CLOUD_SHADOW_REACH));
    shadowDense=max(0.0,weatherNear(weatherFrame(shadowN),cloudLod+1.0)+cloudLiftHere-cloudThreshold()-0.015);
  }
  float shadowTau=shadowDense*7.0*smoothstep(0.0,0.08,uClouds);
#endif
  float cloud=(1.0-exp(-cloudTau))*uCloudAmount;
  // Some skylight still reaches shadowed ground.
  float cloudGroundLight=mix(1.0,exp(-shadowTau*0.6),${lookLiteral('cloudShadow', '0.72')}*uCloudAmount);
  // Specular sunlight must cross both paths, without the diffuse skylight floor.
  float cloudGlintTransmission=exp(-shadowTau-cloudTau);
`

export const cloudLookShading = () => /* glsl */ `
  vec3 cloudColour=vec3(0.0);
#ifdef PLANET_MAX
  float cloudStreetFootprint=cloudFootprint;
#elif PLANET_DETAIL_LAYERS >= 2
  // The billows' footprint, measured where every pixel of the quad still runs.
  vec3 cloudStreetPoint=cloudStreets(weatherFrame(cloudN));
  float cloudStreetFootprint=max(length(dFdx(cloudStreetPoint)),length(dFdy(cloudStreetPoint)));
#endif
  // Only cloud that shows is lit: skip the top reads and noise gradients in clear sky.
  if(cloud>0.001) {
  float cloudSunDot=dot(cloudN,uSun);
  float topReach=0.12;
  vec3 cloudNormal=n;
#if PLANET_DETAIL_LAYERS >= 2
  // Tops: a smooth height field, its slope taken from three texture reads a
  // fixed distance apart on the sphere rather than from 2x2 pixel blocks, which
  // print a dot grid into steep storm cores. Tops the sun is below get no
  // direct light, so they skip it.
  if(cloudSunDot>-topReach) {
  vec3 topEast=normalize(cross(abs(cloudN.y)<0.9?vec3(0.0,1.0,0.0):vec3(1.0,0.0,0.0),cloudN)),topNorth=cross(cloudN,topEast);
#ifdef PLANET_MAX
  float topLod=cloudLod+0.35,topStep=WEATHER_TEXEL*exp2(topLod)*0.65;
  vec2 topSlope=vec2(cloudTop(normalize(cloudN+topEast*topStep),topLod,cloudLiftHere)-cloudTop(normalize(cloudN-topEast*topStep),topLod,cloudLiftHere),
                     cloudTop(normalize(cloudN+topNorth*topStep),topLod,cloudLiftHere)-cloudTop(normalize(cloudN-topNorth*topStep),topLod,cloudLiftHere))/(2.0*topStep);
#else
  float topLod=cloudLod+1.5,topStep=WEATHER_TEXEL*exp2(topLod);
  float top=cloudTop(cloudN,topLod,cloudLiftHere);
  vec2 topSlope=vec2(cloudTop(normalize(cloudN+topEast*topStep),topLod,cloudLiftHere)-top,
                     cloudTop(normalize(cloudN+topNorth*topStep),topLod,cloudLiftHere)-top)/topStep;
#endif
  // Billows on the tops follow the weather frame as the cloud drifts.
  vec3 billowSlope=cloudDetailSlope(cloudN,cloudStreetFootprint)*smoothstep(0.0,0.15,cloudDense);
  cloudNormal=normalize(n-(topEast*topSlope.x+topNorth*topSlope.y)*${lookLiteral('cloudRelief', '0.012')}-billowSlope*${lookLiteral('cloudRelief', '0.005')});
  }
#endif
  float cloudLit=clamp((dot(cloudNormal,uSun)+topReach)/(1.0+topReach),0.0,1.0)
    *smoothstep(-topReach,0.03,cloudSunDot);
  // Powder (Schneider 2015): thin cloud with the sun behind the viewer looks
  // grey, thick cores bright. Toward the sun the effect fades.
  float powder=mix(1.0,1.0-exp(-cloudTau*1.6),0.65*(0.5+0.5*dot(toViewer,uSun)));
  // Long reddened path at the terminator: warm tops and pink thin edges.
  float twilight=1.0-smoothstep(-0.06,0.07,cloudSunDot);
  vec3 warm=mix(vec3(1.0),mix(vec3(1.0,0.7,0.45),vec3(1.0,0.55,0.6),(1.0-cloud)*smoothstep(0.02,-0.06,cloudSunDot)),twilight*min(uAirDensity,1.0));
  vec3 cloudSunlight=airTint(cloudSunDot,0.35*min(uAirDensity,1.0))*warm*shadow*gradeExposure();
  // Cloud tops see the sky, not the ground's blue skylight term: at night only
  // the sky's faint fill, darker than by day and tinted by the air's scatter.
  vec3 skyTint=mix(vec3(1.0),uAirScatter/max(dot(uAirScatter,vec3(0.3333)),1e-3),0.35*min(uAirDensity,1.0));
  vec3 cloudAmbient=dot(gradeFill(vec3(0.02*uAmbient)),vec3(0.2126,0.7152,0.0722))*skyTint;
#ifdef PLANET_MAX
  // Direct light on sun-facing towers, diffuse sky in their shadowed folds.
  float indirect=clamp(1.0-volume.y,0.0,1.0);
  vec3 direct=cloudLit*1.5*powder*cloudSunlight*(1.0-0.64*indirect);
  cloudColour=uCloudTint*(vec3(0.97,0.98,1.0)*direct+cloudAmbient*(0.24+0.33*smoothstep(0.0,4.0,cloudTau))
    +skyTint*cloudSunlight*max(cloudSunDot,0.0)*0.23*indirect);
#else
  cloudColour=uCloudTint*vec3(0.97,0.98,1.0)*(cloudAmbient+cloudLit*1.5*powder*cloudSunlight);
#endif
  // Forward-scattered silver on thin edges when looking toward the sun.
  float silver=cloudPhase(dot(toViewer,-uSun),0.65)*exp(-cloudTau*0.7)*smoothstep(-0.05,0.1,cloudSunDot);
  cloudColour+=uCloudTint*cloudSunlight*silver*3.0;
  }
`
