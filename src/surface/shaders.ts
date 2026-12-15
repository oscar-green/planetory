import { surfaceSampling, surfaceDetail, surfaceNoise } from './sampling.js'
import { cloudSampling } from './clouds.js'
import { cloudLookEvaluation, cloudLookShading, weatherCloudSampling } from './cloudLook.js'
import { latticeFbm, latticeNoiseCorners, surfaceNoiseLookup } from './detailNoise.js'
import { auroraSampling } from './aurora.js'
import { surfaceAir } from './atmosphere.js'
import { cityLightSampling, nightSampling, seaGlowSampling, solidNightEmission } from './nightSide.js'
import { lavaEmission, lavaSampling } from './lava.js'
import { worldLookSampling } from './worldLooks.js'
import { FORGE_NOISE_CORNERS, forgeNoise } from './procedural/noise.js'
import { biomeDetailSampling } from './biomeDetail.js'
import { oceanSampling } from './ocean.js'
import { solidAirComposite, solidAirLight } from './airScattering.js'
import { planetGradeSampling } from './planetGrade.js'
import { landDetailSampling } from './landDetail.js'
import { colourSampling } from './style.js'
import { planetOutput, planetSurfaceOutput } from './output.js'
import { planetFeature } from './features.js'
import { lookLiteral } from './lookTuning.js'

/** Cosmetic albedo only. Resolved ridges retain their original lattice values.
 * The unresolved mean is measured from the shared seeded cosmetic lattice. */
export const SOLID_RIDGE_FILTER = Object.freeze({ start: 0.65, end: 1.3, mean: 0.669 })
/** GLSL source for cosmetic solid ridge lighting: the fade, measured outside any branch. */
export const solidRidgeShading = /* glsl */ `
  vec3 ridgePoint=n*155.0+field.gbr*2.0;
  float ridgeFootprint=max(length(dFdx(ridgePoint)),length(dFdy(ridgePoint)));
  float ridgeFade=1.0-smoothstep(${SOLID_RIDGE_FILTER.start.toFixed(6)},${SOLID_RIDGE_FILTER.end.toFixed(6)},ridgeFootprint);
`
/** The ridges themselves, on land only. */
const solidRidges = /* glsl */ `
    float ridges=mix(${SOLID_RIDGE_FILTER.mean.toFixed(6)},1.0-abs(terrainNoise(ridgePoint)*2.0-1.0),ridgeFade);
`

