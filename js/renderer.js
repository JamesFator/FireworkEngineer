import { MATERIALS } from './materials.js';
import { MAT, BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT } from './constants.js';

export class Renderer {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.imageData = null;
        this.pixels = null;
        // Pre-generate star positions (fixed so they don't flicker)
        this.stars = [];
        for (let i = 0; i < 200; i++) {
            this.stars.push({
                x: Math.random(),
                y: Math.random() * 0.85,
                brightness: 0.3 + Math.random() * 0.7,
                size: Math.random() < 0.1 ? 2 : 1,
            });
        }
    }

    // Render the grid to the canvas with a given viewport
    // groundY is the grid Y coordinate where the ground starts (default: grid.height, i.e. bottom)
    renderGrid(grid, viewport, groundY) {
        const { x: vx, y: vy, width: vw, height: vh } = viewport;
        const canvasW = this.canvas.width;
        const canvasH = this.canvas.height;
        if (groundY === undefined) groundY = grid.height;

        // Calculate cell size in pixels
        const cellW = canvasW / vw;
        const cellH = canvasH / vh;

        // For large zoom (cells > 1px), use fillRect
        // For small zoom (cells <= 1px), use ImageData
        if (cellW >= 2 && cellH >= 2) {
            this.renderGridRects(grid, vx, vy, vw, vh, cellW, cellH, groundY);
        } else {
            this.renderGridImageData(grid, vx, vy, vw, vh, canvasW, canvasH, groundY);
        }
    }

    renderGridRects(grid, vx, vy, vw, vh, cellW, cellH, groundY) {
        const ctx = this.ctx;
        const canvasW = this.canvas.width;
        const canvasH = this.canvas.height;

        // Compute grass line in screen pixels from grid groundY
        const grassLine = Math.floor((groundY - vy) * cellH);

        // Draw night sky
        ctx.fillStyle = '#0b0b1a';
        ctx.fillRect(0, 0, canvasW, Math.min(grassLine, canvasH));

        // Stars
        for (const star of this.stars) {
            const sx = star.x * canvasW;
            const sy = star.y * Math.min(grassLine, canvasH);
            if (sy >= grassLine) continue;
            const alpha = star.brightness;
            ctx.fillStyle = `rgba(255, 255, 240, ${alpha})`;
            ctx.fillRect(sx, sy, star.size, star.size);
        }

        // Grass (if visible)
        if (grassLine < canvasH) {
            ctx.fillStyle = '#1a3a12';
            ctx.fillRect(0, grassLine, canvasW, canvasH - grassLine);
            ctx.fillStyle = '#2a5a1e';
            ctx.fillRect(0, grassLine, canvasW, Math.max(2, Math.floor(canvasH * 0.008)));
        }

        // Draw grid cells
        for (let y = vy; y < vy + vh && y < grid.height; y++) {
            for (let x = vx; x < vx + vw && x < grid.width; x++) {
                if (y < 0 || x < 0) continue;
                const idx = grid.index(x, y);
                const matId = grid.materialId[idx];
                if (matId === MAT.EMPTY) continue;

                const mat = MATERIALS[matId];
                if (!mat || !mat.color) continue;

                const px = (x - vx) * cellW;
                const py = (y - vy) * cellH;

                const temp = grid.temperature[idx];
                if (temp > 1.0) {
                    // Glow effect: blend toward orange/white based on temperature
                    const glow = Math.min(temp / 10, 1);
                    const r = parseInt(mat.color.slice(1, 3), 16);
                    const g = parseInt(mat.color.slice(3, 5), 16);
                    const b = parseInt(mat.color.slice(5, 7), 16);
                    const gr = Math.floor(r + (255 - r) * glow);
                    const gg = Math.floor(g + (180 - g) * glow * 0.7);
                    const gb = Math.floor(b * (1 - glow * 0.8));
                    ctx.fillStyle = `rgb(${gr},${gg},${gb})`;
                } else {
                    ctx.fillStyle = mat.color;
                }
                ctx.fillRect(px, py, Math.ceil(cellW), Math.ceil(cellH));
            }
        }
    }

    renderGridImageData(grid, vx, vy, vw, vh, canvasW, canvasH, groundY) {
        const ctx = this.ctx;

        // Allocate ImageData if needed
        if (!this.imageData || this.imageData.width !== canvasW || this.imageData.height !== canvasH) {
            this.imageData = ctx.createImageData(canvasW, canvasH);
            this.pixels = this.imageData.data;
        }

        const pixels = this.pixels;

        // Compute scales and grass line
        const scaleX = canvasW / vw;
        const scaleY = canvasH / vh;
        const grassPixelY = Math.floor((groundY - vy) * scaleY);

        // Fill background: night sky + grass
        for (let py = 0; py < canvasH; py++) {
            const rowStart = py * canvasW * 4;
            let r, g, b;
            if (py < grassPixelY) {
                r = 11; g = 11; b = 26;
            } else if (py === grassPixelY) {
                r = 42; g = 90; b = 30;
            } else {
                r = 26; g = 58; b = 18;
            }
            for (let px = 0; px < canvasW; px++) {
                const idx = rowStart + px * 4;
                pixels[idx] = r;
                pixels[idx + 1] = g;
                pixels[idx + 2] = b;
                pixels[idx + 3] = 255;
            }
        }

        // Stars (in ImageData mode)
        for (const star of this.stars) {
            const sx = Math.floor(star.x * canvasW);
            const sy = Math.floor(star.y * Math.min(grassPixelY, canvasH));
            if (sy >= grassPixelY || sy < 0) continue;
            const bright = Math.floor(star.brightness * 255);
            const idx = (sy * canvasW + sx) * 4;
            pixels[idx] = bright;
            pixels[idx + 1] = bright;
            pixels[idx + 2] = Math.floor(bright * 0.94);
            pixels[idx + 3] = 255;
        }

        // Pre-parse material colors into RGB for speed
        if (!this._matColors) {
            this._matColors = {};
            for (const [id, mat] of Object.entries(MATERIALS)) {
                if (mat.color) {
                    this._matColors[id] = [
                        parseInt(mat.color.slice(1, 3), 16),
                        parseInt(mat.color.slice(3, 5), 16),
                        parseInt(mat.color.slice(5, 7), 16),
                    ];
                }
            }
        }

        // Map grid cells to pixels
        const matColors = this._matColors;

        for (let y = Math.max(0, vy); y < vy + vh && y < grid.height; y++) {
            for (let x = Math.max(0, vx); x < vx + vw && x < grid.width; x++) {
                const gi = grid.index(x, y);
                const matId = grid.materialId[gi];
                if (matId === MAT.EMPTY) continue;

                const rgb = matColors[matId];
                if (!rgb) continue;

                let r = rgb[0], g = rgb[1], b = rgb[2];

                // Glow effect for burning cells
                const temp = grid.temperature[gi];
                if (temp > 1.0) {
                    const glow = Math.min(temp / 10, 1);
                    r = Math.floor(r + (255 - r) * glow);
                    g = Math.floor(g + (180 - g) * glow * 0.7);
                    b = Math.floor(b * (1 - glow * 0.8));
                }

                // Calculate pixel range for this cell
                const px1 = Math.floor((x - vx) * scaleX);
                const py1 = Math.floor((y - vy) * scaleY);
                const px2 = Math.max(px1 + 1, Math.floor((x - vx + 1) * scaleX));
                const py2 = Math.max(py1 + 1, Math.floor((y - vy + 1) * scaleY));

                for (let py = py1; py < py2 && py < canvasH; py++) {
                    for (let px = px1; px < px2 && px < canvasW; px++) {
                        if (px < 0 || py < 0) continue;
                        const idx = (py * canvasW + px) * 4;
                        pixels[idx] = r;
                        pixels[idx + 1] = g;
                        pixels[idx + 2] = b;
                        pixels[idx + 3] = 255;
                    }
                }
            }
        }

        ctx.putImageData(this.imageData, 0, 0);
    }

    // Draw a grid overlay to help with placement (only in design mode at close zoom)
    renderGridLines(viewport, cellW, cellH) {
        if (cellW < 8) return;

        const ctx = this.ctx;
        const { x: vx, y: vy, width: vw, height: vh } = viewport;

        // Clip grid lines to the build grid area
        const startX = Math.max(0, -vx);
        const endX = Math.min(vw, BUILD_GRID_WIDTH - vx);
        const startY = Math.max(0, -vy);
        const endY = Math.min(vh, BUILD_GRID_HEIGHT - vy);

        // Subtle border around the build area
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
        ctx.lineWidth = 1;
        ctx.strokeRect(startX * cellW, startY * cellH,
            (endX - startX) * cellW, (endY - startY) * cellH);

        // Grid lines
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 0.5;

        for (let x = Math.ceil(startX); x <= Math.floor(endX); x++) {
            const px = x * cellW;
            ctx.beginPath();
            ctx.moveTo(px, startY * cellH);
            ctx.lineTo(px, endY * cellH);
            ctx.stroke();
        }
        for (let y = Math.ceil(startY); y <= Math.floor(endY); y++) {
            const py = y * cellH;
            ctx.beginPath();
            ctx.moveTo(startX * cellW, py);
            ctx.lineTo(endX * cellW, py);
            ctx.stroke();
        }
    }

    // Render cursor outline and shape preview in design mode
    renderDesignOverlay(cursorInfo, viewport) {
        if (!cursorInfo || !cursorInfo.visible) return;

        const { gridX, gridY, brushSize, activeTool, shapePreview, materialColor } = cursorInfo;
        const { x: vx, y: vy, width: vw, height: vh } = viewport;
        const canvasW = this.canvas.width;
        const canvasH = this.canvas.height;
        const cellW = canvasW / vw;
        const cellH = canvasH / vh;
        const ctx = this.ctx;

        // Shape preview cells (semi-transparent)
        if (shapePreview && shapePreview.length > 0) {
            ctx.globalAlpha = 0.5;
            ctx.fillStyle = materialColor;
            for (const cell of shapePreview) {
                const px = (cell.x - vx) * cellW;
                const py = (cell.y - vy) * cellH;
                ctx.fillRect(px, py, Math.ceil(cellW), Math.ceil(cellH));
            }
            ctx.globalAlpha = 1.0;
        }

        // Cursor circle outline (brush / circle / square tools)
        if (activeTool !== 'fill' && gridX >= 0 && gridY >= 0) {
            const radius = Math.floor(brushSize / 2);
            const screenX = (gridX + 0.5 - vx) * cellW;
            const screenY = (gridY + 0.5 - vy) * cellH;
            const screenR = (radius + 0.5) * Math.min(cellW, cellH);

            ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(screenX, screenY, screenR, 0, Math.PI * 2);
            ctx.stroke();
        }
    }

    // Render free-flying particles (sparkles) with additive blending
    renderParticles(particles, viewport) {
        if (particles.count === 0) return;

        const ctx = this.ctx;
        const canvasW = this.canvas.width;
        const canvasH = this.canvas.height;
        const { x: vx, y: vy, width: vw, height: vh } = viewport;

        const scaleX = canvasW / vw;
        const scaleY = canvasH / vh;

        // Save context state and set additive blending
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';

        for (let i = 0; i < particles.count; i++) {
            const px = (particles.x[i] - vx) * scaleX;
            const py = (particles.y[i] - vy) * scaleY;

            // Skip if off screen
            if (px < -10 || px > canvasW + 10 || py < -10 || py > canvasH + 10) continue;

            const lifeRatio = particles.life[i] / particles.maxLife[i];
            const alpha = Math.min(1, lifeRatio * 1.5);

            // Sparkles get brighter in the first 20% of their life, then fade
            const brightness = lifeRatio > 0.8 ? (1 - lifeRatio) * 5 : 1;

            const r = Math.floor(particles.r[i] * brightness);
            const g = Math.floor(particles.g[i] * brightness);
            const b = Math.floor(particles.b[i] * brightness);

            const size = particles.size[i] * Math.max(scaleX, scaleY) * (0.5 + lifeRatio * 0.5);

            ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
            ctx.beginPath();
            ctx.arc(px, py, Math.max(0.5, size), 0, Math.PI * 2);
            ctx.fill();

            // Add a bright white core for extra sparkle
            if (lifeRatio > 0.3 && size > 1) {
                const coreAlpha = alpha * 0.6;
                ctx.fillStyle = `rgba(255, 255, 220, ${coreAlpha})`;
                ctx.beginPath();
                ctx.arc(px, py, Math.max(0.3, size * 0.4), 0, Math.PI * 2);
                ctx.fill();
            }
        }

        ctx.restore();
    }

    clear() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
}
