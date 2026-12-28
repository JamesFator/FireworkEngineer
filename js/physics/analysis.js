import { MAT, GRAVITY } from '../constants.js';
import { MATERIALS, DENSITY, IS_WALL, IS_FUSE, IS_GRAIN, IS_STAR } from '../materials.js';
import { T, burnRate, thrustOf } from './tuning.js';

// Everything here works on a small cropped grid (mat, w, h) whose outermost cells are empty.

const isFlow = m => IS_FUSE[m] || m === MAT.FIRE;   // ignition parts never glue assemblies together
const STRENGTH = new Float32Array(IS_WALL.length);
for (const m of Object.values(MATERIALS)) STRENGTH[m.id] = m.strength || 0;

const POP = new Uint8Array(256);
for (let i = 1; i < 256; i++) POP[i] = POP[i >> 1] + (i & 1);

export const neigh8 = w => [1, -1, w, -w, w + 1, w - 1, -w + 1, -w - 1]; // first four are the 4-neighbours

export function maskOf(N, test) {
    const m = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (test(i)) m[i] = 1;
    return m;
}

/** Connected components of the cells set in mask. Returns {label Int32Array (-1 = none), n}. */
export function components(N, w, mask, conn = 8) {
    const label = new Int32Array(N).fill(-1), stack = new Int32Array(N), D = neigh8(w);
    let n = 0;
    for (let s = 0; s < N; s++) {
        if (!mask[s] || label[s] >= 0) continue;
        let sp = 0; stack[sp++] = s; label[s] = n;
        while (sp) {
            const i = stack[--sp];
            for (let d = 0; d < conn; d++) {
                const j = i + D[d];
                if (j >= 0 && j < N && mask[j] && label[j] < 0) { label[j] = n; stack[sp++] = j; }
            }
        }
        n++;
    }
    return { label, n };
}

/** 1 for every non-wall cell that is enclosed enough to hold gas. */
export function computeInterior(mat, w, h) {
    const N = w * h, hit = new Uint8Array(N), out = new Uint8Array(N);
    // Two sweeps give, for all 8 directions, whether a ray from the cell meets a wall.
    // A diagonal ray must not slip between two walls that only touch at a corner.
    const f = [-1, -w - 1, -w, -w + 1], b = [1, w + 1, w, w - 1];
    const wall = (i, j, dx, dy) => IS_WALL[mat[j]] || (IS_WALL[mat[i + dx]] && IS_WALL[mat[i + dy]]);
    const fx = [-1, -1, -w, 1], fy = [-1, -w, -w, -w], bx = [1, 1, w, -1], by = [1, w, w, w];
    for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
        let v = 0;
        for (let d = 0; d < 4; d++) { const j = i + f[d]; if (wall(i, j, fx[d], fy[d]) || (hit[j] >> d) & 1) v |= 1 << d; }
        hit[i] = v;
    }
    for (let y = h - 2; y > 0; y--) for (let x = w - 2, i = y * w + x; x > 0; x--, i--) {
        let v = hit[i];
        for (let d = 0; d < 4; d++) { const j = i + b[d]; if (wall(i, j, bx[d], by[d]) || (hit[j] >> (d + 4)) & 1) v |= 16 << d; }
        hit[i] = v;
        if (!IS_WALL[mat[i]] && POP[v] >= 5) out[i] = 1;
    }
    // Whatever outside air cannot reach is sealed, whatever its shape.
    const seen = new Uint8Array(N), stack = new Int32Array(N);
    let sp = 0; stack[sp++] = 0; seen[0] = 1;
    while (sp) {
        const i = stack[--sp], x = i % w;
        if (x > 0 && !seen[i - 1] && !IS_WALL[mat[i - 1]]) { seen[i - 1] = 1; stack[sp++] = i - 1; }
        if (x < w - 1 && !seen[i + 1] && !IS_WALL[mat[i + 1]]) { seen[i + 1] = 1; stack[sp++] = i + 1; }
        if (i >= w && !seen[i - w] && !IS_WALL[mat[i - w]]) { seen[i - w] = 1; stack[sp++] = i - w; }
        if (i < N - w && !seen[i + w] && !IS_WALL[mat[i + w]]) { seen[i + w] = 1; stack[sp++] = i + w; }
    }
    for (let i = 0; i < N; i++) if (!seen[i] && !IS_WALL[mat[i]]) out[i] = 1;
    return out;
}

