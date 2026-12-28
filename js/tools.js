// Drawing geometry and flood fill, kept free of DOM code so node can test it.
import { MAT } from './constants.js';

/**
 * Cell offsets for a round brush `size` cells across. Even sizes put the extra
 * cell up and left of the cursor cell.
 */
export function brushOffsets(size) {
    const r = size / 2;
    const lo = -Math.floor(size / 2);
    const mid = lo + (size - 1) / 2;
    // The small cut keeps 3 a plus shape and stops flat single-cell nubs on bigger sizes.
    const lim = size <= 2 ? Infinity : (r * r) - (size === 3 ? 1 : 0.2 * size);
    const out = [];
    for (let y = lo; y < lo + size; y++) {
        for (let x = lo; x < lo + size; x++) {
            const dx = x - mid, dy = y - mid;
            if (dx * dx + dy * dy <= lim) out.push([x, y]);
        }
    }
    return out;
}

/** Bresenham line, end points included. */
export function linePoints(x0, y0, x1, y1) {
    const points = [];
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    for (;;) {
        points.push([x0, y0]);
        if (x0 === x1 && y0 === y1) return points;
        const e2 = 2 * err;
        if (e2 > -dy) { err -= dy; x0 += sx; }
        if (e2 < dx) { err += dx; y0 += sy; }
    }
}

/** Unique in-bounds cells covered by dragging a brush along a line. */
export function computeLineCells(grid, x0, y0, x1, y1, size) {
    const seen = new Set();
    const cells = [];
    const brush = brushOffsets(size);
    for (const [px, py] of linePoints(x0, y0, x1, y1)) {
        for (const [ox, oy] of brush) {
            const x = px + ox, y = py + oy;
            if (!grid.inBounds(x, y)) continue;
            const i = grid.index(x, y);
            if (seen.has(i)) continue;
            seen.add(i);
            cells.push({ x, y });
        }
    }
    return cells;
}

/**
 * Ring whose outer edge is `diameter` cells across, with its bounding box's top
 * left cell at (left, top). Even diameters give even-width, symmetric circles.
 */
export function computeRingCells(grid, left, top, diameter, thickness) {
    const cells = [];
    const r = diameter / 2;
    const inner = r - thickness;
    const c = (diameter - 1) / 2;
    for (let j = 0; j < diameter; j++) {
        for (let i = 0; i < diameter; i++) {
            const dist = Math.hypot(i - c, j - c);
            if (dist <= r && (dist > inner || inner <= 0) && grid.inBounds(left + i, top + j)) {
                cells.push({ x: left + i, y: top + j });
            }
        }
    }
    return cells;
}

/** Rectangle outline. Corners are the outer edge, thickness goes inward. */
export function computeSquareCells(grid, x1, y1, x2, y2, thickness) {
    const cells = [];
    const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
    for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
            const inside = x >= minX + thickness && x <= maxX - thickness &&
                           y >= minY + thickness && y <= maxY - thickness;
            if (!inside && grid.inBounds(x, y)) cells.push({ x, y });
        }
    }
    return cells;
}

/**
 * Turn a drag from (x1,y1) to (x2,y2) into the shape's bounding box. With mirror
 * on, a drag that crosses the centre line snaps to a box centred on it, so one
 * clean shape comes out instead of two overlapping copies.
 */
export function shapeBox(tool, x1, y1, x2, y2, mirrorWidth = 0) {
    let spans = false;
    if (mirrorWidth) {
        const half = mirrorWidth / 2;
        spans = (x1 < half) !== (x2 < half);
        if (spans) x2 = mirrorWidth - 1 - x1;
    }
    let w = Math.abs(x2 - x1) + 1, h = Math.abs(y2 - y1) + 1;
    let left = Math.min(x1, x2), top = Math.min(y1, y2);
    if (tool === 'circle') {
        let d = Math.min(w, h);
        if (spans) {
            if ((d ^ mirrorWidth) & 1) d = Math.max(1, d - 1);
            if (d < 1 || ((d ^ mirrorWidth) & 1)) d++;
            left = (mirrorWidth - d) / 2;
        } else if (x2 < x1) left = x1 - d + 1;
        if (y2 < y1) top = y1 - d + 1;
        w = h = d;
    }
    return { left, top, w, h, spans };
}

/** Cells plus their reflection about the vertical centre line, without duplicates. */
export function mirrorCells(cells, width) {
    const seen = new Set(cells.map(c => c.y * width + c.x));
    const out = cells.slice();
    for (const c of cells) {
        const x = width - 1 - c.x;
        if (!seen.has(c.y * width + x)) out.push({ x, y: c.y });
    }
    return out;
}

/**
 * Replace the connected area under the start cell with fillMat.
 * Returns false and changes nothing when the start is out of bounds, already
 * that material, or an empty area that is open to the edge of the grid.
 */
export function floodFill(grid, startX, startY, fillMat) {
    if (!grid.inBounds(startX, startY)) return false;
    const { width: w, height: h, materialId: mat } = grid;
    const start = startY * w + startX;
    const target = mat[start];
    if (target === fillMat) return false;

    const visited = new Uint8Array(grid.size);
    const queue = [start];
    visited[start] = 1;
    for (let head = 0; head < queue.length; head++) {
        const i = queue[head];
        const x = i % w, y = (i - x) / w;
        const l = x > 0, r = x < w - 1, u = y > 0, d = y < h - 1;
        if (target === MAT.EMPTY && !(l && r && u && d)) return false;
        if (l && !visited[i - 1] && mat[i - 1] === target) { visited[i - 1] = 1; queue.push(i - 1); }
        if (r && !visited[i + 1] && mat[i + 1] === target) { visited[i + 1] = 1; queue.push(i + 1); }
        if (u && !visited[i - w] && mat[i - w] === target) { visited[i - w] = 1; queue.push(i - w); }
        if (d && !visited[i + w] && mat[i + w] === target) { visited[i + w] = 1; queue.push(i + w); }
    }
    for (const i of queue) mat[i] = fillMat;
    return true;
}
