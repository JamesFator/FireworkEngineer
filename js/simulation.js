import { MAT, HEAT_TRANSFER_RATE, FUSE_BURN_SPEED, FUSE_PROPAGATION_DELAY, POWDER_BURN_SPEED, RIGID_BODY_GRAVITY, SPARKLE_EJECT_SPEED, RUPTURE_EJECT_SPEED } from './constants.js';
import { MATERIALS } from './materials.js';
import { RigidBodySystem } from './rigidBody.js';
import { PressureSystem } from './pressure.js';

export class Simulation {
    constructor(grid, particles) {
        this.grid = grid;
        this.particles = particles;
        this.tickCount = 0;
        this.hasRuptured = false; // Once shell ruptures, disable pressure to prevent secondary thrust

        // Track active region to avoid scanning entire 25000-tall grid
        this.activeMinY = 0;
        this.activeMaxY = grid.height - 1;
        this.scanForActiveBounds();

        // Track fractional gas production per cell
        this.gasAccumulator = new Float32Array(grid.size);

        // Reusable buffer for heat spreading (allocated on first use)
        this._tempBuffer = null;
        this._tempBufferSize = 0;

        // Rigid body and pressure systems
        this.rigidBodies = new RigidBodySystem(grid);
        this.pressure = new PressureSystem(grid, this.rigidBodies, particles);
    }

    scanForActiveBounds() {
        const grid = this.grid;
        const w = grid.width;
        const h = grid.height;

        // Scan from bottom up to find maxY, then from top down to find minY
        // This avoids scanning all 6.25M cells on a tall grid
        let maxY = 0;
        for (let y = h - 1; y >= 0; y--) {
            for (let x = 0; x < w; x++) {
                if (grid.materialId[grid.index(x, y)] !== MAT.EMPTY) {
                    maxY = y;
                    y = -1; // break outer
                    break;
                }
            }
        }

        let minY = maxY;
        for (let y = 0; y <= maxY; y++) {
            for (let x = 0; x < w; x++) {
                if (grid.materialId[grid.index(x, y)] !== MAT.EMPTY) {
                    minY = y;
                    y = maxY + 1; // break outer
                    break;
                }
            }
        }

        // Add padding for gas rising / particles falling
        this.activeMinY = Math.max(0, minY - 100);
        this.activeMaxY = Math.min(h - 1, maxY + 20);
    }

    tick() {
        this.tickCount++;

        // 1. Detect rigid body groups
        this.rigidBodies.updateRegion(this.activeMinY, this.activeMaxY);

        // 2. Compute enclosed cells for each group (with nozzle sealing)
        this.enclosedSet = new Set();
        const w = this.grid.width;
        for (const group of this.rigidBodies.groups) {
            const nozzle = this.pressure.detectNozzle(group);
            group.nozzle = nozzle;

            let virtualWalls = null;
            if (nozzle.hasNozzle) {
                virtualWalls = new Set();
                for (let x = nozzle.gapMinX; x <= nozzle.gapMaxX; x++) {
                    virtualWalls.add(nozzle.y * w + x);
                }
            }

            const enclosed = this.rigidBodies.findEnclosedCells(group, virtualWalls);
            group.enclosedCells = enclosed;
            for (const cell of enclosed) {
                this.enclosedSet.add(cell.y * w + cell.x);
                // Tag enclosed cells with group ID so sparkles know their shell center
                this.grid.groupId[this.grid.index(cell.x, cell.y)] = group.id;
            }
        }

        // 3. Fire and combustion
        const wasRuptured = this.hasRuptured;
        this.updateFire();

        // 4. Pressure and thrust (disabled after rupture to prevent secondary launch)
        if (!this.hasRuptured) {
            this.pressure.update();
        }

        // 5. Process detonations (from sparkle ignition OR pressure rupture)
        this.detonateGroups();

        // Clear gas on the tick rupture first occurs
        if (this.hasRuptured && !wasRuptured) {
            this.clearAllGas();
        }

        // 5. Apply gravity to rigid body groups
        for (const group of this.rigidBodies.groups) {
            group.forceY += group.mass * RIGID_BODY_GRAVITY; // gravity pulls down
        }

        // 6. Move rigid bodies based on accumulated forces
        this.rigidBodies.applyForces();

        // 6b. Rebuild enclosed set after rigid body movement (positions changed)
        this.enclosedSet = new Set();
        for (const group of this.rigidBodies.groups) {
            const nozzle = this.pressure.detectNozzle(group);
            let virtualWalls = null;
            if (nozzle.hasNozzle) {
                virtualWalls = new Set();
                for (let x = nozzle.gapMinX; x <= nozzle.gapMaxX; x++) {
                    virtualWalls.add(nozzle.y * w + x);
                }
            }
            const enclosed = this.rigidBodies.findEnclosedCells(group, virtualWalls);
            for (const cell of enclosed) {
                this.enclosedSet.add(cell.y * w + cell.x);
            }
        }

        // 7. Gravity for loose grid cells
        this.updateGravity();

        // 8. Update free particles (sparkles post-explosion)
        this.particles.update();

        // Expand active bounds as things move upward
        if (this.tickCount % 30 === 0) {
            this.activeMinY = Math.max(0, this.activeMinY - 10);
        }

        // Track highest active content for bounds
        for (const group of this.rigidBodies.groups) {
            for (const cell of group.cells) {
                if (cell.y < this.activeMinY) {
                    this.activeMinY = Math.max(0, cell.y - 50);
                }
            }
        }
    }

