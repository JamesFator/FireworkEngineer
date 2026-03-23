import { PARTICLE_GRAVITY, PARTICLE_DRAG } from './constants.js';

const MAX_PARTICLES = 10000;

export class ParticleSystem {
    constructor() {
        this.count = 0;
        // Pre-allocate arrays
        this.x = new Float32Array(MAX_PARTICLES);
        this.y = new Float32Array(MAX_PARTICLES);
        this.vx = new Float32Array(MAX_PARTICLES);
        this.vy = new Float32Array(MAX_PARTICLES);
        this.r = new Uint8Array(MAX_PARTICLES);
        this.g = new Uint8Array(MAX_PARTICLES);
        this.b = new Uint8Array(MAX_PARTICLES);
        this.life = new Float32Array(MAX_PARTICLES);
        this.maxLife = new Float32Array(MAX_PARTICLES);
        this.size = new Float32Array(MAX_PARTICLES);
    }

    add(x, y, vx, vy, r, g, b, life, size) {
        if (this.count >= MAX_PARTICLES) return;
        const i = this.count++;
        this.x[i] = x;
        this.y[i] = y;
        this.vx[i] = vx;
        this.vy[i] = vy;
        this.r[i] = r;
        this.g[i] = g;
        this.b[i] = b;
        this.life[i] = life;
        this.maxLife[i] = life;
        this.size[i] = size;
    }

    update() {
        let i = 0;
        while (i < this.count) {
            // Apply gravity and drag
            this.vy[i] += PARTICLE_GRAVITY;
            this.vx[i] *= PARTICLE_DRAG;
            this.vy[i] *= PARTICLE_DRAG;

            // Move
            this.x[i] += this.vx[i];
            this.y[i] += this.vy[i];

            // Age
            this.life[i] -= 1;

            // Remove dead particles (swap with last)
            if (this.life[i] <= 0) {
                this.count--;
                if (i < this.count) {
                    this.x[i] = this.x[this.count];
                    this.y[i] = this.y[this.count];
                    this.vx[i] = this.vx[this.count];
                    this.vy[i] = this.vy[this.count];
                    this.r[i] = this.r[this.count];
                    this.g[i] = this.g[this.count];
                    this.b[i] = this.b[this.count];
                    this.life[i] = this.life[this.count];
                    this.maxLife[i] = this.maxLife[this.count];
                    this.size[i] = this.size[this.count];
                }
                // Don't increment i — we need to process the swapped particle
            } else {
                i++;
            }
        }
    }

    clear() {
        this.count = 0;
    }
}
