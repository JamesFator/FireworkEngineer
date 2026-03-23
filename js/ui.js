import { MAT, PHASE_DESIGN, PHASE_LAUNCH, BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT } from './constants.js';
import { PLACEABLE_MATERIALS } from './materials.js';

export class UI {
    constructor(game) {
        this.game = game;
        this.selectedMaterial = MAT.CARDBOARD;
        this.brushSize = 3;
        this.isPainting = false;
        this.isErasing = false;
        this.lastPaintX = -1;
        this.lastPaintY = -1;

        this.buildToolbar();
        this.bindCanvasEvents();
    }

    buildToolbar() {
        const toolbar = document.getElementById('toolbar');
        toolbar.innerHTML = '';

        // Material buttons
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
                swatch.innerHTML = '&#x2715;'; // X mark for eraser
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

        // Brush size
        const brushDiv = document.createElement('div');
        brushDiv.className = 'toolbar-section';

        const brushLabel = document.createElement('span');
        brushLabel.className = 'section-label';
        brushLabel.textContent = 'Brush:';
        brushDiv.appendChild(brushLabel);

        for (const size of [1, 3, 5, 9]) {
            const btn = document.createElement('button');
            btn.className = 'brush-btn';
            if (size === this.brushSize) btn.classList.add('selected');
            btn.textContent = size;
            btn.addEventListener('click', () => {
                document.querySelectorAll('.brush-btn').forEach(b => b.classList.remove('selected'));
                btn.classList.add('selected');
                this.brushSize = size;
            });
            brushDiv.appendChild(btn);
        }
        toolbar.appendChild(brushDiv);

        // Action buttons
        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'toolbar-section';

        // Pre-builts dropdown
        const prebuiltBtn = document.createElement('button');
        prebuiltBtn.className = 'action-btn';
        prebuiltBtn.textContent = 'Pre-builts';
        prebuiltBtn.addEventListener('click', () => this.showPrebuilts(prebuiltBtn));
        actionsDiv.appendChild(prebuiltBtn);

        const clearBtn = document.createElement('button');
        clearBtn.className = 'action-btn';
        clearBtn.textContent = 'Clear';
        clearBtn.addEventListener('click', () => this.game.clearGrid());
        actionsDiv.appendChild(clearBtn);

        this.launchBtn = document.createElement('button');
        this.launchBtn.className = 'action-btn launch-btn';
        this.launchBtn.textContent = 'Launch!';
        this.launchBtn.addEventListener('click', () => this.game.togglePhase());
        actionsDiv.appendChild(this.launchBtn);

        toolbar.appendChild(actionsDiv);
    }

    showPrebuilts(anchorBtn) {
        if (this.game.phase !== PHASE_DESIGN) return;

        // Remove existing dropdown if any
        const existing = document.getElementById('prebuilt-dropdown');
        if (existing) { existing.remove(); return; }

        const dropdown = document.createElement('div');
        dropdown.id = 'prebuilt-dropdown';
        dropdown.className = 'prebuilt-dropdown';

        const prebuilts = [
            { name: 'Simple Rocket', fn: () => this.loadSimpleRocket() },
            { name: 'Star Burst', fn: () => this.loadStarBurst() },
            { name: 'Test Rocket', fn: () => this.loadTestRocket() },
        ];

        for (const p of prebuilts) {
            const item = document.createElement('button');
            item.className = 'prebuilt-item';
            item.textContent = p.name;
            item.addEventListener('click', () => {
                p.fn();
                dropdown.remove();
            });
            dropdown.appendChild(item);
        }

        // Position below the button
        const rect = anchorBtn.getBoundingClientRect();
        dropdown.style.position = 'absolute';
        dropdown.style.left = rect.left + 'px';
        dropdown.style.top = rect.bottom + 4 + 'px';
        document.body.appendChild(dropdown);

        // Close on click outside
        const closeHandler = (e) => {
            if (!dropdown.contains(e.target) && e.target !== anchorBtn) {
                dropdown.remove();
                document.removeEventListener('click', closeHandler);
            }
        };
        setTimeout(() => document.addEventListener('click', closeHandler), 0);
    }

