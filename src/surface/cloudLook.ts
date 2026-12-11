import { lookLiteral } from './lookTuning.js'
import { weatherSimSampling } from './weatherSim.js'

/*
 * Surface side of the simulated weather (weatherSim.ts). Still one pass on the
 * planet sphere: the cloud at each pixel is read where the view ray crosses the
 * cloud-top shell (parallax), its cast shadow where the sun ray crosses it, and
 * its tops are lit from a smooth height read from a coarser mip of the same
 * texture. Thresholds, ragged edges and fine detail stay per pixel, so clouds
 * keep crisp edges at any magnification.
 *
 * With the cloudshape feature (the default) the fine detail is round domes on
 * three scales that break thin cloud into cumulus and lump the tops of decks;
 * opacity follows the cloud's albedo, so thickness reads as brightness; tops
 * are shaded by a short march toward the sun over the smooth height
 * (self-shadowing), and close up each puff casts its own shadow. The cirrus
 * feature adds a thin fibrous veil higher up, from the same snapshot.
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
const float CLOUD_CELLS=5.2, CLOUD_BREAKUP=0.2, CLOUD_OPACITY=100.0, CLOUD_HEIGHT=0.008, CLOUD_MARCH=0.006;
const float CIRRUS_TOP=0.012, CIRRUS_PARALLAX_LIMIT=0.03, CIRRUS_FIBRES=110.0, CIRRUS_OPACITY=0.32;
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
#ifdef PLANET_CLOUD_SHAPE
// The cloud detail budget: the fine extras (third dome octave, the long sun
// march, per-puff shadows) only on high and only with the cloudfine feature.
#if defined(PLANET_CLOUD_FINE) || PLANET_DETAIL_LAYERS < 3
#define CLOUD_LAYERS PLANET_DETAIL_LAYERS
#else
#define CLOUD_LAYERS 2
#endif
/** Round domes, the tops of convective cells: overlapping spherical caps on a
 * jittered lattice (the 2x2x2 cells around p; jitter and radius are bounded so
 * no other cell reaches it), meeting in creases. Returns the tallest cap's
 * height less its mean and the horizontal part of its unit normal in p. Fades
 * to the mean before a dome is smaller than a pixel. */
vec4 cloudDomes(vec3 p, float frequency, float footprint) {
  float fade=1.0-smoothstep(0.12,0.35,footprint*frequency);
  if(fade<=0.0) return vec4(0.0);
  vec3 q=p*frequency,base=floor(q-0.5);
  float height=0.0;
  vec3 tilt=vec3(0.0);
  for(int k=0;k<8;k++) {
    vec3 cell=base+vec3(k&1,(k>>1)&1,k>>2);
    uint h=forgeHashU(forgeCell(cell));
    vec3 r=q-cell-0.25-vec3(h&255u,(h>>8u)&255u,(h>>16u)&255u)*(0.5/255.0);
    float radius=0.45+0.3*float(h>>24u)/255.0;
    float cap=radius*radius-dot(r,r);
    if(cap>height*height) {
      height=sqrt(cap);
      tilt=r/radius;
    }
  }
  return vec4(height-0.38,tilt)*fade;
}
/** Cloud above the planet direction n, less the threshold (negative in clear
 * sky), for a pixel spanning \`footprint\` street units. Uses no screen
 * derivatives, so it may run inside a branch. detail.x is the per-pixel relief
 * (domes positive, creases negative), detail.yzw the lean of the domes in
 * street coordinates, for lighting the tops. */