// The logdepthbuf chunks are empty unless the host's renderer uses a logarithmic depth buffer.
export const planetVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDirection, vWorldNormal, vVicinityPos;
uniform mat4 uVicinityFrame;
void main() {
  vDirection=normalize(position);
  vWorldNormal=normalize(mat3(modelMatrix)*normal);
  // The system's own frame, where its shadows are solved.
  vVicinityPos=(uVicinityFrame*(modelMatrix*vec4(position,1.0))).xyz;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
  #include <logdepthbuf_vertex>
}`

const common = (night: boolean) => /* glsl */ `
uniform sampler2D uField, uBiomes;
uniform highp sampler3D uSurfaceNoiseCorners;
uniform vec3 uSun, uOcean, uSnow, uSand, uRock;
/** Where the camera is, in the planet's frame and radii (w 1), or the direction toward an orthographic one (w 0). */
uniform vec4 uViewer;
/** Unit vector from the fragment toward the camera, set at the top of main. */
vec3 toViewer;
uniform float uSea, uTar, uWarmth, uAmbient;
varying vec3 vDirection, vWorldNormal;
${colourSampling}
vec2 sphereUv(vec3 n) {
  float horizontal=length(n.xz);
  return vec2(horizontal<1e-7?0.5:atan(n.z,n.x)/6.28318530718+0.5,atan(n.y,horizontal)/3.14159265359+0.5);
}
${surfaceSampling}
${surfaceDetail.replace(surfaceNoise, surfaceNoiseLookup)}
${forgeNoise.replace(FORGE_NOISE_CORNERS, latticeNoiseCorners)}
${latticeFbm}
${biomeDetailSampling}
#if PLANET_DETAIL_LAYERS >= 3
#define PLANET_RELIEF_OCTAVES 9
#elif PLANET_DETAIL_LAYERS == 2
#define PLANET_RELIEF_OCTAVES 6
#else
#define PLANET_RELIEF_OCTAVES 4
#endif
#define RELIEF_GAIN ${lookLiteral('reliefGain', '1.3')}
#define RELIEF_CAP ${lookLiteral('reliefCap', '0.9')}
#ifdef PLANET_WEATHER
${weatherCloudSampling}
#else
${cloudSampling}
#endif
${worldLookSampling}
${landDetailSampling()}
${surfaceAir}
${solidAirLight}
${planetGradeSampling}
${oceanSampling()}
${night ? nightSampling + auroraSampling + cityLightSampling + seaGlowSampling + lavaSampling : ''}
/** Night fill: skyglow tinted by the air rather than neutral grey, scaled by the world's ambient, plus the lit sky's light. */
vec3 nightFill(float level) {
  return gradeFill(level*uAmbient*mix(vec3(1.0),uAirScatter/max(dot(uAirScatter,vec3(0.3333)),1e-3),0.45*min(uAirDensity,1.0)))
    +groundSkylight(dot(normalize(vDirection),uSun));
}
/** Integral of the beach profile: full sand to 0.0035 above the sea, none past 0.0077. */
float beachIntegral(float a) {
  const float full=0.0035,end=0.0077;
  float ramp=clamp(a-full,0.0,end-full);
  return clamp(a,0.0,full)+ramp-ramp*ramp/(2.0*(end-full));
}
/** The beach's share of the land in a pixel spanning \`width\` of height around \`altitude\`. */
float beachCover(float altitude, float width) {
  float low=max(altitude-width*0.5,0.0),high=max(altitude+width*0.5,low+1e-6);
  return (beachIntegral(high)-beachIntegral(low))/(high-low);
}
#ifdef PLANET_RELIEF
/** A slope in field units per texel (east, north) as a tangent vector in field units per radian. */
vec3 slopeVector(vec3 n, vec2 slopeTexel) {
  vec2 size=vec2(textureSize(uField,0));
  float across=length(n.xz);
  vec3 east=landEast(n),north=cross(east,n);
  // The rows pinch toward the poles, where east-west slopes are unreliable.
  vec2 slope=slopeTexel*size*vec2(1.0/(6.28318530718*max(across,0.05)),1.0/3.14159265359);
  return (east*slope.x+north*slope.y)*smoothstep(0.02,0.08,across);
}
/**
 * Normal from the height's slope in field units per texel (east, north).
 * Ranges are only a few texels wide, so their flanks are far steeper than the
 * hills around them: steep tilts are compressed toward a cap and gentle ones
 * lifted, so flanks keep some light and plains are not flat at midday.
 */
vec3 reliefNormal(vec3 n, vec2 slopeTexel, float strength, vec3 fine) {
  vec3 tilt=slopeVector(n,slopeTexel)*strength*RELIEF_GAIN+fine;
  // A soft clamp: proportional below the cap, approaching it above.
  float t=length(tilt)/RELIEF_CAP;
  return normalize(n-tilt*inversesqrt(1.0+t*t));
}
#endif
vec3 bumpNormal(vec3 n, float h, float strength) {
  vec3 dx=dFdx(n),dy=dFdy(n),r1=cross(dy,n),r2=cross(n,dx);
  float det=dot(dx,r1);
  return normalize(abs(det)*n-strength*sign(det)*(dFdx(h)*r1+dFdy(h)*r2));
}
`

export function solidFragment() {
  const night = planetFeature('night')
  return /* glsl */ `
${common(night)}
// SHADOW_DECLARATIONS
${planetOutput}
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  vec3 n=normalize(vDirection);
  toViewer=normalize(uViewer.xyz-n*uViewer.w);
  vec2 uv=sphereUv(n);
  vec4 field,biome;
  sampleCubicPair(uField,uBiomes,uv,field,biome);
  // This is the only land/water decision. All quality tiers use the same texels,
  // explicit B-spline reconstruction and sea level as the CPU placement sampler.
  float h=sampleGeographyField(uv).r;
#ifdef PLANET_RELIEF
  vec2 fieldSlope=geographyGradient(uv);
  vec3 fieldSlopeVector=slopeVector(n,fieldSlope);
#else
  vec3 fieldSlopeVector=vec3(0.0);
