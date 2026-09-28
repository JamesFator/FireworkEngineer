import { BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT, LAUNCH_GRID_WIDTH, LAUNCH_GRID_HEIGHT, DYNAMIC_ZOOM_TOP_FRAC, DYNAMIC_ZOOM_INITIAL_VIEW, DYNAMIC_ZOOM_MAX_VIEW } from './constants.js';

export class Camera {
    constructor() {
        this.x = 0;
        this.y = 0;
        this.width = BUILD_GRID_WIDTH;
        this.height = BUILD_GRID_HEIGHT;
        this.targetY = 0;
        this.groundY = 0;
        this.fixed = false;
        // EXPERIMENTAL climb-zoom (used when EXPERIMENTAL_SKIP_PRESIM_ZOOM)
        this.climbZoom = false;
        this._canvasW = 0;
        this._canvasH = 0;
        this._zoomTargetH = 0;
        this._zoomTargetY = 0;
        // Screen-space shake (pixels), decayed each frame
        this.shakeX = 0;
        this.shakeY = 0;
        this.shakeMag = 0;
    }

    setDesignView(canvasW, canvasH) {
        this.climbZoom = false;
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
        this.climbZoom = false;
        this.shakeMag = 0;
        this.shakeX = 0;
        this.shakeY = 0;
    }

    // Fixed camera showing the full trajectory from ground to peak
    setFixedLaunchView(groundY, peakY, canvasW, canvasH) {
        this.groundY = groundY;
        this.fixed = true;
        this.climbZoom = false;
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


    // --- EXPERIMENTAL climb-zoom camera (pair with EXPERIMENTAL_SKIP_PRESIM_ZOOM) ---
    // Close pad view at launch; zooms out when the shell nears the top of the screen.
    // Disable via the constants flag to restore pre-sim + setFixedLaunchView.
    setClimbZoomLaunchView(groundY, canvasW, canvasH) {
        this.groundY = groundY;
        this.fixed = false;
        this.climbZoom = true;
        this._canvasW = canvasW || 1;
        this._canvasH = canvasH || 1;
        this.shakeMag = 0;
        this.shakeX = 0;
        this.shakeY = 0;

        const aspect = this._canvasW / Math.max(1, this._canvasH);
        let viewH = DYNAMIC_ZOOM_INITIAL_VIEW;
        let viewW = Math.ceil(viewH * aspect);
        // Prefer at least grid width so the pad isn't cropped oddly
        if (viewW < LAUNCH_GRID_WIDTH) {
            viewW = LAUNCH_GRID_WIDTH;
            viewH = Math.ceil(viewW / aspect);
        }
        this.height = viewH;
        this.width = viewW;
        this.x = Math.floor((LAUNCH_GRID_WIDTH - viewW) / 2);
        // Ground near bottom (~92% down the view)
        this.y = groundY - Math.floor(viewH * 0.92);
        this.targetY = this.y;
        this._zoomTargetH = viewH;
        this._zoomTargetY = this.y;
    }

    // Track shell(s) + zoom out when the lead enters the top DYNAMIC_ZOOM_TOP_FRAC.
    // Does not alter physics — viewport only. highestY is world Y (smaller = higher).
    // Optional lowestY: bottom of the active flock (e.g. Bottle Rockets). When set,
    // zoom/frame so ALL bodies stay on screen — not just the leader.
    // Height/Y ease toward targets so climb zoom is smooth (no per-frame jumps).
    updateClimbZoom(highestY, canvasW, canvasH, lowestY = null) {
        if (!this.climbZoom) return;
        if (canvasW > 0) this._canvasW = canvasW;
        if (canvasH > 0) this._canvasH = canvasH;

        const aspect = this._canvasW / Math.max(1, this._canvasH);
        const top = this.y;
        const fracFromTop = (highestY - top) / Math.max(1, this.height);
        const groundMargin = 0.06;
        const topPad = 0.08;
        const botPad = 0.10;
        const lo = (lowestY != null && Number.isFinite(lowestY)) ? lowestY : highestY;

        // Fit the full flock span (lead → trailing / pad) with padding
        const flockSpan = Math.max(1, lo - highestY);
        const flockNeedH = Math.ceil(flockSpan / Math.max(0.2, (1 - topPad - botPad)));

        // Desired wider view while lead is in the top band, or flock no longer fits
        const flockOverflow = flockNeedH > this._zoomTargetH * 0.92;
        if ((fracFromTop < DYNAMIC_ZOOM_TOP_FRAC || flockOverflow) && this._zoomTargetH < DYNAMIC_ZOOM_MAX_VIEW) {
            const desiredShellFrac = DYNAMIC_ZOOM_TOP_FRAC + 0.08; // nudge below trigger
            const spanShellToGround = this.groundY - highestY;
            let wantH = Math.ceil(spanShellToGround / Math.max(0.15, (1 - groundMargin - desiredShellFrac)));
            wantH = Math.max(wantH, flockNeedH);
            wantH = Math.max(this._zoomTargetH, wantH); // never shrink target during climb
            wantH = Math.min(DYNAMIC_ZOOM_MAX_VIEW, wantH);
            this._zoomTargetH = wantH;
        }

        // Ease height toward target (cap step so zoom never jerks)
        if (this._zoomTargetH > this.height + 0.5) {
            const lerp = 0.1;
            const maxStep = Math.max(4, this.height * 0.035); // ~3.5%/frame
            const step = Math.min(maxStep, (this._zoomTargetH - this.height) * lerp);
            const newH = this.height + step;
            this.height = newH;
            this.width = Math.ceil(newH * aspect);
            this.x = Math.floor((LAUNCH_GRID_WIDTH - this.width) / 2);
            // Keep ground near bottom as we widen (eased via targetY below)
            const groundAnchoredY = this.groundY - Math.floor(newH * (1 - groundMargin));
            if (groundAnchoredY < this.targetY) this.targetY = groundAnchoredY;
        }

        // Track so lead stays in upper band AND trailing body stays above bottom pad
        const desiredYLead = highestY - Math.floor(this.height * 0.35);
        const desiredYFlock = highestY - Math.floor(this.height * topPad);
        // If trailing body would fall below the view, shift target up (smaller y)
        const flockBottomLimit = lo - Math.floor(this.height * (1 - botPad));
        let desiredY = Math.min(desiredYLead, desiredYFlock);
        if (flockBottomLimit < desiredY) desiredY = flockBottomLimit;
        if (desiredY < this.targetY) {
            this.targetY = desiredY;
        }
        // Don't scroll below showing the ground
        const maxY = this.groundY - Math.floor(this.height * 0.92);
        if (this.targetY > maxY) this.targetY = maxY;
        this.y += (this.targetY - this.y) * 0.12;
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