export const PASS_SEAL = 1;  // fuse through a wall that leaves gas-tight slag
export const PASS_OPEN = 2;  // fuse through a wall that is blown clear
/**
 * Finds fuse cells that plug a gap in a wall and decides what each plug leaves behind.
 * A plug between two loaded spaces keeps its seal, as does the time fuse of a star shell.
 * A plug that leads outside, or into an empty nozzle bell, is blown out and becomes a throat.
 */
export function classifyPassages(mat, w, h, interior) {
    const N = w * h, pass = new Uint8Array(N), cells = [];
    const axes = [1, w, w + 1, w - 1];
    for (let i = 0; i < N; i++) {
        if (!IS_FUSE[mat[i]]) continue;
        for (const d of axes) {
            let a = i, b = i, n = 1;
            while (IS_FUSE[mat[a - d]] && n <= 5) { a -= d; n++; }
            while (IS_FUSE[mat[b + d]] && n <= 5) { b += d; n++; }
            if (n <= 5 && IS_WALL[mat[a - d]] && IS_WALL[mat[b + d]]) { pass[i] = PASS_SEAL; cells.push(i); break; }
        }
    }
    if (!cells.length) return pass;
    const reg = components(N, w, maskOf(N, i => interior[i] && !pass[i]), 4);
    const open = new Uint8Array(reg.n), energetic = new Int32Array(reg.n), stars = new Int32Array(reg.n);
    for (let i = 0; i < N; i++) {
        const r = reg.label[i];
        if (r < 0) continue;
        if (IS_STAR[mat[i]]) { stars[r]++; energetic[r]++; } else if (IS_GRAIN[mat[i]]) energetic[r]++;
        for (const d of [1, -1, w, -w]) { const j = i + d; if (!interior[j] && !IS_WALL[mat[j]]) open[r] = 1; }
    }
    const D = neigh8(w), seen = new Uint8Array(N);
    for (const s of cells) {
        if (seen[s]) continue;
        const group = [s]; seen[s] = 1;
        let toAir = false, toBell = false, starShell = false;
        for (let k = 0; k < group.length; k++) for (const d of D) {
            const j = group[k] + d;
            if (IS_WALL[mat[j]]) continue;
            if (pass[j]) { if (!seen[j]) { seen[j] = 1; group.push(j); } continue; }
            const r = reg.label[j];
            if (r < 0) toAir = true;
            else if (open[r] && !energetic[r]) toBell = true;
            else if (!open[r] && stars[r] >= 4 && stars[r] * 10 >= energetic[r]) starShell = true;
        }
        if (toBell || (toAir && !starShell)) for (const i of group) pass[i] = PASS_OPEN;
    }
    return pass;
}

/** Splits the interior into chambers and measures openings and wall strength. blocked(i): gas cannot enter cell i. */
export function findChambers(mat, w, h, interior, blocked) {
    const N = w * h;
    const gasCell = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (interior[i] && !blocked(i)) gasCell[i] = 1;
    const { label, n } = components(N, w, gasCell, 4);
    const cham = new Int16Array(N).fill(-1), chambers = [];
    if (!n) return { cham, chambers, wallComp: null };
    const size = new Int32Array(n);
    for (let i = 0; i < N; i++) if (label[i] >= 0) size[label[i]]++;
    const lists = new Array(n).fill(null), fill = new Int32Array(n);
    for (let c = 0; c < n; c++) if (size[c] >= 3) lists[c] = new Int32Array(size[c]);
    for (let i = 0; i < N; i++) { const c = label[i]; if (c >= 0 && lists[c]) lists[c][fill[c]++] = i; }
    const walls = components(N, w, maskOf(N, i => IS_WALL[mat[i]] === 1), 8);
    const box = wallBoxes(walls, w, N);
    for (const cells of lists) {
        if (!cells) continue;
        const id = chambers.length;
        for (const i of cells) cham[i] = id;
        chambers.push(measureChamber(id, cells, mat, w, h, interior, blocked, cham, walls.label, box));
    }
    return { cham, chambers, wallComp: walls.label };
}

