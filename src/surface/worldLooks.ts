import * as THREE from 'three'
import type { PlanetDefinition } from '../generator/definition.js'

type Rgb = readonly [number, number, number]

/**
 * Presentation-only surface character. Looks recolour and dress what is already
 * there; coastlines, land/water, saved palettes and placement never change.
 * A world's style chooses its look; `climateLook` derives one from saved climate.
 */
export type PlanetLook = Readonly<{
  /** What fills the basins: ordinary water, or black glossy tar. */
  liquid: 'water' | 'tar'
  /** Multiplies cloud colour: white water cloud, ochre dust, sulphur haze. */
  cloudTint: Rgb
  /** Scales cloud opacity; dry worlds carry less water cloud. */
  cloudAmount: number
  /** Scales cyclone size; stormy worlds carry larger and more storms. */
  storminess: number
  /** Speed of clouds across the ground, relative to the default wind. */
  windSpeed: number
  /** Rate of cloud formation, clearing and storm life cycles. */
  weatherChange: number
  /** Drifting dust storms over dry land, 0..1. */
  dust: number
  /** Crevassed blue glacier ice on frozen seas and snowfields, 0..1. */
  glacial: number
  /** Vegetation shown by biome detail: 1 as the canonical map, 0 bare ground. */
  vegetation: number
  /** Dry land as desert: carved highlands, sand seas and salt flats, 0..1. */
  desert: number
}>

export const DEFAULT_LOOK: PlanetLook = Object.freeze({
  liquid: 'water',
  cloudTint: [1, 1, 1] as const,
  cloudAmount: 1,
  storminess: 1,
  windSpeed: 1,
  weatherChange: 1,
  dust: 0,
  glacial: 0,
  vegetation: 1,
  desert: 0,
})

export function look(options: Partial<PlanetLook>): PlanetLook {
  return Object.freeze({ ...DEFAULT_LOOK, ...options })
}

/** A look taken from saved climate alone: hot dry worlds are dusty deserts, cold ones glacial. */
export function climateLook(body: PlanetDefinition): PlanetLook {
  const { warmth, wetness } = body.climate
  const dust = THREE.MathUtils.clamp((warmth - 1.05) * 3, 0, 1) * THREE.MathUtils.clamp((0.45 - wetness) * 4, 0, 1)
  return look({
    cloudAmount: 1 - dust * 0.5,
    dust,
    vegetation: 1 - dust,
    desert: dust,
    glacial: THREE.MathUtils.clamp((0.8 - warmth) * 4, 0, 1),
  })
}

export function lookUniforms(features: PlanetLook) {
  return {
    uTar: { value: features.liquid === 'tar' ? 1 : 0 },
    uCloudTint: { value: new THREE.Vector3(...features.cloudTint) },
    uCloudAmount: { value: features.cloudAmount },
    uDust: { value: features.dust },
    uGlacial: { value: features.glacial },
    uVegetation: { value: features.vegetation },
    uDesert: { value: features.desert },
  }
}

/*
 * Glacier ice on frozen seas and snowfields: bright firn over denser blue ice,
 * dark rock outcrops where land relief breaks through, meltwater lakes and
 * streams in the low sheet (melt ponds and open leads on sea ice), and soft
 * blue crevasse troughs where the ice flows. Detail fades before it becomes
 * sub-pixel. Dust: two low-frequency octaves drifting with the weather,
 * thickest over dry land. Both are albedo/composite only and never touch
 * height or land/water.
 */
