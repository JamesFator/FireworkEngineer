import { MATERIALS, MATERIAL_GROUPS, PLACEABLE_MATERIALS } from '../materials.js';
import { PREBUILTS } from '../prebuilts.js';
import { MAT, BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT } from '../constants.js';
import { Grid } from '../grid.js';
import { el, setText } from './dom.js';
import { icon, swatch } from './icons.js';
import { SIZES } from './editor.js';

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
const CTRL = MAC ? 'Cmd ' : 'Ctrl ';

const TOOLS = [
    ['brush', 'Brush', 'B', 'Paint freehand. Right-click or Shift erases with any tool.'],
    ['line', 'Line', 'I', 'Drag a straight line. Hold Ctrl to snap to 45\u00b0.'],
    ['eraser', 'Eraser', 'E', 'Rub parts out.'],
    ['circle', 'Circle', 'C', 'Drag a round shell. Size sets the wall thickness.'],
    ['square', 'Square', 'S', 'Drag a box. Size sets the wall thickness.'],
    ['fill', 'Fill', 'F', 'Flood a closed area.'],
];
export const TOOL_KEYS = Object.fromEntries(TOOLS.map(([id, , key]) => [key.toLowerCase(), id]));

export const WINDS = [
    { id: 'calm', name: 'Calm', value: 0, desc: 'Still air. Best for testing.' },
    { id: 'breeze', name: 'Breeze', value: 0.35, desc: 'Light wind from a random side.' },
    { id: 'windy', name: 'Windy', value: 0.9, desc: 'Strong wind from a random side. Fins matter.' },
];

const PARTS = MATERIAL_GROUPS.map(g => ({ ...g, mats: PLACEABLE_MATERIALS.filter(m => m.group === g.key) }));
/** Materials in dock order; 1-9 pick the first nine. */
export const HOTKEY_MATERIALS = PARTS.flatMap(g => g.mats).slice(0, 9);

/** The panels around the build view. */
export class EditorUI {
    constructor(game, root) {
        this.game = game;
        this.ed = game.editor;
        this.root = root;
        root.append(this.buildTop(), this.buildLeft(), this.buildRight(), this.buildBottom());
        this.toastNode = el('div', { class: 'panel toast', role: 'status', hidden: true });
        root.append(this.toastNode);
        this.ed.onToast = (t, bad) => this.toast(t, bad);
        this.ed.onChange = what => this.refresh(what);
        for (const w of ['state', 'history', 'name', 'analysis']) this.refresh(w);
    }

    refresh(what) {
        const ed = this.ed;
        if (what === 'state') {
            for (const [id, b] of this.toolBtns) b.setAttribute('aria-pressed', ed.tool === id);
            for (const [id, b] of this.matBtns) b.setAttribute('aria-pressed', ed.tool !== 'eraser' && ed.material === id);
            for (const [n, b] of this.sizeBtns) { b.setAttribute('aria-pressed', ed.size === n); b.disabled = ed.tool === 'fill'; }
            const m = MATERIALS[ed.material];
            setText(this.starName, m.group === 'stars' ? m.name.replace(' Star', '') : '');
            this.mirrorBtn.setAttribute('aria-pressed', ed.mirror);
            this.overlayBtn.setAttribute('aria-pressed', ed.showOverlay);
        } else if (what === 'history') {
            this.undoBtn.disabled = !ed.history.undoStack.length;
            this.redoBtn.disabled = !ed.history.redoStack.length;
        } else if (what === 'name') {
            this.nameInput.value = ed.name;
        } else if (what === 'analysis') this.showAnalysis();
    }

