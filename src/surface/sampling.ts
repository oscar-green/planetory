/** Shared by the ground, developed patches and clouds. Sampling is part of world identity. */
export const surfaceSampling = /* glsl */ `
uniform float uCanonicalCubic;
// Fast cubic B-spline reconstruction for colour and bump detail. Canonical height
// uses explicit texel interpolation below, avoiding hardware filter precision differences.
vec4 sampleCubicField(sampler2D source, vec2 uv) {
  vec2 size=vec2(textureSize(source,0));
  vec2 p=uv*size-0.5, i=floor(p), f=fract(p);
  vec2 w0=pow(1.0-f,vec2(3.0))/6.0;
  vec2 w1=(3.0*f*f*f-6.0*f*f+4.0)/6.0;
  vec2 w2=(-3.0*f*f*f+3.0*f*f+3.0*f+1.0)/6.0;
  vec2 w3=f*f*f/6.0;
  vec2 g0=w0+w1, g1=w2+w3;
  vec2 a=(i-0.5+w1/g0)/size, b=(i+1.5+w3/g1)/size;
  return mix(mix(texture2D(source,a),texture2D(source,vec2(b.x,a.y)),g1.x),
             mix(texture2D(source,vec2(a.x,b.y)),texture2D(source,b),g1.x),g1.y);
}
vec4 sampleSurfaceField(vec2 uv) { return sampleCubicField(uField,uv); }
/** Two maps of one size share one set of B-spline coordinates: the same
 * fetches and weights as two sampleCubicField calls. */
void sampleCubicPair(sampler2D first, sampler2D second, vec2 uv, out vec4 x, out vec4 y) {
  vec2 size=vec2(textureSize(first,0));
  vec2 p=uv*size-0.5, i=floor(p), f=fract(p);
  vec2 w0=pow(1.0-f,vec2(3.0))/6.0;
  vec2 w1=(3.0*f*f*f-6.0*f*f+4.0)/6.0;
  vec2 w2=(-3.0*f*f*f+3.0*f*f+3.0*f+1.0)/6.0;
  vec2 w3=f*f*f/6.0;
  vec2 g0=w0+w1, g1=w2+w3;
  vec2 a=(i-0.5+w1/g0)/size, b=(i+1.5+w3/g1)/size;
  x=mix(mix(texture2D(first,a),texture2D(first,vec2(b.x,a.y)),g1.x),
        mix(texture2D(first,vec2(a.x,b.y)),texture2D(first,b),g1.x),g1.y);
  y=mix(mix(texture2D(second,a),texture2D(second,vec2(b.x,a.y)),g1.x),
        mix(texture2D(second,vec2(a.x,b.y)),texture2D(second,b),g1.x),g1.y);
}
// Explicit texel interpolation avoids device-dependent UNORM filtering precision
// in the authoritative height channel. Colour and bump detail use the faster path.
float geographyTexel(ivec2 p, ivec2 size) {
  p.x=((p.x%size.x)+size.x)%size.x;p.y=clamp(p.y,0,size.y-1);
  return texelFetch(uField,p,0).r;
}
vec4 geographyWeights(float f) {
  return vec4(pow(1.0-f,3.0),3.0*f*f*f-6.0*f*f+4.0,
    -3.0*f*f*f+3.0*f*f+3.0*f+1.0,f*f*f)/6.0;
}
vec4 sampleGeographyField(vec2 uv) {
  ivec2 size=textureSize(uField,0);
  vec2 p=uv*vec2(size)-0.5,f=fract(p);ivec2 i=ivec2(floor(p));
  float h=0.0;
  if(uCanonicalCubic>0.5) {
    vec4 wx=geographyWeights(f.x),wy=geographyWeights(f.y);
    // Wrap the four columns and clamp the four rows once: the same texels,
    // weights and summation order as wrapping every tap.
    ivec4 xs=(((i.x+ivec4(-1,0,1,2))%size.x)+size.x)%size.x;
    ivec4 ys=clamp(i.y+ivec4(-1,0,1,2),0,size.y-1);
    for(int y=0;y<4;y++)for(int x=0;x<4;x++)
      h+=texelFetch(uField,ivec2(xs[x],ys[y]),0).r*wx[x]*wy[y];
  } else {
    h=mix(mix(geographyTexel(i,size),geographyTexel(i+ivec2(1,0),size),f.x),
      mix(geographyTexel(i+ivec2(0,1),size),geographyTexel(i+ivec2(1,1),size),f.x),f.y);
  }
  return vec4(h,0.0,0.0,0.0);
}
/** Derivatives of the B-spline weights. */
vec4 geographySlopeWeights(float f) {
  return vec4(-0.5*(1.0-f)*(1.0-f),1.5*f*f-2.0*f,-1.5*f*f+f+0.5,0.5*f*f);
}
/**
 * The exact gradient of the canonical cubic height, in field units per texel
 * (x east, y north). Lighting only: a separate sum, so the height above is
 * untouched. Smooth at any magnification, unlike screen-space derivatives,
 * which are constant over each 2x2 pixel quad and step at grazing sun.
 */
vec2 geographyGradient(vec2 uv) {
  ivec2 size=textureSize(uField,0);
  vec2 p=uv*vec2(size)-0.5,f=fract(p);ivec2 i=ivec2(floor(p));
  vec4 wx=geographyWeights(f.x),wy=geographyWeights(f.y),dx=geographySlopeWeights(f.x),dy=geographySlopeWeights(f.y);
  ivec4 xs=(((i.x+ivec4(-1,0,1,2))%size.x)+size.x)%size.x;
  ivec4 ys=clamp(i.y+ivec4(-1,0,1,2),0,size.y-1);
  vec2 g=vec2(0.0);
  for(int y=0;y<4;y++)for(int x=0;x<4;x++) {
    float t=texelFetch(uField,ivec2(xs[x],ys[y]),0).r;
    g+=t*vec2(dx[x]*wy[y],wx[x]*dy[y]);
  }
  return g;
}
`

