import { MAT, BUILD_GRID_WIDTH } from '../constants.js';
import {
    brushOffsets, linePoints, computeLineCells, computeRingCells, computeSquareCells, shapeBox, mirrorCells, floodFill,
} from '../tools.js';
import {
    serializeDesign, parseDesign, applyDesign, downloadDesign, pickDesignFile, autosaveDesign, loadAutosavedDesign,
    DESIGN_FILE_EXTENSION,
} from '../designIO.js';
import { History } from './history.js';

export const SIZES = [1, 2, 3, 5, 9];
const SHAPES = new Set(['line', 'circle', 'square']);
const ANALYZE_DELAY = 120;
const AUTOSAVE_DELAY = 400;

/** Drawing state and pointer input for the build grid. The panels subscribe via `onChange`. */
export class Editor {
    constructor(game, analyze) {
        this.game = game;
        this.grid = game.buildGrid;
        this.analyze = analyze;
        this.tool = 'brush';
        this.material = MAT.CARDBOARD;
        this.size = 3;
        this.mirror = false;
        this.showOverlay = false;
        this.name = 'Untitled';
        this.history = new History();
        this.gridVersion = 1;
        this.cursor = { x: 0, y: 0, visible: false };
        this.erasing = false;
        this.panning = false;
        this.preview = null;    // { cells, w, h } while dragging a shape
        this.analysis = null;
        this.chambers = [];     // [{ chamber, body, label }]
        this.hoverChamber = null;
        this.onChange = () => {};    // what: 'state' | 'history' | 'analysis' | 'name'
        this.onToast = () => {};
        this._bind(game.canvas);
        addEventListener('beforeunload', () => this.flushAutosave());
    }

    get active() { return this.game.phase === 'design'; }
    get overlay() { return this.game.overlay; }
    get mirrorWidth() { return this.mirror ? BUILD_GRID_WIDTH : 0; }

    // --- state ---------------------------------------------------------------
    setTool(tool) {
        this.cancel();
        this.tool = tool;
        this._state();
    }

    setMaterial(id) {
        this.material = id;
        if (this.tool === 'eraser') this.tool = 'brush';
        this._state();
    }

    setSize(size) { this.size = size; this._state(); }
    stepSize(d) {
        this.setSize(SIZES[Math.max(0, Math.min(SIZES.length - 1, SIZES.indexOf(this.size) + d))]);
    }
    toggleMirror() { this.mirror = !this.mirror; this._state(); }
    toggleOverlay() { this.showOverlay = !this.showOverlay; this._state(); }
    setHover(chamber) { this.hoverChamber = chamber; this.overlay.dirty = true; }

    setName(name) {
        name = (name || '').trim().slice(0, 24) || 'Untitled';
        if (name !== this.name) { this.name = name; this._queueAutosave(); }
        this.onChange('name');
    }

    _state() {
        this.overlay.dirty = true;
        this.onChange('state');
    }

    // --- edits ---------------------------------------------------------------
    /** Run fn as one undoable step. */
    edit(fn) {
        if (!this.active) return false;
        this.cancel();
        this.history.begin(this.grid, this.name);
        fn(this.grid);
        return this._commit();
    }

    _commit() {
        const changed = this.history.commit(this.grid);
        if (changed) this.touch();
        this.onChange('history');
        return changed;
    }

    /** The grid changed: redraw now, analyse and save once the hand stops. */
    touch() {
        this.gridVersion++;
        this.overlay.dirty = true;
        clearTimeout(this._analyzeTimer);
        this._analyzeTimer = setTimeout(() => this.runAnalysis(), ANALYZE_DELAY);
        this._queueAutosave();
    }

    runAnalysis() {
        clearTimeout(this._analyzeTimer);
        try {
            this.analysis = this.analyze(this.grid);
        } catch (err) {
            console.error('Design analysis failed:', err);
            this.analysis = null;
        }
        this.hoverChamber = null;
        this.chambers = [];
        for (const body of this.analysis?.bodies ?? []) {
            for (const chamber of body.chambers) {
                const n = this.chambers.length;
                this.chambers.push({ chamber, body, label: n < 26 ? String.fromCharCode(65 + n) : '' });
            }
        }
        this.overlay.dirty = true;
        this.onChange('analysis');
    }

