/*
 * Scattering tables for the air of solid worlds: single scattering through
 * Rayleigh, Mie and ozone layers with the planet's own shadow, an isotropic
 * multiple-scattering term and airglow. Pure and free of three.js, so the
 * surface worker builds them beside the field.
 *
 * The celestial camera is orthographic, so every view ray is parallel to the
 * view axis. In a frame where the view is +z and the sun leans toward +x, a ray
 * is fixed by its closest approach (radius and cosine of its angle from the
 * sun's side) and the sun/view angle. Those three numbers index one small 3D
 * table, so each pixel pays one fetch.
 *
 * The model follows Bruneton and Neyret 2008 and Hillaire 2020 (exponential
 * Rayleigh and Mie layers, an ozone layer, a transmittance table). Lengths are
 * in planet radii; scale heights are exaggerated for a readable limb, so
 * optical depths are given per vertical column instead of per metre.
 */

type Vec3 = readonly [number, number, number]

/** Presentation only: air never changes geography, placement or saved definitions. */
export type PlanetAir = Readonly<{
  /** Relative scattering per channel; the strongest channel is 1. */
  scatter: Vec3
  /** Light that has crossed a long air path: sunset on the ground and limb. */
  twilight: Vec3
  /** Column density; 1 is an Earth-like sky. */
  density: number
  /** Scale height in planet radii. The glow fades over several of these. */
  height: number
  /** Aerosols: Earth-like haze, a violet alien veil or dry dust. */
  aerosol: 'earth' | 'alien' | 'dust'
}>

export function air(scatter: Vec3, twilight: Vec3, density: number, height = 0.022, aerosol: PlanetAir['aerosol'] = 'earth'): PlanetAir {
  return Object.freeze({ scatter, twilight, density, height, aerosol })
}

/** Scattering coefficients derived from a world's `PlanetAir`. */
export type AirOptics = Readonly<{
  /** Rayleigh scale height in planet radii. */
  height: number
  /** Vertical optical depth of the Rayleigh layer per channel. */
  rayleigh: Vec3
  /** Vertical scattering depth of the aerosol layer (grey). */
  mie: number
  mieG: number
  /** Aerosol scale height as a fraction of the Rayleigh one. */
  mieHeight: number
  /** Vertical absorption depth of an ozone-like layer per channel. */
  ozone: Vec3
  /** Night-limb emission of a thin high layer. */
  airglow: Vec3
  /** Strength of the isotropic multiple-scattering term. */
  multiple: number
}>

export const AIR_LUT = Object.freeze({ disk: 32, ring: 32, phi: 32, theta: 32, ground: 64 })
/** Half floats per world: the view table, then two ground rows. */
export const AIR_TABLE_LENGTH = (AIR_LUT.disk + AIR_LUT.ring) * AIR_LUT.phi * AIR_LUT.theta * 4 + AIR_LUT.ground * 2 * 4
/** The limb ring reaches 10 scale heights; the table and march stop there too. */
export const AIR_TOP_HEIGHTS = 10

const scale = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k]

/** Earth's ozone absorption ratio (Hillaire 2020), as a vertical depth. */
const EARTH_OZONE: Vec3 = [0.0098, 0.028, 0.0013]
/** Oxygen green line: faint, thin and high. */
const EARTH_AIRGLOW: Vec3 = [0.05, 0.25, 0.08]

export function airOptics(air: PlanetAir): AirOptics {
  // The authored scatter colour is the Rayleigh spectrum; sunsets follow from
  // it (red-scattering dusty air passes blue light at sunset). It is sharpened
  // toward a real Rayleigh spectrum: the exaggerated scale height gives a
  // shorter grazing column than Earth's, which would otherwise read grey.
  const peak = Math.max(...air.scatter, 1e-4)
  const spectrum = air.scatter.map(c => (c / peak) ** 1.5) as unknown as Vec3
  const rayleigh = scale(spectrum, 0.34 * air.density)
  const base = { height: air.height, rayleigh }
  if (air.aerosol === 'dust')
    return { ...base, mie: 0.06 * air.density, mieG: 0.7, mieHeight: 0.45, ozone: [0, 0, 0], airglow: [0, 0, 0], multiple: 0.5 }
  if (air.aerosol === 'alien')
    return {
      ...base,
      mie: 0.03 * air.density,
      mieG: 0.76,
      mieHeight: 0.2,
      ozone: [0.006, 0.02, 0.004],
      airglow: [0.2, 0.08, 0.25],
      multiple: 1.5,
    }
  return {
    ...base,
    mie: 0.04 * air.density,
    mieG: 0.78,
    mieHeight: 0.2,
    ozone: scale(EARTH_OZONE, air.density),
    airglow: EARTH_AIRGLOW,
    multiple: 1.5,
  }
}

