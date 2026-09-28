import { MAT, BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT } from './constants.js';

export const PREBUILTS = [
    { name: 'Bottle Rockets', fn: loadBottleRocket },
    { name: 'Star Burst', fn: loadStarBurst },
    { name: 'Staged Shells', fn: loadStagedShells },
    { name: 'The Triforce', fn: loadTriforce },
    { name: 'Delayed Fuse', fn: loadDelayedFuse },
    { name: 'Bomb', fn: loadBomb },
    { name: 'Test Rocket', fn: loadTestRocket },
    { name: 'Side Nozzle', fn: loadSideNozzleTest },
    { name: 'Diagonal Nozzle', fn: loadDiagonalNozzleTest },
];

export function loadBottleRocket(grid) {
    // Three bottle rockets side-by-side with distinct payload patterns.
    // One shared fuse: 1-height horizontal bar under the nozzles with the
    // LOWEST point on the left so auto-ignite starts left and burns rightward
    // (sequential launches) — not a center-T simultaneous bridge.
    // Rockets packed closer so L→R motor lighting is tighter in time.
    grid.clear();

    const mid = Math.floor(BUILD_GRID_WIDTH / 2);
    const baseY = Math.floor(BUILD_GRID_HEIGHT * 0.85);
    const tubeW = 12;
    const tubeH = 40;
    const halfW = Math.floor(tubeW / 2);
    const gap = 3; // empty cells between outer walls (closer → tighter sequential fire)
    const pitch = tubeW + gap;
    const centers = [mid - pitch, mid, mid + pitch];

    function paintPayload(cx, pattern) {
        const topY = baseY - tubeH + 2;
        const botY = baseY - 12; // above burst charge
        for (let y = topY; y < botY; y++) {
            for (let x = cx - halfW + 2; x < cx + halfW - 2; x++) {
                let mat = MAT.SPARKLE_GOLD;
                const relX = x - (cx - halfW + 2);
                const relY = y - topY;
                const w = (cx + halfW - 2) - (cx - halfW + 2);
                const h = botY - topY;
                if (pattern === 'confetti') {
                    const sparkles = [MAT.SPARKLE_RED, MAT.SPARKLE_GOLD, MAT.SPARKLE_BLUE, MAT.SPARKLE_GREEN];
                    mat = sparkles[(relX * 3 + relY * 5 + cx) % sparkles.length];
                } else if (pattern === 'stripe') {
                    // Gold top band, vertical blue stripe, red flanks (image-inspired)
                    if (relY < Math.floor(h * 0.22)) {
                        mat = MAT.SPARKLE_GOLD;
                    } else if (Math.abs(x - cx) <= 1) {
                        mat = MAT.SPARKLE_BLUE;
                    } else {
                        mat = MAT.SPARKLE_RED;
                    }
                } else if (pattern === 'chevron') {
                    // Green chevron / V pointing up on blue field with gold tips
                    const midRel = (w - 1) / 2;
                    const chev = Math.abs(relX - midRel) + Math.floor(relY * 0.55);
                    if (relY < 2 || relY >= h - 2) {
                        mat = MAT.SPARKLE_GOLD;
                    } else if (chev < Math.floor(h * 0.45)) {
                        mat = MAT.SPARKLE_GREEN;
                    } else {
                        mat = MAT.SPARKLE_BLUE;
                    }
                }
                grid.setMaterial(x, y, mat);
            }
        }
    }

    function placeRocket(cx, pattern) {
        // 2-cell-thick side walls
        for (let y = baseY - tubeH; y <= baseY; y++) {
            for (let t = 0; t < 2; t++) {
                grid.setMaterial(cx - halfW + t, y, MAT.CARDBOARD);
                grid.setMaterial(cx + halfW - 1 - t, y, MAT.CARDBOARD);
            }
        }
        // Closed top (2 layers)
        for (let x = cx - halfW; x < cx + halfW; x++) {
            grid.setMaterial(x, baseY - tubeH, MAT.CARDBOARD);
            grid.setMaterial(x, baseY - tubeH - 1, MAT.CARDBOARD);
        }
        // Thrust charge
        for (let y = baseY - 8; y <= baseY; y++) {
            for (let x = cx - halfW + 2; x < cx + halfW - 2; x++) {
                grid.setMaterial(x, y, MAT.BLACK_POWDER);
            }
        }
        // Burst charge
        for (let y = baseY - 14; y < baseY - 10; y++) {
            for (let x = cx - 2; x <= cx + 2; x++) {
                grid.setMaterial(x, y, MAT.BLACK_POWDER);
            }
        }
        paintPayload(cx, pattern);
        // Internal fuse: nozzle up through thrust into burst charge
        for (let y = baseY; y >= baseY - 10; y--) {
            grid.setMaterial(cx, y, MAT.FUSE);
        }
        // External stub down to the shared 1-height bar (baseY+2)
        for (let y = baseY + 1; y <= baseY + 2; y++) {
            grid.setMaterial(cx, y, MAT.FUSE);
        }
    }

    placeRocket(centers[0], 'confetti');
    placeRocket(centers[1], 'stripe');
    placeRocket(centers[2], 'chevron');

    // Shared fuse: single-height horizontal bar. A one-pixel stub at the LEFT
    // (first) junction gives L→R burn an extra handoff cell without a double-row bar.
    const leftCx = centers[0];
    const rightCx = centers[2];
    const barY = baseY + 2;
    for (let x = leftCx; x <= rightCx; x++) {
        grid.setMaterial(x, barY, MAT.FUSE);
    }
    grid.setMaterial(leftCx, barY + 1, MAT.FUSE); // single-pixel stub at left junction
    // Left-lowest wick (autoIgnite picks this — sequential left→right, not center T)
    for (let y = baseY + 4; y <= baseY + 7; y++) {
        grid.setMaterial(leftCx, y, MAT.FUSE);
    }
}

