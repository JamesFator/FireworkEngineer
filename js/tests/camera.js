// node js/tests/camera.js
import { Camera } from '../camera.js';
import { PK, MAT } from '../constants.js';
import { suite, ok } from './harness.js';

suite('Camera');
const check = (name, good, info = '') => ok(good, `${name} ${info}`);
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

const body = (id, x, y, vy = 0) => ({
    id, x, y, px: x, py: y - vy, vx: 0, vy, angle: 0, w: 20, h: 50, comX: 10, comY: 25, mass: 500,
    mat: new Uint8Array(1000).fill(MAT.SPARKLE_RED), thrusts: [], isStatic: false,
});
const particles = (n, x, y, r) => {
    const p = { count: n, x: new Float32Array(n), y: new Float32Array(n), vx: new Float32Array(n), vy: new Float32Array(n), kind: new Uint8Array(n).fill(PK.STAR) };
    for (let i = 0; i < n; i++) { const a = i * 2.4; p.x[i] = x + Math.cos(a) * r; p.y[i] = y + Math.sin(a) * r; }
    return p;
};
const mkWorld = (...bodies) => ({ time: 0, bodies, leadBody: bodies[0] ?? null, particles: particles(0, 0, 0, 0), stats: { bursts: 0 } });
const finite = c => Number.isFinite(c.x + c.y + c.viewH);

{   // editor
    const c = new Camera(); c.setCanvas(1200, 800);
    c.frameDesign({ minX: 100, minY: 80, maxX: 130, maxY: 200 });
    const a = c.worldToScreen(100, 80), b = c.worldToScreen(131, 201);
    check('frameDesign fits the content', a.x > 0 && a.y > 0 && b.x < 1200 && b.y < 800);
    const w = c.screenToWorld(300, 200), s = c.worldToScreen(w.x, w.y);
    check('screen/world round trip', near(s.x, 300) && near(s.y, 200));
    c.zoomAt(500, 420, 1.5);
    const p0 = c.screenToWorld(500, 420); c.zoomAt(500, 420, 1.2);
    const p1 = c.screenToWorld(500, 420);
    check('zoom keeps the cursor point', near(p0.x, p1.x) && near(p0.y, p1.y));
    c.panBy(1e6, -1e6);
    check('pan stays on the build grid', c.x >= 0 && c.x <= 250 && c.y >= 0 && c.y <= 250);
    c.frameDesign({ minX: 125, minY: 125, maxX: 125, maxY: 125 });
    check('tiny design is not over-zoomed', c.viewH >= 70);
    c.frameDesign(null);
    check('null frames the whole grid', c.viewH >= 250 && c.x === 125);
}
{   // climb: follow, no jerks
    const c = new Camera(); c.setCanvas(1440, 860);
    const b = body(1, 0, -30), w = mkWorld(b);
    c.startFlight(w);
    const g = c.worldToScreen(0, 0).y / 860;
    check('pad shot has ground in the lower fifth', g > 0.75 && g < 0.85, g);
    let maxStep = 0, inView = true, water = true;
    for (let i = 0; i < 500; i++) {
        if (i < 150) b.vy -= 0.06; else b.vy += 0.05;
        b.px = b.x; b.py = b.y; b.y += b.vy; w.time++;
        const y = c.y, h = c.viewH;
        c.updateFlight(w, 1 / 60, 1);
        maxStep = Math.max(maxStep, Math.abs(c.y - y) / h);
        const sy = c.worldToScreen(b.x, b.y).y / 860;
        if (sy < 0.04 || sy > 0.96) inView = false;
        if (c.worldToScreen(0, 0).y / 860 < 0.649) water = false;
    }
    check('rocket stays in view', inView);
    check('no snapping', maxStep < 0.06, maxStep);
    check('water limit', water);
    // burst
    w.bodies = []; w.leadBody = null; w.stats.bursts = 1;
    let jump = 0;
    for (let i = 0; i < 150; i++) {
        w.particles = particles(400, b.x, b.y, 10 + i * 1.6); w.time++;
        const y = c.y; c.updateFlight(w, 1 / 60, 1); jump = Math.max(jump, Math.abs(c.y - y) / c.viewH);
    }
    const t = c.worldToScreen(b.x, b.y - 250).y, u = c.worldToScreen(b.x, b.y + 250).y;
    check('burst is framed', t > 0 && u < 860, [t, u]);
    check('burst does not jerk', jump < 0.06, jump);
    w.particles = particles(0, 0, 0, 0);
    for (let i = 0; i < 1500; i++) { w.time++; c.updateFlight(w, 1 / 60, 1); }
    const e = c.worldToScreen(0, 0).y / 860;
    check('settles on a wide shot of the lake', e > 0.65 && e < 0.9 && c.viewH >= 400, [e, c.viewH]);
}
{   // two rockets, lead swap
    const c = new Camera(); c.setCanvas(1440, 860);
    const a = body(1, -60, -600, -2), b = body(2, 60, -500, -2), w = mkWorld(a, b);
    c.startFlight(w);
    let jump = 0;
    for (let i = 0; i < 400; i++) {
        for (const q of [a, b]) { q.px = q.x; q.py = q.y; q.y += q.vy; }
        if (i === 300) w.leadBody = b;
        w.time++;
        const x = c.x, y = c.y; c.updateFlight(w, 1 / 60, 1);
        if (i > 250) jump = Math.max(jump, Math.hypot(c.x - x, c.y - y) / c.viewH);
    }
    const p = c.worldToScreen(a.x, a.y), q = c.worldToScreen(b.x, b.y);
    check('both rockets framed', [p, q].every(s => s.x > 0 && s.x < 1440 && s.y > 0 && s.y < 860));
    check('lead change is smooth', jump < 0.03, jump);
}
{   // hostile input
    const c = new Camera(); c.setCanvas(800, 600); c.setCanvas(0, 0);
    const b = body(1, NaN, -50), w = mkWorld(b);
    c.startFlight(w);
    for (const dt of [0, NaN, 5, -1, 1e-9, 0.016]) { w.time += 400; c.shake(5); c.updateFlight(w, dt, 0.5); }
    b.x = 1e6; b.y = -1e6; b.vy = 1e5; c.updateFlight(w, 0.016, 1);
    c.updateFlight(null, 0.016, 1);
    c.startFlight(mkWorld()); c.updateFlight(mkWorld(), 0.016, 1);
    c.zoomAt(1, 1, 0); c.zoomAt(1, 1, NaN);
    check('never NaN', finite(c));
}
