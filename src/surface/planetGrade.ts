import * as THREE from 'three'

/*
 * Per-world colour grade for solid worlds: how the shader responds to the saved
 * palette. Land albedo is graded in Oklab (Ottosson 2020) for lower, more
 * natural chroma, olive greens and a darker-forest/brighter-desert lightness
 * curve; open water turns darker and less saturated; snow and ice keep blue
 * shadow sides. No textures or noise of its own, and no change to geography,
 * land/water or saved palettes. Compiled in when PLANET_GRADE is defined.
 */
/** Presentation colour-grade controls; these do not change canonical geography. */
export type PlanetGrade = Readonly<{
  /** Land chroma scale in Oklab; 1 keeps the palette's saturation. */
  chroma: number
  /** Land lightness contrast about the mid tones: forests darker, deserts brighter. */
  contrast: number
  /** Rotates greens toward yellow (radians): emerald becomes olive. */
  olive: number
  /** Land white balance, multiplied in linear light. */
  tint: readonly [number, number, number]
  /** Open-water lightness and chroma scales. */
  ocean: readonly [number, number]
  /** Ambient fill colour, normalised to keep the fill level. */
  fill: readonly [number, number, number]
  /** Blue on the shadow side of snow and ice, 0..1. */
  coldShadow: number
  /** Sunlight exposure. */
  exposure: number
  /** Pushes pale dry plains from cream toward ochre, 0..1. */
  ochre: number
  /** Pulls every land hue toward one hue: [angle in Oklab radians, strength 0..1]. */
  harmony: readonly [number, number]
}>

export const EARTHLIKE: PlanetGrade = Object.freeze({
  chroma: 0.72,
  contrast: 1.25,
  olive: 0.28,
  tint: [1.03, 1, 0.94] as const,
  ocean: [0.8, 0.75] as const,
  fill: [0.72, 0.86, 1.15] as const,
  coldShadow: 0.6,
  exposure: 1,
  ochre: 1,
  harmony: [0, 0] as const,
})

export function grade(options: Partial<PlanetGrade>): PlanetGrade {
  return Object.freeze({ ...EARTHLIKE, ...options })
}

/** The grade's uniforms for a solid surface; gas giants have none. */
export function planetGradeUniforms(g: PlanetGrade): Record<string, THREE.IUniform> {
  const fill = new THREE.Vector3(...g.fill)
  fill.divideScalar(fill.dot(new THREE.Vector3(0.2126, 0.7152, 0.0722)))
  return {
    uGradeLand: { value: new THREE.Vector4(g.chroma, g.contrast, g.olive, g.exposure) },
    uGradeTint: { value: new THREE.Vector3(...g.tint) },
    uGradeOcean: { value: new THREE.Vector2(...g.ocean) },
    uGradeFill: { value: fill },
    uGradeExtra: { value: new THREE.Vector4(g.coldShadow, g.ochre, ...g.harmony) },
  }
}

