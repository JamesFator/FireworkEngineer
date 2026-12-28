import { PK } from '../constants.js';
import { MATERIALS, IS_WALL, IS_FUSE, IS_GRAIN } from '../materials.js';
import { ParticleSystem } from '../particles.js';
import { T } from './tuning.js';
import { assemble, cropBounds, findFuseStart } from './analysis.js';
import { Body } from './body.js';
import { ignite, burnTick, pressureTick, isBurning, STAR_RGB } from './combustion.js';
import { burstChamber, throwDebris } from './burst.js';

function mulberry32(a) {
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export class World {
    static fromDesign(grid, { seed = 1, wind = 0 } = {}) {
        const pieces = assemble(grid.materialId, grid.width, grid.height);
        return pieces ? new World(pieces, seed, wind) : null;
    }

    constructor(pieces, seed, wind) {
        this.rng = mulberry32((seed * 7919 + 17) | 0);
        this.wind = wind;
        this.time = 0;
        this.bodies = [];
        this.particles = new ParticleSystem(seed);
        this.events = [];
        this.done = false;
        this.nextId = 1;
        this.leadBody = null;
        this.gust = 0; this.gustT = 0; this.jet = 0; this.jetT = 0;
        this.fizzled = false; this.apogeeSent = false; this.leadPeak = 0;
        this.stats = {
            altitude: 0, peakAltitude: 0, speed: 0, maxSpeed: 0, burstAltitude: null, burstTick: null,
            apogeeTick: null, burstVy: 0, starsLit: 0, bursts: 0, liftoffTick: null,
        };
        this.place(pieces);
    }

    place(pieces) {
        let low = -1, left = 1e9, right = -1, fuseLow = -1;
        for (const p of pieces) {
            const wall = !p.isStatic && (cropBounds(p.mat, p.w, p.h, i => IS_WALL[p.mat[i]] === 1) || cropBounds(p.mat, p.w, p.h, i => !IS_FUSE[p.mat[i]] && p.mat[i] !== 0));
            const all = cropBounds(p.mat, p.w, p.h);
            fuseLow = Math.max(fuseLow, p.y0 + all.y1);
            p.foot = wall ? { x0: p.x0 + wall.x0, x1: p.x0 + wall.x1, y1: p.y0 + wall.y1 } : null;
            const q = wall ? p.foot : { x0: p.x0 + all.x0, x1: p.x0 + all.x1 };
            if (wall) low = Math.max(low, p.foot.y1);
            if (wall || pieces.length === 1) { left = Math.min(left, q.x0); right = Math.max(right, q.x1); }
        }
        if (low < 0) low = fuseLow;
        if (right < 0) { left = pieces[0].x0; right = left + pieces[0].w; }
        const stand = Math.max(8, fuseLow - low + 3), offX = -(left + right + 1) / 2, offY = -stand - (low + 1);
        const items = [];
        for (const p of pieces) {
            const b = new Body(this.nextId++, p.w, p.h, p.mat);
            b.x = b.px = p.x0 + offX + b.comX; b.y = b.py = p.y0 + offY + b.comY;
            b.standOx = b.x - b.comX; b.standOy = b.y - b.comY;
            b.isStatic = p.isStatic; b.launched = false; b.railed = !p.isStatic;
            p.sealedCell = i => b.cham[i] >= 0 && b.chambers[b.cham[i]].sealed;
            p.tip = b.tip; p.body = b;
            if (p.foot) items.push({ x: (p.foot.x0 + p.foot.x1 + 1) / 2 + offX, w: p.foot.x1 - p.foot.x0 + 1, bottomY: p.foot.y1 + 1 + offY });
            this.bodies.push(b);
        }
        this.launch = { standY: -stand, railHeight: T.RAIL, items };
        this.origin = { x: offX, y: offY };   // design cell (gx,gy) starts at world (gx + x, gy + y)
        this.pickLead();

        const s = findFuseStart(pieces);
        let lit = null;
        if (s) { const b = pieces[s.piece].body; if (ignite(b, s.i)) lit = b; }
        for (const p of pieces) for (let i = 0; i < p.mat.length; i++) if (p.mat[i] && MATERIALS[p.mat[i]].kind === 'fire' && ignite(p.body, i)) lit = lit || p.body;
        if (lit) this.emit('ignite', lit, { kind: 'fuse', ...(s ? { x: s.x + 0.5 + offX, y: s.y + 0.5 + offY } : {}) });
    }

    emit(type, b, extra = {}) {
        this.events.push({ type, tick: this.time, x: b ? b.x : 0, y: b ? b.y : 0, bodyId: b ? b.id : 0, scrap: !!b && b.scrap, ...extra });
    }

    liveCount() { let n = 0; for (const b of this.bodies) if (!b.dead && !b.isStatic) n++; return n; }

    tick() {
        if (this.done) return;
        this.time++;
        const rng = this.rng;
        // Slow gusts on top of the steady wind keep flights from being perfectly straight.
        if (this.time % 24 === 1) {
            this.gustT = (rng() * 2 - 1) * (T.GUST + 0.35 * Math.abs(this.wind));
            this.jetT = (rng() * 2 - 1) * T.JET_WANDER;
        }
        this.jet += (this.jetT - this.jet) * 0.08;
        this.gust += (this.gustT - this.gust) * 0.05;

        const count = this.bodies.length;
        for (let k = 0; k < count; k++) {
            const b = this.bodies[k];
            if (b.dead) continue;
            b.px = b.x; b.py = b.y; b.pangle = b.angle; b.pcomX = b.comX; b.pcomY = b.comY;
            burnTick(b, this);
            const doomed = pressureTick(b, this);
            this.watchMotor(b);
            if (b.massDirty && (this.time + b.id) % 4 === 0) b.refreshMass();
            if (doomed) { burstChamber(b, doomed, this); continue; }
            if (!b.isStatic && !b.asleep) this.fly(b);
        }
        if (this.bodies.some(b => b.dead || (b.isStatic && !isBurning(b) && !this.hasMatter(b)))) this.bodies = this.bodies.filter(b => !b.dead && (!b.isStatic || isBurning(b) || this.hasMatter(b)));
        if (this.bodies.length > 1) this.plumes();
        this.particles.update(this.wind + this.gust * 0.5, 0);
        this.report();
    }

    hasMatter(b) { return b.mat.some(m => m !== 0); }

    fly(b) {
        b.applyAir(this.wind * Math.min(1, -b.y / 60) + this.gust, 0);
        const hit = b.integrate();
        if (!b.launched && (b.standOy - (b.y - b.comY) > 3 || Math.abs(b.x - b.comX - b.standOx) > 3)) {
            b.launched = true;
            if (this.stats.liftoffTick === null) this.stats.liftoffTick = this.time;
            this.emit('liftoff', b);
        }
        if (hit > 3) {
            this.emit('crash', b, { speed: hit });
            for (let k = 0; k < 6; k++) this.particles.add(PK.SMOKE, b.x + (this.rng() - 0.5) * b.air.W, -1, (this.rng() - 0.5) * 1.5, -0.3 * this.rng(), 50 + 40 * this.rng(), 3, 120, 110, 100);
            if (hit > 7 && !b.energetic()) { this.shatter(b, hit); return; }
        }
        if (b.quiet > 30 && !isBurning(b)) { b.asleep = true; b.vx = b.vy = b.omega = 0; b.px = b.x; b.py = b.y; b.pangle = b.angle; }
    }

    shatter(b, hit) {
        const cells = [];
        for (let i = 0; i < b.mat.length; i++) if (IS_WALL[b.mat[i]]) cells.push(i);
        const at = (lx, ly) => ({ x: b.toWorldX(lx, ly), y: Math.min(-0.5, b.toWorldY(lx, ly)), vx: b.vx * 0.5, vy: -0.25 * hit * this.rng() });
        throwDebris(cells, b.mat, b.w, at, b.comX, b.comY, hit * 0.2, 10, this);
        b.dead = true;
    }

    watchMotor(b) {
        let lit = false, left = false;
        for (const c of b.chambers) if (!c.sealed) { if (c.litGrain) lit = true; if (c.litGrain || (c.grainLeft && c.gas) || c.pressure > 0.03) left = true; }
        if (lit && !b.motorLit) { b.motorLit = true; b.motorDone = false; this.emit('ignite', b, { kind: 'motor' }); }
        else if (b.motorLit && !b.motorDone && !left) { b.motorDone = true; b.motorLit = false; this.emit('burnout', b); }
    }

    /** The body worth following: never casing scraps, unless nothing has burst and nothing else is left. */
    pickLead() {
        let best = null;
        for (const pass of this.stats.bursts ? [0] : [0, 1]) {
            for (const b of this.bodies) if (!b.dead && !b.isStatic && b.scrap === !!pass && (!best || b.y < best.y)) best = b;
            if (best) break;
        }
        const cur = this.leadBody;
        // Stick with the current one unless another is clearly higher, so the camera does not flicker between pods.
        if (cur && !cur.dead && best && best !== cur && best.scrap === cur.scrap && best.y > cur.y - 40 && !(cur.asleep && !best.asleep)) best = cur;
        this.leadBody = best;
        return best;
    }

    report() {
        const s = this.stats;
        for (const b of this.bodies) if (!b.isStatic && !b.scrap && b.launched) {
            const v = Math.hypot(b.vx, b.vy);
            if (v > s.maxSpeed) s.maxSpeed = v;
            if (-b.y > s.peakAltitude) { s.peakAltitude = -b.y; if (!this.apogeeSent) s.apogeeTick = this.time; }
        }
        const lead = this.pickLead();
        if (lead) {
            s.altitude = Math.max(0, -lead.y); s.speed = Math.hypot(lead.vx, lead.vy);
            if (!this.apogeeSent && !lead.scrap && lead.launched && s.peakAltitude > 40 && lead.vy > 0.05 && s.altitude < s.peakAltitude - 1) {
                this.apogeeSent = true; this.emit('apogee', lead, { altitude: s.peakAltitude });
            }
        } else s.speed = 0;   // the altitude reading stays where the flight ended
        const burning = this.bodies.some(isBurning);
        if (!burning && !this.fizzled && s.bursts === 0 && s.starsLit === 0) {
            this.fizzled = true; this.emit('fizzle', lead, { flew: s.liftoffTick !== null });
        }
        const flying = this.bodies.some(b => !b.isStatic && !b.asleep && (b.launched || !b.railed || Math.abs(b.vy) > 0.05));
        if ((this.time > 60 && !burning && !flying && this.particles.count === 0) || this.time >= T.MAX_TICKS) { this.done = true; this.emit('done', lead); }
    }

    /** A break that only frees a loaded stage is a staging, not the show. The first real burst is the one timed. */
    noteBurst(ev, vy) {
        const s = this.stats;
        ev.tick = this.time;
        if (!ev.staging && s.bursts++ === 0) { s.burstTick = this.time; s.burstAltitude = Math.max(0, -ev.y); s.burstVy = vy; if (s.liftoffTick !== null) s.peakAltitude = Math.max(s.peakAltitude, s.burstAltitude); }
        this.events.push(ev);
    }

    blast(x, y, E, skip) {
        for (const b of this.bodies) {
            if (b.dead || b.isStatic || skip.includes(b)) continue;
            const dx = b.x - x, dy = b.y - y, d = Math.hypot(dx, dy) || 1;
            if (d > 80) continue;
            const v = Math.min(2.5, 6 * Math.sqrt(E) / (10 + d) * 12 / Math.sqrt(b.mass + 50));
            b.vx += dx / d * v; b.vy += dy / d * v; b.omega += (this.rng() - 0.5) * 0.02 * v; b.asleep = false;
            if (v > 0.8) b.railed = false;
        }
    }

    // --- fire crossing between bodies ---------------------------------------------------
    igniteNear(wx, wy, from, reach = 1.6) {
        for (const b of this.bodies) {
            if (b === from || b.dead) continue;
            const R = Math.hypot(b.w, b.h);
            if (Math.abs(wx - b.x) > R || Math.abs(wy - b.y) > R) continue;
            const c = Math.cos(b.angle), s = Math.sin(b.angle), dx = wx - b.x, dy = wy - b.y;
            const lx = c * dx + s * dy + b.comX, ly = -s * dx + c * dy + b.comY;
            for (let y = Math.max(0, Math.floor(ly - reach)); y <= Math.min(b.h - 1, Math.floor(ly + reach)); y++)
                for (let x = Math.max(0, Math.floor(lx - reach)); x <= Math.min(b.w - 1, Math.floor(lx + reach)); x++) {
                    if (Math.hypot(x + 0.5 - lx, y + 0.5 - ly) > reach) continue;
                    const i = y * b.w + x, m = b.mat[i];
                    if (m && !b.st[i] && (IS_FUSE[m] || IS_GRAIN[m])) ignite(b, i);
                }
        }
    }

    plumes() {
        for (const b of this.bodies) for (const t of b.thrusts) if (t.power > 0.08) for (let d = 1; d <= 6; d += 2.5) this.igniteNear(t.x + t.dx * d, t.y + t.dy * d, b, 1.5);
    }

    // --- particles -----------------------------------------------------------------------
    pointVel(b, x, y) { return [b.vx - b.omega * (y - b.y), b.vy + b.omega * (x - b.x)]; }

    exhaust(b, o, F, P) {
        const c = Math.cos(b.angle), s = Math.sin(b.angle), dx = c * o.dx - s * o.dy, dy = s * o.dx + c * o.dy;
        const x = b.toWorldX(o.x, o.y), y = b.toWorldY(o.x, o.y), power = Math.min(1, Math.sqrt(F / 500)), rng = this.rng;
        b.thrusts.push({ x, y, dx, dy, power });
        const [bx, by] = this.pointVel(b, x, y), v = Math.min(8, 2 + 3 * Math.sqrt(P));
        for (let n = power * 5 + rng(); n >= 1; n--) {
            const q = (rng() - 0.5) * o.exit * 0.8, a = (rng() - 0.5) * 0.35, u = v * (0.5 + 0.7 * rng());
            this.particles.add(PK.EMBER, x - dy * q, y + dx * q, bx + (dx - dy * a) * u, by + (dy + dx * a) * u, 9 + 20 * rng() * (0.5 + power), 1.1, 255, 150 + 70 * rng(), 70);
        }
        if (rng() < 0.35 + power) {
            const a = (rng() - 0.5) * 0.4, u = v * 0.6 * (0.5 + rng()), g = 105 + 40 * rng();
            this.particles.add(PK.SMOKE, x, y, bx * 0.3 + (dx - dy * a) * u, by * 0.3 + (dy + dx * a) * u, 60 + 90 * rng(), 2 + o.exit * 0.2, g, g, g + 8);
        }
    }

    throwStar(b, i, m, ux, uy, lifeScale) {
        const x = b.toWorldX(i % b.w + 0.5, ((i / b.w) | 0) + 0.5), y = b.toWorldY(i % b.w + 0.5, ((i / b.w) | 0) + 0.5), [vx, vy] = this.pointVel(b, x, y);
        this.star(m, x, y, vx + ux + (this.rng() - 0.5) * 0.6, vy + uy + (this.rng() - 0.5) * 0.6, lifeScale);
    }

    throwStarFrom(b, o, m, v) {
        const c = Math.cos(b.angle), s = Math.sin(b.angle), dx = c * o.dx - s * o.dy, dy = s * o.dx + c * o.dy;
        const q = (this.rng() - 0.5) * o.exit * 0.8, x = b.toWorldX(o.x, o.y) - dy * q, y = b.toWorldY(o.x, o.y) + dx * q, [bx, by] = this.pointVel(b, x, y);
        const a = (this.rng() - 0.5) * 0.3;
        this.star(m, x, y, bx + (dx - dy * a) * v, by + (dy + dx * a) * v, 0.8);
    }

    star(m, x, y, vx, vy, lifeScale) {
        const M = MATERIALS[m];
        this.particles.add(PK.STAR, x, y, vx, vy, M.starLife * lifeScale * (0.8 + 0.4 * this.rng()), 1.5, ...STAR_RGB[m], M.effect);
        this.stats.starsLit++;
    }

    /** Occasional spark from stars burning in an open tube without enough pressure to throw them. */
    ooze(b, c, rgb) {
        if (!c.openings.length) return;
        const o = c.openings[0], x = b.toWorldX(o.x, o.y), y = b.toWorldY(o.x, o.y);
        this.particles.add(PK.EMBER, x, y, b.vx + (this.rng() - 0.5), b.vy + (this.rng() - 0.5) + o.dy, 18, 1, ...rgb);
    }

    fuseSpark(b, i) {
        const lx = i % b.w + 0.5, ly = ((i / b.w) | 0) + 0.5, x = b.toWorldX(lx, ly), y = b.toWorldY(lx, ly), a = this.rng() * 6.2832, v = 0.4 + 0.9 * this.rng();
        const [bx, by] = this.pointVel(b, x, y);
        this.particles.add(PK.EMBER, x, y, bx + Math.cos(a) * v, by + Math.sin(a) * v, 6 + 9 * this.rng(), 0.9, 255, 215, 130);
        if (this.rng() < 0.3) this.particles.add(PK.SMOKE, x, y, bx * 0.5, by * 0.5 - 0.15, 40 + 30 * this.rng(), 1.2, 110, 108, 118);
    }
}
