import { GRAVITY } from '../constants.js';
import { IS_WALL, IS_GRAIN, IS_STAR } from '../materials.js';
import { T } from './tuning.js';
import {
    computeInterior, classifyPassages, findChambers, fuseTips, massProps, aeroProps, PASS_SEAL, PASS_OPEN,
} from './analysis.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// Fades out small lever arms, so one odd pixel does not spin a rocket.
const soften = (l, s) => l * l * l / (l * l + s * s);

export class Body {
    constructor(id, w, h, mat) {
        const N = w * h;
        this.id = id; this.w = w; this.h = h; this.mat = mat;
        this.glow = new Uint8Array(N);
        this.age = new Float32Array(N);   // burn progress in ticks, pressure-scaled
        this.st = new Uint8Array(N);      // LIT / SPREAD / DIAG / FRESH bits, see combustion.js
        this.flame = new Uint8Array(N);   // reach left for flame in this empty cell
        this.act = new Int32Array(N + 1); this.nAct = 0;
        this.front = []; this.chars = [];
        this.x = this.y = this.angle = this.px = this.py = this.pangle = 0;
        this.vx = this.vy = this.omega = 0;
        this.fx = this.fy = this.torque = 0;
        this.version = 1; this.isStatic = false; this.dead = false;
        this.scrap = false;   // casing broken off by a burst, with nothing left inside
        this.thrusts = [];
        this.launched = true; this.railed = false; this.standOy = 0; this.standOx = 0;
        this.asleep = false; this.quiet = 0; this.massDirty = false; this.topoDirty = false; this.wallsDirty = false;
        this.motorLit = false; this.motorDone = false;

        this.interior = computeInterior(mat, w, h);
        this.pass = classifyPassages(mat, w, h, this.interior);
        this.tip = fuseTips(mat, w, h);
        this.chambers = []; this.cham = null;
        this.rebuildChambers(null);
        const m = massProps(mat, w, h);
        Object.assign(this, m); this.pcomX = m.comX; this.pcomY = m.comY;
        this.air = aeroProps(mat, w, h);
        this.hull = this.hullPoints();
    }

    /** Recomputes chambers after a wall or fuse plug opened, keeping the gas where it was. */
    rebuildChambers(densityAt) {
        const { mat, w, h, pass, st } = this;
        if (this.wallsDirty) this.interior = computeInterior(mat, w, h);
        const old = this.cham && { cham: this.cham, chambers: this.chambers };
        const f = findChambers(mat, w, h, this.interior,
            i => IS_WALL[mat[i]] === 1 || (pass[i] === PASS_SEAL && mat[i] !== 0) || (pass[i] === PASS_OPEN && mat[i] !== 0 && !st[i]));
        const at = densityAt || (old && (i => (old.cham[i] >= 0 ? old.chambers[old.cham[i]].gas / old.chambers[old.cham[i]].volume : 0)));
        for (const c of f.chambers) {
            let lit = 0, gas = 0;
            for (const i of c.cells) { if (st[i] && IS_STAR[mat[i]]) lit++; if (at) gas += at(i); }
            c.starsLit = lit; c.stars0 = c.starCount; c.gas = gas; c.gen = 0; c.hot = 0; c.eject = 0; c.litGrain = 0;
            c.lit = [];
            c.pressure = gas / this.freeVolume(c);
        }
        this.cham = f.cham; this.chambers = f.chambers; this.wallComp = f.wallComp;
        this.topoDirty = this.wallsDirty = false;
    }

    freeVolume(c) { return Math.max(c.volume * 0.1, c.volume - 0.6 * c.solid); }

    hasMotor() { return this.chambers.some(c => !c.sealed && c.grainLeft > 0); }
    energetic() { for (let i = 0; i < this.mat.length; i++) if (IS_GRAIN[this.mat[i]] || IS_STAR[this.mat[i]]) return true; return false; }

    toWorldX(lx, ly) { return this.x + Math.cos(this.angle) * (lx - this.comX) - Math.sin(this.angle) * (ly - this.comY); }
    toWorldY(lx, ly) { return this.y + Math.sin(this.angle) * (lx - this.comX) + Math.cos(this.angle) * (ly - this.comY); }

