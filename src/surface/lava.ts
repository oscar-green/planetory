import { NIGHT_PERIOD_SECONDS } from './nightSide.js'

/*
 * Lava seas, presentation only. Molten rock floods the lowest dry ground of
 * hot regions the way plains flood a moon's lowlands (moonSurface.ts): a level
 * over the canonical height, roughened by fractal detail, so seas and lakes
 * have real shores, islands and bays. Older flows lie above it as dark basalt.
 * The melt wears a cooling crust: plates of several sizes split by thin
 * incandescent seams, more and hotter toward the middle of hot seas, with open
 * melt where the crust is thin. Plates drift and seams pulse with shared time.
 * Colour follows a temperature ramp tinted by the lava colour. Every scale
 * fades to its mean before it is smaller than a pixel, so a sea seen from
 * orbit is a glowing region that resolves into plates, seams and cracks.
 */
export const lavaSampling = /* glsl */ `
/** One cycle per wrap of shared time, so motion is seamless. */
const float LAVA_CYCLE=6.28318530718/${NIGHT_PERIOD_SECONDS.toFixed(1)};
struct Lava {
  /** Molten sea under its crust, and older basalt flows around it (each 0..1). */
  float melt, basalt;
  /** How hot the region is, and how far inside the melt and the flows a point lies. */
  float heat, depth, inside;
  /** The flood level over the basin measure. */
  float level;
  /** Glow reaching the ground around the melt, and the regional glow under cloud. */
  float halo, regional;
};
const vec3 LAVA_AROUND[12]=vec3[12](
  vec3(0.0,0.526,0.851),vec3(0.0,-0.526,0.851),vec3(0.0,0.526,-0.851),vec3(0.0,-0.526,-0.851),
  vec3(0.526,0.851,0.0),vec3(-0.526,0.851,0.0),vec3(0.526,-0.851,0.0),vec3(-0.526,-0.851,0.0),
  vec3(0.851,0.0,0.526),vec3(-0.851,0.0,0.526),vec3(0.851,0.0,-0.526),vec3(-0.851,0.0,-0.526));
/**
 * Height relative to the surrounding country: negative in basins. Fixed 3D
 * directions around the point, so there is no basis to flip at a pole.
 */
float lavaBasin(vec3 n, float altitude, float radius) {
  float sum=0.0;
  for(int k=0;k<12;k++) sum+=texture(uField,sphereUv(normalize(n+LAVA_AROUND[k]*radius))).r;
  return altitude-(sum/12.0-uSea);
}
/** Masks for one fragment. It takes derivatives, so call it outside per-pixel branches. */
Lava lavaField(vec3 n, float altitude, float dry, float footprint) {
  Lava l=Lava(0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0);
  vec3 s=n+uCloudSeed*0.37;
  float province=latticeFbm(s+71.0,1.7,3,0.5,footprint);
  l.heat=smoothstep(-0.12,0.3,province);
  // Lava pools in basins, lower ground first; tar seas around a basin lift
  // nothing, so lava and tar keep apart.
  float basin=lavaBasin(n,altitude,0.11)+0.3*altitude;
  l.level=mix(-0.075,0.014,l.heat);
  float shore=basin-l.level;
  l.halo=exp(-max(shore,0.0)/0.012)*l.heat*dry;
  l.regional=smoothstep(0.04,-0.03,shore)*l.heat*dry;
  // Far above any flow: the rough shores below cannot reach here. Derivatives
  // taken past this branch are only wrong where both masks are zero anyway.
  if(shore>0.07||dry<=0.0) return l;
  // Shores are roughened at every resolved scale, for bays and islands.
  float rough=latticeFbm(s-37.0,20.0,PLANET_RELIEF_OCTAVES,0.58,footprint);
  float above=shore+rough*0.022;
  float width=clamp(fwidth(above)*0.7,1e-5,0.01);
  // Lava quenches to a black rim where it meets a sea of tar or water.
  float quench=smoothstep(0.002,0.014,altitude+rough*0.006);
  l.melt=smoothstep(width,-width,above)*dry*quench;
  l.depth=max(-above,0.0);
  // Older flows spill further, lobed by their own roughness.
  float flows=latticeFbm(s+13.0,14.0,PLANET_RELIEF_OCTAVES,0.6,footprint);
  float aboveFlows=above+(flows-rough)*0.02-0.006-0.014*smoothstep(-0.3,0.2,province);
  float flowWidth=clamp(fwidth(aboveFlows)*0.7,1e-5,0.01);
  l.basalt=smoothstep(flowWidth,-flowWidth,aboveFlows)*dry;
  l.inside=max(-aboveFlows,0.0);
  return l;
}
/** Temperature 0..1 to emitted light: deep red, the lava colour, yellow, near white. */
vec3 lavaRamp(float t) {
  vec3 tint=PLANET_LAVA;
  vec3 c=mix(tint*tint*vec3(0.55,0.3,0.25),tint,smoothstep(0.1,0.5,t));
  c=mix(c,mix(tint,vec3(1.0,0.86,0.45),0.7),smoothstep(0.5,0.8,t));
  c=mix(c,vec3(1.0,0.97,0.9),smoothstep(0.85,1.0,t));
  return c*(0.18+1.7*t*t*t);
}
/** Surface distance to the nearest plate edge, in cell units (Quilez's exact edge distance). */
float lavaPlates(vec3 p, vec3 up) {
  vec3 i=floor(p),f=fract(p),nearest=vec3(0.0),home=vec3(0.0);
  float d1=8.0;
  for(int z=-1;z<=1;z++) for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) {
    vec3 c=vec3(x,y,z),r=c+forgeHash3(i+c)-f;
    float d=dot(r,r);
    if(d<d1) { d1=d; nearest=r; home=c; }
  }
  float edge=8.0;
  for(int z=-1;z<=1;z++) for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) {
    vec3 c=home+vec3(x,y,z),r=c+forgeHash3(i+c)-f,d=r-nearest;
    float l=dot(d,d);
    if(l<1e-6) continue;
    vec3 normal=d*inversesqrt(l);
    // The sphere cuts each face at an angle: measure along the surface, so seams keep their width.
    float across=max(length(normal-up*dot(normal,up)),0.3);
    edge=min(edge,dot(0.5*(nearest+r),normal)/across);
  }
  return edge;
}
/**
 * Cover of a seam of the given width with a flat, hot middle. Narrower than a
 * pixel it spreads to one at the same total light; unresolved it is its mean.
 */
float lavaSeam(float edge, float width, float pixel, float resolved) {
  float w=max(width,pixel*0.8);
  // Wide seams (open melt) keep a crisp edge; thin ones taper from a hot middle.
  float soft=min(w*0.7,max(pixel*1.2,0.012));
  float line=(1.0-smoothstep(w-soft,w,edge))*(width/w);
  return mix(min(1.0,2.2*width),line,resolved);
}
/** Light given off by the crusted melt, and the crust's albedo. */
vec3 lavaCrust(vec3 n, Lava l, float footprint, out vec3 albedo) {
  vec3 s=n+uCloudSeed*0.37;
  float t=uNightTime*LAVA_CYCLE;
  // Hotter toward the middle of a sea and in hot regions.
  float hot=clamp(l.heat*0.45+0.7*smoothstep(0.0,0.05,l.depth),0.0,1.0);
  // The crust drifts as rafts, slowly back and forth, differently by region.
  float phase=latticeFbm(s+5.0,2.2,2,0.5,footprint)*5.0;
  vec3 m=n+vec3(sin(t*3.0+phase),sin(t*2.0+phase*1.3+1.0),cos(t*3.0+phase*0.7))*0.0025;
  // Seams breathe: a slow pulse travelling through the crust.
  float pulse=0.8+0.2*sin(t*60.0+terrainNoise(m*40.0+s)*12.0);
  // Upwellings thin the crust: seams there widen into open melt with plates adrift.
  float well=latticeFbm(m+s*1.3+3.0,7.0,4,0.55,footprint)+hot*0.4;
  float thin=smoothstep(0.35,0.75,well);
  // Gently bent edges, not straight polygons.
  vec3 bend=vec3(terrainNoise(m*95.0),terrainNoise(m*95.0+19.1),terrainNoise(m*95.0-7.3))-0.5;
  vec3 at=m+bend*0.007+uCloudSeed*0.11;
  const float PLATES=32.0;
  // Large plates everywhere.
  float pixel=footprint*PLATES;
  float resolved=1.0-smoothstep(0.15,0.45,pixel);
  float edge=resolved>0.0?lavaPlates(at*PLATES,n):1.0;
  float width=mix(0.018,0.036,hot)+thin*thin*0.3;
  float seam=lavaSeam(edge,width,pixel,resolved);
  // The middle of a wide seam is hotter than its edges.
  float centre=mix(0.5,smoothstep(width,width*0.2,edge),resolved);
  // Open melt churns: darker skins stretch across it and tear, so only small cores run white.
  float skin=terrainNoise(at*PLATES*7.0+vec3(sin(t*20.0),cos(t*20.0),sin(t*13.0))*0.6);
  skin=smoothstep(0.45,0.7,skin)*(1.0-smoothstep(0.3,0.6,pixel*11.0))+0.25*smoothstep(0.3,0.6,pixel*11.0);
  float core=centre*smoothstep(0.9,1.0,thin)*smoothstep(0.5,1.0,hot);
  float seamHeat=mix(0.48+0.3*hot,0.58+0.12*centre-0.16*skin+0.3*core*core*core,thin)*(0.92+0.08*pulse);
  // Crust between the seams keeps a dull red warmth, more beside the seams.
  float warmth=mix(0.3,exp(-edge/0.1),resolved)*hot;
  vec3 glow=lavaRamp(0.3)*(0.25+0.75*warmth)*hot;
#if PLANET_DETAIL_LAYERS >= 2
  // Hot crust breaks into smaller plates.
  float split=smoothstep(0.3,0.8,hot);
  if(split>0.0) {
    float pixel2=pixel*2.7;
    float resolved2=1.0-smoothstep(0.15,0.45,pixel2);
    float edge2=resolved2>0.0?lavaPlates(at*PLATES*2.7+31.0,n):1.0;
    float seam2=lavaSeam(edge2,0.03+thin*0.1,pixel2,resolved2)*split;
    glow+=lavaRamp(0.42+0.25*hot+0.2*thin)*seam2*(1.0-seam)*pulse;
  }
  // Fine cooling cracks across every plate, seen only close up.
  float pixel3=footprint*PLATES*9.0;
  float resolved3=1.0-smoothstep(0.2,0.5,pixel3);
  float crackLine=1.0-abs(terrainNoise(at*PLATES*9.0)*2.0-1.0);
  crackLine=max(crackLine,1.0-abs(terrainNoise(at*PLATES*21.0+4.0)*2.0-1.0)*1.6);
  float cracks=mix(0.08,smoothstep(0.9,0.99,crackLine),resolved3);
  glow+=lavaRamp(0.3)*cracks*0.6*(0.3+hot)*(1.0-seam);
#endif
  glow=mix(glow,lavaRamp(seamHeat),seam);
  float grain=terrainNoise(m*160.0+s);
  albedo=mix(vec3(0.032,0.029,0.028)*(0.8+0.4*grain),vec3(0.2,0.04,0.01),seam);
  return glow;
}
`