float cloudWeather(vec3 n, float lift, float footprint, out vec4 detail) {
  vec3 wind=weatherFrame(n);
  vec3 p=cloudStreets(wind);
  float threshold=cloudThreshold();
  // The texture holds the pattern down to a few texels; its next octave is
  // evaluated here so edges stay sharp when magnified.
  float weather=weatherField(wind)+lift+cloudDetail(CLOUD_TURN3*p+2.3,8.21,footprint)*0.1;
  // Domes on three scales, round on the sphere (without the streets' stretch)
  // and warped once so outlines are lobed, not circles. Thick cores keep
  // gentle relief; thin cloud and the edges of masses break up along the
  // creases into cells, lobes and small puffs.
  vec3 q=vec3(p.x,p.y*(1.0/1.65),p.z);
  q=CLOUD_TURN*q+(vec3(terrainNoise(q*3.1+1.7),terrainNoise(q*3.1-4.1),terrainNoise(q*3.1+8.3))-0.5)*(0.6/CLOUD_CELLS);
  vec4 puffs=cloudDomes(q,CLOUD_CELLS,footprint)+cloudDomes(CLOUD_TURN*q+3.1,CLOUD_CELLS*2.37,footprint)*0.7;
#if CLOUD_LAYERS >= 3
  puffs+=cloudDomes(CLOUD_TURN2*q-5.8,CLOUD_CELLS*5.31,footprint)*0.45;
#endif
  float above=weather-threshold;
  float thin=1.0-smoothstep(0.0,0.14,above);
  float amount=mix(0.06,CLOUD_BREAKUP,thin);
  // Creases may clear any cloud; domes only add where cloud already is, so
  // detail never makes cloud in clear sky.
  float add=puffs.x<0.0?1.0:smoothstep(0.0,0.05,above);
  // Inside thick cloud the domes come and go by region, so decks are not one
  // even lattice of cells.
  float lumpy=thin+(1.0-thin)*0.35*smoothstep(0.35,0.75,terrainNoise(q*0.9-2.6));
  detail=vec4(puffs.x*thin,puffs.yzw*CLOUD_TURN*lumpy);
  return above+puffs.x*amount*add;
}
float cloudDensity(vec3 n, float lift, out float feather, out vec4 detail) {
  feather=0.012;
  detail=vec4(0.0);
  if(uClouds<=0.0) return 0.0;
  vec3 p=cloudStreets(weatherFrame(n));
  float weather=cloudWeather(n,lift,max(length(dFdx(p)),length(dFdy(p))),detail);
  // Feather only the disappearing edge, about a pixel wide.
  feather=max(0.012,fwidth(weather));
  return max(0.0,weather);
}
float cloudDensity(vec3 n, float lift, out float feather) {
  vec4 detail;
  return cloudDensity(n,lift,feather,detail);
}
#else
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
#endif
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
 * blocks of screen-space slopes. Amplitudes and fades match cloudDensity's. */