#endif
  float heightWidth=fwidth(h);
  float coast=smoothstep(uSea-max(0.0007,heightWidth),uSea+max(0.0007,heightWidth),h);
  float surfaceFootprint=max(length(dFdx(n)),length(dFdy(n)));
  float altitude=h-uSea;
  // Sand, surf and reflections share a ragged wet edge. Scale its reach
  // by slope (about 0.8 field cells) and taper back to the original height
  // on either side. Placement, drainage and relief keep the canonical coast.
  float shoreHeight=h;
  float reach=clamp(length(fieldSlopeVector)*0.005,0.008,0.045);
  float fringe=(1.0-smoothstep(0.4*reach,reach,abs(altitude)))*(1.0-biome.a);
  if(fringe>0.0 && forgeOctaveFade(150.0,surfaceFootprint)>0.0) {
    // Fix the divisor at the full five octaves' weight so zooming out
    // drops the finest inlets without enlarging the remaining ones.
    float grain=latticeFbm(n+uCloudSeed*0.1+3.0,150.0,5,0.68,surfaceFootprint,2.671);
    shoreHeight+=grain*reach*fringe;
  }
  float shoreWidth=max(0.0007,fwidth(shoreHeight));
  float dryShore=smoothstep(uSea-shoreWidth,uSea+shoreWidth,shoreHeight);
  // Open water away from the surf uses neither the fine detail nor the shore pattern.
  bool showLand=coast>0.0||dryShore>0.0;
  bool shoreOrLand=showLand||shoreHeight>uSea-0.004;
  float detail=shoreOrLand?terrainDetail(n,field.gbr,surfaceFootprint):0.5;
  ${solidRidgeShading}
#ifdef PLANET_RIVERS
  // Lakes, river-fed moisture and carved valleys (landDetail.ts); open ocean needs none.
  vec4 landWater=h>uSea-0.07?sampleLandWater(uv):vec4(0.0);
  vec3 landWet=vec3(0.0);
