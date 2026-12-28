// Every ready-made design keeps its promise, and beginner drawings do something sensible.
// Ranges are wide on purpose: they guard behaviour, not numbers.
import { MAT as M } from '../constants.js';
import { Grid } from '../grid.js';
import { World } from '../physics/world.js';
import { analyzeDesign } from '../physics/analysis.js';
import { PREBUILTS } from '../prebuilts.js';
import { buildReport } from '../ui/report.js';
import { BEGINNER, tube, shellRocket, powderBox } from './physicsDesigns.js';
import { suite, test, ok, eq, between } from './harness.js';

suite('Flight');

function fly(grid, seed, wind, max = 5000) {
    const w = World.fromDesign(grid, { seed, wind }), r = { w, s: w.stats, events: [], turned: 0, tilt: 0 };
    let tick = 0;
    while (!w.done && w.time < max) {
        const t = performance.now();
        w.tick();
        tick += performance.now() - t;
        const b = w.leadBody;
        if (b) { r.turned = Math.max(r.turned, Math.abs(b.angle)); if (b.motorLit) r.tilt = Math.max(r.tilt, Math.abs(b.angle)); }
        r.events.push(...w.events); w.events.length = 0;
    }
    r.ms = tick / w.time;
    r.of = type => r.events.filter(e => e.type === type);
    r.bursts = r.of('burst').filter(e => !e.staging);
    r.offset = r.s.burstTick === null ? null : buildReport(r.s).offset;
    r.line = buildReport(r.s).line;
    return r;
}
const RUNS = [[1, 0], [2, 0], [3, 0.35], [4, -0.35], [5, 0.9]];
const gridOf = p => { const g = new Grid(250, 250); p.fn(g); return g; };
const promise = (name, check) => test(name, () => {
    const p = PREBUILTS.find(q => q.name === name);
    ok(!!p, `${name} exists`);
    const g = gridOf(p);
    for (const [seed, wind] of RUNS) check(fly(g, seed, wind), `${name} (seed ${seed}, wind ${wind})`);
});
/** A rocket shell: climbs straight, and its first break is near the top. */
function shell(r, n, lo, hi) {
    between(r.s.peakAltitude, lo, hi, `${n} peak`);
    ok(r.s.burstAltitude > 0.8 * r.s.peakAltitude, `${n} bursts high`);
    ok(Math.abs(r.offset) < 0.9, `${n} bursts near the top (${r.offset} s)`);
    ok(r.tilt < 0.5, `${n} climbs straight (${r.tilt})`);
}

test('the set', () => {
    eq(PREBUILTS[0].name, 'Star Burst', 'first design');
    eq(new Set(PREBUILTS.map(p => p.name)).size, PREBUILTS.length, 'names are unique');
    for (const p of PREBUILTS) {
        const g = new Grid(250, 250);
        g.setMaterial(3, 3, M.CLAY);
        p.fn(g);
        ok(g.isEmpty(3, 3), `${p.name} clears the bench first`);
        eq(g.materialId.join(), gridOf(p).materialId.join(), `${p.name} always draws the same`);
        const b = g.bounds();
        between((b.minX + b.maxX + 1) / 2, 120, 130, `${p.name} is centred`);
        ok(p.desc && !/\d/.test(p.desc) && p.desc.length < 90, `${p.name} has a short description without numbers`);
        const t = performance.now(), a = analyzeDesign(g), ms = performance.now() - t;
        ok(ms < 60, `${p.name} is analysed quickly (${ms.toFixed(1)} ms)`);
        ok(a.fuseStart && !a.warnings.some(w => w.code === 'thin-wall' || w.code === 'no-ignition'), `${p.name} raises no alarms`);
        for (const c of a.bodies.flatMap(q => q.chambers)) ok(c.sealed || c.grainMass || c.starCount, `${p.name} lists only real chambers`);
    }
});

