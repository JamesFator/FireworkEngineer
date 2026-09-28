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
// Subtle powder-burn exhaust sparks (engine-level trail). Sparse + short-lived.
export const POWDER_SPARK_CHANCE = 0.12;   // per powder cell when it finishes burning
export const POWDER_SPARK_LIFE_MIN = 5;
export const POWDER_SPARK_LIFE_MAX = 14;
export const POWDER_SPARK_SIZE = 1.1;
export const GAS_PER_POWDER = 8;
export const PRESSURE_FORCE_MULT = 200.0;
// Kerbal-like rupture: limit = RUPTURE_THICKNESS_MULT * (wallMass / chamberVolume).
// Thin walls around a large chamber rupture; thick walls hold thrust pressure.
// (Legacy CARDBOARD_STRENGTH / mass was inverted — larger rockets ruptured first.)
export const RUPTURE_THICKNESS_MULT = 2.0;
/** @deprecated use RUPTURE_THICKNESS_MULT; kept as alias for older notes */
export const CARDBOARD_STRENGTH = RUPTURE_THICKNESS_MULT;
// Nested / cargo cardboard: inner pods must outlast the outer shell blast, fly on
// their own fuse delay, then burst. Engine-wide — not a Triforce-only hack.
export const NESTED_RUPTURE_MULT = 2.0;       // ruptureLimit *= this (and higher cap)
export const NESTED_RUPTURE_CAP = 0.92;       // vs outer cap 0.62
export const NESTED_HEAT_RESIST = 0.28;       // heat fraction cardboard accepts when armored
export const NESTED_CARDBOARD_BURN_LIFE = 70; // ticks before nested cardboard → fire (outer=30)
// After outer blast flings nested pods, wait this many ticks before lighting their
// fuses. External chamber stubs do not ride with the pods; a delayed wake is the
// engine stand-in for fuse-burn delay so secondaries travel then pop on their own.
export const NESTED_BLAST_FUSE_DELAY = 100;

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
export const DISINTEGRATE_BASE_CHANCE = 0.12; // lower soft vaporize → more cells stick into chunks
export const TEAR_IMPULSE = 0.35;            // reference: below still removes as weak debris
export const DEBRIS_SECONDARY_FLAKE_CHANCE = 0; // no fine flake spray — prefer larger chunks

export const SPARKLE_LIFETIME = 90;
export const PARTICLE_GRAVITY = 0.05;
// Asymmetric drag: sparkles coast horizontally longer (weak vx damping)
export const PARTICLE_DRAG_X = 0.995;
export const PARTICLE_DRAG_Y = 0.98;
// Legacy alias (vertical drag) for any older call sites
export const PARTICLE_DRAG = PARTICLE_DRAG_Y;
// Debris: same gravity as sparkles, but 2× air resistance so cardboard travels ~half as far
export const DEBRIS_GRAVITY = PARTICLE_GRAVITY;
export const DEBRIS_DRAG_RESIST_MULT = 2;
export const DEBRIS_DRAG_X = 1 - DEBRIS_DRAG_RESIST_MULT * (1 - PARTICLE_DRAG_X); // 0.99
export const DEBRIS_DRAG_Y = 1 - DEBRIS_DRAG_RESIST_MULT * (1 - PARTICLE_DRAG_Y); // 0.96
export const DEBRIS_DRAG = DEBRIS_DRAG_Y;
// Cardboard debris fades twice as fast as before (half lifetime)
export const DEBRIS_LIFETIME_MIN = 140;
export const DEBRIS_LIFETIME_MAX = 240;
// Fragmentation: piece count ≈ sqrt(survivingCells) (≈10 for a 100-cell shell).
// Scale with shell size / blast — never hardcode a fixed piece count.
export const DEBRIS_PIECE_SQRT_SCALE = 1.0;
export const DEBRIS_PIECE_MIN = 2;
export const DEBRIS_PIECE_MAX = 24;

// Pre-simulation grid (shorter for speed — shell velocity is extrapolated)
export const PRESIM_GRID_HEIGHT = 6000;

// =============================================================================
// EXPERIMENTAL: skip pre-sim; launch immediately with a close camera that zooms
// out as the shell nears the top of the screen (~80% up → start zooming).
// Set to false to restore classic pre-sim + fixed full-trajectory framing.
// Easy revert: flip this one flag (camera climb-zoom helpers can stay unused).
// =============================================================================
export const EXPERIMENTAL_SKIP_PRESIM_ZOOM = true;
/** Screen fraction from top: when shell is above this, zoom out (0.20 = top 20%). */
export const DYNAMIC_ZOOM_TOP_FRAC = 0.20;
/** Initial climb-view height in cells (close pad view before zoom-out). */
export const DYNAMIC_ZOOM_INITIAL_VIEW = 420;
/** Max viewport height while zooming out (cells). */
export const DYNAMIC_ZOOM_MAX_VIEW = 8000;

// Game phases
export const PHASE_DESIGN = 'design';
export const PHASE_LAUNCH = 'launch';

// Particle kinds
export const PARTICLE_SPARKLE = 0;
export const PARTICLE_DEBRIS = 1;
export const PARTICLE_POWDER_EMBER = 2; // subtle black-powder exhaust sparks
