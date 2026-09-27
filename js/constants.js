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
export const CARDBOARD_STRENGTH = 40;

// Ejection impulse: soft ignition vs hard overpressure detonation
// Speed scales with local pressure; not a fixed radial eject for everything.
export const SOFT_IMPULSE = 1.4;          // sparkle-chain / low-pressure burst
export const PRESSURE_IMPULSE_SCALE = 22; // multiply enclosed gas density
export const MAX_EJECT_IMPULSE = 11;      // hard-detonation cap
export const DEBRIS_IMPULSE_FACTOR = 0.75; // cardboard chunks fling a bit less than sparkles

// Cardboard blast response: impulse falls off with distance from burst center.
// localImpulse = baseDebrisImpulse / (1 + (dist / FALLOFF)^2)
export const CARDBOARD_IMPULSE_FALLOFF = 12; // characteristic distance (cells)
export const DISINTEGRATE_IMPULSE = 4.5;     // >= → remove cell, no particle/visual
export const TEAR_IMPULSE = 0.35;            // reference: below still removes as weak debris

export const SPARKLE_LIFETIME = 120;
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