vec3 cloudDetailSlope(vec3 n, int octaves) {
  vec3 p=cloudStreets(weatherFrame(n));
  float footprint=max(length(dFdx(p)),length(dFdy(p)));
  // d/dp of a*(N((M*p+c)*k)-0.5) is a*k*transpose(M)*grad N; noised() returns 2*grad N.
  vec3 g=(noised((CLOUD_TURN3*p+2.3)*8.21).yzw*CLOUD_TURN3)*(0.5*8.21*0.1*(1.0-smoothstep(0.18,0.65,footprint*8.21)));
  if(octaves>1) g+=(noised((CLOUD_TURN2*p+5.8)*16.47).yzw*CLOUD_TURN2)*(0.5*16.47*0.03*(1.0-smoothstep(0.1,0.3,footprint*16.47)));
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
  float cloudFeather;
#ifdef PLANET_CLOUD_SHAPE
  vec4 cloudRelief;
  float cloudDense=cloudDensity(cloudN,cloudLiftHere,cloudFeather,cloudRelief);
#else
  float cloudDense=cloudDensity(cloudN,cloudLiftHere,cloudFeather);
#endif
  float cloudCover=smoothstep(0.0,cloudFeather,cloudDense)*smoothstep(0.0,0.08,uClouds);
  float cloudTau=cloudDense*12.0*cloudCover;
#ifdef PLANET_CLOUD_SHAPE
  // A crisp edge, then thickness: thin cloud reflects less (two-stream albedo
  // R = tau/(tau+c)) and the ground shows through it, dimmed on the way down
  // and up again. Over the ground that is opacity 1-(1-R)^2 with colour
  // R/opacity = 1/(2-R), so thickness reads as brightness, not one white.
  float cloudOptical=cloudDense*CLOUD_OPACITY;
  float cloudAlbedo=cloudOptical/(cloudOptical+6.0);
  float cloud=cloudCover*cloudAlbedo*(2.0-cloudAlbedo)*uCloudAmount;
  cloudAlbedo=1.0/(2.0-cloudAlbedo);
#else
  float cloud=(1.0-exp(-cloudTau))*uCloudAmount;
#endif
  // Mip level where one weather texel spans about a pixel; lighting and
  // shadow read coarser than that, so their slopes stay smooth.
  float cloudLod=max(log2(surfaceFootprint/WEATHER_TEXEL),0.0);
#if defined(PLANET_CIRRUS) && PLANET_DETAIL_LAYERS >= 2
  // Cirrus: a thin veil high above, from the same snapshot. It spreads round
  // the margins of large systems (a coarse mip of the field) and is combed
  // into fibres along the wind by averaging fine noise down the wind.
  float cirrusParallax=cloudShellDistance(n,toViewer,CIRRUS_TOP);
  cirrusParallax=CIRRUS_PARALLAX_LIMIT*(1.0-exp(-cirrusParallax/CIRRUS_PARALLAX_LIMIT));
  vec3 cirrusN=normalize(n+toViewer*cirrusParallax);
  vec3 cirrusW=weatherFrame(cirrusN);
  float cirrusBroad=weatherNear(cirrusW,4.5)-cloudThreshold();
  float cirrusFade=1.0-smoothstep(0.15,0.4,surfaceFootprint*CIRRUS_FIBRES);
  float cirrusCover=smoothstep(-0.14,-0.04,cirrusBroad)*cirrusFade*smoothstep(0.0,0.25,uClouds);
  float cirrus=0.0;
  if(cirrusCover>0.0) {
    vec3 cirrusWind=weatherWind(cirrusW);
    vec3 along=cirrusWind-cirrusW*dot(cirrusWind,cirrusW);
    along=along*(0.9/(CIRRUS_FIBRES*max(length(along),1e-3)));
    vec3 cp=cirrusW*CIRRUS_FIBRES+uCloudSeed*1.7;
    float fibres=0.0;
    for(int i=-2;i<=2;i++) fibres+=terrainNoise(cp+along*CIRRUS_FIBRES*float(i));
    fibres=fibres*0.2+(terrainNoise(cirrusW*CIRRUS_FIBRES*0.23-uCloudSeed)-0.5)*0.5;
    cirrus=smoothstep(0.5,0.72,fibres)*cirrusCover*CIRRUS_OPACITY;
  }
  float cloudLow=cloud;
  cloud=1.0-(1.0-cloud)*(1.0-cirrus);
  cloudTau+=cirrus*2.0;
#endif
  // The cast shadow: cloud where the sun ray crosses the cloud-top shell, as
  // thick as the cloud it stands for and fading where only thin cloud lies.
  vec3 shadowN=normalize(n+uSun*min(cloudShellDistance(n,uSun,CLOUD_TOP),CLOUD_SHADOW_REACH));
  float shadowDense=max(0.0,weatherNear(weatherFrame(shadowN),cloudLod+1.0)+cloudLiftHere-cloudThreshold()-0.015);
  float shadowTau=shadowDense*7.0*smoothstep(0.0,0.08,uClouds);
#if defined(PLANET_CLOUD_SHAPE) && CLOUD_LAYERS >= 2 && (defined(PLANET_CLOUD_FINE) || PLANET_DETAIL_LAYERS < 3)
  // Close up, cast the per-pixel cloud itself, so each puff drops its own
  // shadow. The branch is coherent: the footprint varies smoothly on screen.
  vec3 cloudStreetPoint=cloudStreets(weatherFrame(cloudN));
  float cloudFootprint=max(length(dFdx(cloudStreetPoint)),length(dFdy(cloudStreetPoint)));
  float sharpShadow=1.0-smoothstep(0.08,0.16,cloudFootprint*CLOUD_CELLS);
  if(sharpShadow>0.0&&uClouds>0.0) {
    vec4 shadowRelief;
    float shadowCloud=max(0.0,cloudWeather(shadowN,cloudLiftHere,cloudFootprint,shadowRelief));
    shadowTau=mix(shadowTau,min(shadowCloud*CLOUD_OPACITY*0.08,6.0)*smoothstep(0.0,0.08,uClouds),sharpShadow);
  }
#endif
  // Some skylight still reaches shadowed ground.
  float cloudGroundLight=mix(1.0,exp(-shadowTau*0.6),${lookLiteral('cloudShadow', '0.72')}*uCloudAmount);
  // Specular sunlight must cross both paths, without the diffuse skylight floor.
  float cloudGlintTransmission=exp(-shadowTau-cloudTau);
`

export const cloudLookShading = () => /* glsl */ `
#ifdef PLANET_CLOUD_SHAPE
  float cloudSunDot=dot(cloudN,uSun);
  // The sun's heading along the deck. Only the slope toward it changes how a top is lit.
  vec3 sunAlong=uSun-cloudN*cloudSunDot;
  float sunAlongLength=length(sunAlong);
  sunAlong*=1.0/max(sunAlongLength,1e-4);
  float cloudDepth=0.0;
  vec3 cloudNormal=n;
#if PLANET_DETAIL_LAYERS >= 2
  // Smooth tops from a coarser mip, sloped over a fixed distance on the sphere.
  float topLod=cloudLod+1.5,topStep=WEATHER_TEXEL*exp2(topLod);
  float top=cloudTop(cloudN,topLod,cloudLiftHere);
  float topRise=(cloudTop(normalize(cloudN+sunAlong*topStep),topLod,cloudLiftHere)-top)/topStep;
  // Self-shadowing: march toward the sun over the top height, reading coarser
  // mips farther out (a cone), and sum how far the sun ray runs below other tops.
  float climb=cloudSunDot/max(sunAlongLength,0.05)/CLOUD_HEIGHT,marched=0.0;
  for(int i=0;i<(CLOUD_LAYERS>=3?4:2);i++) {
    float d=CLOUD_MARCH*exp2(float(i));
    float h=cloudTop(normalize(cloudN+sunAlong*d),max(topLod,log2(d/WEATHER_TEXEL)),cloudLiftHere);
    cloudDepth+=max(0.0,h-top-d*climb)*(d-marched)/CLOUD_MARCH;
    marched=d;
  }
  // Domes lean their normals out from their centres.
  vec3 domeTilt=vec3(cloudRelief.y*uCloudDrift.x+cloudRelief.w*uCloudDrift.y,cloudRelief.z,-cloudRelief.y*uCloudDrift.y+cloudRelief.w*uCloudDrift.x);
  domeTilt-=cloudN*dot(domeTilt,cloudN);
  cloudNormal=normalize(n-sunAlong*topRise*${lookLiteral('cloudRelief', '0.012')}+domeTilt*${lookLiteral('cloudRelief', '0.8')});
#endif
  float topReach=0.12;
  float cloudLit=clamp((dot(cloudNormal,uSun)+topReach)/(1.0+topReach),0.0,1.0)*smoothstep(-topReach,0.03,cloudSunDot);
  // Light through other cloud: a sharp lobe and a soft multiply-scattered one
  // (Wrenninge 2013), so shaded cloud stays grey rather than black.
  float cloudShade=0.6*exp(-cloudDepth*1.6)+0.4*exp(-cloudDepth*0.4);
  // Creases between domes see less sky and less scattered light.
  // Creases between domes see less sky and less scattered light.
  float crease=1.0+clamp(cloudRelief.x,-0.4,0.4)*0.35*smoothstep(0.0,0.1,cloudDense);
  float powder=mix(1.0,1.0-exp(-cloudTau*1.6),0.3*(0.5+0.5*dot(toViewer,uSun)))*cloudAlbedo;
  float twilight=1.0-smoothstep(-0.06,0.07,cloudSunDot);
  vec3 warm=mix(vec3(1.0),mix(vec3(1.0,0.7,0.45),vec3(1.0,0.55,0.6),(1.0-cloud)*smoothstep(0.02,-0.06,cloudSunDot)),twilight*min(uAirDensity,1.0));
  vec3 cloudSunlight=airTint(cloudSunDot,0.35*min(uAirDensity,1.0))*warm*shadow*gradeExposure();
  vec3 skyTint=mix(vec3(1.0),uAirScatter/max(dot(uAirScatter,vec3(0.3333)),1e-3),0.35*min(uAirDensity,1.0));
  // Night: only the sky's faint fill, darker and bluer than by day.
  vec3 cloudAmbient=gradeFill(vec3(0.02*uAmbient));
  cloudAmbient=dot(cloudAmbient,vec3(0.2126,0.7152,0.0722))*mix(vec3(1.0),skyTint,1.0);
  // Shaded parts are lit by the sky and by light scattered in from sunlit cloud.
  float cloudDaylight=smoothstep(-0.08,0.15,cloudSunDot);
  vec3 cloudColour=uCloudTint*vec3(0.97,0.98,1.0)*crease*(cloudAmbient
    +cloudSunlight*(cloudLit*cloudShade*1.7*powder+(1.0-cloudShade)*0.35*cloudDaylight*skyTint));
#else
  // Tops: a smooth height field, its slope taken from three texture reads a
  // fixed distance apart on the sphere rather than from 2x2 pixel blocks, which
  // print a dot grid into steep storm cores.
#if PLANET_DETAIL_LAYERS >= 2
  float topLod=cloudLod+1.5,topStep=WEATHER_TEXEL*exp2(topLod);
  vec3 topEast=normalize(cross(abs(cloudN.y)<0.9?vec3(0.0,1.0,0.0):vec3(1.0,0.0,0.0),cloudN)),topNorth=cross(cloudN,topEast);
  float top=cloudTop(cloudN,topLod,cloudLiftHere);
  vec2 topSlope=vec2(cloudTop(normalize(cloudN+topEast*topStep),topLod,cloudLiftHere)-top,
                     cloudTop(normalize(cloudN+topNorth*topStep),topLod,cloudLiftHere)-top)/topStep;
  // Billows on the tops: exact slopes of the per-pixel detail, two octaves on
  // high and one on medium.
  vec3 billowSlope=cloudDetailSlope(cloudN,PLANET_DETAIL_LAYERS>=3?2:1)*smoothstep(0.0,0.15,cloudDense);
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
#endif
  // Forward-scattered silver on thin edges when looking toward the sun.
  float silver=cloudPhase(dot(toViewer,-uSun),0.65)*exp(-cloudTau*0.7)*smoothstep(-0.05,0.1,cloudSunDot);
  cloudColour+=uCloudTint*cloudSunlight*silver*3.0;
#if defined(PLANET_CIRRUS) && PLANET_DETAIL_LAYERS >= 2
  // Cirrus over the low cloud: sunlit a little longer, as it is higher.
  float cirrusSunDot=dot(cirrusN,uSun);
  vec3 cirrusColour=uCloudTint*(cloudAmbient+airTint(cirrusSunDot,0.3*min(uAirDensity,1.0))*shadow*gradeExposure()
    *1.3*smoothstep(-0.12,0.08,cirrusSunDot)*(1.0+silver*2.0));
  cloudColour=(cirrusColour*cirrus+cloudColour*cloudLow*(1.0-cirrus))/max(cloud,1e-4);
#endif
`
