import { MAT, PK, FX } from '../constants.js';
import { MATERIALS, DENSITY, IS_WALL, IS_FUSE, IS_GRAIN, IS_STAR } from '../materials.js';
import { T } from './tuning.js';
import { components, cutOut, maskOf, neigh8 } from './analysis.js';
import { Body } from './body.js';
import { ignite, GAS_OF, STAR_RGB } from './combustion.js';

const WALL_RGB = [];
for (const m of Object.values(MATERIALS)) if (m.kind === 'wall') WALL_RGB[m.id] = [1, 3, 5].map(k => parseInt(m.color.slice(k, k + 2), 16));

/** Breaks body b open at chamber c. Pushes the resulting bodies, particles and events into the world. */
export function burstChamber(b, c, world) {
    const { mat, w, h, cham, chambers, wallComp } = b, N = w * h, rng = world.rng, D = neigh8(w);

    // Pods floating inside this chamber keep their walls and everything in their own chambers.
    const keep = new Uint8Array(N), pods = new Set();
    for (const i of c.cells) for (let d = 0; d < 4; d++) { const j = i + D[d]; if (IS_WALL[mat[j]] && wallComp[j] !== c.hull) pods.add(wallComp[j]); }
    const loaded = new Set();
    for (const q of chambers) if (q !== c && q.hull !== c.hull && (q.grainLeft || q.starsLeft)) loaded.add(q.hull);
    const near = new Uint8Array(N);   // within reach of the blast
    let ring = Array.from(c.cells);
    for (const i of ring) near[i] = 1;
    for (let r = 0; r < T.BLAST_REACH; r++) {
        const next = [];
        for (const i of ring) for (const d of D) { const j = i + d; if (j >= 0 && j < N && !near[j]) { near[j] = 1; next.push(j); } }
        ring = next;
    }
    for (let i = 0; i < N; i++) {
        const wc = wallComp[i];
        if (wc >= 0 && wc !== c.hull && (loaded.has(wc) || !pods.has(wc))) keep[i] = 1;
        else if (cham[i] >= 0 && chambers[cham[i]] !== c && chambers[cham[i]].hull !== c.hull) keep[i] = 1;
    }
    // Fuse that reaches into a surviving pod stays with it.
    const fuses = components(N, w, maskOf(N, i => IS_FUSE[mat[i]] === 1), 8), held = new Set();
    for (let i = 0; i < N; i++) if (fuses.label[i] >= 0) for (const d of D) if (keep[i + d] && IS_WALL[mat[i + d]]) held.add(fuses.label[i]);
    for (let i = 0; i < N; i++) if (held.has(fuses.label[i])) keep[i] = 1;

    const stars = [], walls = [], gone = new Uint8Array(N);
    let payload = 0, casing = 0, reserve = 0;
    for (let i = 0; i < N; i++) {
        const m = mat[i];
        if (!m || !near[i] || keep[i]) continue;
        gone[i] = 1;
        if (IS_STAR[m]) { stars.push(i); payload += DENSITY[m]; }
        else if (IS_WALL[m]) { walls.push(i); casing += DENSITY[m]; }
        else if (IS_GRAIN[m]) { payload += 0.3 * DENSITY[m]; if (cham[i] === c.id) reserve += GAS_OF[m]; }
    }
    const E = c.gas + 0.35 * reserve;
    const vmax = Math.min(T.BURST_MAX, Math.max(T.BURST_MIN, T.BURST_V * Math.sqrt(E / (12 + payload + 0.5 * casing))));

    const cs = Math.cos(b.angle), sn = Math.sin(b.angle);
    const at = (lx, ly) => {   // world position and rigid-body velocity of a local point
        const dx = lx - b.comX, dy = ly - b.comY, rx = cs * dx - sn * dy, ry = sn * dx + cs * dy;
        return { x: b.x + rx, y: b.y + ry, vx: b.vx - b.omega * ry, vy: b.vy + b.omega * rx };
    };
    // The pattern opens from the middle of what is thrown, so it grows without shearing.
    let ox = c.cx, oy = c.cy, rmax = 1;
    for (const i of stars) rmax = Math.max(rmax, Math.hypot(i % w + 0.5 - ox, ((i / w) | 0) + 0.5 - oy));
    if (!stars.length) rmax = Math.max(2, c.radius * 1.4);
    const O = at(ox, oy), P = world.particles, tally = new Map();
    for (const i of stars) {
        const dx = i % w + 0.5 - ox, dy = ((i / w) | 0) + 0.5 - oy, m = mat[i], M = MATERIALS[m], k = vmax / rmax * (0.98 + 0.04 * rng());
        const p = at(ox + dx, oy + dy), jit = 0.02 * vmax;
        P.add(PK.STAR, p.x, p.y, p.vx + (cs * dx - sn * dy) * k + (rng() - 0.5) * jit, p.vy + (sn * dx + cs * dy) * k + (rng() - 0.5) * jit,
            M.starLife * (M.effect === FX.CRACKLE ? 0.75 + 0.5 * rng() : 0.86 + 0.28 * rng()), 1.6, ...STAR_RGB[m], M.effect);
        tally.set(m, (tally.get(m) || 0) + 1);
    }
    world.stats.starsLit += stars.length;

    const power = Math.min(1, vmax / T.BURST_MAX), R = Math.sqrt(c.volume);
    P.add(PK.FLASH, O.x, O.y, O.vx * 0.5, O.vy * 0.5, 7 + 6 * power, 10 + R * 1.6 + 26 * power, 255, 246, 220);
    const kick = (n, f) => { for (let k = 0; k < n; k++) f(rng() * 6.2832, rng()); };
    kick(10 + Math.round(R * 0.8), (a, u) => P.add(PK.SMOKE, O.x + Math.cos(a) * R * 0.4 * u, O.y + Math.sin(a) * R * 0.4 * u,
        O.vx * 0.5 + Math.cos(a) * vmax * 0.35 * u, O.vy * 0.5 + Math.sin(a) * vmax * 0.35 * u, 70 + 90 * u, 4 + R * 0.25 * u, 120, 116, 128));
    kick(20 + Math.round(60 * power), (a, u) => { const v = vmax * (0.5 + 0.9 * u); P.add(PK.EMBER, O.x, O.y, O.vx + Math.cos(a) * v, O.vy + Math.sin(a) * v, 12 + 22 * u, 1.1, 255, 190, 110); });
    throwDebris(walls.filter(() => rng() < 0.7), mat, w, at, ox, oy, vmax * 0.7, Math.max(4, c.radius), world);

    // Whatever still hangs together flies on.
    const left = components(N, w, maskOf(N, i => mat[i] !== 0 && !gone[i]), 8), size = new Int32Array(left.n), solid = new Int32Array(left.n);
    for (let i = 0; i < N; i++) if (left.label[i] >= 0) { size[left.label[i]]++; if (!IS_FUSE[mat[i]]) solid[left.label[i]]++; }
    // Loose contents of a surviving pod belong to the pod's body even if they touch nothing.
    const owner = groupContents(b, left, size);
    b.dead = true;
    const kids = [];
    const order = [...owner.groups.keys()].sort((p, q) => owner.groups.get(q) - owner.groups.get(p));
    for (const g of order) {
        const has = i => left.label[i] >= 0 && owner.of[left.label[i]] === g;
        let sol = 0;
        for (let l = 0; l < left.n; l++) if (owner.of[l] === g) sol += solid[l];
        if (sol < 12 || world.liveCount() + kids.length >= T.MAX_BODIES) {
            const cells = [];
            for (let i = 0; i < N; i++) if (has(i) && IS_WALL[mat[i]]) cells.push(i);
            throwDebris(cells, mat, w, at, ox, oy, vmax * 0.5, Math.max(4, c.radius), world);
            continue;
        }
        kids.push(splitOff(b, has, gone, at, O, vmax, c, world, stars.length ? 0.05 : 0.008));
    }
    for (const k of kids) world.bodies.push(k);
    world.blast(O.x, O.y, E, kids);

    const colors = [...tally].sort((p, q) => q[1] - p[1]).slice(0, 4).map(e => [...STAR_RGB[e[0]]]);
    world.noteBurst({ type: 'burst', x: O.x, y: O.y, bodyId: b.id, strength: power, radius: vmax * 40, colors: colors.length ? colors : [[255, 220, 160]], stars: stars.length, staging: !stars.length && kids.some(k => !k.scrap) }, b.vy);
    for (const k of kids) world.emit('separate', k);
    return kids;
}

