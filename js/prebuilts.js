import { MAT, BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT } from './constants.js';

export const PREBUILTS = [
    { name: 'Bottle Rocket', fn: loadBottleRocket },
    { name: 'Star Burst', fn: loadStarBurst },
    { name: 'Delayed Fuse', fn: loadDelayedFuse },
    { name: 'Bomb', fn: loadBomb },
    { name: 'Test Rocket', fn: loadTestRocket },
];

export function loadBottleRocket(grid) {
    grid.clear();

    const cx = Math.floor(BUILD_GRID_WIDTH / 2);
    const baseY = Math.floor(BUILD_GRID_HEIGHT * 0.85);

    const tubeW = 12;
    const tubeH = 40;
    const halfW = Math.floor(tubeW / 2);

    // 2-cell-thick walls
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

    // Bottom powder (thrust charge)
    for (let y = baseY - 8; y <= baseY; y++) {
        for (let x = cx - halfW + 2; x < cx + halfW - 2; x++) {
            grid.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    // Sparkles in upper section
    const sparkles = [MAT.SPARKLE_RED, MAT.SPARKLE_GOLD, MAT.SPARKLE_BLUE, MAT.SPARKLE_GREEN];
    for (let y = baseY - tubeH + 2; y < baseY - 12; y++) {
        for (let x = cx - halfW + 2; x < cx + halfW - 2; x++) {
            const color = sparkles[Math.floor(Math.random() * sparkles.length)];
            grid.setMaterial(x, y, color);
        }
    }

    // Burst charge (upper powder section)
    for (let y = baseY - 14; y < baseY - 10; y++) {
        for (let x = cx - 2; x <= cx + 2; x++) {
            grid.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    // Fuse: runs from below the shell, up through the center to the burst charge
    // External fuse below nozzle
    for (let y = baseY + 1; y <= baseY + 5; y++) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }
    // Internal fuse up the center — connects thrust powder to burst charge
    for (let y = baseY; y >= baseY - 10; y--) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }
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

    const powderTopY = baseY - 18;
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

    const burstR = 4;
    for (let dy = -burstR; dy <= burstR; dy++) {
        for (let dx = -burstR; dx <= burstR; dx++) {
            if (dx * dx + dy * dy <= burstR * burstR) {
                grid.setMaterial(cx + dx, bulbCenterY + dy, MAT.BLACK_POWDER);
            }
        }
    }

    const sparkles = [MAT.SPARKLE_RED, MAT.SPARKLE_GOLD, MAT.SPARKLE_BLUE, MAT.SPARKLE_GREEN];
    for (let y = bulbCenterY - bulbR + 1; y < tubeTopY; y++) {
        for (let x = cx - bulbR + 1; x <= cx + bulbR - 1; x++) {
            const dx = x - cx;
            const ddy = y - bulbCenterY;
            if (dx * dx + ddy * ddy < (bulbR - 1) * (bulbR - 1) && grid.isEmpty(x, y)) {
                grid.setMaterial(x, y, sparkles[Math.floor(Math.random() * sparkles.length)]);
            }
        }
    }

    for (let y = baseY + 1; y <= baseY + 10; y++) {
        grid.setMaterial(cx, y, MAT.FUSE);
    }
}

export function loadTestRocket(grid) {
    grid.clear();

    const cx = Math.floor(BUILD_GRID_WIDTH / 2);
    const baseY = Math.floor(BUILD_GRID_HEIGHT * 0.85);

    const shellW = 6;
    const shellH = 10;
    const shellX = cx - Math.floor(shellW / 2);
    const shellTopY = baseY - shellH + 1;
    const shellBottomY = baseY;

    for (let x = shellX; x < shellX + shellW; x++) {
        grid.setMaterial(x, shellTopY, MAT.CARDBOARD);
    }
    for (let y = shellTopY; y <= shellBottomY; y++) {
        grid.setMaterial(shellX, y, MAT.CARDBOARD);
        grid.setMaterial(shellX + shellW - 1, y, MAT.CARDBOARD);
    }
    const nozzleMinX = shellX + 2;
    const nozzleMaxX = shellX + 3;
    for (let x = shellX; x < shellX + shellW; x++) {
        if (x >= nozzleMinX && x <= nozzleMaxX) continue;
        grid.setMaterial(x, shellBottomY, MAT.CARDBOARD);
    }

    for (let y = shellTopY + 1; y <= shellBottomY - 2; y++) {
        for (let x = shellX + 1; x < shellX + shellW - 1; x++) {
            grid.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    grid.setMaterial(shellX + 2, shellBottomY - 1, MAT.FUSE);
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