export const worldLookSampling = /* glsl */ `
uniform vec3 uCloudTint;
uniform float uDust, uGlacial, uCloudAmount;
/** Distance to a noise zero crossing, in the noise's own units. */
float glacierLine(vec4 n) { return abs(n.x)/max(length(n.yzw),1e-4); }
/** rgb: albedo, a: glossy meltwater for the sun glint. relief: land relief, 0 at sea. */
vec4 glacierSurface(vec3 albedo, vec3 n, float ice, float relief, float onLand, float footprint) {
  if(uGlacial<=0.0||ice<=0.01) return vec4(albedo,0.0);
  vec4 sheet=fbmd(n+uCloudSeed*0.2+11.0,6.0,5,0.5,footprint);
  float fine=latticeFbm(n-uCloudSeed*0.2+3.0,45.0,5,0.6,footprint);
  float luma=dot(albedo,vec3(0.3,0.55,0.15));
  // Bright firn over older, denser blue ice.
  vec3 firn=mix(albedo,vec3(0.93,0.95,0.98)*max(luma,0.6),0.35);
  vec3 blue=vec3(0.55,0.72,0.88)*max(luma,0.55);
  vec3 surface=mix(firn,blue,smoothstep(-0.05,0.45,-sheet.x+fine*0.15)*0.6);
  // Rock outcrops: high land relief breaking through the ice, ragged edges.
  float exposure=relief*0.6+sheet.x*0.25+fine*0.22;
  // Soft crevasse troughs in icefalls, where steep ice approaches the rock;
  // the sheet's slope bends them into parallel arcs.
  float icefall=smoothstep(0.12,0.3,exposure)*(1.0-smoothstep(0.33,0.37,exposure))*onLand;
  float crevasse=0.0;
  // Each noise below is evaluated only where its weight is above zero.
  if(icefall>0.0&&footprint*85.0*3.0<0.6) {
    vec4 crack=noised(n*85.0+sheet.yzw*0.6+7.7);
    crevasse=exp(-pow(glacierLine(crack)/0.09,2.0))*icefall*(1.0-smoothstep(0.2,0.6,footprint*85.0*3.0));
  }
  surface=mix(surface,vec3(0.42,0.62,0.8)*max(luma,0.5),crevasse*0.3);
  float rock=smoothstep(0.35,0.39,exposure)*onLand;
  // Snow-dusted rims, darker bare rock where it is steepest.
  vec3 stone=uRock*(0.3+0.45*(fine*0.5+0.5))*(0.85+0.3*smoothstep(0.39,0.6,exposure));
  stone=mix(stone,firn,(1.0-smoothstep(0.37,0.47,exposure))*0.55);
  // Meltwater: many small pools in the low sheet and faint streams.
  float low=smoothstep(0.05,-0.3,sheet.x);
  float pools=latticeFbm(n+uCloudSeed*0.3-9.0,22.0,5,0.6,footprint)+fine*0.12;
  float lake=smoothstep(0.32,0.38,pools-(1.0-low)*0.3+(1.0-onLand)*0.04);
  float stream=0.0;
  if(low>0.0&&onLand>0.0&&footprint/0.0008<0.6) {
    vec4 channel=fbmd(n+uCloudSeed*0.4-4.1,30.0,3,0.5,footprint);
    stream=(1.0-smoothstep(0.0005,0.0011,glacierLine(channel)))*low
      *(1.0-smoothstep(0.2,0.6,footprint/0.0008))*onLand;
  }
  // Sea ice breaks into floes along straight cracks of dark open water.
  float lead=0.0;
  if(onLand<0.5&&footprint*18.0/0.03<0.6) {
    vec3 floe;
    vec2 cracks=voronoi(n*18.0+uCloudSeed*0.3+21.0,floe);
    lead=(1.0-smoothstep(0.015,0.035,cracks.y-cracks.x+fine*0.01))*(1.0-onLand)
      *step(0.45,forgeHash(floe+3.0))*(1.0-smoothstep(0.2,0.6,footprint*18.0/0.03));
  }
  float melt=max(max(lake,stream*0.35),lead)*(1.0-rock);
  surface=mix(surface,mix(vec3(0.06,0.24,0.4),vec3(0.03,0.08,0.13),lead),melt*0.85);
  surface=mix(surface,stone,rock);
  float amount=ice*uGlacial;
  return vec4(mix(albedo,surface,amount),melt*amount);
}
/** Near-black bitumen, browner where it thins at the shore. Alpha is the
 * fraction covered by rough skin, used to soften the sun's reflection. */
vec4 tarSurface(vec3 n, float below, float footprint) {
  float shallow=1.0-smoothstep(0.0,0.03,below);
  vec3 tar=mix(PLANET_TAR_DEEP,PLANET_TAR_SHORE,shallow);
  float crust=0.0;
#if PLANET_DETAIL_LAYERS >= 2
  float resolved=forgeOctaveFade(170.0,footprint);
  if(resolved>0.0) {
    // Curl the skin along broad contours. The finer flecks follow only
    // part of the bend, breaking up the folds without stretching into lines.
    vec3 p=n+uCloudSeed*0.13;
    vec3 flow=cross(n,noised(p*46.0).yzw);
    p+=0.0065*flow*inversesqrt(1.0+dot(flow,flow));
    float skin=latticeFbm(p,95.0,4,0.64,footprint*1.6,2.32);
    float flecks=latticeFbm(mix(n,p,0.55)+uCloudSeed*0.19,520.0,3,0.6,footprint,1.96);
    float fold=skin+flecks*0.29+shallow*0.32;
    crust=smoothstep(0.01,0.34,fold)*resolved;
    float seam=1.0-smoothstep(0.0,0.04+footprint*72.0,abs(fold-0.18));
    vec3 matte=mix(PLANET_TAR_SHORE,vec3(dot(PLANET_TAR_SHORE,vec3(0.3333))),0.56);
    tar=mix(tar,matte*(0.6+0.62*shallow+flecks*0.45),crust);
    tar+=matte*seam*0.26*resolved;
  }
#endif
  return vec4(tar,crust);
}
/*
 * Desert on dry land, without dunes: carved highlands with layered strata,
 * smooth low-relief sand seas with faint wind streaks, and bright salt flats
 * with polygon cracks in the lowest basins. Relief is scaled in place so bare
 * rock and lighting follow it.
 */
uniform float uDesert;
/** fine: the biome detail's zero-mean fractal noise, reused. */
vec3 desertSurface(vec3 land, vec3 n, float altitude, float moisture, float footprint, inout vec3 relief, vec4 carve, float fine) {
  float dry=max(smoothstep(0.32,0.12,moisture),1.0-uVegetation);
  float amount=uDesert*dry;
  if(amount<=0.0) return land;
  float highland=smoothstep(0.07,0.17,altitude+fine*0.03);
  // Carved highlands reuse the eroded mountain relief as canyons.
  // Plateaus keep a calm rock tone; strata show only on steep canyon walls.
  vec3 plateau=mix(land,uRock*vec3(1.05,0.86,0.72),0.35)*(0.88+0.24*(carve.x*0.5+0.5));
  float wall=smoothstep(0.12,0.32,length(carve.yzw-n*dot(carve.yzw,n))*0.036);
  float strata=fract(carve.x*3.5+altitude*9.0+fine*0.08);
  vec3 bands=mix(uRock*vec3(1.0,0.8,0.66),mix(land,uSand,0.5),smoothstep(0.3,0.6,strata));
  bands=mix(bands,uRock*0.6,smoothstep(0.82,0.95,strata)*0.5);
  vec3 highlands=mix(plateau,bands*(0.85+0.3*(carve.x*0.5+0.5)),wall*0.8);
  // Sand seas: smooth sand with faint east-west streaks along the trade winds.
  float streaks=terrainNoise(vec3(n.x*9.0,n.y*55.0,n.z*9.0)+uCloudSeed*0.2+fine*0.3)-0.5;
  vec3 sand=mix(uSand,land,0.25)*(0.94+streaks*0.12*(1.0-smoothstep(0.3,0.8,footprint*50.0))+fine*0.04);
  // Salt flats in the lowest dry basins, cracked into polygons when resolved.
  // Patchy and set back from the shore, so salt never outlines a coast.
  float basin=smoothstep(0.015,0.025,altitude)*smoothstep(0.06,0.035,altitude+fine*0.012);
  float patches=terrainNoise(n*6.0+uCloudSeed*0.4)*0.5+terrainNoise(n*17.0-uCloudSeed*0.4)*0.5+fine*0.3;
  float salt=basin*smoothstep(0.56,0.64,patches);
  float cracks=0.0, crackFade=1.0-smoothstep(0.2,0.6,footprint*260.0);
  // The polygon search only runs where salt shows and its cracks are resolved.
  if(salt*(1.0-highland)>0.001&&crackFade>0.0) {
    vec3 cell;
    vec2 polygons=voronoi(n*260.0+uCloudSeed,cell);
    cracks=(1.0-smoothstep(0.02,0.07,polygons.y-polygons.x))*crackFade;
  }
  vec3 crust=vec3(0.93,0.9,0.84)*(0.95+fine*0.05)*(1.0-cracks*0.25);
  vec3 desert=mix(sand,highlands,highland);
  desert=mix(desert,crust,salt*(1.0-highland));
  relief=mix(relief,relief*mix(0.3,1.0,highland)*(1.0-salt)+carve.yzw*0.012*highland,amount);
  return mix(land,desert,amount);
}
float dustAt(vec3 n, float moisture) {
  if(uDust<=0.0) return 0.0;
  vec3 wind=vec3(n.x*uSkyDrift.y-n.z*uSkyDrift.x,n.y,n.x*uSkyDrift.x+n.z*uSkyDrift.y);
  vec3 p=wind*4.5+uCloudSeed*0.3+uCloudEvolution*0.4;
  float storms=terrainNoise(p)*0.65+terrainNoise(p*2.7+4.1)*0.35;
  return smoothstep(0.56,0.8,storms)*smoothstep(0.6,0.2,moisture)*uDust;
}
`

