import { lookLiteral, lookMultiplier } from './lookTuning.js'
import * as THREE from 'three'
import { planetFeature } from './features.js'
import {
  HORIZON_DIRECTIONS,
  HORIZON_MIN,
  HORIZON_RANGE,
  LAKE_DEPTH,
  LIGHT_TILE_HEIGHT,
  LIGHT_TILES,
  LIGHT_WIDTH,
  VALLEY_DEPTH,
  SLOPE_RANGE,
  riverHalfWidth,
  type LandMaps,
} from './landMaps.js'
import type { PlanetPixels } from './data.js'

/*
 * Land detail on solid worlds, from the land maps the surface worker derives
 * (landMaps.ts): gullies carved down the broad slopes (erosion), rivers, lakes
 * and valleys (rivers), and mountains shading the ground near the terminator
 * (shadows). Albedo, gloss and lighting only: land/water stays canonical.
 *
 * The three read one terrain. The worker carves river valleys into the
 * canonical height; the gullies steer down that carved height's slope, so they
 * run into the valleys, and the horizon bake casts shadows from the same height.
 * Gully relief the bake cannot see lifts peaks out of shadow instead.
 *
 * Erosion after Rune Skovbo Johansen, "Fast and Gorgeous Erosion Filter"
 * (2026), clayjohn's "Eroded Terrain Noise" and Fewes' "Terrain Erosion
 * Noise"; horizon mapping after Max (1988) and Sloan and Cohen (2000). All
 * implemented from the published descriptions; no code copied.
 */

/** Feature defines for the solid program. Low draws no river lines or shadows. */
export function landDetailDefines(tier: string): Record<string, number> {
  const defines: Record<string, number> = {}
  if (planetFeature('erosion')) defines.PLANET_EROSION = 1
  if (tier !== 'low' && planetFeature('crags')) defines.PLANET_CRAGS = 1
  if (planetFeature('rivers')) defines.PLANET_RIVERS = 1
  if (planetFeature('shadows') && tier !== 'low') defines.PLANET_TERRAIN_SHADOWS = 1
  if (planetFeature('relief')) defines.PLANET_RELIEF = 1
  if (planetFeature('ecotones')) defines.PLANET_ECOTONES = 1
  return defines
}

/** Land map uniforms and their installation; empty maps keep a world without land data plain. */
export function createLandDetail() {
  const blank = (filter: THREE.MagnificationTextureFilter, value: number[], height = 1) => {
    const texture = new THREE.DataTexture(new Uint8Array(value), 1, height)
    texture.magFilter = texture.minFilter = filter
    texture.needsUpdate = true
    return texture
  }
  // No rivers, no lakes; horizons at the floor (always lit), flat relief.
  const empty = {
    rivers: blank(THREE.NearestFilter, [0, 0, 128, 128]),
    water: blank(THREE.LinearFilter, [0, 0, 0, 0]),
    light: blank(THREE.LinearFilter, [0, 0, 0, 0]),
    lights: blank(THREE.NearestFilter, [0, 0, 0, 0]),
    lava: blank(THREE.LinearFilter, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 3),
  }
  const uniforms = {
    uRivers: { value: empty.rivers as THREE.Texture },
    uLandWater: { value: empty.water as THREE.Texture },
    uLandLight: { value: empty.light as THREE.Texture },
    /** The settlement map night lights draw from (settlements.ts). */
    uSettlements: { value: empty.lights as THREE.Texture },
    /** The lava map (lava.ts): the area tile on top, filtered and mipmapped; channel lines below, read by texel. */
    uLavaMap: { value: empty.lava as THREE.Texture },
  }
  const textures: THREE.Texture[] = [empty.rivers, empty.water, empty.light, empty.lights, empty.lava]
  function map(pixels: Uint8Array<ArrayBuffer>, width: number, height: number, filter: THREE.MagnificationTextureFilter, mipmaps = false) {
    const texture = new THREE.DataTexture(pixels, width, height)
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.ClampToEdgeWrapping
    texture.colorSpace = THREE.NoColorSpace
    texture.magFilter = texture.minFilter = filter
    if (mipmaps) texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.generateMipmaps = mipmaps
    texture.needsUpdate = true
    textures.push(texture)
    return texture
  }
  return {
    uniforms,
    /** Uploads to stage with the surface. */
    install(data: PlanetPixels): THREE.Texture[] {
      const land: LandMaps | undefined = data.land
      const all = () => [
        uniforms.uRivers.value,
        uniforms.uLandWater.value,
        uniforms.uLandLight.value,
        uniforms.uSettlements.value,
        uniforms.uLavaMap.value,
      ]
      if (!land) return all()
      uniforms.uRivers.value = map(land.rivers, data.width, data.height, THREE.NearestFilter)
      uniforms.uLandWater.value = map(land.water, data.width, data.height, THREE.LinearFilter)
      uniforms.uLandLight.value = map(land.light, LIGHT_WIDTH, LIGHT_TILE_HEIGHT * LIGHT_TILES, THREE.LinearFilter)
      uniforms.uSettlements.value = map(land.lights, data.width, data.height, THREE.NearestFilter)
      uniforms.uLavaMap.value = map(land.lava, data.width / 2, (data.height * 3) / 2, THREE.LinearFilter, true)
      return all()
    },
    dispose() {
      textures.forEach(texture => texture.dispose())
    },
  }
}

