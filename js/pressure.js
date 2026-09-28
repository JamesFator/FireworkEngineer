import { MAT, PRESSURE_FORCE_MULT, RUPTURE_THICKNESS_MULT, NESTED_RUPTURE_MULT, NESTED_RUPTURE_CAP } from './constants.js';

export class PressureSystem {
    constructor(grid, rigidBodySystem, particles) {
        this.grid = grid;
        this.rigidBodies = rigidBodySystem;
        this.particles = particles;
    }

    update() {
        const groups = this.rigidBodies.groups;

        for (const group of groups) {
            // Skip fully detonated shells (staged pods keep their own pressure)
            if (group.detonated) continue;
            this.computePressureForGroup(group);
        }
    }

    computePressureForGroup(group) {
        const enclosed = group.enclosedCells;

        if (!enclosed || enclosed.length === 0) return;

        // Ensure CoM is current for torque levers
        this.rigidBodies.recomputeMassProperties(group);

        const subRegions = this.splitEnclosedRegions(enclosed);

        for (const region of subRegions) {
            this.computePressureForRegion(group, region);
        }
    }

    splitEnclosedRegions(enclosed) {
        const grid = this.grid;
        const w = grid.width;
        // Fuse is a solid plug: it rides with the shell (stays in enclosed for
        // movement) but does NOT conduct gas. A main fuse through the junction
        // barrier must not vent the payload chamber out the booster nozzle —
        // that was why thick staged shells climbed then never pressure-burst.
        const cellSet = new Set();
        for (const cell of enclosed) {
            if (grid.getMaterial(cell.x, cell.y) === MAT.FUSE) continue;
            cellSet.add(cell.y * w + cell.x);
        }

        const visited = new Set();
        const regions = [];

        for (const cell of enclosed) {
            const key = cell.y * w + cell.x;
            if (!cellSet.has(key) || visited.has(key)) continue;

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

        let gasCount = 0;
        for (const cell of enclosed) {
            const matId = grid.getMaterial(cell.x, cell.y);
            if (matId === MAT.GAS) gasCount++;
        }

        if (gasCount === 0) return;

        const volume = enclosed.length;
        const pressure = gasCount / volume;

        const wallForces = this.computeWallForces(group, enclosed, pressure);

        group.forceX += wallForces.fx * PRESSURE_FORCE_MULT;
        group.forceY += wallForces.fy * PRESSURE_FORCE_MULT;
        group.torque += wallForces.torque * PRESSURE_FORCE_MULT;

        const nozzle = group.nozzle;

        if (nozzle && nozzle.hasNozzle) {
            let regionHasNozzle = false;
            for (const cell of enclosed) {
                if (cell.y >= nozzle.y - 3 && cell.x >= nozzle.gapMinX && cell.x <= nozzle.gapMaxX) {
                    regionHasNozzle = true;
                    break;
                }
            }

            if (regionHasNozzle) {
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
                    // Body-frame thrust only when rotation is baked into the grid.
                    // Otherwise the nozzle cells are still world-aligned — tilting
                    // thrust vs an axis-aligned nozzle spins the rocket and then
                    // tilted nozzle detection drops enclosure (Staged Shells bug).
                    let dirX = 0;
                    let dirY = -1;
                    if (group.rasterizeRotation) {
                        const angle = group.angle || 0;
                        dirX = -Math.sin(angle);
                        dirY = -Math.cos(angle);
                    }

                    const tfx = dirX * thrust;
                    const tfy = dirY * thrust;
                    group.forceX += tfx;
                    group.forceY += tfy;

                    // Torque from off-center nozzle (pose tip is safe now that
                    // non-rasterized rockets keep world-aligned thrust/nozzle)
                    const nozzleMidX = (nozzle.gapMinX + nozzle.gapMaxX) * 0.5 + 0.5;
                    const nozzleMidY = nozzle.y + 0.5;
                    const rx = nozzleMidX - group.comX;
                    const ry = nozzleMidY - group.comY;
                    group.torque += rx * tfy - ry * tfx;

                    this.ventGas(group, enclosed, nozzle);
                }
            }
        }

        // Kerbal-like: thicker walls (more mass per chamber volume) hold more pressure.
        // Inverted legacy formula (STRENGTH/mass) made large rockets rupture first.
        // Cap so sealed burst chambers can still overpressure thick outer shells
        // (thrust vents keep operating pressure well below the cap).
        const thickness = group.mass / Math.max(1, volume);
        let ruptureLimit = Math.min(0.62, Math.max(0.14, RUPTURE_THICKNESS_MULT * thickness));
        // Nested / cargo pods: thicker effective resistance so inner cardboard
        // outlasts the outer shell and bursts on its own fuse delay.
        if (group.nestedArmor) {
            ruptureLimit = Math.min(NESTED_RUPTURE_CAP, Math.max(ruptureLimit, ruptureLimit * NESTED_RUPTURE_MULT));
        }
        if (pressure > ruptureLimit) {
            this.checkRupture(group, pressure);
        }
    }

