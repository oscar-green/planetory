/**
 * Render layers read only by the celestial glow pass. Objects keep layer 0 for
 * their ordinary draw; these bits just add them to the small glow buffer.
 */
/** Deliberate HDR emitters: sun and atmosphere limbs. */
export const CELESTIAL_EMITTER_LAYER = 3
/** Solid bodies drawn black so they hide emitters behind them. */
export const CELESTIAL_OCCLUDER_LAYER = 4
