// Ready-made designs. Each fn(grid) clears the grid and draws one firework, always the same way.
// They are drawn about the seam between columns 124 and 125, so left and right match exactly.
import { MAT as M } from './constants.js';

const MID = 125;

// --- drawing helpers -------------------------------------------------------------------------
function pen(grid, cx = MID) {
    const set = (x, y, m) => grid.setMaterial(x, y, m);
    const p = {
        rect(x0, y0, x1, y1, m) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, m); return p; },
        /** Rows y0..y1, each half(y) cells wide on both sides of the centre line. */
        band(y0, y1, half, m) {
            for (let y = y0; y <= y1; y++) {
                const h = Math.round(typeof half === 'number' ? half : half(y));
                for (let x = cx - h; x < cx + h; x++) set(x, y, m);
            }
            return p;
        },
        /** The same as rect, on both sides. d0..d1 = cells away from the centre line. */
        pair(d0, y0, d1, y1, m) { return p.rect(cx + d0, y0, cx + d1, y1, m).rect(cx - 1 - d1, y0, cx - 1 - d0, y1, m); },
        disc(x, y, r, m) { return p.shape(x, y, r, (dx, dy) => Math.hypot(dx, dy) <= r, m); },
        ring(x, y, r0, r1, m) { return p.shape(x, y, r1, (dx, dy) => { const d = Math.hypot(dx, dy); return d > r0 && d <= r1; }, m); },
        /** Cells around the point (x, y) whose offset passes inside(dx, dy), y up being negative. */
        shape(x, y, r, inside, m) {
            for (let j = Math.floor(y - r); j <= y + r; j++) for (let i = Math.floor(x - r); i <= x + r; i++) if (inside(i + 0.5 - x, j + 0.5 - y)) set(i, j, m);
            return p;
        },
        /** Two cells wide, so it sits on the centre line. */
        fuse(y0, y1, m = M.FUSE) { return p.band(y0, y1, 1, m); },

        tube(y0, y1, inner, wall, m = M.CARDBOARD) { return p.band(y0, y1, inner + wall, m).band(y0, y1, inner, M.EMPTY); },
        /** Rounded nose standing on row y, tipped with clay for balance. */
        dome(y, half, height, tip = 0, m = M.CARDBOARD) {
            const w = r => half * Math.pow(Math.max(0, 1 - ((y - r + 0.5) / height) ** 2), 0.75);
            return p.band(y - height + 1, y, w, m).band(y - height + 1, y - height + tip, w, M.CLAY);
        },
        /** Swept fins from the wall at distance d, standing out by span and ending on row y. */
        fins(d, y, span, height, sweep = 3, m = M.CARDBOARD) {
            for (let k = 0; k < span; k++) p.pair(d + k, y - height + Math.round(k * height * 0.55 / span) + Math.round(k * sweep / span), d + k, y + Math.round(k * sweep / span), m);
            return p;
        },
        /** Clay nozzle: narrows to the throat, then flares. Its first row is y. */
        bell(y, outer, inner, throat, exit) {
            p.band(y, y + 3, outer, M.CLAY).band(y, y + 3, r => Math.max(throat, inner - (r - y) * 2), M.EMPTY);
            const n = 6;
            return p.band(y + 4, y + 3 + n, r => throat + 2 + (exit - throat) * (r - y - 3) / n, M.CLAY)
                .band(y + 4, y + 3 + n, r => throat + (exit - throat) * (r - y - 3) / n, M.EMPTY);
        },
        /** Grain packed against the walls around a hollow core. */
        motor(y0, y1, inner, core, m = M.CANDY) { return p.band(y0, y1, inner, m).band(y0, y1, core, M.EMPTY); },
        /** Wall across the tube with a time fuse through it. */
        bulkhead(y0, y1, half, up, down, fuse = M.DELAY_FUSE) { return p.band(y0, y1, half, M.CARDBOARD).fuse(y0 - up, y1 + down, fuse); },
    };
    return p;
}