promise('Star Burst', (r, n) => {
    shell(r, n, 1000, 2200);
    between(r.s.burstTick, 240, 480, `${n} takes 4 to 8 s`);
    ok(r.events.find(e => e.kind === 'motor').tick < 90, `${n} lights in under 1.5 s`);
    between(r.s.starsLit, 250, 450, `${n} stars`);
    eq(r.bursts.length, 1, `${n} breaks once`);
    ok(r.ms < 1.5, `${n} ticks fast enough (${r.ms.toFixed(2)} ms)`);
});
promise('Bottle Rockets', (r, n) => {
    const up = r.of('liftoff');
    eq(up.length, 3, `${n} liftoffs`);
    ok(up[0].x < up[1].x && up[1].x < up[2].x, `${n} leave left to right`);
    ok(up[1].tick - up[0].tick > 60 && up[2].tick - up[1].tick > 60, `${n} leave one after another`);
    eq(r.bursts.length, 3, `${n} bursts`);
    eq(new Set(r.bursts.map(b => b.colors[0].join())).size, 3, `${n} colours`);
    ok(r.bursts.every(b => b.y < -500), `${n} burst high`);
});
promise('Peony', (r, n) => { shell(r, n, 700, 1800); ok(r.bursts[0].colors.length >= 3 && r.s.starsLit > 700, `${n} is big and colourful`); });
promise('Willow', (r, n) => { shell(r, n, 800, 1900); ok(r.w.time > r.s.burstTick + 200, `${n} hangs in the sky`); });
promise('Two-Stage', (r, n) => {
    shell(r, n, 1200, 2600);
    const split = r.of('burst').find(e => e.staging), motors = r.events.filter(e => e.kind === 'motor');
    ok(split && split.tick < r.s.burstTick, `${n} splits before the burst`);
    eq(motors.length, 2, `${n} motors`);
    ok(motors[1].tick >= split.tick && motors[1].bodyId !== motors[0].bodyId, `${n} second motor lights on the upper stage`);
    eq(r.bursts.length, 1, `${n} staging is not counted as a burst`);
});
for (const [name, pods] of [['Pod Shell', 4], ['The Triforce', 3]]) promise(name, (r, n) => {
    shell(r, n, 700, 1900);
    eq(r.bursts.length, pods + 1, `${n} bursts`);
    ok(r.bursts.slice(1).every(b => b.tick > r.s.burstTick + 30 && b.y < -200), `${n} pods go off later, still in the air`);
    ok(new Set(r.bursts.slice(1).map(b => b.colors.join('|'))).size === pods, `${n} pods have their own colours`);
});
promise('Fountain', (r, n) => {
    ok(r.of('liftoff').length === 0 && r.bursts.length === 0, `${n} stays put`);
    ok(r.s.starsLit > 100, `${n} pours (${r.s.starsLit})`);
    ok(/fountain/i.test(r.line), `${n} report: ${r.line}`);
});
promise('Comet', (r, n) => {
    between(r.s.peakAltitude, 1200, 3200, `${n} peak`);
    ok(r.bursts.length === 0 && r.s.starsLit > 100, `${n} leaves a tail`);
    ok(/poured/i.test(r.line), `${n} report: ${r.line}`);
});
promise('Bomb', (r, n) => {
    ok(r.of('liftoff').length === 0 && r.bursts.length === 1, `${n} goes off on the pad`);
    ok(r.s.burstTick < 180 && r.s.starsLit > 300, `${n} quickly, with stars`);
});
promise('Pinwheel', (r, n) => { ok(r.turned > 6.3, `${n} spins right round (${r.turned})`); between(r.s.peakAltitude, 60, 1200, `${n} stays low`); });
promise('Bare Tube', (r, n) => { between(r.s.peakAltitude, 1200, 3200, `${n} peak`); ok(!r.of('burst').length && r.tilt < 0.6, `${n} just flies`); });

// --- beginner drawings -------------------------------------------------------------------------
const both = (g, check) => { for (const [seed, wind] of [[1, 0], [2, 0.35], [3, -0.35]]) check(fly(g, seed, wind)); };
const codes = g => analyzeDesign(g).warnings.map(w => w.code);

