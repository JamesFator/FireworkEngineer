import { MAT } from './constants.js';

export class RigidBodySystem {
    constructor(grid) {
        this.grid = grid;
        this.groups = []; // Array of { id, cells: [{x,y}], mass, forceX, forceY, velX, velY, fracX, fracY }
        this.nextGroupId = 1;
    }

    // Detect connected components of cardboard cells
    update() {
        const grid = this.grid;
        const w = grid.width;
        const h = grid.height;

        // Reset group IDs
        grid.groupId.fill(-1);
        this.groups = [];
        this.nextGroupId = 1;

        // Flood-fill to find connected cardboard groups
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

        // Save velocities from old groups before regenerating
        const oldVels = new Map();
        for (const group of this.groups) {
            const vel = { velX: group.velX, velY: group.velY, fracX: group.fracX, fracY: group.fracY };
            for (const cell of group.cells) {
                oldVels.set(cell.y * w + cell.x, vel);
            }
        }

        // Reset group IDs in region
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

        // Restore velocities from matching old groups
        for (const group of this.groups) {
            for (const cell of group.cells) {
                const old = oldVels.get(cell.y * w + cell.x);
                if (old) {
                    group.velX = old.velX;
                    group.velY = old.velY;
                    group.fracX = old.fracX;
                    group.fracY = old.fracY;
                    break;
                }
            }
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
            this.groups.push({
                id: groupId,
                cells,
                mass: cells.length,
                forceX: 0,
                forceY: 0,
                velX: 0,
                velY: 0,
                fracX: 0, // fractional position accumulator
                fracY: 0,
            });
        }
    }

    // Find cells enclosed by a specific group (non-cardboard cells fully surrounded by this group)
    // virtualWalls: optional Set of (y * grid.width + x) positions to treat as walls (e.g. nozzle sealing)
    findEnclosedCells(group, virtualWalls = null) {
        const grid = this.grid;
        const groupId = group.id;
        const enclosed = [];

        // Find bounding box of the group
        let minX = grid.width, maxX = 0, minY = grid.height, maxY = 0;
        for (const cell of group.cells) {
            if (cell.x < minX) minX = cell.x;
            if (cell.x > maxX) maxX = cell.x;
            if (cell.y < minY) minY = cell.y;
            if (cell.y > maxY) maxY = cell.y;
        }

        // Expand bounding box by 1
        minX = Math.max(0, minX - 1);
        maxX = Math.min(grid.width - 1, maxX + 1);
        minY = Math.max(0, minY - 1);
        maxY = Math.min(grid.height - 1, maxY + 1);

        // Flood fill from edges of bounding box to find "outside" cells
        const bbW = maxX - minX + 1;
        const bbH = maxY - minY + 1;
        const visited = new Uint8Array(bbW * bbH);

        const stack = [];

        // Seed from edges of bounding box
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
            // Cardboard of this group is a wall — don't pass through
            if (grid.materialId[gi] === MAT.CARDBOARD && grid.groupId[gi] === groupId) continue;
            // Virtual walls (e.g. nozzle gap sealed for enclosure detection)
            if (virtualWalls && virtualWalls.has(y * grid.width + x)) continue;

            visited[vi] = 1;
            stack.push([x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]);
        }

        // Any non-visited, non-cardboard cell inside the bounding box is enclosed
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

        return enclosed;
    }

    // Move a rigid body group by integer steps (dx, dy)
    moveGroup(group, dx, dy) {
        if (dx === 0 && dy === 0) return true;

        const grid = this.grid;

        // Find enclosed cells that should move with the group
        const enclosed = group.enclosedCells || this.findEnclosedCells(group);

        // All cells that need to move: cardboard + enclosed contents
        const allCells = [...group.cells, ...enclosed];

        // Check if destination is clear for all cells
        for (const cell of allCells) {
            const nx = cell.x + dx;
            const ny = cell.y + dy;
            if (!grid.inBounds(nx, ny)) return false;

            const ni = grid.index(nx, ny);
            const nMatId = grid.materialId[ni];

            // Destination must be empty, gas, or part of the same moving set
            if (nMatId !== MAT.EMPTY && nMatId !== MAT.GAS) {
                // Check if it's one of our own cells
                const isOurs = allCells.some(c => c.x === nx && c.y === ny);
                if (!isOurs) return false;
            }
        }

        // Sort cells for correct move order
        // If moving up (dy < 0), process top-to-bottom
        // If moving down (dy > 0), process bottom-to-top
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

        // Clear gas at destination (only if the destination cell is NOT part of the moving set)
        const movingSet = new Set(allCells.map(c => c.y * grid.width + c.x));
        for (const cell of allCells) {
            const nx = cell.x + dx;
            const ny = cell.y + dy;
            const ni = grid.index(nx, ny);
            if (grid.materialId[ni] === MAT.GAS && !movingSet.has(ny * grid.width + nx)) {
                grid.materialId[ni] = MAT.EMPTY;
                grid.temperature[ni] = 0;
                grid.lifetime[ni] = 0;
            }
        }

        // Move cells: first clear source, collect data, then write destination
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
            // Clear source
            grid.materialId[si] = MAT.EMPTY;
            grid.temperature[si] = 0;
            grid.pressure[si] = 0;
            grid.lifetime[si] = 0;
            grid.velocityX[si] = 0;
            grid.velocityY[si] = 0;
            grid.groupId[si] = -1;
            return data;
        });

        // Write to destination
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

        // Update cell positions in the group
        for (const cell of group.cells) {
            cell.x += dx;
            cell.y += dy;
        }

        return true;
    }

    // Apply accumulated forces to move groups
    applyForces() {
        for (const group of this.groups) {
            // F = ma, a = F/m, v += a
            const ax = group.forceX / group.mass;
            const ay = group.forceY / group.mass;
            group.velX += ax;
            group.velY += ay;

            // Apply damping (very light — heavy damping kills momentum)
            group.velX *= 0.999;
            group.velY *= 0.999;

            // Accumulate fractional movement
            group.fracX += group.velX;
            group.fracY += group.velY;

            // Move by integer steps
            const dx = Math.trunc(group.fracX);
            const dy = Math.trunc(group.fracY);

            if (dx !== 0 || dy !== 0) {
                const moved = this.moveGroup(group, dx, dy);
                if (moved) {
                    group.fracX -= dx;
                    group.fracY -= dy;
                } else {
                    // Blocked — kill velocity in blocked direction
                    if (dx !== 0) { group.velX = 0; group.fracX = 0; }
                    if (dy !== 0) { group.velY = 0; group.fracY = 0; }
                }
            }

            // Reset forces for next tick
            group.forceX = 0;
            group.forceY = 0;
        }
    }
}