/** Equal optics give equal tables: worlds with the same air share one upload. */
export const airOpticsKey = (o: AirOptics) => JSON.stringify(o)

function profile(o: AirOptics) {
  const H = o.height,
    HM = H * o.mieHeight,
    ozoneCentre = 3.1 * H,
    ozoneWidth = 1.4 * H
  return {
    top: 1 + AIR_TOP_HEIGHTS * H,
    rayleigh: (h: number) => Math.exp(-h / H) / H,
    mie: (h: number) => Math.exp(-h / HM) / HM,
    ozone: (h: number) => Math.exp(-(((h - ozoneCentre) / ozoneWidth) ** 2)) / (ozoneWidth * Math.sqrt(Math.PI)),
  }
}

const BLOCKED = 1e6
/** Column densities (Rayleigh, Mie, ozone) from a point to space, by radius and sun cosine. */
type ColumnTable = { h: number; mu: number; data: Float32Array }

function buildColumns(o: AirOptics): ColumnTable {
  const p = profile(o),
    sizeH = 32,
    sizeMu = 256,
    steps = 48
  const data = new Float32Array(sizeH * sizeMu * 3)
  for (let i = 0; i < sizeH; i++) {
    const r = 1 + (p.top - 1) * (i / (sizeH - 1)) ** 2
    for (let j = 0; j < sizeMu; j++) {
      const mu = -1 + (2 * j) / (sizeMu - 1),
        at = (i * sizeMu + j) * 3
      // Rays that strike the ground are fully shadowed by the planet.
      if (mu < 0 && r * r * (1 - mu * mu) < 1) {
        data[at] = data[at + 1] = data[at + 2] = BLOCKED
        continue
      }
      const exit = -r * mu + Math.sqrt(Math.max(0, r * r * mu * mu - r * r + p.top * p.top))
      let cr = 0,
        cm = 0,
        co = 0
      for (let k = 0; k < steps; k++) {
        const s = (k + 0.5) / steps,
          t = exit * s * s,
          dt = (exit * 2 * s) / steps
        const h = Math.sqrt(r * r + t * t + 2 * r * t * mu) - 1
        cr += p.rayleigh(h) * dt
        cm += p.mie(h) * dt
        co += p.ozone(h) * dt
      }
      data[at] = cr
      data[at + 1] = cm
      data[at + 2] = co
    }
  }
  return { h: sizeH, mu: sizeMu, data }
}

/** Bilinear column lookup at fractional height index x and sun cosine mu. */
function columns(table: ColumnTable, x: number, mu: number, out: number[]) {
  const y = Math.min(1, Math.max(0, (mu + 1) / 2)) * (table.mu - 1)
  const i0 = Math.min(table.h - 2, Math.floor(x)),
    j0 = Math.min(table.mu - 2, Math.floor(y)),
    fx = x - i0,
    fy = y - j0
  const data = table.data,
    near = (i0 * table.mu + j0) * 3,
    far = near + table.mu * 3
  for (let c = 0; c < 3; c++) {
    const a = data[near + c],
      b = data[near + 3 + c],
      d = data[far + c],
      e = data[far + 3 + c]
    out[c] = (a * (1 - fy) + b * fy) * (1 - fx) + (d * (1 - fy) + e * fy) * fx
  }
}

export type AirTables = {
  /** RGB in-scattered light (phase included) and grey view transmittance. */
  lut: Float32Array
  /** Row 0: ground sunlight relative to a zenith sun; row 1: ground skylight. */
  ground: Float32Array
}