    undo() { this._step('undo'); }
    redo() { this._step('redo'); }
    _step(dir) {
        if (!this.active) return;
        this.cancel();
        const state = this.history[dir](this.grid, this.name);
        if (!state) return;
        this.name = state.name || this.name;
        this.touch();
        this.onChange('name');
        this.onChange('history');
    }

    clear() {
        if (this.edit(g => g.clear())) this.onToast('Bench cleared. Undo brings it back.');
        this.setName('Untitled');
    }

    loadPrebuilt(p) {
        this.edit(g => { g.clear(); p.fn(g); });
        this.setName(p.name);
        this.game.fitView();
    }

    // --- files ---------------------------------------------------------------
    _queueAutosave() {
        clearTimeout(this._saveTimer);
        this._saveTimer = setTimeout(() => this.flushAutosave(), AUTOSAVE_DELAY);
    }

    flushAutosave() {
        clearTimeout(this._saveTimer);
        autosaveDesign(this.grid, { name: this.name });
    }

    /** Returns true if a non-empty autosave was restored. */
    restoreAutosave() {
        const design = loadAutosavedDesign();
        if (!design) return false;
        applyDesign(this.grid, design);
        this.name = String(design.meta?.name || 'Untitled').slice(0, 24);
        this.history.clear();
        this.touch();
        return true;
    }

    save() {
        const slug = this.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'firework';
        downloadDesign(serializeDesign(this.grid, { name: this.name }), slug + DESIGN_FILE_EXTENSION);
        this.onToast('Saved ' + slug + DESIGN_FILE_EXTENSION);
    }

    async load() {
        if (!this.active) return;
        try {
            const design = parseDesign(await pickDesignFile());
            this.edit(g => applyDesign(g, design));
            this.setName(String(design.meta?.name || 'Loaded design'));
            this.game.fitView();
        } catch (err) {
            if (err?.name === 'AbortError' || /No file selected/.test(err?.message)) return;
            console.warn('Load design failed:', err);
            this.onToast('That file is not a firework design.', true);
        }
    }

    // --- pointer -------------------------------------------------------------
    _cell(e) {
        const r = this._rect;
        const w = this.game.camera.screenToWorld(e.clientX - r.left, e.clientY - r.top);
        // Even brushes are centred on a cell corner, odd ones on a cell.
        const even = this.size % 2 === 0 && (this.tool === 'brush' || this.tool === 'eraser' || this.tool === 'line');
        const k = even ? 0.5 : 0;
        return { x: Math.floor(w.x + k), y: Math.floor(w.y + k) };
    }

    _bind(canvas) {
        this._rect = canvas.getBoundingClientRect();
        addEventListener('resize', () => { this._rect = canvas.getBoundingClientRect(); });
        canvas.addEventListener('contextmenu', e => e.preventDefault());
        canvas.addEventListener('pointerdown', e => this._down(e));
        canvas.addEventListener('pointermove', e => this._move(e));
        canvas.addEventListener('pointerup', e => this._up(e));
        canvas.addEventListener('pointercancel', () => this.cancel());
        canvas.addEventListener('pointerleave', () => {
            if (this.mode) return;
            this.cursor.visible = false;
            this.overlay.dirty = true;
        });
        canvas.addEventListener('wheel', e => {
            e.preventDefault();
            if (!this.active) return;
            // Trackpads send many small deltas, wheels few large ones.
            const f = Math.exp(Math.max(-60, Math.min(60, e.deltaMode ? e.deltaY * 20 : e.deltaY)) * -0.003);
            this.game.camera.zoomAt(e.clientX - this._rect.left, e.clientY - this._rect.top, f);
            this._hover(e);
        }, { passive: false });
    }

    _hover(e) {
        const c = this._cell(e);
        if (this.cursor.visible && c.x === this.cursor.x && c.y === this.cursor.y) return;
        this.cursor.x = c.x; this.cursor.y = c.y; this.cursor.visible = true;
        this.overlay.dirty = true;
    }

    _down(e) {
        if (!this.active || this.mode) return;
        document.activeElement?.blur?.();
        this.game.canvas.setPointerCapture(e.pointerId);
        if (e.button === 1 || e.altKey) {
            e.preventDefault();
            this.mode = 'pan';
            this.panning = true;
            this._last = { x: e.clientX, y: e.clientY };
            this.game.canvas.style.cursor = 'grabbing';
            this.overlay.dirty = true;
            return;
        }
        if (e.button !== 0 && e.button !== 2) return;
        this._hover(e);
        const c = this._cell(e);
        this.erasing = e.button === 2 || e.shiftKey || this.tool === 'eraser';
        if (this.tool === 'fill') {
            this._fill(c.x, c.y);
            this.erasing = false;
        } else if (SHAPES.has(this.tool)) {
            this.mode = 'shape';
            this._start = c;
            this._shape(c, e.ctrlKey);
        } else {
            this.mode = 'paint';
            this.history.begin(this.grid, this.name);
            this._brush = brushOffsets(this.size);
            this._last = c;
            this._stamp(c.x, c.y);
            this.touch();
        }
    }