const f = (value: number) => value.toFixed(6)

/** Declarations and functions; after the noise, biome and world-look helpers. */
export const landDetailSampling = () => /* glsl */ `
// The light map also holds the sea-glow tile night light reads, so it is declared for every solid.
uniform sampler2D uLandLight;
/** One tile of the stacked light map at level 0; rows are clamped so tiles never bleed. */
vec4 landLightTile(vec2 uv, float tile) {
  float v=clamp(uv.y,${f(0.5 / LIGHT_TILE_HEIGHT)},${f(1 - 0.5 / LIGHT_TILE_HEIGHT)});
  return textureLod(uLandLight,vec2(uv.x,(v+tile)/${LIGHT_TILES.toFixed(1)}),0.0);
}
/** The sea-glow tile (seaGlow.ts) as a cubic B-spline (bilinear on low); level 0, so it may run inside branches. Day seas and night glow both read it. */
vec4 sampleSeaGlow(vec2 uv) {
#if PLANET_DETAIL_LAYERS < 2
  return landLightTile(uv,3.0);
#else
  const vec2 size=vec2(${LIGHT_WIDTH.toFixed(1)},${LIGHT_TILE_HEIGHT.toFixed(1)});
  vec2 p=uv*size-0.5,i=floor(p),f=fract(p);
  vec2 w0=pow(1.0-f,vec2(3.0))/6.0,w1=(3.0*f*f*f-6.0*f*f+4.0)/6.0;
  vec2 w2=(-3.0*f*f*f+3.0*f*f+3.0*f+1.0)/6.0,w3=f*f*f/6.0;
  vec2 g1=w2+w3,a=(i-0.5+w1/(w0+w1))/size,b=(i+1.5+w3/g1)/size;
  return mix(mix(landLightTile(a,3.0),landLightTile(vec2(b.x,a.y),3.0),g1.x),
    mix(landLightTile(vec2(a.x,b.y),3.0),landLightTile(b,3.0),g1.x),g1.y);
#endif
}
#if defined(PLANET_EROSION)||defined(PLANET_RIVERS)||defined(PLANET_TERRAIN_SHADOWS)||defined(PLANET_RELIEF)
uniform highp sampler2D uRivers;
uniform sampler2D uLandWater;
// sphereUv measures longitude from +X towards +Z. At the equator
// east cross radial therefore points up the texture, towards +Y.
vec3 landEast(vec3 n) {
  vec3 east=vec3(-n.z,0.0,n.x);
  float length2=dot(east,east);
  return length2>1e-10?east*inversesqrt(length2):vec3(0.0,0.0,1.0);
}
/** Cubic B-spline of the water map, at level 0 so it may run inside branches. */
vec4 sampleLandWater(vec2 uv) {
#if PLANET_DETAIL_LAYERS < 2
  // Low: one bilinear fetch; the valley shading is a little softer.
  return textureLod(uLandWater,uv,0.0);
#endif
  vec2 size=vec2(textureSize(uLandWater,0));
  vec2 p=uv*size-0.5,i=floor(p),f=fract(p);
  vec2 w0=pow(1.0-f,vec2(3.0))/6.0,w1=(3.0*f*f*f-6.0*f*f+4.0)/6.0;
  vec2 w2=(-3.0*f*f*f+3.0*f*f+3.0*f+1.0)/6.0,w3=f*f*f/6.0;
  vec2 g1=w2+w3,a=(i-0.5+w1/(w0+w1))/size,b=(i+1.5+w3/g1)/size;
  return mix(mix(textureLod(uLandWater,a,0.0),textureLod(uLandWater,vec2(b.x,a.y),0.0),g1.x),
    mix(textureLod(uLandWater,vec2(a.x,b.y),0.0),textureLod(uLandWater,b,0.0),g1.x),g1.y);
}
#endif

#ifdef PLANET_CRAGS
/** Split broad slopes into crags. Sum the rotated bands before forming
 * ridges so a finer band breaks up an existing crest. The footprint changes
 * amplitude only. Return the unshaped noise for vegetation and the slope
 * of the ridges for lighting, sharing the same samples. */
vec4 cragDetail(vec3 n, float footprint) {
  const float base=285.0;
  if(footprint*base>=0.36) return vec4(0.0);
  // Bend the lattice with a coarser, fixed field to hide straight cell rows.
  vec3 p=n+vec3(0.003,-0.002,0.004)*terrainNoise(n*157.0+uCloudSeed);
  float frequency=base,weight=1.0;
  mat3 turn=FORGE_TURN*FORGE_TURN;
  vec4 rock=vec4(0.0);
  for(int i=0;i<PLANET_DETAIL_LAYERS;i++) {
    float fade=1.0-smoothstep(0.10,0.36,frequency*footprint);
    if(fade<=0.0) break;
    vec4 band=noised(turn*p*frequency+uCloudSeed+float(i)*7.31);
    rock+=vec4(band.x,band.yzw*turn*frequency)*(weight*fade);
    weight*=0.49;
    turn=FORGE_TURN*turn;
    frequency*=2.13;
  }
  // Slope of -sqrt(x*x+epsilon), in units of the first band.
  return vec4(rock.x,-rock.yzw*rock.x*inversesqrt(rock.x*rock.x+0.028)/base);
}
#endif

#ifdef PLANET_EROSION
#if PLANET_DETAIL_LAYERS >= 3
#define EROSION_GULLY_OCTAVES 6
#elif PLANET_DETAIL_LAYERS == 2
#define EROSION_GULLY_OCTAVES 3
#else
#define EROSION_GULLY_OCTAVES 1
#endif
#define GULLY_CREST ${lookLiteral('gullyCrest', '1.0')}
#define LOCAL_STEER ${lookLiteral('localSteer', '0.25')}
/**
 * One gully octave in lattice space: plane waves across direction across, one
 * random phase per cell corner, blended with smooth corner weights and
 * renormalised so the stripe amplitude stays even. Where corner phases
 * disagree the stripes fork or end, which reads as branching.
 * Returns vec4(value, gradient in lattice space).
 */
vec4 gullyOctave(vec3 q, vec3 across) {
  vec3 i=floor(q),f=q-i;
  vec3 u=f*f*(3.0-2.0*f);
  // The lattice packs each cell's x/y neighbours, so two fetches give all eight corner phases.
  ivec3 c=ivec3(i)&63;
  vec4 q0=texelFetch(uSurfaceNoiseCorners,c,0),q1=texelFetch(uSurfaceNoiseCorners,ivec3(c.xy,(c.z+1)&63),0);
  // Work in the texture's corner order (00, 10, 01, 11) on each z slice.
  // All eight waves have the same direction, so project the slope just once.
  vec4 xy=vec4(1.0-u.x,u.x,1.0-u.x,u.x)*vec4(1.0-u.y,1.0-u.y,u.y,u.y);
  vec4 w0=xy*(1.0-u.z),w1=xy*u.z;
  vec4 phase=vec4(dot(f,across))-vec4(0.0,across.x,across.y,across.x+across.y);
  vec4 a0=(phase+q0)*6.28318530718,a1=(phase-across.z+q1)*6.28318530718;
  float height=dot(w0,cos(a0))+dot(w1,cos(a1));
  float slope=dot(w0,sin(a0))+dot(w1,sin(a1));
  return vec4(height,-slope*6.28318530718*across)*inversesqrt(dot(w0,w0)+dot(w1,w1));
}
/** Broad slope of the carved shading height (height per radian) and ruggedness, from the relief tile. */
vec3 landSlope(vec3 n, vec2 uv, out float rugged) {
  vec4 tile=landLightTile(uv,2.0);
  vec2 s=tile.rg*2.0-1.0;
  vec2 slope=sign(s)*s*s*${f(SLOPE_RANGE)};
  rugged=tile.b;
  vec3 east=landEast(n),north=cross(east,n);
  // The field's rows pinch toward the poles, where its slopes are unreliable.
  return (east*slope.x+north*slope.y)*smoothstep(0.12,0.35,length(n.xz));
}
/** Gullies fade earlier than plain noise: a stripe needs a few pixels per period. */
float gullyFade(float frequency, float footprint) {
  return 1.0-smoothstep(0.15,0.4,frequency*footprint);
}
/**
 * Eroded relief on the unit sphere. steer is the broad downhill gradient,
 * strength in [0, 1] how hard this ground is carved, coarse in [0, 1] whether
 * the region's gullies are broad or fine. Returns vec4(height, gradient) in
 * erodedd()'s units; creases is the carved part alone (negative in gully
 * floors, positive on spurs) and broad the uncarved hills' gradient.
 */
vec4 erosionRelief(vec3 p, vec3 n, vec3 steer, float strength, float coarse, float footprint, out float creases, out vec3 broad) {
  float frequency=${lookLiteral('erosionScale', '7.0')};
  vec4 hill=noised(p*frequency);
  vec4 sum=vec4(hill.x,hill.yzw*frequency)*forgeOctaveFade(frequency,footprint);
  broad=sum.yzw;
  creases=0.0;
  // Regions differ in how fast fine gullies die away, so the pattern's scale wanders.
  float gain=mix(0.28,0.42,coarse),amplitude=mix(1.0,0.6,coarse),carved=0.0,flank=1.0;
  mat3 turn=FORGE_TURN;
  frequency*=2.01;
  for(int i=0;i<EROSION_GULLY_OCTAVES;i++) {
    float fade=gullyFade(frequency,footprint);
    if(fade<=0.0) break;
    vec3 slope=steer+sum.yzw;
    slope-=n*dot(slope,n);
    float steepness=length(slope);
    // Gullies run downhill: the stripes vary only across the slope.
    vec3 across=cross(n,slope)/max(steepness,1e-5);
    // Level ground and crests stay whole; carving saturates on flanks.
    float carve=smoothstep(0.6,5.0,steepness)*${lookLiteral('erosionStrength', 'strength')}*fade*flank;
    carved+=amplitude*fade;
    // Uncarved ground (level, iced or dunes) adds nothing and leaves the flank whole.
    if(carve!=0.0) {
      vec4 g=gullyOctave(turn*p*frequency+float(i)*5.3,turn*across);
#ifdef PLANET_RELIEF
      // Sharp crests between rounded floors, as on dissected ranges, once resolved.
      float crest=sqrt(max(0.5-0.5*g.x,0.0)+0.08);
      g=mix(g,vec4(1.36-2.0*crest,g.yzw*(0.5/crest)),GULLY_CREST*fade);
#endif
      sum+=amplitude*0.3*carve*vec4(g.x,transpose(turn)*g.yzw*frequency);
      creases+=amplitude*carve*g.x;
      // Finer gullies grow on this octave's flanks, not on its crests or floors.
      flank=mix(1.0,1.0-g.x*g.x,0.8*carve);
    }
    amplitude*=gain;frequency*=2.01;turn=FORGE_TURN*turn;
  }
  // Keep the first gully's fade even when its local amplitude is below one.
  creases/=max(carved,mix(1.0,0.6,coarse));
  // A fixed scale for every tier, so dropping fine octaves never changes the coarse ones.
  broad/=2.0;
  return sum/2.0;
}
/**
 * Relief for land at n, like erodedd(). mountains in [0, 1] marks ranges:
 * rugged ground and high ground. Plains are barely carved; ice sheets and
 * dune seas not at all.
 */
vec4 landErosion(vec3 n, vec2 uv, float altitude, float detail, float ice, float moisture, float footprint, vec3 localSlope,
    out float mountains, out float creases, out vec3 broad) {
  float rugged;
  // The broad slope, plus the exact local one where known: a range a few
  // texels wide is lost in the broad tile, so its flanks would stay uncarved.
  vec3 steer=landSlope(n,uv,rugged)+localSlope*LOCAL_STEER;
  mountains=max(smoothstep(0.08,0.32,altitude+detail*0.03)*0.7,smoothstep(0.1,0.45,rugged));
  float dunes=uDesert*max(smoothstep(0.32,0.12,moisture),1.0-uVegetation)*(1.0-smoothstep(0.1,0.35,rugged));
  // Uneven rock hardness: some ranges are deeply dissected, others stay smoother.
  float hardness=smoothstep(0.3,0.7,terrainNoise(n*11.0+uCloudSeed*0.5-5.0));
  float strength=mix(0.1,1.0,mountains)*mix(0.45,1.0,hardness)*smoothstep(0.0,0.03,altitude)*(1.0-ice)*(1.0-dunes);
  float coarse=smoothstep(0.25,0.75,terrainNoise(n*3.3+uCloudSeed*0.4+9.0));
  return erosionRelief(n+uCloudSeed*0.7+17.0,n,steer,strength,coarse,footprint,creases,broad);
}
/** x: bare rock, y: snow, z: broad steepness. Ranges read as rock and snow from orbit. */
vec4 landRockSnow(float altitude, float detail, float mountains, float creases, float hill, vec3 broadSlope, float ice) {
  float steep=length(broadSlope)*3.0;
  float spur=smoothstep(0.0,0.5,creases),gullyFloor=smoothstep(0.0,-0.5,creases);
  float rock=max(smoothstep(0.2,0.34,altitude+detail*0.04)*0.3,smoothstep(0.15,0.4,steep+spur*0.15)*0.6*mountains);
  rock=max(rock,smoothstep(0.35,0.85,mountains)*(0.35+spur*0.3));
  rock*=uBiomeDetail*(1.0-gullyFloor*0.75)*(1.0-ice);
  // The snow line rises with the world's warmth (hot worlds keep bare peaks)
  // and falls on ranges, except on hot worlds; snow clings to ridges and leaves gullies dark.
  float snowLine=0.37+max(0.0,uWarmth-0.85)*0.9;
  float rangeSnow=mountains*0.15*smoothstep(1.1,0.85,uWarmth);
  float snow=smoothstep(snowLine,snowLine+0.05,altitude+detail*0.05+hill*0.03+creases*0.025+rangeSnow)*(1.0-ice);
  return vec4(${lookLiteral('rock', 'rock')},${lookLiteral('snow', 'snow')},steep,0.0);
}
#endif

#ifdef PLANET_RIVERS
float riverHalfWidth(float s) { return ${f(riverHalfWidth(0))}+${f(0.09)}*s+${f(0.16)}*s*s; }
vec4 riverTexel(ivec2 p, ivec2 size) {
  // The warped 3x3 neighbourhood plus one downstream step can cross the
  // longitude seam only once. Avoid two integer divisions on every tap.
  p.x=p.x<0?p.x+size.x:(p.x>=size.x?p.x-size.x:p.x);
  p.y=clamp(p.y,0,size.y-1);
  return texelFetch(uRivers,p,0);
}
ivec2 riverStep(int code) {
  // Mirrors landMaps.ts DX/DY, codes 1..8.
  int d=code-1;
  return ivec2(d==0||d==1||d==7?1:(d==2||d==6?0:-1),d==1||d==2||d==3?1:(d==0||d==4?0:-1));
}
vec2 riverOffset(vec4 t) { return (t.ba*255.0-127.5)/127.5*0.32; }
/** The water surface over a lake (y of drainageSurface's wet); carved valleys elsewhere. Field units. */
float landReliefHeight(float h, vec4 waterMap, float lake) {
  return mix(h-waterMap.b*${f(VALLEY_DEPTH)},h+waterMap.r*${f(LAKE_DEPTH)},lake);
}
/** x: line coverage of this pixel, y: strength of the nearest river, z: floodplain corridor.
 * bank is the outward direction in the local east/north frame and signed
 * distance to the water's edge in cells. Negative means inside the channel. */
vec3 riverLines(vec2 uv, vec3 n, float pxPerCell, out vec3 bank) {
  bank=vec3(0.0,0.0,1.0);
  ivec2 size=textureSize(uRivers,0);
  vec2 p=uv*vec2(size)-0.5;
  // The near flag covers the 3x3 block, wider than the warp below can move: test it first.
  if(int(riverTexel(ivec2(floor(p+0.5)),size).r*255.0+0.5)<32) return vec3(0.0);
  // Sub-cell meanders: a gentle warp of where the pixel looks, not of the data.
  p+=(vec2(terrainNoise(n*360.0+1.3),terrainNoise(n*360.0-5.1))-0.5)*0.34
    +(vec2(terrainNoise(n*1100.0+9.7),terrainNoise(n*1100.0-2.9))-0.5)*0.05;
  ivec2 c=ivec2(floor(p+0.5));
  vec2 metric=vec2(max(0.02,sqrt(max(0.0,1.0-n.y*n.y))),1.0);
  float coverage=0.0,nearest=0.0,corridor=0.0;
  for(int k=0;k<9;k++) {
    ivec2 cell=c+ivec2(k%3-1,k/3-1);
    vec4 t=riverTexel(cell,size);
    int flags=int(t.r*255.0+0.5);
    if((flags&16)==0) continue;
    vec2 a=vec2(cell)+riverOffset(t);
    int code=flags&15;
    vec2 b=a;
    float sa=t.g,sb=t.g;
    if(code>0) {
      ivec2 next=cell+riverStep(code);
      vec4 u=riverTexel(next,size);
      b=vec2(next)+riverOffset(u);
      sb=max(u.g,sa);
    }
    vec2 pa=(p-a)*metric,ba=(b-a)*metric;
    float along=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.0,1.0);
    float d=length(pa-ba*along);
    float s=mix(sa,sb,along);
    float radius=riverHalfWidth(s);
    float halfPx=radius*pxPerCell;
    // Lines narrower than a pixel keep their area: thinner becomes fainter.
    float cover=clamp(max(halfPx,0.5)+0.5-d*pxPerCell,0.0,1.0)*min(1.0,halfPx*2.0);
    coverage=max(coverage,cover);
    float plain=radius*2.5+0.06+0.25*s;
    corridor=max(corridor,(1.0-smoothstep(plain*0.5,plain,d))*s);
    // Use the union of the channels at a confluence. A tributary must
    // not draw a bank through the deeper water of the main stem.
    if(d-radius<bank.z) {
      bank=vec3(pa-ba*along,d-radius);
      nearest=s;
    }
  }
  return vec3(coverage,nearest,corridor);
}
/**
 * Lakes, rivers, wetlands and dry beds over finished land albedo. frozen: ice
 * or snow cover 0..1; dry: desert look 0..1. wet returns open water for glint (x), the flat lake
 * surface (y) and the river cover glowing night water reads (z).
 */
vec3 drainageSurface(vec3 land, vec3 n, vec2 uv, vec4 waterMap, float altitude, float frozen, float dry, float footprint,
    out vec3 wet, inout vec3 relief) {
  float pxPerCell=${f((Math.PI * 2) / 1024)}/max(footprint,1e-7);
  float lake=0.0;
  if(waterMap.r>0.01) {
    // Ragged shores: the threshold wanders, so lakes are not smooth blobs.
    // Depth rises about a twelfth of its range per cell at the shore.
    float lakeWidth=0.003+0.08/pxPerCell;
    float lakeEdge=0.05+latticeFbm(n+uCloudSeed*0.1+5.0,140.0,4,0.6,footprint)*0.05;
    lake=smoothstep(lakeEdge-lakeWidth,lakeEdge+lakeWidth,waterMap.r);
  }
  // Cold worlds keep their rivers frozen most of the year.
  frozen=max(frozen,uGlacial*0.7);
#if PLANET_DETAIL_LAYERS >= 2
  float lineWeight=smoothstep(1.3,2.8,pxPerCell);
  vec3 bank=vec3(0.0,0.0,1.0),lines=vec3(0.0);
  if(lineWeight>0.0) lines=riverLines(uv,n,pxPerCell,bank);
#else
  float lineWeight=0.0;
  vec3 lines=vec3(0.0);
#endif
  // Valley floors collect moisture: greener corridors, and on wet land darker marsh.
  float moist=waterMap.g*(1.0-frozen)*(1.0-uTar);
  float marsh=smoothstep(0.35,0.8,waterMap.g)*smoothstep(0.04,0.008,altitude)*(1.0-dry)*(1.0-frozen)*(1.0-uTar);
  float pools=0.0;
  if(marsh>0.0) pools=smoothstep(0.62,0.7,terrainNoise(n*520.0+3.3)*0.7+terrainNoise(n*1300.0)*0.3)
    *(1.0-smoothstep(0.25,0.7,footprint*1300.0));
  vec3 lush=mix(uBiomePalette[4],uBiomePalette[5],0.5);
  land=mix(land,mix(land*vec3(0.9,1.0,0.86),lush*0.9,0.5*uVegetation),moist*0.45*(1.0-dry*0.4));
  land=mix(land,land*vec3(0.62,0.74,0.62),marsh*0.5);
  // Floodplains: a lighter, greener strip along big rivers; on dry land the
  // only green there is (a Nile through the desert, where vegetation exists).
  float plain=lines.z*lineWeight*(1.0-frozen)*(1.0-uTar);
  land=mix(land,mix(land*vec3(1.05,1.1,0.92),lush*1.05,dry*uVegetation),plain*mix(0.3,0.85,dry*uVegetation));
  // Rivers read against the land: silty tan-grey water through dark forest,
  // dark water through pale plains, the way they show from orbit.
  float landLuma=dot(land,vec3(0.3,0.55,0.15));
  vec3 silt=mix(vec3(0.15,0.13,0.085),uOcean*1.3+vec3(0.02),0.3);
  vec3 dark=mix(uOcean*0.75,vec3(0.04,0.05,0.05),0.3);
  vec3 open=mix(silt,max(dark,land*0.5),smoothstep(0.08,0.22,landLuma));
  vec3 stream=open;
#if PLANET_DETAIL_LAYERS >= 2
  // Once a channel spans several pixels, light the sloping banks, expose
  // patches of sediment and let the world's water colour deepen midstream.
  float radius=riverHalfWidth(lines.y);
  float resolved=smoothstep(0.6,2.4,radius*pxPerCell)*(1.0-frozen)*(1.0-uTar)*(1.0-lake);
  if(resolved>0.0 && bank.z<0.32) {
    // Vary the width about the same centreline. Let the last stretch
    // spread out at sea level, keeping the banks inside the search area.
    float bar=terrainNoise(n*440.0+uCloudSeed);
    float grain=(terrainNoise(n*1030.0+7.3)-0.5)*forgeOctaveFade(1030.0,footprint);
    float flow=resolved*(1.0-dry);
    float mouth=1.0-smoothstep(0.0,0.035,altitude);
    float width=radius+flow*min(0.14,radius*(0.56*(bar-0.5)+0.34*grain+mouth*0.48));
    float centre=bank.z+radius,edge=centre-width;
    float aa=0.85/pxPerCell;
    lines.x=mix(lines.x,1.0-smoothstep(-aa,aa,edge),flow);
    // Use the same edge for relief, gravel and the colour of the river bed.
    float slope=1.0-smoothstep(0.0,min(0.09+0.16*lines.y,0.32+radius-width),abs(edge));
    vec3 east=landEast(n);
    vec2 side=bank.xy/max(length(bank.xy),0.001);
    relief+=(side.x*east+side.y*cross(east,n))*slope*resolved*(0.022+0.035*lines.y);
    float gravel=smoothstep(0.51,0.88,bar+grain*0.42);
    vec3 lip=mix(land*0.81,mix(land,uSand,0.21),gravel);
    land=mix(land,lip,slope*resolved);
    float shoal=1.0-smoothstep(0.0,width*1.25,-edge);
    vec3 bed=mix(uOcean*0.70+vec3(0.011,0.028,0.018),silt,0.19*bar);
    stream=mix(open,mix(bed,silt*1.58,shoal*(0.23+gravel*0.58)),resolved);
    // An occasional sandbar, only where both channels beside it can resolve.
    float broad=smoothstep(0.115,0.16,radius)*smoothstep(2.45,3.8,width*pxPerCell);
    float island=width*min((bar+0.24*grain-0.665)*2.65,0.42)-centre;
    float exposed=flow*broad*smoothstep(-aa,aa,island);
    lines.x*=1.0-exposed;
    land=mix(land,mix(silt,uSand,0.29+grain*0.17),exposed);
  }
#endif
  // Far away, rivers fade to their precomputed mean coverage instead of sparkling.
  float river=mix(min(waterMap.a,0.6),lines.x,lineWeight);
  // Ice sheets bury small rivers; big ones show as frozen channels.
  river*=1.0-smoothstep(0.55,0.95,frozen)*(1.0-lines.y*0.6);
  vec3 ice=mix(land,vec3(0.8,0.86,0.92),0.5);
  vec3 tar=vec3(0.012,0.01,0.009);
  // Dry beds: pale, sandy wadis, a little darker in their shaded floors.
  vec3 wadi=mix(land*1.12,uSand,0.4);
  vec3 channel=mix(stream,ice,frozen);
  channel=mix(channel,wadi,dry);
  // Tar worlds: the big channels carry tar down to the tar seas.
  channel=mix(channel,tar,uTar*smoothstep(0.45,0.75,lines.y));
  float lakeIce=smoothstep(0.1,0.4,frozen);
#ifdef PLANET_ORBIT_SEA
  // Deep lakes are as dark as the sea, a little greener; their shelving margins
  // show a silty, weedy bottom tinted by the ground around them.
  float lakeShallow=exp(-max(waterMap.r-0.05,0.0)*5.0);
  vec3 lakeColour=mix(uOcean*vec3(0.24,0.36,0.42),mix(land*0.5,uOcean*1.1+vec3(0.03,0.06,0.03),0.55),lakeShallow*0.85);
  lakeColour=mix(lakeColour,ice,lakeIce);
#else
  vec3 lakeColour=mix(mix(uOcean*0.7,uOcean*1.15+vec3(0.02,0.05,0.04),smoothstep(0.05,0.02,waterMap.r)),ice,lakeIce);
#endif
  if(uTar>0.5 && lake>0.0 && dry<1.0)
    lakeColour=tarSurface(n,(waterMap.r-0.05)*${f(LAKE_DEPTH)},footprint).rgb;
  land=mix(land,open,marsh*pools*0.6);
  land=mix(land,channel,${lookLiteral('rivers', 'river')}*mix(0.9,0.6,dry));
  // Dry basins hold soft-edged salt pans, not water.
  float pan=smoothstep(0.03,0.5,waterMap.r)*dry*(1.0-frozen)*(1.0-uTar);
  land=mix(land,mix(land,vec3(0.8,0.77,0.7),0.45),pan*0.6);
  // Snow-covered lakes all but vanish under the snow instead of reading as flat pale blobs.
  lake*=(1.0-dry)*(1.0-lakeIce*0.85);
  land=mix(land,lakeColour,${lookLiteral('lakes', 'lake')});
  // Night glow follows the big rivers more than their creeks; unresolved, the mean cover.
  float glowing=mix(min(waterMap.a,0.6)*0.6,lines.x*mix(0.25,1.0,smoothstep(0.1,0.7,lines.y)),lineWeight)
    *(1.0-smoothstep(0.55,0.95,frozen)*(1.0-lines.y*0.6))*(1.0-0.7*dry);
  // x: open water for glint, y: flat water surface, z: glowing river cover.
  wet=vec3(max(lake,river*(1.0-dry))*(1.0-frozen),lake,glowing);
  return land;
}
#endif

#ifdef PLANET_TERRAIN_SHADOWS
/**
 * Direct sun left past the baked horizon (x) and the mean sky occlusion (y). n
 * is the sphere direction; lift raises this pixel by relief the bake cannot see.
 */
vec2 terrainShadow(vec3 n, vec2 uv, vec3 sun, float lift, float wrap) {
  vec4 ha=landLightTile(uv,0.0)*${f(HORIZON_RANGE)}+${f(HORIZON_MIN)};
  vec4 hb=landLightTile(uv,1.0)*${f(HORIZON_RANGE)}+${f(HORIZON_MIN)};
#ifdef PLANET_RELIEF
  // The horizons were baked from the full relief; compress them like the slopes
  // that light the ground (reliefNormal), so shadows and shading agree.
  vec4 ta=RELIEF_GAIN*tan(ha),tb=RELIEF_GAIN*tan(hb);
  ha=atan(ta*inversesqrt(1.0+ta*ta/(RELIEF_CAP*RELIEF_CAP)));
  hb=atan(tb*inversesqrt(1.0+tb*tb/(RELIEF_CAP*RELIEF_CAP)));
#endif
  float horizons[8]=float[8](ha.x,ha.y,ha.z,ha.w,hb.x,hb.y,hb.z,hb.w);
  vec3 east=landEast(n),north=cross(east,n);
  vec3 across=sun-n*dot(n,sun);
  float slot=mod(atan(dot(across,north),dot(across,east))*${f(HORIZON_DIRECTIONS / (Math.PI * 2))}+8.0,8.0);
  int i0=int(floor(slot));
  float horizon=mix(horizons[i0],horizons[(i0+1)&7],fract(slot));
  float elevation=asin(clamp(dot(n,sun),-1.0,1.0));
  // Taller horizons are usually further away, so their shadow edges are softer.
#ifdef PLANET_RELIEF
  float penumbra=0.035*(1.0+3.0*max(horizon,0.0));
#else
  float penumbra=0.02*(1.0+3.0*max(horizon,0.0));
#endif
  // The air's twilight wrap reaches a little past the horizon, as it does past
  // the terminator, so level ground keeps the same terminator.
  float lit=smoothstep(-penumbra,penumbra,elevation-horizon+lift+wrap);
  float occlusion=0.0;
  for(int k=0;k<8;k++) occlusion+=sin(max(horizons[k],0.0));
  return vec2(${lookMultiplier('terrainShadow') === 1 ? 'lit' : `clamp(1.0-(1.0-lit)*${lookMultiplier('terrainShadow').toFixed(6)},0.0,1.0)`},occlusion*${lookLiteral('terrainShadow', '0.125')});
}
#endif
`
