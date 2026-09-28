import { BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT, LAUNCH_GRID_WIDTH, LAUNCH_GRID_HEIGHT, PRESIM_GRID_HEIGHT, PHASE_DESIGN, PHASE_LAUNCH, MAT, RIGID_BODY_GRAVITY, MAX_EJECT_IMPULSE, PARTICLE_GRAVITY, EXPERIMENTAL_SKIP_PRESIM_ZOOM } from './constants.js';
import { Grid } from './grid.js';
import { Renderer } from './renderer.js';
import { Camera } from './camera.js';
import { ParticleSystem } from './particles.js';
import { Simulation } from './simulation.js';
import { UI } from './ui.js';
import { loadStarBurst } from './prebuilts.js';

class Game {
    constructor() {
        this.canvas = document.getElementById('gameCanvas');
        this.phase = PHASE_DESIGN;

        // Grids
        this.buildGrid = new Grid(BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT);
        this.launchGrid = null; // Created on launch

        // Systems
        this.renderer = new Renderer(this.canvas);
        this.camera = new Camera();
        this.particles = new ParticleSystem();
        this.simulation = null; // Created on launch

        // Flight stats for live HUD (juice must not rewrite the sim clock)
        this.flight = this._emptyFlight();

        // UI (must be created after canvas is set)
        this.ui = new UI(this);

        // Restore autosaved design if any; else first-run Star Burst so the canvas isn't blank
        if (!this.ui.tryRestoreAutosave()) {
            if (this._buildIsEmpty()) {
                loadStarBurst(this.buildGrid);
            }
        }

        // Sizing
        this.resizeCanvas();
        window.addEventListener('resize', () => this.resizeCanvas());

        // Start loop + FPS metering (smoothed)
        this.lastTime = performance.now();
        this._fps = 60;
        this._fpsFrames = 0;
        this._fpsWindowStart = this.lastTime;
        requestAnimationFrame((t) => this.loop(t));
    }

    _emptyFlight() {
        return {
            peakHeight: 0,
            peakParticles: 0,
            currentHeight: 0,
            currentSparkles: 0,
            currentDebris: 0,
            velocity: 0,
            ruptured: false,
            ruptureHeight: 0,
            launchTick: 0,
            fps: 0,
        };
    }

    _buildIsEmpty() {
        const g = this.buildGrid;
        for (let i = 0; i < g.size; i++) {
            if (g.materialId[i] !== 0) return false;
        }
        return true;
    }

    resizeCanvas() {
        const toolbarH = document.getElementById('toolbar').offsetHeight;
        const statsEl = document.getElementById('flight-stats');
        const statsH = (statsEl && statsEl.classList.contains('visible')) ? statsEl.offsetHeight : 0;
        this.canvas.width = window.innerWidth;
        this.canvas.height = window.innerHeight - toolbarH - statsH;
        if (this.camera && this.phase === PHASE_DESIGN) {
            this.camera.setDesignView(this.canvas.width, this.canvas.height);
        }
    }

    get activeGrid() {
        return this.phase === PHASE_DESIGN ? this.buildGrid : this.launchGrid;
    }

    clearGrid() {
        if (this.phase === PHASE_DESIGN) {
            this.buildGrid.clear();
        }
    }

    togglePhase() {
        if (this.phase === PHASE_DESIGN) {
            // Defer so DOM can repaint; label reflects whether pre-sim runs
            this.ui.launchBtn.textContent = EXPERIMENTAL_SKIP_PRESIM_ZOOM ? 'Launching…' : 'Simulating';
            this.ui.launchBtn.classList.add('simulating');
            setTimeout(() => this.startLaunch(), 20);
        } else {
            this.resetToDesign();
        }
    }