    updateFire() {
        const grid = this.grid;
        const w = grid.width;
        const minY = this.activeMinY;
        const maxY = this.activeMaxY;

        // First pass: spread heat from hot cells to neighbors
        // Use a temp buffer so heat doesn't cascade in one frame
        const regionH = maxY - minY + 1;
        const regionSize = w * regionH;

        // Reuse buffer if possible
        if (this._tempBufferSize < regionSize) {
            this._tempBuffer = new Float32Array(regionSize);
            this._tempBufferSize = regionSize;
        }
        const newTemp = this._tempBuffer;

        // Copy current temps for active region
        for (let y = minY; y <= maxY; y++) {
            for (let x = 0; x < w; x++) {
                const gi = grid.index(x, y);
                const ri = (y - minY) * w + x;
                newTemp[ri] = grid.temperature[gi];
            }
        }

        for (let y = minY; y <= maxY; y++) {
            for (let x = 0; x < w; x++) {
                const i = grid.index(x, y);
                const matId = grid.materialId[i];

                if (matId === MAT.EMPTY) continue;

                const temp = grid.temperature[i];

                // Fire cells are always hot
                if (matId === MAT.FIRE) {
                    grid.temperature[i] = MATERIALS[MAT.FIRE].temperature;
                }

                // If this cell is hot, spread heat to orthogonal neighbors
                if (temp > 0.5) {
                    const neighbors = [
                        [x - 1, y], [x + 1, y],
                        [x, y - 1], [x, y + 1],
                    ];
                    for (const [nx, ny] of neighbors) {
                        if (!grid.inBounds(nx, ny)) continue;
                        if (ny < minY || ny > maxY) continue;
                        const ni = grid.index(nx, ny);
                        const nMatId = grid.materialId[ni];
                        if (nMatId === MAT.EMPTY || nMatId === MAT.GAS || nMatId === MAT.LAUNCHER) continue;
                        // Fuse only heats from fire — prevents powder from short-circuiting fuse delay.
                        // Exception: fuse "ends" (no fuse in 3 cells below) can ignite from any hot neighbor.
                        // This lets burning powder ignite a fuse end without bypassing mid-chain timing.
                        if (nMatId === MAT.FUSE && matId !== MAT.FIRE) {
                            const bly = ny + 1;
                            if (grid.inBounds(nx - 1, bly) && grid.materialId[grid.index(nx - 1, bly)] === MAT.FUSE) continue;
                            if (grid.inBounds(nx, bly) && grid.materialId[grid.index(nx, bly)] === MAT.FUSE) continue;
                            if (grid.inBounds(nx + 1, bly) && grid.materialId[grid.index(nx + 1, bly)] === MAT.FUSE) continue;
                        }
                        // Cardboard only heats from fire — shell walls survive gas/powder heat
                        if (nMatId === MAT.CARDBOARD && matId !== MAT.FIRE) continue;

                        const ri = (ny - minY) * w + nx;
                        newTemp[ri] += temp * HEAT_TRANSFER_RATE * 0.1;
                    }
                }
            }
        }

        // Second pass: apply new temperatures and handle combustion
        for (let y = minY; y <= maxY; y++) {
            for (let x = 0; x < w; x++) {
                const i = grid.index(x, y);
                const matId = grid.materialId[i];
                if (matId === MAT.EMPTY || matId === MAT.GAS) continue;

                const ri = (y - minY) * w + x;
                grid.temperature[i] = newTemp[ri];
                const temp = grid.temperature[i];
                const mat = MATERIALS[matId];

                // Check if this cell should ignite
                if (mat.ignitionTemp && temp >= mat.ignitionTemp) {
                    grid.lifetime[i] += 1;

                    if (matId === MAT.FUSE) {
                        this.burnFuse(x, y, i);
                    } else if (matId === MAT.BLACK_POWDER) {
                        this.burnPowder(x, y, i);
                    } else if (matId === MAT.CARDBOARD) {
                        this.burnCardboard(x, y, i);
                    } else if (mat.sparkleColor) {
                        grid.temperature[i] = Math.min(temp + 0.1, 10);
                        if (grid.lifetime[i] > 5) {
                            this.explodeSparkle(x, y, i, mat);
                        }
                    }
                }
            }
        }
    }

