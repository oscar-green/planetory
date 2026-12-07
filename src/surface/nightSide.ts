import * as THREE from 'three'
import { GLOW_AGE_RANGE, GLOW_FLOW_RANGE } from './seaGlow.js'
import { LIGHT_SCALE, ROAD_RANGE } from './settlements.js'

type Rgb = readonly [number, number, number]

/** Presentation only: night features never change geography or saved definitions. */
export type PlanetNight = Readonly<{
  /** Flash rate inside thick storm cells; 0 has none. */
  lightning: number
  /** Glowing fissures on dry land; 0 has none. */
  lava: number
  /** Bioluminescent seas fed by the land's rivers, and their strength; 0 has none. */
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
 * Bioluminescent seas from the sea-glow map the surface worker bakes
 * (seaGlow.ts): the mean glow, fed by river runoff, carried along the coast
 * and held by sheltered, shallow water; the parcels' travel distance; and the
 * current. The mean holds at every distance. Magnified, it gathers into
 * streaks drawn out along the current, filaments and patches (a lognormal
 * cascade that averages one), and closest into sparks; tidal pulses run down
 * the plumes and along the coast on shared time. Pale where it is dense, the
 * deep glow colour at the fringes.
 */
export const seaGlowSampling = /* glsl */ `
uniform sampler2D uSeaGlow;
const float GLOW_TEXELS_PER_RADIAN=${(512 / Math.PI).toFixed(4)};
/** Cubic B-spline of the sea-glow map at level 0, so it may run inside branches. */
vec4 sampleSeaGlow(vec2 uv) {
  vec2 size=vec2(textureSize(uSeaGlow,0));
  vec2 p=uv*size-0.5,i=floor(p),f=fract(p);
  vec2 w0=pow(1.0-f,vec2(3.0))/6.0,w1=(3.0*f*f*f-6.0*f*f+4.0)/6.0;
  vec2 w2=(-3.0*f*f*f+3.0*f*f+3.0*f+1.0)/6.0,w3=f*f*f/6.0;
  vec2 g1=w2+w3,a=(i-0.5+w1/(w0+w1))/size,b=(i+1.5+w3/g1)/size;
  return mix(mix(textureLod(uSeaGlow,a,0.0),textureLod(uSeaGlow,vec2(b.x,a.y),0.0),g1.x),
    mix(textureLod(uSeaGlow,vec2(a.x,b.y),0.0),textureLod(uSeaGlow,b,0.0),g1.x),g1.y);
}
/** Soft glow over a few texels around uv, for the underside of cloud. */
float seaGlowHaze(vec2 uv) {
  float g=textureLod(uSeaGlow,uv,2.5).r;
  return g*g;
}
/** Two noise values for a displacement, centred on zero. */
vec2 glowStir(vec3 p) { return vec2(terrainNoise(p),terrainNoise(p+vec3(31.7,-17.3,9.1)))-0.5; }
/**
 * Glow light at n. water: open sea cover; river and lake: glowing inland water
 * (lake already weighted toward its shallow margins). Returns the glow colour
 * times its brightness.
 */
vec3 seaGlow(vec3 n, vec2 uv, float water, float river, float lake, float footprint) {
  float inland=river+lake;
  // A wide look first: stirring below may bring glow a few texels into this pixel.
  float near=textureLod(uSeaGlow,uv,2.0).r;
  if(near*near*water+inland<0.001) return vec3(0.0);
  float pixel=footprint*GLOW_TEXELS_PER_RADIAN;
  vec3 q=n*GLOW_TEXELS_PER_RADIAN;
  vec3 east=vec3(-n.z,0.0,n.x);
  east=dot(east,east)>1e-10?normalize(east):vec3(0.0,0.0,1.0);
  vec3 north=cross(n,east);
  float cosLat=max(0.1,sqrt(max(0.0,1.0-n.y*n.y)));
  // The plumes' heading here (or the current), in texels per step.
  vec4 here=sampleSeaGlow(uv);
  vec2 flow=(here.ba*2.0-1.0)*${GLOW_FLOW_RANGE.toFixed(3)};
  float speed=length(flow);
  vec2 along=speed>1e-4?flow/speed:vec2(0.0);
  float streaming=smoothstep(0.1,0.8,speed);
  // Eddies stir the baked plumes into tongues and fronts, and the current
  // draws them out into streaks, as ocean colour shows them. Displacement
  // moves light without making more of it, so the mean holds; the stirring
  // slowly turns on a closed loop through noise.
  float turnTime=6.2831853*uNightTime/900.0;
  vec3 loop=vec3(cos(turnTime),sin(turnTime),0.0)*0.8;
  vec2 stir=glowStir(q*0.07+loop+uCloudSeed*0.2)*7.0;
  stir+=glowStir(q*0.24-loop*1.3)*2.5*(1.0-smoothstep(0.6,1.6,pixel));
  stir+=along*(terrainNoise(q*0.16-loop)-0.5)*12.0*streaming;
  vec4 s=sampleSeaGlow(uv+vec2(stir.x/(6.2831853*cosLat),stir.y/3.14159265)/GLOW_TEXELS_PER_RADIAN);
  float mean=s.r*s.r*water;
  // Fronts: stirred water brighter than its surroundings gathers into tongues
  // with a crisp edge, the rest clears; about as much light either way.
  float local=textureLod(uSeaGlow,uv,3.0).r;
  local=local*local*water;
  float contrast=(mean-local)/(local*0.35+0.01);
  mean*=1.0+0.5*(1.0-smoothstep(0.25,1.0,pixel))*(2.0*smoothstep(-1.0,1.0,contrast)-1.0);
  float travel=s.g*${GLOW_AGE_RANGE.toFixed(1)};
  // Tidal pulses run down the plumes and drift along calm coasts.
  float drift=terrainNoise(q*0.045+uCloudSeed*0.3)*9.0;
  float tide=sin(6.2831853*(travel/18.0-uNightTime/50.0)+drift)*0.6+sin(6.2831853*uNightTime/137.0+drift*0.7)*0.4;
  float detail=mean*(1.0+0.35*tide)+lake;
  // Streaks along the plumes: noise averaged along the heading. It averages
  // one and fades before its cells are under about five pixels.
  float streaks=streaming*(1.0-smoothstep(0.1,0.25,pixel*0.4));
  if(streaks>0.0) {
    vec3 dir=(east*along.x+north*along.y)*1.6;
    vec3 at=q*0.4+loop*0.5+7.7;
    float z=(terrainNoise(at)+terrainNoise(at+dir)+terrainNoise(at-dir)+terrainNoise(at+dir*2.0)-2.0)*0.25/0.1;
    float strength=streaks*0.5;
    detail*=exp(strength*z-strength*strength*0.5);
  }
  // Patches, each level averaging one, faded before a lattice cell is under
  // about five pixels.
  float scale=1.2;
  mat3 turn=mat3(1.0);
  for(int k=0;k<2;k++) {
    float resolved=1.0-smoothstep(0.08,0.2,pixel*scale);
    if(resolved<=0.0) break;
    vec3 at=turn*q*scale+float(k)*13.7+loop;
    float noise=(terrainNoise(at)*0.65+terrainNoise(at*2.3+5.1)*0.35-0.5)/0.11;
    float strength=(k==0?0.35:0.25)*resolved;
    detail*=exp(strength*noise-strength*strength*0.5);
    scale*=3.2;turn=FORGE_TURN*turn;
  }
#if PLANET_DETAIL_LAYERS >= 2
  // Sparks where waves and wakes disturb the water, closest in; they average one.
  float sparks=1.0-smoothstep(0.25,0.6,pixel*6.0);
  if(sparks>0.0) {
    float spot=terrainNoise(q*6.0+3.3)*0.6+terrainNoise(q*15.0-1.7)*0.4;
    spot=spot*spot*spot*spot;
    detail*=mix(1.0,spot*14.0,sparks*0.7);
  }
#endif
  // Rivers glow faintly: threads that run on into the plumes.
  float total=detail+river*0.22*(1.0+0.25*tide);
  vec3 deep=uShallowGlow.rgb*uShallowGlow.rgb/max(max(uShallowGlow.r,max(uShallowGlow.g,uShallowGlow.b)),1e-3);
  vec3 pale=mix(uShallowGlow.rgb,vec3(1.0),0.55);
  vec3 colour=mix(deep,uShallowGlow.rgb,smoothstep(0.05,0.45,total));
  colour=mix(colour,pale,smoothstep(0.8,2.6,total));
  // Bright cores saturate softly instead of flattening into a cut-out.
  return colour*2.5*(1.0-exp(-total/2.5));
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
      // Seas fed by the land (seaGlow.ts); cloud is lit softly from beneath
      // instead of cutting a hole in the glow.
      float river=0.0,lake=0.0;
#ifdef PLANET_RIVERS
      // Inland water glows faintly: the big rivers, and lakes in their shallow margins.
      river=landWet.z*coast;
      lake=landWet.y*coast*(0.02+0.1*smoothstep(0.3,0.02,landWater.r));
#endif
      vec3 sea=seaGlow(n,uv,(1.0-coast)*(1.0-seaIceAmount),river,lake,surfaceFootprint);
      float under=cloud>0.02?seaGlowHaze(uv)*(1.0-seaIceAmount):0.0;
      glow+=(sea*pow(1.0-cloud,1.5)+uShallowGlow.rgb*under*cloud*0.35)*uShallowGlow.a*2.0;
    }
    glow+=vec3(0.72,0.82,1.0)*lightningFlash(n,cloud)*1.4;
    if(uCities>0.0) glow+=cityLights(n,uv,coast,surfaceFootprint)*(1.0-cloud*0.75)*uCities;
    gl_FragColor.rgb+=glow*night;
  }
`
