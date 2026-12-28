// Physics checks. Run with: node js/tests/physics.js
import { MAT as M, PK, MAX_PARTICLES } from '../constants.js';
import { World } from '../physics/world.js';
import { analyzeDesign } from '../physics/analysis.js';
import { ParticleSystem } from '../particles.js';
import { sketch, tube, shellRocket, shellBox, openStars, sideNozzle, podShell, trio } from './physicsDesigns.js';
import { suite, test, ok, between } from './harness.js';

suite('Physics');

/** Flies a design to the end (or until stop) and collects what happened. */
function fly(g, { seed = 1, wind = 0, max = 4000, stop } = {}) {
    const w = World.fromDesign(g, { seed, wind }), r = { w, events: [], maxP: 0, tilt: 0, s: w.stats };
    let lead = w.leadBody;
    while (!w.done && w.time < max) {
        w.tick();
        lead = w.leadBody || lead;
        for (const c of lead.chambers) r.maxP = Math.max(r.maxP, c.pressure);
        if (w.stats.apogeeTick === null || lead.vy < -3) r.tilt = Math.max(r.tilt, Math.abs(lead.angle));
        r.events.push(...w.events); w.events.length = 0;
        r.lead = lead;
        if (stop && stop(r, w)) break;
    }
    r.of = type => r.events.filter(e => e.type === type);
    r.lead = lead;
    return r;
}
const firstBurst = r => r.events.some(e => e.type === 'burst');

test('launch and climb', () => {
    const r = fly(tube({ core: 2 }));
    between(r.s.peakAltitude, 1200, 3600, 'plain tube peak');
    between(r.s.maxSpeed, 12, 32, 'plain tube top speed');
    between(r.s.apogeeTick, 180, 480, 'plain tube apogee tick');
    ok(r.of('liftoff').length === 1 && r.of('burnout').length === 1 && r.of('apogee').length === 1, 'liftoff, burnout and apogee once each');
    ok(r.w.done && r.of('done').length === 1, 'world finishes');
    ok(r.of('fizzle').length === 1, 'no payload means fizzle');
    for (const seed of [2, 3, 4]) {
        const t = fly(tube(), { seed, stop: q => q.s.apogeeTick && q.lead.vy > 0 });
        between(t.tilt, 0.01, 0.8, 'finless tube wobbles but does not cartwheel');
    }
});

test('interior ballistics', () => {
    const wide = fly(tube(), { max: 260 }), gap = fly(tube({ gap: 4 }), { max: 260 });
    ok(gap.maxP > wide.maxP * 1.3, `a tighter throat raises pressure (${wide.maxP} vs ${gap.maxP})`);
    const burn = r => r.of('burnout')[0].tick - r.events.find(e => e.kind === 'motor').tick;
    ok(burn(fly(tube({ core: 2 }))) < 0.6 * burn(fly(tube())), 'hollow core burns faster than a solid pack');
    const b = fly(tube({ core: 4, gap: 2, fuel: M.BLACK_POWDER, t: 1 }), { max: 200 });
    ok(b.of('burst').length === 1, 'thin wall and tiny throat blows up');
    const w = World.fromDesign(tube(), {}), m0 = w.leadBody.mass;
    for (let k = 0; k < 230; k++) w.tick();
    ok(w.leadBody.mass < m0 * 0.85, 'mass falls as fuel burns');
});

test('steering', () => {
    const at = (g, n) => { const w = World.fromDesign(g, {}); for (let k = 0; k < n; k++) w.tick(); return w.leadBody; };
    ok(Math.abs(at(tube({ gap: 2, shift: 3 }), 220).angle) > 1.5, 'off-centre nozzle loops');
    const s = at(sideNozzle(false), 40), d = at(sideNozzle(true), 60);
    ok(s.vx < -3 && Math.abs(s.vx) > 2 * Math.abs(s.vy), `jet to the right pushes left (${s.vx}, ${s.vy})`);
    ok(d.vx < -2 && d.vy < -2, `two jets push diagonally (${d.vx}, ${d.vy})`);
    let fin = 0, bare = 0;
    for (const seed of [1, 2, 3]) {
        const stop = q => q.s.apogeeTick && q.w.time > 200;
        fin += fly(tube({ fins: 6, nose: 6 }), { seed, wind: 0.6, stop }).tilt; bare += fly(tube(), { seed, wind: 0.6, stop }).tilt;
    }
    ok(fin < bare * 0.7, `fins and nose weight steady the flight (${fin} vs ${bare})`);
});