    burnFuse(x, y, i) {
        const grid = this.grid;
        grid.temperature[i] += FUSE_BURN_SPEED;

        // Delay propagation so fuse burns slower (1 cell per DELAY ticks)
        if (grid.lifetime[i] >= FUSE_PROPAGATION_DELAY) {
            const neighbors = [[x-1, y], [x+1, y], [x, y-1], [x, y+1]];
            for (const [nx, ny] of neighbors) {
                if (!grid.inBounds(nx, ny)) continue;
                const ni = grid.index(nx, ny);
                const nMatId = grid.materialId[ni];
                if (nMatId === MAT.FUSE && grid.temperature[ni] < 1.0) {
                    grid.temperature[ni] = 1.0;
                } else if (nMatId === MAT.BLACK_POWDER && grid.temperature[ni] < 2.0) {
                    grid.temperature[ni] = 2.0;
                }
            }
        }

        if (grid.lifetime[i] > 15) {
            grid.materialId[i] = MAT.FIRE;
            grid.temperature[i] = 10;
            grid.lifetime[i] = 0;
        }
    }

    burnPowder(x, y, i) {
        const grid = this.grid;
        grid.temperature[i] += POWDER_BURN_SPEED;

        // Burning powder directly ignites adjacent powder cells
        const neighbors = [[x-1, y], [x+1, y], [x, y-1], [x, y+1]];
        for (const [nx, ny] of neighbors) {
            if (!grid.inBounds(nx, ny)) continue;
            const ni = grid.index(nx, ny);
            if (grid.materialId[ni] === MAT.BLACK_POWDER && grid.temperature[ni] < 2.0) {
                grid.temperature[ni] = 2.0;
            }
            // Burning powder directly ignites adjacent fuse ends.
            // A fuse "end" has no fuse in the 3 cells below it.
            if (grid.materialId[ni] === MAT.FUSE && grid.temperature[ni] < 1.0) {
                const bly = ny + 1;
                const hasFuseBelow =
                    (grid.inBounds(nx - 1, bly) && grid.materialId[grid.index(nx - 1, bly)] === MAT.FUSE) ||
                    (grid.inBounds(nx, bly) && grid.materialId[grid.index(nx, bly)] === MAT.FUSE) ||
                    (grid.inBounds(nx + 1, bly) && grid.materialId[grid.index(nx + 1, bly)] === MAT.FUSE);
                if (!hasFuseBelow) {
                    grid.temperature[ni] = 1.0;
                }
            }
        }

        // Each powder cell spawns ~3 extra gas cells during its burn, plus becomes gas itself
        this.gasAccumulator[i] += POWDER_BURN_SPEED * 2.5;

        if (this.gasAccumulator[i] >= 1.0) {
            this.gasAccumulator[i] -= 1.0;
            this.spawnGas(x, y);
        }

        if (grid.lifetime[i] > 8) {
            grid.materialId[i] = MAT.GAS;
            grid.temperature[i] = 5;
            grid.lifetime[i] = 0;
        }
    }

