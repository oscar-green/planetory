function hashGrid(xi: number, yi: number, zi: number, seed: number) {
  let hash = seed ^ Math.imul(xi, 374761393) ^ Math.imul(yi, 668265263) ^ Math.imul(zi, 1274126177)
  hash = Math.imul(hash ^ (hash >>> 13), 1540483477)
  return ((hash ^ (hash >>> 16)) >>> 0) / 0x100000000
}

function valueNoise(x: number, y: number, z: number, seed: number) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const zi = Math.floor(z)
  const xf = x - xi
  const yf = y - yi
  const zf = z - zi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const w = zf * zf * (3 - 2 * zf)

  const c000 = hashGrid(xi, yi, zi, seed)
  const c100 = hashGrid(xi + 1, yi, zi, seed)
  const c010 = hashGrid(xi, yi + 1, zi, seed)
  const c110 = hashGrid(xi + 1, yi + 1, zi, seed)
  const c001 = hashGrid(xi, yi, zi + 1, seed)
  const c101 = hashGrid(xi + 1, yi, zi + 1, seed)
  const c011 = hashGrid(xi, yi + 1, zi + 1, seed)
  const c111 = hashGrid(xi + 1, yi + 1, zi + 1, seed)

  const x00 = c000 + (c100 - c000) * u
  const x10 = c010 + (c110 - c010) * u
  const x01 = c001 + (c101 - c001) * u
  const x11 = c011 + (c111 - c011) * u
  const y0 = x00 + (x10 - x00) * v
  const y1 = x01 + (x11 - x01) * v
  return y0 + (y1 - y0) * w
}

// Rotating between octaves prevents the value-noise lattice from lining up
// into obvious longitude/latitude seams.
const OCTAVE_ROTATION = [0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64]

/** Seeded spherical noise shared by planet and moon texture generation. */
export function fbm(x: number, y: number, z: number, seed: number, octaves: number) {
  let amplitude = 0.5
  let sum = 0
  let normalization = 0
  let px = x
  let py = y
  let pz = z

  for (let octave = 0; octave < octaves; octave += 1) {
    sum += valueNoise(px, py, pz, seed + octave * 1013) * amplitude
    normalization += amplitude
    amplitude *= 0.5

    const rx = OCTAVE_ROTATION[0] * px + OCTAVE_ROTATION[1] * py + OCTAVE_ROTATION[2] * pz
    const ry = OCTAVE_ROTATION[3] * px + OCTAVE_ROTATION[4] * py + OCTAVE_ROTATION[5] * pz
    const rz = OCTAVE_ROTATION[6] * px + OCTAVE_ROTATION[7] * py + OCTAVE_ROTATION[8] * pz
    px = rx * 2.03
    py = ry * 2.03
    pz = rz * 2.03
  }

  return sum / Math.max(normalization, 1e-5)
}
