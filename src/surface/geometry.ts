import { RingGeometry, SphereGeometry } from 'three'

const spheres = new Map<number, { geometry: SphereGeometry; owners: number }>()

/** Immutable shape shared by active/prepared surfaces of the same visual radius. */
export function acquireSurfaceGeometry(radius: number) {
  let entry = spheres.get(radius)
  if (!entry) {
    entry = { geometry: new SphereGeometry(radius, 128, 96), owners: 0 }
    spheres.set(radius, entry)
  }
  const borrowed = entry
  borrowed.owners++
  let released = false
  return {
    geometry: borrowed.geometry,
    release() {
      if (released) return
      released = true
      if (--borrowed.owners === 0) {
        spheres.delete(radius)
        borrowed.geometry.dispose()
      }
    },
  }
}

let limbRing: { geometry: RingGeometry; owners: number } | undefined

/** One flat ring for every atmosphere: inner vertices at radius 1, outer at 2.
 * The shader places them at each world's own limb and air height. */
export function acquireLimbRingGeometry() {
  limbRing ??= { geometry: new RingGeometry(1, 2, 192, 1), owners: 0 }
  const borrowed = limbRing
  borrowed.owners++
  let released = false
  return {
    geometry: borrowed.geometry,
    release() {
      if (released) return
      released = true
      if (--borrowed.owners === 0) {
        if (limbRing === borrowed) limbRing = undefined
        borrowed.geometry.dispose()
      }
    },
  }
}