    // --- top bar ---------------------------------------------------------------
    buildTop() {
        const ed = this.ed;
        const btn = (ic, label, fn, tip) => el('button', { class: 'btn', onclick: fn, tip: { side: 'bottom', ...tip } },
            icon(ic), label && el('span', {}, label));
        this.nameInput = el('input', {
            class: 'name', type: 'text', maxlength: 24, spellcheck: 'false', 'aria-label': 'Design name',
            tip: { title: 'Design name', desc: 'Click to rename.', side: 'bottom' },
            onchange: e => ed.setName(e.target.value),
            onkeydown: e => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') e.target.value = ed.name; e.target.blur(); } e.stopPropagation(); },
        });
        this.designsBtn = btn('designs', 'Designs', () => this.toggleDesigns(), { title: 'Designs', desc: 'Ready-made fireworks to fly and take apart.' });
        this.designsBtn.setAttribute('aria-expanded', 'false');
        this.undoBtn = btn('undo', '', () => ed.undo(), { title: 'Undo', key: CTRL + 'Z' });
        this.redoBtn = btn('redo', '', () => ed.redo(), { title: 'Redo', key: CTRL + 'Y' });
        return el('header', { class: 'topbar dock dock-top' },
            el('h1', { class: 'logo' }, 'Firework', el('i', {}, 'Engineer')),
            this.nameInput,
            el('span', { class: 'grow' }),
            el('div', { class: 'group' }, this.undoBtn, this.redoBtn),
            el('div', { class: 'group' },
                this.designsBtn,
                btn('save', 'Save', () => ed.save(), { title: 'Save', key: CTRL + 'S', desc: 'Download this design as a file.' }),
                btn('load', 'Load', () => ed.load(), { title: 'Load', desc: 'Open a saved design file.' }),
                btn('clear', 'Clear', () => ed.clear(), { title: 'Clear', desc: 'Empty the bench. Undo brings it back.' })));
    }

    // --- tools and parts ---------------------------------------------------------
    buildLeft() {
        const ed = this.ed;
        this.toolBtns = new Map();
        this.sizeBtns = new Map();
        this.matBtns = new Map();
        const tools = el('div', { class: 'tools' });
        for (const [id, name, key, desc] of TOOLS) {
            const b = el('button', { class: 'btn sq', onclick: () => ed.setTool(id), 'aria-label': name, tip: { title: name, key, desc, side: 'right' } }, icon(id));
            this.toolBtns.set(id, b);
            tools.append(b);
        }
        const sizes = el('div', { class: 'seg sizes', role: 'group', 'aria-label': 'Brush size' });
        for (const n of SIZES) {
            const b = el('button', { class: 'btn', onclick: () => ed.setSize(n), tip: { title: `Size ${n}`, key: '[  ]', desc: 'Brush width, or wall thickness for shapes.', side: 'right' } }, String(n));
            this.sizeBtns.set(n, b);
            sizes.append(b);
        }
        this.mirrorBtn = el('button', { class: 'btn wide', onclick: () => ed.toggleMirror(), tip: { title: 'Mirror', key: 'M', desc: 'Draw both sides at once. Shapes across the line come out centred.', side: 'right' } },
            icon('mirror'), el('span', {}, 'Mirror'));
        const dock = el('nav', { class: 'panel dock dock-left', 'aria-label': 'Tools and parts', 'data-tip-anchor': true }, tools, sizes, this.mirrorBtn);
        for (const g of PARTS) {
            const stars = g.key === 'stars';
            const list = el('div', { class: stars ? 'chips' : 'parts' });
            for (const m of g.mats) {
                const hot = HOTKEY_MATERIALS.indexOf(m);
                const b = el('button', {
                    class: stars ? 'chip' : 'part', 'aria-label': m.name, onclick: () => ed.setMaterial(m.id),
                    tip: { title: m.name, key: hot >= 0 ? String(hot + 1) : '', desc: m.desc, side: 'right' },
                }, swatch(m), stars ? null : el('span', {}, m.name));
                this.matBtns.set(m.id, b);
                list.append(b);
            }
            const head = el('h2', {}, g.name);
            if (stars) head.append(this.starName = el('span', { class: 'picked' }));
            dock.append(head, list);
        }
        return dock;
    }