export const surfaceNoise = /* glsl */ `
float terrainHash(vec3 p) {
  p=fract(p*vec3(0.1031,0.11369,0.13787));
  p+=dot(p,p.yzx+19.19);
  return fract((p.x+p.y)*p.z);
}
float terrainNoise(vec3 p) {
  vec3 i=floor(p), f=fract(p);
  f=f*f*f*(f*(f*6.0-15.0)+10.0);
  return mix(mix(mix(terrainHash(i),terrainHash(i+vec3(1,0,0)),f.x),
                 mix(terrainHash(i+vec3(0,1,0)),terrainHash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(terrainHash(i+vec3(0,0,1)),terrainHash(i+vec3(1,0,1)),f.x),
                 mix(terrainHash(i+vec3(0,1,1)),terrainHash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
`

/** GLSL source for cosmetic terrain detail, independent of canonical land/water classification. */
export const surfaceDetail = /* glsl */ `
uniform float uDetailQuality;
${surfaceNoise}
#ifndef PLANET_DETAIL_LAYERS
#define PLANET_DETAIL_LAYERS 3
#endif
// Fine display-only detail cannot affect water, biome coverage, placement or urban growth.
// footprint: the pixel's size in radians, measured by the caller so this may run in a branch.
float terrainDetail(vec3 n, vec3 variation, float footprint) {
  vec3 p=n+variation*0.12;
  float a=1.0-smoothstep(0.2,0.65,footprint*90.0);
  float detail=0.5+(terrainNoise(p*90.0)-0.5)*a*0.55;
  #if PLANET_DETAIL_LAYERS >= 2
    float b=(1.0-smoothstep(0.2,0.65,footprint*210.0))*min(1.0,uDetailQuality*1.4);
    detail+=(terrainNoise(p*210.0+7.3)-0.5)*b*0.30;
  #endif
  #if PLANET_DETAIL_LAYERS >= 3
    float c=(1.0-smoothstep(0.2,0.65,footprint*470.0))*uDetailQuality;
    detail+=(terrainNoise(p*470.0-3.1)-0.5)*c*0.15;
  #endif
  return detail;
}
`