function wallBoxes({ label, n }, w, N) {
    const b = Array.from({ length: n }, () => [1e9, 1e9, -1, -1]);
    for (let i = 0; i < N; i++) if (label[i] >= 0) {
        const q = b[label[i]], x = i % w, y = (i / w) | 0;
        if (x < q[0]) q[0] = x; if (y < q[1]) q[1] = y; if (x > q[2]) q[2] = x; if (y > q[3]) q[3] = y;
    }
    return b.map(q => (q[2] - q[0] + 1) * (q[3] - q[1] + 1));
}

function measureChamber(id, cells, mat, w, h, interior, blocked, cham, wallComp, wallArea) {
    let x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0, sx = 0, sy = 0, grainMass = 0, grain = 0, stars = 0, solid = 0;
    const D4 = [1, -1, w, -w], mouth = [], hulls = new Set();
    for (const i of cells) {
        const x = i % w, y = (i / w) | 0, m = mat[i];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        sx += x; sy += y;
        if (m) solid++;
        if (IS_GRAIN[m]) { grain++; grainMass += DENSITY[m]; } else if (IS_STAR[m]) stars++;
        let out = false;
        for (const d of D4) {
            const j = i + d;
            if (IS_WALL[mat[j]]) hulls.add(wallComp[j]);
            else if (!interior[j] && !blocked(j)) out = true;
        }
        if (out) mouth.push(i);
    }
    const V = cells.length;
    let hull = -1;
    for (const c of hulls) if (hull < 0 || wallArea[c] > wallArea[hull]) hull = c;
    // Wall thickness straight outward, islands inside the chamber excluded.
    const t = [];
    for (const i of cells) for (const d of D4) {
        let j = i + d;
        if (!IS_WALL[mat[j]] || wallComp[j] !== hull) continue;
        let s = 0, k = 0;
        while (k < T.MAX_THICK && IS_WALL[mat[j]]) { s += STRENGTH[mat[j]]; j += d; k++; }
        t.push(s);
    }
    t.sort((a, b) => a - b);
    const wall = t.length ? t[Math.floor(t.length * 0.1)] : 0;
    // The narrow way across matters most. Mean width, so a flared mouth does not count as a wide tube.
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const radius = 0.5 * Math.sqrt(V / Math.PI) + 0.25 * Math.min(bw, bh, 1.25 * V / Math.max(bw, bh));
    const limit = Math.min(T.LIMIT_CAP, T.SIGMA * wall / Math.max(1.5, radius));
    const openings = mouth.length ? findOpenings(id, mouth, mat, w, h, interior, blocked, cham, V) : [];
    return {
        id, cells, volume: V, sealed: openings.length === 0, wall, radius, limit, strength: limit / T.LIMIT_CAP,
        grainMass, starCount: stars, openings, hull, cx: sx / V + 0.5, cy: sy / V + 0.5,
        grainLeft: grain, starsLeft: stars, solid,
        gas: 0, pressure: 0, rate: 1,
    };
}

function findOpenings(id, mouth, mat, w, h, interior, blocked, cham, V) {
    const isMouth = new Set(mouth), D = neigh8(w), res = [];
    while (isMouth.size) {
        const s = isMouth.values().next().value;
        const g = [s]; isMouth.delete(s);
        for (let k = 0; k < g.length; k++) for (const d of D) if (isMouth.delete(g[k] + d)) g.push(g[k] + d);
        let sx = 0, sy = 0, dx = 0, dy = 0;
        for (const i of g) {
            sx += i % w; sy += (i / w) | 0;
            for (let d = 0; d < 4; d++) {
                const j = i + D[d];
                if (IS_WALL[mat[j]] || interior[j] || blocked(j)) continue;
                if (d === 0) dx++; else if (d === 1) dx--; else if (d === 2) dy++; else dy--;
            }
        }
        const L = Math.hypot(dx, dy);
        if (L < 0.5) continue;
        dx /= L; dy /= L;
        const x = sx / g.length + 0.5, y = sy / g.length + 0.5, t = throatOf(id, g, w, cham, V);
        // A channel aims the jet, even when it is cut through a slanted or round wall.
        let cx = 0, cy = 0;
        for (const i of t.channel) { cx += i % w + 0.5; cy += ((i / w) | 0) + 0.5; }
        cx = x - cx / t.channel.length; cy = y - cy / t.channel.length;
        const reach = Math.hypot(cx, cy);
        if (reach >= 3 && cx * dx + cy * dy > 0) { dx = cx / reach; dy = cy / reach; }
        // Pixel steps at the mouth should not tilt a nozzle that is meant to be straight.
        if (Math.abs(dx) < 0.25) { dx = 0; dy = Math.sign(dy); } else if (Math.abs(dy) < 0.25) { dy = 0; dx = Math.sign(dx); }
        let lo = 1e9, hi = -1e9;
        for (const i of g) { const p = (i % w) * -dy + ((i / w) | 0) * dx; if (p < lo) lo = p; if (p > hi) hi = p; }
        const mouth = Math.max(1, Math.min(g.length, hi - lo + 1)), throat = Math.min(mouth, t.size);
        res.push({ x, y, dx, dy, exit: Math.max(throat, Math.min(mouth, lipWidth(t, dx, dy, mat, w, cham, id) || mouth)), throat });
    }
    return res;
}

