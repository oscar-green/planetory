import { lookLiteral } from './lookTuning.js'
import { Color, Vector2, Vector3, Vector4 } from 'three'
import { seedFor } from '../generator/noise.js'
import type { GasGiantDefinition } from '../generator/gasDefinition.js'

/** Fine gas-cloud presentation layered over prepared large-scale weather. */
/** Linear sRGB to Oklab (Björn Ottosson, 2020; public domain / MIT). */
function oklab(color: Color): Vector3 {
  const l = Math.cbrt(0.4122214708 * color.r + 0.5363325363 * color.g + 0.0514459929 * color.b)
  const m = Math.cbrt(0.2119034982 * color.r + 0.6806995451 * color.g + 0.1073969566 * color.b)
  const s = Math.cbrt(0.0883024619 * color.r + 0.2817188376 * color.g + 0.6299787005 * color.b)
  return new Vector3(
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  )
}

/** Presentation seeds derived from the saved seed; no new weather identity. */
export function gasFlowUniforms(definition: GasGiantDefinition) {
  const random = (name: string) => seedFor(definition.seed, `gas-flow:${name}`) / 4294967296
  return {
    uGasFlowLab: { value: definition.palette.map(hex => oklab(new Color(hex))) },
    uGasFlowSeed: { value: new Vector4(random('a'), random('b'), random('c'), random('d')) },
    // 0: Juno-like cyclone cluster, 1: Saturn-like hexagonal jet.
    uGasFlowPolar: { value: new Vector2(random('north') < 0.3 ? 1 : 0, random('south') < 0.15 ? 1 : 0) },
    uGasFlowClock: { value: new Vector4() },
    // Each storm's spiral turns at its own rate: smaller storms faster, in the sense of their twist.
    uGasFlowStormTurn: { value: new Array<number>(10).fill(0) },
    uGasFlowStormPeriod: {
      value: Array.from({ length: 10 }, (_, i) => {
        const storm = definition.storms[i]
        if (!storm) return 0
        const size = Math.min(1.6, Math.max(0.6, Math.sqrt(storm.width / 0.12)))
        return (storm.twist < 0 ? -1 : 1) * 1200 * (0.7 + 0.6 * random(`storm:${i}`)) * size
      }),
    },
    // Jet direction at each storm's latitude: its wake trails downstream.
    uGasFlowStormJet: {
      value: Array.from({ length: 10 }, (_, i) => {
        const storm = definition.storms[i]
        return storm && Math.cos(Math.sin(storm.latitude) * definition.bands * Math.PI) < 0 ? -1 : 1
      }),
    },
  }
}

const TAU = Math.PI * 2
/** Bounded clock phases computed in double precision, so large durable clocks keep float precision. */
export function gasFlowClock(uniforms: ReturnType<typeof gasFlowUniforms>, time: number) {
  // Polar structures rotate in 40 minutes; detail advects in 50-second cycles.
  uniforms.uGasFlowClock.value.set(
    (time / 2400) * TAU - Math.floor(time / 2400) * TAU,
    time / 50 - Math.floor(time / 50),
    time / 360 - Math.floor(time / 360),
    0,
  )
  // The arms repeat after half a turn, but the turbulence needs the full turn.
  uniforms.uGasFlowStormPeriod.value.forEach((period, i) => {
    const turns = period ? time / Math.abs(period) : 0
    uniforms.uGasFlowStormTurn.value[i] = Math.sign(period) * (turns - Math.floor(turns)) * TAU
  })
}

export const gasFlowPalette = /* glsl */ `
#ifndef GF_PALETTE
#define GF_PALETTE
uniform vec3 uGasFlowLab[5];
vec3 gfLinear(vec3 c) {
  float l=c.x+0.3963377774*c.y+0.2158037573*c.z, m=c.x-0.1055613458*c.y-0.0638541728*c.z, s=c.x-0.0894841775*c.y-1.2914855480*c.z;
  l*=l*l; m*=m*m; s*=s*s;
  return vec3(4.0767416621*l-3.3077115913*m+0.2309699292*s,-1.2684380046*l+2.6097574011*m-0.3413193965*s,-0.0041960863*l-0.7034186147*m+1.7076147010*s);
}
/** Catmull-Rom through the four band colours in Oklab: no flat plateaus at palette stops. */
vec3 gfPalette(float value) {
  float at=clamp(value,0.0,1.0)*3.0; int i=min(2,int(at)); float f=at-float(i);
  vec3 p0=uGasFlowLab[max(i-1,0)], p1=uGasFlowLab[i], p2=uGasFlowLab[i+1], p3=uGasFlowLab[min(i+2,3)];
  return 0.5*(2.0*p1+(p2-p0)*f+(2.0*p0-5.0*p1+4.0*p2-p3)*f*f+(3.0*p1-p0-3.0*p2+p3)*f*f*f);
}
#endif

`

