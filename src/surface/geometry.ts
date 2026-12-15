import { SphereGeometry } from 'three'

const spheres = new Map<string, { geometry: SphereGeometry; owners: number }>()

/** Immutable shape shared by active/prepared surfaces of the same visual radius. */
export function acquireSurfaceGeometry(radius: number, max = false) {
  const key = `${radius}:${max}`
  let entry = spheres.get(key)
  if (!entry) {
    entry = { geometry: new SphereGeometry(radius, max ? 512 : 128, max ? 256 : 96), owners: 0 }
    spheres.set(key, entry)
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
        spheres.delete(key)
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