// Level sets of a flood from the opening cut the chamber; the narrowest one that still
// has most of the chamber behind it is the throat.
function throatOf(id, start, w, cham, V) {
    const seen = new Uint8Array(cham.length);
    let layer = start, total = start.length, best = start.length, at = start, channel = start;
    for (const i of start) seen[i] = 1;
    while (layer.length) {
        if (V - total < 0.35 * V) break;
        const next = [];
        for (const i of layer) for (const d of [1, -1, w, -w]) {
            const j = i + d;
            if (cham[j] === id && !seen[j]) { seen[j] = 1; next.push(j); }
        }
        if (!next.length) break;
        total += next.length;
        if (V - total >= 0.35 * V && next.length < best) { best = next.length; at = next; }
        if (next.length <= best * 1.25) channel = next;
        layer = next;
    }
    return { size: best, layer: at, channel };
}

// Follows a nozzle outward from its throat. Where the space suddenly widens the lip has been
// passed, and anything beyond, such as the gap between two fins, no longer shapes the jet.
function lipWidth({ size, layer }, dx, dy, mat, w, cham, id) {
    if (dx && dy) return 0;
    const out = dx + dy * w, side = dx ? w : 1, inside = i => cham[i] === id;
    const run = i => { let n = 1; for (let j = i + side; inside(j); j += side) n++; for (let j = i - side; inside(j); j -= side) n++; return n; };
    let i = layer.slice().sort((a, b) => (dx ? a - b : a % w - b % w || a - b))[layer.length >> 1];
    while (run(i) > size + 2 && inside(i - out)) i -= out;
    let width = run(i);
    while (inside(i + out)) {
        const n = run(i + out);
        if (n > width + 3) break;
        width = n; i += out;
    }
    return width;
}

/** Marks the ends of every fuse run. Only these can be lit by burning powder or stars. */
export function fuseTips(mat, w, h) {
    const N = w * h, tip = new Uint8Array(N), D = neigh8(w), dist = new Int32Array(N).fill(-1), seen = new Uint8Array(N);
    const bfs = (s, comp) => {
        for (const i of comp) dist[i] = -1;
        const q = [s]; dist[s] = 0;
        for (let k = 0; k < q.length; k++) for (const d of D) {
            const j = q[k] + d;
            if (IS_FUSE[mat[j]] && dist[j] < 0) { dist[j] = dist[q[k]] + 1; q.push(j); }
        }
        return q;
    };
    for (let s = 0; s < N; s++) {
        if (!IS_FUSE[mat[s]] || seen[s]) continue;
        const comp = bfs(s, []);
        const far = bfs(comp[comp.length - 1], comp);
        for (const i of far) seen[i] = 1;
        for (const i of far) {
            if (dist[i] <= 1) { tip[i] = 1; continue; }
            let top = true;
            for (let dy = -2; dy <= 2 && top; dy++) for (let dx = -2; dx <= 2; dx++) {
                const j = i + dy * w + dx;
                if (j >= 0 && j < N && IS_FUSE[mat[j]] && dist[j] > dist[i]) { top = false; break; }
            }
            if (top) tip[i] = 1;
        }
    }
    return tip;
}

export function massProps(mat, w, h) {
    let m = 0, sx = 0, sy = 0, sxx = 0;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
        const d = DENSITY[mat[i]];
        if (d) { const X = x + 0.5, Y = y + 0.5; m += d; sx += d * X; sy += d * Y; sxx += d * (X * X + Y * Y); }
    }
    if (m <= 0) return { mass: 0.1, comX: w / 2, comY: h / 2, inertia: 1 };
    const comX = sx / m, comY = sy / m;
    return { mass: m, comX, comY, inertia: Math.max(1, sxx - m * (comX * comX + comY * comY) + m / 6) };
}

