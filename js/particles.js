import { PARTICLE_GRAVITY, PARTICLE_DRAG_X, PARTICLE_DRAG_Y, PARTICLE_SPARKLE } from './constants.js';

const MAX_PARTICLES = 14000;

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
        // Trail anchors (previous position)
        this.px = new Float32Array(MAX_PARTICLES);
        this.py = new Float32Array(MAX_PARTICLES);
        this.trail = new Uint8Array(MAX_PARTICLES); // 1 = draw trail
        this.kind = new Uint8Array(MAX_PARTICLES);  // PARTICLE_SPARKLE / PARTICLE_DEBRIS
        this.grav = new Float32Array(MAX_PARTICLES);
        this.dragX = new Float32Array(MAX_PARTICLES);
        this.dragY = new Float32Array(MAX_PARTICLES);
        // Hold ticks: particle stays put (no integrate) until hold reaches 0.
        // Used to delay debris so early burst frames are sparkle-dominated.
        this.hold = new Uint16Array(MAX_PARTICLES);
        // Debris chunk orientation (radians) + spin from blast torque
        this.angle = new Float32Array(MAX_PARTICLES);
        this.omega = new Float32Array(MAX_PARTICLES);
        // Ground plane Y (LAUNCHER top). Particles stop here instead of falling through.
        // null = no ground collision (design / unit tests without a pad).
        this.groundY = null;
    }

    add(x, y, vx, vy, r, g, b, life, size, trail = false, opts = {}) {
        if (this.count >= MAX_PARTICLES) return;
        const i = this.count++;
        this.x[i] = x;
        this.y[i] = y;
        this.px[i] = x;
        this.py[i] = y;
        this.vx[i] = vx;
        this.vy[i] = vy;
        this.r[i] = r;
        this.g[i] = g;
        this.b[i] = b;
        this.life[i] = life;
        this.maxLife[i] = life;
        this.size[i] = size;
        this.trail[i] = trail ? 1 : 0;
        this.kind[i] = opts.kind != null ? opts.kind : PARTICLE_SPARKLE;
        this.grav[i] = opts.gravity != null ? opts.gravity : PARTICLE_GRAVITY;
        // Prefer explicit dragX/dragY; fall back to legacy opts.drag for both axes
        const legacy = opts.drag;
        this.dragX[i] = opts.dragX != null ? opts.dragX : (legacy != null ? legacy : PARTICLE_DRAG_X);
        this.dragY[i] = opts.dragY != null ? opts.dragY : (legacy != null ? legacy : PARTICLE_DRAG_Y);
        this.hold[i] = opts.holdTicks != null ? opts.holdTicks : 0;
        this.angle[i] = opts.angle != null ? opts.angle : 0;
        this.omega[i] = opts.omega != null ? opts.omega : 0;
    }

    update() {
        const groundY = this.groundY;
        let i = 0;
        while (i < this.count) {
            this.px[i] = this.x[i];
            this.py[i] = this.y[i];

            if (this.hold[i] > 0) {
                // Early-burst hold: freeze motion so siblings can expand first
                this.hold[i]--;
            } else {
                // Apply per-particle gravity and asymmetric drag (vx coasts longer)
                this.vy[i] += this.grav[i];
                this.vx[i] *= this.dragX[i];
                this.vy[i] *= this.dragY[i];

                // Move
                this.x[i] += this.vx[i];
                this.y[i] += this.vy[i];

                // Integrate debris spin (light damping)
                if (this.omega[i] !== 0) {
                    this.angle[i] += this.omega[i];
                    this.omega[i] *= 0.998;
                }

                // Collide with ground plane (LAUNCHER top) — debris/sparkles stop, don't fall through
                if (groundY != null && this.y[i] >= groundY) {
                    this.y[i] = groundY;
                    if (this.vy[i] > 0) this.vy[i] = 0;
                    this.vx[i] *= 0.7; // ground friction
                    this.omega[i] *= 0.5; // scrub spin on impact
                }
            }

            // Age
            this.life[i] -= 1;

            // Remove dead particles (swap with last)
            if (this.life[i] <= 0) {
                this.count--;
                if (i < this.count) {
                    this.x[i] = this.x[this.count];
                    this.y[i] = this.y[this.count];
                    this.px[i] = this.px[this.count];
                    this.py[i] = this.py[this.count];
                    this.vx[i] = this.vx[this.count];
                    this.vy[i] = this.vy[this.count];
                    this.r[i] = this.r[this.count];
                    this.g[i] = this.g[this.count];
                    this.b[i] = this.b[this.count];
                    this.life[i] = this.life[this.count];
                    this.maxLife[i] = this.maxLife[this.count];
                    this.size[i] = this.size[this.count];
                    this.trail[i] = this.trail[this.count];
                    this.kind[i] = this.kind[this.count];
                    this.grav[i] = this.grav[this.count];
                    this.dragX[i] = this.dragX[this.count];
                    this.dragY[i] = this.dragY[this.count];
                    this.hold[i] = this.hold[this.count];
                    this.angle[i] = this.angle[this.count];
                    this.omega[i] = this.omega[this.count];
                }
            } else {
                i++;
            }
        }
    }

    clear() {
        this.count = 0;
    }
}
