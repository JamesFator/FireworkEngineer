import { MAT } from '../constants.js';
import { MATERIALS } from '../materials.js';
import { brushOffsets } from '../tools.js';

const COOL = '79,216,208', EMBER = '255,122,44', INK = '#080b16';
const runCache = new WeakMap();

/** Horizontal runs [x, y, length] of a chamber's cells, cached per analysis result. */
function runsOf(chamber, width) {
    let runs = runCache.get(chamber);
    if (runs) return runs;
    runs = [];
    const cells = Array.from(chamber.cells).sort((a, b) => a - b);
    for (let i = 0; i < cells.length;) {
        let n = 1;
        const x = cells[i] % width;
        while (cells[i + n] === cells[i] + n && x + n < width) n++;
        runs.push([x, (cells[i] - x) / width, n]);
        i += n;
    }
    runCache.set(chamber, runs);
    return runs;
}

/** 2D canvas above the GL view: cursor, shape previews, chamber tints and markers. */
export class Overlay {
    constructor(canvas, camera) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.camera = camera;
        this.dirty = true;
        this.key = '';
        this.blank = true;
    }

    resize(w, h, dpr) {
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
        this.w = w; this.h = h; this.dpr = dpr;
        this.dirty = true;
    }

    clear() {
        if (this.blank) return;
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.blank = true;
        this.dirty = true;
    }

    /** Redraws only when the editor flagged a change or the camera moved. */
    draw(ed) {
        const cam = this.camera;
        const key = `${cam.x},${cam.y},${cam.viewH}`;
        if (!this.dirty && key === this.key) return;
        this.dirty = false;
        this.key = key;
        const g = this.ctx;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.blank = false;
        g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        g.imageSmoothingEnabled = false;
        const o = cam.worldToScreen(0, 0);
        this.ox = o.x; this.oy = o.y;
        this.s = this.h / cam.viewH;

        if (ed.mirror) this.mirrorAxis(ed.grid.width / 2);
        if (ed.analysis) {
            const list = ed.chambers;
            if (ed.showOverlay) list.forEach(c => this.chamber(c.chamber, ed.grid.width, c.chamber === ed.hoverChamber, c.label));
            else if (ed.hoverChamber) {
                const c = list.find(c => c.chamber === ed.hoverChamber);
                if (c) this.chamber(c.chamber, ed.grid.width, true, c.label);
            }
            if (ed.showOverlay) this.markers(ed.analysis);
        }
        if (ed.preview) this.preview(ed);
        else if (ed.cursor.visible && !ed.panning) this.brush(ed);
    }

    // Snap to whole css pixels so cell edges line up with the GL grid.
    X(x) { return Math.round(this.ox + x * this.s); }
    Y(y) { return Math.round(this.oy + y * this.s); }

    cellRect(x, y, w = 1, h = 1) {
        const x0 = this.X(x), y0 = this.Y(y);
        this.ctx.fillRect(x0, y0, this.X(x + w) - x0, this.Y(y + h) - y0);
    }

    /** Fill cells and draw a 2px outline around the whole footprint. */
    cells(cells, fill, line) {
        const g = this.ctx, has = new Set(cells.map(c => c.y * 4096 + c.x));
        g.fillStyle = fill;
        for (const c of cells) this.cellRect(c.x, c.y);
        if (!line) return;
        g.fillStyle = line;
        const t = 2;
        for (const { x, y } of cells) {
            const x0 = this.X(x), y0 = this.Y(y), x1 = this.X(x + 1), y1 = this.Y(y + 1);
            if (!has.has(y * 4096 + x - 1)) g.fillRect(x0 - t, y0 - t, t, y1 - y0 + 2 * t);
            if (!has.has(y * 4096 + x + 1)) g.fillRect(x1, y0 - t, t, y1 - y0 + 2 * t);
            if (!has.has((y - 1) * 4096 + x)) g.fillRect(x0 - t, y0 - t, x1 - x0 + 2 * t, t);
            if (!has.has((y + 1) * 4096 + x)) g.fillRect(x0 - t, y1, x1 - x0 + 2 * t, t);
        }
    }

    brush(ed) {
        const { x, y } = ed.cursor;
        const erase = ed.erasing || ed.tool === 'eraser' || ed.material === MAT.EMPTY;
        const color = erase ? '#ff5a4a' : MATERIALS[ed.material].toolColor;
        const off = ed.tool === 'brush' || ed.tool === 'eraser' || ed.tool === 'line' ? brushOffsets(ed.size) : [[0, 0]];
        const cells = off.map(([dx, dy]) => ({ x: x + dx, y: y + dy }));
        const g = this.ctx;
        if (ed.mirror) {
            const w = ed.grid.width - 1;
            g.globalAlpha = 0.45;
            this.cells(cells.map(c => ({ x: w - c.x, y: c.y })), color, '#e8eefc');
        }
        g.globalAlpha = erase ? 0.35 : 0.7;
        this.cells(cells, color, null);
        g.globalAlpha = 1;
        this.cells(cells, 'transparent', erase ? '#ff8a7c' : '#ffffff');
    }

    preview(ed) {
        const g = this.ctx, { cells, w, h } = ed.preview;
        const erase = ed.erasing || ed.material === MAT.EMPTY;
        g.globalAlpha = 0.75;
        this.cells(cells, erase ? '#ff5a4a' : MATERIALS[ed.material].toolColor, null);
        g.globalAlpha = 1;
        const text = `${w}\u00d7${h}`;
        g.font = '16px "FE Pixel"';
        const tw = Math.ceil(g.measureText(text).width / 2) * 2;
        const x = Math.min(this.w - tw - 24, Math.round(this.X(ed.cursor.x) / 2) * 2 + 18);
        const y = Math.max(40, Math.round(this.Y(ed.cursor.y) / 2) * 2 - 30);
        this.tag(x, y, tw, text, '#dfe6f5', '#4fd8d0');
    }

    /** Boxed label in the panel style. */
    tag(x, y, tw, text, color, border) {
        const g = this.ctx;
        g.fillStyle = border;
        g.fillRect(x, y - 2, tw + 10, 24);
        g.fillRect(x - 2, y, tw + 14, 20);
        g.fillStyle = '#10162a';
        g.fillRect(x, y, tw + 10, 20);
        g.fillStyle = color;
        g.font = '16px "FE Pixel"';
        g.textBaseline = 'alphabetic';
        g.fillText(text, x + 6, y + 17);
    }

    mirrorAxis(ax) {
        const g = this.ctx, x = this.X(ax) - 1;
        g.fillStyle = `rgba(${COOL},.55)`;
        const top = Math.max(0, this.Y(0)), bot = Math.min(this.h, this.Y(250));
        for (let y = top; y < bot; y += 12) g.fillRect(x, y, 2, 6);
    }

    chamber(ch, width, hot, label) {
        const g = this.ctx, rgb = ch.sealed ? EMBER : COOL;
        const runs = runsOf(ch, width);
        g.fillStyle = `rgba(${rgb},${hot ? 0.55 : 0.3})`;
        for (const [x, y, n] of runs) this.cellRect(x, y, n);
        // Edge line, so the chamber's shape reads even over busy fillings.
        const set = new Set(ch.cells);
        g.fillStyle = `rgba(${rgb},${hot ? 1 : 0.85})`;
        for (const [x, y, n] of runs) {
            const y0 = this.Y(y), y1 = this.Y(y + 1), i = y * width + x;
            g.fillRect(this.X(x), y0, 2, y1 - y0);
            g.fillRect(this.X(x + n) - 2, y0, 2, y1 - y0);
            for (let k = 0; k < n; k++) {
                const x0 = this.X(x + k), cw = this.X(x + k + 1) - x0;
                if (!set.has(i + k - width)) g.fillRect(x0, y0, cw, 2);
                if (!set.has(i + k + width)) g.fillRect(x0, y1 - 2, cw, 2);
            }
        }
        for (const o of ch.openings || []) this.nozzle(o);
        if (label) {
            const [x, y] = runs[0];
            this.tag(this.X(x) - 26 & ~1, this.Y(y) & ~1, 8, label, `rgb(${rgb})`, `rgb(${rgb})`);
        }
    }

    /** Blocky arrow leaving the nozzle, with the throat width next to it. */
    nozzle(o) {
        const g = this.ctx, u = 3;
        const x0 = this.ox + o.x * this.s, y0 = this.oy + o.y * this.s;
        const plot = (a, b) => { // a along the exhaust, b across, in blocks
            const px = x0 + (o.dx * a - o.dy * b) * u, py = y0 + (o.dy * a + o.dx * b) * u;
            g.fillRect(Math.round(px / u) * u, Math.round(py / u) * u, u, u);
        };
        for (const [grow, color] of [[1, INK], [0, `rgb(${COOL})`]]) {
            g.fillStyle = color;
            for (let a = 3 - grow; a <= 8; a++) for (let b = -1 - grow; b <= 1 + grow; b++) plot(a, b);
            for (let k = 0; k <= 4 + grow; k++) for (let b = -(4 + grow - k); b <= 4 + grow - k; b++) plot(9 + k - (grow && k === 0 ? 1 : 0), b);
        }
        const text = String(Math.round(o.throat)), tw = text.length * 10 - 2;
        const lx = x0 + o.dx * 26 + (Math.abs(o.dy) > 0.5 ? 22 : -8), ly = y0 + o.dy * 26 + (Math.abs(o.dy) > 0.5 ? -10 : 20);
        this.tag(Math.round(lx / 2) * 2, Math.round(ly / 2) * 2, tw, text, `rgb(${COOL})`, `rgb(${COOL})`);
    }

    markers(an) {
        for (const b of an.bodies) {
            if (b.cop) this.cop(b.cop);
            if (b.com) this.com(b.com);
        }
        if (an.fuseStart) {
            const x = Math.round((this.ox + (an.fuseStart.x + 0.5) * this.s) / 2) * 2, y = Math.round((this.oy + (an.fuseStart.y + 0.5) * this.s) / 2) * 2;
            this.sprite(x, y, [
                '.....k.....', '..k.kok.k..', '.kokkokkok.', '..koooook..', '.kkowwwokk.', 'koowwwwwook', '.kkowwwokk.', '..koooook..', '.kokkokkok.', '..k.kok.k..', '.....k.....',
            ], { k: INK, o: '#ff7a2c', w: '#fff0b0' });
        }
    }

    com(p) {
        this.disc(p, (dx, dy, d) => d > 4.4 ? INK : (dx < 0) === (dy < 0) ? '#fff' : '#161c33');
    }

    cop(p) {
        this.disc(p, (dx, dy, d) => d > 4.4 ? INK : d > 2.6 ? `rgb(${COOL})` : d < 1 ? '#fff' : INK);
    }

    /** 12x12 block disc centred on a grid point. */
    disc(p, color) {
        const g = this.ctx, u = 2;
        const cx = Math.round((this.ox + p.x * this.s) / u) * u, cy = Math.round((this.oy + p.y * this.s) / u) * u;
        for (let j = -6; j < 6; j++) for (let i = -6; i < 6; i++) {
            const d = Math.hypot(i + 0.5, j + 0.5);
            if (d > 6) continue;
            g.fillStyle = color(i + 0.5, j + 0.5, d - 0.7);
            g.fillRect(cx + i * u, cy + j * u, u, u);
        }
    }

    sprite(cx, cy, rows, pal, u = 2) {
        const g = this.ctx;
        rows.forEach((row, j) => [...row].forEach((ch, i) => {
            if (!pal[ch]) return;
            g.fillStyle = pal[ch];
            g.fillRect(cx + (i - row.length / 2 | 0) * u, cy + (j - (rows.length >> 1)) * u, u, u);
        }));
    }
}