// --- star patterns: (dx, dy) tests around the middle ---------------------------------------------
const starShape = r => (dx, dy) => {
    const a = Math.atan2(dx, -dy), k = 2 * Math.PI / 5, t = Math.abs(((a % k) + k * 1.5) % k - k / 2);
    // Edge from the tip (r, 0) to the notch (0.42 r at 36 degrees).
    const d = Math.hypot(dx, dy), nx = 0.42 * Math.cos(k / 2) * r, ny = 0.42 * Math.sin(k / 2) * r, px = d * Math.cos(t), py = d * Math.sin(t);
    return (r - nx) * py - (0 - ny) * (px - r) <= 0;
};
const heartShape = r => (dx, dy) => {
    const x = dx / r * 1.15, y = -dy / r * 1.15 + 0.12, q = x * x + y * y - 0.72;
    return q * q * q - x * x * y * y * y <= 0;
};
const smiley = r => (dx, dy) => {
    const d = Math.hypot(dx, dy) / r, x = Math.abs(dx) / r, y = dy / r;
    if (d > 1) return false;
    if (d > 0.82) return true;
    if (Math.hypot(x - 0.34, (y + 0.28) * 0.8) < 0.15) return true;
    return y > 0.12 && Math.abs(d - 0.55) < 0.1;
};
/** Equilateral triangle, point up, r from the middle to a corner. */
const triangle = r => (dx, dy) => dy <= r / 2 && Math.abs(dx) * Math.sqrt(3) <= r + dy;

// --- shared parts ------------------------------------------------------------------------------
/** Round shell with a pointed nose, its middle at row y. The wall is t thick around radius r. */
function roundShell(p, cx, y, r, t, noseH) {
    p.band(y - r - t - noseH + 2, y - r + 3, row => (row - (y - r - t - noseH)) * 0.62, M.CARDBOARD);
    p.band(y - r - t - noseH + 2, y - r - t - noseH + 9, row => (row - (y - r - t - noseH)) * 0.62, M.CLAY);
    return p.disc(cx, y, r + t, M.CARDBOARD).disc(cx, y, r, M.FILLER);
}

/** Finned motor hanging from row y. Returns the row of the lowest fuse cell. */
function booster(p, y, { delay, len, inner = 6, wall = 2, core = 2, throat = 3, exit = 7, span = 13, finH = 28, fuel = M.CANDY }) {
    const top = y + delay, end = top + len;
    p.tube(y, end - 1, inner, wall).bulkhead(y, top - 1, inner, 1, 2);
    p.motor(top, end - 1, inner, core, fuel).fuse(top, top + 1, M.DELAY_FUSE);
    p.bell(end, inner + wall, inner, throat, exit);
    p.fins(inner + wall, end + 5, span, finH, 5);
    p.fuse(end, end + 13);
    return end + 13;
}

/** Motor for a big shell: wider, so its walls are thicker too. */
const HEAVY = { inner: 8, wall: 3, core: 3, throat: 4, exit: 9, span: 14, finH: 30 };

// --- designs -------------------------------------------------------------------------------------
function starBurst(grid) {
    const p = pen(grid), y = 84, r = 19;
    roundShell(p, MID, y, r, 2, 15);
    p.shape(MID, y + 1, r, starShape(r), M.SPARKLE_GOLD).shape(MID, y + 1, r, starShape(r - 4), M.SPARKLE_RED);
    p.disc(MID, y + 1, 3.6, M.BLACK_POWDER);
    booster(p, y + r, { delay: 10, len: 36, throat: 4, exit: 9 });
    p.fuse(y + 3, y + r, M.FUSE);
}

function bottleRockets(grid) {
    const heads = [
        [heartShape(8), M.SPARKLE_RED],
        [smiley(8), M.SPARKLE_GOLD],
        [(dx, dy) => Math.hypot(dx, dy) > 4.5 && Math.hypot(dx, dy) <= 8, M.STAR_STROBE],
    ];
    const pitch = 34, y = 122;
    heads.forEach(([shape, mat], k) => {
        const cx = MID + (k - 1) * pitch, p = pen(grid, cx);
        roundShell(p, cx, y, 8, 2, 9);
        p.shape(cx, y, 8, shape, mat).disc(cx, y, 2, M.BLACK_POWDER);
        p.tube(y + 8, y + 40, 4, 2).bulkhead(y + 8, y + 15, 4, 5, 2).motor(y + 16, y + 40, 4, 1);
        p.fuse(y + 16, y + 17, M.DELAY_FUSE).fins(6, y + 42, 5, 11, 2).fuse(y + 38, y + 47);
        if (k) p.rect(cx - pitch, y + 47, cx, y + 47, M.FUSE);
    });
    pen(grid, MID - pitch).fuse(y + 47, y + 50);
}

function peony(grid) {
    const p = pen(grid), y = 82, r = 25;
    roundShell(p, MID, y, r, 3, 12);
    p.ring(MID, y, 21, 25, M.STAR_PURPLE).ring(MID, y, 14, 17, M.SPARKLE_BLUE).ring(MID, y, 8, 10.5, M.STAR_SILVER);
    p.disc(MID, y, 5, M.FLASH);
    booster(p, y + r, { ...HEAVY, delay: 9, len: 40 });
    p.fuse(y + 4, y + r, M.FUSE);
}

