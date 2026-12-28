import { BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT, PHASE_DESIGN, PHASE_LAUNCH, TICKS_PER_SECOND } from './constants.js';
import { Grid } from './grid.js';
import { Camera } from './camera.js';
import { Renderer } from './render/renderer.js';
import { World } from './physics/world.js';
import { analyzeDesign } from './physics/analysis.js';
import { PREBUILTS } from './prebuilts.js';
import { Overlay } from './ui/overlay.js';
import { Editor } from './ui/editor.js';
import { EditorUI, TOOL_KEYS, HOTKEY_MATERIALS } from './ui/panels.js';
import { FlightHUD, WARPS } from './ui/hud.js';
import { Tooltip } from './ui/dom.js';
import { CROSSHAIR } from './ui/icons.js';

const TICK_MS = 1000 / TICKS_PER_SECOND;
const MAX_TICKS_PER_FRAME = 8;
const REPORT_DELAY = 2.5 * TICKS_PER_SECOND;   // ticks after the last burst
const EMPTY_VIEW = { minX: 85, maxX: 164, minY: 90, maxY: 169 };   // a roomy patch in the middle of the bench
const PREFS_KEY = 'FireworkEngineer.prefs.v1';
const LAST_FLIGHT_KEY = 'FireworkEngineer.lastFlight.v1';

class Game {
    constructor() {
        this.canvas = document.getElementById('gameCanvas');
        this.root = document.getElementById('ui');
        this.phase = PHASE_DESIGN;
        this.buildGrid = new Grid(BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT);
        this.world = null;
        this.warp = 1;
        this.accum = 0;
        this.flight = null;
        this.renderer = new Renderer(this.canvas);
        this.camera = new Camera();
        this.overlay = new Overlay(document.getElementById('overlay'), this.camera);
        this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

        const prefs = readJSON(PREFS_KEY) || {};
        this.lastFlight = readJSON(LAST_FLIGHT_KEY);
        this.editor = new Editor(this, analyzeDesign);
        this.editor.showOverlay = !!prefs.overlay;
        if (!this.editor.restoreAutosave()) {
            const first = PREBUILTS.find(p => p.name === 'Star Burst') || PREBUILTS[0];
            first.fn(this.buildGrid);
            this.editor.name = first.name;
        }
        this.ui = new EditorUI(this, this.root);
        this.ui.setWind(prefs.wind || 'calm');
        this.hud = new FlightHUD(this, this.root);
        this.tooltip = new Tooltip(this.root);
        this.canvas.style.setProperty('--cross', CROSSHAIR);

        this.resize();
        addEventListener('resize', () => this.resize());
        addEventListener('keydown', e => this.key(e));
        // Mouse clicks should not leave a button focused, or Space would press it again.
        this.root.addEventListener('click', e => { if (e.detail) e.target.closest('button')?.blur(); });
        this.fitView();
        this.editor.runAnalysis();
        document.fonts?.load('16px "FE Pixel"').then(() => { this.overlay.dirty = true; this.hud.ladderKey = ''; });

        this.lastTime = performance.now();
        this.frame = this.frame.bind(this);
        requestAnimationFrame(this.frame);
    }

    resize() {
        const w = innerWidth, h = innerHeight, dpr = Math.max(1, devicePixelRatio || 1);
        this.camera.setCanvas(w, h);
        this.renderer.resize(w, h, dpr);
        this.overlay.resize(w, h, dpr);
        this.hud?.resize(w, h, dpr);
    }

    fitView() {
        this.camera.frameDesign(this.buildGrid.bounds() ?? EMPTY_VIEW);
        // Leave room for the top bar and the launch button.
        this.camera.zoomAt(innerWidth / 2, innerHeight / 2 - 20, 0.86);
    }

    zoom(f) { this.camera.zoomAt(innerWidth / 2, innerHeight / 2, f); }

    savePrefs() {
        writeJSON(PREFS_KEY, { wind: this.ui.wind?.id, overlay: this.editor.showOverlay });
    }

    // --- phases ------------------------------------------------------------------
    /** opts.seed and opts.wind pin a flight down for tests. */
    startLaunch(opts = {}) {
        if (this.phase !== PHASE_DESIGN) return false;
        this.editor.cancel();
        const wind = opts.wind ?? this.ui.wind.value * (Math.random() < 0.5 ? -1 : 1);
        const seed = opts.seed ?? 1 + Math.floor(Math.random() * 0x7ffffffe);
        const world = World.fromDesign(this.buildGrid, { seed, wind });
        if (!world) {
            this.ui.toast('Nothing on the bench yet. Draw something first.');
            return false;
        }
        this.editor.flushAutosave();
        this.world = world;
        this.phase = PHASE_LAUNCH;
        this.accum = 0;
        this.flight = { lastBurst: null, crashed: false, reported: false };
        this.ui.toggleDesigns(false);
        this.setWarp(1);
        this.camera.startFlight(world);
        this.overlay.clear();
        this.setInert(true);
        this.hud.show(this.lastFlight, wind);
        this.lastTime = performance.now();
        return true;
    }

    resetToDesign() {
        if (this.phase !== PHASE_LAUNCH) return;
        const peak = this.world.stats.peakAltitude;
        if (this.world.stats.liftoffTick != null) {
            this.lastFlight = { peak };
            writeJSON(LAST_FLIGHT_KEY, this.lastFlight);
        }
        this.phase = PHASE_DESIGN;
        this.world = null;
        this.hud.hide();
        this.setInert(false);
        this.fitView();
        this.overlay.dirty = true;
    }

    relaunch() {
        this.resetToDesign();
        this.startLaunch();
    }

    setInert(flying) {
        document.body.classList.toggle('flying', flying);
        for (const d of this.root.querySelectorAll('.dock')) d.inert = flying;
        this.tooltip.show(null);
    }