    // --- blueprint -----------------------------------------------------------------
    buildRight() {
        this.overlayBtn = el('button', {
            class: 'btn mini', onclick: () => { this.ed.toggleOverlay(); this.game.savePrefs(); }, 'aria-label': 'Overlay',
            tip: { title: 'Overlay', key: 'O', desc: 'Show chambers, nozzles and balance points on the design.', side: 'left' },
        }, icon('overlay'));
        const stat = (name, tip) => {
            const v = el('dd', {}, '-');
            this.stats.append(el('div', { class: 'stat', tip: { title: name, side: 'left', ...tip } }, el('dt', {}, name), v));
            return v;
        };
        this.stats = el('dl', { class: 'stats' });
        this.mass = stat('Mass', { desc: 'Everything you drew, by weight. Clay is heavy, filler is not.' });
        this.twr = stat('Thrust', { title: 'Thrust to weight', desc: 'Peak push compared to weight. Below 1 it stays on the pad.' });
        this.gauge = el('div', { class: 'gauge', 'aria-hidden': 'true' }, el('b'));
        this.stable = el('dd', {}, '-');
        this.stats.append(el('div', { class: 'stat tall', tip: { title: 'Stability', side: 'left', desc: 'Steady when the centre of mass sits ahead of the drag centre. Fins move drag back, nose weight moves mass forward.' } },
            el('dt', {}, 'Balance'), this.stable, this.gauge));
        this.chamberList = el('ul', { class: 'chambers' });
        this.hints = el('ul', { class: 'hints' });
        return el('aside', { class: 'panel dock dock-right', 'aria-label': 'Blueprint', 'data-tip-anchor': true },
            el('h2', { class: 'head' }, 'Blueprint', this.overlayBtn),
            this.stats, this.chamberHead = el('h2', {}, 'Chambers'), this.chamberList, this.hints);
    }

    showAnalysis() {
        const { analysis: an, chambers } = this.ed;
        const bodies = an?.bodies ?? [];
        const main = bodies.reduce((a, b) => (!a || b.mass > a.mass ? b : a), null);
        setText(this.mass, main ? String(Math.round(bodies.reduce((m, b) => m + b.mass, 0))) : '-');
        const twr = main?.twr ?? 0;
        setText(this.twr, !main ? '-' : twr > 0 ? twr.toFixed(1) + 'x' : 'none');
        this.twr.className = main && twr < 1 ? 'low' : '';
        const s = main?.stability;
        const has = main && Number.isFinite(s);
        setText(this.stable, !has ? '-' : s < -0.4 ? 'Tippy' : s < 0 ? 'Twitchy' : s < 1.2 ? 'Steady' : 'Very steady');
        this.gauge.classList.toggle('off', !has);
        // -1 .. +2 body widths across 12 segments
        const seg = has ? Math.max(0, Math.min(11, Math.floor((s + 1) * 4))) : 0;
        this.gauge.firstChild.style.left = seg * 16 + 'px';

        setText(this.chamberHead, bodies.length > 1 ? `Chambers in ${bodies.length} bodies` : 'Chambers');
        this.chamberList.replaceChildren(...chambers.map(c => this.chamberRow(c)));
        if (!chambers.length) this.chamberList.append(el('li', { class: 'empty' }, main ? 'None. Close off some walls.' : 'Draw something, or open Designs.'));
        this.hints.replaceChildren(...(main ? an.warnings : []).slice(0, 3).map(w => el('li', {}, icon('warn'), el('span', {}, w.text))));
    }

    chamberRow({ chamber: c, label }) {
        const live = c.grainMass > 0 || c.starCount > 0;
        const throat = (c.openings || []).reduce((a, o) => a + o.throat, 0);
        const what = c.sealed ? (live ? 'Sealed, bursts' : 'Sealed, empty')
            : `${c.grainMass > 0 ? 'Nozzle' : 'Opening'} ${Math.round(throat)} wide`;
        const bars = Math.max(1, Math.round(c.strength * 10));
        const bar = el('span', { class: 'bar', title: '' });
        for (let i = 0; i < 10; i++) bar.append(el('i', { class: i < bars ? 'on' : '' }));
        bar.removeAttribute('title');
        const row = el('li', {
            tabindex: 0, class: c.sealed ? 'sealed' : 'open',
            tip: { title: `Chamber ${label}`, side: 'bottom', desc: `Walls ${c.wall} thick at the weakest spot. The bar is how much pressure it holds.` },
        }, el('b', { class: 'tag' }, label || '\u00b7'), el('span', { class: 'what' }, what), bar,
            c.starCount ? el('span', { class: 'count' }, `${c.starCount} star${c.starCount > 1 ? 's' : ''}`) : null);
        const on = () => this.ed.setHover(c), off = () => this.ed.setHover(null);
        row.addEventListener('pointerenter', on);
        row.addEventListener('pointerleave', off);
        row.addEventListener('focus', on);
        row.addEventListener('blur', off);
        return row;
    }