function willow(grid) {
    const p = pen(grid), y = 88, r = 15;
    p.tube(y - 6, y + 20, r, 2).band(y - 6, y + 18, r, M.FILLER).dome(y - 7, r + 2, 24, 5);
    // Spaced out, so every star gets room for its own trail.
    for (const [r, n] of [[6, 9], [8.5, 13], [11, 17], [13.5, 21]]) for (let k = 0; k < n; k++) {
        const a = (k + 0.5) * Math.PI / n, d = Math.floor(r * Math.sin(a)), row = Math.floor(y + 6 - r * Math.cos(a));
        p.pair(d, row, d, row, M.STAR_WILLOW);
    }
    p.disc(MID, y + 6, 4.5, M.BLACK_POWDER);
    p.band(y + 19, y + 28, row => r + 2 - (row - y - 19) * 0.7, M.CARDBOARD);
    booster(p, y + 21, { ...HEAVY, delay: 10, len: 36 });
    p.fuse(y + 9, y + 21, M.FUSE);
}

function twoStage(grid) {
    const p = pen(grid), y = 62;
    p.dome(y, 9, 18, 4).tube(y + 1, y + 20, 7, 2);
    p.band(y + 1, y + 20, 7, M.STAR_CRACKLE).pair(4, y + 1, 6, y + 20, M.SPARKLE_BLUE).disc(MID, y + 11, 3, M.BLACK_POWDER);
    // Second stage: bulkhead with its time fuse, motor, small fins.
    p.tube(y + 21, y + 59, 7, 2).bulkhead(y + 21, y + 26, 7, 8, 2).motor(y + 27, y + 55, 7, 2).fuse(y + 27, y + 28, M.DELAY_FUSE);
    p.fins(9, y + 54, 5, 12, 2);
    // Splitting charge between the stages.
    p.band(y + 56, y + 58, 7, M.CARDBOARD).band(y + 59, y + 61, 9, M.CARDBOARD).band(y + 59, y + 61, 6, M.BLACK_POWDER);
    booster(p, y + 62, { delay: 6, len: 30, inner: 7, core: 2, throat: 4, exit: 8, span: 9 });
}

/** Small shell with a time fuse that hangs out by a few cells. up = which way the fuse points. */
function roundPod(p, x, y, r, mat, up) {
    p.disc(x, y, r + 1, M.CARDBOARD).disc(x, y, r, mat).disc(x, y, 2.2, M.BLACK_POWDER);
    const from = up ? y - r - 4 : y + 2, to = up ? y - 3 : y + r + 3;
    p.rect(x - 1, from, x, to, M.DELAY_FUSE);
}

function podShell(grid) {
    const p = pen(grid), y = 86, r = 27;
    roundShell(p, MID, y, r, 2, 12);
    p.ring(MID, y, 5, 8.5, M.SPARKLE_GOLD).disc(MID, y, 5, M.BLACK_POWDER);
    for (const [sx, sy, mat] of [[-1, -1, M.SPARKLE_RED], [1, -1, M.SPARKLE_BLUE], [-1, 1, M.SPARKLE_GREEN], [1, 1, M.STAR_PURPLE]]) roundPod(p, MID + sx * 13, y + sy * 13, 6, mat, sy < 0);
    booster(p, y + r, { ...HEAVY, delay: 9, len: 38 });
    p.fuse(y + 4, y + r, M.FUSE);
}

function triforce(grid) {
    const p = pen(grid), y = 88, r = 28;
    roundShell(p, MID, y, r, 2, 12);
    p.ring(MID, y, 25, r, M.SPARKLE_GOLD);
    for (const [dx, dy, mat] of [[0, -14, M.SPARKLE_BLUE], [-12, 7, M.SPARKLE_RED], [12, 7, M.SPARKLE_GREEN]]) {
        const x = MID + dx, cy = y + dy;
        p.shape(x, cy, 12, triangle(11), M.CARDBOARD).shape(x, cy, 9, triangle(8.6), M.SPARKLE_GOLD).shape(x, cy, 9, triangle(6), mat);
        p.disc(x, cy, 1.5, M.BLACK_POWDER).rect(x - 1, cy + 1, x, cy + 8, M.DELAY_FUSE);
    }
    p.shape(MID, y, 5, (dx, dy) => triangle(5)(dx, -dy), M.FLASH);
    booster(p, y + r, { ...HEAVY, delay: 9, len: 38 });
    p.fuse(y + 3, y + r, M.FUSE);
}

