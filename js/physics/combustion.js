import { MAT, MAT_COUNT } from '../constants.js';
import { MATERIALS, IS_WALL, IS_FUSE, IS_GRAIN, IS_STAR } from '../materials.js';
import { T, burnRate, thrustOf } from './tuning.js';
import { neigh8, PASS_SEAL, PASS_OPEN } from './analysis.js';

const SPREAD = new Float32Array(MAT_COUNT), BURN = new Float32Array(MAT_COUNT), GAS = new Float32Array(MAT_COUNT);
for (const m of Object.values(MATERIALS)) { SPREAD[m.id] = m.spread ?? 1; BURN[m.id] = m.burn ?? 4; GAS[m.id] = m.gas ?? 0; }
export const GAS_OF = GAS;
export const STAR_RGB = [];
for (const m of Object.values(MATERIALS)) STAR_RGB[m.id] = m.sparkleColor;

const LIT = 1, SPREAD_DONE = 2, DIAG_DONE = 4, FRESH = 8;
const BLAZE = 255;       // flame fed by burning powder fills the whole chamber
const FLAME_STEPS = 6;   // cells per tick

/** Sets cell i alight. over = how far into this tick it happened, so fast powders are not quantised to 1 cell/tick. */
export function ignite(b, i, over = 0) {
    if (b.st[i]) return false;
    const m = b.mat[i];
    if (!m || IS_WALL[m]) return false;
    b.st[i] = LIT | FRESH; b.age[i] = over; b.act[b.nAct++] = i; b.glow[i] = 255; b.version++;
    b.asleep = false;
    if (IS_FUSE[m]) { if (b.pass[i] === PASS_OPEN) b.topoDirty = true; }
    else {
        const c = b.cham[i];
        if (c >= 0) {
            if (IS_STAR[m]) b.chambers[c].starsLit++;
            feedFlame(b, i, m === MAT.FIRE ? 12 : BLAZE);
        }
    }
    return true;
}

const canCatch = (b, j) => { const m = b.mat[j]; return m !== 0 && !b.st[j] && !IS_WALL[m] && (!IS_FUSE[m] || b.tip[j] === 1); };

function feedFlame(b, i, reach) {
    const w = b.w;
    for (const j of [i + 1, i - 1, i + w, i - w]) setFlame(b, j, reach);
}
function setFlame(b, j, reach) {
    if (b.mat[j] !== 0 || b.cham[j] < 0 || b.flame[j] >= reach) return;
    b.flame[j] = reach; b.front.push(j); b.glow[j] = reach === BLAZE ? 210 : 110;
    b.chambers[b.cham[j]].hot = 10;
}

function runFlame(b) {
    const w = b.w;
    for (let s = 0; s < FLAME_STEPS && b.front.length; s++) {
        const cur = b.front; b.front = [];
        for (const i of cur) {
            const f = b.flame[i];
            if (!f) continue;
            const next = f === BLAZE ? BLAZE : f - 1;
            for (const j of [i + 1, i - 1, i + w, i - w]) {
                if (b.mat[j] === 0) { if (next > 0) setFlame(b, j, next); } else if (canCatch(b, j)) ignite(b, j);
            }
        }
        b.version++;
    }
}

function clearCell(b, i) {
    const c = b.cham[i], m = b.mat[i];
    b.mat[i] = 0; b.st[i] = 0; b.glow[i] = 0; b.massDirty = true; b.version++;
    if (c >= 0) {
        const C = b.chambers[c];
        C.solid--;
        if (IS_GRAIN[m]) C.grainLeft--; else if (IS_STAR[m]) C.starsLeft--;
    }
}

function burnOut(b, i, m, world) {
    if (IS_FUSE[m]) {
        const seal = b.pass[i] === PASS_SEAL;
        clearCell(b, i);
        if (seal) { b.mat[i] = MAT.ASH; b.glow[i] = 0; return; }
        if (b.cham[i] < 0 && b.interior[i]) b.topoDirty = true;
        return;
    }
    clearCell(b, i);
    if (b.cham[i] >= 0 && m !== MAT.FIRE) setFlame(b, i, BLAZE);
}

