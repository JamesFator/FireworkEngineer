// Shape computation and flood fill algorithms
// Separated from UI for testability

/**
 * Compute cells for a circle outline (ring) shape.
 * The drag distance defines the outer radius; thickness goes inward.
 */
export function computeCircleCells(grid, cx, cy, radius, thickness) {
    const cells = [];
    const outerR = radius;
    const innerR = Math.max(0, radius - thickness);

    for (let dy = -outerR - 1; dy <= outerR + 1; dy++) {
        for (let dx = -outerR - 1; dx <= outerR + 1; dx++) {
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist >= innerR - 0.5 && dist <= outerR + 0.5) {
                const x = cx + dx, y = cy + dy;
                if (grid.inBounds(x, y)) {
                    cells.push({ x, y });
                }
            }
        }
    }
    return cells;
}

/**
 * Compute cells for a rectangle outline shape.
 * Corners define the outer boundary; thickness goes inward.
 */
export function computeSquareCells(grid, x1, y1, x2, y2, thickness) {
    const cells = [];
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);

    for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
            const insideInner = x >= minX + thickness && x <= maxX - thickness &&
                               y >= minY + thickness && y <= maxY - thickness;
            if (!insideInner && grid.inBounds(x, y)) {
                cells.push({ x, y });
            }
        }
    }
    return cells;
}

/**
 * Flood-fill an enclosed region of the grid.
 * Replaces connected cells matching the clicked material with fillMat.
 * Returns false (no modification) if the region touches any grid edge.
 */
export function floodFill(grid, startX, startY, fillMat) {
    if (!grid.inBounds(startX, startY)) return false;

    const targetMat = grid.getMaterial(startX, startY);
    if (targetMat === fillMat) return false;

    const visited = new Uint8Array(grid.size);
    const queue = [startX, startY]; // flat pairs
    const cells = []; // flat pairs
    let head = 0;
    let touchedEdge = false;

    visited[grid.index(startX, startY)] = 1;

    while (head < queue.length) {
        const x = queue[head++];
        const y = queue[head++];

        // If any cell in the region touches the grid edge, it's not enclosed
        if (x === 0 || x === grid.width - 1 || y === 0 || y === grid.height - 1) {
            touchedEdge = true;
            break;
        }

        cells.push(x, y);

        for (const [ndx, ndy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
            const nx = x + ndx, ny = y + ndy;
            if (grid.inBounds(nx, ny)) {
                const ni = grid.index(nx, ny);
                if (!visited[ni] && grid.materialId[ni] === targetMat) {
                    visited[ni] = 1;
                    queue.push(nx, ny);
                }
            }
        }
    }

    if (touchedEdge) return false;

    for (let i = 0; i < cells.length; i += 2) {
        grid.setMaterial(cells[i], cells[i + 1], fillMat);
    }
    return true;
}