function fountain(grid) {
    const p = pen(grid), base = 170;
    p.tube(120, base, 9, 4, M.CLAY).band(base - 4, base, 13, M.CLAY);
    p.band(base + 1, base + 4, row => 17 + (row - base) * 2, M.CLAY);
    const colours = [M.SPARKLE_GOLD, M.STAR_SILVER, M.SPARKLE_RED];
    p.band(128, base - 5, 9, M.CANDY);
    for (let y = 129, k = 0; y < base - 7; y += 3, k++) for (let d = k & 1; d < 9; d += 2) p.pair(d, y, d, y + 1, colours[Math.floor(k / 4) % 3]);
    // The fuse hangs over the rim, so nothing but the open top lets the fire out.
    p.fuse(117, 123).rect(MID - 15, 117, MID, 117, M.FUSE).rect(MID - 15, 118, MID - 15, 126, M.FUSE);
}

function comet(grid) {
    const p = pen(grid), y = 86, top = y + 5, end = top + 52;
    p.dome(y, 11, 26, 9).tube(y + 1, end, 8, 3).band(y + 1, top - 1, 8, M.CLAY);
    // Hollow at the bottom for a strong start, solid above for a long, slow burn.
    p.band(top, end, 8, M.CANDY).band(end - 16, end, 2, M.EMPTY);
    for (let row = top + 1; row < end - 2; row += 3) for (let d = row & 1; d < 8; d += 2) if (d > 2 || row < end - 18) p.pair(d, row, d, row + 1, d & 2 ? M.SPARKLE_GOLD : M.STAR_WILLOW);
    p.fins(11, end + 4, 10, 24, 4).fuse(end - 3, end + 8);
}

function bomb(grid) {
    const p = pen(grid);
    p.band(110, 137, 14, M.CARDBOARD).band(111, 136, 13, M.STAR_CRACKLE);
    p.disc(MID, 124, 10, M.SPARKLE_RED).disc(MID, 124, 6, M.BLACK_POWDER).fuse(128, 146);
}

function pinwheel(grid) {
    const p = pen(grid), y = 125;
    p.disc(MID, y, 20, M.CARDBOARD).disc(MID, y, 17, M.CANDY).ring(MID, y, 12, 14, M.STAR_SILVER).disc(MID, y, 9, M.EMPTY);
    // A spoke holds both halves together, and a scrap of fuse carries the fire across it.
    p.band(y - 18, y + 17, 2, M.CARDBOARD).disc(MID, y, 4, M.CARDBOARD).rect(MID - 5, y, MID + 4, y, M.FUSE);
    // Two jets on opposite sides. The one pointing down is wider, so it lifts as it turns.
    p.rect(MID + 9, y, MID + 14, y + 20, M.EMPTY).rect(MID - 14, y - 21, MID - 11, y, M.EMPTY);
    p.rect(MID + 11, y + 10, MID + 12, y + 24, M.FUSE);
}

function bareTube(grid) {
    const p = pen(grid);
    p.tube(100, 160, 6, 2).band(100, 104, 8, M.CARDBOARD).motor(138, 158, 6, 2).fuse(156, 169);
}

const design = (name, desc, draw) => ({ name, desc, fn(grid) { grid.clear(); draw(grid); } });

export const PREBUILTS = [
    design('Star Burst', 'The time fuse between motor and shell decides when it opens.', starBurst),
    design('Bottle Rockets', 'One long fuse passes three rockets, so they leave in turn.', bottleRockets),
    design('Peony', 'Stars open just as you drew them, so rings stay rings.', peony),
    design('Willow', 'Heavy golden stars that burn long and droop as they fall.', willow),
    design('Two-Stage', 'The first motor drops away, then the second takes over.', twoStage),
    design('Pod Shell', 'Small shells with their own fuses ride inside a big one.', podShell),
    design('The Triforce', 'Three pods in a triangle, thrown apart before they pop.', triforce),
    design('Fountain', 'An open top lets the stars pour out and pushes the tube down.', fountain),
    design('Comet', 'Stars mixed into the fuel leave through the nozzle on the way up.', comet),
    design('Bomb', 'Thin walls and no way out for the gas.', bomb),
    design('Pinwheel', 'Push from one side and it turns instead of climbing.', pinwheel),
    design('Bare Tube', 'Fuel in a tube, open at the bottom. The simplest thing that flies.', bareTube),
];
