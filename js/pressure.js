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

        // Sum thrust from every exterior-face nozzle (bottom→up, right→left, …).
        // Dual-gap shells (e.g. bottom + right) fly on the combined force.
        const nozzles = (group.nozzles && group.nozzles.length)
            ? group.nozzles
            : (group.nozzle && group.nozzle.hasNozzle ? [group.nozzle] : []);

        for (const nozzle of nozzles) {
            if (!nozzle || !nozzle.hasNozzle) continue;
            const outX = nozzle.outX ?? 0;
            const outY = nozzle.outY ?? 1;
            const gMinX = nozzle.gapMinX, gMaxX = nozzle.gapMaxX;
            const gMinY = nozzle.gapMinY ?? nozzle.y;
            const gMaxY = nozzle.gapMaxY ?? nozzle.y;

            let regionHasNozzle = false;
            for (const cell of enclosed) {
                // Chamber cells near the gap (within ~3 toward interior)
                if (outX === 0 && outY === 1) {
                    if (cell.y >= gMinY - 3 && cell.x >= gMinX && cell.x <= gMaxX) regionHasNozzle = true;
                } else if (outX === 0 && outY === -1) {
                    if (cell.y <= gMaxY + 3 && cell.x >= gMinX && cell.x <= gMaxX) regionHasNozzle = true;
                } else if (outX === 1 && outY === 0) {
                    if (cell.x >= gMinX - 3 && cell.y >= gMinY && cell.y <= gMaxY) regionHasNozzle = true;
                } else if (outX === -1 && outY === 0) {
                    if (cell.x <= gMaxX + 3 && cell.y >= gMinY && cell.y <= gMaxY) regionHasNozzle = true;
                } else {
                    // Fallback: Chebyshev near gap bbox
                    if (cell.x >= gMinX - 3 && cell.x <= gMaxX + 3 &&
                        cell.y >= gMinY - 3 && cell.y <= gMaxY + 3) regionHasNozzle = true;
                }
                if (regionHasNozzle) break;
            }

            if (!regionHasNozzle) continue;

            // Blocked unless some gap cell opens to EMPTY/GAS (or world edge) outward
            let nozzleBlocked = true;
            for (let y = gMinY; y <= gMaxY && nozzleBlocked; y++) {
                for (let x = gMinX; x <= gMaxX; x++) {
                    const ox = x + outX;
                    const oy = y + outY;
                    if (!grid.inBounds(ox, oy)) {
                        nozzleBlocked = false;
                        break;
                    }
                    const matOut = grid.getMaterial(ox, oy);
                    if (matOut === MAT.EMPTY || matOut === MAT.GAS) {
                        nozzleBlocked = false;
                        break;
                    }
                }
            }

            if (nozzleBlocked) continue;

            const thrust = pressure * nozzle.width * PRESSURE_FORCE_MULT * 2;
            // Thrust opposite the exterior outward normal (bottom gap → up).
            // Body-frame rotate only when rotation is baked into the grid.
            let dirX = -outX;
            let dirY = -outY;
            if (group.rasterizeRotation) {
                const angle = group.angle || 0;
                const cos = Math.cos(angle), sin = Math.sin(angle);
                const rdx = dirX * cos - dirY * sin;
                const rdy = dirX * sin + dirY * cos;
                dirX = rdx;
                dirY = rdy;
            }

            const tfx = dirX * thrust;
            const tfy = dirY * thrust;
            group.forceX += tfx;
            group.forceY += tfy;

            const nozzleMidX = (gMinX + gMaxX) * 0.5 + 0.5;
            const nozzleMidY = (gMinY + gMaxY) * 0.5 + 0.5;
            const rx = nozzleMidX - group.comX;
            const ry = nozzleMidY - group.comY;
            group.torque += rx * tfy - ry * tfx;

            this.ventGas(group, enclosed, nozzle);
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

    // Virtual-wall keys that seal nozzle gap(s) for enclosure flood-fill.
    // Accepts one nozzle, an array of nozzles, or null.
    nozzleVirtualWallSet(nozzleOrList) {
        if (!nozzleOrList) return null;
        const list = Array.isArray(nozzleOrList) ? nozzleOrList : [nozzleOrList];
        const grid = this.grid;
        const w = grid.width;
        const walls = new Set();
        for (const nozzle of list) {
            if (!nozzle || !nozzle.hasNozzle) continue;
            const gMinX = nozzle.gapMinX, gMaxX = nozzle.gapMaxX;
            const gMinY = nozzle.gapMinY ?? nozzle.y;
            const gMaxY = nozzle.gapMaxY ?? nozzle.y;
            const outX = nozzle.outX ?? 0;
            const outY = nozzle.outY ?? 1;
            const inX = -outX, inY = -outY;
            // Seal face gap cells + empty/fuse throat inward (thick through-cuts).
            // Face cell is always sealed (powder/fuse often sits in the nozzle).
            for (let y = gMinY; y <= gMaxY; y++) {
                for (let x = gMinX; x <= gMaxX; x++) {
                    for (let d = 0; d < 4; d++) {
                        const cx = x + inX * d, cy = y + inY * d;
                        if (!grid.inBounds(cx, cy)) break;
                        const m = grid.getMaterial(cx, cy);
                        if (m === MAT.CARDBOARD) break;
                        if (d === 0) {
                            walls.add(cy * w + cx);
                            continue;
                        }
                        if (m !== MAT.EMPTY && m !== MAT.FUSE) break;
                        walls.add(cy * w + cx);
                    }
                }
            }
        }
        return walls.size > 0 ? walls : null;
    }

    detectNozzle(group) {
        // Primary nozzle (largest gap; tie-break bottom). Callers that sum
        // multi-face thrust should use detectAllNozzles / group.nozzles.
        const all = this.detectAllNozzles(group);
        return all.length > 0 ? all[0] : this._emptyNozzle();
    }

    // Every exterior-face nozzle (or the single body-down rim nozzle when tilted).
    // Sorted largest-first with bottom preferred on ties.
    detectAllNozzles(group) {
        if (!group.rasterizeRotation) {
            return this.listNozzleExteriorFaces(group);
        }
        const angle = group.angle || 0;
        const upright = Math.abs(angle) < 0.35 || Math.abs(Math.abs(angle) - Math.PI * 2) < 0.35;
        if (upright) {
            return this.listNozzleExteriorFaces(group);
        }
        const n = this.detectNozzleBodyDownRim(group);
        return n.hasNozzle ? [n] : [];
    }

    // Tilted + rasterized: gap along the body-down rim only.
    detectNozzleBodyDownRim(group) {
        const angle = group.angle || 0;
        const downX = Math.sin(angle);
        const downY = Math.cos(angle);

        let maxProj = -Infinity;
        for (const cell of group.cells) {
            const px = (cell.x + 0.5) * downX + (cell.y + 0.5) * downY;
            if (px > maxProj) maxProj = px;
        }

        const rimTol = 1.25;
        const rimCells = [];
        const tanX = Math.cos(angle);
        const tanY = -Math.sin(angle);

        for (const cell of group.cells) {
            const cx = cell.x + 0.5;
            const cy = cell.y + 0.5;
            const proj = cx * downX + cy * downY;
            if (proj >= maxProj - rimTol) {
                const t = cx * tanX + cy * tanY;
                rimCells.push({ x: cell.x, y: cell.y, t });
            }
        }

        if (rimCells.length === 0) {
            return this._emptyNozzle();
        }

        let minX = this.grid.width, maxX = 0, maxY = 0, minY = this.grid.height;
        for (const c of rimCells) {
            if (c.x < minX) minX = c.x;
            if (c.x > maxX) maxX = c.x;
            if (c.y > maxY) maxY = c.y;
            if (c.y < minY) minY = c.y;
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

        if (gapCount === 0) {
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
            gapMinY: minY,
            gapMaxY: maxY,
            outX: Math.round(downX),
            outY: Math.round(downY) === 0 && Math.abs(downY) > 0.5 ? (downY > 0 ? 1 : -1) : Math.round(downY),
            downX,
            downY,
        };
    }

    _emptyNozzle() {
        return {
            hasNozzle: false, width: 0,
            y: 0, gapMinX: 0, gapMaxX: 0, gapMinY: 0, gapMaxY: 0,
            outX: 0, outY: 1,
        };
    }

    // Nozzle = exterior cardboard gap on any face of the shell's cardboard.
    // For each face, only the span of cells that actually sit on that face is
    // considered — so a wide bulb atop a narrow tube does NOT invent huge
    // side-nozzle "gaps" along the AABB. Thrust = −outward normal.
    // Returns ALL face gaps (sorted largest-first; bottom preferred on ties).
    listNozzleExteriorFaces(group) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const cell of group.cells) {
            if (cell.x < minX) minX = cell.x;
            if (cell.x > maxX) maxX = cell.x;
            if (cell.y < minY) minY = cell.y;
            if (cell.y > maxY) maxY = cell.y;
        }
        if (!Number.isFinite(minX)) return [];

        const bottom = new Set();
        const top = new Set();
        const left = new Set();
        const right = new Set();
        for (const cell of group.cells) {
            if (cell.y === maxY) bottom.add(cell.x);
            if (cell.y === minY) top.add(cell.x);
            if (cell.x === minX) left.add(cell.y);
            if (cell.x === maxX) right.add(cell.y);
        }

        const candidates = [];

        const scanSpanGaps = (occupied, outX, outY, face, axisIsX, faceCoord) => {
            if (occupied.size < 2) return;
            let spanMin = Infinity, spanMax = -Infinity;
            for (const v of occupied) {
                if (v < spanMin) spanMin = v;
                if (v > spanMax) spanMax = v;
            }
            let gapCount = 0, g0 = spanMax, g1 = spanMin;
            for (let v = spanMin; v <= spanMax; v++) {
                if (!occupied.has(v)) {
                    gapCount++;
                    if (v < g0) g0 = v;
                    if (v > g1) g1 = v;
                }
            }
            if (gapCount === 0) return;
            if (axisIsX) {
                // gap varies in X; face is constant Y
                candidates.push({
                    hasNozzle: true, width: gapCount, face,
                    gapMinX: g0, gapMaxX: g1, gapMinY: faceCoord, gapMaxY: faceCoord,
                    y: faceCoord, outX, outY,
                });
            } else {
                // gap varies in Y; face is constant X
                candidates.push({
                    hasNozzle: true, width: gapCount, face,
                    gapMinX: faceCoord, gapMaxX: faceCoord, gapMinY: g0, gapMaxY: g1,
                    y: Math.floor((g0 + g1) / 2), outX, outY,
                });
            }
        };

        scanSpanGaps(bottom, 0, 1, 'bottom', true, maxY);
        scanSpanGaps(top, 0, -1, 'top', true, minY);
        scanSpanGaps(left, -1, 0, 'left', false, minX);
        scanSpanGaps(right, 1, 0, 'right', false, maxX);

        const faceOrder = { bottom: 0, top: 1, left: 2, right: 3 };
        candidates.sort((a, b) => {
            if (b.width !== a.width) return b.width - a.width;
            return faceOrder[a.face] - faceOrder[b.face];
        });
        return candidates;
    }

    // Primary-only face pick (largest; tie-break bottom).
    detectNozzleExteriorFaces(group) {
        const list = this.listNozzleExteriorFaces(group);
        return list.length > 0 ? list[0] : this._emptyNozzle();
    }

    // Legacy alias — world-bottom-only (tests / callers may still name it)
    detectNozzleWorldBottom(group) {
        const n = this.detectNozzleExteriorFaces(group);
        // If a non-bottom face won, still prefer a bottom candidate when present
        // for callers that explicitly want the classic bottom nozzle.
        if (n.hasNozzle && n.outX === 0 && n.outY === 1) return n;
        // Recompute bottom-only
        let minX = Infinity, maxX = -Infinity, maxY = -Infinity;
        const bottom = new Set();
        for (const cell of group.cells) {
            if (cell.x < minX) minX = cell.x;
            if (cell.x > maxX) maxX = cell.x;
            if (cell.y > maxY) maxY = cell.y;
        }
        for (const cell of group.cells) {
            if (cell.y === maxY) bottom.add(cell.x);
        }
        let gapCount = 0, g0 = maxX, g1 = minX;
        for (let x = minX; x <= maxX; x++) {
            if (!bottom.has(x)) {
                gapCount++;
                if (x < g0) g0 = x;
                if (x > g1) g1 = x;
            }
        }
        if (gapCount === 0) return this._emptyNozzle();
        return {
            hasNozzle: true, width: gapCount,
            gapMinX: g0, gapMaxX: g1, gapMinY: maxY, gapMaxY: maxY,
            y: maxY, outX: 0, outY: 1, face: 'bottom',
        };
    }

    ventGas(group, enclosed, nozzle) {
        const grid = this.grid;

        let vented = 0;
        const maxVent = Math.max(2, nozzle.width);
        const ventRange = nozzle.width * 3;
        const gMinX = nozzle.gapMinX, gMaxX = nozzle.gapMaxX;
        const gMinY = nozzle.gapMinY ?? nozzle.y;
        const gMaxY = nozzle.gapMaxY ?? nozzle.y;
        const midX = (gMinX + gMaxX) * 0.5;
        const midY = (gMinY + gMaxY) * 0.5;

        for (let j = enclosed.length - 1; j >= 0; j--) {
            if (vented >= maxVent) break;
            const cell = enclosed[j];
            const dist = Math.max(Math.abs(cell.x - midX), Math.abs(cell.y - midY));
            if (dist > ventRange) continue;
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