    _move(e) {
        if (!this.active) return;
        if (this.mode === 'pan') {
            this.game.camera.panBy(e.clientX - this._last.x, e.clientY - this._last.y);
            this._last = { x: e.clientX, y: e.clientY };
            return;
        }
        this._hover(e);
        if (this.mode === 'paint') {
            const events = e.getCoalescedEvents?.() ?? [];
            for (const p of events.length ? events : [e]) {
                const c = this._cell(p);
                if (c.x === this._last.x && c.y === this._last.y) continue;
                for (const [x, y] of linePoints(this._last.x, this._last.y, c.x, c.y)) this._stamp(x, y);
                this._last = c;
                this.touch();
            }
        } else if (this.mode === 'shape') {
            this._shape(this._cell(e), e.ctrlKey);
        }
    }

    _up(e) {
        const mode = this.mode;
        if (!mode) return;
        this.mode = null;
        this.panning = false;
        this.game.canvas.style.cursor = '';
        if (mode === 'paint') this._commit();
        if (mode === 'shape' && this.preview) {
            const { cells } = this.preview;
            this.preview = null;
            const mat = this.erasing ? MAT.EMPTY : this.material;
            this.edit(g => { for (const c of cells) g.setMaterial(c.x, c.y, mat); });
        }
        this.erasing = false;
        this.overlay.dirty = true;
        this._hover(e);
    }

    /** Drop whatever the pointer is doing; a half-painted stroke is rolled back. */
    cancel() {
        if (this.mode === 'paint') { this.history.cancel(this.grid); this.touch(); }
        const busy = !!this.mode;
        this.mode = null;
        this.preview = null;
        this.panning = false;
        this.erasing = false;
        this.game.canvas.style.cursor = '';
        this.overlay.dirty = true;
        return busy;
    }

    _stamp(cx, cy) {
        const mat = this.erasing ? MAT.EMPTY : this.material;
        for (const [dx, dy] of this._brush) {
            this.grid.setMaterial(cx + dx, cy + dy, mat);
            if (this.mirror) this.grid.setMaterial(BUILD_GRID_WIDTH - 1 - cx - dx, cy + dy, mat);
        }
    }

    _fill(x, y) {
        const mat = this.erasing ? MAT.EMPTY : this.material;
        let ok = false;
        const same = this.grid.getMaterial(x, y) === mat;
        this.edit(g => {
            ok = floodFill(g, x, y, mat);
            if (this.mirror) ok = floodFill(g, BUILD_GRID_WIDTH - 1 - x, y, mat) || ok;
        });
        if (!ok && !same && this.grid.inBounds(x, y)) this.onToast('Fill needs a closed outline. There is a gap somewhere.');
    }

    _shape(c, snap) {
        const { x: x0, y: y0 } = this._start, g = this.grid;
        let { x, y } = c, cells, w, h;
        if (this.tool === 'line') {
            if (snap) { // nearest of 8 directions
                const dx = x - x0, dy = y - y0, a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI / 4;
                const n = Math.max(Math.abs(dx), Math.abs(dy));
                x = x0 + Math.round(Math.cos(a)) * n;
                y = y0 + Math.round(Math.sin(a)) * n;
            }
            cells = computeLineCells(g, x0, y0, x, y, this.size);
            w = Math.abs(x - x0) + 1; h = Math.abs(y - y0) + 1;
        } else {
            const b = shapeBox(this.tool, x0, y0, x, y, this.mirrorWidth);
            ({ w, h } = b);
            cells = this.tool === 'circle'
                ? computeRingCells(g, b.left, b.top, b.w, this.size)
                : computeSquareCells(g, b.left, b.top, b.left + b.w - 1, b.top + b.h - 1, this.size);
        }
        if (this.mirror) cells = mirrorCells(cells, BUILD_GRID_WIDTH);
        this.preview = { cells, w, h };
        this.overlay.dirty = true;
    }
}
