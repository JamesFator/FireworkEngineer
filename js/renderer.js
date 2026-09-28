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
        // Perf: Uint32 ImageData view + rgba() string cache (avoid allocs / slow fills)
        this._u32 = null;
        this._rgbaCache = new Map();
        this._matColorsU32 = null;
    }

    _rgba(r, g, b, a) {
        // Quantize alpha to centi-units for cache key
        const aq = (a * 100 + 0.5) | 0;
        const key = (r << 24) | (g << 16) | (b << 8) | (aq & 255);
        let s = this._rgbaCache.get(key);
        if (s === undefined) {
            s = `rgba(${r},${g},${b},${aq / 100})`;
            if (this._rgbaCache.size > 4096) this._rgbaCache.clear();
            this._rgbaCache.set(key, s);
        }
        return s;
    }

    // Pack RGBA into little-endian Uint32 for ImageData (R,G,B,A byte order)
    _packRGBA(r, g, b, a = 255) {
        return (a << 24) | (b << 16) | (g << 8) | r;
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

        // Allocate ImageData + Uint32 view if needed (row fills via u32.fill)
        if (!this.imageData || this.imageData.width !== canvasW || this.imageData.height !== canvasH) {
            this.imageData = ctx.createImageData(canvasW, canvasH);
            this.pixels = this.imageData.data;
            this._u32 = new Uint32Array(this.pixels.buffer);
        }

        const u32 = this._u32;

        // Compute scales and grass line
        const scaleX = canvasW / vw;
        const scaleY = canvasH / vh;
        const grassPixelY = Math.floor((groundY - vy) * scaleY);

        // Fill background with Uint32 row fills (much faster than per-pixel byte writes)
        const grassCol = this._packRGBA(42, 90, 30);
        const dirtCol = this._packRGBA(13, 22, 10);
        for (let py = 0; py < canvasH; py++) {
            let col;
            if (py < grassPixelY) {
                const t = grassPixelY > 0 ? py / grassPixelY : 0;
                const r = (2 + t * 22) | 0;
                const g = (1 + t * 14) | 0;
                const b = (10 + t * 28) | 0;
                col = this._packRGBA(r, g, b);
            } else if (py <= grassPixelY + 1) {
                col = grassCol;
            } else {
                col = dirtCol;
            }
            const rowStart = py * canvasW;
            u32.fill(col, rowStart, rowStart + canvasW);
        }

        // Stars (in ImageData mode)
        const skyCap = Math.min(grassPixelY, canvasH);
        for (const star of this.stars) {
            const sx = (star.x * canvasW) | 0;
            const sy = (star.y * skyCap) | 0;
            if (sy >= grassPixelY || sy < 0 || sx < 0 || sx >= canvasW) continue;
            const tw = 0.7 + 0.3 * Math.sin(this.time * 0.002 * star.twinkleSpeed + star.twinkle);
            const bright = (star.brightness * tw * 255) | 0;
            u32[sy * canvasW + sx] = this._packRGBA(bright, bright, (bright * 0.94) | 0);
        }

        // Pre-parse material colors into RGB + packed for speed
        if (!this._matColors) {
            this._matColors = {};
            this._matColorsU32 = {};
            for (const [id, mat] of Object.entries(MATERIALS)) {
                if (mat.color) {
                    const r = parseInt(mat.color.slice(1, 3), 16);
                    const g = parseInt(mat.color.slice(3, 5), 16);
                    const b = parseInt(mat.color.slice(5, 7), 16);
                    this._matColors[id] = [r, g, b];
                    this._matColorsU32[id] = this._packRGBA(r, g, b);
                }
            }
        }

        const matColors = this._matColors;
        const matU32 = this._matColorsU32;
        const gw = grid.width;
        const materialId = grid.materialId;
        const temperature = grid.temperature;

        // Map grid cells to pixels — clamp loops once
        const y0 = Math.max(0, vy | 0);
        const y1 = Math.min(grid.height, ((vy + vh) | 0));
        const x0 = Math.max(0, vx | 0);
        const x1 = Math.min(gw, ((vx + vw) | 0));

        for (let y = y0; y < y1; y++) {
            const rowBase = y * gw;
            const py1 = ((y - vy) * scaleY) | 0;
            const py2 = Math.max(py1 + 1, (((y - vy + 1) * scaleY) | 0));
            if (py2 <= 0 || py1 >= canvasH) continue;
            const pyStart = py1 < 0 ? 0 : py1;
            const pyEnd = py2 > canvasH ? canvasH : py2;

            for (let x = x0; x < x1; x++) {
                const gi = rowBase + x;
                const matId = materialId[gi];
                if (matId === MAT.EMPTY) continue;

                const rgb = matColors[matId];
                if (!rgb) continue;

                let packed;
                const temp = temperature[gi];
                if (temp > 1.0) {
                    const glow = Math.min(temp / 10, 1);
                    const r = (rgb[0] + (255 - rgb[0]) * glow) | 0;
                    const g = (rgb[1] + (180 - rgb[1]) * glow * 0.7) | 0;
                    const b = (rgb[2] * (1 - glow * 0.8)) | 0;
                    packed = this._packRGBA(r, g, b);
                } else {
                    packed = matU32[matId];
                }

                const px1 = ((x - vx) * scaleX) | 0;
                const px2 = Math.max(px1 + 1, (((x - vx + 1) * scaleX) | 0));
                if (px2 <= 0 || px1 >= canvasW) continue;
                const pxStart = px1 < 0 ? 0 : px1;
                const pxEnd = px2 > canvasW ? canvasW : px2;

                for (let py = pyStart; py < pyEnd; py++) {
                    const row = py * canvasW;
                    u32.fill(packed, row + pxStart, row + pxEnd);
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

    // Render free-flying particles (sparkles) with additive blending + trails.
    // Fast path (zoomed-out launch): fillRect + fewer path ops; quality path keeps arcs.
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
        // Launch camera is usually << 2px/cell — arcs/halos dominate frame time
        const fast = sizeScale < 2.2;

        ctx.save();
        if (shakeX || shakeY) ctx.translate(shakeX, shakeY);

        // ---- Debris first: solid pixel chunks (no additive bloom) ----
        ctx.globalCompositeOperation = 'source-over';
        const count = particles.count;
        const kind = particles.kind;
        const pxArr = particles.x, pyArr = particles.y;
        const lifeArr = particles.life, maxLifeArr = particles.maxLife;
        const sizeArr = particles.size;
        const rArr = particles.r, gArr = particles.g, bArr = particles.b;

        const angleArr = particles.angle;
        for (let i = 0; i < count; i++) {
            if (kind[i] !== PARTICLE_DEBRIS) continue;
            const px = (pxArr[i] - vx) * scaleX;
            const py = (pyArr[i] - vy) * scaleY;
            if (px < -40 || px > canvasW + 40 || py < -40 || py > canvasH + 40) continue;

            const lifeRatio = lifeArr[i] / maxLifeArr[i];
            const alpha = lifeRatio > 0.2 ? 0.95 : Math.max(0.15, lifeRatio * 4);
            const size = Math.max(1.5, sizeArr[i] * sizeScale * 0.85);
            const r = rArr[i], g = gArr[i], b = bArr[i];

            const w = size * (0.9 + (i % 3) * 0.15);
            const h = size * (0.7 + ((i + 1) % 3) * 0.2);
            const ang = angleArr ? angleArr[i] : 0;
            ctx.save();
            ctx.translate(px, py);
            if (ang) ctx.rotate(ang);
            ctx.fillStyle = this._rgba(r, g, b, alpha);
            ctx.fillRect(-w / 2, -h / 2, w, h);
            if (!fast) {
                ctx.fillStyle = this._rgba((r * 0.55) | 0, (g * 0.55) | 0, (b * 0.55) | 0, alpha * 0.7);
                ctx.fillRect(-w / 2, h / 2 - Math.max(1, h * 0.25), w, Math.max(1, h * 0.25));
            }
            ctx.restore();
        }

        // ---- Sparkles: additive glow ----
        ctx.globalCompositeOperation = 'lighter';
        if (!fast) ctx.lineCap = 'round';

        const trail = particles.trail;
        const ppxArr = particles.px, ppyArr = particles.py;

        for (let i = 0; i < count; i++) {
            if (kind[i] === PARTICLE_DEBRIS) continue;
            const px = (pxArr[i] - vx) * scaleX;
            const py = (pyArr[i] - vy) * scaleY;
            if (px < -40 || px > canvasW + 40 || py < -40 || py > canvasH + 40) continue;

            const lifeRatio = lifeArr[i] / maxLifeArr[i];
            const alpha = Math.min(1, lifeRatio * 1.6);
            const brightness = lifeRatio > 0.75 ? (1 - lifeRatio) * 4 + 0.6 : 1.15;

            const r = Math.min(255, (rArr[i] * brightness) | 0);
            const g = Math.min(255, (gArr[i] * brightness) | 0);
            const b = Math.min(255, (bArr[i] * brightness) | 0);

            const size = sizeArr[i] * sizeScale * (0.55 + lifeRatio * 0.7);

            if (fast) {
                // Rect approx — 1–2 fillRects instead of 3 arcs + trail stroke
                const s = Math.max(0.8, size);
                if (trail[i] && lifeRatio > 0.2) {
                    const ppx = (ppxArr[i] - vx) * scaleX;
                    const ppy = (ppyArr[i] - vy) * scaleY;
                    const dx = px - ppx, dy = py - ppy;
                    if (dx * dx + dy * dy > 1.0) {
                        ctx.fillStyle = this._rgba(r, g, b, alpha * 0.35);
                        ctx.fillRect((ppx + px) * 0.5 - s * 0.25, (ppy + py) * 0.5 - s * 0.25, Math.abs(dx) + s * 0.5, Math.abs(dy) + s * 0.5);
                    }
                }
                ctx.fillStyle = this._rgba(r, g, b, alpha);
                ctx.fillRect(px - s, py - s, s * 2, s * 2);
                if (lifeRatio > 0.35 && s > 1.2) {
                    const cs = s * 0.4;
                    ctx.fillStyle = this._rgba(255, 255, 230, alpha * 0.65);
                    ctx.fillRect(px - cs, py - cs, cs * 2, cs * 2);
                }
                continue;
            }

            // Quality path (close zoom / design-adjacent): trails + arcs
            if (trail[i] && lifeRatio > 0.15) {
                const ppx = (ppxArr[i] - vx) * scaleX;
                const ppy = (ppyArr[i] - vy) * scaleY;
                const dx = px - ppx;
                const dy = py - ppy;
                const dist = Math.hypot(dx, dy);
                if (dist > 0.8) {
                    ctx.strokeStyle = this._rgba(r, g, b, alpha * 0.45);
                    ctx.lineWidth = Math.max(0.6, size * 0.55);
                    ctx.beginPath();
                    ctx.moveTo(ppx, ppy);
                    ctx.lineTo(px, py);
                    ctx.stroke();
                }
            }

            if (size > 1.2 && lifeRatio > 0.2) {
                ctx.fillStyle = this._rgba(r, g, b, alpha * 0.22);
                ctx.beginPath();
                ctx.arc(px, py, size * 2.2, 0, Math.PI * 2);
                ctx.fill();
            }

            ctx.fillStyle = this._rgba(r, g, b, alpha);
            ctx.beginPath();
            ctx.arc(px, py, Math.max(0.6, size), 0, Math.PI * 2);
            ctx.fill();

            if (lifeRatio > 0.25 && size > 1) {
                ctx.fillStyle = this._rgba(255, 255, 230, alpha * 0.7);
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