test('box of powder', () => {
    for (const k of ['powderBox', 'powderBoxThin', 'powderBoxFat']) {
        both(BEGINNER[k](), r => ok(r.bursts.length === 1 && r.s.burstAltitude < 60, `${k} blows up on the pad`));
        ok(codes(BEGINNER[k]()).includes('thin-wall'), `${k} is warned about`);
    }
    both(powderBox(5), r => ok(r.s.liftoffTick !== null, 'very thick walls turn it into a rocket'));
});
test('no wall between fuel and stars', () => {
    for (const k of ['noBarrier', 'noBarrierCandy']) both(BEGINNER[k](), r => ok(r.bursts.length === 0 && r.s.starsLit > 60 && r.s.peakAltitude > 600, `${k} pours its stars on the way up`));
});
test('fuse length sets the timing', () => {
    const t = [6, 9, 12].map(delay => fly(shellRocket({ delay }), 1, 0));
    ok(t[0].s.burstTick + 40 < t[1].s.burstTick && t[1].s.burstTick + 40 < t[2].s.burstTick, `longer fuse, later burst (${t.map(r => r.s.burstTick)})`);
    ok(t[0].offset < t[2].offset, 'and the report shows it');
    both(shellRocket({ delay: 20 }), r => ok(r.s.burstTick !== null && r.offset > 1.5, 'far too long: it falls before it opens'));
});
test('lopsided and heavy', () => {
    both(BEGINNER.oneFin(), r => ok(r.tilt > 0.5 && r.s.liftoffTick !== null, 'one fin makes it veer'));
    ok(codes(BEGINNER.oneFin()).includes('unstable'), 'and the bench says so');
    both(BEGINNER.topHeavy(), r => ok(r.s.liftoffTick === null, 'too heavy to leave the pad'));
    ok(analyzeDesign(BEGINNER.topHeavy()).bodies[0].twr < 1, 'and its thrust reads below 1');
});
test('walls', () => {
    both(BEGINNER.thinPowder(), r => ok(r.bursts.length === 1 && r.s.peakAltitude < 300, 'thin walls and hot fuel rupture early'));
    ok(codes(BEGINNER.thinPowder()).includes('thin-wall'), 'and the bench warns');
    both(BEGINNER.thinRocket(), r => ok(r.s.peakAltitude > 500, 'thin walls are enough for slow fuel'));
});
test('fat fuse', () => {
    const g = tube({ core: 2, fuse: false }).rect(123, 196, 125, 208, M.FUSE);
    both(g, r => ok(r.s.peakAltitude > 1000, 'a fuse three cells wide still works'));
});
test('unsteady hand', () => {
    for (const k of Object.keys(BEGINNER).filter(q => q.startsWith('shaky'))) both(BEGINNER[k](), r => {
        ok(r.s.peakAltitude > 700 && r.tilt < 0.7, `${k} still flies (${r.s.peakAltitude.toFixed(0)}, ${r.tilt.toFixed(2)})`);
        ok(r.bursts.length === 1 && Math.abs(r.offset) < 1.2, `${k} still bursts near the top`);
    });
});

test('readings after the burst', () => {
    const r = fly(gridOf(PREBUILTS[0]), 1, 0);
    ok(r.s.peakAltitude < r.s.burstAltitude + 5, 'scraps flung upward do not raise the peak');
    ok(r.s.altitude > 0.8 * r.s.burstAltitude, 'the altitude reading stays with the flight, not the scraps');
    eq(r.w.leadBody, null, 'nothing left to follow');
    const early = fly(shellRocket({ delay: 3 }), 1, 0);
    ok(early.offset < -0.15 && /before/.test(buildReport(early.s).rows[2][1]), `a burst on the way up reads as before the top (${early.offset})`);
});
test('thrust reading', () => {
    for (const p of PREBUILTS) for (const b of analyzeDesign(gridOf(p)).bodies) if (b.twr) between(b.twr, 1, 20, `${p.name} thrust to weight`);
});