/** Evaluated once after the height is known; the crust only where there is melt. */
export const lavaField = /* glsl */ `
  Lava lava=Lava(0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0);
  vec3 lavaLight=vec3(0.0),lavaAlbedo=vec3(0.0);
  // Lava stays on low dry ground; derivatives are only wrong far above it.
  if(uLava>0.0&&altitude>-0.02&&altitude<0.3) {
    lava=lavaField(n,altitude,coast*(1.0-biome.a),surfaceFootprint);
    if(lava.melt>0.0) lavaLight=lavaCrust(n,lava,surfaceFootprint,lavaAlbedo);
  }`

/** Where lava stands the ground is flat melt or dark basalt (inside the land block). */
export const lavaGround = /* glsl */ `
    if(lava.melt+lava.basalt>0.0) {
      // Fresh flows are glassy black; older lobes brown and dusty, and desert
      // dust drifts over their outer edges.
      float age=smoothstep(-0.35,0.35,biomeVariation+biomeFine*0.4);
      vec3 basalt=mix(vec3(0.045,0.043,0.044),vec3(0.13,0.1,0.082),age)*(0.8+detail*0.4+hills.x*0.15);
      float dusted=mix(0.55,1.0,smoothstep(-0.25,0.25,biomeFine+smoothstep(0.0,0.01,lava.inside)-0.5));
      land=mix(land,basalt,lava.basalt*(1.0-lava.melt)*dusted*uLava);
      land=mix(land,lavaAlbedo,lava.melt*uLava);
    }`

/*
 * Lava's light, added in display space after clouds: by day black basalt with
 * dull red seams, the glow taking over through twilight. At night the melt
 * warms the ground around it and lights cloud and dust from below.
 */
export const lavaEmission = /* glsl */ `
  if(uLava>0.0&&lava.regional+lava.halo+lava.melt>0.0) {
    float lavaNight=nightSide(sunDot);
    float veil=1.0-cloudOpacity*edge;
    // Against daylight only the hottest light shows, dull and red.
    vec3 lavaGlow=lavaLight*mix(vec3(0.22,0.12,0.08),vec3(1.0),lavaNight)*lava.melt*veil;
    vec3 warm=lavaRamp(0.4);
    lavaGlow+=warm*lavaNight*(lava.halo*(1.0-lava.melt)*0.12*veil+lava.regional*(cloudOpacity*edge*0.7+dust*0.5));
    gl_FragColor.rgb+=lavaGlow*uLava;
  }`