    setWarp(w) {
        if (w === 0 && this.warp !== 0) this.warpBeforePause = this.warp;
        this.warp = w;
        this.hud.setWarp(w);
    }

    // --- loop --------------------------------------------------------------------
    frame(now) {
        requestAnimationFrame(this.frame);
        const dt = Math.min(250, now - this.lastTime);
        this.lastTime = now;
        if (document.hidden) return;
        this.countFps(now);
        if (this.phase === PHASE_DESIGN) {
            this.renderer.renderDesign({ grid: this.buildGrid, camera: this.camera, time: now, gridVersion: this.editor.gridVersion });
            this.overlay.draw(this.editor);
        } else this.flightFrame(now, dt);
    }

    flightFrame(now, dt) {
        const { world, flight } = this;
        this.accum += dt * this.warp / TICK_MS;
        const ticks = Math.min(MAX_TICKS_PER_FRAME, Math.floor(this.accum));
        this.accum = Math.min(1, this.accum - ticks);   // drop time we cannot catch up on
        for (let i = 0; i < ticks; i++) world.tick();
        for (const ev of world.events) {
            this.renderer.onEvent(ev);
            // Falling scraps and spent pods are not news.
            const dull = ev.scrap || (flight.lastBurst != null && (ev.type === 'apogee' || ev.type === 'crash'));
            if (!dull) this.hud.event(ev);
            if (ev.type === 'burst') {
                if (!ev.staging) flight.lastBurst = world.time;
                if (!this.reducedMotion.matches) this.camera.shake((ev.staging ? 0.1 : 0.25) + 0.6 * ev.strength);
            } else if (ev.type === 'crash' && !dull) flight.crashed = true;
        }
        world.events.length = 0;

        const alpha = this.warp === 0 ? 1 : Math.min(1, this.accum);

        this.camera.updateFlight(world, dt / 1000, alpha);
        this.renderer.renderFlight({ world, camera: this.camera, alpha, time: now, dtTicks: ticks });
        this.hud.update(now, world);

        if (world.done || (flight.lastBurst != null && world.time - flight.lastBurst > REPORT_DELAY)) {
            if (!flight.reported || ticks) {
                flight.reported = true;
                this.hud.showReport(world.stats, { prev: this.lastFlight, crashed: flight.crashed });
            }
        }
    }

    countFps(now) {
        this.frames = (this.frames || 0) + 1;
        if (now - (this.fpsStart || 0) < 500) return;
        if (!this.hud.fps.hidden && this.fpsStart) this.hud.fps.textContent = `${Math.round(this.frames * 1000 / (now - this.fpsStart))} fps`;
        this.fpsStart = now;
        this.frames = 0;
    }

    // --- keyboard ------------------------------------------------------------------
    key(e) {
        const tag = e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        const k = e.key.toLowerCase(), ed = this.editor, design = this.phase === PHASE_DESIGN;
        // Let a keyboard-focused control answer to Space and Enter itself.
        if ((k === ' ' || k === 'enter') && tag === 'BUTTON' && e.target.matches(':focus-visible')) return;
        if (k === 'f3') { e.preventDefault(); this.hud.fps.hidden = !this.hud.fps.hidden; return; }
        if (e.ctrlKey || e.metaKey) {
            if (!design) return;
            const act = { z: () => (e.shiftKey ? ed.redo() : ed.undo()), y: () => ed.redo(), s: () => ed.save() }[k];
            if (act) { e.preventDefault(); act(); }
            return;
        }
        if (e.altKey) return;
        const act = design ? this.designKey(k, e) : this.flightKey(k);
        if (act) { e.preventDefault(); if (!e.repeat || k === '[' || k === ']' || k === '+' || k === '=' || k === '-') act(); }
    }

    designKey(k, e) {
        const ed = this.editor;
        if (TOOL_KEYS[k]) return () => ed.setTool(TOOL_KEYS[k]);
        if (/^Digit[1-9]$/.test(e.code) && !e.shiftKey) {
            const m = HOTKEY_MATERIALS[e.code[5] - 1];
            return m && (() => ed.setMaterial(m.id));
        }
        return {
            ' ': () => this.startLaunch(), l: () => this.startLaunch(),
            m: () => ed.toggleMirror(),
            o: () => { ed.toggleOverlay(); this.savePrefs(); },
            '[': () => ed.stepSize(-1), ']': () => ed.stepSize(1),
            '+': () => this.zoom(1.25), '=': () => this.zoom(1.25), '-': () => this.zoom(0.8), 0: () => this.fitView(),
            escape: () => { if (this.ui.designsOpen) this.ui.toggleDesigns(false); else ed.cancel(); },
        }[k];
    }

    flightKey(k) {
        const step = d => () => this.setWarp(WARPS[Math.max(0, Math.min(WARPS.length - 1, WARPS.indexOf(this.warp) + d))]);
        return {
            r: () => this.resetToDesign(), ' ': () => this.resetToDesign(), escape: () => this.resetToDesign(),
            l: () => this.relaunch(),
            p: () => this.setWarp(this.warp === 0 ? this.warpBeforePause || 1 : 0),
            ',': step(-1), '.': step(1),
        }[k];
    }
}

function readJSON(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: nothing to keep */ }
}

try {
    window.__game = new Game();
} catch (err) {
    console.error(err);
    const box = document.getElementById('fatal');
    box.querySelector('p').textContent = /webgl/i.test(err.message)
        ? 'This game draws with WebGL2, and this browser has it turned off or does not support it. Try a current version of Chrome, Edge, Firefox or Safari, and check that hardware acceleration is on.'
        : 'Something broke while starting up: ' + err.message;
    box.hidden = false;
}
