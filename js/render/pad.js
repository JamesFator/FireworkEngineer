// Launch stand as a flat list of rects: x0,y0,x1,y1 (scene px), r,g,b, emissive.
const STEEL = [0.30, 0.32, 0.42], DARK = [0.17, 0.18, 0.26], WOOD = [0.36, 0.25, 0.19];
const YELLOW = [0.92, 0.70, 0.16], BLACK = [0.12, 0.11, 0.15];

export function buildPad(launch, v, time) {
    const out = [];
    if (!launch || !launch.items) return out;
    const X = wx => Math.round(v.ox + wx / v.upp), Y = wy => Math.round(v.oy + wy / v.upp);
    const px = (world, min) => Math.max(min, Math.round(world / v.upp));
    const rect = (x0, y0, x1, y1, c, glow = 0) => { if (x1 > x0 && y1 > y0) out.push(x0, y0, x1, y1, c[0], c[1], c[2], glow); };

    const ground = Y(0), top = Math.min(Y(launch.standY ?? -8), ground - 2);
    const deck = px(2, 2), leg = px(1.4, 1), railH = launch.railHeight ?? 40;
    launch.items.forEach((it, i) => {
        const x0 = Math.min(X(it.x - it.w / 2 - 5), X(it.x) - 3), x1 = Math.max(X(it.x + it.w / 2 + 6), X(it.x) + 4);
        const w = x1 - x0, h = ground - top;
        // legs with a cross brace drawn as pixel steps
        rect(x0 + 1, top, x0 + 1 + leg, ground, STEEL);
        rect(x1 - 1 - leg, top, x1 - 1, ground, STEEL);
        if (h > deck + 5 && w > 10) {
            const n = Math.floor((w - 2) / 2);
            for (let k = 0; k < n; k++) {
                const y = top + deck + 1 + Math.round(((h - deck - 3) * k) / n);
                rect(x0 + 1 + k * 2, y, x0 + 3 + k * 2, y + 1, DARK);
                rect(x1 - 3 - k * 2, y, x1 - 1 - k * 2, y + 1, DARK);
            }
        }
        rect(x0 - 1, ground - 1, x0 + leg + 3, ground + 1, DARK);
        rect(x1 - leg - 3, ground - 1, x1 + 1, ground + 1, DARK);
        // deck, with a diagonal hazard stripe
        rect(x0, top, x1, top + deck, WOOD);
        const band = Math.max(1, deck - 1), step = Math.max(2, deck);
        for (let r = 0; r < band; r++) {
            for (let x = x0 - step * 2 - r; x < x1; x += step * 2) {
                rect(Math.max(x0, x), top + 1 + r, Math.min(x1, x + step), top + 2 + r, YELLOW);
                rect(Math.max(x0, x + step), top + 1 + r, Math.min(x1, x + step * 2), top + 2 + r, BLACK);
            }
        }
        // guide rail with standoffs
        const rx = X(it.x + it.w / 2 + 2.5), rw = px(3, 1), ry = Y((launch.standY ?? -8) - railH);
        if (rw < 4) rect(rx, ry, rx + rw, top, STEEL);
        else {                                   // lattice mast
            for (let y = ry + 1, k = 0; y < top; y++, k++) {
                const z = k % ((rw - 2) * 2), at = z < rw - 2 ? z : (rw - 2) * 2 - 1 - z;
                rect(rx + 1 + at, y, rx + 2 + at, y + 1, DARK);
            }
            rect(rx, ry, rx + 1, top, STEEL);
            rect(rx + rw - 1, ry, rx + rw, top, STEEL);
        }
        rect(rx - 1, ry, rx + rw + 1, ry + 1, STEEL);
        const on = (time * 0.8 + i * 0.37) % 1 < 0.5;
        rect(rx, ry - 2, rx + rw, ry, on ? [1, 0.18, 0.12] : [0.35, 0.08, 0.09], on ? 1 : 0);
    });
    return out;
}
