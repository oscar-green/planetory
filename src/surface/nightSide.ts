import * as THREE from 'three'
import { LIGHT_SCALE, ROAD_RANGE } from './settlements.js'

type Rgb = readonly [number, number, number]

/** Presentation only: night features never change geography or saved definitions. */
export type PlanetNight = Readonly<{
  /** Flash rate inside thick storm cells; 0 has none. */
  lightning: number
  /** Glowing fissures on dry land; 0 has none. */
  lava: number
  /** Bioluminescent shallow shelves and their strength; 0 has none. */
  shallows: Rgb
  shallowsStrength: number
  /** City lights along temperate coasts and lowlands, 0..1. */
  cities: number
  /** How city light gathers: 0 spreads it across towns and countryside, 1 packs it into dense cities. */
  clustering: number
}>

export const NO_NIGHT: PlanetNight = Object.freeze({
  lightning: 0,
  lava: 0,
  shallows: [0.1, 0.9, 0.8] as const,
  shallowsStrength: 0,
  cities: 0,
  clustering: 0.5,
})

export function night(options: Partial<PlanetNight>): PlanetNight {
  return Object.freeze({ ...NO_NIGHT, ...options })
}

/** Shared time wraps here; night motion only uses periodic functions of it. */
const NIGHT_PERIOD_SECONDS = 7200

export function nightUniforms(features: PlanetNight) {
  return {
    uShallowGlow: { value: new THREE.Vector4(...features.shallows, features.shallowsStrength) },
    uLightning: { value: features.lightning },
    uLava: { value: features.lava },
    uCities: { value: features.cities },
    uCityClustering: { value: features.clustering },
    uNightTime: { value: 0 },
  }
}

export const nightTime = (time: number) => ((time % NIGHT_PERIOD_SECONDS) + NIGHT_PERIOD_SECONDS) % NIGHT_PERIOD_SECONDS

/*
 * Emission is display-space light added under the air after a surface's own
 * output. Motion uses wrapped shared time, so every client sees the same night.
 */
export const nightSampling = /* glsl */ `
uniform vec4 uShallowGlow;
uniform float uLightning, uLava, uCities, uCityClustering, uNightTime;
/** 1 on the dark side, fading in just past the terminator. */
float nightSide(float sunDot) { return 1.0-smoothstep(-0.12,0.04,sunDot); }
float nightHash(vec3 p) { return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453); }
/*
 * Lightning comes from a few active thunderstorms rather than any cloud: a
 * coarse cell becomes a storm for a window of time, and only its core flashes.
 * Each strike is a few quick pulses with an afterglow that lingers about a
 * second, lighting the thick cloud around it from inside.
 */
const float STORM_WINDOW_SECONDS=90.0;
/** 0 on a lattice cell's faces, rising inside, so per-cell features never show seams. */
float cellInterior(vec3 p, float width) {
  vec3 f=fract(p),edge=min(f,1.0-f);
  return smoothstep(0.0,width,min(edge.x,min(edge.y,edge.z)));
}
float lightningFlash(vec3 n, float cloud) {
  if(uLightning<=0.0||cloud<0.45) return 0.0;
  vec3 coarse=n*7.0,stormCell=floor(coarse);
  float window=uNightTime/STORM_WINDOW_SECONDS+nightHash(stormCell+3.1);
  float slot=floor(window);
  // A few storm cells are active per window, more on stormy worlds.
  if(nightHash(stormCell+slot*1.37)>0.05*uLightning) return 0.0;
  // The storm sits where the cell meets the surface, not at its 3D middle.
  vec3 stormCentre=normalize(stormCell+0.5+(vec3(nightHash(stormCell+slot),nightHash(stormCell-slot),nightHash(stormCell+slot*2.1))-0.5)*0.4)*7.0;
  float core=smoothstep(0.45,0.1,length(coarse-stormCentre))*cellInterior(coarse,0.2);
  // Storms build and die away within their window.
  float life=sin(3.14159265*fract(window));
  if(core*life<0.02) return 0.0;
  vec3 grid=n*30.0,cell=floor(grid);
  float clock=uNightTime*0.8+nightHash(cell)*13.0,tick=floor(clock),t=fract(clock);
  float strike=step(0.86,nightHash(cell+tick*0.731));
  if(strike<=0.0) return 0.0;
  float pulses=max(exp(-pow(t/0.035,2.0)),max(exp(-pow((t-0.16)/0.03,2.0))*0.7,exp(-pow((t-0.3)/0.04,2.0))*0.5));
  float afterglow=exp(-t*3.2)*0.45;
  vec3 local=grid-normalize(cell+0.5)*30.0;
  float blob=exp(-dot(local,local)*5.0)*cellInterior(grid,0.25);
  return (pulses+afterglow)*blob*core*life*smoothstep(0.45,0.85,cloud);
}
`

/*
 * City lights from the settlement map the surface worker bakes
 * (settlements.ts): light density plus roads stored as local lines. The four
 * texels around a point are fetched once; density is filtered bilinearly and
 * each texel's road line is evaluated at the point, so roads stay thin when
 * magnified. Magnified light gathers into soft clusters and then point
 * lights, keeping its mean; unresolved roads spread to about a pixel at the
 * same total light, so nothing shimmers.
 */