/** Grade functions for the solid shader; identity when the grade is off. */
export const planetGradeSampling = /* glsl */ `
#ifdef PLANET_GRADE
uniform vec4 uGradeLand, uGradeExtra;
uniform vec3 uGradeTint, uGradeFill;
uniform vec2 uGradeOcean;
vec3 gradeOklab(vec3 c) {
  vec3 lms=mat3(0.4122214708,0.2119034982,0.0883024619,0.5363325363,0.6806995451,0.2817188376,
    0.0514459929,0.1073969566,0.6299787005)*max(c,vec3(0.0));
  return mat3(0.2104542553,1.9779984951,0.0259040371,0.7936177850,-2.4285922050,0.7827717662,
    -0.0040720468,0.4505937099,-0.8086757660)*pow(lms,vec3(1.0/3.0));
}
vec3 gradeLinear(vec3 lab) {
  vec3 lms=mat3(1.0,1.0,1.0,0.3963377774,-0.1055613458,-0.0894841775,0.2158037573,-0.0638541728,-1.2914855480)*lab;
  return max(mat3(4.0767416621,-1.2684380046,-0.0041960863,-3.3077115913,2.6097574011,-0.7034186147,
    0.2309699292,-0.3413193965,1.7076147010)*(lms*lms*lms),vec3(0.0));
}
/** Land albedo. province: zero-mean regional noise; grain: 0..1 local relief detail. */
vec3 gradeLand(vec3 c, float province, float grain) {
  vec3 lab=gradeOklab(c);
  // Lightness: darker forests, slightly brighter deserts (asymmetric about
  // the mid tones), and snow pulled off flat white with a little grain.
  float pivot=0.6,dl=lab.x-pivot;
  lab.x=pivot+dl*(dl<0.0?uGradeLand.y:1.0+(uGradeLand.y-1.0)*0.25);
  float snow=smoothstep(0.82,0.9,lab.x)*(1.0-smoothstep(0.02,0.06,length(lab.yz)));
  lab.x*=1.0-snow*(0.03+0.17*(1.0-grain));
  // Scorched and lush provinces at regional scale.
  lab.x*=1.0+province*0.25*(1.0-snow);
  // Greens toward olive and khaki; provinces swing the hue a little either way.
  float green=smoothstep(0.0,0.03,-lab.y);
  float turn=uGradeLand.z*green+province*0.5;
  // One-hue worlds pull every colourful hue toward their own.
  float chroma=length(lab.yz);
  float toward=uGradeExtra.z-atan(lab.z,lab.y);
  toward=mod(toward+3.14159265,6.2831853)-3.14159265;
  // The rotation below turns hues clockwise for a positive angle.
  turn-=toward*uGradeExtra.w*smoothstep(0.02,0.06,chroma);
  lab.yz=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*lab.yz;
  // Greens lose more chroma than ochres and rusts.
  float warm=smoothstep(0.0,0.05,lab.z)*(1.0-green);
  lab.yz*=mix(uGradeLand.x,min(1.0,uGradeLand.x+0.2),warm)*(1.0+province*0.35);
  // Pale dry plains read ochre rather than cream.
  float dry=warm*smoothstep(0.6,0.78,lab.x)*(1.0-snow)*uGradeExtra.y;
  lab.x-=dry*0.04;
  lab.yz=lab.yz*(1.0+dry*0.18)+vec2(0.004,0.003)*dry;
  return gradeLinear(lab)*uGradeTint;
}
/** Open water: darker and calmer; shelves keep more of their colour. */
vec3 gradeWater(vec3 c, float shelf) {
  vec3 lab=gradeOklab(c);
  lab.x*=mix(uGradeOcean.x,1.0,shelf*0.5);
  lab.yz*=mix(uGradeOcean.y,1.0,shelf*0.3);
  return gradeLinear(lab);
}
/** Blue shadow sides on snow and ice. */
vec3 gradeShadow(vec3 albedo, float diffuse) {
  float whiteness=smoothstep(0.42,0.65,min(albedo.r,min(albedo.g,albedo.b)));
  return mix(vec3(1.0),vec3(0.62,0.78,1.1),uGradeExtra.x*whiteness*(1.0-smoothstep(0.0,0.55,diffuse)));
}
vec3 gradeFill(vec3 fill) { return fill*1.15*uGradeFill; }
#ifdef PLANET_SUN_TINT
vec3 gradeExposure() { return uGradeLand.w*PLANET_SUN_TINT; }
#else
float gradeExposure() { return uGradeLand.w; }
#endif
#else
vec3 gradeLand(vec3 c, float province, float grain) { return c; }
vec3 gradeWater(vec3 c, float shelf) { return c; }
vec3 gradeShadow(vec3 albedo, float diffuse) { return vec3(1.0); }
vec3 gradeFill(vec3 fill) { return fill; }
#ifdef PLANET_SUN_TINT
vec3 gradeExposure() { return PLANET_SUN_TINT; }
#else
float gradeExposure() { return 1.0; }
#endif
#endif
`