export const gasFlowSampling = () => /* glsl */ `
#define GF_PI 3.14159265359
#define GF_TAU 6.28318530718
${gasFlowPalette}
uniform vec4 uGasFlowSeed, uGasFlowClock;
uniform vec2 uGasFlowPolar;
uniform float uGasFlowStormJet[10], uGasFlowStormTurn[10];

// Derivative filtering also follows vortex compression, not just sphere scale.
float gfNoise(vec3 p) {
  float footprint=max(length(dFdx(p)),length(dFdy(p)));
  return mix(terrainNoise(p),0.5,smoothstep(0.35,0.9,footprint));
}

float gfHash(float a, float b, float salt) {
  uint h=uint(int(a)+65536)*0x8da6b343u^uint(int(b)+65536)*0xd8163841u^uint(salt*977.0+uGasFlowSeed.x*16777216.0)*0xcb1ab31fu;
  h^=h>>16; h*=0x7feb352du; h^=h>>15; h*=0x846ca68bu; h^=h>>16;
  return float(h)*(1.0/4294967296.0);
}
vec3 gfRotY(vec3 p, float a) { float c=cos(a),s=sin(a); return vec3(c*p.x-s*p.z,p.y,s*p.x+c*p.z); }
/* Fine streaks and eddies carried along the jets. Two copies offset by half a
 * cycle are cross-faded (the flow-map trick), so shear between jets reads as
 * streaming without the texture stretching forever. */
vec2 gfAdvected(vec3 p, float jet) {
  vec2 sum=vec2(0.0);
  for(int i=0;i<2;i++) {
    float t=fract(uGasFlowClock.y+0.5*float(i)), w=0.5-0.5*cos(GF_TAU*t);
    vec3 q=gfRotY(p,jet*0.03*(t-0.5));
    vec3 o=uGasFlowSeed.yzw*37.0+float(i)*19.7;
    float e=gfNoise(q*36.0+o);
    vec3 s=vec3(q.x*24.0,q.y*320.0+(e-0.5)*18.0,q.z*24.0)+o.zxy;
    float st=gfNoise(s);
#ifdef PLANET_MAX
    // Break the jets into nested streamers. Filter each warped octave in
    // its own coordinates so tight turns dissolve into the larger eddies.
    float curl=gfNoise(q*78.0+o.zxy+e*1.7)-0.5;
    vec3 thread=s*vec3(3.2,1.6,3.2)+curl*2.7;
    float streak=gfNoise(thread+st*1.9)-0.5;
    st+=0.7*curl+0.58*streak+0.34*(gfNoise(thread*2.2+streak*2.0)-0.5);
#endif
    sum+=w*vec2(st,e);
  }
  float w0=0.5-0.5*cos(GF_TAU*uGasFlowClock.y);
  return (sum-0.5)*inversesqrt(w0*w0+(1.0-w0)*(1.0-w0));
}

/* The canonical storm warp at half its twist (fewer, broader spiral arms instead
 * of tight rings), also reporting the dominant vortex frame
 * and the turbulent wake that trails downstream of each storm. */
void gfStorm(int i, inout vec3 p, inout float stormMask, inout float eye, inout vec4 core, inout float coreTurn, inout float wake) {
  if(i>=uGasStormCount || dot(p,uGasStormNormal[i])<=0.0) return;
  vec3 shape=uGasStormShape[i];
  vec2 local=vec2(dot(p,uGasStormTangent[i]),dot(p,uGasStormBitangent[i]));
  vec2 q=local/shape.xy; float r2=dot(q,q);
  float along=q.x*uGasFlowStormJet[i];
  if(along>0.8 && along<4.2 && abs(q.y)<2.0)
    wake=max(wake,smoothstep(0.8,1.5,along)*(1.0-smoothstep(1.6,4.2,along))*exp(-q.y*q.y/(0.3+0.1*along*along)));
  if(r2>=2.25) return;
  float envelope=1.0-smoothstep(0.15,2.25,r2), turn=shape.z*envelope*envelope*0.5;
  vec2 warped=vec2(cos(turn)*q.x-sin(turn)*q.y,sin(turn)*q.x+cos(turn)*q.y)*shape.xy;
  p=normalize(p+uGasStormTangent[i]*(warped.x-local.x)+uGasStormBitangent[i]*(warped.y-local.y));
  stormMask=max(stormMask,envelope*0.45); eye=max(eye,1.0-smoothstep(0.025,0.15,r2));
  if(envelope>core.w) { core=vec4(q,shape.z,envelope); coreTurn=uGasFlowStormTurn[i]; }
}

/* Small vortex twisting the polar plane; noise sampled through it becomes a spiral. */
vec2 gfPolarTwist(vec2 w, vec2 centre, float radius, float spin, inout float vortex) {
  vec2 d=w-centre; float r2=dot(d,d)/(radius*radius);
  float k=exp(-r2), theta=spin*k*(1.0+1.5*k);
  vortex=max(vortex,k);
  float c=cos(theta),s=sin(theta);
  return centre+vec2(c*d.x-s*d.y,s*d.x+c*d.y);
}
/* Polar mottling broken into a seeded cyclone cluster or a hexagonal jet. */
float gfPolar(vec3 n, out float vortex, out float ring) {
  float hemi=n.y>0.0?1.0:-1.0, style=n.y>0.0?uGasFlowPolar.x:uGasFlowPolar.y;
  float seed=n.y>0.0?uGasFlowSeed.z:uGasFlowSeed.w, spin=hemi*(uGasFlowSeed.y<0.5?1.0:-1.0);
  float a=seed*GF_TAU+uGasFlowClock.x, ca=cos(a), sa=sin(a);
  vec2 v=vec2(ca*n.x-sa*n.z,sa*n.x+ca*n.z), w=v;
  vortex=0.0; ring=0.0;
  if(style<0.5) {
    int count=5+int(seed*4.0);
    for(int k=0;k<8;k++) {
      if(k>=count) break;
      float b=GF_TAU*float(k)/float(count);
      w=gfPolarTwist(w,0.165*vec2(cos(b),sin(b)),0.05+0.012*gfHash(float(k),hemi,9.0),spin*1.8,vortex);
    }
    w=gfPolarTwist(w,vec2(0.0),0.065,spin*2.2,vortex);
  } else {
    vec2 h=abs(v); float d=max(dot(h,vec2(0.8660254,0.5)),h.y);
    float edge=d-0.2+(gfNoise(vec3(v*40.0,hemi*5.0))-0.5)*0.012;
    ring=exp(-edge*edge/0.00018)-0.6*exp(-edge*edge/0.0012);
    w=gfPolarTwist(w,vec2(0.0),0.07,spin*2.2,vortex);
    w+=v*(1.0-smoothstep(-0.02,0.02,edge))*0.15;
  }
  vec3 q=vec3(w*26.0,hemi*7.3+seed*31.0);
  #ifdef GAS_FLOW_LOW
  return gfNoise(q)-0.5;
  #else
  return gfNoise(q)*0.55+gfNoise(q*2.2+1.7)*0.3+gfNoise(q*4.7-2.9)*0.15-0.5;
  #endif
}

#ifndef GAS_FLOW_LOW
// Each storm has its own scale. Filter in the local ellipse so the filaments
// of large storms survive from orbit, even when the narrow jets fade out.
float gfStormFold(vec4 core, float turn, float spin, float cell, inout float radius) {
  if(core.w<=0.0 || cell>=0.24) return 0.0;
  vec3 seed=uGasFlowSeed.xyz*30.0;
  float c=cos(turn),s=sin(turn);
  vec2 local=mat2(c,-s,s,c)*core.xy;
  // Bend the radius in the spinning frame before winding the dye. Without
  // this displacement the storm forms concentric, perfectly smooth rings.
  vec3 z=vec3(local*4.8,core.z)+seed;
  float billow=terrainNoise(z)-0.5;
  float curl=terrainNoise(z*2.7+billow*1.1)-0.5;
  float bend=billow*0.095*(1.0-smoothstep(0.06,0.24,cell))
            +curl*0.043*(1.0-smoothstep(0.022,0.085,cell));
  radius+=bend*smoothstep(0.0,0.38,radius);
  float angle=spin*3.65*log(radius+0.23);
  c=cos(angle);s=sin(angle);
  vec3 p=vec3(mat2(c,s,-s,c)*local*3.9,core.z)+seed;
  float a=terrainNoise(p)-0.5;
  float b=terrainNoise(p*2.7+a*1.8)-0.5;
  float d=terrainNoise(p*6.5+b*1.5+a*3.1)-0.5;
  float fold=a*0.80*(1.0-smoothstep(0.2,0.8,cell*9.0))
            +b*0.70*(1.0-smoothstep(0.2,0.8,cell*22.0))
            +d*0.42*(1.0-smoothstep(0.2,0.8,cell*62.0));
#ifdef GAS_FINE_DETAIL
  float tendril=terrainNoise(p*14.0+d*1.6+b*2.8+a*5.7)-0.5;
  fold+=tendril*0.32*(1.0-smoothstep(0.16,0.68,cell*135.0));
#endif
  radius+=fold*0.10*smoothstep(0.12,0.6,radius);
  return fold;
}
#endif

/** Only fine structure is evaluated per pixel; the simulation supplies the bands. */
vec3 gasFlowDetail(vec3 n, vec3 albedo) {
  vec3 p=n; float stormMask=0.0, eye=0.0, wake=0.0;
  vec4 core=vec4(0.0); float turn=0.0;
  ${Array.from({ length: 10 }, (_, i) => `gfStorm(${i},p,stormMask,eye,core,turn,wake);`).join('\n  ')}
  float footprint=max(length(dFdx(n)),length(dFdy(n)));
  float resolved=1.0-smoothstep(0.2,0.65,footprint*320.0);
  float brightness=dot(albedo,vec3(0.3,0.55,0.15));
  // The transported cloud colour bends the fine streaks along its folded edges.
  vec3 detail=normalize(p+vec3(0.0,(brightness-0.4)*0.008,0.0));
  float jet=cos(p.y*uGasSettings.x*GF_PI);
  #ifdef GAS_FLOW_LOW
  float churn=0.0;
  #else
  vec2 flow=gfAdvected(detail,jet);
  float churn=flow.y*resolved;
  albedo*=1.0+flow.x*${lookLiteral('gasDetail', '0.4')}*resolved*uGasLook.x*(1.0+wake);
  #endif
  float lat=abs(n.y);
  if(lat>0.8) {
    float vortex,ring;
    float polar=gfPolar(n,vortex,ring);
    vec3 cap=gfLinear(gfPalette(clamp(0.42+polar*0.9+vortex*0.12-ring*0.25,0.0,1.0)));
    albedo=mix(albedo,cap*0.85,smoothstep(0.8,0.94,lat)*0.72);
  }
  float r=length(core.xy), spin=core.z<0.0?-1.0:1.0;
  // atan(0,0) is undefined at the eye; the spiral fades there anyway.
  float arm=r>0.0001?atan(core.y,core.x):0.0;
  float phase=2.0*(arm-turn)+spin*4.0*log(r+0.06)+churn*2.5;
  // Differentiate the angle analytically: atan wraps at -PI/PI, but the
  // periodic spiral does not. Differencing the wrapped phase draws a dotted cut.
  vec2 qx=dFdx(core.xy),qy=dFdy(core.xy);
  vec2 angular=vec2(core.x*qx.y-core.y*qx.x,core.x*qy.y-core.y*qy.x)/max(r*r,0.00001);
  vec2 radial=vec2(dot(core.xy,qx),dot(core.xy,qy))/max(r*(r+0.06),0.00001);
  vec2 gradient=2.0*angular+spin*4.0*radial+2.5*vec2(dFdx(churn),dFdy(churn));
  float spiral=sin(phase)*(1.0-smoothstep(0.4,1.4,abs(gradient.x)+abs(gradient.y)));
  float cell=max(length(qx),length(qy));
  float fold=0.0;
  #ifndef GAS_FLOW_LOW
  fold=gfStormFold(core,turn,spin,cell,r);
  #endif
  float inside=(1.0-smoothstep(0.78,1.0,r))*step(0.001,core.w);
  float edge=(r-0.98)/0.08;
  float rim=exp(-edge*edge)*step(0.001,core.w);
  float collar=smoothstep(0.98,1.12,r)*(1.0-smoothstep(1.15,1.48,r))*step(0.001,core.w);
  vec3 stormLab=mix(mix(uGasFlowLab[3],uGasFlowLab[4],0.55),uGasFlowLab[4]+vec3(0.06,0.0,0.0),eye);
  stormLab.x*=0.93+fold*0.49+0.28*spiral*smoothstep(0.05,0.45,r)*(1.0-smoothstep(0.7,0.95,r))+churn*0.4;
  // Filter the entire storm when its narrow axis is subpixel, including its collar.
  float stormFade=1.0-smoothstep(0.2,0.8,cell);
  albedo=mix(albedo,clamp(gfLinear(stormLab),0.0,1.0),inside*${lookLiteral('gasStorm', '0.72')}*stormFade);
  albedo=mix(albedo,clamp(gfLinear(uGasFlowLab[3]+vec3(0.04,0.0,0.0)),0.0,1.0),collar*0.5*clamp(0.8+churn+fold*1.2,0.0,2.0)*stormFade);
  return clamp(albedo*(1.0-0.08*rim*stormFade),0.0,1.0);
}
`
