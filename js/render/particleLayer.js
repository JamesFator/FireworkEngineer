import { PARTICLE_VS, PARTICLE_FS } from './shaders.js';
import { Program } from './gl.js';

// The simulation's typed arrays go to the GPU as they are (one buffer, one section per
// array), so there is no per-particle work in JS. All styling happens in the shader.
const FIELDS = ['x', 'y', 'px', 'py', 'vx', 'vy', 'life', 'maxLife', 'size', 'angle'];
const BYTES = ['r', 'g', 'b', 'kind', 'effect'];
const RING = 3;      // rotate buffers so uploads never wait for the GPU

export class ParticleLayer {
    constructor(gl) {
        this.gl = gl;
        this.prog = new Program(gl, 'particles', PARTICLE_VS, PARTICLE_FS);
        this.maxPoint = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1];
        this.capacity = 0;
        this.slots = [];
        this.at = 0;
    }

    _allocate(capacity) {
        const gl = this.gl;
        for (const s of this.slots) { gl.deleteBuffer(s.buf); gl.deleteVertexArray(s.vao); }
        this.slots = [];
        this.capacity = capacity;
        for (let k = 0; k < RING; k++) {
            const vao = gl.createVertexArray(), buf = gl.createBuffer();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, capacity * (FIELDS.length * 4 + BYTES.length), gl.DYNAMIC_DRAW);
            let off = 0, loc = 0;
            for (let i = 0; i < FIELDS.length; i++, loc++, off += capacity * 4) {
                gl.enableVertexAttribArray(loc);
                gl.vertexAttribPointer(loc, 1, gl.FLOAT, false, 0, off);
            }
            for (const name of BYTES) {
                gl.enableVertexAttribArray(loc);
                if (name === 'kind' || name === 'effect') gl.vertexAttribIPointer(loc, 1, gl.UNSIGNED_BYTE, 0, off);
                else gl.vertexAttribPointer(loc, 1, gl.UNSIGNED_BYTE, true, 0, off);
                loc++; off += capacity;
            }
            this.slots.push({ vao, buf });
        }
        gl.bindVertexArray(null);
    }

    upload(ps) {
        const gl = this.gl;
        this.count = ps ? ps.count : 0;
        if (!this.count) return;
        // Offsets are byte aligned to 4 because capacity is rounded up.
        const need = (ps.x.length + 3) & ~3;
        if (need > this.capacity) this._allocate(need);
        this.at = (this.at + 1) % RING;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.slots[this.at].buf);
        let off = 0;
        for (const f of FIELDS) { gl.bufferSubData(gl.ARRAY_BUFFER, off, ps[f], 0, this.count); off += this.capacity * 4; }
        for (const f of BYTES) { gl.bufferSubData(gl.ARRAY_BUFFER, off, ps[f], 0, this.count); off += this.capacity; }
    }

    // pass: 0 smoke, 1 debris, 2 light. Uniforms shared with other layers are set by the caller.
    draw(pass) {
        if (!this.count) return;
        const gl = this.gl;
        this.prog.use().i('uPass', pass);
        gl.bindVertexArray(this.slots[this.at].vao);
        gl.drawArrays(gl.POINTS, 0, this.count);
        gl.bindVertexArray(null);
    }
}
