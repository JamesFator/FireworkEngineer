import { BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT, PK } from './constants.js';
import { IS_STAR, IS_GRAIN } from './materials.js';

const DESIGN_MIN_H = 16;
const DESIGN_MAX_H = 330;
const FLIGHT_MIN_H = 150;
const FLIGHT_MAX_H = 4000;
const GROUND_FRAC = 0.30;     // resting centre height above ground, in view heights (ground in lower fifth)
const WATER_FRAC = 0.15;      // hard limit: ground never higher than 35% from the bottom
const SAMPLES = 240;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const finite = (v, d) => (Number.isFinite(v) ? v : d);

// Critically damped spring. Exact step, so it is stable for any dt.
class Spring {
    constructor(v = 0) { this.v = v; this.d = 0; }
    set(v) { this.v = v; this.d = 0; }
    step(target, omega, dt) {
        const x = this.v - target;
        const e = Math.exp(-omega * dt);
        const k = (this.d + omega * x) * dt;
        this.v = target + (x + k) * e;
        this.d = (this.d - omega * k) * e;
        return this.v;
    }
}

export class Camera {
    constructor() {
        this.canvasW = 960; this.canvasH = 540;
        this.x = BUILD_GRID_WIDTH / 2;
        this.y = BUILD_GRID_HEIGHT / 2;
        this.viewH = BUILD_GRID_HEIGHT * 1.1;
        this.sx = new Spring(); this.sy = new Spring(); this.sz = new Spring(Math.log(300));
        this.shakeMag = 0; this.shakeT = 0;
        this._sampX = new Float32Array(SAMPLES);
        this._sampY = new Float32Array(SAMPLES);
        this._box = { x0: 0, y0: 0, x1: 0, y1: 0, any: false };
        this._resetFlight();
    }

    get aspect() { return this.canvasW / this.canvasH; }
    get viewW() { return this.viewH * this.aspect; }

    setCanvas(w, h) {
        if (w > 0 && h > 0) { this.canvasW = w; this.canvasH = h; }
    }

    screenToWorld(px, py) {
        const u = this.viewH / this.canvasH;
        return { x: this.x + (px - this.canvasW / 2) * u, y: this.y + (py - this.canvasH / 2) * u };
    }

    worldToScreen(wx, wy) {
        const s = this.canvasH / this.viewH;
        return { x: (wx - this.x) * s + this.canvasW / 2, y: (wy - this.y) * s + this.canvasH / 2 };
    }

    // ---- editor ----

    frameDesign(bounds) {
        const W = BUILD_GRID_WIDTH, H = BUILD_GRID_HEIGHT;
        if (!bounds) {
            this.x = W / 2; this.y = H / 2;
            this.viewH = Math.min(DESIGN_MAX_H, Math.max(H, W / this.aspect) * 1.08);
            return;
        }
        const w = bounds.maxX - bounds.minX + 1, h = bounds.maxY - bounds.minY + 1;
        this.x = bounds.minX + w / 2;
        this.y = bounds.minY + h / 2;
        this.viewH = clamp(Math.max(h * 1.35, (w * 1.35) / this.aspect, 70), DESIGN_MIN_H, DESIGN_MAX_H);
        this._clampDesign();
    }

    // factor > 1 zooms in. The world point under the cursor stays put.
    zoomAt(px, py, factor) {
        if (!(factor > 0) || !Number.isFinite(factor)) return;
        const a = this.screenToWorld(px, py);
        this.viewH = clamp(this.viewH / factor, DESIGN_MIN_H, DESIGN_MAX_H);
        const b = this.screenToWorld(px, py);
        this.x += a.x - b.x;
        this.y += a.y - b.y;
        this._clampDesign();
    }

    // Content follows the drag.
    panBy(dxPx, dyPx) {
        const u = this.viewH / this.canvasH;
        this.x -= dxPx * u;
        this.y -= dyPx * u;
        this._clampDesign();
    }

    _clampDesign() {
        this.x = clamp(finite(this.x, BUILD_GRID_WIDTH / 2), 0, BUILD_GRID_WIDTH);
        this.y = clamp(finite(this.y, BUILD_GRID_HEIGHT / 2), 0, BUILD_GRID_HEIGHT);
    }

    // ---- flight ----

    _resetFlight() {
        this.homeX = 0;
        this.baseH = FLIGHT_MIN_H;
        this.rate = 60;               // sim ticks per real second, follows time warp
        this.lastTick = 0;
        this.holdH = 0;               // smallest view allowed while a burst is being shown
        this.launched = false;
        this.quiet = 0;               // seconds with nothing worth following
        this.offX = 0; this.offY = 0; // blends focus changes so a new lead never jerks
        this.tail = 0;                // 0..1, leaving a trail of stars
        this.leadId = null;
        this.payload = new Map();
        this.shakeMag = 0;
    }