function profile(widths) {
    const used = widths.map((v, i) => [v, i]).filter(p => p[0] > 0);
    if (!used.length) return { len: 1, cop: 0, median: 1, area: 1, spread: 1, start: 0.5, end: 0.5 };
    const sorted = used.map(p => p[0]).sort((a, b) => a - b), median = sorted[sorted.length >> 1];
    let sw = 0, sp = 0, spp = 0;
    for (const [v, i] of used) {
        const k = Math.min(4, Math.max(0.25, 1 + T.FIN_GAIN * (v / median - 1))), p = i + 0.5;
        sw += k; sp += k * p; spp += k * p * p;
    }
    const n = Math.max(1, Math.round(used.length * 0.12));
    const avg = a => a.reduce((s, p) => s + p[0], 0) / a.length / median;
    const blunt = r => 0.55 + 0.45 * Math.min(1.5, r);  // a tapered end slips through the air
    return { len: used.length, cop: sp / sw, median, area: sw, spread: spp - sp * sp / sw, start: blunt(avg(used.slice(0, n))), end: blunt(avg(used.slice(-n))) };
}

/** Drag numbers from the drawn silhouette. Loose fuse does not count. */
export function aeroProps(mat, w, h) {
    const l = new Int32Array(h).fill(1e9), r = new Int32Array(h).fill(-1), t = new Int32Array(w).fill(1e9), b = new Int32Array(w).fill(-1);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
        const m = mat[i];
        if (!m || isFlow(m)) continue;
        if (x < l[y]) l[y] = x; if (x > r[y]) r[y] = x;
        if (y < t[x]) t[x] = y; if (y > b[x]) b[x] = y;
    }
    const rows = profile(Array.from(l, (v, i) => r[i] - v + 1)), cols = profile(Array.from(t, (v, i) => b[i] - v + 1));
    const W = cols.len, H = rows.len;
    const slim = q => T.NORMAL_DRAG + (T.AXIAL_DRAG - T.NORMAL_DRAG) * Math.min(1, Math.max(0, (q - 0.5) / 1.5));
    return {
        width: rows.median, height: cols.median, W, H, copX: cols.cop, copY: rows.cop,
        kx: rows.area * slim(W / H), ky: cols.len * slim(H / W),
        // Second moments of the side areas: how hard the air resists turning.
        spinX: rows.spread, spinY: cols.spread,
        noseUp: rows.start, noseDown: rows.end, noseLeft: cols.start, noseRight: cols.end,
    };
}

export function cropBounds(mat, w, h, test = i => mat[i] !== 0) {
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (test(i)) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return x1 < 0 ? null : { x0, y0, x1, y1 };
}

export const MARGIN = 2;
/** Copies the cells where test(i) into their own grid with an empty border. x0,y0 = position of its cell (0,0). */
export function cutOut(mat, w, h, test, box) {
    const b = box || cropBounds(mat, w, h, test);
    if (!b) return null;
    const x0 = b.x0 - MARGIN, y0 = b.y0 - MARGIN, W = b.x1 - b.x0 + 1 + 2 * MARGIN, H = b.y1 - b.y0 + 1 + 2 * MARGIN;
    const out = new Uint8Array(W * H);
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0, i = y * w + x; x <= b.x1; x++, i++)
        if (test(i)) out[(y - y0) * W + x - x0] = mat[i];
    return { x0, y0, w: W, h: H, mat: out };
}

