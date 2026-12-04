import { SphereGeometry } from 'three'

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

let limbShell: { geometry: SphereGeometry; owners: number } | undefined

/** One unit sphere for every atmosphere. The shader sizes it to each world's air. */
export function acquireLimbShellGeometry() {
  limbShell ??= { geometry: new SphereGeometry(1, 64, 32), owners: 0 }
  const borrowed = limbShell
  borrowed.owners++
  let released = false
  return {
    geometry: borrowed.geometry,
    release() {
      if (released) return
      released = true
      if (--borrowed.owners === 0) {
        if (limbShell === borrowed) limbShell = undefined
        borrowed.geometry.dispose()
      }
    },
  }
}
