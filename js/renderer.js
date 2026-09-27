import { MATERIALS } from './materials.js';
import { MAT, BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT, PARTICLE_DEBRIS } from './constants.js';

export class Renderer {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.imageData = null;
        this.pixels = null;
        // Pre-generate star positions (fixed so they don't flicker)
        this.stars = [];
        for (let i = 0; i < 280; i++) {
            this.stars.push({
                x: Math.random(),
                y: Math.random() * 0.88,
                brightness: 0.25 + Math.random() * 0.75,
                size: Math.random() < 0.08 ? 2 : 1,
                twinkle: Math.random() * Math.PI * 2,
                twinkleSpeed: 0.5 + Math.random() * 1.5,
            });
        }
        // Soft ground hills silhouette (normalized 0..1 across width)
        this.hills = [];
        for (let i = 0; i <= 24; i++) {
            this.hills.push(0.55 + Math.sin(i * 0.7) * 0.18 + Math.sin(i * 1.9) * 0.08);
        }
        this.flashAlpha = 0;
        this.flashColor = [255, 220, 160];
        this.time = 0;
        this.isLaunch = false;
    }

    setFlash(alpha, r = 255, g = 220, b = 160) {
        this.flashAlpha = Math.max(this.flashAlpha, alpha);
        this.flashColor = [r, g, b];
    }

    // Render the grid to the canvas with a given viewport
    // groundY is the grid Y coordinate where the ground starts (default: grid.height, i.e. bottom)
    // shakeX/shakeY are screen-pixel offsets
    renderGrid(grid, viewport, groundY, options = {}) {
        const { x: vx, y: vy, width: vw, height: vh } = viewport;
        const canvasW = this.canvas.width;
        const canvasH = this.canvas.height;
        if (groundY === undefined) groundY = grid.height;
        this.isLaunch = !!options.isLaunch;
        this.time = options.time || this.time;
        const shakeX = options.shakeX || 0;
        const shakeY = options.shakeY || 0;

        // Calculate cell size in pixels
        const cellW = canvasW / vw;
        const cellH = canvasH / vh;

        const ctx = this.ctx;
        ctx.save();
        if (shakeX || shakeY) {
            ctx.translate(shakeX, shakeY);
        }

        // For large zoom (cells > 1px), use fillRect
        // For small zoom (cells <= 1px), use ImageData
        if (cellW >= 2 && cellH >= 2) {
            this.renderGridRects(grid, vx, vy, vw, vh, cellW, cellH, groundY);
        } else {
            this.renderGridImageData(grid, vx, vy, vw, vh, canvasW, canvasH, groundY);
        }

        ctx.restore();

        // Flash overlay (screen space, ignores shake for punch)
        if (this.flashAlpha > 0.01) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            const [fr, fg, fb] = this.flashColor;
            ctx.fillStyle = `rgba(${fr},${fg},${fb},${Math.min(1, this.flashAlpha)})`;
            ctx.fillRect(0, 0, canvasW, canvasH);
            ctx.restore();
            this.flashAlpha *= 0.82;
        } else {
            this.flashAlpha = 0;
        }
    }

    drawNightSky(ctx, canvasW, canvasH, grassLine) {
        const skyH = Math.max(0, Math.min(grassLine, canvasH));
        if (skyH <= 0) return;

        // Vertical gradient: deep indigo → near-black → soft horizon glow
        const grad = ctx.createLinearGradient(0, 0, 0, skyH);
        if (this.isLaunch) {
            grad.addColorStop(0, '#02010a');
            grad.addColorStop(0.45, '#07071a');
            grad.addColorStop(0.78, '#0c1028');
            grad.addColorStop(1, '#1a1430');
        } else {
            grad.addColorStop(0, '#080812');
            grad.addColorStop(0.7, '#0b0b1a');
            grad.addColorStop(1, '#12101e');
        }
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvasW, skyH);

        // Subtle horizon glow
        if (this.isLaunch && skyH > 40) {
            const hg = ctx.createLinearGradient(0, skyH - 60, 0, skyH);
            hg.addColorStop(0, 'rgba(40, 30, 70, 0)');
            hg.addColorStop(1, 'rgba(60, 40, 90, 0.35)');
            ctx.fillStyle = hg;
            ctx.fillRect(0, skyH - 60, canvasW, 60);
        }

        // Stars with gentle twinkle
        for (const star of this.stars) {
            const sx = star.x * canvasW;
            const sy = star.y * skyH;
            if (sy >= skyH) continue;
            const tw = 0.65 + 0.35 * Math.sin(this.time * 0.002 * star.twinkleSpeed + star.twinkle);
            const alpha = star.brightness * tw * (this.isLaunch ? 1 : 0.7);
            ctx.fillStyle = `rgba(255, 255, 240, ${alpha})`;
            ctx.fillRect(sx, sy, star.size, star.size);
            if (star.size > 1 && alpha > 0.6) {
                ctx.fillStyle = `rgba(200, 210, 255, ${alpha * 0.35})`;
                ctx.fillRect(sx - 1, sy, star.size + 2, 1);
            }
        }
    }

    drawGround(ctx, canvasW, canvasH, grassLine) {
        if (grassLine >= canvasH) return;

        // Dark ground fill
        ctx.fillStyle = '#0d160a';
        ctx.fillRect(0, grassLine, canvasW, canvasH - grassLine);

        // Hill silhouette just above the grass line
        if (this.isLaunch) {
            const hillH = Math.max(8, Math.min(36, canvasH * 0.04));
            ctx.beginPath();
            ctx.moveTo(0, grassLine + 2);
            for (let i = 0; i <= 24; i++) {
                const x = (i / 24) * canvasW;
                const y = grassLine - this.hills[i] * hillH;
                ctx.lineTo(x, y);
            }
            ctx.lineTo(canvasW, grassLine + 2);
            ctx.closePath();
            ctx.fillStyle = '#0a1208';
            ctx.fill();
        }

        // Grass edge
        ctx.fillStyle = '#1e3d16';
        ctx.fillRect(0, grassLine, canvasW, Math.max(2, Math.floor(canvasH * 0.006)));
        ctx.fillStyle = '#2a5a1e';
        ctx.fillRect(0, grassLine, canvasW, 1);
    }

    renderGridRects(grid, vx, vy, vw, vh, cellW, cellH, groundY) {
        const ctx = this.ctx;
        const canvasW = this.canvas.width;
        const canvasH = this.canvas.height;

        // Compute grass line in screen pixels from grid groundY
        const grassLine = Math.floor((groundY - vy) * cellH);

        this.drawNightSky(ctx, canvasW, canvasH, grassLine);
        this.drawGround(ctx, canvasW, canvasH, grassLine);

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

        // Fill background with approximate night sky gradient + grass
        for (let py = 0; py < canvasH; py++) {
            const rowStart = py * canvasW * 4;
            let r, g, b;
            if (py < grassPixelY) {
                const t = grassPixelY > 0 ? py / grassPixelY : 0;
                // Deep indigo → horizon purple
                r = Math.floor(2 + t * 22);
                g = Math.floor(1 + t * 14);
                b = Math.floor(10 + t * 28);
            } else if (py <= grassPixelY + 1) {
                r = 42; g = 90; b = 30;
            } else {
                r = 13; g = 22; b = 10;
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
            const tw = 0.7 + 0.3 * Math.sin(this.time * 0.002 * star.twinkleSpeed + star.twinkle);
            const bright = Math.floor(star.brightness * tw * 255);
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

    // Render free-flying particles (sparkles) with additive blending + trails
    renderParticles(particles, viewport, options = {}) {
        if (particles.count === 0) return;

        const ctx = this.ctx;
        const canvasW = this.canvas.width;
        const canvasH = this.canvas.height;
        const { x: vx, y: vy, width: vw, height: vh } = viewport;
        const shakeX = options.shakeX || 0;
        const shakeY = options.shakeY || 0;

        const scaleX = canvasW / vw;
        const scaleY = canvasH / vh;
        const sizeScale = Math.max(scaleX, scaleY);

        ctx.save();
        if (shakeX || shakeY) ctx.translate(shakeX, shakeY);

        // ---- Debris first: solid pixel chunks (no additive bloom) ----
        ctx.globalCompositeOperation = 'source-over';
        for (let i = 0; i < particles.count; i++) {
            if (particles.kind[i] !== PARTICLE_DEBRIS) continue;
            const px = (particles.x[i] - vx) * scaleX;
            const py = (particles.y[i] - vy) * scaleY;
            if (px < -40 || px > canvasW + 40 || py < -40 || py > canvasH + 40) continue;

            const lifeRatio = particles.life[i] / particles.maxLife[i];
            // Stay mostly opaque until late so torn cardboard reads as solid pieces
            const alpha = lifeRatio > 0.2 ? 0.95 : Math.max(0.15, lifeRatio * 4);
            const size = Math.max(1.5, particles.size[i] * sizeScale * 0.85);
            const r = particles.r[i], g = particles.g[i], b = particles.b[i];

            // Square-ish pixel chunk (cardboard shard)
            const w = size * (0.9 + (i % 3) * 0.15);
            const h = size * (0.7 + ((i + 1) % 3) * 0.2);
            ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
            ctx.fillRect(px - w / 2, py - h / 2, w, h);
            // Darker edge for depth
            ctx.fillStyle = `rgba(${Math.floor(r * 0.55)}, ${Math.floor(g * 0.55)}, ${Math.floor(b * 0.55)}, ${alpha * 0.7})`;
            ctx.fillRect(px - w / 2, py + h / 2 - Math.max(1, h * 0.25), w, Math.max(1, h * 0.25));
        }

        // ---- Sparkles: additive glow ----
        ctx.globalCompositeOperation = 'lighter';
        ctx.lineCap = 'round';

        for (let i = 0; i < particles.count; i++) {
            if (particles.kind[i] === PARTICLE_DEBRIS) continue;
            const px = (particles.x[i] - vx) * scaleX;
            const py = (particles.y[i] - vy) * scaleY;

            // Skip if off screen
            if (px < -40 || px > canvasW + 40 || py < -40 || py > canvasH + 40) continue;

            const lifeRatio = particles.life[i] / particles.maxLife[i];
            const alpha = Math.min(1, lifeRatio * 1.6);

            // Sparkles get brighter early, then fade
            const brightness = lifeRatio > 0.75 ? (1 - lifeRatio) * 4 + 0.6 : 1.15;

            const r = Math.min(255, Math.floor(particles.r[i] * brightness));
            const g = Math.min(255, Math.floor(particles.g[i] * brightness));
            const b = Math.min(255, Math.floor(particles.b[i] * brightness));

            const size = particles.size[i] * sizeScale * (0.55 + lifeRatio * 0.7);

            // Short motion trail
            if (particles.trail[i] && lifeRatio > 0.15) {
                const ppx = (particles.px[i] - vx) * scaleX;
                const ppy = (particles.py[i] - vy) * scaleY;
                const dx = px - ppx;
                const dy = py - ppy;
                const dist = Math.hypot(dx, dy);
                if (dist > 0.8) {
                    ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${alpha * 0.45})`;
                    ctx.lineWidth = Math.max(0.6, size * 0.55);
                    ctx.beginPath();
                    ctx.moveTo(ppx, ppy);
                    ctx.lineTo(px, py);
                    ctx.stroke();
                }
            }

            // Soft bloom halo
            if (size > 1.2 && lifeRatio > 0.2) {
                ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha * 0.22})`;
                ctx.beginPath();
                ctx.arc(px, py, size * 2.2, 0, Math.PI * 2);
                ctx.fill();
            }

            ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
            ctx.beginPath();
            ctx.arc(px, py, Math.max(0.6, size), 0, Math.PI * 2);
            ctx.fill();

            // Bright white core for extra sparkle
            if (lifeRatio > 0.25 && size > 1) {
                const coreAlpha = alpha * 0.7;
                ctx.fillStyle = `rgba(255, 255, 230, ${coreAlpha})`;
                ctx.beginPath();
                ctx.arc(px, py, Math.max(0.35, size * 0.38), 0, Math.PI * 2);
                ctx.fill();
            }
        }

        ctx.restore();
    }

    clear() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
}