/** Builds every table for one kind of air. Pure and deterministic. */
export function buildAirTables(o: AirOptics): AirTables {
  const p = profile(o),
    table = buildColumns(o),
    column = [0, 0, 0]
  const [rr, rg, rb] = o.rayleigh,
    [or, og, ob] = o.ozone,
    mieExt = o.mie * 1.11,
    [ar, ag, ab] = o.airglow
  const H = o.height,
    HM = H * o.mieHeight,
    ozoneCentre = 3.1 * H,
    ozoneWidth = 1.4 * H,
    ozoneNorm = ozoneWidth * Math.sqrt(Math.PI),
    top = p.top
  const sun = [0, 0, 0],
    result = [0, 0, 0, 0]
  /** Sun transmittance per channel at a point, into `sun`. */
  const sunAt = (row: number, mu: number) => {
    columns(table, row, mu, column)
    const m = mieExt * column[1]
    sun[0] = Math.exp(-(rr * column[0] + m + or * column[2]))
    sun[1] = Math.exp(-(rg * column[0] + m + og * column[2]))
    sun[2] = Math.exp(-(rb * column[0] + m + ob * column[2]))
  }
  // A camera ray crosses exactly the same air for every sun angle. Measure
  // its densities and view transmittance once, keeping double precision
  // until each radiance has been accumulated in the original step order.
  const iso = 1 / (4 * Math.PI),
    multiple = o.multiple * iso,
    glow = iso * 0.4
  function prepareRay(origin: Vec3, dir: Vec3, length: number, denseEnd: 'start' | 'end' | 'middle', steps: number) {
    let tr = 0,
      tg = 0,
      tb = 0,
      prev = 0
    const samples = Array.from({ length: steps }, (_, k) => {
      const u = (k + 1) / steps
      // Warped step positions put samples where the air is dense.
      const w =
        denseEnd === 'start' ? u * u : denseEnd === 'end' ? 1 - (1 - u) * (1 - u) : 0.5 + 0.5 * Math.sign(2 * u - 1) * (2 * u - 1) ** 2
      const t = length * w,
        mid = (prev + t) / 2,
        dt = t - prev
      prev = t
      const x = origin[0] + dir[0] * mid,
        y = origin[1] + dir[1] * mid,
        z = origin[2] + dir[2] * mid
      const r = Math.sqrt(x * x + y * y + z * z),
        h = r - 1
      const dr = Math.exp(-h / H) / H,
        dm = Math.exp(-h / HM) / HM,
        dOz = Math.exp(-(((h - ozoneCentre) / ozoneWidth) ** 2)) / ozoneNorm
      const glowAt = h > 3 * H && h < 9 * H ? Math.exp(-(((h - 6 * H) / (0.5 * H)) ** 2)) * glow : 0
      // Transmittance to the viewer up to the middle of this step.
      const m = mieExt * dm * dt,
        er = (rr * dr + or * dOz) * dt + m,
        eg = (rg * dr + og * dOz) * dt + m,
        eb = (rb * dr + ob * dOz) * dt + m
      const vr = Math.exp(-(tr + er / 2)) * dt,
        vg = Math.exp(-(tg + eg / 2)) * dt,
        vb = Math.exp(-(tb + eb / 2)) * dt
      const row = Math.sqrt(Math.min(1, Math.max(0, h / (top - 1)))) * (table.h - 1)
      tr += er
      tg += eg
      tb += eb
      return { x, z, r, row, dr, dm, glowAt, vr, vg, vb }
    })
    const transmittance = (Math.exp(-tr) + Math.exp(-tg) + Math.exp(-tb)) / 3
    // Sun directions lie in the xz plane in both tables.
    return (lx: number, lz: number) => {
      const cosine = lx * dir[0] + lz * dir[2],
        g = o.mieG,
        rayleighPhase = (3 / (16 * Math.PI)) * (1 + cosine * cosine),
        miePhase = (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * cosine) ** 1.5)
      let sr = 0,
        sg = 0,
        sb = 0
      for (const { x, z, r, row, dr, dm, glowAt, vr, vg, vb } of samples) {
        sunAt(row, (x * lx + z * lz) / r)
        if (!glowAt && sun[0] === 0 && sun[1] === 0 && sun[2] === 0) continue
        // Airglow is only seen where the air is in the planet's shadow.
        const dark = glowAt > 0 ? Math.max(0, 1 - (sun[0] + sun[1] + sun[2]) * 2) : 0
        const mieLight = o.mie * dm * miePhase
        // Multiply scattered light has diffused around the direct beam's losses,
        // so it is whiter and brighter low down than the reddened sun: it lights
        // with a softened transmittance, from air and aerosols alike. Without it
        // the base of the limb is a dull grey-tan line.
        const diffuseR = sun[0] ** 0.15,
          diffuseG = sun[1] ** 0.15,
          diffuseB = sun[2] ** 0.15,
          mieMultiple = o.mie * dm * multiple * 1.2
        sr += ((rr * dr * rayleighPhase + mieLight) * sun[0] + (rr * dr * multiple + mieMultiple) * diffuseR + glowAt * dark * ar) * vr
        sg += ((rg * dr * rayleighPhase + mieLight) * sun[1] + (rg * dr * multiple + mieMultiple) * diffuseG + glowAt * dark * ag) * vg
        sb += ((rb * dr * rayleighPhase + mieLight) * sun[2] + (rb * dr * multiple + mieMultiple) * diffuseB + glowAt * dark * ab) * vb
      }
      result[0] = sr
      result[1] = sg
      result[2] = sb
      result[3] = transmittance
      return result
    }
  }

  const { disk, ring, phi, theta } = AIR_LUT,
    width = disk + ring,
    lut = new Float32Array(width * phi * theta * 4),
    view: Vec3 = [0, 0, -1]
  const angles = Array.from({ length: theta }, (_, k) => {
    const angle = (Math.PI * k) / (theta - 1)
    return { x: Math.sin(angle), z: Math.cos(angle) }
  })
  for (let j = 0; j < phi; j++) {
    const cosPhi = 1 - (2 * j) / (phi - 1),
      sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi))
    for (let i = 0; i < width; i++) {
      let rc: number, t1: number, dense: 'end' | 'middle'
      if (i < disk) {
        // Disc: the ray ends on the ground where the view cosine is mu.
        const mu = (1 - i / (disk - 1)) ** 2
        rc = Math.sqrt(1 - mu * mu)
        dense = 'end'
        t1 = Math.sqrt(p.top * p.top - rc * rc) - mu
      } else {
        rc = 1 + AIR_TOP_HEIGHTS * o.height * ((i - disk) / (ring - 1)) ** 2
        dense = 'middle'
        t1 = 2 * Math.sqrt(Math.max(0, p.top * p.top - rc * rc))
      }
      const sTop = Math.sqrt(Math.max(0, p.top * p.top - rc * rc))
      const scatter = prepareRay([rc * cosPhi, rc * sinPhi, sTop], view, t1, dense, 28)
      for (let k = 0; k < theta; k++) {
        lut.set(scatter(angles[k].x, angles[k].z), ((k * phi + j) * width + i) * 4)
      }
    }
  }

  // Ground sunlight and hemispherical skylight, relative to a zenith sun.
  const size = AIR_LUT.ground,
    groundTable = new Float32Array(size * 2 * 4)
  const skyRays = []
  const rings = 6,
    sectors = 8
  for (let a = 0; a < rings; a++) {
    const cz = (a + 0.5) / rings,
      sz = Math.sqrt(1 - cz * cz)
    for (let b = 0; b < sectors; b++) {
      const az = ((b + 0.5) / sectors) * 2 * Math.PI,
        dir: Vec3 = [sz * Math.cos(az), sz * Math.sin(az), cz]
      const exit = -cz + Math.sqrt(cz * cz - 1 + p.top * p.top)
      // Radiance times cosine over equal-cosine rings.
      const weight = (2 * Math.PI * cz) / (rings * sectors)
      skyRays.push({ weight, scatter: prepareRay([0, 0, 1], dir, exit, 'start', 16) })
    }
  }
  // Normalise per channel so a high sun keeps the authored ground colours.
  sunAt(0, 1)
  const zenith = [...sun]
  for (let i = 0; i < size; i++) {
    const mu = -1 + (2 * i) / (size - 1),
      lx = Math.sqrt(1 - mu * mu)
    sunAt(0, mu)
    // Keep most of the brightness and a softened sunset hue: the full
    // transmittance dims low-sun ground so much that relief flattens.
    const ratio = [sun[0] / zenith[0], sun[1] / zenith[1], sun[2] / zenith[2]],
      luminance = Math.max(0.2126 * ratio[0] + 0.7152 * ratio[1] + 0.0722 * ratio[2], 1e-6),
      keep = luminance ** 0.1
    groundTable.set([...ratio.map(value => (value / luminance) ** 0.2 * keep), 1], i * 4)
    const sky = [0, 0, 0]
    for (const { weight, scatter } of skyRays) {
      const s = scatter(lx, mu)
      for (let c = 0; c < 3; c++) sky[c] += s[c] * weight * 0.6
    }
    groundTable.set([sky[0] / zenith[0], sky[1] / zenith[1], sky[2] / zenith[2], 1], (size + i) * 4)
  }
  return { lut, ground: groundTable }
}

