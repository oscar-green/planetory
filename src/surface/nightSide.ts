import * as THREE from 'three'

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
  /** Experimental city lights along temperate coasts and lowlands, 0..1. */
  cities: number
}>

export const NO_NIGHT: PlanetNight = Object.freeze({
  lightning: 0,
  lava: 0,
  shallows: [0.1, 0.9, 0.8] as const,
  shallowsStrength: 0,
  cities: 0,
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
uniform float uLightning, uLava, uCities, uNightTime;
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
 * City lights, built like settlements rather than thresholded noise. Each of
 * four scales (metros, cities, towns, villages) places at most one settlement
 * per jittered cell, sized by a power law so most are small.
 *
 * Where they appear follows a density field, which is what makes them read as
 * a civilization: wandering corridors (roads, rail) string settlements into
 * chains, coasts and river valleys carry more of them, a low-frequency
 * development field leaves whole regions dark, and smaller settlements gather
 * around larger ones as suburbs and satellite towns. A settlement is cut to
 * the density under it, so it sprawls along its corridor instead of being
 * round. A settlement smaller than a pixel spreads to about a pixel at the
 * same total light instead of shimmering.
 */
export const cityLightSampling = /* glsl */ `
/** Distance, in noise units, from a wandering line where the noise crosses its middle. */
float settlementCorridor(vec3 p) { return abs(terrainNoise(p)*2.0-1.0); }
/** A corridor drawn as a road no thinner than a pixel, dimmed to keep its light. */
float settlementRoad(float corridor, float frequency, float footprint) {
  // About a kilometre across on an Earth-sized world.
  float thin=2200.0/frequency,sharpness=min(thin,0.4/(frequency*footprint));
  return exp(-corridor*sharpness)*sharpness/thin;
}
/** x: light, y: influence that draws smaller settlements nearby. */
vec2 settlementScale(vec3 n, float frequency, float density, float salt, float footprint, float prominence) {
  vec3 q=n*frequency,base=floor(q-0.5);
  vec2 sum=vec2(0.0);
  float pixel=footprint*frequency;
  // Unresolved scales blend to their mean glow instead of vanishing.
  float unresolved=smoothstep(0.2,0.45,pixel);
  float mean=density*prominence*0.03;
  if(unresolved>=1.0) return vec2(mean,0.0);
  for(int z=0;z<=1;z++) for(int y=0;y<=1;y++) for(int x=0;x<=1;x++) {
    vec3 cell=base+vec3(x,y,z);
    vec3 centre=cell+0.5+(forgeHash3(cell-salt)-0.5)*0.6;
    // Only seeds close to the sphere are settlements, so each stays inside
    // the cells visited from any point it lights.
    float off=length(centre)-frequency;
    if(abs(off)>0.25) continue;
    vec3 h=forgeHash3(cell+salt);
    // Density varies across a settlement, so it fades in rather than clipping.
    float exists=clamp((density-h.x)*5.0,0.0,1.0);
    if(exists<=0.0) continue;
    // Power-law sizes: mostly small places, a few large ones.
    float radius=0.035+0.22*pow(h.y,3.0);
    vec3 delta=q-centre*(frequency/(frequency+off));
    float d=length(delta);
    float window=1.0-smoothstep(0.3,0.45,d);
    if(window<=0.0) continue;
    window*=exists;
    // Irregular sprawl: the falloff is warped along the settlement's edge.
    vec3 local=delta/radius;
    float lobes=terrainNoise(local*1.7+h*31.0)*2.0-1.0;
    // A resolved place shows its fabric: bright arterials, dimmer blocks, and sprawl reaching out along the roads.
    float detail=smoothstep(2.0,8.0,radius/pixel);
    float fabric=0.0;
    if(detail>0.0) {
      float wide=1.0-abs(terrainNoise(local*2.1+h*17.0)*2.0-1.0),narrow=1.0-abs(terrainNoise(local*5.3-h*23.0)*2.0-1.0);
      fabric=max(pow(wide,7.0),0.7*pow(narrow,5.0))*detail;
    }
    float r=d/radius*(1.0+lobes*0.5-fabric*0.5);
    // Unresolved places keep their total light, spread over about a pixel.
    float spread=max(radius,pixel*0.7);
    float resolved=radius/spread;
    float rs=mix(d/spread,r,resolved*resolved);
    float core=exp(-rs*rs*3.0)*resolved*resolved;
    float sprawl=exp(-r*1.6)*0.35*(1.0-smoothstep(1.5,3.5,r))*resolved;
    sum.x+=(core+sprawl)*mix(1.0,0.5+fabric,detail)*(0.55+0.45*h.z)*prominence*window;
    sum.y=max(sum.y,exp(-d/(radius*4.0))*window);
  }
  return vec2(mix(sum.x,mean,unresolved),sum.y*(1.0-unresolved));
}
vec3 cityLights(vec3 n, float altitude, float snowfield, float ice, float moisture, float land, float riverside, float shore, float footprint) {
  float lowland=smoothstep(0.24,0.04,altitude);
  float habitable=land*(1.0-snowfield)*(1.0-ice)*max(smoothstep(0.16,0.36,moisture),riverside)*lowland;
  if(habitable<=0.01) return vec3(0.0);
  // Development: whole regions are busy or nearly empty.
  float developed=smoothstep(0.24,0.6,terrainNoise(n*3.1+19.7)*0.65+terrainNoise(n*7.3-3.3)*0.35);
  // Corridors wander: their noise is warped, and finer ones branch off.
  vec3 p=n+(vec3(terrainNoise(n*7.0+7.1),terrainNoise(n*7.0-13.3),terrainNoise(n*7.0+29.9))-0.5)*0.08;
  float trunkLine=settlementCorridor(p*4.3+11.0),routeLine=settlementCorridor(p*11.0-5.0),laneLine=settlementCorridor(p*31.0+2.0);
  float trunk=exp(-trunkLine*9.0),route=exp(-routeLine*8.0),lane=exp(-laneLine*7.0);
  // Lumpy at every scale, like population.
  float lumps=exp((terrainNoise(n*9.0+3.0)+terrainNoise(n*21.0-8.0)+terrainNoise(n*47.0+1.0)-1.5)*1.6);
  float settled=habitable*(0.12+0.88*developed);
  float density=settled*lumps*(0.7+1.8*trunk+1.2*route+1.2*shore+1.0*riverside);
  vec2 metros=settlementScale(n,14.0,0.8*density,3.1,footprint,1.8);
  vec2 cities=settlementScale(n,38.0,(0.3+0.7*metros.y)*(density+0.3*settled*lane),7.7,footprint,1.2);
  float near=max(metros.y,cities.y);
  vec2 towns=settlementScale(n,105.0,(0.2+0.7*near)*(density+0.6*settled*lane),13.3,footprint,0.7);
  near=max(near,towns.y*0.6);
  vec2 villages=settlementScale(n,290.0,(0.15+0.55*near)*(density+0.8*settled*lane),17.9,footprint,0.4);
  float light=metros.x+cities.x+towns.x+villages.x;
  // The roads themselves: faint between places, brighter on the way into one.
  near=max(near,villages.y*0.4);
  float beads=0.3+0.7*smoothstep(0.35,0.7,terrainNoise(p*170.0+9.0));
  light+=settled*beads*(settlementRoad(trunkLine,4.3,footprint)*(0.3+0.8*near)
    +settlementRoad(routeLine,11.0,footprint)*(0.2+0.8*near)+settlementRoad(laneLine,31.0,footprint)*(0.05+0.8*near));
  // Street-scale grain inside lit areas, only where it is resolved.
  float grain=mix(1.0,0.55+0.9*terrainNoise(n*1400.0-6.6),1.0-smoothstep(0.25,0.7,footprint*1400.0));
  light*=grain*smoothstep(0.0,0.25,habitable);
  // Sodium orange outskirts, whiter where light is dense.
  vec3 colour=mix(PLANET_CITY_DIM,PLANET_CITY_BRIGHT,smoothstep(0.4,1.6,light*2.5));
  return colour*min(light*2.5,3.0);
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
    if(uCities>0.0) {
#ifdef PLANET_RIVERS
      float riverside=smoothstep(0.25,0.7,landWater.g);
#else
      float riverside=0.0;
#endif
      // Distance to the sea from the height and its slope, in radians.
      float shore=smoothstep(0.03,0.004,altitude*surfaceFootprint/max(heightWidth,1e-6));
      glow+=cityLights(n,altitude,snowfield,biome.a,field.g,coast,riverside,shore,surfaceFootprint)*(1.0-cloud*0.75)*uCities;
    }
    gl_FragColor.rgb+=glow*night;
  }
`
