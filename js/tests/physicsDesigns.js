// Small designs built in code, shared by the physics tests and the flight bench.
import { MAT as M } from '../constants.js';

export function sketch() {
    const g = { width: 250, height: 250, materialId: new Uint8Array(62500) };
    g.set = (x, y, m) => { if (x >= 0 && y >= 0 && x < 250 && y < 250) g.materialId[y * 250 + x] = m; };
    g.rect = (x0, y0, x1, y1, m) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g.set(x, y, m); return g; };
    g.box = (x0, y0, x1, y1, t, m = M.CARDBOARD) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (x < x0 + t || x > x1 - t || y < y0 + t || y > y1 - t) g.set(x, y, m); return g; };
    g.disc = (cx, cy, r0, r1, m) => { for (let y = cy - r1; y <= cy + r1; y++) for (let x = cx - r1; x <= cx + r1; x++) { const d = Math.hypot(x - cx, y - cy); if (d <= r1 + 0.3 && d >= r0) g.set(x, y, m); } return g; };
    return g;
}

// Symmetric tube rocket, inner width 8 (121..128), walls t, mouth at y=200.
export function tube({ t = 2, len = 46, fuel = M.CANDY, fuelLen = 24, core = 0, gap = 0, fins = 0, nose = 0, fuse = true, shift = 0, top = 2 } = {}) {
    const g = sketch(), y1 = 200, y0 = y1 - len;
    g.rect(121 - t, y0, 128 + t, y1, M.CARDBOARD).rect(121, y0 + top, 128, y1, M.EMPTY);
    g.rect(121, y1 - 2 - fuelLen, 128, y1 - 3, fuel);
    if (core) g.rect(125 - core / 2, y1 - 1 - fuelLen, 124 + core / 2, y1 - 3, M.EMPTY);
    if (gap) { g.rect(121, y1 - 2, 128, y1, M.CLAY); g.rect(125 - gap / 2 + shift, y1 - 2, 124 + gap / 2 + shift, y1, M.EMPTY); }
    for (let k = 0; k < fins; k++) { g.rect(121 - t - k, y1 - 2 * fins + 2 * k, 121 - t, y1 + 2, M.CARDBOARD); g.rect(128 + t, y1 - 2 * fins + 2 * k, 128 + t + k, y1 + 2, M.CARDBOARD); }
    for (let k = 0; k < nose; k++) g.rect(121 - t + k, y0 - 1 - k, 128 + t - k, y0 - 1 - k, k > nose - 4 ? M.CLAY : M.CARDBOARD);
    if (fuse) g.rect(124 + (gap ? shift : 0), y1 - 3, 124 + (gap ? shift : 0), y1 + 8, M.FUSE);
    return g;
}

// Finned motor, barrier with a delay fuse, sealed star shell on top.
export function shellRocket({ delay = 9, t = 2, star = M.SPARKLE_RED, fuseMat = M.DELAY_FUSE } = {}) {
    const g = tube({ t, len: 80, fuel: M.CANDY, fuelLen: 24, core: 2, fins: 6, nose: 6 });
    const by = 200 - 28 - delay;
    g.rect(121, by - 1, 128, by, M.CARDBOARD);
    g.rect(121, by - 6, 128, by - 2, M.BLACK_POWDER);
    g.rect(121, 122, 128, by - 7, star);
    g.rect(124, by - 2, 124, 200 - 26, fuseMat);
    return g;
}

export function shellBox({ t = 1, r = 14, powder = 5, star = M.SPARKLE_GOLD, fuse = true } = {}) {
    const g = sketch(), y = 170;
    g.disc(125, y, 0, r + t, M.CARDBOARD).disc(125, y, 0, r, star).disc(125, y, 0, powder, M.BLACK_POWDER);
    if (fuse) g.rect(125, y + powder - 1, 125, y + r + t + 6, M.FUSE);
    return g;
}

export function openStars() { // a mortar: closed bottom, open top
    const g = sketch();
    g.box(115, 140, 134, 200, 2).rect(117, 140, 132, 141, M.EMPTY);
    g.rect(117, 190, 132, 198, M.BLACK_POWDER).rect(117, 170, 132, 189, M.SPARKLE_BLUE);
    g.rect(125, 197, 125, 206, M.FUSE);
    return g;
}

export function sideNozzle(both = false) { // jet to the right, optionally one down as well
    const g = sketch();
    g.box(110, 150, 139, 179, 3).rect(113, 153, 136, 176, M.CANDY).rect(118, 158, 131, 171, M.EMPTY);
    g.rect(131, 160, 139, 169, M.EMPTY);
    if (both) g.rect(120, 171, 129, 179, M.EMPTY);
    g.rect(130, 165, 146, 165, M.FUSE);
    return g;
}

export function podShell() {
    const g = sketch();
    g.disc(125, 150, 0, 32, M.CARDBOARD).disc(125, 150, 0, 30, M.EMPTY).disc(125, 150, 0, 6, M.BLACK_POWDER).disc(125, 150, 7, 12, M.SPARKLE_RED);
    for (const x of [105, 145]) {
        g.disc(x, 150, 0, 7, M.CARDBOARD).disc(x, 150, 0, 6, M.SPARKLE_BLUE).disc(x, 150, 0, 3, M.BLACK_POWDER);
        g.rect(x, 144, x, 150, M.DELAY_FUSE).rect(x, 136, x, 143, M.DELAY_FUSE);
    }
    g.rect(125, 152, 125, 190, M.FUSE);
    return g;
}

