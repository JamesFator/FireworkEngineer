import { MAT } from './constants.js';

export class RigidBodySystem {
    constructor(grid) {
        this.grid = grid;
        this.groups = []; // { id, cells, mass, forceX/Y, torque, velX/Y, omega, angle, fracX/Y, comX/Y, inertia }
        this.nextGroupId = 1;
    }

    update() {
        const grid = this.grid;
        const w = grid.width;
        const h = grid.height;

        grid.groupId.fill(-1);
        this.groups = [];
        this.nextGroupId = 1;

        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const i = grid.index(x, y);
                if (grid.materialId[i] === MAT.CARDBOARD && grid.groupId[i] === -1) {
                    this.floodFillGroup(x, y);
                }
            }
        }
    }

    // Only scan active region for performance
    updateRegion(minY, maxY) {
        const grid = this.grid;
        const w = grid.width;

        // Save dynamic state from old groups before regenerating
        const oldState = new Map();
        for (const group of this.groups) {
            const state = {
                velX: group.velX,
                velY: group.velY,
                fracX: group.fracX,
                fracY: group.fracY,
                angle: group.angle || 0,
                omega: group.omega || 0,
                fracAngle: group.fracAngle || 0,
                nestedArmor: !!group.nestedArmor,
                blastFuseDelay: group.blastFuseDelay,
            };
            for (const cell of group.cells) {
                oldState.set(cell.y * w + cell.x, state);
            }
        }

        for (let y = minY; y <= maxY; y++) {
            for (let x = 0; x < w; x++) {
                grid.groupId[grid.index(x, y)] = -1;
            }
        }

        this.groups = [];
        this.nextGroupId = 1;

        for (let y = minY; y <= maxY; y++) {
            for (let x = 0; x < w; x++) {
                const i = grid.index(x, y);
                if (grid.materialId[i] === MAT.CARDBOARD && grid.groupId[i] === -1) {
                    this.floodFillGroup(x, y);
                }
            }
        }

        // Restore velocities / orientation from matching old groups
        for (const group of this.groups) {
            for (const cell of group.cells) {
                const old = oldState.get(cell.y * w + cell.x);
                if (old) {
                    group.velX = old.velX;
                    group.velY = old.velY;
                    group.fracX = old.fracX;
                    group.fracY = old.fracY;
                    group.angle = old.angle;
                    group.omega = old.omega;
                    group.fracAngle = old.fracAngle;
                    if (old.nestedArmor) group.nestedArmor = true;
                    if (old.blastFuseDelay !== undefined && old.blastFuseDelay !== null) {
                        group.blastFuseDelay = old.blastFuseDelay;
                    }
                    break;
                }
            }
            this.recomputeMassProperties(group);
        }
    }

    floodFillGroup(startX, startY) {
        const grid = this.grid;
        const groupId = this.nextGroupId++;
        const cells = [];
        const stack = [[startX, startY]];

        while (stack.length > 0) {
            const [x, y] = stack.pop();
            if (!grid.inBounds(x, y)) continue;
            const i = grid.index(x, y);

            if (grid.materialId[i] !== MAT.CARDBOARD) continue;
            if (grid.groupId[i] !== -1) continue;

            grid.groupId[i] = groupId;
            cells.push({ x, y });

            stack.push([x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]);
        }

        if (cells.length > 0) {
            const group = {
                id: groupId,
                cells,
                mass: cells.length,
                forceX: 0,
                forceY: 0,
                torque: 0,
                velX: 0,
                velY: 0,
                omega: 0,
                angle: 0,
                fracAngle: 0,
                fracX: 0,
                fracY: 0,
                comX: 0,
                comY: 0,
                inertia: 1,
            };
            this.recomputeMassProperties(group);
            this.groups.push(group);
        }
    }

    // Center of mass + moment of inertia about CoM (discrete unit masses at cell centers)
    recomputeMassProperties(group) {
        const cells = group.cells;
        const n = cells.length;
        if (n === 0) {
            group.mass = 1;
            group.comX = 0;
            group.comY = 0;
            group.inertia = 1;
            return;
        }

        let sumX = 0, sumY = 0;
        for (const c of cells) {
            sumX += c.x + 0.5;
            sumY += c.y + 0.5;
        }
        const comX = sumX / n;
        const comY = sumY / n;

        let I = 0;
        for (const c of cells) {
            const rx = c.x + 0.5 - comX;
            const ry = c.y + 0.5 - comY;
            I += rx * rx + ry * ry;
        }

        group.mass = n;
        group.comX = comX;
        group.comY = comY;
        // Floor so single-cell / collinear thin rods still rotate stably
        group.inertia = Math.max(I, n * 0.5);
    }

    // Apply linear + angular impulse at a world point (for explosions hitting free bodies)
    applyImpulseAt(group, wx, wy, jx, jy) {
        this.recomputeMassProperties(group);
        group.velX += jx / group.mass;
        group.velY += jy / group.mass;
        const rx = wx - group.comX;
        const ry = wy - group.comY;
        group.omega += (rx * jy - ry * jx) / group.inertia;
    }

    // Find cells enclosed by a group. ALL cardboard acts as walls so nested
    // cardboard pods stay as separate cavities owned by their own groups.
    // virtualWalls: optional Set of (y * grid.width + x) treated as walls (nozzle seal)
    findEnclosedCells(group, virtualWalls = null) {
        const grid = this.grid;
        const enclosed = [];

        let minX = grid.width, maxX = 0, minY = grid.height, maxY = 0;
        for (const cell of group.cells) {
            if (cell.x < minX) minX = cell.x;
            if (cell.x > maxX) maxX = cell.x;
            if (cell.y < minY) minY = cell.y;
            if (cell.y > maxY) maxY = cell.y;
        }

        minX = Math.max(0, minX - 1);
        maxX = Math.min(grid.width - 1, maxX + 1);
        minY = Math.max(0, minY - 1);
        maxY = Math.min(grid.height - 1, maxY + 1);

        const bbW = maxX - minX + 1;
        const bbH = maxY - minY + 1;
        const visited = new Uint8Array(bbW * bbH);

        const stack = [];
        for (let x = minX; x <= maxX; x++) {
            stack.push([x, minY], [x, maxY]);
        }
        for (let y = minY; y <= maxY; y++) {
            stack.push([minX, y], [maxX, y]);
        }

        while (stack.length > 0) {
            const [x, y] = stack.pop();
            if (x < minX || x > maxX || y < minY || y > maxY) continue;

            const vi = (y - minY) * bbW + (x - minX);
            if (visited[vi]) continue;

            const gi = grid.index(x, y);
            // Any cardboard is a wall (supports nested sub-shells)
            if (grid.materialId[gi] === MAT.CARDBOARD) continue;
            if (virtualWalls && virtualWalls.has(y * grid.width + x)) continue;

            visited[vi] = 1;
            stack.push([x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]);
        }

        // Non-visited non-cardboard inside BB is enclosed — but only attribute
        // a cell to this group if it is bounded by THIS group's cardboard
        // (touches this group orthogonally through the cavity, or is inside
        // the group's hull). We accept any non-visited non-cardboard in BB
        // that cannot reach outside; nested pod interiors are walled off by
        // their own cardboard so they stay unvisited for the outer flood too.
        // Attribute pod interiors to the pod by requiring the enclosing cavity
        // to be adjacent to this group's cells when we tag in simulation.
        // Here we return all sealed cavities in the BB; simulation assigns
        // ownership by which group's walls bound them.
        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                const vi = (y - minY) * bbW + (x - minX);
                if (visited[vi]) continue;

                const gi = grid.index(x, y);
                if (grid.materialId[gi] !== MAT.CARDBOARD) {
                    enclosed.push({ x, y });
                }
            }
        }

        // Keep only cells that belong to cavities adjacent to this group's walls
        return this.filterEnclosedByGroup(group, enclosed);
    }

    // Drop cavities that are sealed by some other cardboard body and never
    // touch this group's cardboard (nested pod interiors).
    filterEnclosedByGroup(group, enclosed) {
        if (enclosed.length === 0) return enclosed;
        const grid = this.grid;
        const w = grid.width;
        const groupId = group.id;
        const enclosedSet = new Set(enclosed.map(c => c.y * w + c.x));
        const keep = new Set();

        // BFS from cells adjacent to this group's cardboard into enclosed set
        const queue = [];
        for (const cell of group.cells) {
            const neighbors = [
                [cell.x - 1, cell.y], [cell.x + 1, cell.y],
                [cell.x, cell.y - 1], [cell.x, cell.y + 1],
            ];
            for (const [nx, ny] of neighbors) {
                const key = ny * w + nx;
                if (enclosedSet.has(key) && !keep.has(key)) {
                    keep.add(key);
                    queue.push({ x: nx, y: ny });
                }
            }
        }

        while (queue.length > 0) {
            const c = queue.shift();
            const neighbors = [
                [c.x - 1, c.y], [c.x + 1, c.y],
                [c.x, c.y - 1], [c.x, c.y + 1],
            ];
            for (const [nx, ny] of neighbors) {
                const key = ny * w + nx;
                if (enclosedSet.has(key) && !keep.has(key)) {
                    keep.add(key);
                    queue.push({ x: nx, y: ny });
                }
            }
        }

        return enclosed.filter(c => keep.has(c.y * w + c.x));
    }

    // Nested cardboard pods strictly inside this group's hull ride as cargo.
    // Without this, moveGroup treats pod walls as obstacles and the carrier cannot lift.
    findPassengerGroups(parent) {
        if (!parent.cells || parent.cells.length === 0) return [];
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const c of parent.cells) {
            if (c.x < minX) minX = c.x;
            if (c.x > maxX) maxX = c.x;
            if (c.y < minY) minY = c.y;
            if (c.y > maxY) maxY = c.y;
        }
        const passengers = [];
        for (const other of this.groups) {
            if (other.id === parent.id || other.detonated) continue;
            if (!other.cells || other.cells.length === 0) continue;
            // Strictly inside parent BB (not on the outer wall ring)
            let inside = true;
            for (const c of other.cells) {
                if (c.x <= minX || c.x >= maxX || c.y <= minY || c.y >= maxY) {
                    inside = false;
                    break;
                }
            }
            if (inside) {
                // Inner cardboard rides as cargo and keeps nestedArmor after release
                // so pods outlast the outer blast (heat/rupture resistance).
                other.isCargo = true;
                other.nestedArmor = true;
                passengers.push(other);
            }
        }
        return passengers;
    }

    // Move a rigid body group by integer steps (dx, dy)
    // Exterior face nozzle gap → virtual wall keys (so open tubes keep an interior).
    // Mirrors PressureSystem.detectNozzleExteriorFaces: gap on any AABB face.
    nozzleVirtualWalls(group) {
        const grid = this.grid;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const cell of group.cells) {
            if (cell.x < minX) minX = cell.x;
            if (cell.x > maxX) maxX = cell.x;
            if (cell.y < minY) minY = cell.y;
            if (cell.y > maxY) maxY = cell.y;
        }
        if (!Number.isFinite(minX)) return null;

        const bottom = new Set(), top = new Set(), left = new Set(), right = new Set();
        for (const cell of group.cells) {
            if (cell.y === maxY) bottom.add(cell.x);
            if (cell.y === minY) top.add(cell.x);
            if (cell.x === minX) left.add(cell.y);
            if (cell.x === maxX) right.add(cell.y);
        }

        const w = grid.width;
        const faces = [];
        const pushFace = (occupied, prefer, makeKey) => {
            if (occupied.size < 2) return;
            let spanMin = Infinity, spanMax = -Infinity;
            for (const v of occupied) {
                if (v < spanMin) spanMin = v;
                if (v > spanMax) spanMax = v;
            }
            const walls = new Set();
            let gaps = 0;
            for (let v = spanMin; v <= spanMax; v++) {
                if (!occupied.has(v)) { walls.add(makeKey(v)); gaps++; }
            }
            if (gaps > 0) faces.push({ gaps, walls, prefer });
        };
        pushFace(bottom, 0, (x) => maxY * w + x);
        pushFace(top, 1, (x) => minY * w + x);
        pushFace(left, 2, (y) => y * w + minX);
        pushFace(right, 3, (y) => y * w + maxX);
        if (faces.length === 0) return null;
        faces.sort((a, b) => (b.gaps - a.gaps) || (a.prefer - b.prefer));
        return faces[0].walls;
    }

    moveGroup(group, dx, dy) {
        if (dx === 0 && dy === 0) return true;

        const grid = this.grid;
        const w = grid.width;
        const virtualWalls = this.nozzleVirtualWalls(group);
        const enclosed = this.findEnclosedCells(group, virtualWalls);
        group.enclosedCells = enclosed;
        const passengers = this.findPassengerGroups(group);

        // Dedupe carrier walls + enclosed + nested pod cells/interiors
        const cellMap = new Map();
        const addCell = (c) => { cellMap.set(c.y * w + c.x, c); };
        for (const c of group.cells) addCell(c);
        for (const c of enclosed) addCell(c);
        for (const p of passengers) {
            for (const c of p.cells) addCell(c);
            const penc = p.enclosedCells || this.findEnclosedCells(p);
            p.enclosedCells = penc;
            for (const c of penc) addCell(c);
        }
        const allCells = [...cellMap.values()];

        for (const cell of allCells) {
            const nx = cell.x + dx;
            const ny = cell.y + dy;
            if (!grid.inBounds(nx, ny)) return false;

            const ni = grid.index(nx, ny);
            const nMatId = grid.materialId[ni];

            // FIRE is ephemeral burn residue — must not pin rigid bodies in mid-air
            if (nMatId !== MAT.EMPTY && nMatId !== MAT.GAS && nMatId !== MAT.FIRE) {
                if (!cellMap.has(ny * w + nx)) return false;
            }
        }

        if (dy < 0) {
            allCells.sort((a, b) => a.y - b.y);
        } else if (dy > 0) {
            allCells.sort((a, b) => b.y - a.y);
        }
        if (dx < 0) {
            allCells.sort((a, b) => a.x - b.x);
        } else if (dx > 0) {
            allCells.sort((a, b) => b.x - a.x);
        }

        const movingSet = cellMap;
        for (const cell of allCells) {
            const nx = cell.x + dx;
            const ny = cell.y + dy;
            const ni = grid.index(nx, ny);
            const destMat = grid.materialId[ni];
            if ((destMat === MAT.GAS || destMat === MAT.FIRE) && !movingSet.has(ny * w + nx)) {
                grid.materialId[ni] = MAT.EMPTY;
                grid.temperature[ni] = 0;
                grid.lifetime[ni] = 0;
            }
        }

        const cellData = allCells.map(cell => {
            const si = grid.index(cell.x, cell.y);
            const data = {
                matId: grid.materialId[si],
                temp: grid.temperature[si],
                pressure: grid.pressure[si],
                lifetime: grid.lifetime[si],
                velX: grid.velocityX[si],
                velY: grid.velocityY[si],
                gid: grid.groupId[si],
                dx: cell.x + dx,
                dy: cell.y + dy,
            };
            grid.materialId[si] = MAT.EMPTY;
            grid.temperature[si] = 0;
            grid.pressure[si] = 0;
            grid.lifetime[si] = 0;
            grid.velocityX[si] = 0;
            grid.velocityY[si] = 0;
            grid.groupId[si] = -1;
            return data;
        });

        for (const data of cellData) {
            const di = grid.index(data.dx, data.dy);
            grid.materialId[di] = data.matId;
            grid.temperature[di] = data.temp;
            grid.pressure[di] = data.pressure;
            grid.lifetime[di] = data.lifetime;
            grid.velocityX[di] = data.velX;
            grid.velocityY[di] = data.velY;
            grid.groupId[di] = data.gid;
        }

        for (const cell of group.cells) {
            cell.x += dx;
            cell.y += dy;
        }
        if (group.enclosedCells) {
            for (const cell of group.enclosedCells) {
                cell.x += dx;
                cell.y += dy;
            }
        }
        group.comX += dx;
        group.comY += dy;

        // Translate nested passengers with the carrier and match kinematics
        for (const p of passengers) {
            for (const cell of p.cells) {
                cell.x += dx;
                cell.y += dy;
            }
            if (p.enclosedCells) {
                for (const cell of p.enclosedCells) {
                    cell.x += dx;
                    cell.y += dy;
                }
            }
            p.comX += dx;
            p.comY += dy;
            p.velX = group.velX;
            p.velY = group.velY;
            p.fracX = group.fracX;
            p.fracY = group.fracY;
        }

        return true;
    }

    // Rotate group cells around CoM by dAngle (radians), rematerializing onto the grid.
    // Returns false if blocked by foreign material / OOB.
    rotateGroup(group, dAngle) {
        if (Math.abs(dAngle) < 1e-8) return true;

        const grid = this.grid;
        this.recomputeMassProperties(group);
        const comX = group.comX;
        const comY = group.comY;
        const cos = Math.cos(dAngle);
        const sin = Math.sin(dAngle);

        const enclosed = group.enclosedCells || this.findEnclosedCells(group);
        const allCells = [...group.cells, ...enclosed];
        if (allCells.length === 0) return true;

        // Snapshot source data + continuous target, then round
        const items = allCells.map(cell => {
            const si = grid.index(cell.x, cell.y);
            const rx = cell.x + 0.5 - comX;
            const ry = cell.y + 0.5 - comY;
            const nx = comX + rx * cos - ry * sin;
            const ny = comY + rx * sin + ry * cos;
            return {
                ox: cell.x,
                oy: cell.y,
                fx: nx - 0.5,
                fy: ny - 0.5,
                tx: Math.round(nx - 0.5),
                ty: Math.round(ny - 0.5),
                matId: grid.materialId[si],
                temp: grid.temperature[si],
                pressure: grid.pressure[si],
                lifetime: grid.lifetime[si],
                velX: grid.velocityX[si],
                velY: grid.velocityY[si],
                gid: grid.groupId[si],
                isCardboard: grid.materialId[si] === MAT.CARDBOARD,
            };
        });

        // If nothing actually changes grid cell, skip write
        let anyMove = false;
        for (const it of items) {
            if (it.tx !== it.ox || it.ty !== it.oy) {
                anyMove = true;
                break;
            }
        }
        if (!anyMove) return true;

        // Strict 1:1 mapping — no neighborhood scattering (that opens wall holes).
        // If two cells round to the same target, abort the rotation this frame.
        const claimed = new Set();
        const movingKeys = new Set(items.map(it => it.oy * grid.width + it.ox));

        for (const it of items) {
            if (!grid.inBounds(it.tx, it.ty)) return false;
            const key = it.ty * grid.width + it.tx;
            if (claimed.has(key)) return false;
            claimed.add(key);
        }

        // External collision: destination must be empty/gas or part of moving set
        for (const it of items) {
            const ni = grid.index(it.tx, it.ty);
            const nMat = grid.materialId[ni];
            const destKey = it.ty * grid.width + it.tx;
            if (nMat !== MAT.EMPTY && nMat !== MAT.GAS && nMat !== MAT.FIRE && !movingKeys.has(destKey)) {
                return false;
            }
        }

        // Clear gas at destinations outside moving set
        for (const it of items) {
            const ni = grid.index(it.tx, it.ty);
            const destKey = it.ty * grid.width + it.tx;
            const destMat = grid.materialId[ni];
            if ((destMat === MAT.GAS || destMat === MAT.FIRE) && !movingKeys.has(destKey)) {
                grid.materialId[ni] = MAT.EMPTY;
                grid.temperature[ni] = 0;
                grid.lifetime[ni] = 0;
            }
        }

        // Clear sources
        for (const it of items) {
            const si = grid.index(it.ox, it.oy);
            grid.materialId[si] = MAT.EMPTY;
            grid.temperature[si] = 0;
            grid.pressure[si] = 0;
            grid.lifetime[si] = 0;
            grid.velocityX[si] = 0;
            grid.velocityY[si] = 0;
            grid.groupId[si] = -1;
        }

        // Write destinations
        for (const it of items) {
            const di = grid.index(it.tx, it.ty);
            grid.materialId[di] = it.matId;
            grid.temperature[di] = it.temp;
            grid.pressure[di] = it.pressure;
            grid.lifetime[di] = it.lifetime;
            grid.velocityX[di] = it.velX;
            grid.velocityY[di] = it.velY;
            grid.groupId[di] = it.gid;
        }

        // Update group cell lists
        group.cells = items.filter(it => it.isCardboard).map(it => ({ x: it.tx, y: it.ty }));
        if (group.enclosedCells) {
            group.enclosedCells = items.filter(it => !it.isCardboard).map(it => ({ x: it.tx, y: it.ty }));
        }

        this.recomputeMassProperties(group);
        return true;
    }

    // Apply accumulated forces + torques; integrate translation and rotation
    applyForces() {
        // Nested pods are cargo: skip independent integration (carrier moveGroup hauls them)
        const carriedIds = new Set();
        for (const group of this.groups) {
            if (group.detonated) continue;
            for (const p of this.findPassengerGroups(group)) {
                carriedIds.add(p.id);
                p.velX = group.velX;
                p.velY = group.velY;
                p.fracX = group.fracX;
                p.fracY = group.fracY;
                p.forceX = 0;
                p.forceY = 0;
                p.torque = 0;
            }
        }

        for (const group of this.groups) {
            if (carriedIds.has(group.id)) continue;

            this.recomputeMassProperties(group);

            const ax = group.forceX / group.mass;
            const ay = group.forceY / group.mass;
            group.velX += ax;
            group.velY += ay;

            const alpha = group.torque / group.inertia;
            group.omega += alpha;

            // Light damping
            group.velX *= 0.999;
            group.velY *= 0.999;
            group.omega *= 0.999;

            // Translation
            group.fracX += group.velX;
            group.fracY += group.velY;

            const dx = Math.trunc(group.fracX);
            const dy = Math.trunc(group.fracY);

            if (dx !== 0 || dy !== 0) {
                const moved = this.moveGroup(group, dx, dy);
                if (moved) {
                    group.fracX -= dx;
                    group.fracY -= dy;
                } else {
                    // Resolve axes separately so a horizontal block cannot cancel gravity
                    if (dx !== 0) {
                        if (this.moveGroup(group, dx, 0)) group.fracX -= dx;
                        else { group.velX = 0; group.fracX = 0; }
                    }
                    if (dy !== 0) {
                        if (this.moveGroup(group, 0, dy)) group.fracY -= dy;
                        else { group.velY = 0; group.fracY = 0; }
                    }
                }
            }

            // Rotation pose (continuous): integrate angle/omega for body-frame
            // thrust and ω×r eject. Grid rematerialization is opt-in via
            // group.rasterizeRotation — default off because naive rasterization
            // opens holes in thin sealed walls. rotateGroup() remains available
            // for tests / future template-based baking.
            // Visual-only rotate (no rematerialize): launch camera uses ImageData
            // (cellW < 2), so fillRect rotate wouldn't show during ascent. Plan:
            // cache each body's cells to an offscreen canvas, blit with
            // ctx.rotate(angle) around CoM; physics stays on unrotated grid.
            const dAngle = group.omega;
            group.angle = (group.angle || 0) + dAngle;
            group.fracAngle = (group.fracAngle || 0) + dAngle;

            if (group.rasterizeRotation) {
                let maxR = 0;
                for (const c of group.cells) {
                    const r = Math.hypot(c.x + 0.5 - group.comX, c.y + 0.5 - group.comY);
                    if (r > maxR) maxR = r;
                }
                const pendingArc = Math.abs(group.fracAngle) * Math.max(maxR, 1);
                if (pendingArc >= 0.55) {
                    const rot = group.fracAngle;
                    const rotated = this.rotateGroup(group, rot);
                    if (rotated) group.fracAngle = 0;
                    else { group.omega *= 0.5; group.fracAngle = 0; }
                }
            }

            group.forceX = 0;
            group.forceY = 0;
            group.torque = 0;
        }
    }
}
