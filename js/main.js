import { BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT, LAUNCH_GRID_WIDTH, LAUNCH_GRID_HEIGHT, PHASE_DESIGN, PHASE_LAUNCH, MAT } from './constants.js';
import { Grid } from './grid.js';
import { Renderer } from './renderer.js';
import { Camera } from './camera.js';
import { ParticleSystem } from './particles.js';
import { Simulation } from './simulation.js';
import { UI } from './ui.js';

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

        // UI (must be created after canvas is set)
        this.ui = new UI(this);

        // Sizing
        this.resizeCanvas();
        window.addEventListener('resize', () => this.resizeCanvas());

        // Start loop
        this.lastTime = performance.now();
        requestAnimationFrame((t) => this.loop(t));
    }

    resizeCanvas() {
        this.canvas.width = window.innerWidth;
        this.canvas.height = window.innerHeight - document.getElementById('toolbar').offsetHeight;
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
            this.startLaunch();
        } else {
            this.resetToDesign();
        }
    }

    startLaunch() {
        // Create the tall launch world
        this.launchGrid = new Grid(LAUNCH_GRID_WIDTH, LAUNCH_GRID_HEIGHT);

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

        if (!hasContent) return; // Nothing to launch

        const shellW = maxX - minX + 1;
        const shellH = maxY - minY + 1;

        // Build launch tube dimensions
        const tubeWallThickness = 3;
        const tubePadding = 2; // gap between shell and tube walls
        const tubeInnerW = shellW + tubePadding * 2;
        const tubeH = shellH + 10; // tube is taller than the shell
        const tubeOuterW = tubeInnerW + tubeWallThickness * 2;

        // Position tube at the bottom of the world, centered
        const tubeX = Math.floor((LAUNCH_GRID_WIDTH - tubeOuterW) / 2);
        const tubeBottomY = LAUNCH_GRID_HEIGHT - 5; // 5 cells above absolute bottom for ground

        // Draw the launch tube (U-shape: left wall, bottom, right wall — no lid)
        const grid = this.launchGrid;
        for (let y = tubeBottomY - tubeH; y <= tubeBottomY; y++) {
            for (let x = tubeX; x < tubeX + tubeOuterW; x++) {
                // Left wall
                const isLeftWall = x >= tubeX && x < tubeX + tubeWallThickness;
                // Right wall
                const isRightWall = x >= tubeX + tubeOuterW - tubeWallThickness && x < tubeX + tubeOuterW;
                // Bottom floor
                const isBottom = y > tubeBottomY - tubeWallThickness;

                if (isLeftWall || isRightWall || isBottom) {
                    grid.setMaterial(x, y, MAT.LAUNCHER);
                }
            }
        }

        // Draw a ground line across the full width at the tube bottom level
        for (let x = 0; x < LAUNCH_GRID_WIDTH; x++) {
            for (let dy = 0; dy < tubeWallThickness; dy++) {
                grid.setMaterial(x, tubeBottomY - dy, MAT.LAUNCHER);
            }
        }

        // Place the shell so its cardboard bottom sits just above the ground.
        // External fuse below the cardboard extends INTO the ground (copyFrom overwrites
        // LAUNCHER cells), creating a pressure-release mechanism: the fuse burns through
        // the ground, unblocking the nozzle after gas has accumulated.
        const shellDstX = tubeX + tubeWallThickness + tubePadding;
        const groundTopY = tubeBottomY - tubeWallThickness + 1;

        // Find the bottom-most row with cardboard in the design bounding box
        let cardboardBottomOffset = shellH - 1; // default to bottom of bounding box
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

        // Position so cardboard bottom is 1 cell above ground
        const shellDstY = groundTopY - 1 - cardboardBottomOffset;
        this.launchGrid.copyFrom(this.buildGrid, minX, minY, shellW, shellH, shellDstX, shellDstY, true);

        // Store ground level for rendering
        this.groundY = tubeBottomY - tubeWallThickness + 1;

        // Auto-ignite: find the lowest fuse cell and place fire on it
        this.autoIgnite(shellDstX, shellDstY, shellW, shellH);

        // Switch phase
        this.phase = PHASE_LAUNCH;
        this.camera.setLaunchView(this.groundY);
        this.particles.clear();
        this.simulation = new Simulation(this.launchGrid, this.particles);
        this.ui.updatePhaseUI(this.phase);
    }

    autoIgnite(shellDstX, shellDstY, shellW, shellH) {
        const grid = this.launchGrid;
        // Find the lowest fuse cell in the placed shell region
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
            if (lowestFuseY !== -1) break; // Found the lowest row with fuse
        }

        // If we found a fuse, ignite it
        if (lowestFuseX >= 0) {
            const i = grid.index(lowestFuseX, lowestFuseY);
            grid.temperature[i] = 10.0;
        }

        // Also ignite any Fire cells the player placed
        for (let y = shellDstY; y < shellDstY + shellH; y++) {
            for (let x = shellDstX; x < shellDstX + shellW; x++) {
                if (grid.getMaterial(x, y) === MAT.FIRE) {
                    const i = grid.index(x, y);
                    grid.temperature[i] = 10.0;
                }
            }
        }
    }

    resetToDesign() {
        this.phase = PHASE_DESIGN;
        this.launchGrid = null;
        this.simulation = null;
        this.particles.clear();
        this.camera.setDesignView();
        this.ui.updatePhaseUI(this.phase);
    }

    loop(time) {
        const dt = time - this.lastTime;
        this.lastTime = time;

        try {
            // Physics only in launch phase
            if (this.phase === PHASE_LAUNCH && this.simulation) {
                this.simulation.tick();

                // Camera tracks the highest rigid body group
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

            // Render
            const viewport = this.camera.getViewport();
            const grid = this.activeGrid;
            // Ground level: in design mode at 88% of build grid, in launch at tube floor
            const groundY = this.phase === PHASE_DESIGN
                ? Math.floor(grid.height * 0.88)
                : (this.groundY || grid.height);
            this.renderer.renderGrid(grid, viewport, groundY);

            // Particles (sparkles) in launch mode
            if (this.phase === PHASE_LAUNCH && this.particles.count > 0) {
                this.renderer.renderParticles(this.particles, viewport);
            }

            // Grid lines in design mode
            if (this.phase === PHASE_DESIGN) {
                const cellW = this.canvas.width / viewport.width;
                const cellH = this.canvas.height / viewport.height;
                this.renderer.renderGridLines(viewport, cellW, cellH);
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
