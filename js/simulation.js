import { MAT, HEAT_TRANSFER_RATE, FUSE_BURN_SPEED, FUSE_PROPAGATION_DELAY, POWDER_BURN_SPEED, POWDER_SPARK_CHANCE, POWDER_SPARK_LIFE_MIN, POWDER_SPARK_LIFE_MAX, POWDER_SPARK_SIZE, RIGID_BODY_GRAVITY, SOFT_IMPULSE, PRESSURE_IMPULSE_SCALE, MAX_EJECT_IMPULSE, DEBRIS_IMPULSE_FACTOR, DEBRIS_GRAVITY, DEBRIS_DRAG_X, DEBRIS_DRAG_Y, DEBRIS_LIFETIME_MIN, DEBRIS_LIFETIME_MAX, DEBRIS_EARLY_HOLD_TICKS, CARDBOARD_IMPULSE_FALLOFF, DISINTEGRATE_IMPULSE, DISINTEGRATE_SOFT_SCALE, DISINTEGRATE_BASE_CHANCE, SPARKLE_EXPAND_REF_R, PARTICLE_SPARKLE, PARTICLE_DEBRIS, PARTICLE_POWDER_EMBER, DEBRIS_PIECE_SQRT_SCALE, DEBRIS_PIECE_MIN, DEBRIS_PIECE_MAX, NESTED_HEAT_RESIST, NESTED_CARDBOARD_BURN_LIFE, NESTED_BLAST_FUSE_DELAY } from './constants.js';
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

        // Filler ignition queue — survives the heat temp-buffer so tissue-paper
        // burn can spread cell-by-cell without same-tick overwrites wiping it.
        this._pendingFillerIgnite = new Set();
        // Powder/fuse→powder ignition queue — avoids L→R same-tick cascade bias
        // when burnPowder writes neighbor temps during a left-to-right scan.
        this._pendingPowderIgnite = new Set();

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
            const nozzles = this.pressure.detectAllNozzles(group);
            group.nozzles = nozzles;
            group.nozzle = nozzles.length > 0 ? nozzles[0] : this.pressure._emptyNozzle();

            const virtualWalls = this.pressure.nozzleVirtualWallSet(nozzles);

            const enclosed = this.rigidBodies.findEnclosedCells(group, virtualWalls);
            group.enclosedCells = enclosed;
            for (const cell of enclosed) {
                this.enclosedSet.add(cell.y * w + cell.x);
                // Tag enclosed cells with group ID so sparkles know their shell center
                this.grid.groupId[this.grid.index(cell.x, cell.y)] = group.id;
            }
        }

        // Stamp nested/cargo armor before fire/pressure/blast so inner cardboard
        // resists heat and rupture on the same tick the outer shell detonates.
        for (const group of this.rigidBodies.groups) {
            if (group.detonated) continue;
            this.rigidBodies.findPassengerGroups(group);
        }

        // Nested blast fuse wake: after outer fling delay, light pod fuses once.
        this._advanceNestedBlastFuses();

        // 3. Fire and combustion
        this.burstJustHappened = false;
        const wasRuptured = this.hasRuptured;
        this.updateFire();

        // 4. Pressure and thrust (per-group: detonated groups skipped inside PressureSystem)
        this.pressure.update();

        // 5. Process detonations (from sparkle ignition OR pressure rupture)
        this.detonateGroups();

        // Clear free (non-enclosed) gas once when the first shell ruptures —
        // remaining live groups keep their enclosed chamber gas.
        if (this.hasRuptured && !wasRuptured) {
            this.clearUnenclosedGas();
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
            const nozzles = this.pressure.detectAllNozzles(group);
            group.nozzles = nozzles;
            group.nozzle = nozzles.length > 0 ? nozzles[0] : this.pressure._emptyNozzle();
            const virtualWalls = this.pressure.nozzleVirtualWallSet(nozzles);
            const enclosed = this.rigidBodies.findEnclosedCells(group, virtualWalls);
            group.enclosedCells = enclosed;
            for (const cell of enclosed) {
                this.enclosedSet.add(cell.y * w + cell.x);
                this.grid.groupId[this.grid.index(cell.x, cell.y)] = group.id;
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

        // Apply queued filler / powder ignitions before heat buffer rebuild
        if (this._pendingFillerIgnite.size > 0) {
            const ign = MATERIALS[MAT.FILLER].ignitionTemp;
            for (const i of this._pendingFillerIgnite) {
                if (grid.materialId[i] === MAT.FILLER) {
                    grid.temperature[i] = Math.max(grid.temperature[i], ign);
                }
            }
            this._pendingFillerIgnite.clear();
        }
        if (this._pendingPowderIgnite.size > 0) {
            for (const i of this._pendingPowderIgnite) {
                if (grid.materialId[i] === MAT.BLACK_POWDER) {
                    grid.temperature[i] = Math.max(grid.temperature[i], 2.0);
                }
            }
            this._pendingPowderIgnite.clear();
        }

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
                        let heatAmt = temp * HEAT_TRANSFER_RATE * 0.1;
                        // Nested/cargo cardboard shrugs off fireball heat so pods
                        // outlast the outer shell and burn through on fuse delay.
                        if (nMatId === MAT.CARDBOARD) {
                            const ng = this.rigidBodies.groups.find(g => g.id === grid.groupId[ni]);
                            if (ng && ng.nestedArmor) heatAmt *= NESTED_HEAT_RESIST;
                        }
                        newTemp[ri] += heatAmt;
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

        // Apply queued powder ignitions at end of tick (symmetric — no L→R cascade).
        // Combustion of newly lit powder waits until the next tick's heat/burn pass
        // so adjacent sparkles still get heated before powder turns to gas.
        if (this._pendingPowderIgnite.size > 0) {
            for (const i of this._pendingPowderIgnite) {
                if (grid.materialId[i] === MAT.BLACK_POWDER) {
                    grid.temperature[i] = Math.max(grid.temperature[i], 2.0);
                }
            }
            this._pendingPowderIgnite.clear();
        }
    }

    burnFuse(x, y, i) {
        const grid = this.grid;
        grid.temperature[i] += FUSE_BURN_SPEED;

        const lightNeighbors = () => {
            const neighbors = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
            for (const [nx, ny] of neighbors) {
                if (!grid.inBounds(nx, ny)) continue;
                const ni = grid.index(nx, ny);
                const nMatId = grid.materialId[ni];
                if (nMatId === MAT.FUSE && grid.temperature[ni] < 1.0) {
                    grid.temperature[ni] = 1.0;
                } else if (nMatId === MAT.BLACK_POWDER) {
                    this._pendingPowderIgnite.add(ni);
                }
            }
        };

        // Delay propagation so fuse burns slower (1 cell per DELAY ticks)
        if (grid.lifetime[i] >= FUSE_PROPAGATION_DELAY) {
            lightNeighbors();
        }

        if (grid.lifetime[i] > 15) {
            // Insurance: always hand off to orthogonal fuse before this cell
            // becomes FIRE/empty — keeps shared L→R fuse bars continuous past
            // T-junctions into motors (Bottle Rockets sequential lighting).
            lightNeighbors();
            grid.materialId[i] = MAT.FIRE;
            grid.temperature[i] = 10;
            grid.lifetime[i] = 0;
        }
    }

    burnPowder(x, y, i) {
        const grid = this.grid;
        grid.temperature[i] += POWDER_BURN_SPEED;

        // Queue adjacent powder for next-tick ignition (no same-tick L→R cascade).
        const neighbors = [[x-1, y], [x+1, y], [x, y-1], [x, y+1]];
        for (const [nx, ny] of neighbors) {
            if (!grid.inBounds(nx, ny)) continue;
            const ni = grid.index(nx, ny);
            if (grid.materialId[ni] === MAT.BLACK_POWDER) {
                this._pendingPowderIgnite.add(ni);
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
            // Sparse, short-lived exhaust spark as powder finishes burning.
            // Inherits shell velocity so thrust burns leave a subtle flight trail.
            if (Math.random() < POWDER_SPARK_CHANCE) {
                this._emitPowderSpark(x, y, i);
            }
            grid.materialId[i] = MAT.GAS;
            grid.temperature[i] = 5;
            grid.lifetime[i] = 0;
        }
    }

    _emitPowderSpark(x, y, i) {
        const grid = this.grid;
        const gid = grid.groupId[i];
        const group = gid ? this.rigidBodies.groups.find(g => g.id === gid) : null;
        // Exhaust trail only for thrusting nozzles — not sealed bombs / pad charges.
        if (!group || !group.nozzle || !group.nozzle.hasNozzle) return;

        const n = group.nozzle;
        const outX = (n && n.outX != null) ? n.outX : 0;
        const outY = (n && n.outY != null) ? n.outY : 1;
        let vx = outX * (0.2 + Math.random() * 0.4) + (Math.random() - 0.5) * 0.25 + (group.velX || 0);
        let vy = outY * (0.2 + Math.random() * 0.4) + (Math.random() - 0.5) * 0.15 + (group.velY || 0);
        // Warm ember tones — dimmer than payload sparkles
        const t = Math.random();
        const r = t < 0.5 ? 220 : 255;
        const gCol = t < 0.5 ? 140 : 190;
        const b = t < 0.5 ? 40 : 60;
        const life = POWDER_SPARK_LIFE_MIN +
            Math.floor(Math.random() * (POWDER_SPARK_LIFE_MAX - POWDER_SPARK_LIFE_MIN + 1));
        this.particles.add(
            x + 0.5, y + 0.5,
            vx, vy,
            r, gCol, b,
            life,
            POWDER_SPARK_SIZE + Math.random() * 0.4,
            false, // no streak trail — keep it quiet
            { kind: PARTICLE_POWDER_EMBER, gravity: 0.02, dragX: 0.96, dragY: 0.94 }
        );
    }

    burnCardboard(x, y, i) {
        const grid = this.grid;
        grid.temperature[i] += MATERIALS[MAT.CARDBOARD].burnRate;

        const gid = grid.groupId[i];
        const group = this.rigidBodies.groups.find(g => g.id === gid);
        const burnLife = (group && group.nestedArmor) ? NESTED_CARDBOARD_BURN_LIFE : 30;

        if (grid.lifetime[i] > burnLife) {
            // Convert to fire so it can ignite adjacent fuse/powder
            grid.materialId[i] = MAT.FIRE;
            grid.temperature[i] = 10;
            grid.lifetime[i] = 0;
        }
    }

    // Filler burns like tissue paper: progressive char over a few ticks, then
    // vanishes. Spreads via a pending-ignition queue (not same-tick temp writes,
    // which the heat buffer would overwrite). No gas, no particles; no sparkles.
    burnFiller(x, y, i) {
        const grid = this.grid;
        grid.temperature[i] += MATERIALS[MAT.FILLER].burnRate;

        // Queue orthogonal filler neighbors to ignite on the next tick
        if (grid.lifetime[i] >= 1) {
            const neighbors = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
            for (const [nx, ny] of neighbors) {
                if (!grid.inBounds(nx, ny)) continue;
                const ni = grid.index(nx, ny);
                if (grid.materialId[ni] === MAT.FILLER) {
                    this._pendingFillerIgnite.add(ni);
                }
            }
        }

        // Short char lifetime — still fast, but visible progressive burn
        if (grid.lifetime[i] > 3) {
            grid.materialId[i] = MAT.EMPTY;
            grid.temperature[i] = 0;
            grid.lifetime[i] = 0;
        }
    }

    explodeSparkle(x, y, i, mat) {
        const grid = this.grid;

        // Find enclosing group (for detonation / homologous eject)
        let cx = x + 0.5, cy = y + 0.5;
        let groupVelX = 0, groupVelY = 0, groupOmega = 0;
        const gi = grid.groupId[i];

        // Mark enclosing group for detonation (fallback: nearest live group by CoM)
        let target = null;
        if (gi !== -1) {
            for (const group of this.rigidBodies.groups) {
                if (group.id === gi && !group.detonated) {
                    target = group;
                    this.rigidBodies.recomputeMassProperties(group);
                    cx = group.comX;
                    cy = group.comY;
                    groupVelX = group.velX || 0;
                    groupVelY = group.velY || 0;
                    groupOmega = group.omega || 0;
                    break;
                }
            }
        }
        if (!target) {
            let bestD = Infinity;
            for (const group of this.rigidBodies.groups) {
                if (group.detonated || group.cells.length === 0) continue;
                this.rigidBodies.recomputeMassProperties(group);
                const d = Math.hypot(group.comX - (x + 0.5), group.comY - (y + 0.5));
                if (d < bestD && d < 40) {
                    bestD = d;
                    target = group;
                    cx = group.comX;
                    cy = group.comY;
                    groupVelX = group.velX || 0;
                    groupVelY = group.velY || 0;
                    groupOmega = group.omega || 0;
                }
            }
        }

        // Heat neighbors to trigger chain / light cardboard
        const neighbors = [[x-1,y],[x+1,y],[x,y-1],[x,y+1]];
        for (const [nx, ny] of neighbors) {
            if (!grid.inBounds(nx, ny)) continue;
            const ni = grid.index(nx, ny);
            const nMat = grid.materialId[ni];
            if (MATERIALS[nMat] && MATERIALS[nMat].sparkleColor) {
                grid.temperature[ni] = Math.max(grid.temperature[ni], 3.0);
            }
            if (nMat === MAT.CARDBOARD) {
                grid.temperature[ni] = Math.max(grid.temperature[ni], 5.0);
            }
        }

        // Inside a shell: defer eject to detonateGroups so ALL sparkles share one
        // homologous burst (early soft ejects were punching holes in painted patterns).
        if (target && !target.detonated) {
            target.pendingDetonation = true;
            return;
        }

        // Free sparkle (no enclosing shell): eject individually, no random jitter on k
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const impulse = SOFT_IMPULSE;
        const { vx, vy } = this._sparkleEjectVelocity(dx, dy, impulse, groupVelX, groupVelY, groupOmega);

        this.particles.add(
            x + 0.5, y + 0.5,
            vx, vy,
            mat.sparkleColor[0], mat.sparkleColor[1], mat.sparkleColor[2],
            (mat.sparkleLife || 90) * 1.35,
            3.2 + Math.random() * 3.2,
            true,
            { kind: PARTICLE_SPARKLE }
        );

        grid.materialId[i] = MAT.EMPTY;
        grid.temperature[i] = 0;
        grid.lifetime[i] = 0;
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

    // Push vector: outward from burst center + optional tangential jitter, scaled by impulse.
    // When omega is provided, adds body spin contribution ω × r (2D: (-ω*ry, ω*rx)).
    _pushVelocity(dx, dy, impulse, groupVelX, groupVelY, spread = 0.55, omega = 0) {
        const dist = Math.hypot(dx, dy) || 1;
        let dirX = dx / dist;
        let dirY = dy / dist;
        if (spread > 0) {
            const j = (Math.random() - 0.5) * spread;
            const jx = -dirY * j;
            const jy = dirX * j;
            dirX += jx;
            dirY += jy;
        }
        const mag = impulse * (0.65 + Math.random() * 0.7);
        const spinVx = -omega * dy;
        const spinVy = omega * dx;
        return {
            vx: dirX * mag + groupVelX + spinVx,
            vy: dirY * mag + groupVelY + spinVy,
        };
    }

    // Debris eject: homologous expansion like sparkles so torn pieces spray outward /
    // travel farther (inherit shell vel + ω×r). Slightly weaker k + tangential jitter
    // keeps shards readable without muddying painted sparkle spokes.
    _debrisEjectVelocity(dx, dy, impulse, groupVelX, groupVelY, omega = 0) {
        const refR = SPARKLE_EXPAND_REF_R * 1.12;
        const k = impulse / refR;
        const speedJitter = 0.88 + Math.random() * 0.28;
        const dist = Math.hypot(dx, dy) || 1;
        const j = (Math.random() - 0.5) * 0.4;
        const jx = (-dy / dist) * j * impulse * 0.18;
        const jy = (dx / dist) * j * impulse * 0.18;
        const spinVx = -omega * dy;
        const spinVy = omega * dx;
        return {
            vx: dx * k * speedJitter + groupVelX + spinVx + jx,
            vy: dy * k * speedJitter + groupVelY + spinVy + jy,
        };
    }

    // Pattern-preserving sparkle eject: homologous expansion (v ∝ r) + shell vel + ω×r.
    // Constant-speed radial eject warps painted shapes; v = k·r keeps them recognizable.
    // k = impulse / SPARKLE_EXPAND_REF_R (smaller refR → stronger, clearer expansion).
    _sparkleEjectVelocity(dx, dy, impulse, groupVelX, groupVelY, omega = 0) {
        const refR = SPARKLE_EXPAND_REF_R;
        const k = impulse / refR;
        // Subtle flight variation: per-sparkle speed jitter (±8%) keeps painted
        // spoke angles intact while making trails look less uniform.
        const speedJitter = 0.95 + Math.random() * 0.10; // ±5%
        const spinVx = -omega * dy;
        const spinVy = omega * dx;
        return {
            vx: dx * k * speedJitter + groupVelX + spinVx,
            vy: dy * k * speedJitter + groupVelY + spinVy,
        };
    }


    // Target fragment count from surviving shell size + blast intensity.
    // ~sqrt(N): small shells fewer pieces, big shells more (≈10 at N=100).
    _targetDebrisPieces(survivingCount, impulse) {
        if (survivingCount <= 0) return 0;
        if (survivingCount === 1) return 1;
        const blastFactor = 0.85 + 0.3 * Math.min(1, impulse / MAX_EJECT_IMPULSE);
        const n = Math.round(Math.sqrt(survivingCount) * DEBRIS_PIECE_SQRT_SCALE * blastFactor);
        return Math.max(DEBRIS_PIECE_MIN, Math.min(DEBRIS_PIECE_MAX, Math.min(survivingCount, n)));
    }

    // Partition surviving cardboard into connected chunks via angular seeds +
    // multi-source BFS (prefers sticking together; piece count from shell size).
    _partitionDebrisFragments(survivors, blastCx, blastCy, impulse) {
        const n = survivors.length;
        if (n === 0) return [];
        const target = this._targetDebrisPieces(n, impulse);
        if (target <= 1 || n <= target) {
            // Tiny leftover — one piece per cell or a single clump
            if (n <= target) return survivors.map(c => [c]);
            return [survivors];
        }

        // Index survivors for neighbor lookup
        const keyOf = (x, y) => y * 65536 + x;
        const byKey = new Map();
        for (let i = 0; i < n; i++) byKey.set(keyOf(survivors[i].x, survivors[i].y), i);

        // Angular seeds evenly spaced around blast center
        const withAngle = survivors.map((c, i) => ({
            i, a: Math.atan2(c.dy, c.dx), r: c.dist || 0,
        }));
        withAngle.sort((u, v) => u.a - v.a);

        const seeds = [];
        const used = new Set();
        for (let s = 0; s < target; s++) {
            const ideal = -Math.PI + ((s + 0.5) / target) * Math.PI * 2;
            let best = -1, bestDiff = Infinity;
            for (const w of withAngle) {
                if (used.has(w.i)) continue;
                let d = Math.abs(w.a - ideal);
                if (d > Math.PI) d = Math.PI * 2 - d;
                // Prefer mid-radius cells as seeds (more stable chunks)
                const score = d + 0.002 * Math.abs(w.r - 8);
                if (score < bestDiff) { bestDiff = score; best = w.i; }
            }
            if (best < 0) break;
            used.add(best);
            seeds.push(best);
        }
        if (seeds.length === 0) return [survivors];

        // Multi-source BFS: each cell joins nearest seed by grid connectivity
        const owner = new Int32Array(n).fill(-1);
        const queue = [];
        for (let si = 0; si < seeds.length; si++) {
            const idx = seeds[si];
            owner[idx] = si;
            queue.push(idx);
        }
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        let qh = 0;
        while (qh < queue.length) {
            const cur = queue[qh++];
            const c = survivors[cur];
            const oi = owner[cur];
            for (const [dx, dy] of dirs) {
                const ni = byKey.get(keyOf(c.x + dx, c.y + dy));
                if (ni == null || owner[ni] !== -1) continue;
                owner[ni] = oi;
                queue.push(ni);
            }
        }

        // Orphans (disconnected from all seeds) — attach by nearest Euclidean seed
        for (let i = 0; i < n; i++) {
            if (owner[i] !== -1) continue;
            let best = 0, bestD = Infinity;
            for (let si = 0; si < seeds.length; si++) {
                const s = survivors[seeds[si]];
                const d = Math.hypot(survivors[i].x - s.x, survivors[i].y - s.y);
                if (d < bestD) { bestD = d; best = si; }
            }
            owner[i] = best;
        }

        const frags = Array.from({ length: seeds.length }, () => []);
        for (let i = 0; i < n; i++) frags[owner[i]].push(survivors[i]);
        return frags.filter(f => f.length > 0);
    }

    // Spawn one debris particle for a fragment: CoM kinematics + blast torque → ω.
    _spawnDebrisChunk(cells, debrisImpulse, groupVelX, groupVelY, groupOmega, blastCx, blastCy) {
        const mass = cells.length;
        if (mass === 0) return;

        let sumX = 0, sumY = 0;
        for (const c of cells) {
            sumX += c.x + 0.5;
            sumY += c.y + 0.5;
        }
        const comX = sumX / mass;
        const comY = sumY / mass;

        let I = 0;
        for (const c of cells) {
            const rx = c.x + 0.5 - comX;
            const ry = c.y + 0.5 - comY;
            I += rx * rx + ry * ry;
        }
        I = Math.max(I, mass * 0.5);

        // Per-cell blast impulse: radial from blast center with distance falloff.
        // Homologous k·r alone is curl-free about any CoM (zero torque); falloff makes
        // the near face of a chunk get a harder shove → real τ = Σ r×J → ω.
        // Linear: V = groupVel + (Σ J)/M + ω_shell×r_com
        // Angular: L = Σ r×J about fragment CoM → ω = groupOmega + L/I
        let jxSum = 0, jySum = 0, angImpulse = 0;
        const refR = SPARKLE_EXPAND_REF_R * 1.12;
        const k = debrisImpulse / refR;
        for (const c of cells) {
            const dx = c.x + 0.5 - blastCx;
            const dy = c.y + 0.5 - blastCy;
            const dist = Math.hypot(dx, dy) || 1;
            const falloff = 1 / (1 + (dist / CARDBOARD_IMPULSE_FALLOFF) ** 2);
            // Mix homologous expand with falloff-weighted radial shove
            const jx = dx * k * (0.55 + 0.45 * falloff);
            const jy = dy * k * (0.55 + 0.45 * falloff);
            jxSum += jx;
            jySum += jy;
            const rx = c.x + 0.5 - comX;
            const ry = c.y + 0.5 - comY;
            angImpulse += rx * jy - ry * jx; // τ Δt = r × J
        }

        const rcx = comX - blastCx;
        const rcy = comY - blastCy;
        const vx = jxSum / mass + groupVelX + (-groupOmega * rcy);
        const vy = jySum / mass + groupVelY + (groupOmega * rcx);
        const omega = groupOmega + angImpulse / I;

        const shade = 0.55 + Math.random() * 0.3;
        const br = Math.floor(120 * shade);
        const bg = Math.floor(90 * shade);
        const bb = Math.floor(18 * shade);
        const lit = Math.random() < 0.12;
        const life = DEBRIS_LIFETIME_MIN + Math.floor(Math.random() * (DEBRIS_LIFETIME_MAX - DEBRIS_LIFETIME_MIN));
        // Visual size scales with chunk mass (readable larger pieces)
        const size = 2.2 + Math.sqrt(mass) * 1.35;

        this.particles.add(
            comX, comY,
            vx, vy,
            lit ? Math.min(255, br + 50) : br,
            lit ? Math.min(255, bg + 20) : bg,
            lit ? Math.min(255, bb + 8) : bb,
            life,
            size,
            false,
            {
                kind: PARTICLE_DEBRIS,
                gravity: DEBRIS_GRAVITY,
                dragX: DEBRIS_DRAG_X,
                dragY: DEBRIS_DRAG_Y,
                holdTicks: DEBRIS_EARLY_HOLD_TICKS,
                angle: Math.random() * Math.PI * 2,
                omega,
            }
        );
    }

    detonateGroups() {
        const grid = this.grid;

        for (const group of this.rigidBodies.groups) {
            if (!group.pendingDetonation || group.detonated) continue;
            group.detonated = true;

            const enclosed = group.enclosedCells || [];

            this.rigidBodies.recomputeMassProperties(group);
            const cx = group.comX;
            const cy = group.comY;

            const groupVelX = group.velX || 0;
            const groupVelY = group.velY || 0;
            const groupOmega = group.omega || 0;
            const impulse = this._burstImpulse(group, enclosed);
            const debrisImpulse = impulse * DEBRIS_IMPULSE_FACTOR;
            // Vaporize decision uses a milder scale so raising eject push does not
            // erase the whole shell — leftover mid/far walls stay as torn solid.
            const vaporizeImpulse = impulse * 0.5;

            // Cardboard: near-blast vaporize; survivors stick into larger connected
            // chunks (~sqrt(N) pieces). Each chunk gets CoM velocity + spin from
            // blast impulse torque about its own CoM (engine-correct rigid debris).
            const survivors = [];
            for (const cell of group.cells) {
                const i = grid.index(cell.x, cell.y);
                if (grid.materialId[i] !== MAT.CARDBOARD) continue;

                const dx = cell.x + 0.5 - cx;
                const dy = cell.y + 0.5 - cy;
                const dist = Math.hypot(dx, dy);
                const falloff = 1 / (1 + (dist / CARDBOARD_IMPULSE_FALLOFF) ** 2);
                const localImpulse = vaporizeImpulse * falloff;

                // Hard vaporize near blast; modest soft chance elsewhere (capped).
                const softP = Math.min(
                    0.22,
                    DISINTEGRATE_BASE_CHANCE + 0.2 * localImpulse / (localImpulse + DISINTEGRATE_SOFT_SCALE)
                );
                if (localImpulse >= DISINTEGRATE_IMPULSE || Math.random() < softP) {
                    grid.materialId[i] = MAT.EMPTY;
                    grid.temperature[i] = 0;
                    grid.groupId[i] = -1;
                    this.disintegratedCount++;
                    continue;
                }

                grid.materialId[i] = MAT.EMPTY;
                grid.temperature[i] = 0;
                grid.groupId[i] = -1;
                survivors.push({ x: cell.x, y: cell.y, dx, dy, dist, localImpulse });
            }

            const fragments = this._partitionDebrisFragments(survivors, cx, cy, impulse);
            for (const frag of fragments) {
                this._spawnDebrisChunk(frag, debrisImpulse, groupVelX, groupVelY, groupOmega, cx, cy);
            }

            // Pattern-preserving sparkle eject: true cell positions → coherent radial + ω×r
            for (const cell of enclosed) {
                const i = grid.index(cell.x, cell.y);
                const matId = grid.materialId[i];
                const mat = MATERIALS[matId];

                if (mat && mat.sparkleColor) {
                    const dx = cell.x + 0.5 - cx;
                    const dy = cell.y + 0.5 - cy;
                    const { vx, vy } = this._sparkleEjectVelocity(
                        dx, dy, impulse, groupVelX, groupVelY, groupOmega
                    );

                    // Spawn at cell centers so position + radial vel stay homologous
                    const sx = cell.x + 0.5;
                    const sy = cell.y + 0.5;
                    const life = (mat.sparkleLife || 90) * 1.55;
                    const size = 3.6 + Math.random() * 3.4;
                    this.particles.add(
                        sx, sy,
                        vx, vy,
                        mat.sparkleColor[0], mat.sparkleColor[1], mat.sparkleColor[2],
                        life,
                        size,
                        true,
                        { kind: PARTICLE_SPARKLE }
                    );

                    // Bright twin on SAME homologous velocity (additive bloom, no muddy half-rate)
                    this.particles.add(
                        sx, sy,
                        vx, vy,
                        Math.min(255, mat.sparkleColor[0] + 55),
                        Math.min(255, mat.sparkleColor[1] + 55),
                        Math.min(255, mat.sparkleColor[2] + 55),
                        life * 0.55,
                        size * 0.55,
                        true,
                        { kind: PARTICLE_SPARKLE }
                    );

                    grid.materialId[i] = MAT.EMPTY;
                    grid.temperature[i] = 0;
                    grid.lifetime[i] = 0;
                } else if (matId === MAT.GAS || matId === MAT.FILLER || matId === MAT.BLACK_POWDER) {
                    grid.materialId[i] = MAT.EMPTY;
                    grid.temperature[i] = 0;
                    grid.lifetime[i] = 0;
                } else if (matId === MAT.FUSE) {
                    // Fuse in the bursting chamber ignites; leave for fire update if desired
                    grid.temperature[i] = Math.max(grid.temperature[i], 1.0);
                }
            }

            // Blast impulse + fuse ignition on nearby surviving rigid bodies (staged pods)
            this.blastNearbyBodies(group, cx, cy, impulse);

            // Central white-hot flash (kept modest so painted pattern stays readable)
            const flashN = 6 + Math.floor(Math.min(1, impulse / MAX_EJECT_IMPULSE) * 10);
            for (let k = 0; k < flashN; k++) {
                const a = Math.random() * Math.PI * 2;
                const s = impulse * (0.08 + Math.random() * 0.22);
                this.particles.add(
                    cx, cy,
                    Math.cos(a) * s + groupVelX,
                    Math.sin(a) * s + groupVelY,
                    255, 245, 220,
                    12 + Math.floor(Math.random() * 14),
                    2.2 + Math.random() * 2.8,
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

    // Push / spin nearby free rigid bodies and light their fuses (staged fireworks)
    blastNearbyBodies(sourceGroup, cx, cy, impulse) {
        const grid = this.grid;
        // Reach + impulse tuned for ~2× Staged Shells pods sitting farther from center
        const blastRadius = 70;
        const impulseScale = impulse * 3.6;

        // Cargo nested inside the bursting shell: stamp armor and do not cook interiors.
        // Outer detonation already lights external fuse stubs in the burst chamber;
        // heat must burn through nested cardboard on the pod's own fuse delay.
        const passengerIds = new Set(
            this.rigidBodies.findPassengerGroups(sourceGroup).map(p => p.id)
        );

        for (const other of this.rigidBodies.groups) {
            if (other.id === sourceGroup.id || other.detonated) continue;
            this.rigidBodies.recomputeMassProperties(other);

            const dx = other.comX - cx;
            const dy = other.comY - cy;
            const dist = Math.hypot(dx, dy) || 1;
            if (dist > blastRadius) continue;

            if (passengerIds.has(other.id)) other.nestedArmor = true;
            const armored = !!other.nestedArmor;

            const falloff = 1 / (1 + (dist / 22) ** 2);
            const mag = impulseScale * falloff;
            const jx = (dx / dist) * mag;
            const jy = (dy / dist) * mag;

            // Apply at CoM for linear; add slight offset torque from asymmetric exposure
            this.rigidBodies.applyImpulseAt(other, other.comX, other.comY, jx, jy);

            // Extra angular kick from nearest cell offset
            let nearest = other.cells[0];
            let nearestD = Infinity;
            for (const c of other.cells) {
                const d = Math.hypot(c.x + 0.5 - cx, c.y + 0.5 - cy);
                if (d < nearestD) { nearestD = d; nearest = c; }
            }
            if (nearest) {
                const side = ((nearest.x + 0.5 - cx) * dy - (nearest.y + 0.5 - cy) * dx) / dist;
                other.omega += (side * 0.08 * mag) / Math.max(1, other.inertia);
            }

            // Armored nested pods: do not cook interiors (that popped secondaries
            // within one fuse delay). Schedule a delayed fuse wake so pods fly
            // then burst on their own timer — chamber stubs do not ride along.
            if (armored) {
                if (other.blastFuseDelay === undefined || other.blastFuseDelay === null) {
                    other.blastFuseDelay = NESTED_BLAST_FUSE_DELAY;
                }
                continue;
            }

            const otherEnclosed = other.enclosedCells || this.rigidBodies.findEnclosedCells(other);

            const heatTargets = [...other.cells, ...otherEnclosed];
            for (const cell of heatTargets) {
                const i = grid.index(cell.x, cell.y);
                if (grid.materialId[i] === MAT.FUSE) {
                    grid.temperature[i] = Math.max(grid.temperature[i], 1.0);
                }
                // Also warm powder slightly so a fuse-lit pod can chain
                if (grid.materialId[i] === MAT.BLACK_POWDER) {
                    grid.temperature[i] = Math.max(grid.temperature[i], 0.5);
                }
            }
        }
    }

    // Countdown nested blast fuse delays; light pod fuses once when the timer hits 0.
    _advanceNestedBlastFuses() {
        const grid = this.grid;
        for (const group of this.rigidBodies.groups) {
            if (group.detonated) continue;
            if (group.blastFuseDelay === undefined || group.blastFuseDelay === null) continue;
            if (group.blastFuseDelay < 0) continue; // already fired
            if (group.blastFuseDelay > 0) {
                group.blastFuseDelay--;
                continue;
            }
            // delay === 0 → light once
            const enclosed = group.enclosedCells || this.rigidBodies.findEnclosedCells(group);
            group.enclosedCells = enclosed;
            for (const cell of [...group.cells, ...enclosed]) {
                const i = grid.index(cell.x, cell.y);
                if (grid.materialId[i] === MAT.FUSE) {
                    grid.temperature[i] = Math.max(grid.temperature[i], 1.0);
                }
            }
            group.blastFuseDelay = -1;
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

    // Clear only free (non-enclosed) gas so surviving staged pods keep chamber pressure
    clearUnenclosedGas() {
        const grid = this.grid;
        const w = grid.width;
        for (let y = this.activeMinY; y <= this.activeMaxY; y++) {
            for (let x = 0; x < w; x++) {
                const key = y * w + x;
                if (this.enclosedSet && this.enclosedSet.has(key)) continue;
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