#endif
  // Beaches come and go along the shore instead of outlining every coast.
  float shoreVariation=shoreOrLand?smoothstep(0.42,0.62,terrainNoise(n*34.0+field.gbr)):0.0;
  // Snowfields are recognised by their biome colour; frozen seas by the ice channel.
  float snowfield=1.0-smoothstep(0.08,0.3,distance(biome.rgb,uSnow));
  // Screen widths for biome edges, measured here: derivatives are undefined
  // inside the land-only branch below, whose edge is every coastline.
  float landAltitudeWidth=heightWidth/(1.0-uSea);
  // The height one pixel spans, isotropic so it does not change as a coast turns on screen.
  float beachFootprint=max(length(vec2(dFdx(shoreHeight),dFdy(shoreHeight))),1e-5);
  vec3 biomeMinimum=vec3(landAltitudeWidth*uClimate.z+fwidth(n.y)*uClimate.y*1.7+surfaceFootprint*0.7,
    fwidth(field.g),landAltitudeWidth)*0.75;
  vec3 land=vec3(0.0),landRelief=vec3(0.0);
  float terrainLift=0.0;
  vec4 landIce=vec4(0.0);
  vec3 lavaLight=vec3(0.0);
  float lavaPool=0.0;
  // Land detail is skipped where the pixel is entirely water.
  if(showLand) {
    // Crisp, climate-driven biome edges and variation inside each biome, over
    // the canonical colour (see biomeDetail.ts). Ice and the land/water decision
    // keep the exact canonical sample; fractal detail fades below a pixel.
    float biomeFine=latticeFbm(n+uCloudSeed*0.3+41.0,30.0,PLANET_RELIEF_OCTAVES,0.65,surfaceFootprint)*2.0;
    float biomeVariation=latticeFbm(n+uCloudSeed*0.3-23.0,9.0,4,0.5,surfaceFootprint);
#ifdef PLANET_EROSION
    // Gullies carved down the broad slopes, strongest on rugged ranges (landDetail.ts).
    float mountains,creases;
    vec3 broad;
    vec4 hills=landErosion(n,uv,altitude,detail,biome.a,field.g,surfaceFootprint,fieldSlopeVector,mountains,creases,broad);
#endif
    // Ground that gathers water is greener at a biome edge: river corridors,
    // valley floors and gully floors; ridges and crests are drier.
    vec2 terrainClimate=vec2(0.0);
#ifdef PLANET_ECOTONES
#ifdef PLANET_RIVERS
    terrainClimate.x+=landWater.g*0.2+landWater.b*0.4;
#endif
#ifdef PLANET_EROSION
    terrainClimate+=vec2(-hills.x*0.08-creases*0.05*mountains,hills.x*0.03);
#endif
#endif
    vec3 biomeColour=detailedBiomeColour(biome.rgb,n,h,field.g,field.b,biomeFine,biomeVariation,biomeMinimum,terrainClimate);
${solidRidges}    land=biomeColour*(0.80+detail*0.36+ridges*0.10);
    // Broad colour variation breaks flat biome patches: brightness and a slight
    // warm/cool shift at continental and regional scales. Colour only.
    float macro=terrainNoise(n*5.0+field.gbr*0.4)*0.6+terrainNoise(n*17.0+3.1)*0.4;
    float shift=terrainNoise(n*9.0-7.7)-0.5;
    land*=(0.86+macro*0.28)*vec3(1.0+shift*0.14,1.0,1.0-shift*0.14);
    // Screen-resolution relief from analytic-derivative noise: eroded mountains
    // on high ground, low hills elsewhere. Its gradient is exact, so it lights
    // crisply without the streaks of differentiating the 8-bit lattice.
#ifdef PLANET_EROSION
    land*=1.0+hills.x*0.1*(0.4+mountains);
    landRelief=hills.yzw*(0.004+0.016*mountains)*0.6;
    // Desert strata and bare rock follow the broad slopes, not every gully wall.
    vec3 broadRelief=broad*(0.004+0.016*mountains);
    land=desertSurface(land,n,altitude,field.g,surfaceFootprint,broadRelief,vec4(hills.x,broad*0.5),biomeFine*0.5);
    vec4 rockSnow=landRockSnow(altitude,detail,mountains,creases,hills.x,broadRelief-n*dot(broadRelief,n),biome.a);
    float steep=rockSnow.z;
    land=mix(land,uRock*(0.65+macro*0.4+detail*0.3+hills.x*0.25),rockSnow.x);
    // Sediment and plants gather in gully floors; spurs catch more light.
    land*=(1.0+smoothstep(0.0,0.5,creases)*0.1*mountains)*mix(vec3(1.0),vec3(0.82,0.86,0.8),smoothstep(0.0,-0.5,creases)*mountains*uVegetation);
    float peakSnow=rockSnow.y;
    // Ice sheets keep their outcrops on high ground only, not on every rugged slope.
    float iceRelief=hills.x*0.6+smoothstep(0.06,0.3,altitude+detail*0.03)*0.35+steep*0.8;
    terrainLift=hills.x*(0.004+0.016*mountains)*30.0;
#else
    vec4 hills=erodedd(n+uCloudSeed*0.7+17.0,7.0,PLANET_RELIEF_OCTAVES,surfaceFootprint);
    float mountains=smoothstep(0.06,0.3,altitude+detail*0.03);
    land*=1.0+hills.x*0.1*(0.4+mountains);
    landRelief=hills.yzw*(0.004+0.016*mountains);
    land=desertSurface(land,n,altitude,field.g,surfaceFootprint,landRelief,hills,biomeFine*0.5);
    // Highlands lean toward the world's own rock colour, keeping its character;
    // steep flanks show bare rock.
    float steep=length(landRelief-n*dot(landRelief,n))*3.0;
    float bareRock=max(smoothstep(0.2,0.34,altitude+detail*0.04)*0.3,smoothstep(0.18,0.42,steep)*0.55*mountains*uBiomeDetail);
    land=mix(land,uRock*(0.65+macro*0.4+detail*0.3+hills.x*0.25),bareRock);
    // The snow line rises with the world's warmth: hot worlds keep bare peaks.
    float snowLine=0.37+max(0.0,uWarmth-0.85)*0.9;
    float peakSnow=smoothstep(snowLine,snowLine+0.06,altitude+detail*0.05)*(1.0-biome.a);
    float iceRelief=hills.x*0.6+mountains*0.35+steep*0.8;
#endif
#ifdef PLANET_CRAGS
    vec4 crag=cragDetail(n,surfaceFootprint);
    float outcrop=mountains*smoothstep(0.01,0.18,steep);
    float rockiness=mix(0.005,0.017,outcrop)*(1.0-uDesert*(1.0-smoothstep(0.07,0.17,altitude)));
    landRelief+=crag.yzw*rockiness;
    // Open glades in forest and break up the grassland below. Let the
    // world's grass palette show through, with snow and beaches laid last.
    float growth=uVegetation*(1.0-biome.a)*(1.0-snowfield)*smoothstep(0.21,0.53,field.g);
    float glade=smoothstep(0.21,0.66,crag.x*0.52+0.38*biomeFine+hills.x*0.22);
    float forest=growth*smoothstep(0.46,0.74,field.g+biomeFine*0.12);
    float closeUp=1.0-smoothstep(0.00055,0.00125,surfaceFootprint);
    land=mix(land,uBiomePalette[4],0.105*glade*forest*closeUp);
    land*=1.0+closeUp*(crag.x*mix(0.052,0.224,growth)+0.3*growth*(detail-0.5));
#endif
    land=mix(land,uSnow,peakSnow);
    // Sand beaches on a thin band above the waterline, where it is not icy. The
    // band has a fixed height profile, box-filtered over the land part of the
    // pixel, so it thins into a tint when unresolved instead of sparkling.
    float beach=beachCover(shoreHeight-uSea,beachFootprint)*(1.0-biome.a);
    // Tar stains the bank in patches where a water world would show sand.
    float stain=clamp(0.54+biomeFine*0.56,0.0,0.94);
    land=mix(land,mix(uSand,PLANET_TAR_SHORE,uTar),beach*mix(shoreVariation*0.7,stain,uTar));
    landIce=glacierSurface(land,n,max(snowfield,peakSnow),iceRelief,1.0,surfaceFootprint);
#ifdef PLANET_RIVERS
    landIce.rgb=drainageSurface(landIce.rgb,n,uv,landWater,altitude,max(max(snowfield,peakSnow),biome.a),
      uDesert*max(smoothstep(0.32,0.12,field.g),1.0-uVegetation),surfaceFootprint,landWet,landRelief);
    landRelief*=1.0-max(landWet.x,landWet.y);
#endif
${night ? '    // Basalt flows, channels, lakes and vents over the land (lava.ts).\n    if(uLava>0.0) landIce.rgb=lavaSurface(landIce.rgb,n,uv,surfaceFootprint,lavaLight,lavaPool);' : ''}
    land=gradeLand(landIce.rgb,shift*0.35+(macro-0.5)*0.1,clamp(detail*0.7+hills.x*0.3,0.0,1.0));
  }
  vec3 water=vec3(0.0);
  vec4 seaIce=vec4(0.0);
  float seaIceAmount=biome.a;