test('sealed shells', () => {
    const thin = fly(shellBox({ t: 1 }), { stop: firstBurst }), thick = fly(shellBox({ t: 4 }), { stop: firstBurst });
    const a = thin.of('burst')[0], b = thick.of('burst')[0];
    ok(a && b, 'both shells burst');
    ok(a.y > -60 && thin.of('liftoff').length === 0, 'thin shell bursts on the pad');
    ok(b.radius > a.radius * 1.08, `stronger casing breaks wider (${a.radius} vs ${b.radius})`);
    ok(a.stars > 400 && a.colors.length === 1, 'burst reports stars and colours');
    // Homologous: distance from the middle keeps its order, so painted shapes stay readable.
    const w = thin.w, P = w.particles, rel = [];
    const pos = k => Math.hypot(P.x[k] - a.x, P.y[k] - a.y);
    for (let k = 0; k < P.count; k++) if (P.kind[k] === PK.STAR) rel.push([pos(k), Math.hypot(P.vx[k], P.vy[k])]);
    rel.sort((p, q) => p[0] - q[0]);
    const mean = v => v.reduce((s, x) => s + x[1] / x[0], 0) / v.length, h = rel.length >> 1;
    between(mean(rel.slice(h >> 1, h)) / mean(rel.slice(h)), 0.9, 1.1, 'speed is proportional to radius');
    const none = fly(shellBox({ fuse: false }));
    ok(none.of('fizzle').length === 1 && none.w.done && none.of('burst').length === 0, 'no fuse fizzles and ends');
});

test('fuses', () => {
    const run = (n, mat) => {
        const g = shellBox({ fuse: false });
        g.rect(125, 174, 125, 185 + n, mat);
        return fly(g, { stop: firstBurst }).s.burstTick;
    };
    const a = run(10, M.FUSE), b = run(30, M.FUSE), c = run(10, M.DELAY_FUSE), d = run(30, M.DELAY_FUSE);
    between(b - a, 110, 130, '20 more fuse cells take 2 s');
    between((d - c) / (b - a), 2.7, 3.3, 'delay fuse is three times slower');
    // A long fuse through loose powder keeps its time.
    const g = sketch();
    g.box(115, 100, 134, 200, 2).rect(117, 199, 132, 200, M.EMPTY).rect(117, 150, 132, 196, M.BLACK_POWDER).rect(117, 130, 132, 131, M.CARDBOARD).rect(125, 120, 125, 204, M.FUSE);
    const w = World.fromDesign(g, {}), body = w.leadBody, top = () => { let y = 0; while (y < body.h && ![...body.mat.slice(y * body.w, y * body.w + body.w)].includes(M.FUSE)) y++; return y; }, y0 = top();
    for (let k = 0; k < 420; k++) w.tick();
    ok(top() === y0, 'burning powder does not light the middle of a fuse');
    for (let k = 0; k < 130; k++) w.tick();
    ok(top() > y0 || !w.bodies.includes(body), 'the fuse end is reached in its own time');
});

test('barriers', () => {
    const g = shellRocket(), a = analyzeDesign(g).bodies[0];
    ok(a.chambers.length === 2 && a.chambers.filter(c => c.sealed).length === 1, 'motor and sealed payload');
    const r = fly(g, { stop: firstBurst });
    ok(r.of('burnout').length === 1 && r.s.burstTick > r.of('burnout')[0].tick + 60, 'payload waits for the delay fuse');
    between(r.s.peakAltitude, 700, 3500, 'loaded rocket peak');
    ok(r.s.burstAltitude > 0.5 * r.s.peakAltitude, 'bursts high');
    ok(World.fromDesign(g, {}) && r.of('burst')[0].stars > 150, 'stars come out of the payload');
    // Fuse resting on a cardboard floor burns through it.
    const f = tube({ fuse: false });
    f.rect(121, 198, 128, 200, M.CARDBOARD).rect(124, 201, 124, 208, M.FUSE);
    ok(fly(f, { max: 500 }).events.some(e => e.kind === 'motor' || e.type === 'burst'), 'fuse chars through cardboard');
    f.rect(121, 198, 128, 200, M.CLAY);
    ok(!fly(f, { max: 500 }).events.some(e => e.kind === 'motor' || e.type === 'burst'), 'clay stops it');
});

test('open star tube', () => {
    const r = fly(openStars());
    ok(r.of('burst').length === 0 && r.s.starsLit > 60, `pours stars without bursting (${r.s.starsLit})`);
    ok(r.of('fizzle').length === 0, 'a fountain is not a fizzle');
});

test('pods', () => {
    const r = fly(podShell()), b = r.of('burst');
    ok(b.length === 3, `parent and two pods burst (${b.length})`);
    ok(r.of('separate').length === 2, 'two pods come free');
    ok(b[1] && b[1].tick > b[0].tick + 60, 'pods go off later, on their own fuse');
});

test('shared fuse', () => {
    const r = fly(trio()), t = r.of('liftoff').map(e => e.tick);
    ok(t.length === 3 && t[1] - t[0] > 60 && t[2] - t[1] > 60, `three rockets leave in sequence (${t})`);
    ok(r.of('liftoff')[0].x < r.of('liftoff')[2].x, 'from the lit end');
});