    // Set up a launch grid of the given height with tube, ground, shell, and ignition.
    // Returns { grid, groundY, shellDstX, shellDstY, shellW, shellH } or null if no content.
    buildLaunchWorld(gridHeight) {
        const grid = new Grid(LAUNCH_GRID_WIDTH, gridHeight);

        // Find the bounding box of the design
        let minX = BUILD_GRID_WIDTH, maxX = 0, minY = BUILD_GRID_HEIGHT, maxY = 0;
        let hasContent = false;
        for (let y = 0; y < BUILD_GRID_HEIGHT; y++) {
            for (let x = 0; x < BUILD_GRID_WIDTH; x++) {
                if (this.buildGrid.getMaterial(x, y) !== 0) {
                    minX = Math.min(minX, x);
                    maxX = Math.max(maxX, x);
                    minY = Math.min(minY, y);
                    maxY = Math.max(maxY, y);
                    hasContent = true;
                }
            }
        }

        if (!hasContent) return null;

        const shellW = maxX - minX + 1;
        const shellH = maxY - minY + 1;

        const tubeWallThickness = 3;
        const tubePadding = 2;
        const tubeInnerW = shellW + tubePadding * 2;
        const tubeH = shellH + 10;
        const tubeOuterW = tubeInnerW + tubeWallThickness * 2;

        const tubeX = Math.floor((LAUNCH_GRID_WIDTH - tubeOuterW) / 2);
        const tubeBottomY = gridHeight - 5;

        // Draw tube (U-shape)
        for (let y = tubeBottomY - tubeH; y <= tubeBottomY; y++) {
            for (let x = tubeX; x < tubeX + tubeOuterW; x++) {
                const isLeftWall = x >= tubeX && x < tubeX + tubeWallThickness;
                const isRightWall = x >= tubeX + tubeOuterW - tubeWallThickness && x < tubeX + tubeOuterW;
                const isBottom = y > tubeBottomY - tubeWallThickness;
                if (isLeftWall || isRightWall || isBottom) {
                    grid.setMaterial(x, y, MAT.LAUNCHER);
                }
            }
        }

        // Ground line
        for (let x = 0; x < LAUNCH_GRID_WIDTH; x++) {
            for (let dy = 0; dy < tubeWallThickness; dy++) {
                grid.setMaterial(x, tubeBottomY - dy, MAT.LAUNCHER);
            }
        }

        const shellDstX = tubeX + tubeWallThickness + tubePadding;
        const groundTopY = tubeBottomY - tubeWallThickness + 1;

        let cardboardBottomOffset = shellH - 1;
        for (let dy = shellH - 1; dy >= 0; dy--) {
            let found = false;
            for (let dx = 0; dx < shellW; dx++) {
                if (this.buildGrid.getMaterial(minX + dx, minY + dy) === MAT.CARDBOARD) {
                    cardboardBottomOffset = dy;
                    found = true;
                    break;
                }
            }
            if (found) break;
        }

        const shellDstY = groundTopY - 1 - cardboardBottomOffset;
        grid.copyFrom(this.buildGrid, minX, minY, shellW, shellH, shellDstX, shellDstY, true);

        // Auto-ignite the lowest fuse cell
        let lowestFuseX = -1, lowestFuseY = -1;
        for (let y = shellDstY + shellH - 1; y >= shellDstY; y--) {
            for (let x = shellDstX; x < shellDstX + shellW; x++) {
                if (grid.getMaterial(x, y) === MAT.FUSE) {
                    if (lowestFuseY === -1 || y > lowestFuseY) {
                        lowestFuseX = x;
                        lowestFuseY = y;
                    }
                }
            }
            if (lowestFuseY !== -1) break;
        }
        if (lowestFuseX >= 0) {
            grid.temperature[grid.index(lowestFuseX, lowestFuseY)] = 10.0;
        }

        // Also ignite any Fire cells
        for (let y = shellDstY; y < shellDstY + shellH; y++) {
            for (let x = shellDstX; x < shellDstX + shellW; x++) {
                if (grid.getMaterial(x, y) === MAT.FIRE) {
                    grid.temperature[grid.index(x, y)] = 10.0;
                }
            }
        }

        return { grid, groundY: groundTopY, shellDstX, shellDstY, shellW, shellH };
    }

    // Run a fast headless pre-simulation on a shorter grid to find the peak height.
    // If the burst happens within the grid, we get exact data. Otherwise, extrapolate
    // from the maximum velocity the shell achieves.
    preSimulate() {
        const result = this.buildLaunchWorld(PRESIM_GRID_HEIGHT);
        if (!result) return null;

        const { grid, groundY } = result;
        const particles = new ParticleSystem();
        particles.groundY = groundY;
        const sim = new Simulation(grid, particles);

        let highestY = groundY;
        let highestGroupY = groundY;
        let peakVel = 0;
        let burstTick = -1;

        for (let i = 0; i < 1500; i++) {
            sim.tick();

            for (const group of sim.rigidBodies.groups) {
                const upSpeed = -(group.velY || 0);
                if (upSpeed > peakVel) peakVel = upSpeed;
                for (const cell of group.cells) {
                    if (cell.y < highestGroupY) highestGroupY = cell.y;
                    if (cell.y < highestY) highestY = cell.y;
                }
            }

            for (let j = 0; j < particles.count; j++) {
                if (particles.y[j] < highestY) highestY = Math.floor(particles.y[j]);
            }

            if (burstTick === -1 && (sim.hasRuptured || particles.count > 0)) {
                burstTick = i;
            }

            // After burst, run 120 more ticks for particles to reach peak, then stop
            if (burstTick !== -1 && i - burstTick > 120) break;

            // If shell exited the grid top, stop (we have peak velocity to extrapolate)
            if (highestGroupY < 10 && burstTick === -1) break;
        }

        let heightAboveGround;
        const trackedHeight = groundY - highestY;
        const particleSpread = MAX_EJECT_IMPULSE * MAX_EJECT_IMPULSE / (2 * PARTICLE_GRAVITY);
        const exitedTop = highestGroupY < 10 && burstTick === -1;

        if (burstTick !== -1) {
            // Burst observed — use actual tracked peak (includes particle positions)
            heightAboveGround = trackedHeight;
        } else if (exitedTop && peakVel > 0.5) {
            // Shell left the pre-sim grid still intact — extrapolate coast height only
            // (do NOT add burst particle spread; there was no burst)
            heightAboveGround = peakVel * peakVel / (2 * RIGID_BODY_GRAVITY);
        } else if (trackedHeight > 20 || peakVel > 0.5) {
            // Peaked inside the grid without bursting (e.g. Test Rocket)
            heightAboveGround = Math.max(trackedHeight, peakVel * peakVel / (2 * RIGID_BODY_GRAVITY));
        } else {
            return null;
        }

        // Modest padding above observed/extrapolated peak — not a huge hardcoded world
        const pad = Math.max(40, Math.floor(heightAboveGround * 0.12));
        heightAboveGround = heightAboveGround + pad;
        // Floor only for tiny hops so the view isn't unusably tight
        heightAboveGround = Math.max(heightAboveGround, 120);

        return { totalHeight: heightAboveGround, burst: burstTick !== -1, particleSpread };
    }

