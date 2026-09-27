import { BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT, LAUNCH_GRID_WIDTH, LAUNCH_GRID_HEIGHT } from './constants.js';

export class Camera {
    constructor() {
        this.x = 0;
        this.y = 0;
        this.width = BUILD_GRID_WIDTH;
        this.height = BUILD_GRID_HEIGHT;
        this.targetY = 0;
        this.groundY = 0;
        this.fixed = false;
        // Screen-space shake (pixels), decayed each frame
        this.shakeX = 0;
        this.shakeY = 0;
        this.shakeMag = 0;
    }

    setDesignView(canvasW, canvasH) {
        this.shakeMag = 0;
        this.shakeX = 0;
        this.shakeY = 0;
        if (canvasW > 0 && canvasH > 0) {
            const canvasAspect = canvasW / canvasH;
            const gridAspect = BUILD_GRID_WIDTH / BUILD_GRID_HEIGHT;

            if (canvasAspect > gridAspect) {
                // Canvas wider than grid — expand viewport width for square cells
                this.height = BUILD_GRID_HEIGHT;
                this.width = Math.ceil(BUILD_GRID_HEIGHT * canvasAspect);
                this.x = -Math.floor((this.width - BUILD_GRID_WIDTH) / 2);
                this.y = 0;
            } else {
                // Canvas taller than grid — expand viewport height for square cells
                this.width = BUILD_GRID_WIDTH;
                this.height = Math.ceil(BUILD_GRID_WIDTH / canvasAspect);
                this.x = 0;
                this.y = -Math.floor((this.height - BUILD_GRID_HEIGHT) / 2);
            }
        } else {
            this.x = 0;
            this.y = 0;
            this.width = BUILD_GRID_WIDTH;
            this.height = BUILD_GRID_HEIGHT;
        }
    }

    setLaunchView(groundY) {
        const viewSize = BUILD_GRID_WIDTH * 5;
        this.width = viewSize;
        this.height = viewSize;
        this.x = Math.floor((LAUNCH_GRID_WIDTH - viewSize) / 2);
        this.groundY = groundY;
        this.y = groundY - Math.floor(viewSize * 0.95);
        this.targetY = this.y;
        this.fixed = false;
        this.shakeMag = 0;
        this.shakeX = 0;
        this.shakeY = 0;
    }

    // Fixed camera showing the full trajectory from ground to peak
    setFixedLaunchView(groundY, peakY, canvasW, canvasH) {
        this.groundY = groundY;
        this.fixed = true;
        this.shakeMag = 0;
        this.shakeX = 0;
        this.shakeY = 0;

        // Viewport spans from above the peak to below the ground, with padding
        const padding = 50;
        const topY = peakY - padding;
        const bottomY = groundY + padding;
        const viewH = bottomY - topY;

        // Scale width to maintain square cells based on canvas aspect ratio
        const canvasAspect = canvasW / canvasH;
        const viewW = Math.ceil(viewH * canvasAspect);

        this.height = viewH;
        this.width = viewW;
        this.y = topY;
        this.x = Math.floor((LAUNCH_GRID_WIDTH - viewW) / 2);
        this.targetY = this.y;
    }

    // Track a target Y position (e.g., the firework's center)
    trackY(centerY) {
        // Keep the tracked object in the upper third of the viewport
        const desiredY = centerY - Math.floor(this.height * 0.35);
        // Only track upward — don't follow the firework back down
        if (desiredY < this.targetY) {
            this.targetY = desiredY;
        }
        // Smooth lerp toward target
        this.y += (this.targetY - this.y) * 0.08;
    }

    // Impulse shake in screen pixels (magnitude decays)
    addShake(magnitude) {
        this.shakeMag = Math.max(this.shakeMag, magnitude);
    }

    updateShake() {
        if (this.shakeMag < 0.15) {
            this.shakeMag = 0;
            this.shakeX = 0;
            this.shakeY = 0;
            return;
        }
        this.shakeX = (Math.random() - 0.5) * 2 * this.shakeMag;
        this.shakeY = (Math.random() - 0.5) * 2 * this.shakeMag;
        this.shakeMag *= 0.88;
    }

    getViewport() {
        return {
            x: this.x,
            y: Math.floor(this.y),
            width: this.width,
            height: this.height,
        };
    }
}
