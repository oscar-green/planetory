import { devOption } from '../runtime.js'

/** Planet presentation features that can be switched off for comparison. */
export type PlanetFeature =
  | 'gassim'
  | 'gasflow'
  | 'gassharp'
  | 'gaslive'
  | 'weather'
  | 'cloudlight'
  | 'cloudshape'
  | 'cirrus'
  | 'cloudfine'
  | 'ocean'
  | 'orbitsea'
  | 'air'
  | 'lookdev'
  | 'cost'
  | 'limbfix'
  | 'erosion'
  | 'rivers'
  | 'shadows'
  | 'relief'
  | 'ecotones'
  | 'night'

/**
 * Every feature is on. In development builds `?planetOff=ocean,air` turns the
 * named ones off and `?planetOff=all` turns all of them off, so one build shows
 * a view with and without a feature. Production builds ignore the switch.
 */
export function planetFeature(name: PlanetFeature): boolean {
  const off = devOption('planetOff')?.split(',') ?? []
  return !off.includes(name) && !off.includes('all')
}
