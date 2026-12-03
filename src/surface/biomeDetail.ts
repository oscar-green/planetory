import * as THREE from 'three'
import { devOption } from '../runtime.js'
import type { PlanetDefinition } from '../generator/definition.js'

/*
 * Per-pixel biome detail over the canonical biome map. The shader rebuilds the
 * CPU climate (temperature from the pinned noise, moisture/ridge/height from the
 * canonical field) and recomputes the biome weights twice: once exactly as the
 * CPU does, once with narrower transitions and fine fractal perturbation. Only
 * the difference is added to the canonical colour, so the canonical map keeps
 * deciding the layout and any reconstruction error cancels; detail changes the
 * edges and adds variation inside each biome. Presentation only.
 */
const BIOME_ORDER = ['snow', 'tundra', 'rock', 'desert', 'grass', 'forest', 'jungle'] as const

/** One shared switch: in development builds `?biomeDetail=off` shows the canonical blend for comparison. */
export const biomeDetailSwitch = {
  get value() {
    return devOption('biomeDetail') === 'off' ? 0 : 1
  },
}

export function biomeDetailUniforms(body: PlanetDefinition) {
  const c = body.climate
  return {
    uBiomeDetail: biomeDetailSwitch,
    uClimateSeed: { value: c.seed >>> 0 },
    uClimate: { value: new THREE.Vector4(c.warmth, c.latitudeCooling, c.lapse, 0) },
    // THREE.Color converts the sRGB palette to linear light, like the CPU field.
    uBiomePalette: { value: BIOME_ORDER.map(name => new THREE.Color(body.palette[name])) },
  }
}

export const biomeDetailSampling = /* glsl */ `
uniform float uBiomeDetail;
uniform uint uClimateSeed;
uniform vec4 uClimate;
uniform vec3 uBiomePalette[7];
uniform float uVegetation;
// GPU mirror of shared/planetSurface/noise.ts; uint arithmetic wraps like Math.imul.
float climateCorner(uint xy, uint z) {
  uint h=xy^z;
  h=(h^(h>>13u))*1274126177u;
  return float(h^(h>>16u))/4294967295.0;
}
float climateNoise(vec3 p, uint seed) {
  vec3 i=floor(p),f=p-i;
  vec3 u=f*f*f*(f*(f*6.0-15.0)+10.0);
  ivec3 c=ivec3(i);
  uint x0=uint(c.x)*374761393u,x1=uint(c.x+1)*374761393u;
  uint y0=uint(c.y)*668265263u,y1=uint(c.y+1)*668265263u;
  uint z0=uint(c.z)*2147483647u,z1=uint(c.z+1)*2147483647u;
  uint a=x0^y0^seed,b=x1^y0^seed,d=x0^y1^seed,e=x1^y1^seed;
  return mix(
    mix(mix(climateCorner(a,z0),climateCorner(b,z0),u.x),mix(climateCorner(d,z0),climateCorner(e,z0),u.x),u.y),
    mix(mix(climateCorner(a,z1),climateCorner(b,z1),u.x),mix(climateCorner(d,z1),climateCorner(e,z1),u.x),u.y),u.z);
}
float climateFbm(vec3 n, float scale, uint seed) {
  float value=0.0,weight=0.0,amplitude=0.5;
  for(int i=0;i<3;i++) {
    value+=climateNoise(n*scale+vec3(17.3,-11.7,29.1),seed+uint(i)*1973u)*amplitude;
    weight+=amplitude;amplitude*=0.48;scale*=2.03;
  }
  return value/weight;
}
// The CPU's smooth(a, b, x), narrowed about its midpoint by sharpness (1 = exact).
float biomeStep(float a, float b, float x, float sharpness, float minimum) {
  float centre=(a+b)*0.5,span=max((b-a)*0.5*sharpness,minimum);
  return smoothstep(centre-span,centre+span,x);
}
vec3 biomeBlend(float temperature, float moisture, float altitude, float ridge, float sharpness, vec3 minimum, float growth) {
  float snow=1.0-biomeStep(0.12,0.27,temperature,sharpness,minimum.x);
  float tundra=(1.0-snow)*(1.0-biomeStep(0.25,0.4,temperature,sharpness,minimum.x));
  float rock=(1.0-snow-tundra)*biomeStep(0.31,0.59,altitude,sharpness,minimum.z)*biomeStep(0.62,0.92,ridge,sharpness,minimum.z)*0.86;
  float available=max(0.0,1.0-snow-tundra-rock);
  float vegetation=biomeStep(0.19,0.49,moisture,sharpness,minimum.y)*growth;
  float forestMix=biomeStep(0.46,0.72,moisture,sharpness,minimum.y);
  float tropical=biomeStep(0.58,0.83,temperature,sharpness,minimum.x);
  float forest=available*vegetation*forestMix;
  return uBiomePalette[0]*snow+uBiomePalette[1]*tundra+uBiomePalette[2]*rock
    +uBiomePalette[3]*available*(1.0-vegetation)+uBiomePalette[4]*available*vegetation*(1.0-forestMix)
    +uBiomePalette[5]*forest*(1.0-tropical)+uBiomePalette[6]*forest*tropical;
}
/**
 * Canonical colour plus crisp edges and sub-biome variation. fine is zero-mean
 * fractal noise; minimum holds the screen widths of temperature, moisture and
 * altitude, measured by the caller outside any branch, so edges never get
 * narrower than about a pixel.
 */
vec3 detailedBiomeColour(vec3 canonical, vec3 n, float elevation, float moisture, float ridge, float fine, float variation, vec3 minimum) {
  if(uBiomeDetail<0.5) return canonical;
  float altitude=max(0.0,(elevation-uSea)/(1.0-uSea));
  float temperature=clamp(uClimate.x-uClimate.y*pow(abs(n.y),1.65)-altitude*uClimate.z
    +(climateFbm(n,3.2,uClimateSeed)-0.5)*0.23,0.0,1.0);
  vec3 exact=biomeBlend(temperature,clamp(moisture,0.0,1.0),altitude,ridge,1.0,vec3(0.0),1.0);
  // Fractal perturbation breaks edges into fingers without moving positions.
  // Barren looks drop vegetation here; subtracting the exact blend also
  // removes the canonical map's faint green.
  vec3 crisp=biomeBlend(temperature+fine*0.06,clamp(moisture+fine*0.12,0.0,1.0),altitude+fine*0.06,ridge+fine*0.14,0.25,minimum,uVegetation);
  // Sub-biome variation: wetter ground is lusher and darker, drier ground paler.
  float lush=clamp((moisture+fine*0.04-0.5)*2.5,-1.0,1.0);
  crisp*=(1.0-lush*0.07)*(0.92+variation*0.16);
  return max(canonical+crisp-exact,vec3(0.0));
}
`
