import { Color, DataUtils, Vector3 } from 'three'
import type { GasGiantDefinition } from '../generator/gasDefinition.js'
import { gasHalf } from '../generator/gasWeather.js'

/** WebGL2 can sample half floats without being able to generate their mipmaps.
 * Keep the original weather as level zero and average each 2x2 block in float.
 * The 2:1 map ends with a single row of two texels. */
export function gasWeatherMipmaps(data: Uint16Array, width: number, height: number) {
  const levels = [{ data, width, height }]
  const read = DataUtils.fromHalfFloat
  while (width > 1) {
    const w = width / 2,
      h = Math.max(1, height / 2)
    const next = new Uint16Array(w * h * 4)
    const stride = height > 1 ? width * 4 : 0
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let c = 0; c < 4; c++) {
          const i = (y * width + x) * 8 + c
          next[(y * w + x) * 4 + c] = gasHalf((read(data[i]) + read(data[i + 4]) + read(data[i + stride]) + read(data[i + stride + 4])) / 4)
        }
    data = next
    width = w
    height = h
    levels.push({ data, width, height })
  }
  return levels
}

/** Resolved definition only: no preset lookup, camera state or new weather identity. */
export function gasAppearanceUniforms(definition: GasGiantDefinition) {
  const frames = Array.from({ length: 10 }, (_, i) => {
    const s = definition.storms[i]
    if (!s) return { normal: new Vector3(), tangent: new Vector3(), bitangent: new Vector3(), shape: new Vector3(1, 1, 0) }
    const c = Math.cos(s.latitude),
      y = Math.sin(s.latitude),
      x = Math.cos(s.longitude),
      z = Math.sin(s.longitude)
    return {
      normal: new Vector3(c * x, y, c * z),
      tangent: new Vector3(-z, 0, x),
      bitangent: new Vector3(-y * x, c, -y * z),
      shape: new Vector3(s.width, s.height, s.twist),
    }
  })
  return {
    uGasSettings: { value: new Vector3(definition.bands, definition.turbulence, definition.contrast) },
    uGasPalette: { value: definition.palette.map(hex => new Color(hex)) },
    uGasStormCount: { value: definition.storms.length },
    uGasStormNormal: { value: frames.map(s => s.normal) },
    uGasStormTangent: { value: frames.map(s => s.tangent) },
    uGasStormBitangent: { value: frames.map(s => s.bitangent) },
    uGasStormShape: { value: frames.map(s => s.shape) },
  }
}

/** Storms, bands and palette remain continuous. The twelve fixed noise octaves
 * are prepared once in a numeric texture instead of rehashed for every pixel. */
