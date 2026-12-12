import * as THREE from 'three'
import { NIGHT_PERIOD_SECONDS } from './nightPeriod.js'
import { GLOW_AGE_RANGE } from './seaGlow.js'
import { LIGHT_SCALE, ROAD_RANGE } from './settlements.js'

type Rgb = readonly [number, number, number]

/** Presentation only: night features never change geography or saved definitions. */
export type PlanetNight = Readonly<{
  /** Flash rate inside thick storm cells; 0 has none. */
  lightning: number
  /** Volcanic vents, rifts, lava rivers and molten seas from the baked lava map; 0 has none. */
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
 * magnified. The density sets the brightness of clusters of point lights,
 * with local street grids at close range. Unresolved roads spread
 * to about a pixel as the finer detail fades.
 */
export const cityLightSampling = /* glsl */ `
uniform highp sampler2D uSettlements;
// One jittered lamp per cell. Each latitude ring has an integral number of
// cells so it wraps at the date line and carries fewer lamps near the poles.
float cityPoints(vec2 uv, float rows, float pixel) {
  float y=uv.y*rows;
  // A compact spot fits entirely within the four-cell lookup even at
  // maximum jitter. Widen it with the footprint to keep small lights stable.
  float radius2=min(0.36,0.008+2.3*pixel*pixel);
  float sum=0.0;
  for(int j=0;j<2;j++) {
    float row=floor(y)+float(j);
    float columns=max(1.0,round(2.0*rows*sin(row*3.14159265/rows)));
    float x=uv.x*columns;
    for(int i=0;i<2;i++) {
      float col=floor(x)+float(i);
      vec3 seed=forgeHash3(vec3(col>=columns?0.0:col,row,rows));
      vec2 d=vec2(x-col,y-row)-(seed.xy-0.5)*0.8;
      float spot=max(0.0,1.0-dot(d,d)/radius2);
      float lamp=spot*seed.z;
      sum+=lamp*lamp*spot;
    }
  }
  // The mean of seed.z^2 is 1/3 and the spot integrates to pi*r^2/4.
  return sum*(12.0/3.14159265)/radius2;
}
// Keep lamps about a pixel wide. Blend adjacent levels of the same
// planet-fixed pattern, then fade to its mean once even towns are subpixel.
float cityLamps(vec2 uv, float rows, float pixel) {
  if(pixel>=1.08) return 1.0;
  float level=clamp(log2(0.32/max(pixel,0.0001)),-1.0,5.0);
  float scale=exp2(floor(level));
  rows=round(rows*scale);
  float points=cityPoints(uv,rows,pixel*scale);
  if(level>-1.0) points=mix(points,cityPoints(uv,rows*2.0,pixel*scale*2.0),fract(level));
  return mix(points,1.0,smoothstep(0.6,1.08,pixel));
}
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
  vec3 q=n*texelsPerRadian;
  // Outlying strips go dark between towns. The busiest routes keep a thin
  // thread in the gaps, with pools of light where roads enter settlements.
  float district=mix(terrainNoise(q*0.46+7.7),0.5,smoothstep(0.9,2.0,pixel));
  road*=0.18+0.8*smoothstep(0.35,0.7,district)+0.65*smoothstep(0.04,0.4,light);
  float points=cityLamps(uv,float(size.y),pixel);
  // Leave dark lots between built-up blocks, fading the two scales
  // independently as they become too small to resolve.
  float lots=terrainNoise(q*1.35+0.8);
  float mask=mix(0.025,2.7,smoothstep(0.32,0.8,lots));
  mask=mix(mask,1.0,smoothstep(0.22,0.68,pixel));
  float fine=1.0-smoothstep(0.08,0.25,pixel);
  if(fine>0.0) mask*=mix(1.0,0.08+2.4*smoothstep(0.32,0.8,terrainNoise(q*3.2)),fine);
  // Suppress the faint rural wash and roll off the brightest cores.
  float base=light/(1.0+light*0.8);
  base*=0.25+0.75*smoothstep(0.0,0.12,light);
  float detail=mask*(0.065+0.935*points);
  // Streets follow two sets of axes, bending and changing orientation
  // between districts. Break the grid into short lit runs and individual lamps.
#if PLANET_DETAIL_LAYERS >= 2
  float blocks=1.0-smoothstep(0.16,0.5,pixel*3.6);
  if(blocks>0.0) {
    vec3 at=q*3.6;
    float bend=terrainNoise(q*1.1+3.1);
    vec2 gridA=abs(fract(at.xy*vec2(1.13,0.83)+vec2(district,bend)*0.55)-0.5);
    vec2 gridB=abs(fract((FORGE_TURN*at).xz+vec2(bend,district)*0.85)-0.5);
    float width=max(0.09,pixel*3.6*0.85);
    vec2 streets=(1.0-smoothstep(vec2(0.0),vec2(width),vec2(min(gridA.x,gridA.y),min(gridB.x,gridB.y))))/width;
    float grid=mix(streets.x,streets.y,smoothstep(0.36,0.64,bend))*0.5;
    detail=mix(detail,mask*grid*(0.2+0.8*points),blocks*0.74);
  }
#endif
  float lamps=base*detail+road*(0.08+points*0.32);
  float halo=0.19-0.085*packed;
  float glow=base*halo+road*0.25+1.3*lamps/(0.32+lamps);
  // Warm sodium in the outskirts, cooler lamps in some districts and dense cores.
  float white=0.21+0.56*smoothstep(0.25,0.78,district)+0.46*smoothstep(0.28,1.2,glow);
  return mix(PLANET_CITY_DIM,PLANET_CITY_BRIGHT,min(white,1.0))*glow*land;
}
`

/*
 * Bioluminescent seas. Where the glow lies and how bright it is comes from the
 * sea-glow tile the surface worker bakes (seaGlow.ts): fed by river runoff,
 * carried along the coast and held by sheltered, shallow water. Inside that
 * soft footprint the plankton blooms on the ocean's current eddies, the same
 * eddies that colour the water by day (ocean.ts): a milky wash, brighter
 * swirls, and filaments along the stream function's contours; magnified, beads
 * and then sparks on the filaments. Every level multiplies the light by a
 * pattern that averages one and resolves before it can alias, so the mean the
 * map holds is what orbit shows. Wind, storms and surf make it flash; tidal
 * pulses run down the plumes. Pale where dense, the deep tint at the fringes.
 */
export const seaGlowSampling = /* glsl */ `
const float SEA_GLOW_TURN=6.28318530718/${NIGHT_PERIOD_SECONDS.toFixed(1)};
#if PLANET_DETAIL_LAYERS >= 2
#define GLOW_EDDY_OCTAVES 4
#else
#define GLOW_EDDY_OCTAVES 2
#endif
/**
 * The ocean's current eddies (seaState in ocean.ts), from the same lattice
 * with float interpolation and an exact gradient: filtered 8-bit lookups step
 * when magnified, and thin filaments drawn on them would jag. The warp is
 * gentler than by day, where it folds the eddies into thin parallel streaks
 * that read as stacked contours. Returns the eddy and its gradient per radian;
 * variance is the eddy's spread over the octaves still drawn at this
 * footprint, and broad the largest eddies (value, gradient).
 */
vec4 glowEddies(vec3 n, float footprint, out float variance, out vec4 broad, out float fold) {
  vec3 q=n*5.0+uCloudSeed*0.11;
  vec4 wx=noised(q*0.7+1.7),wy=noised(q*0.7-4.4),wz=noised(q*0.7+8.2);
  q+=vec3(wx.x,wy.x,wz.x)*1.05;
  // How hard the warp stretches the water here: past about one it folds.
  fold=0.735*sqrt((dot(wx.yzw,wx.yzw)+dot(wy.yzw,wy.yzw)+dot(wz.yzw,wz.yzw))/3.0);
  vec3 g=vec3(0.0);
  float sum=0.0,amplitude=1.0,norm=0.0,frequency=2.0;
  variance=0.0;
  mat3 turn=mat3(1.0);
  for(int i=0;i<GLOW_EDDY_OCTAVES;i++) {
    float fade=forgeOctaveFade(frequency,footprint*12.0);
    // A faded octave adds nothing; the first one is still needed for broad.
    if(i>0&&fade<=0.0) {
      norm+=amplitude;
      break;
    }
    vec4 v=noised(turn*q*frequency+float(i)*17.31);
    sum+=amplitude*fade*v.x;
    g+=amplitude*fade*frequency*(transpose(turn)*v.yzw);
    variance+=amplitude*fade*amplitude*fade;
    norm+=amplitude;
    if(i==0) broad=vec4(v.x,g);
    amplitude*=0.55;frequency*=2.03;turn=FORGE_TURN*turn;
    if(fade<=0.0) break;
  }
  broad.yzw=5.0*(broad.yzw-n*dot(broad.yzw,n));
  // One octave of noised has variance 0.16.
  variance*=0.16/(norm*norm);
  g/=norm;
  // Back through the warp to the sphere: q changes by 5 (I + 0.735 J) per radian.
  g=5.0*(g+0.735*(g.x*wx.yzw+g.y*wy.yzw+g.z*wz.yzw));
  return vec4(sum/norm,g-n*dot(g,n));
}
/** Wide, soft glow around uv: the underside of cloud, and where seaGlow has nothing to draw. */
float seaGlowHaze(vec2 uv) {
  float haze=landLightTile(uv,3.0).g;
  return haze*haze;
}
/**
 * Glow at n. water: open sea cover; river and lake: glowing inland water (lake
 * already weighted toward its shallow margins); surf: the breaker line; wind:
 * the sea's wind speed (m/s); footprint: a pixel in radians. Returns the glow
 * colour times its brightness.
 */
vec3 seaGlow(vec3 n, vec2 uv, float water, float river, float lake, float surf, float wind, float footprint) {
  if(seaGlowHaze(uv)*water+river+lake<0.0005) return vec3(0.0);
  float t=uNightTime*SEA_GLOW_TURN;
  float variance;
  vec4 broad;
  float fold;
  vec4 eddies=glowEddies(n,footprint,variance,broad,fold);
  // The footprint, drawn a little along the large eddies' flow so plume edges
  // curl into tongues around them; moving light without making more keeps the
  // mean. A wide, faint halo shows from orbit which coasts the rivers feed.
  vec2 at=sphereUv(normalize(n+cross(n,broad.yzw)*0.0012));
  vec4 baked=sampleSeaGlow(at);
  float mean=(baked.r*baked.r+0.8*seaGlowHaze(at))*water;
  // Tidal pulses run down the plumes and drift along calm coasts.
  float drift=terrainNoise(n*14.0+uCloudSeed*0.3)*9.0;
  float travel=baked.b*${GLOW_AGE_RANGE.toFixed(1)};
  float tide=sin(6.2831853*travel/18.0-t*144.0+drift)*0.6+sin(t*50.0+drift*0.7)*0.4;
  // Structure, each term averaging one: a milky base, swirls brighter where
  // the eddies turn one way, and one family of filaments along the eddies'
  // contours. Their level wanders between two values from region to region,
  // so neighbouring contours never stack into parallel bands, and breathes
  // slowly, so filaments drift. Unresolved, a filament widens to a pixel at the
  // same light; dividing by its expected value for the eddies' spread keeps
  // the mean at one at every distance.
  float swirl=1.0+broad.x;
  float level=mix(0.06,-0.16,smoothstep(0.3,0.7,terrainNoise(n*3.1+5.3)))
    +(terrainNoise(n*9.0+2.7)-0.5)*0.06+0.015*sin(t*40.0+drift);
  // Filaments thicken and thin along their length; the light per length holds.
  float width=0.04*(0.55+drift/9.0);
  float wide=max(width,length(eddies.yzw)*footprint*1.6);
  float d=(eddies.x-level)/wide,spread=wide*wide+2.0*variance;
  // 0.935: the eddies are a little flatter than normal near their middle.
  float front=exp(level*level/spread-d*d)*sqrt(spread)/(wide*0.935);
  // Filaments come and go along their length, and keep out of slack water
  // and folds, where contours would spread or stack into parallel bands.
  float strain=smoothstep(2.5,7.0,length(eddies.yzw))*(1.0-smoothstep(0.7,1.1,fold));
  float filament=mix(1.0,front,smoothstep(0.3,0.65,terrainNoise(n*7.0+7.3))*strain);
  float structure=0.55+0.2*swirl+0.25*filament;
  // Disturbed water flashes; calm water keeps a dim milky glow.
  float stirred=0.7+0.8*smoothstep(4.0,17.0,wind);
  float soft=mean*(1.0+0.3*tide)*stirred*1.5+lake;
  // Breakers: the surf line flares in sets as waves break along the shore.
  if(surf>0.0) {
    float sets=terrainNoise(n*140.0+vec3(cos(t*48.0),sin(t*48.0),0.0)*1.4);
    sets=mix(0.45,smoothstep(0.42,0.75,sets),1.0-smoothstep(0.25,0.6,footprint*140.0));
    soft+=surf*sets*(0.03+mean*0.6)*smoothstep(1.5,9.0,wind)*2.4;
  }
  // Dense water saturates softly instead of flattening into a cut-out. Only
  // this smooth level is compressed; the structure multiplies after it, so the
  // light a pixel averages over is the same at every distance.
  float light=2.2*(1.0-exp(-soft/2.2))*structure;
  // Magnified, the glow gathers into beads: lognormal levels that average one
  // (the noise is near normal with deviation 0.2) and fade in once resolved.
  float scale=60.0;
  for(int k=0;k<2;k++) {
    float beads=1.0-smoothstep(0.12,0.4,footprint*scale);
    if(beads<=0.0) break;
    float g=(1.1-float(k)*0.3)*beads;
    light*=exp(g*(terrainNoise(n*scale+4.1+float(k)*9.3)-0.5)-g*g*0.02);
    scale*=3.2;
  }
#if PLANET_DETAIL_LAYERS >= 2
  // Closest in, the filaments' light breaks into sparks that twinkle.
  float sparks=(1.0-smoothstep(0.15,0.4,footprint*800.0))*0.3*filament/structure;
  if(sparks>0.0) {
    vec3 p=n*800.0,spin=vec3(cos(t*36.0),0.0,sin(t*36.0))*0.7;
    float spot=terrainNoise(p+spin)*0.6+terrainNoise(p*2.3-spin*1.6+3.3)*0.4;
    // About one texel in twenty sparks; dividing by that share keeps the mean.
    light*=mix(1.0,smoothstep(0.65,0.85,spot)/0.05,sparks*0.6);
  }
#endif
  // Rivers glow faintly: threads that run on into the plumes.
  float total=light+river*0.12*(1.0+0.25*tide);
  // Fringes lean deeper, bright cores pale.
  vec3 tint=uShallowGlow.rgb;
  float top=max(tint.r,max(tint.g,tint.b));
  vec3 colour=mix(mix(tint,tint*tint/max(top,0.05),0.5),tint,smoothstep(0.05,0.4,total));
  return mix(colour,mix(tint,vec3(top),0.4),smoothstep(1.0,3.0,total))*total;
}
`

/** Ground emission for solids: glowing shallows, lightning and city lights; lava has its own (lava.ts). */
export const solidNightEmission = /* glsl */ `
  float night=nightSide(sunDot);
  if(night>0.0) {
    vec3 glow=vec3(0.0);
    if(uShallowGlow.a>0.0) {
      // Seas fed by the land, blooming on the currents; cloud is lit softly
      // from beneath instead of cutting a hole in the glow.
      float river=0.0,lake=0.0;
#ifdef PLANET_RIVERS
      // Inland water glows faintly: the big rivers, less on dry land, and lakes in their shallow margins.
      river=landWet.z*coast*mix(0.15,1.0,smoothstep(0.15,0.55,field.g));
      lake=landWet.y*coast*(0.02+0.1*smoothstep(0.3,0.02,landWater.r));
#endif
#ifdef PLANET_OCEAN
      float glowWind=sea.speed;
#else
      float glowWind=6.0;
#endif
      float glowWater=(1.0-coast)*(1.0-seaIceAmount);
      float glowSurf=smoothstep(uSea-0.005,uSea-0.0005,h)*smoothstep(0.008,0.002,heightWidth)*glowWater;
      vec3 bloom=seaGlow(n,uv,glowWater,river,lake,glowSurf,glowWind,surfaceFootprint);
      // Underlight: a whiter, fainter version of the glow.
      vec3 under=mix(uShallowGlow.rgb,vec3(dot(uShallowGlow.rgb,vec3(0.3333))),0.5)*(cloud>0.02?seaGlowHaze(uv)*cloud*0.12:0.0);
      glow+=(bloom*pow(1.0-cloud,1.5)+under*(1.0-seaIceAmount))*uShallowGlow.a*2.0;
    }
    glow+=vec3(0.72,0.82,1.0)*lightningFlash(n,cloud)*1.4;
    if(uCities>0.0) glow+=cityLights(n,uv,coast,surfaceFootprint)*(1.0-cloud*0.75)*uCities;
    gl_FragColor.rgb+=glow*night;
  }
`
