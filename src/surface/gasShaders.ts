import { gasAppearanceSampling } from './gasAppearance.js'
import { gasFlowPalette, gasFlowSampling } from './gasFlow.js'
import { gasSimSampling } from './gasSim.js'
import { surfaceNoiseLookup } from './detailNoise.js'
import { surfaceAir, surfaceAirComposite } from './atmosphere.js'
import { planetOutput, planetSurfaceOutput } from './output.js'
import { gasLookShading } from './worldLooks.js'
import { planetFeature } from './features.js'

/** The gas material is assembled from explicit chunks, including the comparison path. */
export function gasSurfaceFragment(options: { simulation: boolean; flow: boolean; shadows: string; shadow: string }) {
  // Magnified pixels resolve the baked look themselves, with the palette the bake used.
  const sharp = options.simulation && planetFeature('gassharp')
  const thermal = planetFeature('night')
    ? 'vec3(0.75,0.13,0.04)*uGasLook.z*(1.0-smoothstep(-0.25,0.05,sunDot))*(0.008+0.03*smoothstep(0.55,0.15,dot(albedo,vec3(0.4))))'
    : 'vec3(0.0)'
  return /* glsl */ `
uniform vec3 uSun, uSunTint, uGasLook;
uniform float uAmbient;
/** Where the camera is, in the planet's frame and radii (w 1), or the direction toward an orthographic one (w 0). */
uniform vec4 uViewer;
/** Unit vector from the fragment toward the camera, set at the top of main. */
vec3 toViewer;
varying vec3 vDirection, vWorldNormal;
${surfaceNoiseLookup}
${surfaceAir}
${options.shadows}
${sharp && options.flow ? `#define GAS_PERCEPTUAL_OPTIONAL\n${gasFlowPalette}` : ''}
${gasAppearanceSampling}
${options.flow ? gasFlowSampling() : ''}
${options.simulation ? gasSimSampling(sharp) : ''}
${planetOutput}
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  vec3 n=normalize(vDirection);
  toViewer=normalize(uViewer.xyz-n*uViewer.w);
  float stormMask=0.0,eye=0.0;
  vec3 p=n,albedo;
  ${options.simulation ? 'if(uGasSimReady>0.5) albedo=gasSimAlbedo(n); else' : ''}
  {
    p=gasFlow(n,stormMask,eye);
    albedo=gasResolvedCloud(n,p,stormMask,eye);
    ${gasLookShading}
  }
  ${options.flow ? 'albedo=gasFlowDetail(n,albedo);' : ''}
  float sunDot=dot(n,uSun), diffuse=clamp((sunDot+0.06)/1.06,0.0,1.0);
  // Deep cloud decks darken toward the limb beneath the high haze.
  albedo*=mix(1.0,pow(max(dot(n,toViewer),0.0),0.32),0.55);
  float shadow=1.0; ${options.shadow}
  vec3 thermal=${thermal};
  gl_FragColor=vec4(albedo*(0.055*uAmbient*mix(vec3(1.0),uAirScatter/max(dot(uAirScatter,vec3(0.3333)),1e-3),0.45)+diffuse*1.48*shadow*airTint(sunDot,0.35)*uSunTint)+thermal,1.0);
  gl_FragColor.rgb=planetDisplay(gl_FragColor.rgb);
  ${surfaceAirComposite}
  ${planetSurfaceOutput}
}`
}