    startLaunch() {
        // EXPERIMENTAL_SKIP_PRESIM_ZOOM: skip headless pre-sim, launch immediately with
        // a close climb-zoom camera. Flip the flag in constants.js to restore classic path.
        let presim = null;
        let launchHeight;
        if (EXPERIMENTAL_SKIP_PRESIM_ZOOM) {
            // Tall world so high rockets aren't clipped; active-region scan keeps it cheap
            launchHeight = LAUNCH_GRID_HEIGHT;
        } else {
            // Classic: pre-simulate to determine camera framing and optimal grid height
            presim = this.preSimulate();
            launchHeight = presim
                ? Math.min(LAUNCH_GRID_HEIGHT, Math.ceil(presim.totalHeight * 1.3) + 200)
                : LAUNCH_GRID_HEIGHT;
        }

        const result = this.buildLaunchWorld(launchHeight);
        if (!result) {
            this.ui.updatePhaseUI(PHASE_DESIGN);
            return;
        }

        this.launchGrid = result.grid;
        this.groundY = result.groundY;

        // Switch phase
        this.phase = PHASE_LAUNCH;
        this.particles.clear();
        this.particles.groundY = this.groundY;
        this.simulation = new Simulation(this.launchGrid, this.particles);
        this.flight = this._emptyFlight();
        this.ui.hideHud();

        if (EXPERIMENTAL_SKIP_PRESIM_ZOOM) {
            this.camera.setClimbZoomLaunchView(this.groundY, this.canvas.width, this.canvas.height);
        } else if (presim && presim.totalHeight > 100) {
            // Classic: fixed view spanning ground → predicted peak
            const realGroundY = this.groundY;
            const peakY = realGroundY - presim.totalHeight;
            this.camera.setFixedLaunchView(realGroundY, peakY, this.canvas.width, this.canvas.height);
        } else {
            this.camera.setLaunchView(this.groundY);
        }

        this.ui.updatePhaseUI(this.phase);
        this.ui.showHud();
        this.ui.updateHud(this.flight);
    }

    resetToDesign() {
        this.phase = PHASE_DESIGN;
        this.launchGrid = null;
        this.simulation = null;
        this.particles.clear();
        this.flight = this._emptyFlight();
        this.ui.hideHud();
        this.camera.setDesignView(this.canvas.width, this.canvas.height);
        this.ui.updatePhaseUI(this.phase);
    }

    // Launch again from design without clearing the build
    relaunch() {
        if (this.phase === PHASE_LAUNCH) {
            this.resetToDesign();
        }
        // Small defer so UI settles, then launch
        this.ui.launchBtn.textContent = EXPERIMENTAL_SKIP_PRESIM_ZOOM ? 'Launching…' : 'Simulating';
        this.ui.launchBtn.classList.add('simulating');
        setTimeout(() => this.startLaunch(), 20);
    }

    _onBurst() {
        const f = this.flight;
        f.ruptured = true;
        // Height at rupture
        let highest = this.groundY;
        if (this.simulation) {
            for (const group of this.simulation.rigidBodies.groups) {
                for (const cell of group.cells) {
                    if (cell.y < highest) highest = cell.y;
                }
            }
        }
        for (let j = 0; j < this.particles.count; j++) {
            if (this.particles.y[j] < highest) highest = Math.floor(this.particles.y[j]);
        }
        f.ruptureHeight = Math.max(0, this.groundY - highest);

        // Juice: flash + shake (no audio, no sim under-tick / slow-mo)
        this.renderer.setFlash(0.85, 255, 230, 180);
        this.camera.addShake(18);
    }