// Point-in-polygon for a regular 5-pointed star (tip up).
// outerR / innerR in cell units; returns true if (px,py) is inside the star silhouette.
function pointInStar(px, py, cx, cy, outerR, innerR) {
    const pts = [];
    const n = 5;
    for (let i = 0; i < n * 2; i++) {
        const r = (i % 2 === 0) ? outerR : innerR;
        // Tip up: start at -PI/2
        const a = -Math.PI / 2 + (i * Math.PI) / n;
        pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    // Ray-cast winding
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i][0], yi = pts[i][1];
        const xj = pts[j][0], yj = pts[j][1];
        const intersect = ((yi > py) !== (yj > py)) &&
            (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-9) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

export function loadStarBurst(grid) {
    grid.clear();

    const cx = Math.floor(BUILD_GRID_WIDTH / 2);
    const baseY = 225;
    const wallT = 2;

    const tubeHalfW = 5;
    const tubeH = 25;
    const tubeTopY = baseY - tubeH + 1;

    const bulbR = 14;
    const overlap = 6;
    const bulbCenterY = tubeTopY - bulbR + overlap;

    const shellTopY = bulbCenterY - bulbR - wallT;
    for (let y = shellTopY; y <= baseY; y++) {
        const dy = y - bulbCenterY;
        const cir2 = bulbR * bulbR - dy * dy;
        const cor2 = (bulbR + wallT) * (bulbR + wallT) - dy * dy;
        const circInner = cir2 > 0 ? Math.sqrt(cir2) : 0;
        const circOuter = cor2 > 0 ? Math.sqrt(cor2) : 0;

        const inTube = y >= tubeTopY;
        const inner = Math.max(circInner, inTube ? tubeHalfW : 0);
        const outer = Math.max(circOuter, inTube ? tubeHalfW + wallT : 0);
        if (outer < 1) continue;

        for (let x = cx - Math.ceil(outer); x <= cx + Math.ceil(outer); x++) {
            const ddx = Math.abs(x - cx);
            if (ddx >= inner - 0.5 && ddx <= outer + 0.5) {
                if (y === baseY && Math.abs(x - cx) < 2) continue;
                grid.setMaterial(x, y, MAT.CARDBOARD);
            }
        }
    }

    // Tube thrust charge (black powder) — unchanged
    const powderTopY = baseY - 19;
    for (let y = baseY - 1; y >= powderTopY; y--) {
        for (let x = cx - tubeHalfW; x <= cx + tubeHalfW - 1; x++) {
            if (x === cx) continue;
            if (grid.isEmpty(x, y)) grid.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    const barrierDy = tubeTopY - bulbCenterY;
    const barrierCir2 = bulbR * bulbR - barrierDy * barrierDy;
    const barrierInner = barrierCir2 > 0 ? Math.ceil(Math.sqrt(barrierCir2)) : tubeHalfW;
    for (let x = cx - barrierInner; x <= cx + barrierInner; x++) {
        grid.setMaterial(x, tubeTopY, MAT.CARDBOARD);
    }

    for (let y = baseY; y >= tubeTopY + 1; y--) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }

    for (let y = tubeTopY - 1; y >= bulbCenterY; y--) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }

    // Burst charge at bulb center
    const burstR = 4;
    for (let dy = -burstR; dy <= burstR; dy++) {
        for (let dx = -burstR; dx <= burstR; dx++) {
            if (dx * dx + dy * dy <= burstR * burstR) {
                grid.setMaterial(cx + dx, bulbCenterY + dy, MAT.BLACK_POWDER);
            }
        }
    }

    // Bulb packing: filler fills the chamber; red sparkles form a 5-pointed star
    const starOuter = bulbR - 3;
    const starInner = starOuter * 0.38;
    for (let y = bulbCenterY - bulbR + 1; y < tubeTopY; y++) {
        for (let x = cx - bulbR + 1; x <= cx + bulbR - 1; x++) {
            const dx = x - cx;
            const ddy = y - bulbCenterY;
            if (dx * dx + ddy * ddy >= (bulbR - 1) * (bulbR - 1)) continue;
            if (!grid.isEmpty(x, y)) continue;
            if (pointInStar(x + 0.5, y + 0.5, cx, bulbCenterY, starOuter, starInner)) {
                grid.setMaterial(x, y, MAT.SPARKLE_RED);
            } else {
                grid.setMaterial(x, y, MAT.FILLER);
            }
        }
    }

    for (let y = baseY + 1; y <= baseY + 10; y++) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }
}