    loadSimpleRocket() {
        const grid = this.game.buildGrid;
        grid.clear();

        const cx = Math.floor(BUILD_GRID_WIDTH / 2);
        const baseY = Math.floor(BUILD_GRID_HEIGHT * 0.85);

        // Cardboard shell — a tube open at the bottom
        const tubeW = 12;
        const tubeH = 40;
        const halfW = Math.floor(tubeW / 2);

        // Left and right walls
        for (let y = baseY - tubeH; y <= baseY; y++) {
            for (let t = 0; t < 2; t++) {
                grid.setMaterial(cx - halfW + t, y, MAT.CARDBOARD);
                grid.setMaterial(cx + halfW - 1 - t, y, MAT.CARDBOARD);
            }
        }

        // Top cap (closed top)
        for (let x = cx - halfW; x < cx + halfW; x++) {
            grid.setMaterial(x, baseY - tubeH, MAT.CARDBOARD);
            grid.setMaterial(x, baseY - tubeH - 1, MAT.CARDBOARD);
        }

        // Fill bottom half with black powder
        for (let y = baseY - 8; y <= baseY; y++) {
            for (let x = cx - halfW + 2; x < cx + halfW - 2; x++) {
                grid.setMaterial(x, y, MAT.BLACK_POWDER);
            }
        }

        // Fuse running down from the center bottom through the open nozzle
        // This avoids breaking the cardboard wall enclosure
        for (let y = baseY; y <= baseY + 10; y++) {
            grid.setMaterial(cx, y, MAT.FUSE);
        }

        // Fill upper area with colored sparkles
        const sparkles = [MAT.SPARKLE_RED, MAT.SPARKLE_GOLD, MAT.SPARKLE_BLUE, MAT.SPARKLE_GREEN];
        for (let y = baseY - tubeH + 2; y < baseY - 12; y++) {
            for (let x = cx - halfW + 2; x < cx + halfW - 2; x++) {
                const color = sparkles[Math.floor(Math.random() * sparkles.length)];
                grid.setMaterial(x, y, color);
            }
        }

        // Small powder charge in the middle to help burst the top
        for (let y = baseY - 14; y < baseY - 10; y++) {
            for (let x = cx - 2; x <= cx + 2; x++) {
                grid.setMaterial(x, y, MAT.BLACK_POWDER);
            }
        }
    }

    loadStarBurst() {
        const grid = this.game.buildGrid;
        grid.clear();

        const cx = Math.floor(BUILD_GRID_WIDTH / 2);
        const baseY = 225;
        const wallT = 2;

        // === TUBE (narrow bottom section with nozzle) ===
        const tubeHalfW = 5;
        const tubeH = 25;
        const tubeTopY = baseY - tubeH + 1;

        // === CIRCULAR BULB ===
        const bulbR = 14;
        const overlap = 6;
        const bulbCenterY = tubeTopY - bulbR + overlap;

        // Draw shell outline (union of circle + tube)
        const shellTopY = bulbCenterY - bulbR - wallT;
        for (let y = shellTopY; y <= baseY; y++) {
            const dy = y - bulbCenterY;
            const cir2 = bulbR * bulbR - dy * dy;
            const cor2 = (bulbR + wallT) * (bulbR + wallT) - dy * dy;
            const circInner = cir2 > 0 ? Math.sqrt(cir2) : 0;
            const circOuter = cor2 > 0 ? Math.sqrt(cor2) : 0;

            const inTube = y >= tubeTopY;
            const inner = Math.max(circInner, inTube ? tubeHalfW : 0);
            const outer = Math.max(circOuter, inTube ? tubeHalfW + wallT : 0);
            if (outer < 1) continue;

            for (let x = cx - Math.ceil(outer); x <= cx + Math.ceil(outer); x++) {
                const dx = Math.abs(x - cx);
                if (dx >= inner - 0.5 && dx <= outer + 0.5) {
                    if (y === baseY && Math.abs(x - cx) < 2) continue; // nozzle gap
                    grid.setMaterial(x, y, MAT.CARDBOARD);
                }
            }
        }

        // === CONTENTS ===

        // Black powder in the bottom of the tube (around the fuse)
        const powderTopY = baseY - 18;
        for (let y = baseY - 1; y >= powderTopY; y--) {
            for (let x = cx - tubeHalfW; x <= cx + tubeHalfW - 1; x++) {
                if (x === cx) continue;
                if (grid.isEmpty(x, y)) grid.setMaterial(x, y, MAT.BLACK_POWDER);
            }
        }

        // Thermal barrier at tube top — spans full interior width to completely
        // seal tube from bulb (two independent enclosed regions)
        const barrierDy = tubeTopY - bulbCenterY;
        const barrierCir2 = bulbR * bulbR - barrierDy * barrierDy;
        const barrierInner = barrierCir2 > 0 ? Math.ceil(Math.sqrt(barrierCir2)) : tubeHalfW;
        for (let x = cx - barrierInner; x <= cx + barrierInner; x++) {
            grid.setMaterial(x, tubeTopY, MAT.CARDBOARD);
        }

        // Tube fuse: from nozzle up through tube center, stops at the barrier
        for (let y = baseY; y >= tubeTopY + 1; y--) {
            grid.setMaterial(cx, y, MAT.FUSE);
        }

        // Bulb fuse: from just above the barrier up to bulb center
        // Heat must burn through the cardboard barrier to ignite this segment
        for (let y = tubeTopY - 1; y >= bulbCenterY; y--) {
            grid.setMaterial(cx, y, MAT.FUSE);
        }

        // Burst charge (circular powder at bulb center)
        const burstR = 4;
        for (let dy = -burstR; dy <= burstR; dy++) {
            for (let dx = -burstR; dx <= burstR; dx++) {
                if (dx * dx + dy * dy <= burstR * burstR) {
                    grid.setMaterial(cx + dx, bulbCenterY + dy, MAT.BLACK_POWDER);
                }
            }
        }

        // Sparkles fill bulb interior (above tube to avoid powder contact)
        const sparkles = [MAT.SPARKLE_RED, MAT.SPARKLE_GOLD, MAT.SPARKLE_BLUE, MAT.SPARKLE_GREEN];
        for (let y = bulbCenterY - bulbR + 1; y < tubeTopY; y++) {
            for (let x = cx - bulbR + 1; x <= cx + bulbR - 1; x++) {
                const dx = x - cx;
                const ddy = y - bulbCenterY;
                if (dx * dx + ddy * ddy < (bulbR - 1) * (bulbR - 1) && grid.isEmpty(x, y)) {
                    grid.setMaterial(x, y, sparkles[Math.floor(Math.random() * sparkles.length)]);
                }
            }
        }

        // External fuse below nozzle (extends into ground during launch for pressure-release)
        // Longer fuse = nozzle stays blocked longer = more gas accumulates before thrust
        for (let y = baseY + 1; y <= baseY + 10; y++) {
            grid.setMaterial(cx, y, MAT.FUSE);
        }
    }