// A fuse end resting on cardboard slowly burns a pinhole through it.
function startChar(b, i, ticks) {
    if (b.chars.length >= 4) return;
    const w = b.w, x = i % w, y = (i / w) | 0;
    let sx = 0, sy = 0, n = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const X = x + dx, Y = y + dy;
        if (X >= 0 && Y >= 0 && X < w && Y < b.h && (IS_FUSE[b.mat[Y * w + X]])) { sx += dx; sy += dy; n++; }
    }
    let best = 0.35, dir = 0;
    const L = Math.hypot(sx, sy) || 1;
    for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) {
        const d = dy * w + dx, m = b.mat[i + d];
        if (!IS_WALL[m] || MATERIALS[m].fireproof || m === MAT.ASH) continue;
        const k = b.mat[i] === MAT.FIRE ? 1 : -(dx * sx + dy * sy) / L;
        if (k > best) { best = k; dir = d; }
    }
    if (!dir) return;
    if (b.chars.some(c => Math.abs(c.at % w - x) <= 3 && Math.abs(((c.at / w) | 0) - y) <= 3)) return;
    b.chars.push({ at: i + dir, dir, t: 0, ticks, cells: [i + dir], from: b.interior[i] });
}

function runChars(b) {
    for (let k = b.chars.length - 1; k >= 0; k--) {
        const c = b.chars[k], m = b.mat[c.at];
        c.t++;
        if ((c.t & 3) === 0) { b.glow[c.at] = 60 + 140 * c.t / c.ticks; b.version++; }
        if (c.t < c.ticks) continue;
        const next = c.at + c.dir, nm = b.mat[next];
        if (IS_WALL[nm] && !MATERIALS[nm].fireproof && nm !== MAT.ASH) { c.at = next; c.cells.push(next); c.t = 0; continue; }
        b.chars.splice(k, 1);
        const target = b.cham[next] >= 0 ? b.chambers[b.cham[next]] : null;
        const keepsSeal = !IS_WALL[nm] && ((c.from && b.interior[next]) || (target && target.sealed && target.starCount >= 4));
        for (const i of c.cells) { b.mat[i] = keepsSeal ? MAT.ASH : 0; b.glow[i] = 0; }
        b.massDirty = true; b.version++;
        if (!keepsSeal) { b.wallsDirty = b.topoDirty = true; }
        if (IS_WALL[nm]) continue;
        if (nm) { if (!b.st[next]) ignite(b, next); } else setFlame(b, next, 10);
    }
}

export function burnTick(b, world) {
    const { mat, st, age, act, cham, w, chambers } = b;
    const D = neigh8(w), rng = world.rng;
    for (const c of chambers) { c.gen = 0; c.litGrain = 0; c.lit.length = 0; c.burning = 0; }
    if (b.nAct || b.front.length || b.chars.length) {
        if (b.chars.length) runChars(b);
        if (b.front.length) runFlame(b);
        let out = 0;
        for (let k = 0; k < b.nAct; k++) {
            const i = act[k];
            let s = st[i];
            if (!s) continue;
            const m = mat[i], c = cham[i], C = c >= 0 ? chambers[c] : null;
            const rate = IS_GRAIN[m] && C ? C.rate : 1;
            if (s & FRESH) s &= ~FRESH; else {
                const before = age[i];
                age[i] = before + rate;
                if (C && GAS[m]) C.gen += GAS[m] * (Math.min(age[i], BURN[m]) - before) / BURN[m];
            }
            const a = age[i], spread = SPREAD[m];
            if (C) {
                C.burning++;
                if (IS_GRAIN[m]) C.litGrain++;
                else if (IS_STAR[m] && !C.sealed && C.lit.length < 8) C.lit.push(i);
            }
            if (IS_STAR[m] && !C) {   // nothing holds it: it drops away burning
                clearCell(b, i);
                world.throwStar(b, i, m, 0, 0, 0.8);
                continue;
            }
            if (!(s & SPREAD_DONE) && a >= spread) {
                s |= SPREAD_DONE;
                const over = a - spread, fuse = IS_FUSE[m];
                for (let d = 0; d < (fuse ? 8 : 4); d++) {
                    const j = i + D[d], q = mat[j];
                    if (!q || st[j] || IS_WALL[q]) continue;
                    if (IS_FUSE[q]) { if (fuse || m === MAT.FIRE || b.tip[j]) ignite(b, j, fuse ? over : 0); }
                    else if (d < 4) ignite(b, j, IS_GRAIN[m] && IS_GRAIN[q] ? over : 0);
                }
                if (fuse && b.tip[i]) { startChar(b, i, T.CHAR_TICKS); if (C) feedFlame(b, i, 8); }
                if (m === MAT.FIRE) for (let d = 0; d < 4; d++) {
                    if (IS_WALL[mat[i + D[d]]] && rng() < 0.3) startChar(b, i, T.CHAR_TICKS + 5);
                }
                if ((fuse || m === MAT.FIRE) && !b.interior[i]) world.igniteNear(b.toWorldX(i % w + 0.5, ((i / w) | 0) + 0.5), b.toWorldY(i % w + 0.5, ((i / w) | 0) + 0.5), b);
            }
            if (!(s & DIAG_DONE) && a >= spread * 1.414) {
                s |= DIAG_DONE;
                if (!IS_FUSE[m]) for (let d = 4; d < 8; d++) {
                    const j = i + D[d], q = mat[j], side = d === 4 || d === 6 ? 1 : -1;
                    // Not through the seam between two wall cells that touch at a corner.
                    if (q && !st[j] && !IS_WALL[q] && !IS_FUSE[q] && !(IS_WALL[mat[i + side]] && IS_WALL[mat[j - side]])) ignite(b, j, IS_GRAIN[m] && IS_GRAIN[q] ? a - spread * 1.414 : 0);
                }
            }
            st[i] = s;
            if (a >= BURN[m] && (s & SPREAD_DONE)) { burnOut(b, i, m, world); continue; }
            act[out++] = i;
            if (((k + world.time) & 3) === 0) {
                b.glow[i] = 170 + 85 * rng(); b.version++;
                if (!C && IS_FUSE[m] && a < spread * 2 && !b.interior[i]) world.fuseSpark(b, i);
                else if (IS_STAR[m] && C && !C.sealed && rng() < 0.05) world.ooze(b, C, STAR_RGB[m]);
            }
        }
        b.nAct = out;
    }
    if (b.topoDirty) b.rebuildChambers(null);
    for (const c of b.chambers) {
        if (c.burning) c.hot = 10;
        else if (c.hot > 0 && --c.hot === 0) {
            for (const i of c.cells) if (b.flame[i]) { b.flame[i] = 0; b.glow[i] = 0; }
            b.version++;
        }
    }
}

