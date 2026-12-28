import { PK, FX, MAX_PARTICLES } from './constants.js';

// Free particles live in world space as dense typed arrays; dead ones are
// replaced by the last one, so the live range is always [0, count).

// Indexed by PK:            STAR  TRAIL  DEBRIS EMBER  SMOKE   FLASH
const DRAG = new Float32Array([0.980, 0.940, 0.985, 0.945, 0.940, 0.950]);
const GRAV = new Float32Array([0.026, 0.016, 0.045, 0.022, -0.005, 0]);
const GROW = new Float32Array([0, 0, 0, 0, 0.055, 0]);
// Indexed by FX:             NONE  CRACKLE WILLOW STROBE
const FX_DRAG = new Float32Array([0.980, 0.980, 0.974, 0.978]);
const FX_GRAV = new Float32Array([0.026, 0.026, 0.032, 0.020]);
const FX_SHED = new Float32Array([0.55, 0.30, 0.90, 0]);   // chance of a trail spark per tick
const TRAIL_LIFE = new Float32Array([20, 16, 62, 0]);
const TRAIL_LIFE_VAR = new Float32Array([25, 12, 38, 0]);

const SOFT_CAP = Math.floor(MAX_PARTICLES * 0.92); // trails and smoke give way to stars above this

export class ParticleSystem {
    constructor(seed = 1) {
        const n = MAX_PARTICLES;
        this.count = 0;
        for (const k of ['x', 'y', 'px', 'py', 'vx', 'vy', 'life', 'maxLife', 'size', 'angle', 'omega']) this[k] = new Float32Array(n);
        for (const k of ['r', 'g', 'b', 'kind', 'effect']) this[k] = new Uint8Array(n);
        this._s = (seed * 2654435761) | 0 || 1;
    }

    _rand() {
        let s = this._s;
        s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
        this._s = s;
        return (s >>> 0) * 2.3283064365386963e-10;
    }

    /** @returns index of the new particle, or -1 if there was no room. */
    add(kind, x, y, vx, vy, life, size, r, g, b, effect = 0, angle = 0, omega = 0) {
        const i = this.count;
        if (i >= MAX_PARTICLES) return -1;
        if (i >= SOFT_CAP && (kind === PK.TRAIL || kind === PK.SMOKE)) return -1;
        this.count = i + 1;
        this.kind[i] = kind; this.effect[i] = effect;
        this.x[i] = this.px[i] = x; this.y[i] = this.py[i] = y;
        this.vx[i] = vx; this.vy[i] = vy;
        this.life[i] = this.maxLife[i] = life; this.size[i] = size;
        this.r[i] = r; this.g[i] = g; this.b[i] = b;
        this.angle[i] = angle; this.omega[i] = omega;
        return i;
    }

    _remove(i) {
        const l = --this.count;
        if (i === l) return;
        this.x[i] = this.x[l]; this.y[i] = this.y[l]; this.px[i] = this.px[l]; this.py[i] = this.py[l];
        this.vx[i] = this.vx[l]; this.vy[i] = this.vy[l];
        this.life[i] = this.life[l]; this.maxLife[i] = this.maxLife[l]; this.size[i] = this.size[l];
        this.angle[i] = this.angle[l]; this.omega[i] = this.omega[l];
        this.r[i] = this.r[l]; this.g[i] = this.g[l]; this.b[i] = this.b[l];
        this.kind[i] = this.kind[l]; this.effect[i] = this.effect[l];
    }

    update(wind = 0, groundY = 0) {
        const { x, y, px, py, vx, vy, life, size, angle, omega, kind, effect } = this;
        const n = this.count;
        // Thin the trails before the budget runs out instead of cutting them off.
        const shedScale = n < MAX_PARTICLES * 0.5 ? 1 : n < MAX_PARTICLES * 0.8 ? 0.5 : 0;
        // Downward, so a particle swapped into slot i has already been stepped.
        for (let i = n - 1; i >= 0; i--) {
            const left = life[i] - 1;
            const k = kind[i];
            if (left <= 0) {
                if (k === PK.STAR && effect[i] === FX.CRACKLE) this._crackle(i);
                this._remove(i);
                continue;
            }
            life[i] = left;
            let drag = DRAG[k], grav = GRAV[k];
            if (k === PK.STAR) { const e = effect[i]; drag = FX_DRAG[e]; grav = FX_GRAV[e]; }
            const nvx = wind + (vx[i] - wind) * drag;
            let nvy = vy[i] * drag + grav;
            const ox = x[i], oy = y[i];
            px[i] = ox; py[i] = oy;
            let ny = oy + nvy;
            if (ny > groundY && k !== PK.SMOKE && k !== PK.FLASH) {
                ny = groundY;
                if (k === PK.DEBRIS && nvy > 0.8) { nvy *= -0.25; omega[i] *= 0.5; vx[i] = nvx * 0.6; }
                else { nvy = k === PK.STAR || k === PK.EMBER ? nvy * -0.2 : 0; omega[i] = 0; vx[i] = nvx * 0.5; }
                x[i] = ox + vx[i];
                if (k === PK.STAR && life[i] > 10) life[i] = 10;   // put out by the ground
            } else {
                if (k === PK.SMOKE && ny > groundY - size[i] * 0.4) { ny = groundY - size[i] * 0.4; nvy = Math.min(0, nvy); }
                vx[i] = nvx; x[i] = ox + nvx;
            }
            vy[i] = nvy; y[i] = ny;
            if (k === PK.SMOKE) size[i] += GROW[k];
            else if (k === PK.DEBRIS) angle[i] += omega[i];
            else if (k === PK.STAR && shedScale > 0) {
                const e = effect[i], q = FX_SHED[e] * shedScale;
                if (q > 0 && this._rand() < q) this._shed(i, e);
            }
        }
    }

    _shed(i, e) {
        const a = this._rand(), b = this._rand(), t = this._rand();
        this.add(PK.TRAIL, this.px[i] + (this.x[i] - this.px[i]) * t, this.py[i] + (this.y[i] - this.py[i]) * t,
            this.vx[i] * 0.12 + (a - 0.5) * 0.22, this.vy[i] * 0.12 + (b - 0.5) * 0.22,
            TRAIL_LIFE[e] + TRAIL_LIFE_VAR[e] * a, 0.9, this.r[i], this.g[i], this.b[i], e);
    }

    _crackle(i) {
        const x = this.x[i], y = this.y[i];
        this.add(PK.FLASH, x, y, 0, 0, 3, 4, 255, 240, 200);
        for (let k = 0; k < 8; k++) {
            const a = this._rand() * 6.2832, v = 0.7 + this._rand() * 1.5;
            this.add(PK.TRAIL, x, y, this.vx[i] * 0.3 + Math.cos(a) * v, this.vy[i] * 0.3 + Math.sin(a) * v,
                8 + this._rand() * 14, 1.0, 255, 225, 150, FX.CRACKLE);
        }
    }
}