    burnCardboard(x, y, i) {
        const grid = this.grid;
        grid.temperature[i] += MATERIALS[MAT.CARDBOARD].burnRate;

        if (grid.lifetime[i] > 30) {
            // Convert to fire so it can ignite adjacent fuse/powder
            grid.materialId[i] = MAT.FIRE;
            grid.temperature[i] = 10;
            grid.lifetime[i] = 0;
        }
    }

    explodeSparkle(x, y, i, mat) {
        const grid = this.grid;

        // Convert sparkle to free particle with outward velocity
        // Find center and velocity of the enclosing group
        let cx = x, cy = y;
        let groupVelX = 0, groupVelY = 0;
        const gi = grid.groupId[i];
        if (gi !== -1) {
            for (const group of this.rigidBodies.groups) {
                if (group.id === gi) {
                    let sumX = 0, sumY = 0;
                    for (const cell of group.cells) {
                        sumX += cell.x;
                        sumY += cell.y;
                    }
                    cx = sumX / group.cells.length;
                    cy = sumY / group.cells.length;
                    groupVelX = group.velX || 0;
                    groupVelY = group.velY || 0;
                    break;
                }
            }
        }

        const dx = x - cx;
        const dy = y - cy;
        const angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 0.8;
        const speed = SPARKLE_EJECT_SPEED * (0.5 + Math.random() * 0.5);

        this.particles.add(
            x, y,
            Math.cos(angle) * speed + groupVelX,
            Math.sin(angle) * speed + groupVelY,
            mat.sparkleColor[0], mat.sparkleColor[1], mat.sparkleColor[2],
            mat.sparkleLife || 120,
            1 + Math.random() * 2
        );

        // Remove sparkle from grid
        grid.materialId[i] = MAT.EMPTY;
        grid.temperature[i] = 0;
        grid.lifetime[i] = 0;

        // Heat neighbors to trigger chain reaction
        const neighbors = [[x-1,y],[x+1,y],[x,y-1],[x,y+1]];
        for (const [nx, ny] of neighbors) {
            if (!grid.inBounds(nx, ny)) continue;
            const ni = grid.index(nx, ny);
            const nMat = grid.materialId[ni];
            // Heat sparkles and powder to trigger chain reaction
            if (MATERIALS[nMat] && MATERIALS[nMat].sparkleColor) {
                grid.temperature[ni] = Math.max(grid.temperature[ni], 3.0);
            }
            // Heat adjacent cardboard (detonation will destroy the whole shell)
            if (nMat === MAT.CARDBOARD) {
                grid.temperature[ni] = Math.max(grid.temperature[ni], 5.0);
            }
        }

        // Mark enclosing group for detonation
        if (gi !== -1) {
            for (const group of this.rigidBodies.groups) {
                if (group.id === gi && !group.detonated) {
                    group.pendingDetonation = true;
                    break;
                }
            }
        }
    }