// Two nozzles cut a casing into pieces that no longer touch. Pieces around the same charge
// still fly as one. Neighbouring rockets each hold their own charge and stand side by side, so they stay apart.
function joinSharedChambers(mat, w, h, label, compOwner, sturdy, lead) {
    const ids = new Set(compOwner); ids.delete(-1);
    if (ids.size < 2) return;
    const inside = computeInterior(mat, w, h), N = w * h;
    const ch = components(N, w, inside, 4), load = new Int32Array(ch.n), around = Array.from({ length: ch.n }, () => new Set());
    for (let i = 0; i < N; i++) {
        const c = ch.label[i];
        if (c < 0) continue;
        if (IS_GRAIN[mat[i]] || IS_STAR[mat[i]]) load[c]++;
        for (const d of [0, 1, -1, w, -w]) if (label[i + d] >= 0) around[c].add(label[i + d]);
    }
    for (let c = 0; c < ch.n; c++) {
        if (load[c] < 4) continue;
        const own = [...new Set([...around[c]].map(l => compOwner[l]))].filter(a => a >= 0).sort((a, b) => a - b);
        const host = own.find(a => sturdy.has(a)) ?? own[0], H = lead[host];
        for (const a of own) {
            if (a === host) continue;
            const q = lead[a], dx = Math.min(q.x1, H.x1) - Math.max(q.x0, H.x0) + 1, dy = Math.min(q.y1, H.y1) - Math.max(q.y0, H.y0) + 1;
            const within = dx > 0 && dy > 0 && dx * dy >= 0.7 * (q.x1 - q.x0 + 1) * (q.y1 - q.y0 + 1);
            if (sturdy.has(a) && !within) continue;
            for (let l = 0; l < compOwner.length; l++) if (compOwner[l] === a) compOwner[l] = host;
        }
    }
}

/** Splits a design into separately flying assemblies plus leftover pad fuse. Null if the grid is empty. */
export function assemble(srcMat, srcW, srcH) {
    const clean = new Uint8Array(srcMat.length);
    for (let i = 0; i < clean.length; i++) { const m = srcMat[i]; clean[i] = m === MAT.GAS || m === MAT.LAUNCHER || m >= IS_WALL.length ? 0 : m; }
    const g = cutOut(clean, srcW, srcH, i => clean[i] !== 0);
    if (!g) return null;
    const { mat, w, h } = g, N = w * h;
    const comps = components(N, w, maskOf(N, i => mat[i] !== 0 && !isFlow(mat[i])), 8);
    const info = Array.from({ length: comps.n }, (_, id) => ({ id, n: 0, walls: 0, core: 0, x0: 1e9, y0: 1e9, x1: -1, y1: -1 }));
    for (let i = 0; i < N; i++) {
        const c = comps.label[i];
        if (c < 0) continue;
        const q = info[c], x = i % w, y = (i / w) | 0, m = mat[i];
        q.n++; if (IS_WALL[m]) q.walls++; if (m !== MAT.FILLER) q.core++;
        if (x < q.x0) q.x0 = x; if (y < q.y0) q.y0 = y; if (x > q.x1) q.x1 = x; if (y > q.y1) q.y1 = y;
    }
    const area = q => (q.x1 - q.x0 + 1) * (q.y1 - q.y0 + 1);
    const order = [...info].sort((a, b) => area(b) - area(a) || a.id - b.id);
    const owner = new Int32Array(N).fill(-1), compOwner = new Int32Array(comps.n).fill(-1);
    const sturdy = new Set();   // assemblies that hold a charge on their own
    const lead = [];            // largest component of each assembly
    let count = 0;
    for (const q of order) {
        if (compOwner[q.id] >= 0 || !q.core) continue;
        const a = count++;
        lead.push(q);
        compOwner[q.id] = a;
        if (q.walls < 4 || q.x1 - q.x0 < 2 || q.y1 - q.y0 < 1) continue;
        // Loose parts and pods lying inside this one travel with it.
        const s = cutOut(mat, w, h, i => comps.label[i] === q.id, q), inside = computeInterior(s.mat, s.w, s.h);
        const cnt = new Map();
        let load = 0;
        for (let i = 0; i < inside.length; i++) {
            if (!inside[i]) continue;
            const x = i % s.w + s.x0, y = ((i / s.w) | 0) + s.y0;
            if (x < 0 || y < 0 || x >= w || y >= h) continue;
            const j = y * w + x, c = comps.label[j];
            if (IS_GRAIN[mat[j]] || IS_STAR[mat[j]]) load++;
            if (c >= 0) cnt.set(c, (cnt.get(c) || 0) + 1); else if (mat[j]) owner[j] = a;
        }
        if (load > 3) sturdy.add(a);
        for (const [c, k] of cnt) if (compOwner[c] < 0 && k > 0.3 * info[c].n) compOwner[c] = a;
    }
    joinSharedChambers(mat, w, h, comps.label, compOwner, sturdy, lead);
    const cap = T.MAX_BODIES - 1;  // the rest are lumped so a scribble cannot make hundreds of bodies
    const live = [...new Set(compOwner)].filter(a => a >= 0).sort((a, b) => a - b), renum = new Map(live.map((a, k) => [a, k]));
    count = live.length;
    for (let i = 0; i < N; i++) {
        const l = comps.label[i], a = l >= 0 ? compOwner[l] : owner[i];
        if (l >= 0 || a >= 0) owner[i] = a < 0 ? -1 : renum.get(a) ?? -1;
        if (owner[i] >= cap) owner[i] = cap - 1;
    }
    count = Math.min(count, cap);
    const PAD = count, D = neigh8(w);
    const flow = components(N, w, maskOf(N, i => mat[i] !== 0 && owner[i] < 0), 8), touch = Array.from({ length: flow.n }, () => new Set());
    for (let i = 0; i < N; i++) if (flow.label[i] >= 0) for (const d of D) if (owner[i + d] >= 0) touch[flow.label[i]].add(owner[i + d]);
    for (let i = 0; i < N; i++) if (flow.label[i] >= 0) { const s = touch[flow.label[i]]; flow.label[i] = s.size === 1 ? [...s][0] : PAD; }
    for (let i = 0; i < N; i++) if (flow.label[i] >= 0) owner[i] = flow.label[i];
    const pieces = [];
    for (let a = 0; a <= PAD; a++) {
        const p = cutOut(mat, w, h, i => owner[i] === a);
        if (p) pieces.push({ ...p, x0: p.x0 + g.x0, y0: p.y0 + g.y0, isStatic: a === PAD });
    }
    return pieces;
}