#ifdef PLANET_OCEAN
  Sea sea=calmSea();
#endif
#ifdef PLANET_COST_SAVINGS
  // A pixel entirely on land shows none of the water.
  if(dryShore<1.0)
#endif
  {
  // A thin surf line that fades out before it would be smaller than a pixel.
  float surf=smoothstep(uSea-0.004,uSea-0.0005,shoreHeight)*(1.0-smoothstep(0.002,0.006,shoreWidth))*(0.6+0.4*detail)*shoreVariation;
#ifdef PLANET_OCEAN
  // Ocean colour by depth, temperature, biology and wind (ocean.ts).
  water=oceanWater(n,uv,shoreHeight,field.g,surf,surfaceFootprint,sea);
  seaIceAmount=seaIceCover(biome.a,n,surfaceFootprint);
#else
  float depth=smoothstep(uSea-0.12,uSea,shoreHeight);
  // Keep the authored ocean colour visible in deep basins as well as shelves:
  // dark abyss, mid-depth blue, then turquoise shallows over the shelves.
  water=mix(uOcean*vec3(0.2,0.24,0.3),uOcean*0.85,depth);
  // Broad currents and plankton blooms swirl through open water.
  vec3 swirl=n*6.0+vec3(terrainNoise(n*3.0+1.7),terrainNoise(n*3.0-4.4),terrainNoise(n*3.0+8.2))*1.6;
  float currents=smoothstep(0.55,0.85,terrainNoise(swirl))*smoothstep(uSea-0.2,uSea-0.05,shoreHeight);
  water=mix(water,uOcean*1.25+vec3(0.0,0.035,0.03),currents*0.35*(1.0-uTar));
  vec3 shallows=mix(uOcean*1.3,PLANET_SHELF*length(uOcean)*1.6,0.35);
  // Narrow shallow shelves make coastlines legible without creating new land.
  water=mix(water,shallows,smoothstep(uSea-0.026,uSea,shoreHeight)*0.7);
  water=mix(water,vec3(0.75,0.8,0.82),surf*0.18*(1.0-uTar));
  if(uTar>0.5) water=tarSurface(n,uSea-shoreHeight,surfaceFootprint).rgb;
#endif
  water=gradeWater(water,smoothstep(uSea-0.026,uSea,shoreHeight));
  water=mix(water,uSnow*0.8,seaIceAmount);
  seaIce=glacierSurface(water,n,seaIceAmount,0.0,0.0,surfaceFootprint);
  water=seaIce.rgb;
  }
  // Derive relief from the stable canonical height. Differentiating warped
  // cosmetic noise or hardware-filtered UNORM heights magnifies tiny steps into
  // hair-like streaks at close range. Fine detail belongs in albedo above.
  float reliefHeight=h;