export function loadTestRocket(grid) {
    // Modest learning rocket: thick enough to hold thrust, small powder charge.
    // Old design was tiny + nearly full of powder → absurd altitude.
    grid.clear();

    const cx = Math.floor(BUILD_GRID_WIDTH / 2);
    const baseY = Math.floor(BUILD_GRID_HEIGHT * 0.85);

    const wallT = 2;
    const halfW = 5; // outer half-width → 10-wide shell
    const tubeH = 16;
    const topY = baseY - tubeH + 1;

    // 2-cell-thick side walls
    for (let y = topY; y <= baseY; y++) {
        for (let t = 0; t < wallT; t++) {
            grid.setMaterial(cx - halfW + t, y, MAT.CARDBOARD);
            grid.setMaterial(cx + halfW - 1 - t, y, MAT.CARDBOARD);
        }
    }

    // Closed top (2 layers)
    for (let x = cx - halfW; x < cx + halfW; x++) {
        for (let t = 0; t < wallT; t++) {
            grid.setMaterial(x, topY - t, MAT.CARDBOARD);
        }
    }

    // Bottom with 2-cell nozzle gap
    for (let x = cx - halfW; x < cx + halfW; x++) {
        if (x === cx - 1 || x === cx) continue;
        grid.setMaterial(x, baseY, MAT.CARDBOARD);
    }

    // Small thrust charge — two rows at the bottom (unbiased powder burn is
    // more efficient than the old L→R cascade, so keep the charge modest).
    for (let y = baseY - 2; y <= baseY - 1; y++) {
        for (let x = cx - halfW + wallT; x < cx + halfW - wallT; x++) {
            grid.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    // Fuse through nozzle into powder + short external stub
    for (let y = baseY - 2; y <= baseY + 4; y++) {
        grid.setMaterial(cx - 1, y, MAT.FUSE);
    }
}

export function loadBomb(grid) {
    grid.clear();

    const cx = Math.floor(BUILD_GRID_WIDTH / 2);
    const baseY = Math.floor(BUILD_GRID_HEIGHT * 0.85);
    const size = 20;
    const half = Math.floor(size / 2);

    // Fully sealed 1-cell-thick cardboard box (no nozzle = no thrust = bomb)
    for (let x = cx - half; x <= cx + half; x++) {
        grid.setMaterial(x, baseY - size, MAT.CARDBOARD); // top
        grid.setMaterial(x, baseY, MAT.CARDBOARD);        // bottom
    }
    for (let y = baseY - size; y <= baseY; y++) {
        grid.setMaterial(cx - half, y, MAT.CARDBOARD);     // left
        grid.setMaterial(cx + half, y, MAT.CARDBOARD);     // right
    }

    // Fill with black powder
    for (let y = baseY - size + 1; y < baseY; y++) {
        for (let x = cx - half + 1; x < cx + half; x++) {
            grid.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    // Fuse inside the sealed box (autoIgnite will find it)
    grid.setMaterial(cx, baseY - 1, MAT.FUSE);
    grid.setMaterial(cx, baseY - 2, MAT.FUSE);
}

export function loadDelayedFuse(grid) {
    grid.clear();

    const cx = Math.floor(BUILD_GRID_WIDTH / 2);
    const baseY = Math.floor(BUILD_GRID_HEIGHT * 0.85);

    const tubeW = 14;
    const tubeH = 35;
    const halfW = Math.floor(tubeW / 2);
    const wallT = 3;

    // 3-cell-thick side walls
    for (let y = baseY - tubeH; y <= baseY; y++) {
        for (let t = 0; t < wallT; t++) {
            grid.setMaterial(cx - halfW + t, y, MAT.CARDBOARD);
            grid.setMaterial(cx + halfW - 1 - t, y, MAT.CARDBOARD);
        }
    }

    // Closed top
    for (let x = cx - halfW; x < cx + halfW; x++) {
        for (let t = 0; t < wallT; t++) {
            grid.setMaterial(x, baseY - tubeH - t, MAT.CARDBOARD);
        }
    }

    // === BOTTOM: Small thrust charge (4 rows) ===
    for (let y = baseY - 4; y <= baseY; y++) {
        for (let x = cx - halfW + wallT; x < cx + halfW - wallT; x++) {
            grid.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    // External fuse + thrust fuse (through most of the powder)
    for (let y = baseY - 1; y <= baseY + 3; y++) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }
    // Thrust fuse ends at baseY-3. Powder at baseY-4 (cx) is the 1-cell gap.

    // === DELAYED FUSE: from baseY-5 up to baseY-15 ===
    // Bottom end at baseY-5 is adjacent to powder gap at baseY-4
    for (let y = baseY - 5; y >= baseY - 15; y--) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }

    // === BURST CHARGE: fuse runs directly INTO it ===
    // Burst powder from baseY-17 to baseY-14, fuse enters at baseY-15
    for (let y = baseY - 17; y <= baseY - 14; y++) {
        for (let x = cx - halfW + wallT; x < cx + halfW - wallT; x++) {
            grid.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    // Sparkles above burst charge
    const sparkles = [MAT.SPARKLE_RED, MAT.SPARKLE_GOLD, MAT.SPARKLE_BLUE, MAT.SPARKLE_GREEN];
    for (let y = baseY - tubeH + wallT; y < baseY - 17; y++) {
        for (let x = cx - halfW + wallT; x < cx + halfW - wallT; x++) {
            grid.setMaterial(x, y, sparkles[Math.floor(Math.random() * sparkles.length)]);
        }
    }
}

export function loadStagedShells(grid) {
    // ~2× round staged firework: large payload bulb over a thick booster.
    // Four sealed corner pods sit farther from center so the outer burst
    // flings them apart; wallT scales with size so mass/volume still climbs
    // then stages (not pad-bombs). Honest geometry, not engine hacks.
    grid.clear();

    const cx = Math.floor(BUILD_GRID_WIDTH / 2);
    const baseY = 225;
    const wallT = 3; // scaled with ~2× radius; thick enough to climb then stage

    // --- Geometry (circular bulb + tube), ~2× prior round design ---
    const tubeHalfW = 14;      // inner half-width (was 7)
    const tubeH = 44;          // was 22
    const tubeTopY = baseY - tubeH + 1;

    const bulbR = 36;          // was 18
    const overlap = 12;        // was 6
    const bulbCenterY = tubeTopY - bulbR + overlap;
    const shellTopY = bulbCenterY - bulbR - wallT;

    // Cardboard silhouette: circular payload merging into booster tube
    for (let y = shellTopY; y <= baseY; y++) {
        const dy = y - bulbCenterY;
        const cir2 = bulbR * bulbR - dy * dy;
        const cor2 = (bulbR + wallT) * (bulbR + wallT) - dy * dy;
        const circInner = cir2 > 0 ? Math.sqrt(cir2) : 0;
        const circOuter = cor2 > 0 ? Math.sqrt(cor2) : 0;

        const inTube = y >= tubeTopY;
        const inner = Math.max(circInner, inTube ? tubeHalfW : 0);
        const outer = Math.max(circOuter, inTube ? tubeHalfW + wallT : 0);
        if (outer < 1) continue;

        for (let x = cx - Math.ceil(outer); x <= cx + Math.ceil(outer); x++) {
            const ddx = Math.abs(x - cx);
            if (ddx >= inner - 0.5 && ddx <= outer + 0.5) {
                // Open nozzle at base (leave center clear for fuse)
                if (y === baseY && Math.abs(x - cx) < 3) continue;
                grid.setMaterial(x, y, MAT.CARDBOARD);
            }
        }
    }

    // Junction barrier: keeps payload cavity sealed from booster chamber
    // while a single fuse cell (not a wide hole) still carries ignition.
    const barrierDy = tubeTopY - bulbCenterY;
    const barrierCir2 = bulbR * bulbR - barrierDy * barrierDy;
    const barrierInner = barrierCir2 > 0 ? Math.ceil(Math.sqrt(barrierCir2)) : tubeHalfW;
    for (let x = cx - barrierInner; x <= cx + barrierInner; x++) {
        grid.setMaterial(x, tubeTopY, MAT.CARDBOARD);
    }

    // Booster powder — scale with tube; leave center column for main fuse.
    const powderTopY = baseY - 36;
    for (let y = baseY - 1; y >= powderTopY; y--) {
        for (let x = cx - tubeHalfW; x <= cx + tubeHalfW - 1; x++) {
            if (x === cx) continue;
            if (grid.isEmpty(x, y)) grid.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    // Central burst charge (~2× radius)
    const burstCX = cx;
    const burstCY = bulbCenterY;
    const burstR = 8;
    for (let dy = -burstR; dy <= burstR; dy++) {
        for (let dx = -burstR; dx <= burstR; dx++) {
            if (dx * dx + dy * dy <= burstR * burstR) {
                grid.setMaterial(burstCX + dx, burstCY + dy, MAT.BLACK_POWDER);
            }
        }
    }

    // Circular corner pods (sealed rings — do not punch walls), ~2× size
    function placePod(pcx, pcy, sparkleMat, dirX, dirY) {
        const outerR = 8;
        const innerR = 4;
        for (let dy = -outerR; dy <= outerR; dy++) {
            for (let dx = -outerR; dx <= outerR; dx++) {
                const r2 = dx * dx + dy * dy;
                if (r2 > outerR * outerR || r2 < innerR * innerR) continue;
                grid.setMaterial(pcx + dx, pcy + dy, MAT.CARDBOARD);
            }
        }
        // Larger burst pocket inside pod
        for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
                if (dx * dx + dy * dy <= 5) {
                    grid.setMaterial(pcx + dx, pcy + dy, MAT.BLACK_POWDER);
                }
            }
        }
        for (let dy = -innerR + 1; dy <= innerR - 1; dy++) {
            for (let dx = -innerR + 1; dx <= innerR - 1; dx++) {
                if (dx * dx + dy * dy >= innerR * innerR) continue;
                const x = pcx + dx, y = pcy + dy;
                if (grid.isEmpty(x, y)) grid.setMaterial(x, y, sparkleMat);
            }
        }
        // Internal fuse stub (sealed — blast lights via heat, not a wall breach)
        grid.setMaterial(pcx + dirX, pcy + dirY, MAT.FUSE);
        // Longer stubs toward center so blast heat reaches farther-spaced pods
        for (let s = 1; s <= 4; s++) {
            const fx = pcx + dirX * (outerR + s);
            const fy = pcy + dirY * (outerR + s);
            if (grid.inBounds(fx, fy) && grid.isEmpty(fx, fy)) {
                grid.setMaterial(fx, fy, MAT.FUSE);
            }
        }
    }

    // Corner pods farther out (~2.3× prior diagonal offset) — clearance:
    // tubeTopY - burstCY = bulbR - overlap (=24); need podOff + outerR + 1 < gap.
    const podOff = 14; // was 6; max ~15 with outerR=8
    const pods = [
        { x: cx - podOff, y: burstCY - podOff, mat: MAT.SPARKLE_GREEN },
        { x: cx + podOff, y: burstCY - podOff, mat: MAT.SPARKLE_BLUE },
        { x: cx - podOff, y: burstCY + podOff, mat: MAT.SPARKLE_RED },
        { x: cx + podOff, y: burstCY + podOff, mat: MAT.SPARKLE_GOLD },
    ];
    for (const pod of pods) {
        const dx = Math.sign(burstCX - pod.x) || 1;
        const dy = Math.sign(burstCY - pod.y) || 1;
        placePod(pod.x, pod.y, pod.mat, dx, dy);
    }

    // Main fuse: external wick + up booster; resume above sealed barrier into burst.
    // Do not overwrite barrier cardboard — a fuse hole vents payload gas out the
    // nozzle (even 1 cell). Ignition crosses when the plug chars (Star Burst pattern).
    for (let y = baseY + 1; y <= baseY + 10; y++) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }
    for (let y = baseY; y >= tubeTopY + 1; y--) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }
    for (let y = tubeTopY - 1; y >= burstCY; y--) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }

    // Sparkle seeds ON the burst rim (replace powder) so burning powder is
    // always an orthogonal neighbor — required for reliable outer detonation
    // once the main fuse reaches the payload. Skip center fuse cell.
    const seedColors = [MAT.SPARKLE_GOLD, MAT.SPARKLE_RED, MAT.SPARKLE_BLUE, MAT.SPARKLE_GREEN];
    const rimSeeds = [];
    for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const sx = burstCX + Math.round(Math.cos(ang) * burstR);
        const sy = burstCY + Math.round(Math.sin(ang) * burstR);
        if (sx === burstCX && sy === burstCY) continue;
        rimSeeds.push([sx, sy]);
    }
    // Extra near-axis seeds just outside rim for a denser silhouette
    for (const [dx, dy] of [[burstR + 1, 0], [-(burstR + 1), 0], [0, burstR + 1], [0, -(burstR + 1)],
                            [burstR + 1, 2], [-(burstR + 1), 2], [burstR + 1, -2], [-(burstR + 1), -2]]) {
        rimSeeds.push([burstCX + dx, burstCY + dy]);
    }
    rimSeeds.forEach(([x, y], i) => {
        if (!grid.inBounds(x, y)) return;
        if (x === burstCX && grid.getMaterial(x, y) === MAT.FUSE) return;
        const m = grid.getMaterial(x, y);
        if (m === MAT.EMPTY || m === MAT.BLACK_POWDER || m === MAT.FILLER) {
            grid.setMaterial(x, y, seedColors[i % seedColors.length]);
        }
    });

    // Filler pack remaining bulb interior
    for (let y = bulbCenterY - bulbR + 1; y < tubeTopY; y++) {
        for (let x = cx - bulbR + 1; x <= cx + bulbR - 1; x++) {
            const dx = x - cx;
            const ddy = y - bulbCenterY;
            if (dx * dx + ddy * ddy >= (bulbR - 1) * (bulbR - 1)) continue;
            if (grid.isEmpty(x, y)) grid.setMaterial(x, y, MAT.FILLER);
        }
    }
}

export function loadTriforce(grid) {
    // Circular payload on a short booster; three nested balls (top blue, BL red,
    // BR green) with inward fuse stubs around a central burst charge. Main fuse
    // climbs the booster into the burst. Junction barrier stays cardboard (fuse
    // does not pierce a vent hole) so payload gas cannot dump out the nozzle —
    // outer bursts, flings nestedArmor pods; engine delayed fuse wake → secondary pops.
    grid.clear();

    const cx = Math.floor(BUILD_GRID_WIDTH / 2);
    const baseY = 225;
    const wallT = 2;

    // Short booster under a round shell (matches reference silhouette)
    const tubeHalfW = 9;
    const tubeH = 18;
    const tubeTopY = baseY - tubeH + 1;

    const bulbR = 28;
    const overlap = 8;
    const bulbCenterY = tubeTopY - bulbR + overlap;
    const shellTopY = bulbCenterY - bulbR - wallT;

    // Cardboard silhouette: circular payload merging into short booster
    for (let y = shellTopY; y <= baseY; y++) {
        const dy = y - bulbCenterY;
        const cir2 = bulbR * bulbR - dy * dy;
        const cor2 = (bulbR + wallT) * (bulbR + wallT) - dy * dy;
        const circInner = cir2 > 0 ? Math.sqrt(cir2) : 0;
        const circOuter = cor2 > 0 ? Math.sqrt(cor2) : 0;

        const inTube = y >= tubeTopY;
        const inner = Math.max(circInner, inTube ? tubeHalfW : 0);
        const outer = Math.max(circOuter, inTube ? tubeHalfW + wallT : 0);
        if (outer < 1) continue;

        for (let x = cx - Math.ceil(outer); x <= cx + Math.ceil(outer); x++) {
            const ddx = Math.abs(x - cx);
            if (ddx >= inner - 0.5 && ddx <= outer + 0.5) {
                if (y === baseY && Math.abs(x - cx) < 2) continue; // nozzle gap
                grid.setMaterial(x, y, MAT.CARDBOARD);
            }
        }
    }

    // Junction barrier — sealed cardboard (Star Burst pattern). Fuse segments
    // stop below / resume above so ignition crosses by burning the plug rather
    // than leaving a permanent gas channel through the payload floor.
    const barrierDy = tubeTopY - bulbCenterY;
    const barrierCir2 = bulbR * bulbR - barrierDy * barrierDy;
    const barrierInner = barrierCir2 > 0 ? Math.ceil(Math.sqrt(barrierCir2)) : tubeHalfW;
    for (let x = cx - barrierInner; x <= cx + barrierInner; x++) {
        grid.setMaterial(x, tubeTopY, MAT.CARDBOARD);
    }

    // Modest booster charge (short tube — enough lift, not a pad bomb)
    const powderTopY = baseY - 12;
    for (let y = baseY - 1; y >= powderTopY; y--) {
        for (let x = cx - tubeHalfW; x <= cx + tubeHalfW - 1; x++) {
            if (x === cx) continue;
            if (grid.isEmpty(x, y)) grid.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    // Central burst charge (compact — pressure + sparkle seeds can rupture outer)
    const burstCX = cx;
    const burstCY = bulbCenterY;
    const burstR = 6;
    for (let dy = -burstR; dy <= burstR; dy++) {
        for (let dx = -burstR; dx <= burstR; dx++) {
            if (dx * dx + dy * dy <= burstR * burstR) {
                grid.setMaterial(burstCX + dx, burstCY + dy, MAT.BLACK_POWDER);
            }
        }
    }

    // Three sealed pods in a triangle: top blue, bottom-left red, bottom-right green
    function placePod(pcx, pcy, sparkleMat, dirX, dirY) {
        const outerR = 6;
        const innerR = 3;
        for (let dy = -outerR; dy <= outerR; dy++) {
            for (let dx = -outerR; dx <= outerR; dx++) {
                const r2 = dx * dx + dy * dy;
                if (r2 > outerR * outerR || r2 < innerR * innerR) continue;
                grid.setMaterial(pcx + dx, pcy + dy, MAT.CARDBOARD);
            }
        }
        // Small powder pocket inside pod
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                if (dx * dx + dy * dy <= 2) {
                    grid.setMaterial(pcx + dx, pcy + dy, MAT.BLACK_POWDER);
                }
            }
        }
        for (let dy = -innerR + 1; dy <= innerR - 1; dy++) {
            for (let dx = -innerR + 1; dx <= innerR - 1; dx++) {
                if (dx * dx + dy * dy >= innerR * innerR) continue;
                const x = pcx + dx, y = pcy + dy;
                if (grid.isEmpty(x, y)) grid.setMaterial(x, y, sparkleMat);
            }
        }
        // Inward fuse stub (sealed — outer blast heats it; not wired to main fuse)
        grid.setMaterial(pcx + dirX, pcy + dirY, MAT.FUSE);
        for (let s = 1; s <= 3; s++) {
            const fx = pcx + dirX * (outerR + s);
            const fy = pcy + dirY * (outerR + s);
            if (grid.inBounds(fx, fy) && grid.isEmpty(fx, fy)) {
                grid.setMaterial(fx, fy, MAT.FUSE);
            }
        }
    }

    // Clearance: keep pods inside bulb, clear of central burst and barrier
    const podR = 15;
    const pods = [
        { x: cx, y: burstCY - podR, mat: MAT.SPARKLE_BLUE },           // top
        { x: cx - Math.round(podR * 0.9), y: burstCY + Math.round(podR * 0.55), mat: MAT.SPARKLE_RED },
        { x: cx + Math.round(podR * 0.9), y: burstCY + Math.round(podR * 0.55), mat: MAT.SPARKLE_GREEN },
    ];
    for (const pod of pods) {
        const dx = Math.sign(burstCX - pod.x) || 0;
        const dy = Math.sign(burstCY - pod.y) || 1;
        // Prefer pure inward cardinal/diagonal toward burst center
        const dirX = dx === 0 && dy === 0 ? 0 : dx;
        const dirY = dy === 0 && dx === 0 ? 1 : dy;
        placePod(pod.x, pod.y, pod.mat, dirX || (pod.x < cx ? 1 : -1), dirY || 1);
    }

    // Main fuse: external wick + up booster to just below barrier
    for (let y = baseY + 1; y <= baseY + 8; y++) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }
    for (let y = baseY; y >= tubeTopY + 1; y--) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }
    // Payload fuse: resumes above barrier into central burst (ignition crosses
    // the cardboard plug when it chars — no open vent channel).
    for (let y = tubeTopY - 1; y >= burstCY; y--) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }

    // Sparkle seeds on burst rim so burning powder reliably flags outer detonation
    const seedColors = [MAT.SPARKLE_GOLD, MAT.SPARKLE_RED, MAT.SPARKLE_BLUE, MAT.SPARKLE_GREEN];
    for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const sx = burstCX + Math.round(Math.cos(ang) * burstR);
        const sy = burstCY + Math.round(Math.sin(ang) * burstR);
        if (sx === burstCX && sy === burstCY) continue;
        if (!grid.inBounds(sx, sy)) continue;
        const m = grid.getMaterial(sx, sy);
        if (m === MAT.EMPTY || m === MAT.BLACK_POWDER || m === MAT.FILLER) {
            grid.setMaterial(sx, sy, seedColors[a % seedColors.length]);
        }
    }

    // Light filler pack in remaining bulb (keeps pods nested, volume modest)
    for (let y = bulbCenterY - bulbR + 1; y < tubeTopY; y++) {
        for (let x = cx - bulbR + 1; x <= cx + bulbR - 1; x++) {
            const dx = x - cx;
            const ddy = y - bulbCenterY;
            if (dx * dx + ddy * ddy >= (bulbR - 1) * (bulbR - 1)) continue;
            if (grid.isEmpty(x, y)) grid.setMaterial(x, y, MAT.FILLER);
        }
    }
}

