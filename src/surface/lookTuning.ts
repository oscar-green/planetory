import { devOption } from '../runtime.js'

/**
 * Cosmetic multipliers for development viewers. They apply only on pages opened
 * with `?lookTuning=1` in development builds, read as `p.<id>` from the address
 * bar when the shaders are built. Defaults retain the exact shader text.
 */
export const LOOK_PARAMETERS = [
  { id: 'erosionStrength', feature: 'erosion', label: 'Erosion strength', min: 0, max: 3 },
  { id: 'erosionScale', feature: 'erosion', label: 'Gully frequency', min: 0.25, max: 3 },
  { id: 'rock', feature: 'erosion', label: 'Rock on ranges', min: 0, max: 2 },
  { id: 'snow', feature: 'erosion', label: 'Snow on ranges', min: 0, max: 2 },
  { id: 'rivers', feature: 'rivers', label: 'River visibility', min: 0, max: 2 },
  { id: 'lakes', feature: 'rivers', label: 'Lake visibility', min: 0, max: 2 },
  { id: 'valleys', feature: 'rivers', label: 'Valley depth', min: 0, max: 3 },
  { id: 'reliefGain', feature: 'relief', label: 'Gentle slope lift', min: 0, max: 4 },
  { id: 'gullyCrest', feature: 'relief', label: 'Sharp gully crests', min: 0, max: 1 },
  { id: 'localSteer', feature: 'relief', label: 'Gullies follow local slope', min: 0, max: 4 },
  { id: 'reliefCap', feature: 'relief', label: 'Steep slope cap', min: 0.2, max: 4 },
  { id: 'ecotoneWidth', feature: 'ecotones', label: 'Biome edge width', min: 0.25, max: 3 },
  { id: 'ecotoneMix', feature: 'ecotones', label: 'Biome edge mosaic', min: 0, max: 3 },
  { id: 'terrainShadow', feature: 'shadows', label: 'Mountain shadow strength', min: 0, max: 1.5 },
  { id: 'cloudCover', feature: 'weather', label: 'Cloud cover', min: 0, max: 2 },
  { id: 'weatherSpeed', feature: 'weather', label: 'Weather speed', min: 0, max: 5 },
  { id: 'cloudBrightness', feature: 'cloudlight', label: 'Cloud brightness', min: 0, max: 3 },
  { id: 'cloudShadow', feature: 'cloudlight', label: 'Cloud shadow strength', min: 0, max: 1.35 },
  { id: 'cloudRelief', feature: 'cloudlight', label: 'Cloud relief', min: 0, max: 4 },
  { id: 'glintSize', feature: 'ocean', label: 'Ocean glint size', min: 0.2, max: 4 },
  { id: 'glintBrightness', feature: 'ocean', label: 'Ocean glint brightness', min: 0, max: 4 },
  { id: 'seaDepth', feature: 'ocean', label: 'Sea colour depth', min: 0.2, max: 3 },
  { id: 'airDensity', feature: 'air', label: 'Air optical density', min: 0, max: 3 },
  { id: 'haze', feature: 'air', label: 'Disc haze', min: 0, max: 2 },
  { id: 'exposure', feature: 'lookdev', label: 'Sun exposure', min: 0.1, max: 3 },
  { id: 'saturation', feature: 'lookdev', label: 'Land saturation', min: 0, max: 2 },
  { id: 'landContrast', feature: 'lookdev', label: 'Land contrast', min: 0.2, max: 2 },
  { id: 'olive', feature: 'lookdev', label: 'Olive green grade', min: 0, max: 3 },
  { id: 'oceanLightness', feature: 'lookdev', label: 'Ocean grade lightness', min: 0.2, max: 2 },
  { id: 'oceanSaturation', feature: 'lookdev', label: 'Ocean grade saturation', min: 0, max: 2 },
  { id: 'coldShadow', feature: 'lookdev', label: 'Blue snow shadows', min: 0, max: 2 },
  { id: 'nightLights', feature: 'night', label: 'City night lights', min: 0, max: 5 },
  { id: 'gasContrast', feature: 'gassim', label: 'Gas band contrast', min: 0.5, max: 1.5 },
  { id: 'gasDetail', feature: 'gasflow', label: 'Gas fine detail', min: 0, max: 3 },
  { id: 'skyDensity', feature: 'temporal', label: 'Sky pixel density', min: 0.3, max: 2.5 },
  { id: 'gasStorm', feature: 'gasflow', label: 'Gas storm strength', min: 0, max: 2 },
] as const
/** Metadata for a development tuning multiplier. These multipliers are separate from saved worlds. */
export type LookParameter = (typeof LOOK_PARAMETERS)[number]['id']

export function lookMultiplier(id: LookParameter): number {
  if (devOption('lookTuning') !== '1') return 1
  const text = devOption(`p.${id}`) ?? null
  const spec = LOOK_PARAMETERS.find(p => p.id === id)
  const value = Number(text)
  return text !== null && spec && Number.isFinite(value) ? Math.min(spec.max, Math.max(spec.min, value)) : 1
}
/** An unchanged literal on every ordinary entry point, including default host configuration. */
export function lookLiteral(id: LookParameter, literal: string): string {
  const multiplier = lookMultiplier(id)
  return multiplier === 1 ? literal : `(${literal}*${multiplier.toFixed(6)})`
}