// Merges components that sit inside another one's walls.
function groupContents(b, left, size) {
    const of = Array.from({ length: left.n }, (_, i) => i), { chambers, wallComp, w } = b;
    const find = l => { while (of[l] !== l) l = of[l]; return l; };
    for (const q of chambers) {
        let host = -1;
        for (const i of q.cells) { for (const d of [1, -1, w, -w]) { const l = left.label[i + d]; if (l >= 0 && wallComp[i + d] === q.hull) { host = l; break; } } if (host >= 0) break; }
        if (host < 0) continue;
        for (const i of q.cells) for (const d of [0, 1, -1, w, -w]) {
            const l = left.label[i + d];
            if (l < 0) continue;
            const p = find(l), r = find(host);
            if (p !== r) of[p] = r;
        }
    }
    const groups = new Map();
    for (let l = 0; l < left.n; l++) { const g = find(l); of[l] = g; groups.set(g, (groups.get(g) || 0) + size[l]); }
    return { of, groups };
}

function splitOff(b, has, gone, at, O, vmax, c, world, tumble) {
    const { mat, w, h } = b, p = cutOut(mat, w, h, has), k = new Body(world.nextId++, p.w, p.h, p.mat);
    const map = i => { const x = i % p.w + p.x0, y = ((i / p.w) | 0) + p.y0; return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x; };
    let burning = false;
    for (let i = 0; i < p.mat.length; i++) {
        if (!p.mat[i]) continue;
        const j = map(i);
        if (b.st[j]) { k.st[i] = b.st[j]; k.age[i] = b.age[j]; k.glow[i] = b.glow[j]; k.act[k.nAct++] = i; burning = true; }
    }
    k.rebuildChambers(i => { const j = map(i), q = j < 0 ? -1 : b.cham[j]; return q >= 0 && b.chambers[q] !== c ? b.chambers[q].gas / b.chambers[q].volume : 0; });
    const q = at(k.comX + p.x0, k.comY + p.y0);
    k.angle = k.pangle = b.angle; k.x = k.px = q.x; k.y = k.py = q.y; k.vx = q.vx; k.vy = q.vy; k.omega = b.omega;
    k.pcomX = k.comX; k.pcomY = k.comY; k.motorLit = b.motorLit && k.hasMotor();
    const dx = q.x - O.x, dy = q.y - O.y, L = Math.hypot(dx, dy) || 1, push = Math.min(4, vmax * 0.75 * 14 / (10 + Math.sqrt(k.mass)));
    k.vx += dx / L * push; k.vy += dy / L * push; k.omega += (world.rng() - 0.5) * tumble;
    // Powder and stars laid bare by the break catch fire.
    const D = neigh8(p.w);
    for (let i = 0; i < p.mat.length; i++) {
        if (!IS_GRAIN[p.mat[i]] && !IS_STAR[p.mat[i]]) continue;
        for (let d = 0; d < 4; d++) { const j = map(i + D[d]); if (j >= 0 && (gone[j] || b.cham[j] === c.id)) { ignite(k, i); burning = true; break; } }
    }
    if (!burning) lightOuterTip(k);
    k.scrap = !k.energetic();
    return k;
}