const float = new Float32Array(1),
  bits = new Uint32Array(float.buffer)
/** IEEE half float, rounded, clamped to the largest finite value. */
function toHalf(value: number) {
  float[0] = value
  const x = bits[0],
    sign = (x >>> 16) & 0x8000,
    exponent = ((x >>> 23) & 0xff) - 112,
    mantissa = x & 0x7fffff
  if (exponent >= 31) return sign | 0x7bff
  if (exponent <= 0) return exponent < -10 ? sign : sign | ((((mantissa | 0x800000) >> (1 - exponent)) + 0x1000) >> 13)
  return Math.min(0x7bff, (exponent << 10) + ((mantissa + 0x1000) >> 13)) | sign
}

/** Both tables as half floats in one buffer, ready to transfer and upload. */
export function packAirTables(tables: AirTables) {
  const packed = new Uint16Array(AIR_TABLE_LENGTH)
  let offset = 0
  for (const data of [tables.lut, tables.ground]) for (let i = 0; i < data.length; i++) packed[offset++] = toHalf(data[i])
  return packed
}

/** Finite, non-negative half floats of the exact size. */
export function validAirTables(value: unknown): value is Uint16Array<ArrayBuffer> {
  if (!(value instanceof Uint16Array) || value.length !== AIR_TABLE_LENGTH) return false
  for (let i = 0; i < value.length; i++) if (value[i] >= 0x7c00) return false
  return true
}

/** The packed tables for a solid world's air. */
export function solidAirTables(air: PlanetAir) {
  return packAirTables(buildAirTables(airOptics(air)))
}
