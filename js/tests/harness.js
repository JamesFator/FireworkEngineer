// The few helpers every test file shares. Results collect here; in node they print on exit.
export const suites = [];
let now = null;

export function suite(name) {
    if (now) now.ms = performance.now() - now.start;
    if (name) suites.push(now = { name, passed: 0, failures: [], start: performance.now(), ms: 0 }); else now = null;
}
export function ok(cond, msg) { if (cond) now.passed++; else now.failures.push(msg); }
export const eq = (a, b, msg) => ok(a === b, `${msg}: expected ${b}, got ${a}`);
export const between = (v, a, b, msg) => ok(v >= a && v <= b, `${msg}: ${typeof v === 'number' ? v.toFixed(2) : v} not in [${a}, ${b}]`);
/** Runs one group, so that an exception fails it without stopping the rest. */
export function test(name, fn) { try { fn(); } catch (e) { ok(false, `${name}: ${e.stack}`); } }

if (typeof process !== 'undefined') process.on('exit', () => {
    suite(null);
    let bad = 0;
    for (const s of suites) {
        console.log(`${s.name}: ${s.passed} passed, ${s.failures.length} failed (${(s.ms / 1000).toFixed(1)} s)`);
        for (const f of s.failures) console.log('  FAIL ' + f);
        bad += s.failures.length;
    }
    if (bad) process.exitCode = 1;
});