    startFlight(world) {
        this._resetFlight();
        let x0 = Infinity, x1 = -Infinity, top = 0;
        for (const b of world?.bodies ?? []) {
            const r = Math.hypot(b.w, b.h) / 2;
            const hx = b.angle ? r : b.w / 2;
            x0 = Math.min(x0, b.x - hx); x1 = Math.max(x1, b.x + hx);
            top = Math.max(top, -(b.y - (b.comY ?? b.h / 2)));
        }
        if (!Number.isFinite(x0 + x1)) { x0 = -10; x1 = 10; }
        this.homeX = (x0 + x1) / 2;
        const designH = finite(top, 40);
        this.baseH = clamp(Math.max(designH * 2.2, ((x1 - x0) * 1.5) / this.aspect), FLIGHT_MIN_H, 700);
        this.sz.set(Math.log(this.baseH));
        this.sx.set(this.homeX);
        this.sy.set(-GROUND_FRAC * this.baseH);
        this.lastTick = finite(world?.time, 0);
        this._apply(0);
    }

    // True while a body still carries stars or fuel, so something may yet happen to it.
    _hasPayload(b, tick) {
        let e = this.payload.get(b.id);
        if (!e) this.payload.set(b.id, e = { tick: -99, has: true });
        if (tick - e.tick > 20) {
            e.tick = tick; e.has = false;
            const m = b.mat;
            for (let i = 0; i < m.length; i++) if (IS_STAR[m[i]] || IS_GRAIN[m[i]]) { e.has = true; break; }
        }
        return e.has;
    }

    // Robust bounds (6th to 94th percentile) of the burning stars from a strided sample.
    _starBounds(ps, out) {
        out.any = false;
        if (!ps || !ps.count) return 0;
        const n = ps.count, kind = ps.kind;
        let stars = 0;
        for (let i = 0; i < n; i++) if (kind[i] === PK.STAR) stars++;
        if (stars < 4) return stars;
        const stride = Math.max(1, Math.ceil(stars / SAMPLES));
        let k = 0, seen = 0;
        for (let i = 0; i < n && k < SAMPLES; i++) {
            if (kind[i] !== PK.STAR) continue;
            if (seen++ % stride) continue;
            // where the star will be shortly, so the view opens before the burst fills it
            const x = ps.x[i] + ps.vx[i] * 14, y = ps.y[i] + ps.vy[i] * 10;
            if (x - x !== 0 || y - y !== 0) continue;
            this._sampX[k] = x; this._sampY[k++] = y;
        }
        if (k < 3) return stars;
        const sx = this._sampX.subarray(0, k).sort(), sy = this._sampY.subarray(0, k).sort();
        const lo = Math.floor((k - 1) * 0.06), hi = Math.ceil((k - 1) * 0.94);
        out.x0 = sx[lo]; out.x1 = sx[hi]; out.y0 = sy[lo]; out.y1 = sy[hi];
        out.any = true;
        return stars;
    }