export function trio() {
    const g = sketch();
    for (const x of [100, 125, 150]) {
        const o = tube({ t: 2, len: 40, fuelLen: 18, fuse: false });
        for (let y = 150; y <= 200; y++) for (let k = -10; k <= 10; k++) { const m = o.materialId[y * 250 + 125 + k]; if (m) g.set(x + k, y, m); }
        g.rect(x, 197, x, 206, M.FUSE);
    }
    g.rect(100, 206, 150, 206, M.FUSE).rect(100, 207, 100, 212, M.FUSE);
    return g;
}

// --- things a beginner draws by hand ---
/** Box of powder with a fuse poked into it. */
export function powderBox(t = 2, fuseW = 1) {
    return sketch().box(110, 150, 139, 179, t).rect(110 + t, 160, 139 - t, 179 - t, M.BLACK_POWDER).rect(124, 172, 123 + fuseW, 192, M.FUSE);
}

/** Tube with stars sitting straight on the fuel, no wall between. */
export function noBarrier(fuel = M.BLACK_POWDER) {
    return tube({ t: 2, len: 60, fuel, fuelLen: 22 }).rect(121, 150, 128, 175, M.SPARKLE_BLUE);
}

/** A big solid shell on a small motor. */
export function topHeavy() {
    const g = tube({ t: 2, len: 30, fuelLen: 14, core: 2 });
    g.disc(125, 145, 0, 30, M.CARDBOARD).disc(125, 145, 0, 27, M.SPARKLE_GOLD).disc(125, 145, 0, 6, M.BLACK_POWDER);
    return g;
}

export const oneFin = () => tube({ len: 50, core: 2 }).rect(131, 185, 140, 200, M.CARDBOARD);

/** A shell rocket by an unsteady hand: every wall edge wanders by up to j cells. Closed, but lopsided. */
export function shaky(seed = 1, j = 1) {
    const g = sketch();
    let s = seed * 7919;
    const r = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 8) / 0x7fffff; }, wob = () => Math.round((r() * 2 - 1) * j);
    let l = 0, k = 0;
    for (let y = 122; y <= 200; y++) {
        if (y % 5 === 0) { l = wob(); k = wob(); }   // the pen drifts, it does not flicker
        const a = 118 + l, b = 131 + k, fin = y > 184 ? Math.round((y - 184) / 2) : 0;
        g.rect(a - fin + wob() * (fin ? 1 : 0), y, a + 2, y, M.CARDBOARD).rect(b - 2, y, b + fin, y, M.CARDBOARD);
        const inner = y < 128 ? M.CARDBOARD : y < 144 ? M.SPARKLE_GREEN : y < 149 ? M.BLACK_POWDER : y < 152 ? M.CARDBOARD : y < 164 ? M.EMPTY : y < 197 ? M.CANDY : M.EMPTY;
        g.rect(a + 3, y, b - 3, y, inner);
    }
    g.rect(124, 164, 125, 196, M.EMPTY).rect(124, 146, 124, 162, M.DELAY_FUSE).rect(125, 192, 126, 208, M.FUSE);
    return g;
}

export const BEGINNER = {
    powderBox: () => powderBox(), powderBoxThin: () => powderBox(1), powderBoxFat: () => powderBox(2, 3), powderBoxThick: () => powderBox(5),
    noBarrier: () => noBarrier(), noBarrierCandy: () => noBarrier(M.CANDY),
    fuseShort: () => shellRocket({ delay: 6 }), fuseLong: () => shellRocket({ delay: 20 }),
    oneFin: () => oneFin(), topHeavy: () => topHeavy(),
    thinRocket: () => shellRocket({ t: 1 }), thinPowder: () => tube({ t: 1, fuel: M.BLACK_POWDER, fuelLen: 30, core: 2, gap: 4 }),
    shaky1: () => shaky(1), shaky2: () => shaky(2), shaky3: () => shaky(3), shaky4: () => shaky(4, 2), shaky5: () => shaky(5, 2),
};

export const DESIGNS = {
    tube: () => tube(),
    coreTube: () => tube({ core: 2 }),
    powderTube: () => tube({ fuel: M.BLACK_POWDER, fuelLen: 26 }),
    powderCore3: () => tube({ fuel: M.BLACK_POWDER, fuelLen: 26, core: 2, t: 3 }),
    nozzle: () => tube({ gap: 4 }),
    fins: () => tube({ fins: 6, nose: 6 }),
    finsCore: () => tube({ fins: 6, nose: 6, core: 2 }),
    offcentre: () => tube({ gap: 2, shift: 3 }),
    shellRocket: () => shellRocket(),
    shellFuse: () => shellRocket({ fuseMat: M.FUSE, delay: 20 }),
    shell1: () => shellBox({ t: 1 }),
    shell3: () => shellBox({ t: 3 }),
    mortar: () => openStars(),
    side: () => sideNozzle(false),
    diagonal: () => sideNozzle(true),
    pods: () => podShell(),
    trio: () => trio(),
};
