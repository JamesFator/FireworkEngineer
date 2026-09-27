import { MAT, HEAT_TRANSFER_RATE, FUSE_BURN_SPEED, FUSE_PROPAGATION_DELAY, POWDER_BURN_SPEED, RIGID_BODY_GRAVITY, SOFT_IMPULSE, PRESSURE_IMPULSE_SCALE, MAX_EJECT_IMPULSE, DEBRIS_IMPULSE_FACTOR, DEBRIS_GRAVITY, DEBRIS_DRAG_X, DEBRIS_DRAG_Y, DEBRIS_LIFETIME_MIN, DEBRIS_LIFETIME_MAX, CARDBOARD_IMPULSE_FALLOFF, DISINTEGRATE_IMPULSE, TEAR_IMPULSE, PARTICLE_SPARKLE, PARTICLE_DEBRIS } from './constants.js';
import { MATERIALS } from './materials.js';
import { RigidBodySystem } from './rigidBody.js';
import { PressureSystem } from './pressure.js';

export class Simulation {
    constructor(grid, particles) {
        this.grid = grid;
        this.particles = particles;
        this.tickCount = 0;
        this.hasRuptured = false; // Once shell ruptures, disable pressure to prevent secondary thrust
        this.burstJustHappened = false;
        this.burstCenterX = 0;
        this.burstCenterY = 0;
        this.disintegratedCount = 0; // cardboard cells removed with no debris visual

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
        this.burstJustHappened = false;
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
                    } else if (matId === MAT.FILLER) {
                        this.burnFiller(x, y, i);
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

    // Filler vanishes immediately when ignited — no gas, no particles.
    // Flash-burns the whole connected filler blob so packing clears in one wave
    // (avoids same-tick heat-buffer overwriting a cell-by-cell cascade).
    // Does not ignite sparkles; burst charge / detonation handles those.
    burnFiller(x, y, i) {
        const grid = this.grid;
        const stack = [[x, y]];
        while (stack.length > 0) {
            const [cx, cy] = stack.pop();
            if (!grid.inBounds(cx, cy)) continue;
            const ci = grid.index(cx, cy);
            if (grid.materialId[ci] !== MAT.FILLER) continue;

            grid.materialId[ci] = MAT.EMPTY;
            grid.temperature[ci] = 0;
            grid.lifetime[ci] = 0;

            stack.push([cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]);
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

        // Soft ignition: mild outward push + shell velocity (not a fixed radial eject)
        const dx = x - cx;
        const dy = y - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const dirX = dx / dist;
        const dirY = dy / dist;
        const jitter = (Math.random() - 0.5) * 0.5;
        const jx = -dirY * jitter;
        const jy = dirX * jitter;
        const impulse = SOFT_IMPULSE * (0.55 + Math.random() * 0.55);

        this.particles.add(
            x, y,
            (dirX + jx) * impulse + groupVelX,
            (dirY + jy) * impulse + groupVelY,
            mat.sparkleColor[0], mat.sparkleColor[1], mat.sparkleColor[2],
            (mat.sparkleLife || 120) * 1.15,
            2.2 + Math.random() * 2.8,
            true,
            { kind: PARTICLE_SPARKLE }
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

    // Impulse magnitude from overpressure (hard) vs soft sparkle-chain ignition
    _burstImpulse(group, enclosed) {
        const grid = this.grid;
        let pressure = group.rupturePressure || 0;
        if (pressure <= 0 && enclosed && enclosed.length > 0) {
            let gas = 0;
            for (const cell of enclosed) {
                if (grid.getMaterial(cell.x, cell.y) === MAT.GAS) gas++;
            }
            pressure = gas / Math.max(1, enclosed.length);
        }
        const impulse = SOFT_IMPULSE + pressure * PRESSURE_IMPULSE_SCALE;
        return Math.min(MAX_EJECT_IMPULSE, Math.max(SOFT_IMPULSE * 0.7, impulse));
    }

    // Push vector: outward from burst center + tangential jitter, scaled by impulse
    _pushVelocity(dx, dy, impulse, groupVelX, groupVelY, spread = 0.55) {
        const dist = Math.hypot(dx, dy) || 1;
        let dirX = dx / dist;
        let dirY = dy / dist;
        // Tangential jitter so chunks don't fly in perfect rings
        const j = (Math.random() - 0.5) * spread;
        const jx = -dirY * j;
        const jy = dirX * j;
        dirX += jx;
        dirY += jy;
        const mag = impulse * (0.65 + Math.random() * 0.7);
        return {
            vx: dirX * mag + groupVelX,
            vy: dirY * mag + groupVelY,
        };
    }

    detonateGroups() {
        const grid = this.grid;

        for (const group of this.rigidBodies.groups) {
            if (!group.pendingDetonation || group.detonated) continue;
            group.detonated = true;

            const enclosed = group.enclosedCells || [];

            // Compute center for outward push (use all group cells for better center)
            let cx = 0, cy = 0, totalCells = 0;
            for (const cell of group.cells) { cx += cell.x; cy += cell.y; totalCells++; }
            for (const cell of enclosed) { cx += cell.x; cy += cell.y; totalCells++; }
            if (totalCells > 0) { cx /= totalCells; cy /= totalCells; }

            const groupVelX = group.velX || 0;
            const groupVelY = group.velY || 0;
            const impulse = this._burstImpulse(group, enclosed);
            const debrisImpulse = impulse * DEBRIS_IMPULSE_FACTOR;

            // Cardboard response by local impulse (distance falloff from blast center):
            // high → disintegrate (remove, no particle); mid/low → tear into debris (far = weaker push)
            for (const cell of group.cells) {
                const i = grid.index(cell.x, cell.y);
                if (grid.materialId[i] !== MAT.CARDBOARD) continue;

                const dx = cell.x - cx;
                const dy = cell.y - cy;
                const dist = Math.hypot(dx, dy);
                const falloff = 1 / (1 + (dist / CARDBOARD_IMPULSE_FALLOFF) ** 2);
                const localImpulse = debrisImpulse * falloff;

                if (localImpulse >= DISINTEGRATE_IMPULSE) {
                    // Near blast: vaporize — no debris visual
                    grid.materialId[i] = MAT.EMPTY;
                    grid.temperature[i] = 0;
                    grid.groupId[i] = -1;
                    this.disintegratedCount++;
                    continue;
                }

                // Mid/low impulse: tear into debris (far/low gets weak push; always remove cell)
                grid.materialId[i] = MAT.EMPTY;
                grid.temperature[i] = 0;
                grid.groupId[i] = -1;

                const ejectImpulse = Math.max(localImpulse, TEAR_IMPULSE * 0.5);
                const { vx, vy } = this._pushVelocity(dx, dy, ejectImpulse, groupVelX, groupVelY, 0.7);

                // Cardboard brown with slight char variation — chunky pixel debris
                const shade = 0.75 + Math.random() * 0.35;
                const br = Math.floor(139 * shade);
                const bg = Math.floor(105 * shade);
                const bb = Math.floor(20 * shade);
                const lit = Math.random() < 0.28;
                const life = DEBRIS_LIFETIME_MIN + Math.floor(Math.random() * (DEBRIS_LIFETIME_MAX - DEBRIS_LIFETIME_MIN));

                this.particles.add(
                    cell.x, cell.y,
                    vx, vy,
                    lit ? Math.min(255, br + 80) : br,
                    lit ? Math.min(255, bg + 30) : bg,
                    lit ? Math.min(255, bb + 10) : bb,
                    life,
                    2.4 + Math.random() * 2.8,
                    false,
                    {
                        kind: PARTICLE_DEBRIS,
                        gravity: DEBRIS_GRAVITY,
                        dragX: DEBRIS_DRAG_X,
                        dragY: DEBRIS_DRAG_Y,
                    }
                );

                // Extra shard when local impulse is still fairly strong
                if (localImpulse > TEAR_IMPULSE * 2 && Math.random() < 0.45) {
                    const { vx: vx2, vy: vy2 } = this._pushVelocity(
                        dx + (Math.random() - 0.5),
                        dy + (Math.random() - 0.5),
                        localImpulse * 0.7,
                        groupVelX, groupVelY, 0.9
                    );
                    this.particles.add(
                        cell.x + (Math.random() - 0.5) * 0.8,
                        cell.y + (Math.random() - 0.5) * 0.8,
                        vx2, vy2,
                        Math.floor(br * 0.9), Math.floor(bg * 0.9), Math.floor(bb * 0.9),
                        life * 0.85,
                        1.4 + Math.random() * 1.6,
                        false,
                        {
                            kind: PARTICLE_DEBRIS,
                            gravity: DEBRIS_GRAVITY,
                            dragX: DEBRIS_DRAG_X,
                            dragY: DEBRIS_DRAG_Y,
                        }
                    );
                }
            }

            // Eject enclosed sparkles with pressure-scaled impulse (soft vs hard)
            for (const cell of enclosed) {
                const i = grid.index(cell.x, cell.y);
                const matId = grid.materialId[i];
                const mat = MATERIALS[matId];

                if (mat && mat.sparkleColor) {
                    const dx = cell.x - cx;
                    const dy = cell.y - cy;
                    const { vx, vy } = this._pushVelocity(dx, dy, impulse, groupVelX, groupVelY, 0.6);

                    this.particles.add(
                        cell.x, cell.y,
                        vx, vy,
                        mat.sparkleColor[0], mat.sparkleColor[1], mat.sparkleColor[2],
                        (mat.sparkleLife || 120) * 1.25,
                        2.8 + Math.random() * 3.5,
                        true,
                        { kind: PARTICLE_SPARKLE }
                    );

                    // Extra micro-sparkles inherit a fraction of the same push
                    for (let k = 0; k < 2; k++) {
                        const { vx: vx2, vy: vy2 } = this._pushVelocity(
                            dx + (Math.random() - 0.5) * 2,
                            dy + (Math.random() - 0.5) * 2,
                            impulse * (0.35 + Math.random() * 0.45),
                            groupVelX, groupVelY, 1.0
                        );
                        this.particles.add(
                            cell.x + (Math.random() - 0.5) * 1.5,
                            cell.y + (Math.random() - 0.5) * 1.5,
                            vx2, vy2,
                            Math.min(255, mat.sparkleColor[0] + 40),
                            Math.min(255, mat.sparkleColor[1] + 40),
                            Math.min(255, mat.sparkleColor[2] + 40),
                            40 + Math.floor(Math.random() * 50),
                            1.0 + Math.random() * 1.6,
                            true,
                            { kind: PARTICLE_SPARKLE }
                        );
                    }

                    grid.materialId[i] = MAT.EMPTY;
                    grid.temperature[i] = 0;
                    grid.lifetime[i] = 0;
                } else if (matId === MAT.GAS || matId === MAT.FILLER) {
                    grid.materialId[i] = MAT.EMPTY;
                    grid.temperature[i] = 0;
                    grid.lifetime[i] = 0;
                }
            }

            // Central white-hot flash — soft for low impulse, punchier for hard
            const flashN = 12 + Math.floor(Math.min(1, impulse / MAX_EJECT_IMPULSE) * 20);
            for (let k = 0; k < flashN; k++) {
                const a = Math.random() * Math.PI * 2;
                const s = impulse * (0.12 + Math.random() * 0.4);
                this.particles.add(
                    cx, cy,
                    Math.cos(a) * s + groupVelX,
                    Math.sin(a) * s + groupVelY,
                    255, 245, 220,
                    18 + Math.floor(Math.random() * 22),
                    3.5 + Math.random() * 4.5,
                    false,
                    { kind: PARTICLE_SPARKLE }
                );
            }

            this.hasRuptured = true;
            this.burstCenterX = cx;
            this.burstCenterY = cy;
            this.burstJustHappened = true;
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
