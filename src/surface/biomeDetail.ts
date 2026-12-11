import * as THREE from 'three'
import { devOption } from '../runtime.js'
import { lookLiteral } from './lookTuning.js'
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
#define ECOTONE_WIDTH ${lookLiteral('ecotoneWidth', '1.0')}
#define ECOTONE_MIX ${lookLiteral('ecotoneMix', '1.0')}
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
  // Bare rock keeps crisp edges: outcrops end abruptly, vegetation thins out.
  float rockSharpness=min(sharpness,0.4);
  float rock=(1.0-snow-tundra)*biomeStep(0.31,0.59,altitude,rockSharpness,minimum.z)*biomeStep(0.62,0.92,ridge,rockSharpness,minimum.z)*0.86;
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
vec3 detailedBiomeColour(vec3 canonical, vec3 n, float elevation, float moisture, float ridge, float fine, float variation, vec3 minimum,
    vec2 terrain) {
  if(uBiomeDetail<0.5) return canonical;
  float altitude=max(0.0,(elevation-uSea)/(1.0-uSea));
  float temperature=clamp(uClimate.x-uClimate.y*pow(abs(n.y),1.65)-altitude*uClimate.z
    +(climateFbm(n,3.2,uClimateSeed)-0.5)*0.23,0.0,1.0);
  vec3 exact=biomeBlend(temperature,clamp(moisture,0.0,1.0),altitude,ridge,1.0,vec3(0.0),1.0);
  // Fractal perturbation breaks edges into fingers without moving positions.
  // Barren looks drop vegetation here; subtracting the exact blend also
  // removes the canonical map's faint green.
#ifdef PLANET_ECOTONES
  // Ecotones: a moderately narrow step under a wide fractal and regional
  // perturbation gives a mosaic of both biomes across a broad zone instead of
  // a line; terrain (moisture x, altitude y) steers which side wins where.
  float spread=ECOTONE_MIX;
  vec3 crisp=biomeBlend(temperature+(fine*0.08+variation*0.06)*spread,clamp(moisture+(fine*0.2+variation*0.16)*spread+terrain.x,0.0,1.0),
    altitude+fine*0.06+terrain.y,ridge+fine*0.14,ECOTONE_WIDTH,minimum,uVegetation);
  // Wetter ground is a little darker, as in valley floors.
  crisp*=1.0-clamp(terrain.x,-0.2,0.3)*0.4;
#else
  vec3 crisp=biomeBlend(temperature+fine*0.06,clamp(moisture+fine*0.12,0.0,1.0),altitude+fine*0.06,ridge+fine*0.14,0.25,minimum,uVegetation);
#endif
  // Sub-biome variation: wetter ground is lusher and darker, drier ground paler.
  float lush=clamp((moisture+fine*0.04-0.5)*2.5,-1.0,1.0);
  crisp*=(1.0-lush*0.07)*(0.92+variation*0.16);
  return max(canonical+crisp-exact,vec3(0.0));
}
`

/** Writes a body's land palette into `uBiomePalette`'s colours. */
export function setBiomePalette(colours: THREE.Color[], body: PlanetDefinition) {
  BIOME_ORDER.forEach((name, k) => colours[k].set(body.palette[name]))
}
/** True when two bodies' land palettes differ. */
export const landPaletteChanged = (a: PlanetDefinition, b: PlanetDefinition) =>
  BIOME_ORDER.some(name => a.palette[name] !== b.palette[name])

const recolourFragment = /* glsl */ `
uniform sampler2D uWeights, uBaked;
uniform vec3 uBiomePalette[7];
void main() {
  ivec2 texel=ivec2(gl_FragCoord.xy);
  vec4 a=texelFetch(uWeights,ivec2(texel.x*2,texel.y),0),b=texelFetch(uWeights,ivec2(texel.x*2+1,texel.y),0);
  vec3 colour=uBiomePalette[0]*a.r+uBiomePalette[1]*a.g+uBiomePalette[2]*a.b+uBiomePalette[3]*a.a
    +uBiomePalette[4]*b.r+uBiomePalette[5]*b.g+uBiomePalette[6]*b.b;
  gl_FragColor=vec4(colour,texelFetch(uBaked,texel,0).a);
}`

/**
 * The land recoloured on the GPU after a live palette edit: one full-screen
 * pass mixes the field's biome weights (`Field.biomeWeights`) with the current
 * palette into a texture shaped like the baked biome map, ice copied from it.
 * The weights round to sum to 255, so this stays within a byte of the map a
 * rebuild would bake. Drawn from the surface's onBeforeRender, only when the
 * palette changed; the weights upload on first use.
 */
export function createBiomeRecolour(palette: THREE.Color[]) {
  const uniforms = {
    uWeights: { value: null as THREE.DataTexture | null },
    uBaked: { value: null as THREE.Texture | null },
    uBiomePalette: { value: palette },
  }
  const material = new THREE.ShaderMaterial({
    vertexShader: 'void main() { gl_Position=vec4(position.xy,0.0,1.0); }',
    fragmentShader: recolourFragment,
    uniforms,
    depthTest: false,
    depthWrite: false,
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  const quad = new THREE.Mesh(geometry, material)
  quad.frustumCulled = false
  const scene = new THREE.Scene().add(quad),
    camera = new THREE.OrthographicCamera()
  let source: { baked: THREE.Texture; weights: Uint8Array; width: number; height: number } | undefined
  let target: THREE.WebGLRenderTarget | undefined
  let dirty = true,
    canvas: HTMLCanvasElement | undefined
  // A restored context keeps the target but not what was drawn into it.
  const lost = () => (dirty = true)
  return {
    install(baked: THREE.Texture, weights: Uint8Array, width: number, height: number) {
      source = { baked, weights, width, height }
      dirty = true
    },
    /** The palette changed: the next draw recolours. */
    invalidate() {
      dirty = true
    },
    /** Recolours if needed; the texture to show, or undefined before the weights are installed. */
    render(renderer: THREE.WebGLRenderer) {
      const gl = renderer.getContext()
      if (!source || gl.isContextLost()) return undefined
      if (canvas !== renderer.domElement) {
        canvas?.removeEventListener('webglcontextrestored', lost)
        canvas = renderer.domElement
        canvas.addEventListener('webglcontextrestored', lost)
        dirty = true
      }
      if (!target) {
        const { width, height } = source
        target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false })
        // Sampled exactly like the baked map it stands in for.
        Object.assign(target.texture, {
          wrapS: THREE.RepeatWrapping,
          wrapT: THREE.ClampToEdgeWrapping,
          magFilter: THREE.LinearFilter,
          minFilter: THREE.LinearFilter,
          generateMipmaps: false,
          colorSpace: THREE.NoColorSpace,
        })
        const weights = new THREE.DataTexture(source.weights, width * 2, height)
        weights.colorSpace = THREE.NoColorSpace
        weights.needsUpdate = true
        uniforms.uWeights.value = weights
        uniforms.uBaked.value = source.baked
      }
      if (dirty) {
        const previous = renderer.getRenderTarget(),
          previousFace = renderer.getActiveCubeFace(),
          previousLevel = renderer.getActiveMipmapLevel()
        // A host can override the viewport and scissor after binding its target.
        // Rebinding uses the target's stored defaults, so restore the active
        // values through Three without changing those defaults.
        const viewport = previous && renderer.getCurrentViewport(new THREE.Vector4())
        const scissor = previous && new THREE.Vector4().fromArray(gl.getParameter(gl.SCISSOR_BOX))
        const scissorTest = previous && gl.isEnabled(gl.SCISSOR_TEST)
        try {
          renderer.setRenderTarget(target)
          renderer.render(scene, camera)
          dirty = false
        } finally {
          if (previous && viewport && scissor) {
            const savedViewport = previous.viewport,
              savedScissor = previous.scissor,
              savedScissorTest = previous.scissorTest
            previous.viewport = viewport
            previous.scissor = scissor
            previous.scissorTest = !!scissorTest
            try {
              renderer.setRenderTarget(previous, previousFace, previousLevel)
            } finally {
              previous.viewport = savedViewport
              previous.scissor = savedScissor
              previous.scissorTest = savedScissorTest
            }
          } else renderer.setRenderTarget(previous, previousFace, previousLevel)
        }
      }
      return target.texture
    },
    dispose() {
      canvas?.removeEventListener('webglcontextrestored', lost)
      target?.dispose()
      uniforms.uWeights.value?.dispose()
      material.dispose()
      geometry.dispose()
    },
  }
}