#ifdef PLANET_RIVERS
  // Valleys carved by the drainage and flat lakes; only the lighting sees them.
  reliefHeight=landReliefHeight(h,landWater,landWet.y);
#endif
${night ? '  // Melt lies flat over carved valleys.\n  reliefHeight=mix(reliefHeight,h,lavaPool);' : ''}
#ifdef PLANET_LIMB_FIX
  // Toward the limb one pixel spans several field texels and the bump normal
  // turns to noise, a dotted dark rim: fade it out above about a texel.
  float bumpStrength=0.034*coast*(1.0-smoothstep(0.006,0.018,surfaceFootprint));
#else
  float bumpStrength=0.034*coast;
#endif
#ifdef PLANET_RELIEF
  // The exact slope of the shading height, not screen derivatives: those are
  // constant over each 2x2 pixel quad, so they step at grazing sun and depend
  // on how densely the planet is drawn.
  vec2 slopeTexel=fieldSlope;
#ifdef PLANET_RIVERS
  if(h>uSea-0.07) {
    // Valleys and lakes by forward differences over one texel of the water map.
    vec2 waterTexel=1.0/vec2(textureSize(uLandWater,0));
    slopeTexel=vec2(landReliefHeight(h+slopeTexel.x,sampleLandWater(uv+vec2(waterTexel.x,0.0)),landWet.y),
      landReliefHeight(h+slopeTexel.y,sampleLandWater(uv+vec2(0.0,waterTexel.y)),landWet.y))-reliefHeight;
  }
#endif
${night ? '  slopeTexel=mix(slopeTexel,fieldSlope,lavaPool);' : ''}
#endif
  vec3 reliefGrad=landRelief*coast*(1.0-biome.a*0.7)${night ? '*(1.0-lavaPool)' : ''};
#ifdef PLANET_RELIEF
  // Fine relief joins the broad slope under one cap, so the two never stack into a black flank.
  vec3 normal=reliefNormal(n,slopeTexel,bumpStrength,(reliefGrad-n*dot(reliefGrad,n))*3.0);
#else
  vec3 normal=bumpNormal(n,reliefHeight,bumpStrength);
  normal=normalize(normal-(reliefGrad-n*dot(reliefGrad,n))*3.0);
#endif
  // Air wraps light a little past the terminator and reddens it there.
  float wrap=groundWrap();
  float sunDot=dot(n,uSun),diffuse=clamp((dot(normal,uSun)+wrap)/(1.0+wrap),0.0,1.0);
  float shadow=1.0; // SHADOW_VALUE
  float terrainLight=1.0,terrainSky=1.0;
#ifdef PLANET_TERRAIN_SHADOWS
  // Mountains shade the ground near the terminator; valleys see less sky.
  vec2 terrain=terrainShadow(n,uv,uSun,terrainLift*coast,wrap);
  terrainLight=mix(0.4,1.0,terrain.x);
  terrainSky=1.0-terrain.y*0.35;
#endif
#ifdef PLANET_CLOUD_LIGHT
  ${cloudLookEvaluation()}
#else
  float cloud=cloudsAt(n)*uCloudAmount;
  float cloudGroundLight=1.0-cloud*0.24;
  float cloudGlintTransmission=1.0;
