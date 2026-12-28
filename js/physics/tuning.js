// Numbers that shape the flight model. Material numbers live in materials.js.
export const T = {
    // Interior ballistics
    VENT: 6,              // gas outflow per throat cell per unit pressure
    SIGMA: 7,             // wall strength: P_limit = SIGMA * thickness / radius
    MAX_THICK: 8,
    LIMIT_CAP: 3.5,       // no casing holds more, so a box packed with powder always goes
    BURN_B: 0.6,          // burn rate multiplier = 1 + B * P^N
    BURN_N: 0.5,
    BURN_CAP: 4,
    SEAL_LEAK: 0.996,
    POUR: 0.15,           // lit stars blown out per tick, throat cell and root of pressure
    // Thrust
    THRUST: 100,          // force per throat cell per unit pressure
    THRUST_P0: 0.05,      // below about this pressure the jet is weak
    BELL_BONUS: 0.35,
    // Air
    AXIAL_DRAG: 0.010,
    NORMAL_DRAG: 0.013,
    FIN_GAIN: 3,          // how much harder a row wider than the body pulls the drag centre
    UNSTABLE_SCALE: 0.4,  // how much of a destabilising air torque is applied (forgiveness)
    LEVER_SOFT: 0.12,     // thrust offsets under this fraction of the width barely turn it
    SPIN_DAMP: 0.05,
    GUST: 0.4,            // units/tick, random slow gusts
    JET_WANDER: 0.02,     // radians, how much an exhaust jet wavers
    RAIL: 40,
    MAX_SPEED: 45,
    MAX_SPIN: 0.4,
    // Burst
    BURST_V: 5.5,
    BURST_MIN: 1.5,
    BURST_MAX: 9,
    BLAST_REACH: 6,       // cells of hull around the chamber that are destroyed
    MAX_BODIES: 12,
    CHAR_TICKS: 40,       // per cell of cardboard, for a fuse tip burning through
    MAX_TICKS: 60 * 60,
};
export const burnRate = P => Math.min(T.BURN_CAP, 1 + T.BURN_B * Math.pow(P, T.BURN_N));
export function bellFactor(ratio) {
    const up = Math.min(1, Math.max(0, (ratio - 1) / 1.2));
    const over = Math.min(1.3, Math.max(0, (ratio - 4) / 4));
    return 1 + T.BELL_BONUS * (up - over);
}
export function thrustOf(P, throat, exit) {
    return T.THRUST * P * throat * (P / (P + T.THRUST_P0)) * bellFactor(exit / throat);
}
