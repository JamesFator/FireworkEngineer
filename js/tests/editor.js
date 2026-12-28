// Editor-side tests: node js/tests/editor.js
import { MAT, MAT_COUNT, GRAVITY, BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT } from '../constants.js';
import { Grid } from '../grid.js';
import {
    brushOffsets, linePoints, computeLineCells, computeRingCells, computeSquareCells, shapeBox, mirrorCells, floodFill,
} from '../tools.js';
import {
    serializeDesign, parseDesign, applyDesign, DESIGN_FORMAT_VERSION, AUTOSAVE_KEY,
    autosaveDesign, loadAutosavedDesign, clearAutosavedDesign,
} from '../designIO.js';
import { History } from '../ui/history.js';
import { buildReport, burstOffset, timingWords, observe, logLine } from '../ui/report.js';
import { suite, ok, eq } from './harness.js';

suite('Editor');
const extent = (cells, k) => [Math.min(...cells.map(c => c[k])), Math.max(...cells.map(c => c[k]))];

// Grid
{
    const g = new Grid(10, 8);
    eq(g.size, 80, 'grid size');
    eq(g.getMaterial(0, 0), MAT.EMPTY, 'grid starts empty');
    ok(g.isEmpty(5, 5), 'isEmpty on an empty cell');
    ok(!g.isEmpty(-1, 0), 'out of bounds is not empty');
    eq(g.bounds(), null, 'empty grid has no bounds');
    g.setMaterial(3, 4, MAT.CARDBOARD);
    g.setMaterial(7, 6, MAT.FUSE);
    g.setMaterial(99, 0, MAT.FUSE);
    eq(g.getMaterial(3, 4), MAT.CARDBOARD, 'set and get');
    eq(g.materialId[4 * 10 + 3], MAT.CARDBOARD, 'row-major index');
    eq(g.getMaterial(99, 0), MAT.EMPTY, 'out of bounds reads empty');
    eq(JSON.stringify(g.bounds()), '{"minX":3,"minY":4,"maxX":7,"maxY":6}', 'bounds');
    ok(g.inBounds(9, 7) && !g.inBounds(10, 0) && !g.inBounds(0, 8), 'inBounds');
    g.clear();
    eq(g.bounds(), null, 'clear');
}

// Brush and line
for (const n of [1, 2, 3, 5, 9]) {
    const b = brushOffsets(n);
    const xs = b.map(p => p[0]), ys = b.map(p => p[1]);
    eq(Math.max(...xs) - Math.min(...xs) + 1, n, `brush ${n} is ${n} wide`);
    eq(Math.max(...ys) - Math.min(...ys) + 1, n, `brush ${n} is ${n} tall`);
    const s = Math.min(...xs) + Math.max(...xs);
    ok(b.every(([x, y]) => b.some(q => q[0] === s - x && q[1] === y)), `brush ${n} is symmetric`);
}
eq(brushOffsets(1).length, 1, 'size 1 is one cell');
eq(brushOffsets(2).length, 4, 'size 2 is a full 2x2');
{
    const pts = linePoints(2, 3, 9, 6);
    eq(pts[0].join(), '2,3', 'line starts at the start');
    eq(pts.at(-1).join(), '9,6', 'line ends at the end');
    ok(pts.every((p, i) => !i || Math.max(Math.abs(p[0] - pts[i - 1][0]), Math.abs(p[1] - pts[i - 1][1])) === 1), 'line has no gaps');
    const g = new Grid(20, 20);
    const cells = computeLineCells(g, 0, 5, 10, 5, 3);
    eq(new Set(cells.map(c => c.y * 20 + c.x)).size, cells.length, 'line cells are unique');
    ok(cells.every(c => g.inBounds(c.x, c.y)), 'line cells are clipped to the grid');
}

// Circle
{
    const g = new Grid(80, 80);
    for (let d = 1; d <= 40; d++) for (const t of [1, 2, 3]) {
        const cells = computeRingCells(g, 10, 10, d, t);
        const [x0, x1] = extent(cells, 'x'), [y0, y1] = extent(cells, 'y');
        const set = new Set(cells.map(c => c.y * 80 + c.x));
        const fits = x0 === 10 && x1 === 10 + d - 1 && y0 === 10 && y1 === 10 + d - 1
            && cells.every(c => set.has(c.y * 80 + 20 + d - 1 - c.x));
        if (!fits) ok(false, `ring d=${d} t=${t} fills its box and is symmetric`);
        if (d > 2 * t + 2) {
            g.clear();
            for (const c of cells) g.setMaterial(c.x, c.y, MAT.CARDBOARD);
            const mid = 10 + (d >> 1);
            if (g.getMaterial(mid, mid) !== MAT.EMPTY || !floodFill(g, mid, mid, MAT.BLACK_POWDER)) ok(false, `ring d=${d} t=${t} is closed`);
        }
    }
    ok(true, 'rings');
}

