import { MAT, PRESSURE_FORCE_MULT, CARDBOARD_STRENGTH, SPARKLE_EJECT_SPEED } from './constants.js';
import { MATERIALS } from './materials.js';

export class PressureSystem {
    constructor(grid, rigidBodySystem, particles) {
        this.grid = grid;
        this.rigidBodies = rigidBodySystem;
        this.particles = particles;
    }

    update() {
        const grid = this.grid;
        const groups = this.rigidBodies.groups;

        for (const group of groups) {
            this.computePressureForGroup(group);
        }
    }

    computePressureForGroup(group) {
        const grid = this.grid;
        const enclosed = group.enclosedCells;

        if (!enclosed || enclosed.length === 0) return;

        // Split enclosed cells into connected sub-regions so that
        // sealed-off chambers (e.g. tube vs bulb) get independent pressure
        const subRegions = this.splitEnclosedRegions(enclosed);

        for (const region of subRegions) {
            this.computePressureForRegion(group, region);
        }
    }

    splitEnclosedRegions(enclosed) {
        const w = this.grid.width;
        const cellSet = new Set();
        for (const cell of enclosed) {
            cellSet.add(cell.y * w + cell.x);
        }

        const visited = new Set();
        const regions = [];

        for (const cell of enclosed) {
            const key = cell.y * w + cell.x;
            if (visited.has(key)) continue;

            const region = [];
            const queue = [cell];
            visited.add(key);

            while (queue.length > 0) {
                const c = queue.shift();
                region.push(c);

                const neighbors = [
                    { x: c.x - 1, y: c.y },
                    { x: c.x + 1, y: c.y },
                    { x: c.x, y: c.y - 1 },
                    { x: c.x, y: c.y + 1 },
                ];
                for (const n of neighbors) {
                    const nk = n.y * w + n.x;
                    if (cellSet.has(nk) && !visited.has(nk)) {
                        visited.add(nk);
                        queue.push(n);
                    }
                }
            }

            regions.push(region);
        }

        return regions;
    }

    computePressureForRegion(group, enclosed) {
        const grid = this.grid;

        // Count gas cells inside this sub-region
        let gasCount = 0;
        for (const cell of enclosed) {
            const matId = grid.getMaterial(cell.x, cell.y);
            if (matId === MAT.GAS) gasCount++;
        }

        if (gasCount === 0) return;

        // Pressure = gas density in this sub-region
        const volume = enclosed.length;
        const pressure = gasCount / volume;

        // Find the walls and compute net force direction
        const wallForces = this.computeWallForces(group, enclosed, pressure);

        // Apply internal pressure forces on walls
        group.forceX += wallForces.fx * PRESSURE_FORCE_MULT;
        group.forceY += wallForces.fy * PRESSURE_FORCE_MULT;

        // Check if this sub-region is adjacent to the group's nozzle
        const nozzle = group.nozzle;

        if (nozzle && nozzle.hasNozzle) {
            // Check if any cell in this region is near the nozzle
            let regionHasNozzle = false;
            for (const cell of enclosed) {
                if (cell.y >= nozzle.y - 3 && cell.x >= nozzle.gapMinX && cell.x <= nozzle.gapMaxX) {
                    regionHasNozzle = true;
                    break;
                }
            }

            if (regionHasNozzle) {
                // Check if nozzle is truly open
                let nozzleBlocked = true;
                for (let x = nozzle.gapMinX; x <= nozzle.gapMaxX; x++) {
                    const belowY = nozzle.y + 1;
                    if (grid.inBounds(x, belowY)) {
                        const matBelow = grid.getMaterial(x, belowY);
                        if (matBelow === MAT.EMPTY || matBelow === MAT.GAS) {
                            nozzleBlocked = false;
                            break;
                        }
                    }
                }

                if (!nozzleBlocked) {
                    const thrust = pressure * nozzle.width * PRESSURE_FORCE_MULT * 2;
                    group.forceY -= thrust;
                    this.ventGas(group, enclosed, nozzle);
                }
            }
        }

        // Check for rupture
        if (pressure > CARDBOARD_STRENGTH / group.mass) {
            this.checkRupture(group, pressure);
        }
    }

    computeWallForces(group, enclosed, pressure) {
        const grid = this.grid;
        let fx = 0, fy = 0;

        // For each enclosed cell, check if it's adjacent to a wall
        // The force direction is from enclosed cell toward the wall (outward)
        for (const cell of enclosed) {
            const neighbors = [
                { x: cell.x - 1, y: cell.y, dx: -1, dy: 0 },
                { x: cell.x + 1, y: cell.y, dx: 1, dy: 0 },
                { x: cell.x, y: cell.y - 1, dx: 0, dy: -1 },
                { x: cell.x, y: cell.y + 1, dx: 0, dy: 1 },
            ];

            for (const n of neighbors) {
                if (!grid.inBounds(n.x, n.y)) continue;
                const ni = grid.index(n.x, n.y);
                if (grid.materialId[ni] === MAT.CARDBOARD && grid.groupId[ni] === group.id) {
                    // This is a wall — pressure pushes outward
                    fx += n.dx * pressure;
                    fy += n.dy * pressure;
                }
            }
        }

        // Net forces — if the shell is symmetric, these cancel out (which is correct).
        // Asymmetric shells will have net lateral force.
        return { fx, fy };
    }