    _updateFlightStats() {
        const f = this.flight;
        f.launchTick++;

        let highest = this.groundY;
        let maxUp = 0;
        const groups = this.simulation.rigidBodies.groups;
        for (const group of groups) {
            const up = -(group.velY || 0);
            if (up > maxUp) maxUp = up;
            for (const cell of group.cells) {
                if (cell.y < highest) highest = cell.y;
            }
        }

        let sparkles = 0;
        let debris = 0;
        for (let j = 0; j < this.particles.count; j++) {
            if (this.particles.y[j] < highest) highest = Math.floor(this.particles.y[j]);
            if (this.particles.kind[j] === 1) debris++;
            else sparkles++;
        }

        const height = Math.max(0, this.groundY - highest);
        f.currentHeight = height;
        f.currentSparkles = sparkles;
        f.currentDebris = debris;
        f.velocity = maxUp;
        if (height > f.peakHeight) f.peakHeight = height;
        if (sparkles > f.peakParticles) f.peakParticles = sparkles;
        f.fps = this._fps || 0;

        this.ui.updateHud(f);
    }

    loop(time) {
        // Measured display FPS (animation frames / wall time)
        this._fpsFrames++;
        const fpsElapsed = time - this._fpsWindowStart;
        if (fpsElapsed >= 400) {
            this._fps = (this._fpsFrames * 1000) / fpsElapsed;
            this._fpsFrames = 0;
            this._fpsWindowStart = time;
            if (this.phase === PHASE_LAUNCH) this.flight.fps = this._fps;
        }
        this.lastTime = time;

        try {
            // Physics only in launch phase — steady 1 tick per animation frame
            if (this.phase === PHASE_LAUNCH && this.simulation) {
                this.simulation.tick();

                if (this.simulation.burstJustHappened) {
                    this._onBurst();
                }
                this._updateFlightStats();

                // Camera: climb-zoom (experimental) or track highest body (unless fixed)
                if (this.camera.climbZoom) {
                    let highestY = this.groundY;
                    let lowestY = -Infinity;
                    for (const group of this.simulation.rigidBodies.groups) {
                        for (const cell of group.cells) {
                            if (cell.y < highestY) highestY = cell.y;
                            if (cell.y > lowestY) lowestY = cell.y;
                        }
                    }
                    for (let j = 0; j < this.particles.count; j++) {
                        if (this.particles.y[j] < highestY) highestY = this.particles.y[j];
                    }
                    if (highestY < this.groundY) {
                        const lo = Number.isFinite(lowestY) ? lowestY : null;
                        this.camera.updateClimbZoom(highestY, this.canvas.width, this.canvas.height, lo);
                    }
                } else if (!this.camera.fixed) {
                    const groups = this.simulation.rigidBodies.groups;
                    let highestY = this.groundY;
                    for (const group of groups) {
                        for (const cell of group.cells) {
                            if (cell.y < highestY) highestY = cell.y;
                        }
                    }
                    if (highestY < this.groundY) {
                        this.camera.trackY(highestY);
                    }
                }

                this.camera.updateShake();
            }

            // Render
            const viewport = this.camera.getViewport();
            const grid = this.activeGrid;
            // Ground level: in design mode at 88% of build grid, in launch at tube floor
            const groundY = this.phase === PHASE_DESIGN
                ? Math.floor(grid.height * 0.88)
                : (this.groundY || grid.height);

            this.renderer.renderGrid(grid, viewport, groundY, {
                isLaunch: this.phase === PHASE_LAUNCH,
                time,
                shakeX: this.camera.shakeX,
                shakeY: this.camera.shakeY,
            });

            // Particles (sparkles + debris) in launch mode
            if (this.phase === PHASE_LAUNCH && this.particles.count > 0) {
                this.renderer.renderParticles(this.particles, viewport, {
                    shakeX: this.camera.shakeX,
                    shakeY: this.camera.shakeY,
                });
            }

            // Grid lines and design overlay
            if (this.phase === PHASE_DESIGN) {
                const cellW = this.canvas.width / viewport.width;
                const cellH = this.canvas.height / viewport.height;
                this.renderer.renderGridLines(viewport, cellW, cellH);
                this.renderer.renderDesignOverlay(this.ui.getCursorInfo(), viewport);
            }
        } catch (e) {
            console.error('Loop error:', e);
        }

        requestAnimationFrame((t) => this.loop(t));
    }
}

// Start when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    window.__game = new Game();
});