test('edge cases', () => {
    ok(World.fromDesign(sketch(), {}) === null, 'empty design');
    const run = seed => { const r = fly(shellRocket(), { seed, wind: 0.3, max: 600 }); return [r.s.peakAltitude, r.s.burstTick, r.w.particles.count, r.lead.x, r.w.particles.x[5]].join(); };
    ok(run(7) === run(7), 'same seed, same flight'); ok(run(7) !== run(8), 'another seed differs');
    let s = 5; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let t = 0; t < 8; t++) {   // scribbles must never produce NaN or throw
        const g = sketch();
        for (let k = 0; k < 60; k++) g.rect(80 + rnd() * 60 | 0, 80 + rnd() * 60 | 0, 90 + rnd() * 70 | 0, 90 + rnd() * 70 | 0, rnd() * 21 | 0);
        analyzeDesign(g);
        const w = World.fromDesign(g, { seed: t, wind: 1 });
        for (let k = 0; w && k < 400 && !w.done; k++) { w.tick(); if (!w.bodies.every(b => Number.isFinite(b.x + b.y + b.angle + b.mass + b.vx))) { ok(false, 'NaN in scribble ' + t); break; } }
        ok(!w || w.bodies.length <= 13, 'body cap');
    }
});

test('analyzeDesign', () => {
    const codes = g => analyzeDesign(g).warnings.map(w => w.code);
    const p = analyzeDesign(tube({ gap: 4 })).bodies[0], o = p.chambers[0].openings[0];
    ok(p.chambers.length === 1 && o.throat === 4 && o.dy === 1 && o.dx === 0, 'nozzle throat and direction');
    ok(analyzeDesign(tube()).bodies[0].chambers[0].openings[0].throat >= 7, 'open tube throat is the tube width');
    ok(p.twr > 2, 'thrust to weight');
    ok(analyzeDesign(tube({ fins: 6, nose: 6 })).bodies[0].stability > p.stability + 0.3, 'fins and nose weight add stability');
    ok(codes(tube({ fuse: false })).includes('no-ignition'), 'no-ignition');
    ok(codes(shellBox()).includes('no-thrust'), 'no-thrust');
    ok(codes(tube({ core: 4, gap: 2, fuel: M.BLACK_POWDER, t: 1 })).includes('thin-wall'), 'thin-wall');
    ok(analyzeDesign(sideNozzle(true)).bodies.length === 1, 'casing cut by two nozzles is one body');
    ok(analyzeDesign(trio()).bodies.length === 3, 'shared fuse does not glue rockets');
    const t = analyzeDesign(tube({ gap: 2, shift: 1 })); ok(t.fuseStart && t.fuseStart.y === 208, 'fuse start is the lowest tip');
    // Bell: throat is the neck, exit is the wide end.
    const g = tube({ gap: 2 });
    for (let k = 0; k < 5; k++) { g.rect(118, 201 + k, 123 - k, 201 + k, M.CLAY); g.rect(126 + k, 201 + k, 131, 201 + k, M.CLAY); }
    const n = analyzeDesign(g).bodies[0].chambers[0].openings[0];
    ok(n.throat <= 3 && n.exit >= 8, `bell shape (${n.throat} to ${n.exit})`);
    // Bell with a neck plugged by the fuse still opens into a motor.
    g.rect(124, 198, 124, 200, M.CLAY).rect(125, 197, 125, 210, M.FUSE).rect(124, 201, 124, 210, M.EMPTY);
    ok(!analyzeDesign(g).bodies[0].chambers[0].sealed, 'fuse in the neck is not a permanent plug');
    ok(fly(g, { max: 260 }).of('liftoff').length === 1, 'and it lifts off');
});

test('speed', () => {
    const w = World.fromDesign(tube({ fins: 6, nose: 6 }), {}), low = [], high = [];
    let t = performance.now();
    while (!w.done && w.time < 900) {
        const a = performance.now(); w.tick(); const d = performance.now() - a, alt = w.stats.altitude;
        if (w.time > 100 && alt < 700) low.push(d); else if (alt > 1500) high.push(d);
    }
    ok((performance.now() - t) / w.time < 1, 'average tick under 1 ms');
    const med = a => a.sort((p, q) => p - q)[a.length >> 1];
    ok(med(high) < med(low) * 1.5 + 0.02, `altitude does not cost time (${med(low)} vs ${med(high)})`);
    const p = new ParticleSystem(1);
    for (let i = 0; i < MAX_PARTICLES; i++) p.add(i % 5 === 0 ? PK.EMBER : PK.STAR, i % 300, -500 - i % 200, 1, -1, 500, 1, 255, 0, 0);
    ok(p.count === MAX_PARTICLES && p.add(PK.STAR, 0, 0, 0, 0, 1, 1, 0, 0, 0) === -1, 'particle cap');
    let best = 1e9;
    for (let k = 0; k < 40; k++) { t = performance.now(); p.update(0, 0); best = Math.min(best, performance.now() - t); }
    ok(best < 4, `60k particles update (${best.toFixed(2)} ms)`);
});