/** Cell that the launch lights: the lowest fuse end that can be reached from outside. */
export function findFuseStart(pieces) {
    let best = null;
    pieces.forEach((p, k) => {
        const tip = p.tip || fuseTips(p.mat, p.w, p.h);
        for (let i = 0; i < tip.length; i++) if (tip[i]) {
            const x = p.x0 + i % p.w, y = p.y0 + ((i / p.w) | 0), sealed = p.sealedCell && p.sealedCell(i) ? 1 : 0;
            if (!best || sealed < best.sealed || (sealed === best.sealed && (y > best.y || (y === best.y && x < best.x)))) best = { x, y, i, piece: k, sealed };
        }
    });
    return best;
}

export function analyzeDesign(grid) {
    const W = grid.width || 250, H = grid.height || 250;
    const pieces = assemble(grid.materialId, W, H), warnings = [];
    if (!pieces) return { bodies: [], warnings, fuseStart: null };
    const bodies = [];
    let ignition = false, thrust = false, weak = false, tippy = false, skewed = false;
    for (const p of pieces) {
        for (let i = 0; i < p.mat.length; i++) if (isFlow(p.mat[i])) { ignition = true; break; }
        if (p.isStatic) continue;
        const { mat, w, h, x0, y0 } = p;
        const interior = computeInterior(mat, w, h), pass = classifyPassages(mat, w, h, interior);
        const { cham, chambers } = findChambers(mat, w, h, interior, i => IS_WALL[mat[i]] === 1 || pass[i] === PASS_SEAL);
        p.sealedCell = i => cham[i] >= 0 && chambers[cham[i]].sealed;
        const mp = massProps(mat, w, h), air = aeroProps(mat, w, h);
        const tips = fuseTips(mat, w, h);
        p.tip = tips;
        let fx = 0, fy = 0, turn = 0;
        for (const c of chambers) {
            if (c.sealed || !c.grainMass) continue;
            thrust = true;
            const { peak, steady: P } = estimateMotor(c, mat, w, cham, tips);
            if (peak > c.limit) weak = true;
            for (const o of c.openings) {
                const F = thrustOf(P, o.throat, o.exit);
                fx += F * o.dx; fy += F * o.dy; turn += F * ((o.x - mp.comX) * o.dy - (o.y - mp.comY) * o.dx);
            }
        }
        const F = Math.hypot(fx, fy);
        const ax = F > 1e-6 ? fx / F : 0, ay = F > 1e-6 ? fy / F : 1;
        const stability = ((air.copX - mp.comX) * ax + (air.copY - mp.comY) * ay) / Math.max(1, Math.abs(ay) >= Math.abs(ax) ? air.width : air.height);
        if (F > 0 && stability < -0.43) tippy = true;
        if (Math.abs(turn) > 0.08 * F * Math.min(air.W, air.H)) skewed = true;
        // Dents and the gaps beside fins look like open chambers; leave them out once there is a real one.
        const loaded = chambers.filter(c => c.sealed || c.grainMass || c.starCount), b = cropBounds(mat, w, h);
        bodies.push({
            minX: b.x0 + x0, minY: b.y0 + y0, maxX: b.x1 + x0, maxY: b.y1 + y0, mass: mp.mass,
            com: { x: mp.comX + x0, y: mp.comY + y0 }, cop: { x: air.copX + x0, y: air.copY + y0 }, stability,
            twr: F / (mp.mass * GRAVITY),
            chambers: (loaded.length ? loaded : chambers).map(c => ({
                cells: c.cells.map(i => (((i / w) | 0) + y0) * W + i % w + x0),
                volume: c.volume, sealed: c.sealed, wall: c.wall, radius: c.radius, strength: c.strength,
                grainMass: c.grainMass, starCount: c.starCount,
                openings: c.openings.map(o => ({ ...o, x: o.x + x0, y: o.y + y0 })),
            })),
        });
    }
    if (!ignition) warnings.push({ code: 'no-ignition', text: 'Nothing here can be lit. It needs a fuse.' });
    if (bodies.length && !thrust) warnings.push({ code: 'no-thrust', text: 'No charge has a way to push gas out, so it will not climb.' });
    if (weak) warnings.push({ code: 'thin-wall', text: 'These walls look too weak for that much pressure.' });
    if (skewed) warnings.push({ code: 'unstable', text: 'The push is off to one side, so it will turn as it goes.' });
    else if (tippy) warnings.push({ code: 'unstable', text: 'The weight sits behind the drag centre. It may swing around in flight.' });
    const s = findFuseStart(pieces);
    return { bodies, warnings, fuseStart: s ? { x: s.x, y: s.y } : null };
}