    hullPoints() {
        const { w, h, mat, wallComp } = this, best = [];
        for (let k = 0; k < 12; k++) best.push([-1e9, Math.cos(k * Math.PI / 6), Math.sin(k * Math.PI / 6), 0, 0]);
        let any = false;
        for (let pass = 0; pass < 2 && !any; pass++) {   // walls carry the weight; without any, everything does
            for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
                if (pass === 0 ? !IS_WALL[mat[i]] : !mat[i]) continue;
                any = true;
                for (const b of best) { const d = x * b[1] + y * b[2]; if (d > b[0]) { b[0] = d; b[3] = x + 0.5; b[4] = y + 0.5; } }
            }
        }
        if (!any) return [[w / 2, h / 2]];
        const out = [];
        for (const b of best) if (!out.some(p => p[0] === b[3] && p[1] === b[4])) out.push([b[3], b[4]]);
        return out;
    }

    refreshMass() {
        this.massDirty = false;
        const m = massProps(this.mat, this.w, this.h), dx = m.comX - this.comX, dy = m.comY - this.comY;
        const c = Math.cos(this.angle), s = Math.sin(this.angle);
        this.x += c * dx - s * dy; this.y += s * dx + c * dy;
        this.mass = m.mass; this.inertia = m.inertia; this.comX = m.comX; this.comY = m.comY;
    }

    /** Force given in local axes at a local point. */
    addLocalForce(fx, fy, lx, ly, wander = 0) {
        const F = Math.hypot(fx, fy);
        if (F < 1e-9) return;
        const c = Math.cos(this.angle), s = Math.sin(this.angle);
        this.fx += c * fx - s * fy; this.fy += s * fx + c * fy;
        const arm = ((lx - this.comX) * fy - (ly - this.comY) * fx) / F;
        this.torque += F * soften(arm, T.LEVER_SOFT * Math.min(this.air.W, this.air.H) + 0.2)
            + wander * ((lx - this.comX) * fx + (ly - this.comY) * fy);
    }

    applyAir(windX, windY) {
        const a = this.air, c = Math.cos(this.angle), s = Math.sin(this.angle);
        const rx = this.vx - windX, ry = this.vy - windY, v = Math.hypot(rx, ry);
        const ux = c * rx + s * ry, uy = -s * rx + c * ry;
        const cap = 0.4 * this.mass;
        const fx = clamp(-a.kx * (ux < 0 ? a.noseLeft : a.noseRight) * v * ux, -cap * Math.abs(ux), cap * Math.abs(ux));
        const fy = clamp(-a.ky * (uy < 0 ? a.noseUp : a.noseDown) * v * uy, -cap * Math.abs(uy), cap * Math.abs(uy));
        this.fx += c * fx - s * fy; this.fy += s * fx + c * fy;
        const soft = T.LEVER_SOFT * Math.min(a.W, a.H) + 0.2;
        const lx = soften(a.copX - this.comX, soft), ly = soften(a.copY - this.comY, soft);
        // Air pressure ahead of the balance point flips a rocket over; keep that gentle.
        this.torque += -ly * fx * (ly * uy > 0 ? T.UNSTABLE_SCALE : 1) + lx * fy * (lx * ux > 0 ? T.UNSTABLE_SCALE : 1);
        // Long bodies and fins sweep a lot of air when they turn, which calms a wobble.
        const ox = a.copX - this.comX, oy = a.copY - this.comY;
        const sweep = Math.max(a.spinX + a.kx / T.NORMAL_DRAG * oy * oy, a.spinY + a.ky / T.NORMAL_DRAG * ox * ox);
        // A round body slides through the air as it spins, so only the long part counts.
        const slim = Math.min(a.W, a.H) / Math.max(a.W, a.H), long = Math.max(0.08, 1 - slim * slim);
        this.omega *= 1 - Math.min(0.25, 0.002 + T.SPIN_DAMP * v * long * sweep / this.inertia);
        return v;
    }

    /** Moves one tick. Returns impact speed when the body hits the ground, else 0. */
    integrate() {
        this.fy += GRAVITY * this.mass;
        this.vx += this.fx / this.mass; this.vy += this.fy / this.mass; this.omega += this.torque / this.inertia;
        const F = this.fx, Fy = this.fy;
        this.fx = this.fy = this.torque = 0;
        if (!Number.isFinite(this.vx + this.vy + this.omega)) { this.vx = this.vy = this.omega = 0; }
        const v = Math.hypot(this.vx, this.vy);
        if (v > T.MAX_SPEED) { this.vx *= T.MAX_SPEED / v; this.vy *= T.MAX_SPEED / v; }
        this.omega = clamp(this.omega, -T.MAX_SPIN, T.MAX_SPIN);

        if (this.railed) {
            const climb = this.standOy - (this.y - this.comY), side = this.x - this.comX - this.standOx;
            const lift = -Fy;
            if (climb > T.RAIL || Math.abs(side) > 3) this.railed = false;
            else {
                this.omega = 0;
                // A push that is mostly sideways slides it off the stand; otherwise the rail holds it.
                if (Math.abs(F) < 0.02 * this.mass || (lift > 0 && Math.abs(F) < 0.6 * lift)) this.vx = 0;
                else if (climb > 1) this.railed = false;
            }
        }
        this.x += this.vx; this.y += this.vy; this.angle += this.omega;
        if (this.railed) {
            const oy = this.y - this.comY;
            if (oy > this.standOy) { this.y = this.standOy + this.comY; if (this.vy > 0) this.vy = 0; }
        }
        return this.contactGround();
    }

    contactGround() {
        const c = Math.cos(this.angle), s = Math.sin(this.angle);
        let deep = 0, hit = 0, touching = 0;
        for (const p of this.hull) {
            const dx = p[0] - this.comX, dy = p[1] - this.comY;
            const rx = c * dx - s * dy, ry = s * dx + c * dy + 0.5, over = this.y + ry;
            if (over < 0) continue;
            touching++;
            if (over > deep) deep = over;
            const vn = this.vy + this.omega * rx;
            if (vn <= 0) continue;
            if (vn > hit) hit = vn;
            const jn = vn * (vn > 0.6 ? 1.2 : 1) / (1 / this.mass + rx * rx / this.inertia);
            this.vy -= jn / this.mass; this.omega -= rx * jn / this.inertia;
            const vt = this.vx - this.omega * ry;
            const jt = clamp(vt / (1 / this.mass + ry * ry / this.inertia), -0.5 * jn, 0.5 * jn);
            this.vx -= jt / this.mass; this.omega += ry * jt / this.inertia;
        }
        if (deep > 0) this.y -= deep;
        if (touching) { this.vx *= 0.97; this.omega *= 0.93; }
        if (touching && Math.hypot(this.vx, this.vy) < 0.2 && Math.abs(this.omega) < 0.02) this.quiet++; else this.quiet = 0;
        return hit;
    }
}
