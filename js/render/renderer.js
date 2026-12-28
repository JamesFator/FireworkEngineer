import { MAT_COUNT, PK } from '../constants.js';
import { MATERIALS } from '../materials.js';
import { Program, Target, makeTexture, supportsHdr } from './gl.js';
import * as S from './shaders.js';
import { ParticleLayer } from './particleLayer.js';
import { buildPad } from './pad.js';

const SCENE_ROWS = 300;       // the flight picture is about this many pixels tall
const MIN_ROCKET_PX = 6;      // a rocket never shrinks below this many scene pixels
const MAX_PLUMES = 64;
const BURST_LIGHTS = 4;
const TAU = Math.PI * 2;

export class Renderer {
    constructor(canvas) {
        this.canvas = canvas;
        const gl = this.gl = canvas.getContext('webgl2', {
            alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance',
        });
        if (!gl) throw new Error('This game needs WebGL 2, which this browser or graphics driver does not offer.');
        this.lost = false;
        canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
        canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this._init(); });
        this.devW = canvas.width || 1; this.devH = canvas.height || 1; this.dpr = 1;
        this.bursts = [];
        this.flash = 0;
        this.sinceFlash = 1e9;
        this.L = new Float32Array(S.MAX_LIGHTS * 4);
        this.Lc = new Float32Array(S.MAX_LIGHTS * 3);
        this.plumes = new Float32Array(MAX_PLUMES * 8);
        this._init();
    }

    _init() {
        const gl = this.gl;
        this.hdr = supportsHdr(gl);
        this.lightScale = this.hdr ? 1 : 0.25;      // 8-bit fallback keeps headroom by storing light dimmed
        const full = (name, fs) => new Program(gl, name, S.FULL_VS, fs);
        this.pBack = full('backdrop', S.BACKDROP_FS);
        this.pDown = full('down', S.DOWN_FS);
        this.pUp = full('up', S.UP_FS);
        this.pComp = full('composite', S.COMPOSITE_FS);
        this.pBlit = full('blit', S.BLIT_FS);
        this.pDesign = full('design', S.DESIGN_FS);
        this.pBody = new Program(gl, 'body', S.BODY_VS, S.BODY_FS);
        this.pPlume = new Program(gl, 'plume', S.PLUME_VS, S.PLUME_FS);
        this.pRect = new Program(gl, 'rect', S.RECT_VS, S.RECT_FS);
        this.particles = new ParticleLayer(gl);
        this.emptyVao = gl.createVertexArray();

        const lut = new Uint8Array(MAT_COUNT * 4);
        for (const m of Object.values(MATERIALS)) {
            const c = parseInt((m.color ?? '#000000').slice(1), 16);
            lut.set([c >> 16, (c >> 8) & 255, c & 255, 255], m.id * 4);
        }
        this.lut = makeTexture(gl, MAT_COUNT, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, lut);

        this.plumeBuf = gl.createBuffer();
        this.plumeVao = this._instanced(this.plumeBuf, 32, [[0, 4, gl.FLOAT, false, 0], [1, 4, gl.FLOAT, false, 16]]);
        gl.bufferData(gl.ARRAY_BUFFER, this.plumes.byteLength, gl.DYNAMIC_DRAW);
        this.rectBuf = gl.createBuffer();
        this.rectVao = this._instanced(this.rectBuf, 32, [[0, 4, gl.FLOAT, false, 0], [1, 4, gl.FLOAT, false, 16]]);
        this.rectCap = 0;

        this.bodyTex = new Map();
        this.world = null;
        this.gridTex = null; this.gridSeen = null;
        this.targets = null;
        this._buildTargets();
    }

    _instanced(buf, stride, attrs) {
        const gl = this.gl, vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        for (const [loc, n, type, norm, off] of attrs) {
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, n, type, norm, stride, off);
            gl.vertexAttribDivisor(loc, 1);
        }
        gl.bindVertexArray(null);
        return vao;
    }

    resize(cssW, cssH, dpr = 1) {
        const w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
        this.dpr = dpr;
        if (w === this.devW && h === this.devH && this.canvas.width === w && this.canvas.height === h && this.targets) return;
        this.devW = this.canvas.width = w;
        this.devH = this.canvas.height = h;
        if (!this.lost) this._buildTargets();
    }

    _buildTargets() {
        const gl = this.gl;
        if (this.targets) for (const t of [this.targets.scene, this.targets.light, this.targets.out, ...this.targets.bloom]) t.dispose();
        // A whole number of device pixels per scene pixel keeps every pixel the same size.
        this.scale = Math.max(2, Math.round(this.devH / SCENE_ROWS));
        const W = this.W = Math.ceil(this.devW / this.scale), H = this.H = Math.ceil(this.devH / this.scale);
        const bloom = [];
        for (let k = 1; k <= 3; k++) bloom.push(new Target(gl, Math.max(1, W >> k), Math.max(1, H >> k), this.hdr, gl.LINEAR));
        this.targets = {
            scene: new Target(gl, W, H, this.hdr),
            light: new Target(gl, W, H, this.hdr, gl.LINEAR),
            out: new Target(gl, W, H, false),
            bloom,
        };
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    _fullscreen() {
        this.gl.bindVertexArray(this.emptyVao);
        this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
    }

    // ------------------------------------------------------------------ editor

    renderDesign({ grid, camera, time = 0, gridVersion }) {
        if (this.lost) return;
        const gl = this.gl;
        gl.disable(gl.BLEND);
        if (!this.gridTex || this.gridSeen !== grid || this.gridW !== grid.width || this.gridH !== grid.height) {
            if (this.gridTex) gl.deleteTexture(this.gridTex);
            this.gridTex = makeTexture(gl, grid.width, grid.height, gl.R8UI, gl.RED_INTEGER, gl.UNSIGNED_BYTE, grid.materialId);
            this.gridW = grid.width; this.gridH = grid.height;
        } else if (gridVersion !== this.gridVersion || gridVersion === undefined) {
            this._upload(this.gridTex, grid.width, grid.height, grid.materialId);
        }
        this.gridSeen = grid; this.gridVersion = gridVersion;

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.devW, this.devH);
        this.pDesign.use().tex('uGrid', 0, this.gridTex).tex('uLut', 1, this.lut)
            .v2('uDev', this.devW, this.devH).v2('uCam', camera.x, camera.y).v2('uDim', grid.width, grid.height)
            .f('uPpc', this.devH / camera.viewH).f('uTime', (time / 1000) % 3600).f('uDpr', Math.max(1, Math.round(this.dpr)));
        this._fullscreen();
    }

    _upload(tex, w, h, data) {
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED_INTEGER, gl.UNSIGNED_BYTE, data);
    }

    // ------------------------------------------------------------------ flight

    onEvent(ev) {
        if (ev.type !== 'burst') return;
        const strength = Math.min(1, Math.max(0.15, ev.strength ?? 0.6));
        let r = 0, g = 0, b = 0;
        const cols = ev.colors?.length ? ev.colors : [[255, 200, 130]];
        for (const c of cols) { r += c[0]; g += c[1]; b += c[2]; }
        const m = Math.max(r, g, b, 1);
        if (this.bursts.length >= BURST_LIGHTS) this.bursts.shift();
        this.bursts.push({
            x: ev.x, y: ev.y, age: 0, strength, radius: ev.radius || 60, r: r / m, g: g / m, b: b / m,
            // At most about three white flashes a second, whatever the player launches.
            white: this.sinceFlash > 20 ? 1 : 0.25,
        });
        if (this.sinceFlash > 20) { this.flash = 0.35 + 0.65 * strength; this.sinceFlash = 0; }
    }

    _setLight(i, x, y, radius, intensity, r, g, b) {
        this.L[i * 4] = x; this.L[i * 4 + 1] = y; this.L[i * 4 + 2] = Math.max(radius, 1); this.L[i * 4 + 3] = intensity;
        this.Lc[i * 3] = r; this.Lc[i * 3 + 1] = g; this.Lc[i * 3 + 2] = b;
    }

    _gatherLights(world, v, dtTicks, t) {
        this.L.fill(0);
        const upp = v.upp;
        // 0: the glowing stars themselves, from a sample
        const ps = world.particles, n = ps ? ps.count : 0;
        let stars = 0, trails = 0, r = 0, g = 0, b = 0, x = 0, y = 0, xx = 0, wsum = 0, k = 0;
        this.hasSmoke = this.hasDebris = false;
        for (let i = 0; i < n; i++) {
            const kind = ps.kind[i];
            if (kind === PK.TRAIL) trails++;
            else if (kind === PK.SMOKE) this.hasSmoke = true;
            else if (kind === PK.DEBRIS) this.hasDebris = true;
            else if (kind === PK.STAR && (stars++ & 3) === 0) {
                const w = ps.life[i] / (ps.maxLife[i] || 1);
                r += ps.r[i] * w; g += ps.g[i] * w; b += ps.b[i] * w;
                x += ps.x[i] * w; y += ps.y[i] * w; xx += ps.x[i] * ps.x[i] * w;
                wsum += w; k++;
            }
        }
        this.trailGain = Math.max(0.42, Math.min(1.6, Math.sqrt(7000 / (trails + 1))));
        if (wsum > 0) {
            x /= wsum; y /= wsum;
            const spread = Math.sqrt(Math.max(0, xx / wsum - x * x));
            const m = Math.max(r, g, b, 1), power = (wsum / k) * (1 - Math.exp(-stars / 140));
            this._setLight(0, v.ox + x / upp, v.oy + y / upp, 46 + (spread * 1.5) / upp, 1.15 * power, r / m, g / m, b / m);
        }
        // 1: exhaust
        const flick = 0.86 + 0.14 * Math.sin(t * 71) * Math.sin(t * 43 + 1);
        let pw = 0, ex = 0, ey = 0;
        for (const b of world.bodies) for (const q of b.thrusts ?? []) {
            pw += q.power; ex += (q.x + q.dx * 6) * q.power; ey += (q.y + q.dy * 6) * q.power;
        }
        if (pw > 0) this._setLight(1, v.ox + ex / pw / upp, v.oy + ey / pw / upp,
            16 + 26 / upp, Math.min(1.9, 0.6 + 1.1 * pw) * flick, 1, 0.58, 0.24);
        // 2..5: bursts, white for a moment and then their own colour for about a second
        let i = 2;
        for (const q of this.bursts) {
            q.age += dtTicks;
            const white = q.white * Math.exp(-q.age / 4);
            const it = (0.6 + 1.5 * q.strength) * Math.exp(-q.age / 24) + white * 1.1 * q.strength;
            const mix = Math.min(0.9, white);
            this._setLight(i++, v.ox + q.x / upp, v.oy + q.y / upp, 60 + Math.min(130, (q.radius * 1.2) / upp), it,
                q.r + (1 - q.r) * mix, q.g + (1 - q.g) * mix, q.b + (1 - q.b) * mix);
        }
        this.bursts = this.bursts.filter(q => q.age < 130);
        this.sinceFlash += dtTicks;
        this.flash *= Math.exp(-dtTicks / 5);
    }

    _bodyEntry(b) {
        let e = this.bodyTex.get(b.id);
        const gl = this.gl;
        if (e && (e.w !== b.w || e.h !== b.h)) { this._freeBody(e); e = null; }
        if (!e) {
            const mk = data => makeTexture(gl, b.w, b.h, gl.R8UI, gl.RED_INTEGER, gl.UNSIGNED_BYTE, data);
            this.bodyTex.set(b.id, e = { w: b.w, h: b.h, version: b.version, mat: mk(b.mat), glow: mk(b.glow) });
        } else if (e.version !== b.version) {
            this._upload(e.mat, b.w, b.h, b.mat);
            this._upload(e.glow, b.w, b.h, b.glow);
            e.version = b.version;
        }
        e.frame = this.frame;
        return e;
    }
    _freeBody(e) { this.gl.deleteTexture(e.mat); this.gl.deleteTexture(e.glow); }

    _drawBodies(list, v, emit) {
        const gl = this.gl, p = this.pBody.use();
        p.v2('uRes', this.W, this.H).f('uTime', v.t).f('uEmit', emit ? 1 : 0).tex('uLut', 2, this.lut)
            .v4v('uL', this.L).v3v('uLc', this.Lc);
        gl.bindVertexArray(this.emptyVao);
        for (const d of list) {
            p.tex('uMat', 0, d.e.mat).tex('uGlow', 1, d.e.glow)
                .v2('uOrigin', d.x, d.y).v2('uSize', d.b.w, d.b.h).v2('uCom', d.cx, d.cy)
                .v2('uRot', d.c, d.s).f('uPpc', d.ppc);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
    }

    // Interpolated poses in scene pixels, plus the plumes, which ride on them.
    _placeBodies(world, v, alpha) {
        const out = [];
        let np = 0;
        const P = this.plumes;
        // Thrust points are recorded before the body moves in a tick, so they are relative to px,py.
        for (const b of world.bodies) {
            const lerp = (p, q) => (p === undefined ? q : p + (q - p) * alpha);
            let da = b.angle - (b.pangle ?? b.angle);
            da -= Math.round(da / TAU) * TAU;
            const angle = b.angle - da * (1 - alpha);
            const wx = lerp(b.px, b.x), wy = lerp(b.py, b.y);
            const cx = lerp(b.pcomX, b.comX), cy = lerp(b.pcomY, b.comY);
            if (!Number.isFinite(wx + wy + angle)) continue;
            const big = Math.max(b.w, b.h), thrusts = b.thrusts ?? [];
            let ppc = 1 / v.upp;
            if ((b === world.leadBody || thrusts.length || big > 14) && big * ppc < MIN_ROCKET_PX) ppc = MIN_ROCKET_PX / big;
            const c = Math.cos(angle), s = Math.sin(angle);
            let x = v.ox + wx / v.upp, y = v.oy + wy / v.upp;
            if (Math.abs(s) < 0.01) {            // upright: land on whole pixels so walls stay even
                x = Math.round(x - cx * ppc) + cx * ppc;
                y = Math.round(y + (b.h - cy) * ppc) - (b.h - cy) * ppc;
            }
            const m = big * ppc + 4;
            const seen = x > -m && x < this.W + m && y > -m && y < this.H + m;
            if (seen) out.push({ b, e: this._bodyEntry(b), x, y, cx, cy, c, s, ppc });
            else { const e = this.bodyTex.get(b.id); if (e) e.frame = this.frame; }
            const grow = ppc * v.upp;            // plumes follow a rocket drawn above its true size
            for (let i = 0; i < thrusts.length && np < MAX_PLUMES; i++) {
                const q = thrusts[i], pow = Math.min(1, Math.max(0.05, q.power));
                P.set([x + ((q.x - (b.px ?? b.x)) / v.upp) * grow, y + ((q.y - (b.py ?? b.y)) / v.upp) * grow, q.dx, q.dy,
                    Math.max(7, (10 + 34 * pow) * ppc), Math.max(1.3, (1.6 + 2.6 * pow) * ppc), pow, (b.id * 7 + i) % 97], np++ * 8);
            }
        }
        this.numPlumes = np;
        return out;
    }

    _drawRects(rects) {
        const gl = this.gl;
        if (!rects.length) return;
        const data = new Float32Array(rects);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.rectBuf);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
        this.pRect.use().v2('uRes', this.W, this.H).v4v('uL', this.L).v3v('uLc', this.Lc);
        gl.bindVertexArray(this.rectVao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, rects.length / 8);
    }

    renderFlight({ world, camera, alpha = 1, time = 0, dtTicks = 0 }) {
        if (this.lost) return;
        const gl = this.gl, T = this.targets, W = this.W, H = this.H;
        this.frame = (this.frame ?? 0) + 1;
        if (this.world !== world) {              // new launch: ids start over
            for (const e of this.bodyTex.values()) this._freeBody(e);
            this.bodyTex.clear(); this.bursts = []; this.flash = 0; this.sinceFlash = 1e9;
            this.world = world;
        }
        const upp = (camera.viewH / this.devH) * this.scale;
        const v = {
            upp, t: (time / 1000) % 3600,
            // Whole-pixel origin, so the ground and everything on it scroll together.
            ox: Math.round(this.devW / (2 * this.scale) - camera.x / upp),
            oy: Math.round(this.devH / (2 * this.scale) - camera.y / upp),
        };
        this._gatherLights(world, v, dtTicks, v.t);
        const shore = Math.round(Math.min(13, Math.max(4, 6.5 / upp)));

        gl.disable(gl.BLEND);
        T.scene.bind();
        this.pBack.use().v2('uRes', W, H).f('uGround', v.oy).f('uOX', v.ox).f('uUpp', upp).f('uTime', v.t)
            .f('uFlash', this.flash).f('uShore', shore).v4v('uL', this.L).v3v('uLc', this.Lc);
        this._fullscreen();

        const bodies = this._placeBodies(world, v, alpha);
        if (v.oy > -20 && v.oy < H + 400 / upp) this._drawRects(buildPad(world.launch, v, v.t, H));

        const pl = this.particles;
        pl.upload(world.particles);
        if (pl.count) {
            pl.prog.use().v2('uRes', W, H).v2('uO', v.ox, v.oy).f('uUpp', upp).f('uAlpha', alpha).f('uTime', v.t)
                .f('uTick', (world.time + alpha) % 65536).f('uMaxPt', pl.maxPoint).f('uSmoke', 0.5).f('uTrail', this.trailGain)
                .v4v('uL', this.L).v3v('uLc', this.Lc);
            if (this.hasSmoke) {
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
                pl.draw(0);
                gl.disable(gl.BLEND);
            }
        }
        this._drawBodies(bodies, v, false);
        if (this.hasDebris) pl.draw(1);

        // additive light
        T.light.bind();
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        const ls = this.lightScale;
        gl.blendColor(ls, ls, ls, 1);
        gl.blendFunc(gl.CONSTANT_COLOR, gl.ONE);
        this._drawBodies(bodies, v, true);
        if (this.numPlumes) {
            gl.bindBuffer(gl.ARRAY_BUFFER, this.plumeBuf);
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.plumes, 0, this.numPlumes * 8);
            this.pPlume.use().v2('uRes', W, H).f('uGround', v.oy).f('uTime', v.t);
            gl.bindVertexArray(this.plumeVao);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.numPlumes);
        }
        pl.draw(2);
        gl.disable(gl.BLEND);

        // bloom: shrink three times, then add back up
        const B = T.bloom;
        let src = T.light;
        this.pDown.use();
        for (let k = 0; k < B.length; k++) {
            B[k].bind();
            this.pDown.tex('uTex', 0, src.tex).v2('uTexel', 1 / src.w, 1 / src.h).f('uKnee', k === 0 ? 0.55 * ls : 0);
            this._fullscreen();
            src = B[k];
        }
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        this.pUp.use();
        for (let k = B.length - 1; k > 0; k--) {
            B[k - 1].bind();
            this.pUp.tex('uTex', 0, B[k].tex).v2('uTexel', 1 / B[k].w, 1 / B[k].h)
                .v2('uOutTexel', 1 / B[k - 1].w, 1 / B[k - 1].h).f('uGain', 0.9);
            this._fullscreen();
        }
        gl.disable(gl.BLEND);

        T.out.bind();
        this.pComp.use().tex('uScene', 0, T.scene.tex).tex('uLight', 1, T.light.tex).tex('uBloom', 2, B[0].tex)
            .v2('uRes', W, H).f('uGround', v.oy).f('uShore', shore).f('uTime', v.t).f('uLightScale', ls)
            .f('uOX', v.ox).v4v('uL', this.L).v3v('uLc', this.Lc);
        this._fullscreen();

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.devW, this.devH);
        this.pBlit.use().tex('uTex', 0, T.out.tex).f('uScale', this.scale).v2('uDev', this.devW, this.devH).v2('uRes', W, H);
        this._fullscreen();

        for (const [id, e] of this.bodyTex) if (e.frame !== this.frame) { this._freeBody(e); this.bodyTex.delete(id); }
    }
}
