import { planetFeature } from './features.js'

/**
 * Preprocessor switches for the solid surface program. Every feature is on;
 * `?planetOff=` in development builds compiles the older path for comparison.
 */
export function solidSurfaceDefines(): Record<string, number> {
  const defines: Record<string, number> = {}
  if (planetFeature('cost')) defines.PLANET_COST_SAVINGS = 1
  if (planetFeature('ocean')) defines.PLANET_OCEAN = 1
  if (planetFeature('orbitsea')) defines.PLANET_ORBIT_SEA = 1
  if (planetFeature('limbfix')) defines.PLANET_LIMB_FIX = 1
  if (planetFeature('air')) defines.PLANET_AIR_TABLES = 1
  if (planetFeature('lookdev')) defines.PLANET_GRADE = 1
  return defines
}
