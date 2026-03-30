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
export const SPARKLE_EJECT_SPEED = 4.0;
export const RUPTURE_EJECT_SPEED = 4.0; // How fast debris/sparkles fly on detonation (independent of thrust)
export const SPARKLE_LIFETIME = 120;
export const PARTICLE_GRAVITY = 0.05;
export const PARTICLE_DRAG = 0.98;

// Pre-simulation grid (shorter for speed — shell velocity is extrapolated)
export const PRESIM_GRID_HEIGHT = 6000;

// Game phases
export const PHASE_DESIGN = 'design';
export const PHASE_LAUNCH = 'launch';
