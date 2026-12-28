// ---------------------------------------------------------------------------
// Units: 1 cell = 1 world unit = 10 cm. 1 tick = 1/60 s. World y points DOWN,
// the ground plane is y = 0, so altitude = -y. The world has no size limit.
// ---------------------------------------------------------------------------
export const BUILD_GRID_WIDTH = 250;
export const BUILD_GRID_HEIGHT = 250;
export const CELLS_PER_METER = 10;
export const TICKS_PER_SECOND = 60;

// Material IDs are stored in save files: append only, never renumber.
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
    GAS: 9,        // legacy (old engine); treated as EMPTY on load
    LAUNCHER: 10,  // legacy (old engine); treated as EMPTY on load
    FILLER: 11,
    CLAY: 12,
    CANDY: 13,
    FLASH: 14,
    DELAY_FUSE: 15,
    STAR_PURPLE: 16,
    STAR_SILVER: 17,
    STAR_CRACKLE: 18,
    STAR_WILLOW: 19,
    STAR_STROBE: 20,
    ASH: 21,       // internal: slag left by a fuse burning through a wall; gas-tight
};
export const MAT_COUNT = 22;

export const PHASE_DESIGN = 'design';
export const PHASE_LAUNCH = 'launch';

// Free particle kinds (ParticleSystem.kind)
export const PK = {
    STAR: 0,     // burst star: bright head, sheds TRAIL sparks
    TRAIL: 1,    // glitter/ember shed by a star
    DEBRIS: 2,   // tumbling cardboard shard, opaque, not additive
    EMBER: 3,    // hot exhaust spark
    SMOKE: 4,    // soft, grows, alpha-blended, not additive
    FLASH: 5,    // short white-hot burst core
};
// Star behaviours (ParticleSystem.effect), only meaningful for PK.STAR
export const FX = { NONE: 0, CRACKLE: 1, WILLOW: 2, STROBE: 3 };
export const MAX_PARTICLES = 60000;

// Flight tuning (world units and ticks)
export const GRAVITY = 0.05;