/**
 * Quick dry run of a motor: finds when each grain cell would light, then plays the gas through
 * the throats. Returns the highest pressure and the thrust it settles at, weighted towards
 * the main burn so that a short spike or a long fizzle does not dominate.
 */
function estimateMotor(c, mat, w, cham, tips) {
    const when = new Map(), ring = Array.from({ length: 64 }, () => []);   // half-tick buckets
    const light = (i, t) => { const q = when.get(i); if (q === undefined || t < q) { when.set(i, t); ring[t & 63].push(i); } };
    const D4 = [1, -1, w, -w], burns = i => cham[i] === c.id && (IS_GRAIN[mat[i]] || IS_STAR[mat[i]]);
    for (const i of c.cells) {
        if (!mat[i] || (IS_FUSE[mat[i]] && tips[i])) { for (const d of D4) if (burns(i + d)) light(i + d, 0); }
        else if (burns(i)) for (const d of D4) if (!mat[i + d]) light(i, 0);
    }
    const gen = [], add = (t, v) => { gen[t] = (gen[t] || 0) + v; };
    for (let t = 0, idle = 0; idle < 64; t++) {
        const now = ring[t & 63];
        idle = now.length ? 0 : idle + 1;
        for (const i of now.splice(0)) {
            if (when.get(i) !== t) continue;
            const m = MATERIALS[mat[i]], from = t >> 1, to = from + Math.max(1, m.burn);
            add(from, m.gas / m.burn); add(to, -m.gas / m.burn);
            for (const d of D4) if (burns(i + d)) light(i + d, t + Math.max(1, Math.round(m.spread * 2)));
        }
    }
    let A = 0, gas = 0, P = 0, peak = 0, tau = 0, flow = 0, k = 0, sum = 0, square = 0;
    for (const o of c.openings) A += o.throat;
    const free = Math.max(c.volume * 0.1, c.volume - 0.3 * c.solid);
    while (tau < gen.length) {
        const rate = burnRate(P);
        tau += rate;
        for (; k < tau && k < gen.length; k++) flow += gen[k] || 0;
        gas = (gas + flow * rate) / (1 + T.VENT * A / free);
        P = gas / free;
        if (P > peak) peak = P;
        const F = P * P;   // close enough for weighting
        sum += F; square += F * P;
    }
    return { peak, steady: sum ? square / sum : 0 };
}