    // Pressure on each wall contact → net force + torque about CoM (τ = r × F)
    computeWallForces(group, enclosed, pressure) {
        const grid = this.grid;
        let fx = 0, fy = 0, torque = 0;
        const comX = group.comX;
        const comY = group.comY;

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
                    const forceX = n.dx * pressure;
                    const forceY = n.dy * pressure;
                    fx += forceX;
                    fy += forceY;
                    // Lever arm from CoM to wall cell center
                    const rx = n.x + 0.5 - comX;
                    const ry = n.y + 0.5 - comY;
                    torque += rx * forceY - ry * forceX;
                }
            }
        }

        return { fx, fy, torque };
    }

    detectNozzle(group) {
        const grid = this.grid;

        // Without grid rematerialization, cells stay axis-aligned — always use
        // world-bottom gap detection so enclosure sealing stays valid.
        if (!group.rasterizeRotation) {
            return this.detectNozzleWorldBottom(group);
        }

        // Find extremity of the group along the current "down" direction in body
        // frame. angle=0 → world +Y is down (screen). Body down rotates with angle.
        const angle = group.angle || 0;
        const downX = Math.sin(angle);
        const downY = Math.cos(angle);

        let maxProj = -Infinity;
        for (const cell of group.cells) {
            const px = (cell.x + 0.5) * downX + (cell.y + 0.5) * downY;
            if (px > maxProj) maxProj = px;
        }

        // Cells near the down-most extremity form the "bottom rim"
        const rimTol = 1.25;
        const rimCells = [];
        let rimMinT = Infinity, rimMaxT = -Infinity;
        // Tangent axis (perpendicular to down)
        const tanX = Math.cos(angle);
        const tanY = -Math.sin(angle);

        for (const cell of group.cells) {
            const cx = cell.x + 0.5;
            const cy = cell.y + 0.5;
            const proj = cx * downX + cy * downY;
            if (proj >= maxProj - rimTol) {
                const t = cx * tanX + cy * tanY;
                rimCells.push({ x: cell.x, y: cell.y, t });
                if (t < rimMinT) rimMinT = t;
                if (t > rimMaxT) rimMaxT = t;
            }
        }

        if (rimCells.length === 0) {
            return { hasNozzle: false, width: 0, y: 0, gapMinX: 0, gapMaxX: 0 };
        }

        // Fall back to classic world-bottom detection when nearly upright —
        // preserves existing prebuilt behavior. When tilted, use rim gaps.
        const upright = Math.abs(angle) < 0.35 || Math.abs(Math.abs(angle) - Math.PI * 2) < 0.35;

        if (upright) {
            return this.detectNozzleWorldBottom(group);
        }

        // Gaps along the rim: sample integer world cells near maxProj that are empty
        // Approximate gap in world X from rim span for ventGas compatibility
        let minX = grid.width, maxX = 0, maxY = 0;
        for (const c of rimCells) {
            if (c.x < minX) minX = c.x;
            if (c.x > maxX) maxX = c.x;
            if (c.y > maxY) maxY = c.y;
        }

        const rimXs = new Set(rimCells.map(c => c.x));
        let gapCount = 0;
        let gapMinX = maxX, gapMaxX = minX;
        for (let x = minX; x <= maxX; x++) {
            if (!rimXs.has(x)) {
                gapCount++;
                if (x < gapMinX) gapMinX = x;
                if (x > gapMaxX) gapMaxX = x;
            }
        }

        // Also check true geometric gaps: if rim is continuous in t but has
        // world holes along down-face
        if (gapCount === 0) {
            // Side-facing nozzle after rotation may show continuous rim Xs —
            // look for missing cells along the tangent span at the extremity
            const occupiedT = rimCells.map(c => Math.round(c.t));
            const tMin = Math.min(...occupiedT);
            const tMax = Math.max(...occupiedT);
            const tSet = new Set(occupiedT);
            let tGaps = 0;
            for (let t = tMin; t <= tMax; t++) {
                if (!tSet.has(t)) tGaps++;
            }
            if (tGaps > 0) {
                gapCount = tGaps;
                // Project gap back to approximate world X range for venting
                gapMinX = minX;
                gapMaxX = maxX;
            }
        }

        return {
            hasNozzle: gapCount > 0,
            width: Math.max(1, gapCount),
            y: maxY,
            gapMinX,
            gapMaxX,
            downX,
            downY,
        };
    }

    detectNozzleWorldBottom(group) {
        const grid = this.grid;

        let maxY = 0;
        for (const cell of group.cells) {
            if (cell.y > maxY) maxY = cell.y;
        }

        const bottomCells = new Set();
        let bottomMinX = grid.width, bottomMaxX = 0;
        for (const cell of group.cells) {
            if (cell.y === maxY) {
                bottomCells.add(cell.x);
                if (cell.x < bottomMinX) bottomMinX = cell.x;
                if (cell.x > bottomMaxX) bottomMaxX = cell.x;
            }
        }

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

        let vented = 0;
        const maxVent = Math.max(2, nozzle.width);
        const ventRange = nozzle.width * 3;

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
        group.pendingDetonation = true;
        group.shouldRupture = true;
        group.rupturePressure = pressure;
    }
}
