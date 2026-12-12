/**
 * Render layers read only by the celestial glow pass. Objects keep layer 0 for
 * their ordinary draw; these bits just add them to the small glow buffer.
 */
/**
 * Layer index for intentional bloom emitters in system.scene (atmosphere limbs, stars and their coronas).
 * Also read by system.render's bloom. Emitters retain layer 0. Hosts may enable
 * additional layers; use system.planet and system.moons as opaque bloom occluders.
 */
export const CELESTIAL_EMITTER_LAYER = 3
/** Solid bodies drawn black so they hide emitters behind them. */
export const CELESTIAL_OCCLUDER_LAYER = 4