// Square
{
    const g = new Grid(50, 50);
    const cells = computeSquareCells(g, 30, 30, 10, 10, 3);
    eq(extent(cells, 'x').join(), '10,30', 'reversed corners give the same x range');
    eq(extent(cells, 'y').join(), '10,30', 'reversed corners give the same y range');
    ok(cells.every(c => Math.min(c.x - 10, 30 - c.x, c.y - 10, 30 - c.y) < 3), 'square is hollow');
    eq(cells.length, 21 * 21 - 15 * 15, 'wall is exactly 3 thick');
}

// Drag boxes and mirror
{
    let b = shapeBox('square', 10, 12, 20, 40);
    eq([b.left, b.top, b.w, b.h].join(), '10,12,11,29', 'square box');
    b = shapeBox('circle', 30, 30, 10, 18);
    eq([b.left, b.top, b.w, b.h].join(), '18,18,13,13', 'circle stays anchored where the drag began');
    b = shapeBox('square', 110, 50, 130, 60, 250);
    eq([b.left, b.w].join(), '110,30', 'mirrored square across the axis is centred');
    b = shapeBox('circle', 110, 50, 130, 60, 250);
    eq(b.left + b.w - 1, 249 - b.left, 'mirrored circle across the axis is centred');
    eq(b.w % 2, 0, 'and has an even width');
    b = shapeBox('square', 10, 10, 20, 20, 250);
    ok(!b.spans && b.w === 11, 'one-sided drags are untouched');
    const m = mirrorCells([{ x: 124, y: 3 }, { x: 125, y: 3 }, { x: 0, y: 9 }], 250);
    eq(m.length, 4, 'mirrorCells skips cells already covered');
    ok(m.some(c => c.x === 249 && c.y === 9), 'x reflects to 249 - x');
}

// Fill
{
    const g = new Grid(20, 20);
    for (const c of computeSquareCells(g, 5, 5, 15, 15, 1)) g.setMaterial(c.x, c.y, MAT.CARDBOARD);
    ok(floodFill(g, 10, 10, MAT.BLACK_POWDER), 'fills an enclosed area');
    eq(g.getMaterial(6, 6), MAT.BLACK_POWDER, 'reaches the corners');
    eq(g.getMaterial(5, 5), MAT.CARDBOARD, 'leaves the wall alone');
    ok(!floodFill(g, 10, 10, MAT.BLACK_POWDER), 'same material is a no-op');
    ok(!floodFill(g, 0, 0, MAT.CLAY), 'open space is refused');
    eq(g.getMaterial(0, 0), MAT.EMPTY, 'and nothing changes');
    ok(!floodFill(g, -1, -1, MAT.CLAY), 'out of bounds is refused');
    g.setMaterial(5, 10, MAT.EMPTY);
    ok(floodFill(g, 10, 10, MAT.EMPTY), 'fill can erase');
    ok(!floodFill(g, 10, 10, MAT.CLAY), 'a gap in the wall is refused');
    const h = new Grid(5, 5);
    h.setMaterial(0, 0, MAT.CARDBOARD);
    ok(floodFill(h, 0, 0, MAT.CLAY), 'solid parts at the grid edge can be recoloured');
}

// Undo
{
    const g = new Grid(10, 10), h = new History(60);
    h.begin(g, 'one');
    g.setMaterial(5, 5, MAT.CARDBOARD);
    ok(h.commit(g), 'commit reports a change');
    h.begin(g, 'two');
    ok(!h.commit(g), 'no-op edit leaves no step');
    eq(h.undoStack.length, 1, 'one step stored');
    eq(h.undo(g, 'two').name, 'one', 'undo restores the name');
    eq(g.getMaterial(5, 5), MAT.EMPTY, 'undo restores cells');
    eq(h.undo(g), null, 'nothing left to undo');
    eq(h.redo(g, 'one').name, 'two', 'redo restores the name');
    eq(g.getMaterial(5, 5), MAT.CARDBOARD, 'redo restores cells');
    h.undo(g);
    h.begin(g); g.setMaterial(1, 1, MAT.FUSE); h.commit(g);
    eq(h.redoStack.length, 0, 'a new edit clears redo');
    h.begin(g); g.setMaterial(2, 2, MAT.FUSE); h.cancel(g);
    eq(g.getMaterial(2, 2), MAT.EMPTY, 'cancel rolls back');
    for (let i = 0; i < 80; i++) { h.begin(g); g.setMaterial(3, 3, i % 2 ? MAT.CLAY : MAT.FUSE); h.commit(g); }
    eq(h.undoStack.length, 60, 'history is capped at 60');
}

