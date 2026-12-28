// Runs every test file. In node: node js/tests.js   In a browser: open tests.html
import { suite, suites } from './tests/harness.js';

const page = typeof document !== 'undefined' && document.getElementById('results');
const line = (text, cls) => { const p = document.createElement('p'); p.textContent = text; p.className = cls; page.append(p); };

for (const file of ['editor', 'camera', 'physics', 'flight']) {
    const done = suites.length;
    if (page) {
        document.getElementById('summary').textContent = `Running ${file}...`;
        await new Promise(r => setTimeout(r, 30));   // let the page paint
    }
    try {
        await import(`./tests/${file}.js`);
    } catch (e) {
        if (suites.length === done) suite(file);
        suites.at(-1).failures.push(`could not run: ${e.stack}`);
    }
    suite(null);
    if (page) for (const s of suites.slice(done)) {
        line(`${s.name}: ${s.passed} passed, ${s.failures.length} failed (${(s.ms / 1000).toFixed(1)} s)`, s.failures.length ? 'bad' : 'good');
        for (const f of s.failures) line(f, 'bad detail');
    }
}

if (page) {
    const bad = suites.reduce((n, s) => n + s.failures.length, 0), good = suites.reduce((n, s) => n + s.passed, 0);
    const head = document.getElementById('summary');
    head.textContent = bad ? `${bad} failed, ${good} passed` : `All ${good} checks passed`;
    head.className = bad ? 'bad' : 'good';
    document.title = (bad ? 'FAIL' : 'OK') + ' - Firework Engineer tests';
}
