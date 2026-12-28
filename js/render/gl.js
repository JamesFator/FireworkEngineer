// Small WebGL2 helpers: programs with cached uniforms, textures, render targets.

export class Program {
    constructor(gl, name, vs, fs) {
        this.gl = gl;
        const p = this.handle = gl.createProgram();
        const shaders = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([type, src]) => {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            gl.attachShader(p, s);
            return s;
        });
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
            const log = shaders.map(s => gl.getShaderInfoLog(s)).join('\n') + gl.getProgramInfoLog(p);
            throw new Error(`Shader "${name}" failed: ${log}`);
        }
        shaders.forEach(s => gl.deleteShader(s));
        this.u = {};
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
        for (let i = 0; i < n; i++) {
            const info = gl.getActiveUniform(p, i);
            this.u[info.name.replace('[0]', '')] = gl.getUniformLocation(p, info.name);
        }
    }
    use() { this.gl.useProgram(this.handle); return this; }
    // Unknown names give a null location, which GL ignores.
    f(n, a) { this.gl.uniform1f(this.u[n] ?? null, a); return this; }
    i(n, a) { this.gl.uniform1i(this.u[n] ?? null, a); return this; }
    v2(n, a, b) { this.gl.uniform2f(this.u[n] ?? null, a, b); return this; }
    v4(n, a, b, c, d) { this.gl.uniform4f(this.u[n] ?? null, a, b, c, d); return this; }
    v3v(n, arr) { this.gl.uniform3fv(this.u[n] ?? null, arr); return this; }
    v4v(n, arr) { this.gl.uniform4fv(this.u[n] ?? null, arr); return this; }
    tex(n, unit, texture) {
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(this.u[n] ?? null, unit);
        return this;
    }
}

export function makeTexture(gl, w, h, internal, format, type, data = null, filter = gl.NEAREST) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
}

export class Target {
    constructor(gl, w, h, hdr, filter = gl.NEAREST) {
        this.gl = gl; this.w = w; this.h = h;
        this.tex = hdr
            ? makeTexture(gl, w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, filter)
            : makeTexture(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, filter);
        this.fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    }
    bind() {
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.fbo);
        this.gl.viewport(0, 0, this.w, this.h);
    }
    dispose() { this.gl.deleteTexture(this.tex); this.gl.deleteFramebuffer(this.fbo); }
}

export function supportsHdr(gl) {
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return false;
    const t = new Target(gl, 4, 4, true);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    t.dispose();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return ok;
}
