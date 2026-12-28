// Wording for the flight log and the report card. No DOM, so node can test it.
import { CELLS_PER_METER, TICKS_PER_SECOND, GRAVITY } from '../constants.js';

export const metres = units => Math.max(0, units) / CELLS_PER_METER;
export const fmtM = units => {
    const m = metres(units);
    return (m < 10 ? m.toFixed(1) : String(Math.round(m))) + ' m';
};
export const fmtSpeed = perTick => (perTick * TICKS_PER_SECOND / CELLS_PER_METER).toFixed(0) + ' m/s';
export const fmtTime = ticks => (ticks / TICKS_PER_SECOND).toFixed(1);

/** Seconds from the main burst to the top of the arc; negative when it burst on the way up. */
export function burstOffset(stats) {
    if (stats.burstTick == null) return null;
    // The peak was well before the burst: measured. Otherwise coast it out from the climb rate.
    if (stats.apogeeTick != null && stats.apogeeTick < stats.burstTick - 2) return (stats.burstTick - stats.apogeeTick) / TICKS_PER_SECOND;
    return (stats.burstVy || 0) / GRAVITY / TICKS_PER_SECOND;
}

export function timingWords(offset) {
    if (offset == null) return 'No burst';
    if (Math.abs(offset) < 0.15) return 'Right at the top';
    return `${Math.abs(offset).toFixed(1)} s ${offset < 0 ? 'before' : 'after'} the top`;
}

/** One observation about the flight. It says what happened, never what to change. */
export function observe(stats, offset, crashed) {
    const flew = stats.liftoffTick != null && stats.peakAltitude > 15;
    const burst = stats.burstTick != null;
    if (!flew) {
        if (burst) return 'Burst on the pad.';
        if (stats.starsLit > 0) return 'A fountain. It poured stars from the pad.';
        return 'Never left the pad.';
    }
    if (!burst && stats.starsLit > 30) return 'It poured stars all along the way.';
    if (!burst) return stats.peakAltitude < 200 ? 'A short hop, no burst.' : 'Flew well, never burst.';
    if (stats.bursts >= 3) return `${stats.bursts} bursts in one flight.`;
    if (!stats.starsLit) return 'It burst, but there was nothing to light.';
    if (stats.burstAltitude < 100) return 'Burst low, close to the ground.';
    if (Math.abs(offset) < 0.15) return 'Burst just as it stopped climbing.';
    if (offset <= -1.5) return 'Burst while still climbing hard.';
    if (offset < 0) return 'Burst near the end of the climb.';
    if (offset > 1.5) return 'It was falling fast when it burst.';
    return crashed ? 'Burst just past the top.' : 'Burst just after tipping over the top.';
}

/** Everything the report card shows. prev = last flight's { peak } in units, or null. */
export function buildReport(stats, { prev = null, crashed = false } = {}) {
    const flew = stats.liftoffTick != null;
    const offset = burstOffset(stats);
    const rows = [
        ['Peak', fmtM(stats.peakAltitude)],
        ['Burst at', stats.burstAltitude == null ? 'none' : fmtM(stats.burstAltitude)],
        ['Timing', flew || offset == null ? timingWords(offset) : 'On the pad'],
        ['Top speed', fmtSpeed(stats.maxSpeed)],
        ['Stars lit', String(stats.starsLit)],
    ];
    if (prev && flew) {
        const d = Math.round(metres(stats.peakAltitude)) - Math.round(metres(prev.peak));
        rows.push(['Vs last', d === 0 ? 'same height' : `${d > 0 ? '+' : '-'}${Math.abs(d)} m`]);
    }
    return { rows, line: observe(stats, offset, crashed), offset };
}

const LOG = {
    ignite: ev => ev.tick === 0 ? 'Fuse lit' : 'Ignition',
    liftoff: 'Liftoff',
    burnout: 'Motor out',
    apogee: ev => `Top of the arc, ${fmtM(ev.altitude ?? -ev.y)}`,
    burst: ev => ev.staging ? 'Stages split' : -ev.y < 30 ? 'Burst on the ground' : `Burst at ${fmtM(-ev.y)}`,
    separate: 'Part breaks free',
    crash: 'Hit the ground',
    fizzle: 'Nothing left to burn',
};

export function logLine(ev) {
    const t = LOG[ev.type];
    return t ? (typeof t === 'function' ? t(ev) : t) : null;
}