/** Pressure, thrown stars and thrust. Returns the chamber that should burst this tick, or null. */
export function pressureTick(b, world) {
    b.thrusts.length = 0;
    let burst = null, over = 1;
    for (const c of b.chambers) {
        if (!c.gas && !c.gen && !c.starsLit) continue;
        const free = b.freeVolume(c);
        c.gas += c.gen;
        if (c.sealed) c.gas *= T.SEAL_LEAK;
        else {
            let A = 0;
            for (const o of c.openings) A += o.throat;
            c.gas /= 1 + T.VENT * A / free;
        }
        if (c.gas < 1e-4) c.gas = 0;
        const P = c.pressure = c.gas / free;
        c.rate = P > 0 ? burnRate(P) : 1;
        let limit = c.limit;
        for (const q of b.chars) if (c.hull === b.wallComp[q.at]) limit *= 0.85;
        if (P > limit * over) { over = P / limit; burst = c; }
        // Lit stars break a tight shell even when little powder helps them. With one pinhole it still counts as tight.
        let A = 0;
        for (const o of c.openings) A += o.throat;
        if (!burst && c.stars0 >= 3 && A <= 2 && A < c.radius * 0.3 && c.starsLit >= 0.55 * c.stars0
            && (c.litGrain === 0 || c.starsLit >= 0.9 * c.stars0)) burst = c;
        if (c.sealed || P < 0.004) continue;
        for (const o of c.openings) {
            const F = thrustOf(P, o.throat, o.exit);
            b.addLocalForce(-o.dx * F, -o.dy * F, o.x, o.y, world.jet);
            if (F > 0.5) world.exhaust(b, o, F, P);
        }
        if (c.lit.length && P > 0.02 && A > 2) {
            c.eject = Math.min(6, c.eject + A * T.POUR * Math.min(2.5, Math.sqrt(P * 4)));
            while (c.eject >= 1 && c.lit.length) {
                c.eject--;
                const i = c.lit.shift(), m = b.mat[i];
                if (!IS_STAR[m]) continue;
                let r = world.rng() * A, o = c.openings[0];
                for (const q of c.openings) { o = q; if ((r -= q.throat) <= 0) break; }
                clearCell(b, i); setFlame(b, i, BLAZE);
                const v = Math.min(9, 2.4 + 5 * Math.sqrt(P)) * (0.85 + 0.3 * world.rng());
                b.addLocalForce(-o.dx * v * 0.6, -o.dy * v * 0.6, o.x, o.y);
                world.throwStarFrom(b, o, m, v);
            }
        }
    }
    return burst;
}

export const isBurning = b => b.nAct > 0 || b.chars.length > 0 || b.front.length > 0 || b.chambers.some(c => c.pressure > 0.02 && !c.sealed);
