import { BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT, LAUNCH_GRID_WIDTH, LAUNCH_GRID_HEIGHT } from './constants.js';

export class Camera {
    constructor() {
        this.x = 0;
        this.y = 0;
        this.width = BUILD_GRID_WIDTH;
        this.height = BUILD_GRID_HEIGHT;
        this.targetY = 0;
        this.groundY = 0;
    }

    setDesignView() {
        this.x = 0;
        this.y = 0;
        this.width = BUILD_GRID_WIDTH;
        this.height = BUILD_GRID_HEIGHT;
    }

    setLaunchView(groundY) {
        const viewSize = BUILD_GRID_WIDTH * 5;
        this.width = viewSize;
        this.height = viewSize;
        this.x = Math.floor((LAUNCH_GRID_WIDTH - viewSize) / 2);
        this.groundY = groundY;
        // Position so ground is near the bottom of the viewport
        this.y = groundY - Math.floor(viewSize * 0.95);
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

    getViewport() {
        return {
            x: this.x,
            y: Math.floor(this.y),
            width: this.width,
            height: this.height,
        };
    }
}