    updateFlight(world, dtSeconds, alpha = 1) {
        const dt = clamp(finite(dtSeconds, 0), 0, 0.1);
        if (dt === 0 || !world) { this._apply(0); return; }
        const tick = world.time + alpha;
        const inst = clamp((tick - this.lastTick) / dt, 0, 300);
        this.lastTick = tick;
        this.rate += (inst - this.rate) * (1 - Math.exp(-dt * 8));
        const warp = clamp(this.rate / 60, 1, 4);

        const curH = Math.exp(this.sz.v);
        const box = this._box;
        const stars = this._starBounds(world.particles, box);
        // Stars leaking from an unburst rocket are a trail, not something to zoom out for.
        const showBurst = box.any && (world.stats?.bursts ?? 1) > 0;

        // Bodies worth keeping in frame
        const lead = world.leadBody;
        const now = world.time;
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        let vx = 0, vy = 0, moving = false;
        const lerp = (a, b) => a + (b - a) * alpha;
        for (const b of world.bodies) {
            if (b.isStatic) continue;
            const thrust = b.thrusts && b.thrusts.length > 0;
            const payload = this._hasPayload(b, now);
            const up = -b.y > b.h * 0.6 + 6 || Math.hypot(b.vx, b.vy) > 0.4;
            const isLead = b === lead;
            if (isLead && (up || thrust)) this.launched = true;
            const keep = isLead ? (!showBurst || thrust || payload) : ((thrust || (payload && up)) && b.mass > 8);
            if (!keep || !(up || thrust || !this.launched)) continue;
            const bx = lerp(b.px, b.x), by = lerp(b.py, b.y);
            if (!Number.isFinite(bx + by)) continue;
            // A straggler far away must not blow the framing apart.
            if (!isLead && lead && Math.hypot(bx - lead.x, by - lead.y) > 1400) continue;
            const r = Math.max(b.w, b.h) / 2;
            x0 = Math.min(x0, bx - r); x1 = Math.max(x1, bx + r);
            y0 = Math.min(y0, by - r); y1 = Math.max(y1, by + r);
            if (isLead) { vx = finite(b.vx, 0); vy = finite(b.vy, 0); }
            moving = moving || up || thrust;
        }
        const hasBody = x0 <= x1;

        let tx, ty, th, omega = 4.2, omegaZ = 2.6;
        if (showBurst || (hasBody && moving)) {
            this.quiet = 0;
            const alt = hasBody ? Math.max(0, -(y0 + y1) / 2) : 0;
            th = hasBody
                ? Math.min(1100, this.baseH * (1 + 0.05 * Math.hypot(vx, vy)) + Math.min(alt, 700) * 0.45 + Math.max(0, alt - 700) * 0.1)
                : this.baseH;
            if (showBurst) {
                if (this.holdH === 0) this.holdH = curH;
                // Grow a little ahead of the stars, never shrink while they burn.
                const need = Math.max((box.y1 - box.y0) * 1.55, ((box.x1 - box.x0) * 1.5) / this.aspect, 220);
                this.holdH = Math.max(this.holdH, Math.min(need, FLIGHT_MAX_H));
                th = Math.max(th, this.holdH);
                x0 = Math.min(x0, box.x0); x1 = Math.max(x1, box.x1);
                y0 = Math.min(y0, box.y0); y1 = Math.max(y1, box.y1);
                // Low enough bursts get the lake and skyline in the shot, lit up.
                if (-box.y0 < Math.max(620, (box.y1 - box.y0) * 2.4)) y1 = Math.max(y1, 30);
                omega = 4.4; omegaZ = 4.2;
            }
            if (box.any && !showBurst && lead && !lead.launched) {
                // A fountain: open up to the full height of the spray.
                this.holdH = Math.max(this.holdH, Math.min(-box.y0 * 1.65, FLIGHT_MAX_H));
                th = Math.max(th, this.holdH);
            }
            th = Math.max(th, (y1 - y0) * 1.35, ((x1 - x0) * 1.35) / this.aspect);
            // Stars pouring from a climbing rocket: hold it high in the frame so its tail shows.
            const pouring = box.any && !showBurst && !!lead && lead.launched;
            this.tail += ((pouring ? 1 : 0) - this.tail) * (1 - Math.exp(-dt * 1.5 * warp));
            th *= 1 + 0.4 * this.tail;
            tx = (x0 + x1) / 2; ty = (y0 + y1) / 2 + 0.24 * this.tail * th;
            if (hasBody && !showBurst) {
                // Cancel the spring's own lag, then look a little further along the path.
                const lead_s = (2 / (omega * warp) + 0.16) * this.rate;
                const lim = th * 0.75;
                tx += clamp(vx * lead_s, -lim, lim);
                ty += clamp(vy * lead_s, -lim, lim);
            }
        } else if (this.launched || this.quiet > 0) {
            // All over: keep still for a moment, then drift out to the whole lake.
            this.quiet += dt;
            const settle = this.quiet > 0.8;
            th = settle ? clamp(curH, 420, 900) : curH;
            tx = settle ? this.homeX : this.sx.v;
            ty = settle ? -GROUND_FRAC * th : this.sy.v;
            omega = 1.1; omegaZ = 0.9;
        } else {
            th = this.baseH; tx = this.homeX; ty = -GROUND_FRAC * th;
        }
        if (stars < 3) this.holdH = 0;

        th = clamp(finite(th, this.baseH), FLIGHT_MIN_H, FLIGHT_MAX_H);
        ty = Math.min(finite(ty, this.sy.v), -GROUND_FRAC * th);
        tx = finite(tx, this.sx.v);

        // When what we follow changes, carry the old target over and fade the difference out.
        const focus = showBurst ? 'burst' : hasBody && lead ? lead.id : 'rest';
        if (this.leadId !== null && focus !== this.leadId) {
            this.offX = clamp(this.prevTx - tx, -curH * 2, curH * 2);
            this.offY = clamp(this.prevTy - ty, -curH * 2, curH * 2);
        }
        this.leadId = focus;
        const fade = Math.exp(-dt * 5 * warp);
        this.offX *= fade; this.offY *= fade;
        this.prevTx = tx + this.offX; this.prevTy = ty + this.offY;

        this.sz.step(Math.log(th), omegaZ * warp, dt);
        this.sx.step(this.prevTx, omega * warp, dt);
        this.sy.step(this.prevTy, omega * warp, dt);
        this._apply(dt);
    }

    _apply(dt) {
        if (!Number.isFinite(this.sz.v + this.sz.d)) this.sz.set(Math.log(this.baseH));
        if (!Number.isFinite(this.sx.v + this.sx.d)) this.sx.set(this.homeX);
        if (!Number.isFinite(this.sy.v + this.sy.d)) this.sy.set(-GROUND_FRAC * this.baseH);
        const h = Math.exp(this.sz.v);
        this.viewH = h;
        this.shakeT += dt;
        this.shakeMag *= Math.exp(-dt * 5.5);
        if (this.shakeMag < 0.01) this.shakeMag = 0;
        const a = this.shakeMag * h * 0.012, t = this.shakeT;
        this.x = this.sx.v + a * Math.sin(t * 61);
        this.y = Math.min(this.sy.v + a * Math.sin(t * 47 + 1.3), -WATER_FRAC * h);
    }

    // mag about 0..1
    shake(mag) {
        if (mag > 0) this.shakeMag = Math.min(1.2, this.shakeMag + mag);
    }
}
