import { Quaternion, Vector3 } from 'three'

/** An accumulated turn in view space, independent of the planet's axis and clock. */
export type Orientation = [number, number, number, number]
export const identityOrientation = (): Orientation => [0, 0, 0, 1]
export function readOrientation(text: string | null): Orientation {
  const values = text?.split(',').map(Number)
  if (!values || values.length !== 4 || !values.every(Number.isFinite)) return identityOrientation()
  const [x, y, z, w] = values,
    length = Math.hypot(x, y, z, w)
  if (length < 1e-8 || !Number.isFinite(length)) return identityOrientation()
  // Shared text is rounded; leave a near-unit value as written so a link reads back unchanged.
  const scale = (w < 0 ? -1 : 1) / (Math.abs(length - 1) < 1e-4 ? 1 : length)
  return [x * scale, y * scale, z * scale, w * scale]
}
export function orientationText(value: Orientation): string {
  const sign = value[3] < 0 ? -1 : 1
  return value.map(n => Number((n * sign).toFixed(5))).join(',')
}
/** At the disc centre, one screen pixel corresponds to 1/radius radians. No pole limit. */
export function turnOrientation(current: Orientation, dx: number, dy: number, radius: number): Orientation {
  const travel = Math.hypot(dx, dy)
  if (!(radius > 0) || !Number.isFinite(radius) || !travel) return current
  return new Quaternion()
    .setFromAxisAngle(new Vector3(dy, dx, 0).normalize(), travel / radius)
    .multiply(new Quaternion(...current))
    .normalize()
    .toArray()
}