    detectNozzle(group) {
        const grid = this.grid;

        // Find the bottom row of the group
        let maxY = 0;
        for (const cell of group.cells) {
            if (cell.y > maxY) maxY = cell.y;
        }

        // Check the bottom row — use only the X extent of bottom-row cells
        const bottomCells = new Set();
        let bottomMinX = grid.width, bottomMaxX = 0;
        for (const cell of group.cells) {
            if (cell.y === maxY) {
                bottomCells.add(cell.x);
                if (cell.x < bottomMinX) bottomMinX = cell.x;
                if (cell.x > bottomMaxX) bottomMaxX = cell.x;
            }
        }

        // Count internal gaps in the bottom row (between the leftmost and rightmost bottom cells)
        let gapCount = 0;
        let gapMinX = bottomMaxX, gapMaxX = bottomMinX;
        for (let x = bottomMinX; x <= bottomMaxX; x++) {
            if (!bottomCells.has(x)) {
                gapCount++;
                if (x < gapMinX) gapMinX = x;
                if (x > gapMaxX) gapMaxX = x;
            }
        }

        return {
            hasNozzle: gapCount > 0,
            width: gapCount,
            y: maxY,
            gapMinX,
            gapMaxX,
        };
    }

    ventGas(group, enclosed, nozzle) {
        const grid = this.grid;

        // Remove gas near the nozzle (gas escapes through the opening at the bottom)
        let vented = 0;
        const maxVent = Math.max(2, nozzle.width);
        const ventRange = nozzle.width * 3; // only vent gas within a few rows of the nozzle

        // Iterate bottom-up (closest to nozzle first)
        for (let j = enclosed.length - 1; j >= 0; j--) {
            if (vented >= maxVent) break;
            const cell = enclosed[j];
            if (Math.abs(cell.y - nozzle.y) > ventRange) continue;
            const matId = grid.getMaterial(cell.x, cell.y);
            if (matId === MAT.GAS) {
                grid.setMaterial(cell.x, cell.y, MAT.EMPTY);
                vented++;
            }
        }
    }

    checkRupture(group, pressure) {
        const grid = this.grid;

        // Find the thinnest section of cardboard to rupture
        // Check each cardboard cell — ones with fewer cardboard neighbors are weaker
        let weakestCells = [];
        let minNeighborCount = 5;

        for (const cell of group.cells) {
            let cardboardNeighbors = 0;
            const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
            for (const [dx, dy] of dirs) {
                const nx = cell.x + dx;
                const ny = cell.y + dy;
                if (grid.inBounds(nx, ny)) {
                    const ni = grid.index(nx, ny);
                    if (grid.materialId[ni] === MAT.CARDBOARD && grid.groupId[ni] === group.id) {
                        cardboardNeighbors++;
                    }
                }
            }
            if (cardboardNeighbors < minNeighborCount) {
                minNeighborCount = cardboardNeighbors;
                weakestCells = [cell];
            } else if (cardboardNeighbors === minNeighborCount) {
                weakestCells.push(cell);
            }
        }

        // Rupture the weakest cells and their neighbors
        const enclosed = group.enclosedCells || this.rigidBodies.findEnclosedCells(group);

        // Find center of enclosed region for explosion direction
        let cx = 0, cy = 0;
        for (const cell of enclosed) {
            cx += cell.x;
            cy += cell.y;
        }
        if (enclosed.length > 0) {
            cx /= enclosed.length;
            cy /= enclosed.length;
        }

        // Break the weakest cardboard cells
        const toBreak = new Set();
        for (const cell of weakestCells) {
            toBreak.add(`${cell.x},${cell.y}`);
            // Also break adjacent cardboard
            const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
            for (const [dx, dy] of dirs) {
                const nx = cell.x + dx;
                const ny = cell.y + dy;
                if (grid.inBounds(nx, ny)) {
                    const ni = grid.index(nx, ny);
                    if (grid.materialId[ni] === MAT.CARDBOARD && grid.groupId[ni] === group.id) {
                        toBreak.add(`${nx},${ny}`);
                    }
                }
            }
        }

        // Destroy the broken cardboard
        for (const key of toBreak) {
            const [x, y] = key.split(',').map(Number);
            grid.setMaterial(x, y, MAT.EMPTY);
        }

        // Convert enclosed sparkle cells to free particles
        const ejectSpeed = SPARKLE_EJECT_SPEED * Math.min(pressure * 2, 3);
        for (const cell of enclosed) {
            const gi = grid.index(cell.x, cell.y);
            const matId = grid.materialId[gi];
            const mat = MATERIALS[matId];

            if (mat && mat.sparkleColor) {
                // Direction away from center
                const dx = cell.x - cx;
                const dy = cell.y - cy;
                const dist = Math.sqrt(dx * dx + dy * dy) || 1;

                // Add some randomness
                const angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 1.0;
                const speed = ejectSpeed * (0.5 + Math.random() * 0.5);

                this.particles.add(
                    cell.x, cell.y,
                    Math.cos(angle) * speed + (group.velX || 0),
                    Math.sin(angle) * speed + (group.velY || 0),
                    mat.sparkleColor[0], mat.sparkleColor[1], mat.sparkleColor[2],
                    mat.sparkleLife || 120,
                    1 + Math.random() * 2
                );

                // Remove from grid
                grid.setMaterial(cell.x, cell.y, MAT.EMPTY);
            } else if (matId === MAT.GAS) {
                // Gas just dissipates
                grid.setMaterial(cell.x, cell.y, MAT.EMPTY);
            }
        }

        group.shouldRupture = true;
        group.rupturePressure = pressure;
    }
}