/** Lights the exposed fuse end that is farthest from the body, so the drawn length is the delay. */
export function lightOuterTip(k) {
    let best = -1, far = -1;
    const D = neigh8(k.w);
    for (let i = 0; i < k.mat.length; i++) {
        if (!k.tip[i] || !IS_FUSE[k.mat[i]] || k.st[i]) continue;
        let out = !k.interior[i];
        for (const d of D) { const j = i + d; if (!k.interior[j] && !IS_WALL[k.mat[j]]) out = true; }
        if (!out) continue;
        const d = Math.hypot(i % k.w + 0.5 - k.comX, ((i / k.w) | 0) + 0.5 - k.comY);
        if (d > far) { far = d; best = i; }
    }
    return best >= 0 && ignite(k, best);
}

export function throwDebris(cells, mat, w, at, ox, oy, speed, rref, world) {
    if (!cells.length) return;
    const rng = world.rng, n = Math.max(1, Math.min(24, Math.round(Math.sqrt(cells.length)))), size = Math.min(6, Math.max(1.2, Math.sqrt(cells.length / n) * 0.9));
    for (let k = 0; k < n; k++) {
        const i = cells[Math.floor((k + rng()) * cells.length / n)], lx = i % w + 0.5, ly = ((i / w) | 0) + 0.5, p = at(lx, ly), o = at(ox, oy);
        const dx = p.x - o.x, dy = p.y - o.y, L = Math.hypot(dx, dy) || 1, v = speed * Math.min(1.4, 0.4 + L / rref * 0.6) * (0.6 + 0.6 * rng());
        const [r, g, bl] = WALL_RGB[mat[i]] || WALL_RGB[MAT.CARDBOARD];
        world.particles.add(PK.DEBRIS, p.x, p.y, p.vx + dx / L * v, p.vy + dy / L * v, 180 + 160 * rng(), size * (0.7 + 0.6 * rng()), r, g, bl, 0, rng() * 6.28, (rng() - 0.5) * 0.5);
    }
}
