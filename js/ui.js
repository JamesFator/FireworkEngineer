import { MAT, PHASE_DESIGN, PHASE_LAUNCH, BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT } from './constants.js';
import { PLACEABLE_MATERIALS } from './materials.js';
import { computeCircleCells, computeSquareCells, floodFill } from './tools.js';
import { PREBUILTS } from './prebuilts.js';
import { serializeDesign, parseDesign, applyDesign, downloadDesign, pickDesignFile, autosaveDesign, loadAutosavedDesign, clearAutosavedDesign } from './designIO.js';

// SVG cursors for shape/fill tools
function svgCursor(svg, hotX, hotY) {
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotX} ${hotY}, crosshair`;
}

const TOOL_CURSORS = {
    circle: svgCursor(
        '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22">' +
        '<circle cx="11" cy="11" r="9" fill="none" stroke="black" stroke-width="2.5" opacity="0.4"/>' +
        '<circle cx="11" cy="11" r="9" fill="none" stroke="white" stroke-width="1.5"/>' +
        '<circle cx="11" cy="11" r="1" fill="white"/></svg>', 11, 11),
    square: svgCursor(
        '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22">' +
        '<rect x="2" y="2" width="18" height="18" fill="none" stroke="black" stroke-width="2.5" opacity="0.4"/>' +
        '<rect x="2" y="2" width="18" height="18" fill="none" stroke="white" stroke-width="1.5"/>' +
        '<circle cx="11" cy="11" r="1" fill="white"/></svg>', 11, 11),
    fill: svgCursor(
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24">' +
        '<g fill="none" stroke-linejoin="round" stroke-linecap="round">' +
        '<g stroke="black" stroke-width="2.5" opacity="0.4">' +
        '<path d="M8 4L21 8L18 17L6 13Z"/>' +
        '<path d="M12 3C13 0 19 1 20 5"/>' +
        '<path d="M6 13Q3 17 1 22"/>' +
        '<circle cx="1" cy="22" r="1.5" fill="black"/>' +
        '</g>' +
        '<g stroke="white" stroke-width="1.5">' +
        '<path d="M8 4L21 8L18 17L6 13Z"/>' +
        '<path d="M12 3C13 0 19 1 20 5"/>' +
        '<path d="M6 13Q3 17 1 22"/>' +
        '<circle cx="1" cy="22" r="1.5" fill="white"/>' +
        '</g></g></svg>', 1, 22),
};

export class UI {
    constructor(game) {
        this.game = game;
        this.selectedMaterial = MAT.CARDBOARD;
        this.brushSize = 3;
        this.activeTool = 'brush'; // 'brush' | 'circle' | 'square' | 'fill'

        // Brush painting state
        this.isPainting = false;
        this.isErasing = false;
        this.lastPaintX = -1;
        this.lastPaintY = -1;

        // Cursor tracking for overlay
        this.cursorGridX = -1;
        this.cursorGridY = -1;
        this.cursorVisible = false;

        // Shape dragging state (circle/square tools)
        this.isDragging = false;
        this.dragStartX = -1;
        this.dragStartY = -1;
        this.shapePreview = null; // Array<{x,y}> or null

        // Undo/redo system
        this.undoStack = [];
        this.redoStack = [];
        this.maxUndo = 10;

        this._hudEl = null;
        this._autosaveTimer = null;

        this.buildToolbar();
        this.bindCanvasEvents();
        this.bindKeyboardEvents();
        window.addEventListener('beforeunload', () => this.flushAutosave());
    }

    // ----------------------------------------------------------------
    // Toolbar
    // ----------------------------------------------------------------

    buildToolbar() {
        const toolbar = document.getElementById('toolbar');
        toolbar.innerHTML = '';

        // --- Material buttons ---
        const materialsDiv = document.createElement('div');
        materialsDiv.className = 'toolbar-section materials';

        for (const mat of PLACEABLE_MATERIALS) {
            const btn = document.createElement('button');
            btn.className = 'material-btn';
            btn.dataset.matId = mat.id;
            if (mat.id === this.selectedMaterial) btn.classList.add('selected');

            const swatch = document.createElement('span');
            swatch.className = 'swatch';
            swatch.style.backgroundColor = mat.toolColor || '#666';
            if (mat.id === MAT.EMPTY) {
                swatch.innerHTML = '&#x2715;';
                swatch.style.color = '#fff';
                swatch.style.fontSize = '14px';
                swatch.style.lineHeight = '20px';
                swatch.style.textAlign = 'center';
            }
            btn.appendChild(swatch);

            const label = document.createElement('span');
            label.className = 'mat-label';
            label.textContent = mat.name;
            btn.appendChild(label);

            btn.addEventListener('click', () => {
                document.querySelectorAll('.material-btn').forEach(b => b.classList.remove('selected'));
                btn.classList.add('selected');
                this.selectedMaterial = mat.id;
            });

            materialsDiv.appendChild(btn);
        }
        toolbar.appendChild(materialsDiv);

        // --- Tool buttons ---
        const toolsDiv = document.createElement('div');
        toolsDiv.className = 'toolbar-section';

        const toolLabel = document.createElement('span');
        toolLabel.className = 'section-label';
        toolLabel.textContent = 'Tool:';
        toolsDiv.appendChild(toolLabel);

        for (const tool of ['brush', 'circle', 'square', 'fill']) {
            const btn = document.createElement('button');
            btn.className = 'tool-btn';
            btn.dataset.tool = tool;
            btn.textContent = tool.charAt(0).toUpperCase() + tool.slice(1);
            if (tool === this.activeTool) btn.classList.add('selected');

            btn.addEventListener('click', () => this.setTool(tool));
            toolsDiv.appendChild(btn);
        }
        toolbar.appendChild(toolsDiv);

        // --- Brush size ---
        const brushDiv = document.createElement('div');
        brushDiv.className = 'toolbar-section';
        brushDiv.id = 'brush-size-section';

        const brushLabel = document.createElement('span');
        brushLabel.className = 'section-label';
        brushLabel.textContent = 'Size:';
        brushDiv.appendChild(brushLabel);

        for (const size of [1, 3, 5, 9]) {
            const btn = document.createElement('button');
            btn.className = 'brush-btn';
            if (size === this.brushSize) btn.classList.add('selected');
            btn.textContent = size;
            btn.addEventListener('click', () => {
                if (this.activeTool === 'fill') return;
                document.querySelectorAll('.brush-btn').forEach(b => b.classList.remove('selected'));
                btn.classList.add('selected');
                this.brushSize = size;
            });
            brushDiv.appendChild(btn);
        }
        toolbar.appendChild(brushDiv);

        // --- Action buttons ---
        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'toolbar-section';

        // Undo
        this.undoBtn = document.createElement('button');
        this.undoBtn.className = 'action-btn';
        this.undoBtn.textContent = 'Undo';
        this.undoBtn.addEventListener('click', () => this.undo());
        actionsDiv.appendChild(this.undoBtn);

        // Redo
        this.redoBtn = document.createElement('button');
        this.redoBtn.className = 'action-btn';
        this.redoBtn.textContent = 'Redo';
        this.redoBtn.addEventListener('click', () => this.redo());
        actionsDiv.appendChild(this.redoBtn);

        this.updateUndoRedoBtn();

        // Pre-builts
        const prebuiltBtn = document.createElement('button');
        prebuiltBtn.className = 'action-btn';
        prebuiltBtn.textContent = 'Pre-builts';
        prebuiltBtn.addEventListener('click', () => this.showPrebuilts(prebuiltBtn));
        actionsDiv.appendChild(prebuiltBtn);

        // Save design (browser download — no Node FS)
        const saveBtn = document.createElement('button');
        saveBtn.className = 'action-btn';
        saveBtn.textContent = 'Save';
        saveBtn.title = 'Download design as JSON';
        saveBtn.addEventListener('click', () => this.saveDesignFile());
        actionsDiv.appendChild(saveBtn);

        // Load design (file picker)
        const loadBtn = document.createElement('button');
        loadBtn.className = 'action-btn';
        loadBtn.textContent = 'Load';
        loadBtn.title = 'Load design from JSON file';
        loadBtn.addEventListener('click', () => this.loadDesignFile());
        actionsDiv.appendChild(loadBtn);

        // Clear
        const clearBtn = document.createElement('button');
        clearBtn.className = 'action-btn';
        clearBtn.textContent = 'Clear';
        clearBtn.addEventListener('click', () => {
            if (this.game.phase !== PHASE_DESIGN) return;
            this.saveSnapshot();
            this.game.clearGrid();
            this.scheduleAutosave();
        });
        actionsDiv.appendChild(clearBtn);

        // Launch / Reset
        this.launchBtn = document.createElement('button');
        this.launchBtn.className = 'action-btn launch-btn';
        this.launchBtn.textContent = 'Launch!';
        this.launchBtn.title = 'Launch (Space / L)';
        this.launchBtn.addEventListener('click', () => this.game.togglePhase());
        actionsDiv.appendChild(this.launchBtn);

        toolbar.appendChild(actionsDiv);
    }

    setTool(tool) {
        this.activeTool = tool;
        this.cancelShape();

        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('selected'));
        const sel = document.querySelector(`.tool-btn[data-tool="${tool}"]`);
        if (sel) sel.classList.add('selected');

        // Grey out brush size for fill tool
        document.querySelectorAll('.brush-btn').forEach(btn => {
            btn.classList.toggle('disabled', tool === 'fill');
        });

        this.updateCanvasCursor();
    }

    updateUndoRedoBtn() {
        if (this.undoBtn) this.undoBtn.classList.toggle('disabled', this.undoStack.length === 0);
        if (this.redoBtn) this.redoBtn.classList.toggle('disabled', this.redoStack.length === 0);
    }

    updateCanvasCursor() {
        const canvas = this.game.canvas;
        if (!this.cursorVisible || this.game.phase !== PHASE_DESIGN) {
            canvas.style.cursor = '';
            return;
        }
        switch (this.activeTool) {
            case 'brush':   canvas.style.cursor = 'none'; break;
            case 'circle':  canvas.style.cursor = TOOL_CURSORS.circle; break;
            case 'square':  canvas.style.cursor = TOOL_CURSORS.square; break;
            case 'fill':    canvas.style.cursor = TOOL_CURSORS.fill; break;
            default:        canvas.style.cursor = ''; break;
        }
    }

    // ----------------------------------------------------------------
    // Undo / Redo system
    // ----------------------------------------------------------------

    saveSnapshot() {
        this.undoStack.push(new Uint8Array(this.game.buildGrid.materialId));
        if (this.undoStack.length > this.maxUndo) this.undoStack.shift();
        this.redoStack = []; // new action invalidates redo history
        this.updateUndoRedoBtn();
        this.scheduleAutosave();
    }

    scheduleAutosave() {
        if (this.game.phase !== PHASE_DESIGN) return;
        if (this._autosaveTimer) clearTimeout(this._autosaveTimer);
        this._autosaveTimer = setTimeout(() => {
            this._autosaveTimer = null;
            autosaveDesign(this.game.buildGrid);
        }, 250);
    }

    flushAutosave() {
        if (this._autosaveTimer) {
            clearTimeout(this._autosaveTimer);
            this._autosaveTimer = null;
        }
        if (this.game.phase === PHASE_DESIGN) {
            autosaveDesign(this.game.buildGrid);
        }
    }

    /** Restore autosaved design if present. Returns true if a design was applied. */
    tryRestoreAutosave() {
        const design = loadAutosavedDesign();
        if (!design) return false;
        applyDesign(this.game.buildGrid, design);
        this.undoStack = [];
        this.redoStack = [];
        this.updateUndoRedoBtn();
        return true;
    }

    restoreGrid(snapshot) {
        const grid = this.game.buildGrid;
        grid.materialId.set(snapshot);
        grid.temperature.fill(0);
        grid.pressure.fill(0);
        grid.lifetime.fill(0);
        grid.velocityX.fill(0);
        grid.velocityY.fill(0);
        grid.groupId.fill(-1);
    }

    undo() {
        if (this.undoStack.length === 0 || this.game.phase !== PHASE_DESIGN) return;
        this.redoStack.push(new Uint8Array(this.game.buildGrid.materialId));
        if (this.redoStack.length > this.maxUndo) this.redoStack.shift();
        this.restoreGrid(this.undoStack.pop());
        this.updateUndoRedoBtn();
        this.scheduleAutosave();
    }

    redo() {
        if (this.redoStack.length === 0 || this.game.phase !== PHASE_DESIGN) return;
        this.undoStack.push(new Uint8Array(this.game.buildGrid.materialId));
        if (this.undoStack.length > this.maxUndo) this.undoStack.shift();
        this.restoreGrid(this.redoStack.pop());
        this.updateUndoRedoBtn();
        this.scheduleAutosave();
    }

    // ----------------------------------------------------------------
    // Load / Save (browser download + file picker)
    // ----------------------------------------------------------------

    saveDesignFile() {
        if (this.game.phase !== PHASE_DESIGN) return;
        const design = serializeDesign(this.game.buildGrid);
        downloadDesign(design, 'firework-design.firework.json');
    }

    async loadDesignFile() {
        if (this.game.phase !== PHASE_DESIGN) return;
        try {
            const text = await pickDesignFile();
            const design = parseDesign(text);
            this.saveSnapshot();
            applyDesign(this.game.buildGrid, design);
            this.undoStack = this.undoStack; // keep undo of prior state
            this.updateUndoRedoBtn();
            this.scheduleAutosave();
        } catch (err) {
            // User cancel or bad file — ignore cancel-like empties
            if (err && /No file selected/i.test(String(err.message || err))) return;
            console.warn('Load design failed:', err);
            alert('Could not load design: ' + (err.message || err));
        }
    }

    // ----------------------------------------------------------------
    // Cursor info for renderer overlay
    // ----------------------------------------------------------------

    getCursorInfo() {
        return {
            gridX: this.cursorGridX,
            gridY: this.cursorGridY,
            brushSize: this.brushSize,
            activeTool: this.activeTool,
            shapePreview: this.shapePreview,
            materialColor: this.getMaterialColor(),
            visible: this.cursorVisible && this.game.phase === PHASE_DESIGN,
        };
    }

    getMaterialColor() {
        const mat = PLACEABLE_MATERIALS.find(m => m.id === this.selectedMaterial);
        return mat ? (mat.toolColor || '#ffffff') : '#ffffff';
    }

    // ----------------------------------------------------------------
    // Mouse-to-grid conversion
    // ----------------------------------------------------------------

    mouseToGrid(e) {
        const canvas = this.game.canvas;
        const rect = canvas.getBoundingClientRect();
        const viewport = this.game.camera.getViewport();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;
        return {
            x: Math.floor((mouseX / rect.width) * viewport.width + viewport.x),
            y: Math.floor((mouseY / rect.height) * viewport.height + viewport.y),
        };
    }

    // ----------------------------------------------------------------
    // Canvas events
    // ----------------------------------------------------------------

    bindCanvasEvents() {
        const canvas = this.game.canvas;

        canvas.addEventListener('mousedown', (e) => {
            if (this.game.phase !== PHASE_DESIGN) return;
            const { x, y } = this.mouseToGrid(e);
            const isErasing = e.button === 2 || e.shiftKey;

            switch (this.activeTool) {
                case 'brush':
                    this.saveSnapshot();
                    this.isPainting = true;
                    this.isErasing = isErasing;
                    this.paintBrush(x, y);
                    this.lastPaintX = x;
                    this.lastPaintY = y;
                    break;

                case 'circle':
                case 'square':
                    this.isDragging = true;
                    this.isErasing = isErasing;
                    this.dragStartX = x;
                    this.dragStartY = y;
                    this.shapePreview = [];
                    break;

                case 'fill': {
                    this.saveSnapshot();
                    const fillMat = isErasing ? MAT.EMPTY : this.selectedMaterial;
                    const ok = floodFill(this.game.buildGrid, x, y, fillMat);
                    if (!ok) {
                        this.undoStack.pop();
                        this.updateUndoRedoBtn();
                    }
                    break;
                }
            }
        });

        canvas.addEventListener('mousemove', (e) => {
            const { x, y } = this.mouseToGrid(e);
            this.cursorGridX = x;
            this.cursorGridY = y;
            this.cursorVisible = true;
            this.updateCanvasCursor();

            if (this.game.phase !== PHASE_DESIGN) return;

            // Brush painting
            if (this.isPainting && this.activeTool === 'brush') {
                if (this.lastPaintX >= 0 && this.lastPaintY >= 0) {
                    const points = this.bresenhamLine(this.lastPaintX, this.lastPaintY, x, y);
                    for (const [px, py] of points) {
                        this.paintBrush(px, py);
                    }
                } else {
                    this.paintBrush(x, y);
                }
                this.lastPaintX = x;
                this.lastPaintY = y;
            }

            // Shape preview
            if (this.isDragging) {
                this.updateShapePreview(x, y);
            }
        });

        // mouseup on window so we catch releases outside the canvas
        window.addEventListener('mouseup', () => {
            if (this.isPainting) {
                this.isPainting = false;
                this.lastPaintX = -1;
                this.lastPaintY = -1;
            }
            if (this.isDragging) {
                if (this.shapePreview && this.shapePreview.length > 0) {
                    this.saveSnapshot();
                    this.applyShapePreview();
                }
                this.isDragging = false;
                this.shapePreview = null;
            }
        });

        canvas.addEventListener('mouseleave', () => {
            this.cursorVisible = false;
            this.updateCanvasCursor();
            if (this.isPainting) {
                this.isPainting = false;
                this.lastPaintX = -1;
                this.lastPaintY = -1;
            }
            // Don't cancel shape drag — user may drag outside and return
        });

        canvas.addEventListener('mouseenter', () => {
            this.cursorVisible = true;
            this.updateCanvasCursor();
        });

        canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // ----------------------------------------------------------------
    // Keyboard events
    // ----------------------------------------------------------------

    bindKeyboardEvents() {
        window.addEventListener('keydown', (e) => {
            // Ignore when typing in inputs (none currently, but safe)
            const tag = (e.target && e.target.tagName) || '';
            if (tag === 'INPUT' || tag === 'TEXTAREA') return;

            if (e.key === 'Escape') {
                this.cancelShape();
            }

            // R = reset to design
            if (e.key === 'r' || e.key === 'R') {
                if (e.ctrlKey || e.metaKey) return; // don't steal browser reload chords oddly
                e.preventDefault();
                if (this.game.phase === PHASE_LAUNCH) {
                    this.game.resetToDesign();
                }
                return;
            }

            // Space / L = launch or reset
            if (e.key === ' ' || e.key === 'l' || e.key === 'L') {
                e.preventDefault();
                if (this.game.phase === PHASE_DESIGN) {
                    // Don't launch while simulating
                    if (this.launchBtn.classList.contains('simulating')) return;
                    this.game.togglePhase();
                } else {
                    this.game.resetToDesign();
                }
                return;
            }

            if (e.key === 'z' && (e.ctrlKey || e.metaKey) && e.shiftKey) {
                e.preventDefault();
                this.redo();
            } else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                this.undo();
            } else if (e.key === 'y' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                this.redo();
            }
        });
    }

    cancelShape() {
        if (this.isDragging) {
            this.isDragging = false;
            this.shapePreview = null;
        }
    }

    // ----------------------------------------------------------------
    // Tool implementations
    // ----------------------------------------------------------------

    paintBrush(cx, cy) {
        const grid = this.game.buildGrid;
        const matId = this.isErasing ? MAT.EMPTY : this.selectedMaterial;
        const radius = Math.floor(this.brushSize / 2);

        for (let dy = -radius; dy <= radius; dy++) {
            for (let dx = -radius; dx <= radius; dx++) {
                if (dx * dx + dy * dy <= radius * radius) {
                    grid.setMaterial(cx + dx, cy + dy, matId);
                }
            }
        }
    }

    updateShapePreview(mouseX, mouseY) {
        const grid = this.game.buildGrid;
        const thickness = this.brushSize;

        if (this.activeTool === 'circle') {
            // Corner-to-corner: circle inscribed in the bounding box
            const cx = Math.round((this.dragStartX + mouseX) / 2);
            const cy = Math.round((this.dragStartY + mouseY) / 2);
            const halfW = Math.abs(mouseX - this.dragStartX) / 2;
            const halfH = Math.abs(mouseY - this.dragStartY) / 2;
            const radius = Math.round(Math.min(halfW, halfH));
            this.shapePreview = computeCircleCells(grid, cx, cy, radius, thickness);
        } else if (this.activeTool === 'square') {
            this.shapePreview = computeSquareCells(grid, this.dragStartX, this.dragStartY, mouseX, mouseY, thickness);
        }
    }

    applyShapePreview() {
        if (!this.shapePreview) return;
        const grid = this.game.buildGrid;
        const matId = this.isErasing ? MAT.EMPTY : this.selectedMaterial;

        for (const cell of this.shapePreview) {
            grid.setMaterial(cell.x, cell.y, matId);
        }
    }

    // ----------------------------------------------------------------
    // Bresenham line for smooth brush strokes
    // ----------------------------------------------------------------

    bresenhamLine(x0, y0, x1, y1) {
        const points = [];
        const dx = Math.abs(x1 - x0);
        const dy = Math.abs(y1 - y0);
        const sx = x0 < x1 ? 1 : -1;
        const sy = y0 < y1 ? 1 : -1;
        let err = dx - dy;

        while (true) {
            points.push([x0, y0]);
            if (x0 === x1 && y0 === y1) break;
            const e2 = 2 * err;
            if (e2 > -dy) { err -= dy; x0 += sx; }
            if (e2 < dx) { err += dx; y0 += sy; }
        }
        return points;
    }

    // ----------------------------------------------------------------
    // Prebuilt designs (save undo snapshot before loading)
    // ----------------------------------------------------------------

    showPrebuilts(anchorBtn) {
        if (this.game.phase !== PHASE_DESIGN) return;

        const existing = document.getElementById('prebuilt-dropdown');
        if (existing) { existing.remove(); return; }

        const dropdown = document.createElement('div');
        dropdown.id = 'prebuilt-dropdown';
        dropdown.className = 'prebuilt-dropdown';

        for (const p of PREBUILTS) {
            const item = document.createElement('button');
            item.className = 'prebuilt-item';
            item.textContent = p.name;
            item.addEventListener('click', () => {
                this.saveSnapshot();
                p.fn(this.game.buildGrid);
                this.scheduleAutosave();
                dropdown.remove();
            });
            dropdown.appendChild(item);
        }

        const rect = anchorBtn.getBoundingClientRect();
        dropdown.style.position = 'absolute';
        dropdown.style.left = rect.left + 'px';
        dropdown.style.top = rect.bottom + 4 + 'px';
        document.body.appendChild(dropdown);

        const closeHandler = (e) => {
            if (!dropdown.contains(e.target) && e.target !== anchorBtn) {
                dropdown.remove();
                document.removeEventListener('click', closeHandler);
            }
        };
        setTimeout(() => document.addEventListener('click', closeHandler), 0);
    }

    // ----------------------------------------------------------------
    // Live flight stats (below toolbar, plain text — no card)
    // ----------------------------------------------------------------

    showHud() {
        const el = document.getElementById('flight-stats');
        if (!el) return;
        // Single-line game-HUD overlay (monospace), not boxed widgets
        el.innerHTML = [
            '<span class="hud-lbl">FPS</span> <span class="hud-val" data-k="fps">--</span>',
            '<span class="hud-lbl">PEAK</span> <span class="hud-val" data-k="peak">0</span>',
            '<span class="hud-lbl">SPARKLES</span> <span class="hud-val" data-k="sparkles">0</span>',
            '<span class="hud-lbl">DEBRIS</span> <span class="hud-val" data-k="debris">0</span>',
            '<span class="hud-lbl">VEL</span> <span class="hud-val" data-k="vel">0</span>',
        ].join('  ');
        el.classList.add('visible');
        el.classList.remove('ruptured');
        this._hudEl = el;
        // Cache value nodes — avoid querySelector every frame during launch
        this._hudNodes = {};
        for (const node of el.querySelectorAll('[data-k]')) {
            this._hudNodes[node.getAttribute('data-k')] = node;
        }
        if (this.game && this.game.resizeCanvas) this.game.resizeCanvas();
    }

    hideHud() {
        const el = document.getElementById('flight-stats');
        if (el) {
            el.classList.remove('visible', 'ruptured');
            el.innerHTML = '';
        }
        this._hudEl = null;
        this._hudNodes = null;
        // Remove any leftover overlay HUD from older builds
        const leftover = document.getElementById('flight-hud');
        if (leftover) leftover.remove();
        if (this.game && this.game.resizeCanvas) this.game.resizeCanvas();
    }

    updateHud(flight) {
        if (!this._hudEl || !flight) return;
        const nodes = this._hudNodes || {};
        const set = (k, v) => {
            const node = nodes[k];
            if (node) node.textContent = v;
        };
        if (flight.fps != null) set('fps', Math.round(flight.fps));
        set('peak', Math.round(flight.peakHeight));
        set('sparkles', flight.currentSparkles);
        set('debris', flight.currentDebris);
        set('vel', flight.velocity.toFixed(1));
        this._hudEl.classList.toggle('ruptured', !!flight.ruptured);
    }

    // ----------------------------------------------------------------
    // Phase UI
    // ----------------------------------------------------------------

    updatePhaseUI(phase) {
        this.launchBtn.classList.remove('simulating');
        if (phase === PHASE_LAUNCH) {
            this.launchBtn.textContent = 'Reset';
            this.launchBtn.classList.add('reset');
            // Grey out everything except the reset button
            document.getElementById('toolbar').classList.add('launch-mode');
        } else {
            this.launchBtn.textContent = 'Launch!';
            this.launchBtn.classList.remove('reset');
            document.getElementById('toolbar').classList.remove('launch-mode');
            this.hideHud();
        }
    }
}