export const gasAppearanceSampling = /* glsl */ `
uniform sampler2D uGasWeather;
uniform vec3 uGasSettings, uGasPalette[5];
uniform int uGasStormCount;
uniform vec3 uGasStormNormal[10], uGasStormTangent[10], uGasStormBitangent[10], uGasStormShape[10];
#ifdef GAS_PERCEPTUAL_OPTIONAL
bool gasPerceptual=false;
#endif
// Surface derivatives already include uFootprint. A jump across the longitude
// seam is one scaled turn, not a whole texture's worth of detail in one pixel.
void gasGradients(vec2 uv, out vec2 dx, out vec2 dy) {
  dx=dFdx(uv); dy=dFdy(uv);
  dx.x-=round(dx.x/uFootprint)*uFootprint;
  dy.x-=round(dy.x/uFootprint)*uFootprint;
}
vec4 gasWeather(vec3 p) {
  float longitude=dot(p.xz,p.xz)>1e-12?atan(p.z,p.x):0.0;
  vec2 uv=vec2(longitude/6.28318530718+0.5,atan(p.y,length(p.xz))/3.14159265359+0.5);
  vec2 dx,dy;
  gasGradients(uv,dx,dy);
  // Gradients include the storm warp, so compressed noise minifies correctly.
  vec2 size=vec2(textureSize(uGasWeather,0));
  float footprint=max(length(dx*size),length(dy*size));
  if(footprint>=1.0) return textureGrad(uGasWeather,uv,dx,dy);
  // Interpolating the smooth numeric field before palette/filament evaluation
  // retains curved derivatives at close range. The four Catmull-Rom corner
  // weights total at most 1/64: omit them and normalize the five cross samples.
  vec2 pixel=uv*size-0.5,i=floor(pixel),f=fract(pixel);
  vec2 w0=f*(-0.5+f*(1.0-0.5*f)),w1=1.0+f*f*(-2.5+1.5*f);
  vec2 w2=f*(0.5+f*(2.0-1.5*f)),w3=f*f*(-0.5+0.5*f),w12=w1+w2;
  vec2 a=(i-0.5)/size,b=(i+0.5+w2/w12)/size,c=(i+2.5)/size;
  vec4 cubic=
    textureLod(uGasWeather,vec2(b.x,a.y),0.0)*w12.x*w0.y+
    textureLod(uGasWeather,vec2(a.x,b.y),0.0)*w0.x*w12.y+
    textureLod(uGasWeather,b,0.0)*w12.x*w12.y+
    textureLod(uGasWeather,vec2(c.x,b.y),0.0)*w3.x*w12.y+
    textureLod(uGasWeather,vec2(b.x,c.y),0.0)*w12.x*w3.y;
  cubic/=1.0-(w0.x+w3.x)*(w0.y+w3.y);
  if(footprint<=0.6) return cubic;
  return mix(cubic,textureGrad(uGasWeather,uv,dx,dy),smoothstep(0.6,1.0,footprint));
}
void gasStorm(int i, inout vec3 p, inout float stormMask, inout float eye) {
  if(i>=uGasStormCount || dot(p,uGasStormNormal[i])<=0.0) return;
  vec3 shape=uGasStormShape[i];
  vec2 local=vec2(dot(p,uGasStormTangent[i]),dot(p,uGasStormBitangent[i]));
  vec2 q=local/shape.xy; float r2=dot(q,q);
  if(r2>=2.25) return;
  float envelope=1.0-smoothstep(0.15,2.25,r2), turn=shape.z*envelope*envelope;
  vec2 warped=vec2(cos(turn)*q.x-sin(turn)*q.y,sin(turn)*q.x+cos(turn)*q.y)*shape.xy;
  p=normalize(p+uGasStormTangent[i]*(warped.x-local.x)+uGasStormBitangent[i]*(warped.y-local.y));
  stormMask=max(stormMask,envelope*0.45); eye=max(eye,1.0-smoothstep(0.025,0.15,r2));
}
vec3 gasFlow(vec3 n, out float stormMask, out float eye) {
  vec3 p=n; stormMask=0.0; eye=0.0;
  // Literal indices let drivers inline uniform access. Keep the saved order and
  // one shader for all storm counts, so edits do not add program variants.
  ${Array.from({ length: 10 }, (_, i) => `gasStorm(${i},p,stormMask,eye);`).join('\n  ')}
  return p;
}
float gasBandWave(float phase, float footprint) {
  return sin(phase)*(1.0-smoothstep(0.8,3.14159265359,footprint));
}
vec3 gasResolvedCloud(vec3 n, vec3 p, float stormMask, float eye) {
  vec4 weather=gasWeather(p);
  float broad=weather.r-0.5, eddies=weather.g-0.5;
  float warpedY=p.y+uGasSettings.y*(broad*0.20+eddies*0.065);
  float phase=warpedY*uGasSettings.x*3.14159265359+broad*1.4;
  float fine=weather.b-0.5;
  float phaseFootprint=fwidth(phase);
  float belt=gasBandWave(phase,phaseFootprint)*0.30+gasBandWave(phase*0.47+1.8,phaseFootprint*0.47)*0.17;
  float filamentPhase=phase*3.7+eddies*18.0;
  float filament=gasBandWave(filamentPhase,fwidth(filamentPhase))*0.045;
  float value=clamp(0.5+(belt+filament+eddies*0.6)*uGasSettings.z,0.0,1.0);
  float cap=smoothstep(0.82,0.99,abs(n.y));
  value=mix(value,clamp(0.42+broad*0.8+eddies*0.45,0.0,1.0),cap*0.60);
  float at=value*3.0; int index=min(2,int(floor(at)));
  #if defined(GAS_PERCEPTUAL_PALETTE)
  vec3 base=clamp(gfLinear(gfPalette(value)),0.0,1.0);
  #else
  vec3 base=mix(uGasPalette[index],uGasPalette[index+1],smoothstep(0.0,1.0,at-float(index)));
  #if defined(GAS_PERCEPTUAL_OPTIONAL)
  // The surface's magnified path matches a resolve that used the perceptual
  // palette. Where the flow squeezes a band edge below a pixel, the palette is
  // averaged over the pixel's footprint so the edge does not alias into a zipper.
  float spread=min(fwidth(value),0.6)*0.4;
  if(gasPerceptual) base=clamp(gfLinear((gfPalette(value-spread)+gfPalette(value)+gfPalette(value+spread))/3.0),0.0,1.0);
  #endif
  #endif
  float accent=smoothstep(0.42,0.69,weather.a)
    *(0.16+stormMask)*(1.0-cap*0.4);
  return clamp(mix(base,uGasPalette[4],accent)*(0.94+fine*0.25)+uGasPalette[3]*eye*0.07,0.0,1.0);
}
`