    detonateGroups() {
        const grid = this.grid;

        for (const group of this.rigidBodies.groups) {
            if (!group.pendingDetonation || group.detonated) continue;
            group.detonated = true;

            const enclosed = group.enclosedCells || [];

            // Compute center for radial ejection (use all group cells for better center)
            let cx = 0, cy = 0, totalCells = 0;
            for (const cell of group.cells) { cx += cell.x; cy += cell.y; totalCells++; }
            for (const cell of enclosed) { cx += cell.x; cy += cell.y; totalCells++; }
            if (totalCells > 0) { cx /= totalCells; cy /= totalCells; }

            const groupVelX = group.velX || 0;
            const groupVelY = group.velY || 0;

            // Destroy ALL cardboard — eject as burning debris at same speed as sparkles
            for (const cell of group.cells) {
                const i = grid.index(cell.x, cell.y);
                if (grid.materialId[i] === MAT.CARDBOARD) {
                    grid.materialId[i] = MAT.EMPTY;
                    grid.temperature[i] = 0;
                    grid.groupId[i] = -1;

                    const dx = cell.x - cx;
                    const dy = cell.y - cy;
                    const angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 0.8;
                    const speed = RUPTURE_EJECT_SPEED * (0.5 + Math.random() * 0.5);

                    this.particles.add(
                        cell.x, cell.y,
                        Math.cos(angle) * speed + groupVelX,
                        Math.sin(angle) * speed + groupVelY,
                        255, 140, 20, // orange ember color
                        15 + Math.floor(Math.random() * 20), // burns up fast
                        0.5 + Math.random() * 1.0
                    );
                }
            }

            // Eject all enclosed sparkles at the same rupture speed
            for (const cell of enclosed) {
                const i = grid.index(cell.x, cell.y);
                const matId = grid.materialId[i];
                const mat = MATERIALS[matId];

                if (mat && mat.sparkleColor) {
                    const dx = cell.x - cx;
                    const dy = cell.y - cy;
                    const angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 1.0;
                    const speed = RUPTURE_EJECT_SPEED * (0.5 + Math.random() * 0.5);

                    this.particles.add(
                        cell.x, cell.y,
                        Math.cos(angle) * speed + groupVelX,
                        Math.sin(angle) * speed + groupVelY,
                        mat.sparkleColor[0], mat.sparkleColor[1], mat.sparkleColor[2],
                        mat.sparkleLife || 120,
                        1 + Math.random() * 2
                    );

                    grid.materialId[i] = MAT.EMPTY;
                    grid.temperature[i] = 0;
                    grid.lifetime[i] = 0;
                } else if (matId === MAT.GAS) {
                    grid.materialId[i] = MAT.EMPTY;
                    grid.temperature[i] = 0;
                    grid.lifetime[i] = 0;
                }
            }

            this.hasRuptured = true;
        }
    }

    spawnGas(x, y) {
        const grid = this.grid;
        const dirs = [[0, -1], [-1, 0], [1, 0], [0, 1]];
        for (const [dx, dy] of dirs) {
            const nx = x + dx;
            const ny = y + dy;
            if (grid.inBounds(nx, ny) && grid.isEmpty(nx, ny)) {
                grid.setMaterial(nx, ny, MAT.GAS);
                grid.temperature[grid.index(nx, ny)] = 3;
                return;
            }
        }
    }

    clearAllGas() {
        const grid = this.grid;
        const w = grid.width;
        for (let y = this.activeMinY; y <= this.activeMaxY; y++) {
            for (let x = 0; x < w; x++) {
                const gi = grid.index(x, y);
                if (grid.materialId[gi] === MAT.GAS) {
                    grid.materialId[gi] = MAT.EMPTY;
                    grid.temperature[gi] = 0;
                    grid.lifetime[gi] = 0;
                }
            }
        }
    }