// Save files
{
    const g = new Grid(BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT);
    for (let id = 0; id < MAT_COUNT; id++) g.setMaterial(20 + id, 30, id);
    const d = serializeDesign(g, { name: 'test' });
    eq(d.format, 'FireworkEngineerDesign', 'format tag');
    eq(d.version, DESIGN_FORMAT_VERSION, 'version');
    eq(DESIGN_FORMAT_VERSION, 1, 'format is still v1');
    eq(d.materials.length, g.size, 'cell count');
    const back = parseDesign(JSON.stringify(d));
    eq(back.meta.name, 'test', 'name survives');
    const g2 = new Grid(BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT);
    g2.setMaterial(0, 0, MAT.FIRE);
    applyDesign(g2, back);
    eq(g2.getMaterial(0, 0), MAT.EMPTY, 'apply clears old cells');
    const legacy = new Set([MAT.GAS, MAT.LAUNCHER, MAT.ASH]);
    for (let id = 0; id < MAT_COUNT; id++) {
        eq(g2.getMaterial(20 + id, 30), legacy.has(id) ? MAT.EMPTY : id, `material ${id} loads`);
    }
    applyDesign(g2, parseDesign({ width: 2, height: 2, materials: [1, 10, 200, 3] }));
    eq(g2.getMaterial(124, 124), MAT.CARDBOARD, 'small designs load centred');
    eq(g2.getMaterial(125, 124), MAT.EMPTY, 'legacy launcher cells are dropped');
    eq(g2.getMaterial(124, 125), MAT.EMPTY, 'unknown ids are dropped');
    for (const [bad, why] of [
        [{ width: 2, height: 2, materials: [1] }, 'length mismatch'],
        [{ version: 9, width: 1, height: 1, materials: [0] }, 'unknown version'],
        [{ format: 'Other', width: 1, height: 1, materials: [0] }, 'other format'],
        [{ width: 1, height: 1, materials: [-1] }, 'bad id'],
        ['not json', 'bad json'],
    ]) {
        let threw = false;
        try { parseDesign(bad); } catch { threw = true; }
        ok(threw, 'parseDesign rejects ' + why);
    }
}

// Autosave
{
    // In a browser, put the player's own autosave back afterwards.
    if (typeof process !== 'undefined' || typeof localStorage === 'undefined') {
        const store = new Map();
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
            getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k),
        } });
    }
    const keep = localStorage.getItem(AUTOSAVE_KEY);
    clearAutosavedDesign();
    eq(loadAutosavedDesign(), null, 'no autosave at first');
    const g = new Grid(BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT);
    g.setMaterial(10, 10, MAT.CARDBOARD);
    ok(autosaveDesign(g, { name: 'unit' }), 'autosave writes');
    const d = loadAutosavedDesign();
    eq(d.materials[10 + 10 * BUILD_GRID_WIDTH], MAT.CARDBOARD, 'autosave reads back');
    eq(d.meta.name, 'unit', 'autosave keeps the name');
    eq(AUTOSAVE_KEY, 'FireworkEngineer.autosave.v1', 'autosave key unchanged');
    clearAutosavedDesign();
    eq(loadAutosavedDesign(), null, 'autosave cleared');
    if (keep) localStorage.setItem(AUTOSAVE_KEY, keep);
}

// Flight report
{
    const s = { peakAltitude: 2120, maxSpeed: 12, burstAltitude: 2000, burstTick: 300, apogeeTick: null, starsLit: 40, bursts: 1, liftoffTick: 30 };
    const before = burstOffset({ ...s, burstVy: -36 * GRAVITY });
    ok(Math.abs(before + 0.6) < 1e-6, 'climb rate gives time left to the top');
    eq(timingWords(before), '0.6 s before the top', 'before');
    eq(timingWords(burstOffset({ ...s, apogeeTick: 240 })), '1.0 s after the top', 'after');
    eq(timingWords(0.05), 'Right at the top', 'on the dot');
    eq(timingWords(burstOffset({ ...s, burstTick: null })), 'No burst', 'none');
    const r = buildReport(s, { prev: { peak: 1900 } });
    eq(r.rows.find(x => x[0] === 'Vs last')[1], '+22 m', 'change against last flight');
    ok(!buildReport(s, {}).rows.some(x => x[0] === 'Vs last'), 'no comparison on the first flight');
    const pad = { ...s, liftoffTick: null, peakAltitude: 0 };
    eq(buildReport(pad, { prev: { peak: 500 } }).rows.map(r => r[0]).join(), 'Peak,Burst at,Timing,Top speed,Stars lit', 'pad bursts are not compared');
    eq(observe({ ...pad, burstTick: null, starsLit: 0 }, null), 'Never left the pad.', 'dud');
    eq(observe(pad, 0), 'Burst on the pad.', 'pad burst');
    eq(observe({ ...s, burstTick: null, starsLit: 0 }, null), 'Flew well, never burst.', 'no burst');
    ok(/poured/i.test(observe({ ...s, burstTick: null }, null)), 'a comet is not scolded for not bursting');
    ok(/poured/i.test(observe({ ...pad, burstTick: null }, null)), 'nor is a fountain');
    eq(logLine({ type: 'burst', y: -2120 }), 'Burst at 212 m', 'burst log line');
    eq(logLine({ type: 'done' }), null, 'done is not logged');
}
