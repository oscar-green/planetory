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

/*
 * Bioluminescent seas. The plankton that colours the water by day blooms on the
 * ocean's current eddies (ocean.ts); by night the same blooms glow. They are
 * densest on shelves and in enclosed bays and seas, trail off the shelves along
 * the currents and thin offshore. Light flashes where the water is disturbed:
 * the surf, wind-roughened water and storms; calm water keeps a dim milky glow.
 *
 * The eddy field is read as a stream function, so filaments lie along its
 * contours, as tracers stirred by a flow do. Seen from orbit the blooms are a
 * soft milky sea; closer, filaments resolve and then sparkling points. Every
 * level multiplies the light by a pattern that averages one and fades in only
 * once resolved, so total light holds across zoom and nothing shimmers.
 */
export const seaGlowSampling = /* glsl */ `
const float SEA_GLOW_TURN=6.28318530718/${NIGHT_PERIOD_SECONDS.toFixed(1)};
/** Share of the ground around n that is land: high in bays and small seas. */
float glowEnclosure(vec3 n, float radius) {
  // Fixed offsets rather than a local frame, so nothing flips at the poles.
  float land=0.0;
  for(int k=0;k<6;k++) {
    vec3 offset=vec3(k==0?1.0:k==1?-1.0:0.0,k==2?1.0:k==3?-1.0:0.0,k==4?1.0:k==5?-1.0:0.0);
    vec3 d=normalize(n+offset*radius);
    land+=smoothstep(uSea-0.06,uSea+0.06,textureLod(uField,sphereUv(d),0.0).r);
  }
  return land/6.0;
}
#if PLANET_DETAIL_LAYERS >= 2
#define GLOW_EDDY_OCTAVES 4
#else
#define GLOW_EDDY_OCTAVES 2
#endif
/**
 * The ocean's current eddies (seaState in ocean.ts), evaluated from the same
 * lattice with float interpolation and an exact gradient: filtered 8-bit
 * lookups step when magnified, and thin fronts drawn on them would jag.
 * Returns the eddy and its gradient per radian.
 */
vec4 glowEddies(vec3 n, float footprint) {
  vec3 q=n*5.0+uCloudSeed*0.11;
  vec4 wx=noised(q*0.7+1.7),wy=noised(q*0.7-4.4),wz=noised(q*0.7+8.2);
  // terrainNoise is noised*0.5+0.5, so the warp is half of noised.
  q+=vec3(wx.x,wy.x,wz.x)*0.5*2.6;
  vec3 g=vec3(0.0);
  float sum=0.0,amplitude=1.0,norm=0.0,frequency=2.0;
  mat3 turn=mat3(1.0);
  for(int i=0;i<GLOW_EDDY_OCTAVES;i++) {
    float fade=forgeOctaveFade(frequency,footprint*12.0);
    vec4 v=noised(turn*q*frequency+float(i)*17.31);
    sum+=amplitude*fade*v.x;
    g+=amplitude*fade*frequency*(transpose(turn)*v.yzw);
    norm+=amplitude;
    amplitude*=0.55;frequency*=2.03;turn=FORGE_TURN*turn;
    if(fade<=0.0) break;
  }
  g/=norm;
  // Back through the warp to the sphere: q changes by 5 (I + 0.91 J) per radian.
  g=5.0*(g+0.91*(g.x*wx.yzw+g.y*wy.yzw+g.z*wz.yzw));
  return vec4(sum/norm,g-n*dot(g,n));
}
/**
 * Glow over open water: below is depth under sea level, wind the sea's wind
 * speed (m/s), surf the breaker line and landAround the glowEnclosure share.
 * cloud dims it; footprint is a pixel in radians.
 */
vec3 seaGlow(vec3 n, float below, float landAround, float surf, float wind, float cloud, float footprint) {
  // Open ocean far from any coast stays dark.
  if(below>0.14&&landAround<0.08) return vec3(0.0);
  float t=uNightTime*SEA_GLOW_TURN;
  vec4 eddies=glowEddies(n,footprint);
  float eddy=eddies.x,eddyWidth=length(eddies.yzw)*footprint;
  // Where plankton lives: over shelves and in bays, trailing off the shelves
  // along the eddies, with a thin wash that fades offshore.
  float shelf=1.0-smoothstep(0.0,0.02+0.12*smoothstep(-0.1,0.35,eddy),below);
  float enclosed=smoothstep(0.08,0.45,landAround);
  float habitat=max(shelf,enclosed);
  float plenty=mix(0.08*(1.0-smoothstep(0.07,0.14,below)),1.0,habitat);
  // The blooms: a milky wash, brighter swirls where the eddies turn, and thin
  // filaments along the fronts between them. Each filament is a contour of the
  // stream function; unresolved, it widens to a pixel at the same total light.
  float wobble=(terrainNoise(n*9.0+2.7)-0.5)*0.06;
  float swirls=mix(smoothstep(0.0,0.4,eddy),0.3,smoothstep(0.05,0.2,eddyWidth));
  float fronts=0.0;
  vec3 levels=vec3(0.05,-0.14,0.21),weights=vec3(1.0,0.7,0.55);
  for(int k=0;k<3;k++) {
    const float WIDTH=0.025;
    float wide=max(WIDTH,eddyWidth*1.6);
    float d=(eddy+wobble-levels[k])/wide;
    // Filaments come and go along their length.
    float run=smoothstep(0.25,0.6,terrainNoise(n*(5.0+float(k)*2.0)+float(k)*7.3));
    fronts+=exp(-d*d)*(WIDTH/wide)*weights[k]*run;
  }
  float density=(0.2+swirls*0.45+fronts*1.6)*plenty;
  // Sparks gather on the filaments, not in the milky wash between them.
  float sparkShare=fronts*1.6/(0.2+swirls*0.45+fronts*1.6);
  // Disturbed water flashes; calm water holds a dim milky glow.
  float stirred=0.45+0.9*smoothstep(4.0,17.0,wind);
  // Slow waves of brightness travel through the blooms.
  float wave=sin(terrainNoise(n*2.3+5.1)*7.0+terrainNoise(n*0.9-1.3)*5.0-t*96.0);
  float light=density*stirred*(0.7+0.3*wave);
  // Breakers: the surf line flares in sets as waves break along the shore.
  if(surf>0.0) {
    float sets=terrainNoise(n*140.0+vec3(cos(t*48.0),sin(t*48.0),0.0)*1.4);
    sets=mix(0.45,smoothstep(0.42,0.75,sets),1.0-smoothstep(0.25,0.6,footprint*140.0));
    light+=surf*sets*(0.03+habitat*0.6)*smoothstep(1.5,9.0,wind)*2.4;
  }
  if(light<0.002) return vec3(0.0);
  // What a cloud overhead sees: the blooms without their fine structure.
  // Magnified, the glow gathers into beads, then sparks that twinkle. Each
  // level averages one and fades in once resolved, so total light holds.
  float scale=60.0;
  for(int k=0;k<2;k++) {
    float beads=1.0-smoothstep(0.12,0.4,footprint*scale);
    if(beads<=0.0) break;
    // The noise is near normal with deviation 0.2; this keeps the mean at one.
    float g=(1.1-float(k)*0.3)*beads;
    light*=exp(g*(terrainNoise(n*scale+4.1+float(k)*9.3)-0.5)-g*g*0.0198);
    scale*=3.2;
  }
#if PLANET_DETAIL_LAYERS >= 2
  float sparks=(1.0-smoothstep(0.15,0.4,footprint*800.0))*sparkShare;
  if(sparks>0.0) {
    vec3 p=n*800.0,spin=vec3(cos(t*36.0),0.0,sin(t*36.0))*0.7;
    float spot=terrainNoise(p+spin)*0.6+terrainNoise(p*2.3-spin*1.6+3.3)*0.4;
    // About one texel in twenty sparks; dividing by that share keeps the mean.
    light*=mix(1.0,smoothstep(0.65,0.85,spot)/0.05,sparks*0.6);
  }
#endif
  // Bright cores lean pale and whiter; fringes keep the deep tint.
  vec3 deep=uShallowGlow.rgb;
  float top=max(deep.r,max(deep.g,deep.b));
  float strength=uShallowGlow.a*2.5;
  vec3 pale=mix(deep,vec3(top),0.6);
  float core=light*strength;
  vec3 ground=mix(deep*deep/max(top,0.05),pale,smoothstep(0.15,2.2,core))*core;
  // Cloud dims the light from the water below it.
  return ground*(1.0-cloud)*(1.0-cloud*0.5);
}
/** Cloud over glowing coastal water is softly lit from beneath, spilling past the shore. */
vec3 glowUnderCloud(float landAround, float cloud) {
  float near=(1.0-landAround)*smoothstep(0.0,0.35,landAround);
  return uShallowGlow.rgb*uShallowGlow.a*cloud*near*0.2;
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
    // One look at the coast around serves the blooms and the cloud above them.
    float landAround=uShallowGlow.a>0.0&&(coast<1.0||cloud>0.03)?glowEnclosure(n,0.08):1.0;
    if(landAround<1.0) glow+=glowUnderCloud(landAround,cloud);
    if(uShallowGlow.a>0.0&&coast<1.0&&seaIceAmount<1.0) {
#ifdef PLANET_OCEAN
      float glowWind=sea.speed;
#else
      float glowWind=6.0;
#endif
      float glowSurf=smoothstep(uSea-0.005,uSea-0.0005,h)*smoothstep(0.008,0.002,heightWidth);
      glow+=seaGlow(n,uSea-h,landAround,glowSurf,glowWind,cloud,surfaceFootprint)*(1.0-coast)*(1.0-seaIceAmount);
    }
    glow+=vec3(0.72,0.82,1.0)*lightningFlash(n,cloud)*1.4;
    if(uCities>0.0) glow+=cityLights(n,uv,coast,surfaceFootprint)*(1.0-cloud*0.75)*uCities;
    gl_FragColor.rgb+=glow*night;
  }
`
