import { TICKS_PER_SECOND, CELLS_PER_METER } from '../constants.js';
import { el, setText } from './dom.js';
import { icon } from './icons.js';
import { buildReport, logLine, metres } from './report.js';

export const WARPS = [0, 0.25, 1, 2, 4];
const WARP_LABELS = ['||', '1/4', '1x', '2x', '4x'];
const LADDER_W = 84;
const HUD_INTERVAL = 66;      // ms between DOM updates
const LOG_LINES = 7;

/** Everything on screen during a flight. */
export class FlightHUD {
    constructor(game, root) {
        this.game = game;
        this.ladder = el('canvas', { class: 'ladder', 'aria-hidden': 'true' });
        this.clock = el('b', { class: 'clock' }, 'T+0.0');
        this.alt = el('b', {}, '0');
        this.speed = el('b', {}, '0');
        this.windArrow = el('b', { class: 'wind' });
        this.windCell = el('div', { class: 'read wind-read' }, el('span', {}, 'Wind'), this.windArrow);
        this.log = el('ol', { class: 'log', 'aria-live': 'polite' });
        this.warpBtns = WARPS.map((w, i) => el('button', {
            class: 'btn', onclick: () => game.setWarp(w), 'aria-label': w ? `Speed ${WARP_LABELS[i]}` : 'Pause',
            tip: { title: w ? `Time ${WARP_LABELS[i]}` : 'Pause', key: w ? ',  .' : 'P', side: 'top' },
        }, WARP_LABELS[i]));
        this.report = el('section', { class: 'panel report', 'aria-label': 'Flight report', hidden: true });
        this.fps = el('div', { class: 'fps', hidden: true });

        this.node = el('div', { class: 'hud', hidden: true },
            this.ladder,
            el('div', { class: 'panel readout' },
                el('div', { class: 'read' }, el('span', {}, 'Altitude'), el('div', {}, this.alt, el('em', {}, 'm'))),
                this.clock,
                el('div', { class: 'read' }, el('span', {}, 'Speed'), el('div', {}, this.speed, el('em', {}, 'm/s'))),
                this.windCell),
            this.log,
            el('div', { class: 'flightbar' },
                el('button', { class: 'btn big', onclick: () => game.resetToDesign(), tip: { title: 'Back to bench', key: 'R', side: 'top' } }, icon('undo'), el('span', {}, 'Back to bench')),
                el('div', { class: 'panel strip' }, el('div', { class: 'seg warp', role: 'group', 'aria-label': 'Time' }, ...this.warpBtns)),
                el('button', { class: 'btn big hot', onclick: () => game.relaunch(), tip: { title: 'Relaunch', key: 'L', side: 'top' } }, icon('launch'), el('span', {}, 'Relaunch'))),
            this.report);
        root.append(this.node, this.fps);
        this.lastPaint = 0;
        this.setWarp(1);
    }

    resize(w, h, dpr) {
        this.lh = h - 60 - 24;
        this.dpr = dpr;
        this.ladder.width = LADDER_W * dpr;
        this.ladder.height = this.lh * dpr;
        this.ladder.style.height = this.lh + 'px';
        this.ladderKey = '';
    }

    show(prev, wind) {
        this.prev = prev;
        this.node.hidden = false;
        this.report.hidden = true;
        this.reportKey = '';
        this.log.replaceChildren();
        this.lastLog = null;
        this.ladderKey = '';
        this.lastPaint = 0;
        this.windCell.hidden = !wind;
        setText(this.windArrow, (wind < 0 ? '\u2190' : '\u2192').repeat(Math.abs(wind) > 0.6 ? 2 : 1));
    }

    hide() { this.node.hidden = true; }

    setWarp(w) {
        this.warpBtns.forEach((b, i) => b.setAttribute('aria-pressed', WARPS[i] === w));
    }

    event(ev) {
        const text = logLine(ev);
        if (!text) return;
        const last = this.lastLog;
        // Several parts doing the same thing within a second share one line.
        if (last && last.text === text && ev.tick - last.tick < 60) {
            last.n++;
            last.tick = ev.tick;
            last.node.lastChild.textContent = `${text} x${last.n}`;
            return;
        }
        const node = el('li', { class: ev.type }, el('span', {}, `T+${(ev.tick / TICKS_PER_SECOND).toFixed(1)}`), el('b', {}, text));
        this.log.append(node);
        while (this.log.children.length > LOG_LINES) this.log.firstChild.remove();
        this.lastLog = { text, node, n: 1, tick: ev.tick };
    }

