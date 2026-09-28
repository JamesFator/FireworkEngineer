// Grid dimensions
export const BUILD_GRID_WIDTH = 250;
export const BUILD_GRID_HEIGHT = 250;

// Launch world is same width, much taller
export const LAUNCH_GRID_WIDTH = 250;
export const LAUNCH_GRID_HEIGHT = 25000;

// Material IDs
export const MAT = {
    EMPTY: 0,
    CARDBOARD: 1,
    BLACK_POWDER: 2,
    FUSE: 3,
    FIRE: 4,
    SPARKLE_RED: 5,
    SPARKLE_GREEN: 6,
    SPARKLE_BLUE: 7,
    SPARKLE_GOLD: 8,
    GAS: 9,
    LAUNCHER: 10,
    FILLER: 11,
};

// Physics tuning
export const GRAVITY = 0.15;
export const RIGID_BODY_GRAVITY = 0.05;
export const HEAT_TRANSFER_RATE = 0.3;
export const FUSE_BURN_SPEED = 0.06;
export const FUSE_PROPAGATION_DELAY = 6;
export const POWDER_BURN_SPEED = 0.15;
export const GAS_PER_POWDER = 8;
export const PRESSURE_FORCE_MULT = 200.0;
// Kerbal-like rupture: limit = RUPTURE_THICKNESS_MULT * (wallMass / chamberVolume).
// Thin walls around a large chamber rupture; thick walls hold thrust pressure.
// (Legacy CARDBOARD_STRENGTH / mass was inverted — larger rockets ruptured first.)
export const RUPTURE_THICKNESS_MULT = 2.0;
/** @deprecated use RUPTURE_THICKNESS_MULT; kept as alias for older notes */
export const CARDBOARD_STRENGTH = RUPTURE_THICKNESS_MULT;

// Ejection impulse: soft ignition vs hard overpressure detonation
// Speed scales with local pressure; not a fixed radial eject for everything.
export const SOFT_IMPULSE = 1.4;          // sparkle-chain / low-pressure burst
export const PRESSURE_IMPULSE_SCALE = 22; // multiply enclosed gas density
export const MAX_EJECT_IMPULSE = 11;      // hard-detonation cap
export const DEBRIS_IMPULSE_FACTOR = 0.9; // near-sparkle push so torn pieces travel farther
// Homologous sparkle expand: v = (impulse/refR)·r + shellVel + ω×r
// Smaller refR → stronger expansion; painted geometry stays readable longer.
export const SPARKLE_EXPAND_REF_R = 3.2;
// Hold debris motionless for early burst frames so sparkles claim the silhouette.
export const DEBRIS_EARLY_HOLD_TICKS = 5; // brief sparkle-first beat, then debris flies with burst

// Cardboard blast response: impulse falls off with distance from blast center.
// localImpulse = baseDebrisImpulse / (1 + (dist / FALLOFF)^2)
export const CARDBOARD_IMPULSE_FALLOFF = 12; // characteristic distance (cells)
export const DISINTEGRATE_IMPULSE = 4.0;     // >= → remove cell, no particle/visual
// Soft consume: P(disintegrate) = localImpulse / (localImpulse + SCALE) even below hard threshold.
// Keep MOST mid/far cardboard as torn solid debris that spreads; only vaporize near blast.
export const DISINTEGRATE_SOFT_SCALE = 3.8;
// Modest floor — leftover should look like sprayed shards, not empty shell silhouette.
export const DISINTEGRATE_BASE_CHANCE = 0.22;
export const TEAR_IMPULSE = 0.35;            // reference: below still removes as weak debris
export const DEBRIS_SECONDARY_FLAKE_CHANCE = 0.06; // rare extra shards (was 0.12)

export const SPARKLE_LIFETIME = 90;
export const PARTICLE_GRAVITY = 0.05;
// Asymmetric drag: sparkles coast horizontally longer (weak vx damping)
export const PARTICLE_DRAG_X = 0.995;
export const PARTICLE_DRAG_Y = 0.98;
// Legacy alias (vertical drag) for any older call sites
export const PARTICLE_DRAG = PARTICLE_DRAG_Y;
// Debris matches sparkle gravity + drag so they fall together
export const DEBRIS_GRAVITY = PARTICLE_GRAVITY;
export const DEBRIS_DRAG_X = PARTICLE_DRAG_X;
export const DEBRIS_DRAG_Y = PARTICLE_DRAG_Y;
export const DEBRIS_DRAG = DEBRIS_DRAG_Y;
export const DEBRIS_LIFETIME_MIN = 280;
export const DEBRIS_LIFETIME_MAX = 480;

// Pre-simulation grid (shorter for speed — shell velocity is extrapolated)
export const PRESIM_GRID_HEIGHT = 6000;

// Game phases
export const PHASE_DESIGN = 'design';
export const PHASE_LAUNCH = 'launch';

// Particle kinds
export const PARTICLE_SPARKLE = 0;
export const PARTICLE_DEBRIS = 1;