#endif
  vec3 sunlight=groundSunlight(sunDot)*gradeExposure();
  vec3 albedo=mix(water,land,dryShore);
  vec3 colour=albedo*(nightFill(0.058)*terrainSky+1.65*diffuse*shadow*terrainLight*cloudGroundLight*sunlight*gradeShadow(albedo,diffuse));
#ifdef PLANET_COST_SAVINGS
  // Glint and sky reflection only reach water and meltwater.
  if(dryShore<1.0||landIce.a>0.0)
#endif
  {
#ifdef PLANET_OCEAN
  colour+=oceanLight(n,sea,sunDot,sunlight,(1.0-dryShore)*(1.0-seaIceAmount),mix(seaIce.a,landIce.a,dryShore),shadow,cloud,cloudGlintTransmission);
#else

  vec3 halfway=normalize(uSun+toViewer);
  float fresnel=0.02+0.98*pow(1.0-max(0.0,dot(n,toViewer)),5.0);
  // Sharp sun glint plus a broad, wind-roughened glitter.
  float nh=max(0.0,dot(n,halfway));
  float glitter=pow(nh,18.0)*0.06*(0.5+terrainNoise(n*260.0)*(1.0-smoothstep(0.2,0.65,max(length(dFdx(n)),length(dFdy(n)))*260.0)));
  float glint=(pow(nh,150.0)*(0.18+fresnel)+glitter*(1.0-uTar*0.7))*max(0.0,sunDot);
#ifdef PLANET_CLOUD_LIGHT
  glint*=cloudGroundLight;
#endif
  // Tar is glossier than water, with a faint oily thin-film sheen.
  vec3 sheen=mix(vec3(1.0,0.91,0.74),0.6+0.4*cos(6.2832*(fresnel*2.5+vec3(0.0,0.33,0.67))),0.5*uTar);
  colour+=sheen*glint*(1.0+uTar*1.5)*(1.0-dryShore)*(1.0-biome.a)*shadow*(1.0-cloud);
  // Glacier meltwater catches the same glint.
  colour+=sheen*glint*mix(seaIce.a,landIce.a,dryShore)*0.8*shadow*(1.0-cloud);
  // Open water reflects the sky at grazing angles, tinted by the air.
  colour+=uAirScatter*min(uAirDensity,1.2)*fresnel*0.12*smoothstep(-0.05,0.3,sunDot)*(1.0-dryShore)*(1.0-biome.a)*(1.0-cloud);
#endif
  }
  // Dust storms veil the ground beneath the cloud layer.
  float dust=dustAt(n,field.g);
  if(dust>0.0) {
    vec3 dustLit=vec3(0.86,0.5,0.22)*0.8*(nightFill(0.058)+clamp((sunDot+wrap)/(1.0+wrap),0.0,1.0)*1.5*shadow*sunlight);
    colour=mix(colour,dustLit,dust*0.42);
  }
  // Composite the thin weather layer here. Clouds and their ground shadows
  // reuse one weather evaluation, with no second sphere or transparent overdraw.
#ifdef PLANET_CLOUD_LIGHT
  ${cloudLookShading()}
  float cloudOpacity=min(cloud,0.97);
#else
  vec3 cloudColour=mix(vec3(0.6,0.64,0.7),vec3(0.97,0.98,1.0),smoothstep(0.0,0.85,cloud));
  // High cloud tops stay sunlit a little past the ground terminator.
  float cloudWrap=wrap*2.5+0.03;
  float cloudLight=clamp((sunDot+cloudWrap)/(1.0+cloudWrap),0.0,1.0);
  cloudColour*=uCloudTint;
  // Rings and moons shade cloud tops too; the night/ambient fill stays intact.
  cloudColour*=nightFill(0.058)+cloudLight*1.45*shadow*sunlight;
  float cloudOpacity=cloud*0.76;
#endif
  float edge=smoothstep(0.0,0.14,dot(n,toViewer));
  gl_FragColor=vec4(planetDisplay(colour),1.0);
  // Clouds blend over the ground in display space, so translucent weather
  // does not turn into opaque white patches.
  if(cloud>0.001) gl_FragColor.rgb=mix(gl_FragColor.rgb,planetDisplay(cloudColour),cloudOpacity*edge);
  ${night ? lavaEmission + solidNightEmission : ''}
  ${solidAirComposite}
  ${night ? 'gl_FragColor.rgb+=auroraLight(n,true);' : ''}
  ${planetSurfaceOutput}
}`
}