    update(now, world) {
        if (now - this.lastPaint < HUD_INTERVAL) return;
        this.lastPaint = now;
        const s = world.stats;
        setText(this.clock, `T+${(world.time / TICKS_PER_SECOND).toFixed(1)}`);
        setText(this.alt, String(Math.round(metres(s.altitude))));
        setText(this.speed, String(Math.round(s.speed * TICKS_PER_SECOND / CELLS_PER_METER)));
        this.paintLadder(s);
    }

    /** Altitude scale up the left edge: live marker, this flight's peak, last flight's peak. */
    paintLadder(s) {
        const last = this.prev?.peak ?? 0;
        const max = Math.max(200, s.peakAltitude * 1.12, last * 1.12);
        const h = this.lh, y = u => Math.round((h - 10 - (h - 24) * Math.min(1, Math.max(0, u) / max)) / 2) * 2;
        const key = `${Math.round(max)}|${y(s.altitude)}|${y(s.peakAltitude)}`;
        if (key === this.ladderKey) return;
        this.ladderKey = key;
        const g = this.ladder.getContext('2d');
        g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        g.clearRect(0, 0, LADDER_W, h);
        const steps = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
        const step = steps.find(st => max / st <= Math.max(4, h / 90)) ?? 50000;
        const text = (t, x, ty, color) => {
            g.font = '16px "FE Pixel"';
            g.fillStyle = '#080b16';
            for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2], [2, 2]]) g.fillText(t, x + dx, ty + dy);
            g.fillStyle = color;
            g.fillText(t, x, ty);
        };
        g.fillStyle = '#080b16';
        g.fillRect(8, 6, 6, h - 12);
        g.fillStyle = '#8d9abf';
        g.fillRect(10, 8, 2, h - 16);
        const taken = [y(s.peakAltitude), last ? y(last) : -99];
        for (let u = 0; u <= max; u += step / 5) {
            const big = Math.round(u / (step / 5)) % 5 === 0;
            const yy = y(u);
            g.fillStyle = big ? '#dfe6f5' : '#5a678f';
            g.fillRect(12, yy - 1, big ? 10 : 4, 2);
            if (big && taken.every(t => Math.abs(t - yy) > 16)) text(String(Math.round(u / CELLS_PER_METER)), 26, yy + 7, '#8d9abf');
        }
        if (last) {
            const yy = y(last);
            g.fillStyle = '#4fd8d0';
            for (let x = 8; x < 40; x += 8) g.fillRect(x, yy - 1, 4, 2);
            if (Math.abs(yy - y(s.peakAltitude)) > 16) text('last', 44, yy + 7, '#4fd8d0');
        }
        if (s.peakAltitude > 10) {
            const yy = y(s.peakAltitude);
            g.fillStyle = '#ffcc55';
            g.fillRect(8, yy - 1, 22, 2);
            text(String(Math.round(s.peakAltitude / CELLS_PER_METER)), 34, yy + 7, '#ffcc55');
        }
        const yy = y(s.altitude);
        for (const [grow, c] of [[2, '#080b16'], [0, '#ff7a2c']]) {
            g.fillStyle = c;
            for (let k = 0; k < 5; k++) g.fillRect(12 + k * 2 - grow, yy - 2 * k - 1 - grow, 2 + 2 * grow, 4 * k + 2 + 2 * grow);
        }
    }

    /** Safe to call every HUD tick: later bursts keep the numbers current. */
    showReport(stats, info) {
        const { rows, line } = buildReport(stats, info);
        const key = line + rows.join();
        if (key === this.reportKey) return;
        const fresh = !this.reportKey;
        this.reportKey = key;
        if (fresh) {
            const body = el('div');
            this.report.replaceChildren(
                el('h2', { class: 'head' }, 'Flight report',
                    el('button', { class: 'btn mini', 'aria-label': 'Close report', onclick: () => { this.report.hidden = true; } }, icon('close'))),
                body,
                el('div', { class: 'actions' },
                    el('button', { class: 'btn', onclick: () => this.game.resetToDesign() }, 'Tweak design'),
                    el('button', { class: 'btn hot', onclick: () => this.game.relaunch() }, 'Launch again')));
            this.reportBody = body;
            this.report.hidden = false;
        }
        this.reportBody.replaceChildren(
            el('p', { class: 'verdict' }, line),
            el('dl', { class: 'stats' }, ...rows.map(([k, v]) => el('div', { class: 'stat' }, el('dt', {}, k), el('dd', { class: k === 'Vs last' ? (v[0] === '+' ? 'up' : '') : '' }, v)))));
    }
}