export const cityLightSampling = /* glsl */ `
uniform highp sampler2D uSettlements;
vec3 cityLights(vec3 n, vec2 uv, float land, float footprint) {
  ivec2 size=textureSize(uSettlements,0);
  if(size.x<2) return vec3(0.0);
  vec2 p=uv*vec2(size)-0.5,cell=floor(p),f=p-cell;
  float cosLat=max(0.05,cos((uv.y-0.5)*3.14159265));
  // Pixel size in latitude texels.
  float texelsPerRadian=float(size.y)/3.14159265;
  float pixel=footprint*texelsPerRadian;
  float density=0.0,road=0.0;
  const float ROAD_HALF=0.07;
  float roadWidth=max(ROAD_HALF,pixel*0.75);
  for(int k=0;k<4;k++) {
    ivec2 o=ivec2(k&1,k>>1);
    ivec2 t=ivec2(cell)+o;
    float w=(o.x==1?f.x:1.0-f.x)*(o.y==1?f.y:1.0-f.y);
    vec4 s=texelFetch(uSettlements,ivec2((t.x%size.x+size.x)%size.x,clamp(t.y,0,size.y-1)),0);
    density+=s.r*s.r*w;
    if(s.g>0.0) {
      vec2 d=vec2((f.x-float(o.x))*cosLat,f.y-float(o.y));
      float angle=s.b*3.14159265*255.0/256.0;
      float offset=(s.g*255.0-128.0)/127.0*${ROAD_RANGE.toFixed(4)};
      float distance=abs(dot(d,vec2(-sin(angle),cos(angle)))-offset);
      road+=w*(1.0-smoothstep(0.0,roadWidth,distance))*(ROAD_HALF/roadWidth)*(0.5+1.2*s.a);
    }
  }
  // Clustering reshapes the baked light: packed into the cities that are
  // already bright, or spread into their surroundings, the small places and
  // the roadsides. The middle leaves the map as baked.
  float packed=uCityClustering*2.0-1.0;
  density=0.15*pow(density/0.15,pow(1.6,packed));
  road*=1.0-0.6*packed;
  float light=density*${(LIGHT_SCALE * 1.8).toFixed(4)};
  if(light+road<=0.001) return vec3(0.0);
  // Seen close, a metro's core is held below white so its blocks and lights show.
  light=mix(light,light/(1.0+light/1.5),1.0-smoothstep(0.15,0.6,pixel));
  // Magnified light gathers into clusters: three levels of a lognormal cascade,
  // each a smooth lumpy multiplier that averages one, so the mean holds and
  // every cluster has a bright middle and a soft edge rather than a cut-out.
  // Sparse light gathers hard into a few places; dense light only ripples.
  vec3 q=n*texelsPerRadian;
  // About a quarter stays as smooth glow, so clusters keep a halo.
  float halo=0.25-0.13*packed;
  float detail=light*(1.0-halo);
  float gather=mix(10.0,3.5,smoothstep(0.02,1.2,light))*(1.0+0.35*packed);
  float scale=1.6;
  mat3 turn=mat3(1.0);
  for(int k=0;k<3;k++) {
    float resolved=1.0-smoothstep(0.3,0.75,pixel*scale);
    if(resolved<=0.0) break;
    vec3 at=turn*q*scale;
    float noise=terrainNoise(at+float(k)*17.3)*0.7+terrainNoise(at*2.3-float(k)*5.1)*0.3-0.5;
    // The noise is near normal with deviation 0.145; subtracting half the variance keeps the mean at one.
    float strength=gather*resolved;
    detail*=exp(strength*noise-strength*strength*0.0105);
    scale*=3.0;turn=FORGE_TURN*turn;
  }
#if PLANET_DETAIL_LAYERS >= 2
  // Point lights where they are resolved; they average one.
  float points=1.0-smoothstep(0.25,0.6,pixel*6.0);
  if(points>0.0) {
    float spot=terrainNoise(q*6.0+3.3)*0.6+terrainNoise(q*15.0-1.7)*0.4;
    spot=spot*spot*spot*spot;
    detail*=mix(1.0,spot*14.0,points*0.8);
  }
#endif
  light=light*halo+detail;
  light*=land;
  // Sodium orange outskirts and roads, whiter where light is dense and in some districts.
  float white=smoothstep(0.55,0.8,terrainNoise(q*1.3+7.7))*0.7;
  vec3 colour=mix(PLANET_CITY_DIM,PLANET_CITY_BRIGHT,max(smoothstep(0.8,3.0,light),white));
  return colour*min(light,5.0)+PLANET_CITY_DIM*road*land;
}
`

/** Ground emission for solids: lava fissures, glowing shallows and lightning. */
export const solidNightEmission = /* glsl */ `
  float night=nightSide(sunDot);
  if(night>0.0) {
    vec3 glow=vec3(0.0);
    if(uLava>0.0) {
      // Ridged noise lines on dry, low land read as cooling fissures.
      float fissure=1.0-abs(terrainNoise(n*38.0+field.gbr*1.5)*2.0-1.0);
      float lava=smoothstep(0.86,0.97,fissure)*coast*(1.0-biome.a)*smoothstep(uSea+0.18,uSea+0.02,h);
      glow+=PLANET_LAVA*lava*uLava*0.75*(1.0-cloud);
    }
    if(uShallowGlow.a>0.0) {
      // Broad blooms across the shelves rather than a coastline outline.
      float shelf=smoothstep(uSea-0.07,uSea-0.02,h)*(1.0-coast)*(1.0-biome.a);
      float blooms=smoothstep(0.4,0.75,terrainNoise(n*11.0+3.7));
      glow+=uShallowGlow.rgb*shelf*blooms*uShallowGlow.a*0.6*(1.0-cloud*0.7);
    }
    glow+=vec3(0.72,0.82,1.0)*lightningFlash(n,cloud)*1.4;
    if(uCities>0.0) glow+=cityLights(n,uv,coast,surfaceFootprint)*(1.0-cloud*0.75)*uCities;
    gl_FragColor.rgb+=glow*night;
  }
`