    loadTestRocket() {
        // Exact shape used in the simulator test
        const grid = this.game.buildGrid;
        grid.clear();

        const cx = Math.floor(BUILD_GRID_WIDTH / 2);
        const baseY = Math.floor(BUILD_GRID_HEIGHT * 0.85);

        const shellW = 6;
        const shellH = 10;
        const shellX = cx - Math.floor(shellW / 2);
        const shellTopY = baseY - shellH + 1;
        const shellBottomY = baseY;

        // Top wall
        for (let x = shellX; x < shellX + shellW; x++) {
            grid.setMaterial(x, shellTopY, MAT.CARDBOARD);
        }
        // Left and right walls
        for (let y = shellTopY; y <= shellBottomY; y++) {
            grid.setMaterial(shellX, y, MAT.CARDBOARD);
            grid.setMaterial(shellX + shellW - 1, y, MAT.CARDBOARD);
        }
        // Bottom wall with 2-cell nozzle gap in center
        const nozzleMinX = shellX + 2;
        const nozzleMaxX = shellX + 3;
        for (let x = shellX; x < shellX + shellW; x++) {
            if (x >= nozzleMinX && x <= nozzleMaxX) continue;
            grid.setMaterial(x, shellBottomY, MAT.CARDBOARD);
        }

        // Fill interior with black powder
        for (let y = shellTopY + 1; y <= shellBottomY - 2; y++) {
            for (let x = shellX + 1; x < shellX + shellW - 1; x++) {
                grid.setMaterial(x, y, MAT.BLACK_POWDER);
            }
        }

        // Fuse just above the nozzle
        grid.setMaterial(shellX + 2, shellBottomY - 1, MAT.FUSE);
    }

    updatePhaseUI(phase) {
        if (phase === PHASE_LAUNCH) {
            this.launchBtn.textContent = 'Reset';
            this.launchBtn.classList.add('reset');
        } else {
            this.launchBtn.textContent = 'Launch!';
            this.launchBtn.classList.remove('reset');
        }
    }

    bindCanvasEvents() {
        const canvas = this.game.canvas;

        canvas.addEventListener('mousedown', (e) => {
            if (this.game.phase !== PHASE_DESIGN) return;
            this.isPainting = true;
            this.isErasing = e.button === 2 || e.shiftKey;
            this.paint(e);
        });

        canvas.addEventListener('mousemove', (e) => {
            if (!this.isPainting || this.game.phase !== PHASE_DESIGN) return;
            this.paint(e);
        });

        canvas.addEventListener('mouseup', () => {
            this.isPainting = false;
            this.lastPaintX = -1;
            this.lastPaintY = -1;
        });

        canvas.addEventListener('mouseleave', () => {
            this.isPainting = false;
            this.lastPaintX = -1;
            this.lastPaintY = -1;
        });

        canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    paint(e) {
        const canvas = this.game.canvas;
        const rect = canvas.getBoundingClientRect();
        const viewport = this.game.camera.getViewport();

        // Convert mouse position to grid coordinates
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        const gridX = Math.floor((mouseX / rect.width) * viewport.width + viewport.x);
        const gridY = Math.floor((mouseY / rect.height) * viewport.height + viewport.y);

        const matId = this.isErasing ? MAT.EMPTY : this.selectedMaterial;
        const grid = this.game.buildGrid;
        const radius = Math.floor(this.brushSize / 2);

        // Bresenham line from last point to current for smooth strokes
        if (this.lastPaintX >= 0 && this.lastPaintY >= 0) {
            const points = this.bresenhamLine(this.lastPaintX, this.lastPaintY, gridX, gridY);
            for (const [px, py] of points) {
                this.paintCircle(grid, px, py, radius, matId);
            }
        } else {
            this.paintCircle(grid, gridX, gridY, radius, matId);
        }

        this.lastPaintX = gridX;
        this.lastPaintY = gridY;
    }

    paintCircle(grid, cx, cy, radius, matId) {
        for (let dy = -radius; dy <= radius; dy++) {
            for (let dx = -radius; dx <= radius; dx++) {
                if (dx * dx + dy * dy <= radius * radius) {
                    grid.setMaterial(cx + dx, cy + dy, matId);
                }
            }
        }
    }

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
}
