import * as THREE from 'three'

export const DETAIL_NOISE_SIZE = 64
type NoiseKind = 'scalar' | 'corners'
type Lattice = { pixels?: Uint8Array<ArrayBuffer>; texture?: THREE.Data3DTexture; owners: number }
const lattices: Record<NoiseKind, Lattice> = { scalar: { owners: 0 }, corners: { owners: 0 } }

/** Numeric lattice for cosmetic weather/colour, never height or land/water data. */
export function scalarPixels() {
  const data = new Uint8Array(DETAIL_NOISE_SIZE ** 3)
  for (let i = 0; i < data.length; i++) {
    let hash = Math.imul(i ^ 0x6d2b79f5, 0x7feb352d)
    hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b)
    data[i] = (hash ^ (hash >>> 16)) >>> 24
  }
  return data
}

/** Each RGBA texel packs the cell's (x,y), (x+1,y), (x,y+1), (x+1,y+1) values. */
function cornerPixels(values: Uint8Array<ArrayBuffer>) {
  const size = DETAIL_NOISE_SIZE,
    mask = size - 1
  const at = (x: number, y: number, z: number) => values[(x & mask) + (y & mask) * size + z * size * size]
  const data = new Uint8Array(size ** 3 * 4)
  for (let z = 0; z < size; z++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const o = (x + y * size + z * size * size) * 4
        data[o] = at(x, y, z)
        data[o + 1] = at(x + 1, y, z)
        data[o + 2] = at(x, y + 1, z)
        data[o + 3] = at(x + 1, y + 1, z)
      }
  return data
}

/**
 * Filtered reads use a 256 KiB R8 lattice; integer corner fetches use its
 * 1 MiB RGBA packing. Filtering the packed texture wastes bandwidth on three
 * unused channels, especially when distant pixels sample unrelated cells.
 * Each representation is shared until its own last owner releases it.
 */
export function acquireSurfaceNoise(kind: NoiseKind = 'scalar') {
  const lattice = lattices[kind],
    packed = kind === 'corners'
  if (!lattice.texture) {
    lattices.scalar.pixels ??= scalarPixels()
    lattice.pixels ??= packed ? cornerPixels(lattices.scalar.pixels) : lattices.scalar.pixels
    const texture = new THREE.Data3DTexture(lattice.pixels, DETAIL_NOISE_SIZE, DETAIL_NOISE_SIZE, DETAIL_NOISE_SIZE)
    texture.name = packed ? 'Planet cosmetic noise corners' : 'Planet cosmetic noise lattice'
    texture.format = packed ? THREE.RGBAFormat : THREE.RedFormat
    texture.colorSpace = THREE.NoColorSpace
    texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping
    texture.minFilter = texture.magFilter = packed ? THREE.NearestFilter : THREE.LinearFilter
    texture.generateMipmaps = false
    texture.unpackAlignment = 1
    texture.needsUpdate = true
    lattice.texture = texture
  }
  const borrowed = lattice.texture
  lattice.owners++
  let released = false
  return {
    texture: borrowed,
    release() {
      if (released) return
      released = true
      if (--lattice.owners === 0) {
        borrowed.dispose()
        lattice.texture = undefined
      }
    },
  }
}

/*
 * Planet surfaces read noised()'s lattice values from the shared texture with
 * texelFetch instead of hashing them; the quintic interpolation and its exact
 * gradient are unchanged, so relief stays streak-free at a fraction of the cost.
 * Two RGBA fetches return the same eight corner values as eight red fetches.
 */
export const latticeNoiseCorners = /* glsl */ `
#ifdef PLANET_COST_SAVINGS
  ivec3 l0=ivec3(i)&${DETAIL_NOISE_SIZE - 1};
  vec4 q0=texelFetch(uSurfaceNoiseCorners,l0,0),q1=texelFetch(uSurfaceNoiseCorners,ivec3(l0.xy,(l0.z+1)&${DETAIL_NOISE_SIZE - 1}),0);
  float a=q0.r,b=q0.g,c=q0.b,d=q0.a,e=q1.r,g=q1.g,h=q1.b,k=q1.a;
#else
  ivec3 l0=ivec3(i)&${DETAIL_NOISE_SIZE - 1},l1=(l0+1)&${DETAIL_NOISE_SIZE - 1};
  float a=texelFetch(uSurfaceNoise,l0,0).r,b=texelFetch(uSurfaceNoise,ivec3(l1.x,l0.y,l0.z),0).r;
  float c=texelFetch(uSurfaceNoise,ivec3(l0.x,l1.y,l0.z),0).r,d=texelFetch(uSurfaceNoise,ivec3(l1.x,l1.y,l0.z),0).r;
  float e=texelFetch(uSurfaceNoise,ivec3(l0.x,l0.y,l1.z),0).r,g=texelFetch(uSurfaceNoise,ivec3(l1.x,l0.y,l1.z),0).r;
  float h=texelFetch(uSurfaceNoise,ivec3(l0.x,l1.y,l1.z),0).r,k=texelFetch(uSurfaceNoise,l1,0).r;
#endif`

/** Value-only fBm in [-1, 1] from hardware-filtered lattice lookups, for colour. */
export const latticeFbm = /* glsl */ `
float latticeFbm(vec3 p, float frequency, int octaves, float gain, float footprint, float minNorm) {
  float sum=0.0,amplitude=1.0,norm=0.0;
  mat3 turn=mat3(1.0);
  for(int i=0;i<12;i++) {
    if(i>=octaves) break;
    float fade=forgeOctaveFade(frequency,footprint);
    if(fade<=0.0) break;
    // Fade the divisor too, or adding a nearly invisible band dims every
    // larger feature at once. Keep the first band's own fade intact.
    norm+=amplitude*fade;
    sum+=amplitude*fade*(terrainNoise(turn*p*frequency+float(i)*17.31)*2.0-1.0);
    amplitude*=gain;frequency*=2.03;turn=FORGE_TURN*turn;
  }
  return sum/max(minNorm,norm);
}
float latticeFbm(vec3 p, float frequency, int octaves, float gain, float footprint) {
  return latticeFbm(p,frequency,octaves,gain,footprint,1.0);
}
`

/** Hardware trilinear interpolation replaces eight arithmetic hashes per noise call. */
export const surfaceNoiseLookup = /* glsl */ `
uniform highp sampler3D uSurfaceNoise;
float terrainNoise(vec3 p) {
  vec3 i=floor(p),f=fract(p);
  f=f*f*f*(f*(f*6.0-15.0)+10.0);
  return texture(uSurfaceNoise,(i+f+0.5)/${DETAIL_NOISE_SIZE.toFixed(1)}).r;
}
`