    updateGravity() {
        const grid = this.grid;
        const w = grid.width;
        const minY = this.activeMinY;
        const maxY = Math.min(this.activeMaxY, grid.height - 2);

        // Gas rises — scan top-to-bottom so each gas cell moves at most once per tick
        for (let y = minY; y <= maxY; y++) {
            for (let x = 0; x < w; x++) {
                const i = grid.index(x, y);
                if (grid.materialId[i] === MAT.GAS) {
                    // Skip gas enclosed by a rigid body — pressure system handles it
                    if (this.enclosedSet && this.enclosedSet.has(y * w + x)) continue;
                    this.moveGas(x, y, i);
                }
            }
        }

        // Scan bottom-to-top for falling cells
        for (let y = maxY; y >= minY; y--) {
            for (let x = 0; x < w; x++) {
                const i = grid.index(x, y);
                const matId = grid.materialId[i];

                if (matId === MAT.EMPTY || matId === MAT.GAS) continue;

                // Cardboard doesn't fall (rigid body), fire doesn't fall, launcher is fixed, fuse stays in place
                if (matId === MAT.CARDBOARD || matId === MAT.FIRE || matId === MAT.LAUNCHER || matId === MAT.FUSE) continue;

                // Everything else falls
                this.applyGravityToCell(x, y);
            }
        }

        // Fire and gas lifetime decay
        for (let y = minY; y <= this.activeMaxY; y++) {
            for (let x = 0; x < w; x++) {
                const i = grid.index(x, y);
                const matId = grid.materialId[i];

                if (matId === MAT.FIRE) {
                    grid.lifetime[i] += 1;
                    if (grid.lifetime[i] > 30) {
                        grid.materialId[i] = MAT.EMPTY;
                        grid.temperature[i] = 0;
                        grid.lifetime[i] = 0;
                    }
                } else if (matId === MAT.GAS) {
                    // Enclosed gas doesn't dissipate — it's trapped in the chamber
                    if (this.enclosedSet && this.enclosedSet.has(y * w + x)) continue;
                    grid.lifetime[i] += 1;
                    if (grid.lifetime[i] > 40) {
                        grid.materialId[i] = MAT.EMPTY;
                        grid.temperature[i] = 0;
                        grid.lifetime[i] = 0;
                    }
                }
            }
        }
    }

    applyGravityToCell(x, y) {
        // Skip cells enclosed by a rigid body — they move with the group
        if (this.enclosedSet && this.enclosedSet.has(y * this.grid.width + x)) return;
        const grid = this.grid;

        // Try to fall straight down
        if (y + 1 < grid.height) {
            const belowId = grid.getMaterial(x, y + 1);
            if (belowId === MAT.EMPTY || belowId === MAT.GAS) {
                grid.swap(x, y, x, y + 1);
                return;
            }
        }

        // Try diagonal
        const dir = Math.random() < 0.5 ? -1 : 1;
        for (const d of [dir, -dir]) {
            const nx = x + d;
            const ny = y + 1;
            if (grid.inBounds(nx, ny)) {
                const diagId = grid.getMaterial(nx, ny);
                if (diagId === MAT.EMPTY || diagId === MAT.GAS) {
                    grid.swap(x, y, nx, ny);
                    return;
                }
            }
        }
    }

    moveGas(x, y, i) {
        const grid = this.grid;

        // Gas rises
        if (y - 1 >= 0) {
            const aboveId = grid.getMaterial(x, y - 1);
            if (aboveId === MAT.EMPTY) {
                grid.swap(x, y, x, y - 1);
                if (y - 1 < this.activeMinY) this.activeMinY = Math.max(0, y - 1);
                return;
            }
        }

        // Try diagonal up
        const dir = Math.random() < 0.5 ? -1 : 1;
        for (const d of [dir, -dir]) {
            const nx = x + d;
            const ny = y - 1;
            if (grid.inBounds(nx, ny)) {
                if (grid.getMaterial(nx, ny) === MAT.EMPTY) {
                    grid.swap(x, y, nx, ny);
                    if (ny < this.activeMinY) this.activeMinY = Math.max(0, ny);
                    return;
                }
            }
        }

        // Try sideways
        for (const d of [dir, -dir]) {
            const nx = x + d;
            if (grid.inBounds(nx, y) && grid.isEmpty(nx, y)) {
                grid.swap(x, y, nx, y);
                return;
            }
        }
    }
}