export function loadSideNozzleTest(grid) {
    // Side-nozzle engine test: 2-cell walls (holds pressure), RIGHT-face gap →
    // thrust to the left (−X). Fuse enters through the nozzle so the bottom
    // wall stays sealed (a bottom fuse hole would split the rigid body).
    grid.clear();

    const cx = Math.floor(BUILD_GRID_WIDTH / 2);
    const cy = Math.floor(BUILD_GRID_HEIGHT * 0.72);
    const left = cx - 8;
    const right = cx + 8;
    const top = cy - 7;
    const bot = cy + 7;
    const wallT = 2;

    // 2-cell-thick cardboard box
    for (let t = 0; t < wallT; t++) {
        for (let x = left; x <= right; x++) {
            grid.setMaterial(x, top + t, MAT.CARDBOARD);
            grid.setMaterial(x, bot - t, MAT.CARDBOARD);
        }
        for (let y = top; y <= bot; y++) {
            grid.setMaterial(left + t, y, MAT.CARDBOARD);
            grid.setMaterial(right - t, y, MAT.CARDBOARD);
        }
    }

    // Right-face nozzle gap through both wall layers (4 cells tall)
    const gapY0 = cy - 2;
    const gapY1 = cy + 1;
    for (let y = gapY0; y <= gapY1; y++) {
        for (let t = 0; t < wallT; t++) {
            grid.setMaterial(right - t, y, MAT.EMPTY);
        }
    }

    // Thrust powder in the chamber
    for (let y = top + wallT; y <= bot - wallT; y++) {
        for (let x = left + wallT; x <= right - wallT; x++) {
            grid.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    // Fuse in through the side nozzle + descending wick (lowest = auto-ignite)
    grid.setMaterial(right - wallT, cy, MAT.FUSE);
    grid.setMaterial(right - wallT - 1, cy, MAT.FUSE);
    for (let x = right - wallT + 1; x <= right + 4; x++) {
        grid.setMaterial(x, cy, MAT.FUSE);
    }
    for (let y = cy; y <= cy + 8; y++) {
        grid.setMaterial(right + 4, y, MAT.FUSE);
    }
}

export function loadDiagonalNozzleTest(grid) {
    // Multi-nozzle engine test: 2-cell walls, BOTTOM through-gap + RIGHT through-gap.
    // Through-cuts on adjacent faces split a hollow ring under 4-connected flood —
    // the engine must rejoin fragments, seal both throats, and apply diagonal thrust.
    grid.clear();

    const cx = Math.floor(BUILD_GRID_WIDTH / 2);
    const cy = Math.floor(BUILD_GRID_HEIGHT * 0.72);
    const left = cx - 8;
    const right = cx + 8;
    const top = cy - 8;
    const bot = cy + 8;
    const wallT = 2;

    for (let t = 0; t < wallT; t++) {
        for (let x = left; x <= right; x++) {
            grid.setMaterial(x, top + t, MAT.CARDBOARD);
            grid.setMaterial(x, bot - t, MAT.CARDBOARD);
        }
        for (let y = top; y <= bot; y++) {
            grid.setMaterial(left + t, y, MAT.CARDBOARD);
            grid.setMaterial(right - t, y, MAT.CARDBOARD);
        }
    }

    // Bottom through-nozzle (4 wide, centered)
    const bx0 = Math.floor((left + right) / 2) - 1;
    for (let x = bx0; x <= bx0 + 3; x++) {
        for (let t = 0; t < wallT; t++) grid.setMaterial(x, bot - t, MAT.EMPTY);
    }
    // Right through-nozzle (4 tall, centered)
    const ry0 = Math.floor((top + bot) / 2) - 1;
    for (let y = ry0; y <= ry0 + 3; y++) {
        for (let t = 0; t < wallT; t++) grid.setMaterial(right - t, y, MAT.EMPTY);
    }

    for (let y = top + wallT; y <= bot - wallT; y++) {
        for (let x = left + wallT; x <= right - wallT; x++) {
            if (grid.isEmpty(x, y)) grid.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    // Fuse in through bottom gap + descending wick (auto-ignite)
    const midX = Math.floor((left + right) / 2);
    grid.setMaterial(midX, bot - 1, MAT.FUSE);
    grid.setMaterial(midX, bot, MAT.FUSE);
    for (let y = bot + 1; y <= bot + 8; y++) {
        grid.setMaterial(midX, y, MAT.FUSE);
    }
}