/** Presentation-only gas giant character, layered over the canonical bands. */
export type GasLook = Readonly<{
  /** Fine zonal streaks and curls along band shear, 0..1. */
  turbulence: number
  /** Ice-giant softening: low contrast, smooth hazy colour, 0..1. */
  ice: number
  /** Hot-Jupiter thermal glow on the night side, 0..1. */
  thermal: number
}>

export function gasLookUniforms(features: GasLook) {
  return { uGasLook: { value: new THREE.Vector3(features.turbulence, features.ice, features.thermal) } }
}

/*
 * Appended to the canonical gas albedo (identity stays the CPU-pinned bands and
 * storms). Expects n, p, stormMask, eye, albedo and terrainNoise. Fine detail fades before it
 * becomes smaller than a pixel.
 */
export const gasLookShading = /* glsl */ `
  {
    float footprint=max(length(dFdx(n)),length(dFdy(n)));
    float resolved=1.0-smoothstep(0.2,0.65,footprint*140.0);
    // Thin streaks along the bands, with curls where neighbouring bands shear.
    float streaks=terrainNoise(vec3(p.x*9.0,p.y*140.0,p.z*9.0)+3.3)-0.5;
    float curls=terrainNoise(p*46.0+streaks*2.5)-0.5;
    albedo*=1.0+(streaks*0.16+curls*0.11)*resolved*uGasLook.x;
    // Storm interiors: a soft core and turbulent collar instead of the
    // concentric rings a pure twist draws through the bands.
    float stormCore=smoothstep(0.08,0.42,stormMask);
    vec3 stormTone=mix(mix(uGasPalette[3],uGasPalette[4],0.45),uGasPalette[4]*1.1,eye);
    // Sampled unwarped, so the turbulence does not redraw the twist's rings.
    float churn=terrainNoise(n*38.0+7.1)*0.6+terrainNoise(n*91.0-2.3)*0.4-0.5;
    albedo=mix(albedo,stormTone*(0.92+churn*0.45),stormCore*(0.7+0.25*eye));
    // Darker, hazier polar hoods.
    float polar=smoothstep(0.6,0.93,abs(n.y));
    albedo=mix(albedo,mix(albedo,uGasPalette[0]+uGasPalette[2]*0.25,0.55)*0.82,polar*0.75);
    // Ice giants: smooth methane haze over subdued bands.
    float luma=dot(albedo,vec3(0.3,0.55,0.15));
    vec3 haze=mix(vec3(luma),uGasPalette[2],0.65)*1.05;
    albedo=mix(albedo,mix(albedo,haze,0.8),uGasLook.y);
  }
`