    // --- launch ----------------------------------------------------------------------
    buildBottom() {
        const game = this.game;
        const zoom = el('div', { class: 'seg' },
            el('button', { class: 'btn', onclick: () => game.zoom(1 / 1.3), tip: { title: 'Zoom out', key: '-', side: 'top' } }, icon('minus')),
            el('button', { class: 'btn', onclick: () => game.fitView(), tip: { title: 'Fit view', key: '0', desc: 'Middle-drag or Alt-drag to pan.', side: 'top' } }, icon('fit')),
            el('button', { class: 'btn', onclick: () => game.zoom(1.3), tip: { title: 'Zoom in', key: '+', side: 'top' } }, icon('plus')));
        this.windBtns = WINDS.map(w => el('button', { class: 'btn', onclick: () => this.setWind(w.id), 'aria-label': w.name, tip: { title: w.name, desc: w.desc, side: 'top' } }, icon(w.id)));
        this.windName = el('span', { class: 'wind-name' });
        this.launchBtn = el('button', { class: 'launch', onclick: () => game.startLaunch(), tip: { title: 'Launch', key: 'Space', desc: 'Lights the lowest fuse tip.', side: 'top' } }, el('span', {}, 'Launch'));
        return el('footer', { class: 'dock dock-bottom' },
            el('div', { class: 'side left' }, el('div', { class: 'panel strip' }, zoom)),
            this.launchBtn,
            el('div', { class: 'side right' }, el('div', { class: 'panel strip' },
                el('div', { class: 'seg', role: 'group', 'aria-label': 'Wind' }, ...this.windBtns), this.windName)));
    }

    setWind(id) {
        const i = Math.max(0, WINDS.findIndex(w => w.id === id));
        this.wind = WINDS[i];
        this.windBtns.forEach((b, k) => b.setAttribute('aria-pressed', k === i));
        setText(this.windName, this.wind.name);
        this.game.savePrefs();
    }

    // --- designs panel -----------------------------------------------------------------
    get designsOpen() { return !!this.designs && !this.designs.hidden; }

    toggleDesigns(open = !this.designsOpen) {
        if (open && !this.designs) this.root.append(this.designs = this.buildDesigns());
        if (!this.designs) return;
        this.designs.hidden = !open;
        this.designsBtn.setAttribute('aria-expanded', open);
        this.designsBtn.setAttribute('aria-pressed', open);
        if (open) {
            this._outside = e => { if (!this.designs.contains(e.target) && !this.designsBtn.contains(e.target)) this.toggleDesigns(false); };
            addEventListener('pointerdown', this._outside, true);
        } else removeEventListener('pointerdown', this._outside, true);
    }

    buildDesigns() {
        const list = el('div', { class: 'cards' });
        for (const p of PREBUILTS) {
            list.append(el('button', { class: 'card', onclick: () => { this.toggleDesigns(false); this.ed.loadPrebuilt(p); } },
                el('span', { class: 'thumb' }, thumbnail(p, 96)),
                el('span', { class: 'info' }, el('b', {}, p.name), p.desc ? el('small', {}, p.desc) : null)));
        }
        return el('section', { class: 'panel designs', role: 'dialog', 'aria-label': 'Designs' },
            el('h2', { class: 'head' }, 'Designs',
                el('button', { class: 'btn mini', 'aria-label': 'Close', onclick: () => this.toggleDesigns(false) }, icon('close'))),
            list);
    }

    toast(text, bad = false) {
        const n = this.toastNode;
        n.textContent = text;
        n.hidden = false;
        n.classList.toggle('bad', bad);
        clearTimeout(this._toastTimer);
        this._toastTimer = setTimeout(() => { n.hidden = true; }, 2600);
    }
}

/** Draw a prebuilt's cells, whole-number scaled so its pixels stay square. */
function thumbnail(p, box) {
    const grid = new Grid(BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT);
    const c = document.createElement('canvas');
    try { p.fn(grid); } catch (err) { console.error(`Prebuilt ${p.name} failed:`, err); }
    const b = grid.bounds();
    if (!b) return c;
    const w = b.maxX - b.minX + 1, h = b.maxY - b.minY + 1;
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const m = grid.getMaterial(b.minX + x, b.minY + y);
        if (m === MAT.EMPTY) continue;
        g.fillStyle = MATERIALS[m].toolColor;
        g.fillRect(x, y, 1, 1);
    }
    const fit = box / Math.max(w, h);
    const s = fit >= 1 ? Math.floor(fit) : fit;
    c.style.width = Math.round(w * s) + 'px';
    c.style.height = Math.round(h * s) + 'px';
    return c;
}

