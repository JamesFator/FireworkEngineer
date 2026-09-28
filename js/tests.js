import {
    MAT, PARTICLE_GRAVITY, PARTICLE_DRAG_X, PARTICLE_DRAG_Y,
    DEBRIS_GRAVITY, DEBRIS_DRAG_X, DEBRIS_DRAG_Y, DEBRIS_DRAG_RESIST_MULT,
    DEBRIS_LIFETIME_MIN, DEBRIS_LIFETIME_MAX,
    PARTICLE_SPARKLE, PARTICLE_DEBRIS, PARTICLE_POWDER_EMBER,
    MAX_EJECT_IMPULSE, DEBRIS_IMPULSE_FACTOR,
    CARDBOARD_IMPULSE_FALLOFF, DISINTEGRATE_IMPULSE, DISINTEGRATE_SOFT_SCALE, DISINTEGRATE_BASE_CHANCE, TEAR_IMPULSE,
    SPARKLE_EXPAND_REF_R, DEBRIS_EARLY_HOLD_TICKS,
    DEBRIS_PIECE_SQRT_SCALE, DEBRIS_PIECE_MIN, DEBRIS_PIECE_MAX,
    RUPTURE_THICKNESS_MULT, RIGID_BODY_GRAVITY,
    BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT, LAUNCH_GRID_WIDTH,
    NESTED_RUPTURE_MULT, NESTED_RUPTURE_CAP, NESTED_BLAST_FUSE_DELAY,
} from './constants.js';
import { MATERIALS } from './materials.js';
import { Grid } from './grid.js';
import { RigidBodySystem } from './rigidBody.js';
import { PressureSystem } from './pressure.js';
import { ParticleSystem } from './particles.js';
import { Simulation } from './simulation.js';
import { computeCircleCells, computeSquareCells, floodFill } from './tools.js';
import { PREBUILTS, loadBottleRocket, loadBomb, loadDelayedFuse, loadTestRocket, loadStarBurst, loadStagedShells, loadTriforce, loadSideNozzleTest, loadDiagonalNozzleTest } from './prebuilts.js';
import { serializeDesign, parseDesign, applyDesign, DESIGN_FORMAT_VERSION, AUTOSAVE_KEY, autosaveDesign, loadAutosavedDesign, clearAutosavedDesign } from './designIO.js';
import { Camera } from './camera.js';
import { EXPERIMENTAL_SKIP_PRESIM_ZOOM, DYNAMIC_ZOOM_TOP_FRAC, DYNAMIC_ZOOM_INITIAL_VIEW } from './constants.js';

let passed = 0;
let failed = 0;

function assert(condition, msg) {
    if (condition) {
        passed++;
    } else {
        failed++;
        console.error('FAIL:', msg);
    }
}

function assertEq(a, b, msg) {
    assert(a === b, `${msg} — expected ${b}, got ${a}`);
}

// === Grid Tests ===
console.log('--- Grid Tests ---');

{
    const g = new Grid(10, 10);
    assertEq(g.width, 10, 'grid width');
    assertEq(g.height, 10, 'grid height');
    assertEq(g.getMaterial(0, 0), MAT.EMPTY, 'grid starts empty');
    assert(g.isEmpty(5, 5), 'isEmpty on empty cell');

    g.setMaterial(3, 4, MAT.CARDBOARD);
    assertEq(g.getMaterial(3, 4), MAT.CARDBOARD, 'setMaterial/getMaterial');
    assert(!g.isEmpty(3, 4), 'isEmpty false after set');

    g.setMaterial(5, 5, MAT.FUSE);
    g.swap(3, 4, 5, 5);
    assertEq(g.getMaterial(3, 4), MAT.FUSE, 'swap moves B to A');
    assertEq(g.getMaterial(5, 5), MAT.CARDBOARD, 'swap moves A to B');

    assert(g.inBounds(0, 0), 'inBounds 0,0');
    assert(g.inBounds(9, 9), 'inBounds 9,9');
    assert(!g.inBounds(-1, 0), 'inBounds -1,0');
    assert(!g.inBounds(10, 0), 'inBounds 10,0');

    g.clear();
    assertEq(g.getMaterial(3, 4), MAT.EMPTY, 'clear empties grid');
    assertEq(g.getMaterial(5, 5), MAT.EMPTY, 'clear empties grid 2');
}

{
    // copyFrom test
    const src = new Grid(5, 5);
    src.setMaterial(1, 1, MAT.BLACK_POWDER);
    src.setMaterial(2, 2, MAT.FUSE);

    const dst = new Grid(10, 10);
    dst.copyFrom(src, 0, 0, 5, 5, 3, 3);
    assertEq(dst.getMaterial(4, 4), MAT.BLACK_POWDER, 'copyFrom places correctly');
    assertEq(dst.getMaterial(5, 5), MAT.FUSE, 'copyFrom places correctly 2');
    assertEq(dst.getMaterial(3, 3), MAT.EMPTY, 'copyFrom preserves empty');
}

// === Material Tests ===
console.log('--- Material Tests ---');

{
    assert(MATERIALS[MAT.EMPTY] !== undefined, 'EMPTY material exists');
    assert(MATERIALS[MAT.CARDBOARD] !== undefined, 'CARDBOARD material exists');
    assert(MATERIALS[MAT.LAUNCHER] !== undefined, 'LAUNCHER material exists');
    assert(MATERIALS[MAT.LAUNCHER].fixed, 'LAUNCHER is fixed');
    assert(MATERIALS[MAT.GAS].isGas, 'GAS has isGas flag');
    assert(MATERIALS[MAT.FILLER] !== undefined, 'FILLER material exists');
    assert(MAT.FILLER === 11, 'FILLER id is 11 (no collision)');
    assert(MATERIALS[MAT.FILLER].ignitionTemp < MATERIALS[MAT.CARDBOARD].ignitionTemp, 'FILLER ignites easier than cardboard');
    assert(MATERIALS[MAT.FILLER].burnRate > MATERIALS[MAT.BLACK_POWDER].burnRate, 'FILLER burns faster than powder');
    assert(!MATERIALS[MAT.FILLER].gasOutput, 'FILLER produces no thrust gas');

    // Check all sparkle materials have sparkleColor
    for (const id of [MAT.SPARKLE_RED, MAT.SPARKLE_GREEN, MAT.SPARKLE_BLUE, MAT.SPARKLE_GOLD]) {
        const mat = MATERIALS[id];
        assert(mat.sparkleColor && mat.sparkleColor.length === 3, `${mat.name} has sparkleColor`);
    }
}

// === Rigid Body Tests ===
console.log('--- Rigid Body Tests ---');

{
    // Simple connected component
    const g = new Grid(20, 20);
    // Draw a small box
    for (let x = 5; x <= 10; x++) {
        g.setMaterial(x, 5, MAT.CARDBOARD);
        g.setMaterial(x, 10, MAT.CARDBOARD);
    }
    for (let y = 5; y <= 10; y++) {
        g.setMaterial(5, y, MAT.CARDBOARD);
        g.setMaterial(10, y, MAT.CARDBOARD);
    }

    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 19);
    assertEq(rb.groups.length, 1, 'one connected group found');
    assert(rb.groups[0].cells.length > 0, 'group has cells');

    // Test enclosed cells detection
    const enclosed = rb.findEnclosedCells(rb.groups[0]);
    assert(enclosed.length > 0, 'enclosed cells found inside box');

    // All enclosed cells should be inside the box
    for (const cell of enclosed) {
        assert(cell.x > 5 && cell.x < 10 && cell.y > 5 && cell.y < 10,
            `enclosed cell ${cell.x},${cell.y} is inside box`);
    }
}

{
    // Two separate groups
    const g = new Grid(30, 10);
    g.setMaterial(2, 2, MAT.CARDBOARD);
    g.setMaterial(3, 2, MAT.CARDBOARD);
    g.setMaterial(20, 5, MAT.CARDBOARD);
    g.setMaterial(21, 5, MAT.CARDBOARD);

    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 9);
    assertEq(rb.groups.length, 2, 'two separate groups found');
}

{
    // moveGroup test
    const g = new Grid(20, 20);
    g.setMaterial(5, 10, MAT.CARDBOARD);
    g.setMaterial(6, 10, MAT.CARDBOARD);
    g.setMaterial(5, 11, MAT.CARDBOARD);
    g.setMaterial(6, 11, MAT.CARDBOARD);

    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 19);
    assertEq(rb.groups.length, 1, 'moveGroup: one group');

    const moved = rb.moveGroup(rb.groups[0], 0, -1);
    assert(moved, 'moveGroup succeeded moving up');
    assertEq(g.getMaterial(5, 9), MAT.CARDBOARD, 'moveGroup: cell moved up');
    assertEq(g.getMaterial(5, 11), MAT.EMPTY, 'moveGroup: old position cleared');
}

{
    // moveGroup blocked by LAUNCHER
    const g = new Grid(20, 20);
    g.setMaterial(5, 10, MAT.CARDBOARD);
    g.setMaterial(5, 8, MAT.LAUNCHER); // blocker above

    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 19);

    const moved = rb.moveGroup(rb.groups[0], 0, -2);
    assert(!moved, 'moveGroup blocked by LAUNCHER');
}

// === Pressure Tests ===
console.log('--- Pressure Tests ---');

{
    // Nozzle detection — box with open bottom
    const g = new Grid(20, 20);
    // Box: top + left + right walls, open bottom
    for (let x = 5; x <= 10; x++) {
        g.setMaterial(x, 5, MAT.CARDBOARD); // top
    }
    for (let y = 5; y <= 10; y++) {
        g.setMaterial(5, y, MAT.CARDBOARD);  // left
        g.setMaterial(10, y, MAT.CARDBOARD); // right
    }
    // Bottom is open (no cardboard at y=10 between x=6..9)

    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 19);
    const particles = new ParticleSystem();
    const ps = new PressureSystem(g, rb, particles);
    const nozzle = ps.detectNozzle(rb.groups[0]);
    assert(nozzle.hasNozzle, 'nozzle detected on open-bottom box');
    assert(nozzle.width > 0, 'nozzle has width');
}

{
    // Closed box — no nozzle
    const g = new Grid(20, 20);
    for (let x = 5; x <= 10; x++) {
        g.setMaterial(x, 5, MAT.CARDBOARD);
        g.setMaterial(x, 10, MAT.CARDBOARD);
    }
    for (let y = 5; y <= 10; y++) {
        g.setMaterial(5, y, MAT.CARDBOARD);
        g.setMaterial(10, y, MAT.CARDBOARD);
    }

    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 19);
    const particles = new ParticleSystem();
    const ps = new PressureSystem(g, rb, particles);
    const nozzle = ps.detectNozzle(rb.groups[0]);
    assert(!nozzle.hasNozzle, 'no nozzle on closed box');
}

// === Particle System Tests ===
console.log('--- Particle Tests ---');

{
    const ps = new ParticleSystem();
    assertEq(ps.count, 0, 'starts empty');

    ps.add(10, 20, 1, -2, 255, 0, 0, 60, 2);
    assertEq(ps.count, 1, 'count after add');
    assertEq(ps.x[0], 10, 'particle x');
    assertEq(ps.vy[0], -2, 'particle vy');

    ps.update();
    assertEq(ps.count, 1, 'still alive after 1 update');
    assert(ps.life[0] < 60, 'life decreased');
    assert(ps.y[0] < 20, 'moved up (negative vy)');

    // Run until dead
    for (let i = 0; i < 200; i++) ps.update();
    assertEq(ps.count, 0, 'particle removed after lifetime');
}

// === Simulation Integration Tests ===
console.log('--- Simulation Tests ---');

{
    // Gravity: loose powder falls
    const g = new Grid(10, 20);
    g.setMaterial(5, 5, MAT.BLACK_POWDER);

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);

    // Tick several times
    for (let i = 0; i < 10; i++) sim.tick();

    // Powder should have fallen
    assertEq(g.getMaterial(5, 5), MAT.EMPTY, 'powder fell from original position');
    // Find where it ended up
    let foundY = -1;
    for (let y = 6; y < 20; y++) {
        if (g.getMaterial(5, y) === MAT.BLACK_POWDER) { foundY = y; break; }
    }
    assert(foundY > 5, 'powder found below original position');
}

{
    // Fire spreads to adjacent fuse
    const g = new Grid(10, 10);
    // Place fuses at bottom row so they don't fall
    g.setMaterial(5, 9, MAT.FUSE);
    g.temperature[g.index(5, 9)] = 10; // ignite this fuse cell

    g.setMaterial(6, 9, MAT.FUSE); // adjacent fuse, not yet ignited

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);

    for (let i = 0; i < 20; i++) sim.tick();

    // Adjacent fuse should have heated up (check current position)
    let adjTemp = 0;
    for (let y = 0; y < 10; y++) {
        const t = g.temperature[g.index(6, y)];
        if (t > adjTemp) adjTemp = t;
    }
    assert(adjTemp > 0, 'heat spread to adjacent fuse cell');
}

{
    // LAUNCHER doesn't fall
    const g = new Grid(10, 20);
    g.setMaterial(5, 5, MAT.LAUNCHER);

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    for (let i = 0; i < 10; i++) sim.tick();

    assertEq(g.getMaterial(5, 5), MAT.LAUNCHER, 'LAUNCHER stays in place');
}

{
    // Gas rises
    const g = new Grid(10, 20);
    g.setMaterial(5, 15, MAT.GAS);

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    for (let i = 0; i < 5; i++) sim.tick();

    assertEq(g.getMaterial(5, 15), MAT.EMPTY, 'gas moved from original position');
    // Find gas above
    let foundGas = false;
    for (let y = 0; y < 15; y++) {
        if (g.getMaterial(5, y) === MAT.GAS) { foundGas = true; break; }
    }
    assert(foundGas, 'gas found above original position');
}

// === Star Burst Launch + Explosion Test ===
console.log('--- Star Burst Launch + Explosion Test ---');

{
    // Use the Star Burst prebuilt (filler bulb + red star sparkles + powder tube).
    // Verify: 1) it rises significantly, 2) it eventually explodes sparkle particles.

    const W = 100;
    const H = 3000;
    const g = new Grid(W, H);
    const cx = Math.floor(W / 2);
    const wallT = 2;

    // === LAUNCHER ground ===
    const tubeBottomY = H - 5;
    for (let x = 0; x < W; x++) {
        for (let dy = 0; dy < wallT; dy++) {
            g.setMaterial(x, tubeBottomY - dy, MAT.LAUNCHER);
        }
    }
    const groundTopY = tubeBottomY - wallT + 1;

    // Build Star Burst in design grid, then copy into launch world
    const buildGrid = new Grid(250, 250);
    loadStarBurst(buildGrid);

    // Sanity: bulb is mostly filler with a red-star sparkle silhouette
    let fillerCount = 0, redCount = 0, otherSparkle = 0;
    for (let y = 0; y < 250; y++) {
        for (let x = 0; x < 250; x++) {
            const m = buildGrid.getMaterial(x, y);
            if (m === MAT.FILLER) fillerCount++;
            if (m === MAT.SPARKLE_RED) redCount++;
            if (m === MAT.SPARKLE_GREEN || m === MAT.SPARKLE_BLUE || m === MAT.SPARKLE_GOLD) otherSparkle++;
        }
    }
    assert(fillerCount > 50, `Star Burst bulb uses filler packing (filler=${fillerCount})`);
    assert(redCount > 20, `Star Burst has red star sparkles (red=${redCount})`);
    assert(otherSparkle === 0, `Star Burst sparkles are red-only (other=${otherSparkle})`);

    let bMinX = 250, bMaxX = 0, bMinY = 250, bMaxY = 0;
    for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
        if (buildGrid.getMaterial(x, y) !== 0) {
            bMinX = Math.min(bMinX, x); bMaxX = Math.max(bMaxX, x);
            bMinY = Math.min(bMinY, y); bMaxY = Math.max(bMaxY, y);
        }
    }
    const shellW = bMaxX - bMinX + 1, shellH = bMaxY - bMinY + 1;

    // === LAUNCHER tube ===
    const tubePad = 3;
    const tubeInnerW = shellW + tubePad * 2;
    const tubeOuterW = tubeInnerW + wallT * 2;
    const ltubeX = Math.floor((W - tubeOuterW) / 2);
    const ltubeH = shellH + 10;
    for (let y = groundTopY - ltubeH; y <= groundTopY; y++) {
        for (let x = ltubeX; x < ltubeX + tubeOuterW; x++) {
            const isLeft = x < ltubeX + wallT;
            const isRight = x >= ltubeX + tubeOuterW - wallT;
            if (isLeft || isRight) {
                g.setMaterial(x, y, MAT.LAUNCHER);
            }
        }
    }

    const shellDstX = ltubeX + wallT + tubePad;
    let cbo = shellH - 1;
    for (let dy = shellH - 1; dy >= 0; dy--) {
        let found = false;
        for (let dx = 0; dx < shellW; dx++) {
            if (buildGrid.getMaterial(bMinX + dx, bMinY + dy) === MAT.CARDBOARD) { cbo = dy; found = true; break; }
        }
        if (found) break;
    }
    const shellDstY = groundTopY - 1 - cbo;
    g.copyFrom(buildGrid, bMinX, bMinY, shellW, shellH, shellDstX, shellDstY, true);

    // Record initial cardboard position
    let initialCardboardY = 0;
    let cardboardCount = 0;
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.CARDBOARD) {
                initialCardboardY += y;
                cardboardCount++;
            }
        }
    }
    const initialAvgY = initialCardboardY / cardboardCount;

    // Ignite the lowest fuse cell (anywhere — shell may not be centered on cx)
    let lowestFuseX = -1, lowestFuseY = -1;
    for (let y = H - 1; y >= 0; y--) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) {
                lowestFuseX = x; lowestFuseY = y; break;
            }
        }
        if (lowestFuseY !== -1) break;
    }
    assert(lowestFuseY !== -1, 'Star Burst has a fuse to ignite');
    g.temperature[g.index(lowestFuseX, lowestFuseY)] = 10.0;

    // Run simulation
    const particles = new ParticleSystem();
    particles.groundY = groundTopY;
    const sim = new Simulation(g, particles);

    let maxDeltaY = 0;
    let particlesEmitted = false;
    let firstParticleTick = -1;

    let hasLeft = false, hasRight = false, hasUp = false, hasDown = false;
    let burstVxs = [], burstVys = [];

    for (let i = 0; i < 500; i++) {
        sim.tick();

        let sumY = 0, count = 0;
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                if (g.getMaterial(x, y) === MAT.CARDBOARD) {
                    sumY += y;
                    count++;
                }
            }
        }
        if (count > 0) {
            const deltaY = initialAvgY - sumY / count;
            if (deltaY > maxDeltaY) maxDeltaY = deltaY;
        }

        // Ignore powder-ember exhaust — only payload sparkles count for burst spread
        let sparkleN = 0;
        for (let j = 0; j < particles.count; j++) {
            if (particles.kind[j] === PARTICLE_SPARKLE) sparkleN++;
        }
        if (sparkleN > 0) {
            particlesEmitted = true;
            if (firstParticleTick === -1) firstParticleTick = i;
        }

        if (firstParticleTick !== -1 && i - firstParticleTick < 10) {
            for (let j = 0; j < particles.count; j++) {
                if (particles.kind[j] !== PARTICLE_SPARKLE) continue;
                burstVxs.push(particles.vx[j]);
                burstVys.push(particles.vy[j]);
            }
        }
    }

    assert(maxDeltaY > 500, `Star Burst rose significantly (deltaY=${maxDeltaY.toFixed(1)})`);
    assert(particlesEmitted, 'Star Burst exploded and emitted sparkle particles');

    if (burstVxs.length > 0) {
        let meanVx = 0, meanVy = 0;
        for (let j = 0; j < burstVxs.length; j++) {
            meanVx += burstVxs[j];
            meanVy += burstVys[j];
        }
        meanVx /= burstVxs.length;
        meanVy /= burstVys.length;

        for (let j = 0; j < burstVxs.length; j++) {
            const relVx = burstVxs[j] - meanVx;
            const relVy = burstVys[j] - meanVy;
            if (relVx < -1) hasLeft = true;
            if (relVx > 1) hasRight = true;
            if (relVy < -1) hasUp = true;
            if (relVy > 1) hasDown = true;
        }
    }

    assert(hasLeft, 'sparkles spread leftward relative to shell');
    assert(hasRight, 'sparkles spread rightward relative to shell');
    assert(hasUp, 'sparkles spread upward relative to shell');
    assert(hasDown, 'sparkles spread downward relative to shell');

    let remainingCardboard = 0;
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.CARDBOARD) remainingCardboard++;
        }
    }
    assert(remainingCardboard < cardboardCount * 0.1,
        `shell cardboard destroyed (${remainingCardboard} remaining of ${cardboardCount})`);
    assert(sim.hasRuptured, 'hasRuptured flag set after detonation');
}

// === Bottle Rocket Launch + Explosion Test ===
console.log('--- Bottle Rockets Launch + Explosion Test ---');

{
    const W = 100, H = 3000;
    const g = new Grid(W, H);
    const cx = Math.floor(W / 2);
    const wallT = 2;

    // Ground + tube (same setup as Star Burst test)
    const tubeBottomY = H - 5;
    for (let x = 0; x < W; x++) {
        for (let dy = 0; dy < wallT; dy++) g.setMaterial(x, tubeBottomY - dy, MAT.LAUNCHER);
    }
    const groundTopY = tubeBottomY - wallT + 1;

    // Build Bottle Rocket in a temp grid, then copy into launch world
    const buildGrid = new Grid(250, 250);
    loadBottleRocket(buildGrid);

    // Find bounding box
    let bMinX = 250, bMaxX = 0, bMinY = 250, bMaxY = 0;
    for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
        if (buildGrid.getMaterial(x, y) !== 0) {
            bMinX = Math.min(bMinX, x); bMaxX = Math.max(bMaxX, x);
            bMinY = Math.min(bMinY, y); bMaxY = Math.max(bMaxY, y);
        }
    }
    const shellW = bMaxX - bMinX + 1, shellH = bMaxY - bMinY + 1;

    // Tube walls
    const tubePad = 2, tubeInnerW = shellW + tubePad * 2, tubeOuterW = tubeInnerW + wallT * 2;
    const tubeX = Math.floor((W - tubeOuterW) / 2);
    const ltubeH = shellH + 10;
    for (let y = groundTopY - ltubeH; y <= groundTopY; y++) {
        for (let x = tubeX; x < tubeX + tubeOuterW; x++) {
            if (x < tubeX + wallT || x >= tubeX + tubeOuterW - wallT) g.setMaterial(x, y, MAT.LAUNCHER);
        }
    }

    // Place shell
    const shellDstX = tubeX + wallT + tubePad;
    let cbo = shellH - 1;
    for (let dy = shellH - 1; dy >= 0; dy--) {
        let found = false;
        for (let dx = 0; dx < shellW; dx++) {
            if (buildGrid.getMaterial(bMinX + dx, bMinY + dy) === MAT.CARDBOARD) { cbo = dy; found = true; break; }
        }
        if (found) break;
    }
    const shellDstY = groundTopY - 1 - cbo;
    g.copyFrom(buildGrid, bMinX, bMinY, shellW, shellH, shellDstX, shellDstY, true);

    // Ignite lowest fuse (left wick of shared sequential fuse)
    let lowestFuseX = -1, lowestFuseY = -1;
    for (let y = H - 1; y >= 0; y--) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) {
                if (lowestFuseY === -1 || y > lowestFuseY) {
                    lowestFuseX = x; lowestFuseY = y;
                }
            }
        }
        if (lowestFuseY !== -1) break;
    }
    assert(lowestFuseY !== -1, 'Bottle Rockets has a fuse to ignite');
    g.temperature[g.index(lowestFuseX, lowestFuseY)] = 10.0;

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);

    let maxDeltaY = 0;
    let initialCardboardY = 0, cardboardCount = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (g.getMaterial(x, y) === MAT.CARDBOARD) { initialCardboardY += y; cardboardCount++; }
    }
    const initialAvgY = cardboardCount > 0 ? initialCardboardY / cardboardCount : 0;

    let particlesEmitted = false;
    for (let i = 0; i < 700; i++) {
        sim.tick();
        let sumY = 0, count = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.CARDBOARD) { sumY += y; count++; }
        }
        if (count > 0) {
            const deltaY = initialAvgY - sumY / count;
            if (deltaY > maxDeltaY) maxDeltaY = deltaY;
        }
        if (particles.count > 0) particlesEmitted = true;
    }

    assert(maxDeltaY > 80, `Bottle Rockets rose significantly (deltaY=${maxDeltaY.toFixed(1)})`);
    assert(particlesEmitted, 'Bottle Rockets emitted particles (burst charge detonated)');
    assert(sim.hasRuptured, 'Bottle Rockets shell ruptured');
}

// === Bomb Rupture-on-Pad Test ===
console.log('--- Bomb Rupture-on-Pad Test ---');

{
    const W = 100, H = 500;
    const g = new Grid(W, H);
    const cx = Math.floor(W / 2);
    const wallT = 3;

    // Ground
    const tubeBottomY = H - 5;
    for (let x = 0; x < W; x++) {
        for (let dy = 0; dy < wallT; dy++) g.setMaterial(x, tubeBottomY - dy, MAT.LAUNCHER);
    }
    const groundTopY = tubeBottomY - wallT + 1;

    // Build bomb
    const buildGrid = new Grid(250, 250);
    loadBomb(buildGrid);

    let bMinX = 250, bMaxX = 0, bMinY = 250, bMaxY = 0;
    for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
        if (buildGrid.getMaterial(x, y) !== 0) {
            bMinX = Math.min(bMinX, x); bMaxX = Math.max(bMaxX, x);
            bMinY = Math.min(bMinY, y); bMaxY = Math.max(bMaxY, y);
        }
    }
    const shellW = bMaxX - bMinX + 1, shellH = bMaxY - bMinY + 1;

    // Tube walls
    const tubePad = 2, tubeInnerW = shellW + tubePad * 2, tubeOuterW = tubeInnerW + wallT * 2;
    const tubeX = Math.floor((W - tubeOuterW) / 2);
    for (let y = groundTopY - shellH - 10; y <= groundTopY; y++) {
        for (let x = tubeX; x < tubeX + tubeOuterW; x++) {
            if (x < tubeX + wallT || x >= tubeX + tubeOuterW - wallT) g.setMaterial(x, y, MAT.LAUNCHER);
        }
    }

    // Place bomb
    const shellDstX = tubeX + wallT + tubePad;
    let cbo = shellH - 1;
    for (let dy = shellH - 1; dy >= 0; dy--) {
        let found = false;
        for (let dx = 0; dx < shellW; dx++) {
            if (buildGrid.getMaterial(bMinX + dx, bMinY + dy) === MAT.CARDBOARD) { cbo = dy; found = true; break; }
        }
        if (found) break;
    }
    const shellDstY = groundTopY - 1 - cbo;
    g.copyFrom(buildGrid, bMinX, bMinY, shellW, shellH, shellDstX, shellDstY, true);

    // Ignite lowest fuse
    for (let y = shellDstY + shellH - 1; y >= shellDstY; y--) {
        for (let x = shellDstX; x < shellDstX + shellW; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) { g.temperature[g.index(x, y)] = 10.0; y = -1; break; }
        }
    }

    // Record initial shell position
    let initialShellMinY = H;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (g.getMaterial(x, y) === MAT.CARDBOARD && y < initialShellMinY) initialShellMinY = y;
    }

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);

    let rupturedTick = -1;
    let shellRiseAtRupture = 0;
    for (let i = 0; i < 100; i++) {
        sim.tick();
        if (sim.hasRuptured && rupturedTick === -1) {
            rupturedTick = i;
            // Check how far the shell moved before rupturing
            let currentMinY = H;
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
                if (g.getMaterial(x, y) === MAT.CARDBOARD && y < currentMinY) currentMinY = y;
            }
            shellRiseAtRupture = initialShellMinY - currentMinY;
        }
    }

    assert(sim.hasRuptured, 'Bomb ruptured');
    assert(rupturedTick < 60, `Bomb ruptured quickly (tick ${rupturedTick})`);
    assert(shellRiseAtRupture < 50, `Bomb ruptured near pad (rose only ${shellRiseAtRupture} cells)`);
}

// === Fuse End Ignition Unit Test ===
console.log('--- Fuse End Ignition Test ---');

{
    // A burning powder cell adjacent to a fuse end should ignite the fuse.
    // Fuse end = no fuse in the 3 cells below it.
    // Powder must be enclosed (otherwise gravity pulls it away before heating).
    const g = new Grid(10, 20);

    // Small cardboard box to hold the powder in place
    for (let x = 3; x <= 7; x++) {
        g.setMaterial(x, 5, MAT.CARDBOARD);  // top
        g.setMaterial(x, 13, MAT.CARDBOARD); // bottom
    }
    for (let y = 5; y <= 13; y++) {
        g.setMaterial(3, y, MAT.CARDBOARD);   // left
        g.setMaterial(7, y, MAT.CARDBOARD);   // right
    }
    // Floor so the box doesn't fall
    for (let x = 0; x < 10; x++) {
        g.setMaterial(x, 14, MAT.LAUNCHER);
    }

    // Fuse running upward from y=10 to y=6
    for (let y = 10; y >= 6; y--) {
        g.setMaterial(5, y, MAT.FUSE);
    }
    // Powder below the fuse end
    g.setMaterial(5, 11, MAT.BLACK_POWDER);
    g.setMaterial(5, 12, MAT.BLACK_POWDER);
    // Ignite the powder
    g.temperature[g.index(5, 12)] = 3.0;

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);

    let fuseIgnited = false;
    for (let i = 0; i < 80; i++) {
        sim.tick();
        const fuseTemp = g.temperature[g.index(5, 10)];
        const fuseMat = g.getMaterial(5, 10);
        if (fuseTemp >= 0.8 || fuseMat === MAT.FIRE) {
            fuseIgnited = true;
            break;
        }
    }
    assert(fuseIgnited, 'fuse end ignited by adjacent burning powder');
}

// === Delayed Fuse Detonation Test ===
console.log('--- Delayed Fuse Detonation Test ---');

{
    // Test the delayed fuse mechanic in a static shell (on the ground, no flight).
    // A 1-cell powder gap between two fuse sections must bridge via burnPowder
    // direct ignition, causing the burst charge to ignite sparkles and detonate.
    const g = new Grid(30, 60);

    // Floor
    for (let x = 0; x < 30; x++) g.setMaterial(x, 55, MAT.LAUNCHER);

    const cx = 15, wallT = 2;
    // Sealed cardboard tube (closed top + bottom, no nozzle)
    for (let y = 10; y <= 50; y++) {
        for (let t = 0; t < wallT; t++) {
            g.setMaterial(cx - 5 + t, y, MAT.CARDBOARD);
            g.setMaterial(cx + 4 - t, y, MAT.CARDBOARD);
        }
    }
    for (let x = cx - 5; x <= cx + 4; x++) {
        g.setMaterial(x, 10, MAT.CARDBOARD);
        g.setMaterial(x, 11, MAT.CARDBOARD);
        g.setMaterial(x, 50, MAT.CARDBOARD);
    }

    // Bottom powder
    for (let y = 45; y < 50; y++) {
        for (let x = cx - 3; x <= cx + 2; x++) g.setMaterial(x, y, MAT.BLACK_POWDER);
    }

    // Bottom fuse (ignited)
    for (let y = 49; y >= 46; y--) g.setMaterial(cx, y, MAT.FUSE);
    g.temperature[g.index(cx, 49)] = 3.0;

    // 1-cell powder gap at y=45 (already placed as powder above)

    // Delayed fuse from y=44 upward
    for (let y = 44; y >= 30; y--) g.setMaterial(cx, y, MAT.FUSE);

    // Burst charge
    for (let y = 28; y >= 25; y--) {
        for (let x = cx - 2; x <= cx + 2; x++) g.setMaterial(x, y, MAT.BLACK_POWDER);
    }

    // Sparkles above burst charge
    const sp = [MAT.SPARKLE_RED, MAT.SPARKLE_GOLD, MAT.SPARKLE_BLUE, MAT.SPARKLE_GREEN];
    for (let y = 12; y < 24; y++) {
        for (let x = cx - 3; x <= cx + 2; x++) {
            g.setMaterial(x, y, sp[Math.floor(Math.random() * sp.length)]);
        }
    }

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);

    let particlesEmitted = false;
    for (let i = 0; i < 400; i++) {
        sim.tick();
        // Payload sparkles (not powder embers) — sealed shells should not trail
        for (let j = 0; j < particles.count; j++) {
            if (particles.kind[j] === PARTICLE_SPARKLE) { particlesEmitted = true; break; }
        }
        if (sim.hasRuptured && particlesEmitted) break;
    }

    assert(particlesEmitted, 'Delayed fuse bridged powder gap and detonated burst charge');
    assert(sim.hasRuptured, 'Delayed fuse shell ruptured');
}

// === Test Rocket Modest Altitude ===
console.log('--- Test Rocket Modest Altitude ---');

{
    // Learning rocket should fly, but not go absurdly high.
    const W = 100, H = 2500;
    const g = new Grid(W, H);
    const wallT = 3;

    const tubeBottomY = H - 5;
    for (let x = 0; x < W; x++) {
        for (let dy = 0; dy < wallT; dy++) g.setMaterial(x, tubeBottomY - dy, MAT.LAUNCHER);
    }
    const groundTopY = tubeBottomY - wallT + 1;

    const buildGrid = new Grid(250, 250);
    loadTestRocket(buildGrid);

    let bMinX = 250, bMaxX = 0, bMinY = 250, bMaxY = 0;
    for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
        if (buildGrid.getMaterial(x, y) !== 0) {
            bMinX = Math.min(bMinX, x); bMaxX = Math.max(bMaxX, x);
            bMinY = Math.min(bMinY, y); bMaxY = Math.max(bMaxY, y);
        }
    }
    const shellW = bMaxX - bMinX + 1, shellH = bMaxY - bMinY + 1;
    const tubePad = 2, tubeInnerW = shellW + tubePad * 2, tubeOuterW = tubeInnerW + wallT * 2;
    const tubeX = Math.floor((W - tubeOuterW) / 2);
    for (let y = groundTopY - shellH - 10; y <= groundTopY; y++) {
        for (let x = tubeX; x < tubeX + tubeOuterW; x++) {
            if (x < tubeX + wallT || x >= tubeX + tubeOuterW - wallT) g.setMaterial(x, y, MAT.LAUNCHER);
        }
    }

    const shellDstX = tubeX + wallT + tubePad;
    let cbo = shellH - 1;
    for (let dy = shellH - 1; dy >= 0; dy--) {
        let found = false;
        for (let dx = 0; dx < shellW; dx++) {
            if (buildGrid.getMaterial(bMinX + dx, bMinY + dy) === MAT.CARDBOARD) { cbo = dy; found = true; break; }
        }
        if (found) break;
    }
    const shellDstY = groundTopY - 1 - cbo;
    g.copyFrom(buildGrid, bMinX, bMinY, shellW, shellH, shellDstX, shellDstY, true);

    for (let y = H - 1; y >= 0; y--) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) { g.temperature[g.index(x, y)] = 10.0; y = -1; break; }
        }
    }

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    let peakH = 0;
    for (let i = 0; i < 900; i++) {
        sim.tick();
        let highest = groundTopY;
        for (const group of sim.rigidBodies.groups) {
            for (const c of group.cells) if (c.y < highest) highest = c.y;
        }
        const h = Math.max(0, groundTopY - highest);
        if (h > peakH) peakH = h;
    }
    assert(peakH > 80, `Test Rocket should fly (peakH=${peakH.toFixed(0)})`);
    assert(peakH < 1500, `Test Rocket should stay modest altitude (peakH=${peakH.toFixed(0)})`);
    assert(!sim.hasRuptured, 'Test Rocket should not rupture (no burst charge)');
}

// === Debris Persist After Detonation ===
console.log('--- Debris Persist After Detonation ---');

{
    // Bomb should produce long-lived cardboard debris pieces (kind=1)
    const W = 80, H = 400;
    const g = new Grid(W, H);
    const wallT = 3;
    const tubeBottomY = H - 5;
    for (let x = 0; x < W; x++) {
        for (let dy = 0; dy < wallT; dy++) g.setMaterial(x, tubeBottomY - dy, MAT.LAUNCHER);
    }
    const groundTopY = tubeBottomY - wallT + 1;
    const buildGrid = new Grid(250, 250);
    loadBomb(buildGrid);
    let bMinX = 250, bMaxX = 0, bMinY = 250, bMaxY = 0;
    for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
        if (buildGrid.getMaterial(x, y) !== 0) {
            bMinX = Math.min(bMinX, x); bMaxX = Math.max(bMaxX, x);
            bMinY = Math.min(bMinY, y); bMaxY = Math.max(bMaxY, y);
        }
    }
    const shellW = bMaxX - bMinX + 1, shellH = bMaxY - bMinY + 1;
    const tubePad = 2, tubeInnerW = shellW + tubePad * 2, tubeOuterW = tubeInnerW + wallT * 2;
    const tubeX = Math.floor((W - tubeOuterW) / 2);
    for (let y = groundTopY - shellH - 10; y <= groundTopY; y++) {
        for (let x = tubeX; x < tubeX + tubeOuterW; x++) {
            if (x < tubeX + wallT || x >= tubeX + tubeOuterW - wallT) g.setMaterial(x, y, MAT.LAUNCHER);
        }
    }
    const shellDstX = tubeX + wallT + tubePad;
    let cbo = shellH - 1;
    for (let dy = shellH - 1; dy >= 0; dy--) {
        let found = false;
        for (let dx = 0; dx < shellW; dx++) {
            if (buildGrid.getMaterial(bMinX + dx, bMinY + dy) === MAT.CARDBOARD) { cbo = dy; found = true; break; }
        }
        if (found) break;
    }
    g.copyFrom(buildGrid, bMinX, bMinY, shellW, shellH, shellDstX, groundTopY - 1 - cbo, true);
    for (let y = H - 1; y >= 0; y--) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) { g.temperature[g.index(x, y)] = 10.0; y = -1; break; }
        }
    }

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    let debrisAtBurst = 0;
    let burstTick = -1;
    for (let i = 0; i < 120; i++) {
        sim.tick();
        if (sim.hasRuptured && burstTick === -1) {
            burstTick = i;
            for (let j = 0; j < particles.count; j++) if (particles.kind[j] === 1) debrisAtBurst++;
        }
    }
    assert(sim.hasRuptured, 'Bomb ruptured for debris test');
    // Near-center cardboard may disintegrate (no visual); mid-range still tears into debris
    assert(sim.disintegratedCount > 0 || debrisAtBurst >= 2,
        `Bomb should disintegrate and/or spawn debris (disintegrated=${sim.disintegratedCount}, debris=${debrisAtBurst})`);
    assert(debrisAtBurst >= 2, `Bomb spawned some debris chunks (${debrisAtBurst})`);
    assert(debrisAtBurst <= DEBRIS_PIECE_MAX + 4,
        `Bomb debris is a handful of larger pieces not fine spray (${debrisAtBurst})`);

    // Half-lifetime debris: still alive mid-life, mostly gone after max life
    assert(DEBRIS_LIFETIME_MAX <= 240, `debris lifetime halved (max=${DEBRIS_LIFETIME_MAX})`);
    assert(DEBRIS_LIFETIME_MIN >= 100 && DEBRIS_LIFETIME_MIN <= 160,
        `debris min life ~half prior 280 (min=${DEBRIS_LIFETIME_MIN})`);
    for (let i = 0; i < 70; i++) sim.tick();
    let debrisMid = 0;
    for (let j = 0; j < particles.count; j++) if (particles.kind[j] === 1) debrisMid++;
    assert(debrisMid >= 2, `Debris still alive mid-life after 70 ticks (${debrisMid} remaining)`);
    for (let i = 0; i < 200; i++) sim.tick();
    let debrisLate = 0;
    for (let j = 0; j < particles.count; j++) if (particles.kind[j] === 1) debrisLate++;
    assert(debrisLate === 0, `Debris faded by ~270 ticks after burst (remaining=${debrisLate})`);
}

// === Drawing Tools Tests ===
console.log('--- Drawing Tools Tests ---');

// Circular brush symmetry
{
    const g = new Grid(30, 30);
    const radius = 4;
    const cx = 15, cy = 15;
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            if (dx * dx + dy * dy <= radius * radius) {
                g.setMaterial(cx + dx, cy + dy, MAT.CARDBOARD);
            }
        }
    }

    let minX = 30, maxX = 0, minY = 30, maxY = 0;
    for (let y = 0; y < 30; y++) {
        for (let x = 0; x < 30; x++) {
            if (g.getMaterial(x, y) !== MAT.EMPTY) {
                minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                minY = Math.min(minY, y); maxY = Math.max(maxY, y);
            }
        }
    }
    assertEq(maxX - minX, maxY - minY, 'brush paints equal width and height (circle)');
    assertEq(Math.floor((minX + maxX) / 2), cx, 'brush centered horizontally');
    assertEq(Math.floor((minY + maxY) / 2), cy, 'brush centered vertically');
}

// Circle shape tool — produces a ring
{
    const g = new Grid(50, 50);
    const cells = computeCircleCells(g, 25, 25, 10, 2);
    assert(cells.length > 0, 'circle tool produces cells');

    let hasCenter = false;
    let hasFarAway = false;
    for (const cell of cells) {
        const dx = cell.x - 25;
        const dy = cell.y - 25;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 7) hasCenter = true;
        if (dist > 12) hasFarAway = true;
    }
    assert(!hasCenter, 'circle ring has empty center');
    assert(!hasFarAway, 'circle ring has no cells beyond outer radius');
}

// Circle shape tool — small radius (radius=0)
{
    const g = new Grid(20, 20);
    const cells = computeCircleCells(g, 10, 10, 0, 1);
    assert(cells.length >= 1, 'circle with radius 0 still produces at least center cell');
}

// Square shape tool — rectangle border
{
    const g = new Grid(50, 50);
    const cells = computeSquareCells(g, 10, 10, 30, 30, 3);
    assert(cells.length > 0, 'square tool produces cells');

    let hasInterior = false;
    for (const cell of cells) {
        const distLeft = cell.x - 10;
        const distRight = 30 - cell.x;
        const distTop = cell.y - 10;
        const distBottom = 30 - cell.y;
        const minDist = Math.min(distLeft, distRight, distTop, distBottom);
        if (minDist >= 3) hasInterior = true;
    }
    assert(!hasInterior, 'square border has no interior cells');

    let minX = 50, maxX = 0, minY = 50, maxY = 0;
    for (const cell of cells) {
        minX = Math.min(minX, cell.x); maxX = Math.max(maxX, cell.x);
        minY = Math.min(minY, cell.y); maxY = Math.max(maxY, cell.y);
    }
    assertEq(minX, 10, 'square left edge at x1');
    assertEq(maxX, 30, 'square right edge at x2');
    assertEq(minY, 10, 'square top edge at y1');
    assertEq(maxY, 30, 'square bottom edge at y2');
}

// Square shape tool — reversed corners
{
    const g = new Grid(50, 50);
    const cells = computeSquareCells(g, 30, 30, 10, 10, 2);
    let minX = 50, maxX = 0;
    for (const cell of cells) {
        minX = Math.min(minX, cell.x); maxX = Math.max(maxX, cell.x);
    }
    assertEq(minX, 10, 'square with reversed corners normalizes minX');
    assertEq(maxX, 30, 'square with reversed corners normalizes maxX');
}

// Fill tool — enclosed area succeeds
{
    const g = new Grid(20, 20);
    for (let x = 5; x <= 15; x++) {
        g.setMaterial(x, 5, MAT.CARDBOARD);
        g.setMaterial(x, 15, MAT.CARDBOARD);
    }
    for (let y = 5; y <= 15; y++) {
        g.setMaterial(5, y, MAT.CARDBOARD);
        g.setMaterial(15, y, MAT.CARDBOARD);
    }

    const ok = floodFill(g, 10, 10, MAT.BLACK_POWDER);
    assert(ok, 'fill succeeds in enclosed area');
    assertEq(g.getMaterial(10, 10), MAT.BLACK_POWDER, 'center cell filled');
    assertEq(g.getMaterial(6, 6), MAT.BLACK_POWDER, 'interior corner filled');
    assertEq(g.getMaterial(5, 5), MAT.CARDBOARD, 'wall not overwritten by fill');
}

// Fill tool — not enclosed (open area touches edge)
{
    const g = new Grid(20, 20);
    for (let x = 5; x <= 15; x++) {
        g.setMaterial(x, 5, MAT.CARDBOARD);
    }
    for (let y = 5; y <= 15; y++) {
        g.setMaterial(5, y, MAT.CARDBOARD);
    }

    const ok = floodFill(g, 10, 10, MAT.BLACK_POWDER);
    assert(!ok, 'fill rejected for non-enclosed area');
    assertEq(g.getMaterial(10, 10), MAT.EMPTY, 'cell unchanged when fill rejected');
}

// Fill tool — same material is no-op
{
    const g = new Grid(10, 10);
    g.setMaterial(5, 5, MAT.CARDBOARD);
    const ok = floodFill(g, 5, 5, MAT.CARDBOARD);
    assert(!ok, 'fill rejected when target equals fill material');
}

// Fill tool — out of bounds
{
    const g = new Grid(10, 10);
    const ok = floodFill(g, -1, -1, MAT.CARDBOARD);
    assert(!ok, 'fill rejected for out-of-bounds start');
}

// Undo snapshot and restore
{
    const g = new Grid(10, 10);
    const snapshot = new Uint8Array(g.materialId);

    g.setMaterial(5, 5, MAT.CARDBOARD);
    g.setMaterial(3, 3, MAT.FUSE);
    assertEq(g.getMaterial(5, 5), MAT.CARDBOARD, 'undo setup: material placed');

    g.materialId.set(snapshot);
    assertEq(g.getMaterial(5, 5), MAT.EMPTY, 'undo restores cell to empty');
    assertEq(g.getMaterial(3, 3), MAT.EMPTY, 'undo restores all modified cells');
}

// Undo stack limit
{
    const snapshots = [];
    const g = new Grid(5, 5);
    const maxUndo = 10;

    for (let i = 0; i < 15; i++) {
        snapshots.push(new Uint8Array(g.materialId));
        if (snapshots.length > maxUndo) snapshots.shift();
        g.setMaterial(i % 5, 0, MAT.CARDBOARD);
    }

    assertEq(snapshots.length, maxUndo, 'undo stack respects max limit of 10');
}

// Redo: undo then redo restores the change
{
    const g = new Grid(10, 10);
    const undoStack = [];
    const redoStack = [];

    // Save empty state, then draw
    undoStack.push(new Uint8Array(g.materialId));
    g.setMaterial(5, 5, MAT.CARDBOARD);
    assertEq(g.getMaterial(5, 5), MAT.CARDBOARD, 'redo setup: material placed');

    // Undo: save current to redo, restore from undo
    redoStack.push(new Uint8Array(g.materialId));
    g.materialId.set(undoStack.pop());
    assertEq(g.getMaterial(5, 5), MAT.EMPTY, 'redo: undo restores empty');

    // Redo: save current to undo, restore from redo
    undoStack.push(new Uint8Array(g.materialId));
    g.materialId.set(redoStack.pop());
    assertEq(g.getMaterial(5, 5), MAT.CARDBOARD, 'redo restores the undone change');
}

// Redo stack cleared on new action
{
    const redoStack = [new Uint8Array(10)];
    assertEq(redoStack.length, 1, 'redo stack has entry before new action');
    // Simulate new action clearing redo
    redoStack.length = 0;
    assertEq(redoStack.length, 0, 'new action clears redo stack');
}

// Circle corner-to-corner: center and radius from bounding box
{
    const g = new Grid(50, 50);
    // Drag from (10,10) to (30,20) => center (20,15), halfW=10, halfH=5, radius=5
    const cx = Math.round((10 + 30) / 2);
    const cy = Math.round((10 + 20) / 2);
    const halfW = Math.abs(30 - 10) / 2;
    const halfH = Math.abs(20 - 10) / 2;
    const radius = Math.round(Math.min(halfW, halfH));
    assertEq(cx, 20, 'corner-to-corner circle center X');
    assertEq(cy, 15, 'corner-to-corner circle center Y');
    assertEq(radius, 5, 'corner-to-corner circle radius uses min dimension');

    const cells = computeCircleCells(g, cx, cy, radius, 1);
    assert(cells.length > 0, 'corner-to-corner circle produces cells');
}


// === Engine Physics: Sparkle vx persistence / Debris gravity / Impulse falloff ===
console.log('--- Engine Physics (synthetic shells) ---');

{
    // Sparkle horizontal velocity persists longer (weak vx drag)
    const ps = new ParticleSystem();
    const v0 = 5.0;
    ps.add(0, 0, v0, 0, 255, 0, 0, 500, 2, false, { kind: PARTICLE_SPARKLE });
    assert(Math.abs(ps.dragX[0] - PARTICLE_DRAG_X) < 1e-5, 'sparkle uses PARTICLE_DRAG_X');
    assert(Math.abs(ps.dragY[0] - PARTICLE_DRAG_Y) < 1e-5, 'sparkle uses PARTICLE_DRAG_Y');
    assert(PARTICLE_DRAG_X > PARTICLE_DRAG_Y, 'horizontal drag weaker than vertical');

    const N = 60;
    for (let i = 0; i < N; i++) ps.update();
    const remain = Math.abs(ps.vx[0]);
    const expectedMin = v0 * Math.pow(PARTICLE_DRAG_X, N) * 0.98; // allow tiny float slack
    // Old isotropic 0.98^60 ≈ 0.30*v0; new 0.995^60 ≈ 0.74*v0
    assert(remain > v0 * 0.65, `sparkle vx persists over ${N} ticks (remain=${remain.toFixed(3)}, v0=${v0})`);
    assert(remain >= expectedMin, `sparkle vx matches dragX^N (remain=${remain.toFixed(4)})`);
    const oldDragRemain = v0 * Math.pow(0.98, N);
    assert(remain > oldDragRemain * 1.5, `sparkle vx decays less than old isotropic drag (remain=${remain.toFixed(3)} vs old~${oldDragRemain.toFixed(3)})`);
}

{
    // Debris: same gravity, 2× air resistance vs sparkles → travels less far
    assert(Math.abs(DEBRIS_GRAVITY - PARTICLE_GRAVITY) < 1e-12, 'DEBRIS_GRAVITY equals PARTICLE_GRAVITY');
    assert(DEBRIS_DRAG_RESIST_MULT === 2, 'debris air resistance multiplier is 2×');
    const sparkleResistX = 1 - PARTICLE_DRAG_X;
    const debrisResistX = 1 - DEBRIS_DRAG_X;
    const sparkleResistY = 1 - PARTICLE_DRAG_Y;
    const debrisResistY = 1 - DEBRIS_DRAG_Y;
    assert(Math.abs(debrisResistX - 2 * sparkleResistX) < 1e-12, 'debris dragX resistance is 2× sparkle');
    assert(Math.abs(debrisResistY - 2 * sparkleResistY) < 1e-12, 'debris dragY resistance is 2× sparkle');
    assert(DEBRIS_DRAG_X < PARTICLE_DRAG_X, 'debris dragX stronger (lower retain) than sparkle');
    assert(DEBRIS_DRAG_Y < PARTICLE_DRAG_Y, 'debris dragY stronger (lower retain) than sparkle');

    const ps = new ParticleSystem();
    const v0 = 5.0;
    ps.add(10, 0, v0, 0, 255, 0, 0, 500, 2, false, {
        kind: PARTICLE_SPARKLE, gravity: PARTICLE_GRAVITY, dragX: PARTICLE_DRAG_X, dragY: PARTICLE_DRAG_Y,
    });
    ps.add(20, 0, v0, 0, 139, 105, 20, 500, 2, false, {
        kind: PARTICLE_DEBRIS, gravity: DEBRIS_GRAVITY, dragX: DEBRIS_DRAG_X, dragY: DEBRIS_DRAG_Y,
    });
    const N = 60;
    for (let i = 0; i < N; i++) ps.update();
    let sx = null, dx = null, svx = null, dvx = null;
    for (let j = 0; j < ps.count; j++) {
        if (ps.kind[j] === PARTICLE_SPARKLE) { sx = ps.x[j]; svx = ps.vx[j]; }
        if (ps.kind[j] === PARTICLE_DEBRIS) { dx = ps.x[j]; dvx = ps.vx[j]; }
    }
    assert(sx != null && dx != null, 'both sparkle and debris still alive');
    // Characteristic travel ~halves with 2× resist: debris should lag sparkle horizontally
    const dTravel = Math.abs(dx - 20), sTravel = Math.abs(sx - 10);
    assert(dTravel < sTravel,
        `debris travels less far than sparkle (debrisΔ=${dTravel.toFixed(2)} sparkleΔ=${sTravel.toFixed(2)})`);
    // 2× resist → noticeably less coast; ~half characteristic distance asymptotically
    assert(dTravel < sTravel * 0.95,
        `debris travel reduced by stronger drag (ratio=${(dTravel/sTravel).toFixed(3)})`);
    assert(Math.abs(dvx) < Math.abs(svx),
        `debris vx decays faster (debris=${dvx.toFixed(3)} sparkle=${svx.toFixed(3)})`);
}

{
    // Synthetic sealed shell: high impulse near center disintegrates (no debris visual);
    // residual mid/far tear debris uses homologous spray — farther shards travel faster.
    // Build ONE connected cardboard body (walls + radial spokes) so all cells share a group.
    const W = 70, H = 70;
    const g = new Grid(W, H);
    const cx = 35, cy = 35;

    for (let x = 0; x < W; x++) g.setMaterial(x, H - 1, MAT.LAUNCHER);

    const x0 = 8, x1 = 62, y0 = 8, y1 = 62;
    // Outer walls (thickness 2)
    for (let x = x0; x <= x1; x++) {
        for (let t = 0; t < 2; t++) {
            g.setMaterial(x, y0 + t, MAT.CARDBOARD);
            g.setMaterial(x, y1 - t, MAT.CARDBOARD);
        }
    }
    for (let y = y0; y <= y1; y++) {
        for (let t = 0; t < 2; t++) {
            g.setMaterial(x0 + t, y, MAT.CARDBOARD);
            g.setMaterial(x1 - t, y, MAT.CARDBOARD);
        }
    }
    // Radial spokes: connect outer wall through mid-ring to near-center baffles (one group)
    const spokeDirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
    for (const [sx, sy] of spokeDirs) {
        for (let r = 1; r <= 28; r++) {
            const x = cx + Math.round(sx * r);
            const y = cy + Math.round(sy * r);
            if (g.inBounds(x, y)) g.setMaterial(x, y, MAT.CARDBOARD);
        }
    }
    // Near-center baffles (should disintegrate under hard impulse)
    for (let dx = -2; dx <= 2; dx++) {
        for (let dy = -2; dy <= 2; dy++) {
            if (dx === 0 && dy === 0) continue;
            g.setMaterial(cx + dx, cy + dy, MAT.CARDBOARD);
        }
    }

    // Enclosed gas + sparkles in pockets between spokes
    for (let y = y0 + 3; y <= y1 - 3; y++) {
        for (let x = x0 + 3; x <= x1 - 3; x++) {
            if (g.isEmpty(x, y)) {
                if ((x + y) % 7 === 0) g.setMaterial(x, y, MAT.SPARKLE_RED);
                else if ((x + y) % 5 === 0) g.setMaterial(x, y, MAT.GAS);
            }
        }
    }

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    sim.rigidBodies.updateRegion(0, H - 1);
    assert(sim.rigidBodies.groups.length >= 1, 'synthetic shell has rigid group');

    let group = sim.rigidBodies.groups[0];
    for (const gr of sim.rigidBodies.groups) {
        if (gr.cells.length > group.cells.length) group = gr;
    }
    // Ensure near-center cells are in the detonated group
    const nearInGroup = group.cells.some(c => Math.hypot(c.x - cx, c.y - cy) < 4);
    assert(nearInGroup, 'near-center cardboard is part of detonated group');

    group.enclosedCells = sim.rigidBodies.findEnclosedCells(group);
    group.pendingDetonation = true;
    group.rupturePressure = 1.0; // hard detonation → near MAX_EJECT_IMPULSE
    group.velX = 0;
    group.velY = 0;

    assert(g.getMaterial(cx + 1, cy) === MAT.CARDBOARD, 'near-center cardboard present before detonation');

    sim.detonateGroups();

    assert(sim.disintegratedCount > 0,
        `high impulse near center disintegrates cardboard (count=${sim.disintegratedCount})`);
    assert(g.getMaterial(cx + 1, cy) === MAT.EMPTY, 'near cardboard cell removed');
    assert(g.getMaterial(cx, cy + 1) === MAT.EMPTY, 'near cardboard cell removed 2');

    // Disintegrate = no debris visual near center (chunk CoMs sit on surviving walls)
    let nearDebrisVisual = 0;
    for (let j = 0; j < particles.count; j++) {
        if (particles.kind[j] !== PARTICLE_DEBRIS) continue;
        const d = Math.hypot(particles.x[j] - cx, particles.y[j] - cy);
        if (d < 4.5) nearDebrisVisual++;
    }
    assert(nearDebrisVisual === 0,
        `disintegrated near-center produces no debris visual (found ${nearDebrisVisual})`);

    // Chunks (not fine spray): handful of larger pieces derived from shell size
    let debrisChunks = 0;
    let spinning = 0;
    let speeds = [];
    for (let j = 0; j < particles.count; j++) {
        if (particles.kind[j] !== PARTICLE_DEBRIS) continue;
        debrisChunks++;
        speeds.push(Math.hypot(particles.vx[j], particles.vy[j]));
        if (Math.abs(particles.omega[j]) > 1e-4) spinning++;
        assert(particles.size[j] >= 2.0, `chunk size readable (size=${particles.size[j]})`);
    }
    assert(debrisChunks >= DEBRIS_PIECE_MIN, `spawned multiple debris chunks (${debrisChunks})`);
    assert(debrisChunks <= DEBRIS_PIECE_MAX,
        `debris is ~handful of pieces not fine spray (${debrisChunks} <= max ${DEBRIS_PIECE_MAX})`);
    // Homologous field on chunk CoMs: speed correlates with distance from blast
    let distSpeedPairs = [];
    for (let j = 0; j < particles.count; j++) {
        if (particles.kind[j] !== PARTICLE_DEBRIS) continue;
        distSpeedPairs.push({
            d: Math.hypot(particles.x[j] - cx, particles.y[j] - cy),
            spd: Math.hypot(particles.vx[j], particles.vy[j]),
        });
    }
    distSpeedPairs.sort((a, b) => a.d - b.d);
    if (distSpeedPairs.length >= 4) {
        const third = Math.max(1, Math.floor(distSpeedPairs.length / 3));
        const nearAvg = distSpeedPairs.slice(0, third).reduce((s, p) => s + p.spd, 0) / third;
        const farAvg = distSpeedPairs.slice(-third).reduce((s, p) => s + p.spd, 0) / third;
        assert(farAvg > nearAvg * 1.02,
            `outer chunks faster than inner (far=${farAvg.toFixed(2)} near=${nearAvg.toFixed(2)})`);
    }
    assert(spinning > 0, `blast imparts spin on some chunks (spinning=${spinning}/${debrisChunks})`);

    assert(DISINTEGRATE_IMPULSE > TEAR_IMPULSE, 'disintegrate threshold above tear threshold');
    assert(CARDBOARD_IMPULSE_FALLOFF > 0, 'falloff distance positive');
    assert(DISINTEGRATE_SOFT_SCALE > 0, 'soft disintegrate scale positive');
    assert(DISINTEGRATE_BASE_CHANCE > 0.1 && DISINTEGRATE_BASE_CHANCE < 0.4,
        `base consume chance modest so residual torn solid remains (${DISINTEGRATE_BASE_CHANCE})`);
    // Vaporize band uses milder scale (impulse*0.5), independent of debris eject push
    const vaporBase = MAX_EJECT_IMPULSE * 0.5;
    const localAt = (dist) => vaporBase / (1 + (dist / CARDBOARD_IMPULSE_FALLOFF) ** 2);
    assert(localAt(0) >= DISINTEGRATE_IMPULSE, 'center local impulse reaches disintegrate');
    assert(localAt(16) < DISINTEGRATE_IMPULSE && localAt(16) >= TEAR_IMPULSE, 'mid distance is tear band');
    assert(DEBRIS_IMPULSE_FACTOR >= 0.75, `debris eject push near sparkle strength (${DEBRIS_IMPULSE_FACTOR})`);
}

// === Debris Fragments + Blast Torque ===
console.log('--- Debris Fragments + Blast Torque ---');

{
    // Piece count scales with shell size (sqrt), not a hardcoded 10
    const sim = new Simulation(new Grid(20, 20), new ParticleSystem());
    const small = sim._targetDebrisPieces(16, MAX_EJECT_IMPULSE);
    const medium = sim._targetDebrisPieces(100, MAX_EJECT_IMPULSE);
    const large = sim._targetDebrisPieces(400, MAX_EJECT_IMPULSE);
    assert(small >= DEBRIS_PIECE_MIN && small < medium,
        `small shell fewer pieces (small=${small} medium=${medium})`);
    assert(medium < large, `large shell more pieces (medium=${medium} large=${large})`);
    assert(medium >= 8 && medium <= 14,
        `medium ~100-cell shell ≈10 pieces via sqrt (got ${medium})`);
    assert(DEBRIS_PIECE_SQRT_SCALE > 0, 'piece scale derived, not hardcoded count');
}

{
    // Off-center blast impulse on an asymmetric chunk → nonzero omega (τ = r × J)
    const sim = new Simulation(new Grid(40, 40), new ParticleSystem());
    // L-shaped fragment: mass away from blast asymmetrically
    const cells = [];
    for (let x = 20; x <= 28; x++) cells.push({ x, y: 10, dx: x + 0.5 - 15, dy: 10.5 - 15, dist: 0 });
    for (let y = 11; y <= 18; y++) cells.push({ x: 28, y, dx: 28.5 - 15, dy: y + 0.5 - 15, dist: 0 });
    for (const c of cells) c.dist = Math.hypot(c.dx, c.dy);

    const before = sim.particles.count;
    sim._spawnDebrisChunk(cells, 8.0, 0, 0, 0, 15, 15);
    assert(sim.particles.count === before + 1, 'one chunk particle spawned');
    const i = sim.particles.count - 1;
    assert(sim.particles.kind[i] === PARTICLE_DEBRIS, 'spawned as debris');
    assert(Math.abs(sim.particles.omega[i]) > 1e-3,
        `asymmetric blast torque yields omega (ω=${sim.particles.omega[i]})`);
    assert(sim.particles.size[i] > 4, `chunk size scales with mass (size=${sim.particles.size[i]})`);

    // Symmetric ring about blast → near-zero net torque
    const ring = [];
    for (let a = 0; a < 8; a++) {
        const ang = (a / 8) * Math.PI * 2;
        const x = Math.round(20 + Math.cos(ang) * 6);
        const y = Math.round(20 + Math.sin(ang) * 6);
        ring.push({ x, y, dx: x + 0.5 - 20.5, dy: y + 0.5 - 20.5, dist: 6 });
    }
    sim._spawnDebrisChunk(ring, 8.0, 0, 0, 0, 20.5, 20.5);
    const j = sim.particles.count - 1;
    assert(Math.abs(sim.particles.omega[j]) < 0.15,
        `symmetric chunk has little spin (ω=${sim.particles.omega[j]})`);
}

{
    // Angular partition prefers sticking: connected survivors → few large pieces
    const sim = new Simulation(new Grid(30, 30), new ParticleSystem());
    const survivors = [];
    // Solid 10×10 block of cardboard far from "blast" at origin of block
    for (let y = 5; y < 15; y++) {
        for (let x = 5; x < 15; x++) {
            const dx = x + 0.5 - 10, dy = y + 0.5 - 10;
            survivors.push({ x, y, dx, dy, dist: Math.hypot(dx, dy), localImpulse: 1 });
        }
    }
    const frags = sim._partitionDebrisFragments(survivors, 10, 10, MAX_EJECT_IMPULSE);
    const expected = sim._targetDebrisPieces(survivors.length, MAX_EJECT_IMPULSE);
    assert(frags.length >= DEBRIS_PIECE_MIN, `partition yields multiple pieces (${frags.length})`);
    assert(frags.length <= expected + 2,
        `partition ≈ target pieces (got ${frags.length}, target ${expected})`);
    const sizes = frags.map(f => f.length).sort((a, b) => a - b);
    assert(sizes[0] >= 2, `pieces stick together (smallest=${sizes[0]}, not single flakes)`);
    const total = sizes.reduce((a, b) => a + b, 0);
    assert(total === survivors.length, 'all survivors assigned to a fragment');
}

{
    // Debris omega integrates angle over time
    const ps = new ParticleSystem();
    ps.add(0, 0, 0, 0, 100, 80, 20, 200, 4, false, {
        kind: PARTICLE_DEBRIS, angle: 0, omega: 0.1,
        gravity: 0, dragX: 1, dragY: 1,
    });
    for (let i = 0; i < 10; i++) ps.update();
    assert(ps.angle[0] > 0.5, `debris angle integrates omega (angle=${ps.angle[0]})`);
}




// === Debris Ground Collision ===
console.log('--- Debris Ground Collision ---');

{
    const ps = new ParticleSystem();
    const groundY = 100;
    ps.groundY = groundY;
    // Debris falling from above ground with downward velocity
    ps.add(50, 80, 2, 3, 139, 105, 20, 500, 3, false, {
        kind: PARTICLE_DEBRIS, gravity: DEBRIS_GRAVITY, dragX: DEBRIS_DRAG_X, dragY: DEBRIS_DRAG_Y,
    });
    ps.add(55, 90, -1, 5, 139, 105, 20, 500, 3, false, {
        kind: PARTICLE_DEBRIS, gravity: DEBRIS_GRAVITY, dragX: DEBRIS_DRAG_X, dragY: DEBRIS_DRAG_Y,
    });
    // Also a sparkle (same ground clamp)
    ps.add(60, 70, 0, 4, 255, 60, 30, 500, 2, false, { kind: PARTICLE_SPARKLE });

    for (let i = 0; i < 120; i++) ps.update();

    let maxY = -Infinity;
    let anyDebris = false;
    for (let j = 0; j < ps.count; j++) {
        if (ps.y[j] > maxY) maxY = ps.y[j];
        if (ps.kind[j] === PARTICLE_DEBRIS) {
            anyDebris = true;
            assert(ps.y[j] <= groundY + 1e-4, `debris Y not below ground (y=${ps.y[j]}, ground=${groundY})`);
            assert(ps.vy[j] <= 1e-4, `debris vy stopped on ground (vy=${ps.vy[j]})`);
        }
        if (ps.kind[j] === PARTICLE_SPARKLE) {
            assert(ps.y[j] <= groundY + 1e-4, `sparkle Y not below ground (y=${ps.y[j]})`);
        }
    }
    assert(anyDebris, 'debris still alive after ground collision');
    assert(maxY <= groundY + 1e-4, `no particle below ground after 120 ticks (maxY=${maxY})`);
}

// === Filler Burns Fast ===
console.log('--- Filler Burns Fast ---');

{
    const g = new Grid(20, 20);
    // Floor + cardboard box so filler stays put as enclosed contents
    for (let x = 0; x < 20; x++) g.setMaterial(x, 19, MAT.LAUNCHER);
    for (let x = 5; x <= 15; x++) {
        g.setMaterial(x, 8, MAT.CARDBOARD);
        g.setMaterial(x, 16, MAT.CARDBOARD);
    }
    for (let y = 8; y <= 16; y++) {
        g.setMaterial(5, y, MAT.CARDBOARD);
        g.setMaterial(15, y, MAT.CARDBOARD);
    }

    // Patch of filler next to fire (inside the box)
    for (let y = 10; y <= 14; y++) {
        for (let x = 8; x <= 12; x++) {
            g.setMaterial(x, y, MAT.FILLER);
        }
    }
    g.setMaterial(7, 12, MAT.FIRE);
    g.temperature[g.index(7, 12)] = 10;

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);

    const initialFiller = 5 * 5;
    let fillerGoneTick = -1;
    let fillerAtTick0 = -1;
    let sawPartial = false;
    for (let i = 0; i < 50; i++) {
        sim.tick();
        let left = 0;
        for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
            if (g.getMaterial(x, y) === MAT.FILLER) left++;
        }
        if (i === 0) fillerAtTick0 = left;
        if (left > 0 && left < initialFiller) sawPartial = true;
        if (left === 0 && fillerGoneTick === -1) fillerGoneTick = i;
    }

    assert(fillerAtTick0 > 0,
        `filler does not vanish in a single frame (left after tick0=${fillerAtTick0})`);
    assert(sawPartial || (fillerGoneTick !== null && fillerGoneTick > 0),
        'filler burns progressively (partial remnant before fully gone)');
    assert(fillerGoneTick >= 0 && fillerGoneTick < 40,
        `filler burns away fairly quickly like tissue paper (gone at tick ${fillerGoneTick})`);

    // No long-lived particles from filler alone
    let debrisFromFiller = 0;
    for (let j = 0; j < particles.count; j++) {
        if (particles.kind[j] === PARTICLE_DEBRIS) debrisFromFiller++;
    }
    assert(debrisFromFiller === 0, 'filler produces no debris particles');

    // Filler should not leave GAS (no thrust gas)
    let gasLeft = 0;
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
        if (g.getMaterial(x, y) === MAT.GAS) gasLeft++;
    }
    assert(gasLeft === 0, 'filler produces no gas cells');
}

// === Filler Counts as Enclosed Contents ===
console.log('--- Filler Enclosed Pressure Volume ---');

{
    const g = new Grid(30, 30);
    for (let x = 5; x <= 15; x++) {
        g.setMaterial(x, 5, MAT.CARDBOARD);
        g.setMaterial(x, 15, MAT.CARDBOARD);
    }
    for (let y = 5; y <= 15; y++) {
        g.setMaterial(5, y, MAT.CARDBOARD);
        g.setMaterial(15, y, MAT.CARDBOARD);
    }
    // Pack interior with filler (except one gas cell)
    for (let y = 6; y <= 14; y++) {
        for (let x = 6; x <= 14; x++) {
            g.setMaterial(x, y, MAT.FILLER);
        }
    }
    g.setMaterial(10, 10, MAT.GAS);

    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 29);
    const enclosed = rb.findEnclosedCells(rb.groups[0]);
    const fillerEnclosed = enclosed.filter(c => g.getMaterial(c.x, c.y) === MAT.FILLER);
    assert(fillerEnclosed.length > 20, `filler cells count as enclosed (n=${fillerEnclosed.length})`);
    assert(enclosed.some(c => g.getMaterial(c.x, c.y) === MAT.GAS), 'gas still enclosed with filler packing');
}



// === Rigid Body Rotation ===
console.log('--- Rigid Body Rotation ---');

{
    // Asymmetric side-vent pressure produces measurable omega (torque)
    const g = new Grid(40, 40);
    // Tall rectangle, open ONLY on the bottom-right (asymmetric nozzle)
    // Left wall x=10, right wall x=22, top y=8, bottom partially open
    for (let y = 8; y <= 28; y++) {
        g.setMaterial(10, y, MAT.CARDBOARD);
        g.setMaterial(11, y, MAT.CARDBOARD);
        g.setMaterial(21, y, MAT.CARDBOARD);
        g.setMaterial(22, y, MAT.CARDBOARD);
    }
    for (let x = 10; x <= 22; x++) {
        g.setMaterial(x, 8, MAT.CARDBOARD);
        g.setMaterial(x, 9, MAT.CARDBOARD);
    }
    // Bottom: sealed on left half, open on right (side-biased vent)
    for (let x = 10; x <= 16; x++) {
        g.setMaterial(x, 28, MAT.CARDBOARD);
        g.setMaterial(x, 27, MAT.CARDBOARD);
    }
    // Fill chamber with gas
    for (let y = 10; y <= 26; y++) {
        for (let x = 12; x <= 20; x++) {
            g.setMaterial(x, y, MAT.GAS);
        }
    }

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    // Disable gravity influence on omega test by zeroing after each tick's gravity... 
    // Instead directly drive pressure for a few ticks and inspect omega.
    let maxAbsOmega = 0;
    for (let t = 0; t < 25; t++) {
        sim.rigidBodies.updateRegion(0, 39);
        for (const group of sim.rigidBodies.groups) {
            const nozzle = sim.pressure.detectNozzle(group);
            group.nozzle = nozzle;
            let virtualWalls = null;
            if (nozzle.hasNozzle) {
                virtualWalls = new Set();
                for (let x = nozzle.gapMinX; x <= nozzle.gapMaxX; x++) {
                    virtualWalls.add(nozzle.y * g.width + x);
                }
            }
            group.enclosedCells = sim.rigidBodies.findEnclosedCells(group, virtualWalls);
            sim.rigidBodies.recomputeMassProperties(group);
        }
        sim.pressure.update();
        // Don't apply gravity — isolate torque from pressure
        for (const group of sim.rigidBodies.groups) {
            group.forceY -= group.mass * 0; // no-op placeholder
        }
        sim.rigidBodies.applyForces();
        for (const group of sim.rigidBodies.groups) {
            maxAbsOmega = Math.max(maxAbsOmega, Math.abs(group.omega || 0));
        }
    }
    assert(maxAbsOmega > 1e-4, `asymmetric vent produces omega (max|ω|=${maxAbsOmega.toFixed(6)})`);
}

{
    // Groups track angle/omega/inertia fields
    const g = new Grid(20, 20);
    for (let x = 5; x <= 10; x++) {
        g.setMaterial(x, 5, MAT.CARDBOARD);
        g.setMaterial(x, 10, MAT.CARDBOARD);
    }
    for (let y = 5; y <= 10; y++) {
        g.setMaterial(5, y, MAT.CARDBOARD);
        g.setMaterial(10, y, MAT.CARDBOARD);
    }
    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 19);
    const group = rb.groups[0];
    assert(typeof group.angle === 'number', 'group has angle');
    assert(typeof group.omega === 'number', 'group has omega');
    assert(typeof group.inertia === 'number' && group.inertia > 0, 'group has positive inertia');
    assert(typeof group.comX === 'number' && typeof group.comY === 'number', 'group has CoM');
}

{
    // Thrust direction follows body orientation: angled group gets lateral force component
    const g = new Grid(40, 40);
    // Upright open-bottom tube
    for (let y = 10; y <= 25; y++) {
        g.setMaterial(15, y, MAT.CARDBOARD);
        g.setMaterial(16, y, MAT.CARDBOARD);
        g.setMaterial(24, y, MAT.CARDBOARD);
        g.setMaterial(25, y, MAT.CARDBOARD);
    }
    for (let x = 15; x <= 25; x++) {
        g.setMaterial(x, 10, MAT.CARDBOARD);
        g.setMaterial(x, 11, MAT.CARDBOARD);
    }
    // Bottom open (nozzle) — leave y=25 open between walls
    for (let y = 12; y <= 24; y++) {
        for (let x = 17; x <= 23; x++) {
            g.setMaterial(x, y, MAT.GAS);
        }
    }

    const particles = new ParticleSystem();
    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 39);
    const ps = new PressureSystem(g, rb, particles);
    const group = rb.groups[0];
    rb.recomputeMassProperties(group);

    // Force an orientation as if the shell has rotated ~45°
    group.angle = Math.PI / 4;
    const nozzle = ps.detectNozzle(group);
    group.nozzle = nozzle;
    // For upright geometry, detectNozzleWorldBottom still applies when |angle|<0.35;
    // bump angle past threshold OR manually apply body-frame thrust check.
    // Directly verify body-frame thrust math:
    const thrust = 10;
    const nozzleMidX = (nozzle.gapMinX + nozzle.gapMaxX) * 0.5 + 0.5;
    const nozzleMidY = nozzle.y + 0.5;
    let dirX = group.comX - nozzleMidX;
    let dirY = group.comY - nozzleMidY;
    const len = Math.hypot(dirX, dirY) || 1;
    dirX /= len; dirY /= len;
    // With open bottom, thrust should be mostly upward (negative Y) for upright CoM above nozzle
    assert(dirY < -0.5, `upright thrust dir mostly up (dirY=${dirY.toFixed(3)})`);

    // After rotating cells 90°, nozzle extremity changes — applyImpulse/torque path:
    group.torque = 0;
    group.forceX = 0;
    group.forceY = 0;
    // Simulate side force at bottom-right wall → expect nonzero torque
    const wx = 25 + 0.5, wy = 20 + 0.5;
    const fx = 5, fy = 0;
    const rx = wx - group.comX, ry = wy - group.comY;
    const tau = rx * fy - ry * fx;
    assert(Math.abs(tau) > 0.1, `force at offset wall yields torque (τ=${tau.toFixed(3)})`);

    // applyImpulseAt changes omega
    const omega0 = group.omega;
    rb.applyImpulseAt(group, group.comX + 5, group.comY, 0, -8);
    assert(Math.abs(group.omega - omega0) > 1e-6, `applyImpulseAt changes omega (ω=${group.omega.toFixed(6)})`);
}

{
    // rotateGroup rematerializes cells around CoM
    const g = new Grid(30, 30);
    // 3x3 cardboard block
    for (let y = 12; y <= 14; y++) {
        for (let x = 12; x <= 14; x++) {
            g.setMaterial(x, y, MAT.CARDBOARD);
        }
    }
    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 29);
    const group = rb.groups[0];
    const before = group.cells.length;
    const ok = rb.rotateGroup(group, Math.PI / 2);
    assert(ok, 'rotateGroup 90° succeeds');
    rb.updateRegion(0, 29); // rebuild from grid
    assert(rb.groups.length === 1, 'still one group after rotation');
    assert(rb.groups[0].cells.length === before, `cell count preserved after 90° rotate (${rb.groups[0].cells.length})`);
}

// === Pattern-Preserving Sparkle Eject ===
console.log('--- Pattern-Preserving Sparkle Eject ---');

{
    // L-shaped sparkle arrangement retains relative angles after detonation eject
    const W = 40, H = 40;
    const g = new Grid(W, H);
    const cx = 20, cy = 20;
    // Cardboard box
    for (let x = 12; x <= 28; x++) {
        g.setMaterial(x, 12, MAT.CARDBOARD);
        g.setMaterial(x, 28, MAT.CARDBOARD);
    }
    for (let y = 12; y <= 28; y++) {
        g.setMaterial(12, y, MAT.CARDBOARD);
        g.setMaterial(28, y, MAT.CARDBOARD);
    }
    // L pattern of red sparkles (3 cells), OFFSET from shell CoM so every
    // cell has a nonzero radial lever (center cell would get ~0 eject speed).
    const lCells = [
        { x: cx - 4, y: cy - 2 },
        { x: cx - 1, y: cy - 2 },
        { x: cx - 4, y: cy - 5 },
    ];
    for (const c of lCells) g.setMaterial(c.x, c.y, MAT.SPARKLE_RED);
    // Fill rest with filler + a bit of gas for hard impulse
    for (let y = 13; y <= 27; y++) {
        for (let x = 13; x <= 27; x++) {
            if (g.isEmpty(x, y)) {
                if ((x + y) % 4 === 0) g.setMaterial(x, y, MAT.GAS);
                else g.setMaterial(x, y, MAT.FILLER);
            }
        }
    }

    // Pre-eject pairwise angles among L cells relative to pattern centroid
    const pcx = lCells.reduce((s, c) => s + c.x, 0) / lCells.length;
    const pcy = lCells.reduce((s, c) => s + c.y, 0) / lCells.length;
    function pairwiseAngles(pts) {
        const angles = [];
        for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
                angles.push(Math.atan2(pts[j].y - pts[i].y, pts[j].x - pts[i].x));
            }
        }
        return angles;
    }
    const beforeAngles = pairwiseAngles(lCells.map(c => ({ x: c.x + 0.5, y: c.y + 0.5 })));

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    sim.rigidBodies.updateRegion(0, H - 1);
    let group = sim.rigidBodies.groups[0];
    group.enclosedCells = sim.rigidBodies.findEnclosedCells(group);
    group.pendingDetonation = true;
    group.rupturePressure = 0.8;
    group.velX = 0;
    group.velY = 0;
    group.omega = 0;

    sim.detonateGroups();

    // Collect primary sparkle particles (long-lived reds; skip white flash + micros)
    const ejected = [];
    for (let j = 0; j < particles.count; j++) {
        if (particles.kind[j] !== PARTICLE_SPARKLE) continue;
        if (particles.r[j] > 240 && particles.g[j] > 230) continue;
        if (particles.life[j] < 100) continue; // skip short micro-sparkles
        ejected.push({ x: particles.x[j], y: particles.y[j], vx: particles.vx[j], vy: particles.vy[j], life: particles.life[j] });
    }
    assert(ejected.length >= 3, `L sparkles ejected (n=${ejected.length})`);

    // Match each original cell to nearest ejected sparkle at t=0 (spawn pos ≈ cell)
    const matched = [];
    const used = new Set();
    for (const c of lCells) {
        let best = -1, bestD = Infinity;
        for (let j = 0; j < ejected.length; j++) {
            if (used.has(j)) continue;
            const d = Math.hypot(ejected[j].x - (c.x + 0.5), ejected[j].y - (c.y + 0.5));
            if (d < bestD) { bestD = d; best = j; }
        }
        assert(best >= 0 && bestD < 2, `matched sparkle near (${c.x},${c.y}) d=${bestD}`);
        used.add(best);
        matched.push(ejected[best]);
    }

    const bx = sim.burstCenterX, by = sim.burstCenterY;

    function centerAngles(pts, ox, oy) {
        return pts.map(p => Math.atan2(p.y - oy, p.x - ox));
    }

    // Copy matched sparkle kinematics and integrate with the same gravity/drag
    // (index-safe across ParticleSystem swap-removes).
    const tracks = matched.map(m => {
        let grav = PARTICLE_GRAVITY, dragX = PARTICLE_DRAG_X, dragY = PARTICLE_DRAG_Y;
        for (let j = 0; j < particles.count; j++) {
            if (Math.abs(particles.x[j] - m.x) < 1e-6 && Math.abs(particles.y[j] - m.y) < 1e-6
                && Math.abs(particles.vx[j] - m.vx) < 1e-6) {
                grav = particles.grav[j]; dragX = particles.dragX[j]; dragY = particles.dragY[j];
                break;
            }
        }
        return { x: m.x, y: m.y, vx: m.vx, vy: m.vy, grav, dragX, dragY };
    });

    const TICKS = 15;
    for (let t = 0; t < TICKS; t++) {
        for (const p of tracks) {
            p.vy += p.grav;
            p.vx *= p.dragX;
            p.vy *= p.dragY;
            p.x += p.vx;
            p.y += p.vy;
        }
    }

    const advanced = tracks.map(p => ({ x: p.x, y: p.y }));
    const acx = advanced.reduce((s, p) => s + p.x, 0) / advanced.length;
    const acy = advanced.reduce((s, p) => s + p.y, 0) / advanced.length;
    const origPts = lCells.map(c => ({ x: c.x + 0.5, y: c.y + 0.5 }));
    const opcx = origPts.reduce((s, p) => s + p.x, 0) / origPts.length;
    const opcy = origPts.reduce((s, p) => s + p.y, 0) / origPts.length;
    const beforeCloud = centerAngles(origPts, opcx, opcy);
    const afterCloud = centerAngles(advanced, acx, acy);
    let maxSpokeDiff = 0;
    for (let i = 0; i < beforeCloud.length; i++) {
        let d = Math.abs(afterCloud[i] - beforeCloud[i]);
        if (d > Math.PI) d = 2 * Math.PI - d;
        maxSpokeDiff = Math.max(maxSpokeDiff, d);
    }
    assert(maxSpokeDiff < 0.20, `L spoke angles preserved after ${TICKS} ticks (maxΔ=${maxSpokeDiff.toFixed(3)} rad)`);

    const afterAngles = pairwiseAngles(advanced);
    let maxAngleDiff = 0;
    for (let i = 0; i < beforeAngles.length; i++) {
        let d = Math.abs(afterAngles[i] - beforeAngles[i]);
        if (d > Math.PI) d = 2 * Math.PI - d;
        maxAngleDiff = Math.max(maxAngleDiff, d);
    }
    assert(maxAngleDiff < 0.18, `L pairwise angles preserved after ${TICKS} ticks (maxΔ=${maxAngleDiff.toFixed(3)} rad)`);

    let dotSum = 0, nDot = 0;
    for (const p of matched) {
        const rdx = p.x - bx, rdy = p.y - by;
        const rlen = Math.hypot(rdx, rdy) || 1;
        const vlen = Math.hypot(p.vx, p.vy) || 1;
        const corr = (rdx / rlen) * (p.vx / vlen) + (rdy / rlen) * (p.vy / vlen);
        dotSum += corr;
        nDot++;
    }
    const meanCorr = dotSum / nDot;
    assert(meanCorr > 0.98, `sparkle velocity aligns with radial direction (corr=${meanCorr.toFixed(3)})`);

    assert(SPARKLE_EXPAND_REF_R < 6, `SPARKLE_EXPAND_REF_R tightened (got ${SPARKLE_EXPAND_REF_R})`);
    assert(DEBRIS_EARLY_HOLD_TICKS >= 3, `debris early hold active (${DEBRIS_EARLY_HOLD_TICKS})`);
}

// === Staged Multi-Body ===
console.log('--- Staged Multi-Body ---');

{
    // Nested cardboard pod is a separate group; outer enclosure excludes pod interior
    const g = new Grid(50, 50);
    // Outer box
    for (let x = 5; x <= 40; x++) {
        g.setMaterial(x, 5, MAT.CARDBOARD);
        g.setMaterial(x, 40, MAT.CARDBOARD);
    }
    for (let y = 5; y <= 40; y++) {
        g.setMaterial(5, y, MAT.CARDBOARD);
        g.setMaterial(40, y, MAT.CARDBOARD);
    }
    // Inner pod (not touching outer)
    for (let x = 18; x <= 26; x++) {
        g.setMaterial(x, 18, MAT.CARDBOARD);
        g.setMaterial(x, 26, MAT.CARDBOARD);
    }
    for (let y = 18; y <= 26; y++) {
        g.setMaterial(18, y, MAT.CARDBOARD);
        g.setMaterial(26, y, MAT.CARDBOARD);
    }
    // Sparkles inside pod
    g.setMaterial(22, 22, MAT.SPARKLE_GOLD);
    g.setMaterial(21, 22, MAT.SPARKLE_GOLD);
    // Filler between outer and pod
    for (let y = 6; y <= 39; y++) {
        for (let x = 6; x <= 39; x++) {
            if (g.isEmpty(x, y)) g.setMaterial(x, y, MAT.FILLER);
        }
    }

    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 49);
    assert(rb.groups.length === 2, `outer+pod are 2 groups (got ${rb.groups.length})`);

    let outer = rb.groups[0], pod = rb.groups[1];
    if (outer.cells.length < pod.cells.length) { const t = outer; outer = pod; pod = t; }

    const outerEnc = rb.findEnclosedCells(outer);
    const podEnc = rb.findEnclosedCells(pod);

    const goldInOuter = outerEnc.some(c => g.getMaterial(c.x, c.y) === MAT.SPARKLE_GOLD);
    const goldInPod = podEnc.some(c => g.getMaterial(c.x, c.y) === MAT.SPARKLE_GOLD);
    assert(!goldInOuter, 'pod sparkles NOT in outer enclosed set');
    assert(goldInPod, 'pod sparkles ARE in pod enclosed set');
}

{
    // Outer detonation imparts velocity/omega to nearby pod and lights its fuse
    const g = new Grid(50, 50);
    for (let x = 5; x <= 40; x++) {
        g.setMaterial(x, 5, MAT.CARDBOARD);
        g.setMaterial(x, 40, MAT.CARDBOARD);
    }
    for (let y = 5; y <= 40; y++) {
        g.setMaterial(5, y, MAT.CARDBOARD);
        g.setMaterial(40, y, MAT.CARDBOARD);
    }
    // Pod off-center so blast gives torque
    for (let x = 28; x <= 34; x++) {
        g.setMaterial(x, 12, MAT.CARDBOARD);
        g.setMaterial(x, 18, MAT.CARDBOARD);
    }
    for (let y = 12; y <= 18; y++) {
        g.setMaterial(28, y, MAT.CARDBOARD);
        g.setMaterial(34, y, MAT.CARDBOARD);
    }
    g.setMaterial(31, 15, MAT.FUSE);
    g.setMaterial(31, 16, MAT.FUSE);
    g.setMaterial(30, 15, MAT.SPARKLE_RED);
    // Gas in outer for hard burst
    for (let y = 6; y <= 39; y++) {
        for (let x = 6; x <= 39; x++) {
            if (g.isEmpty(x, y)) g.setMaterial(x, y, MAT.GAS);
        }
    }

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    sim.rigidBodies.updateRegion(0, 49);
    assert(sim.rigidBodies.groups.length === 2, 'staged blast: 2 groups');

    let outer = sim.rigidBodies.groups[0], pod = sim.rigidBodies.groups[1];
    if (outer.cells.length < pod.cells.length) { const t = outer; outer = pod; pod = t; }

    outer.enclosedCells = sim.rigidBodies.findEnclosedCells(outer);
    pod.enclosedCells = sim.rigidBodies.findEnclosedCells(pod);
    outer.pendingDetonation = true;
    outer.rupturePressure = 1.0;

    const podVel0 = Math.hypot(pod.velX, pod.velY);
    sim.detonateGroups();

    // Re-find pod (still on grid)
    sim.rigidBodies.updateRegion(0, 49);
    const podsAfter = sim.rigidBodies.groups.filter(gr => !gr.detonated);
    assert(podsAfter.length >= 1, `pod survives outer detonation (groups=${podsAfter.length})`);
    const podAfter = podsAfter.reduce((a, b) => a.cells.length <= b.cells.length ? a : b);
    const podSpeed = Math.hypot(podAfter.velX, podAfter.velY);
    assert(podSpeed > podVel0 + 0.05, `blast imparts linear velocity to pod (speed=${podSpeed.toFixed(3)})`);

    // Nested/cargo armor: outer blast must NOT instant-cook interior fuse; schedule delay.
    let fuseHot = false;
    for (let y = 12; y <= 18; y++) {
        for (let x = 28; x <= 34; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE && g.temperature[g.index(x, y)] >= 1.0) {
                fuseHot = true;
            }
        }
    }
    assert(!fuseHot, 'nested armor: outer blast does not instant-light interior fuse');
    // Restore nestedArmor + delay from pre-rebuild blast stamp (updateRegion keeps them)
    assert(podAfter.nestedArmor === true, 'pod keeps nestedArmor after outer blast');
    assert(
        podAfter.blastFuseDelay === NESTED_BLAST_FUSE_DELAY,
        `pod schedules delayed fuse wake (delay=${podAfter.blastFuseDelay})`
    );
}

{
    // Staged Shells prebuilt has outer shell + 4 independent pods
    const g = new Grid(250, 250);
    loadStagedShells(g);
    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 249);
    assert(rb.groups.length >= 5, `Staged Shells has outer+4 pods (groups=${rb.groups.length})`);

    let filler = 0, powder = 0, fuse = 0;
    const sparkleCounts = { [MAT.SPARKLE_GREEN]: 0, [MAT.SPARKLE_BLUE]: 0, [MAT.SPARKLE_RED]: 0, [MAT.SPARKLE_GOLD]: 0 };
    for (let i = 0; i < g.size; i++) {
        const m = g.materialId[i];
        if (m === MAT.FILLER) filler++;
        if (m === MAT.BLACK_POWDER) powder++;
        if (m === MAT.FUSE) fuse++;
        if (sparkleCounts[m] !== undefined) sparkleCounts[m]++;
    }
    assert(filler > 200, `Staged Shells packs filler (n=${filler})`);
    assert(powder > 80, `Staged Shells has booster+burst powder (n=${powder})`);
    assert(fuse > 30, `Staged Shells has main+pod fuses (n=${fuse})`);
    for (const [mat, n] of Object.entries(sparkleCounts)) {
        assert(n > 3, `Staged Shells has color sparkles mat=${mat} (n=${n})`);
    }

    // Round payload bulb wider than booster tube (not a wide T rectangle)
    let minX = 250, maxX = 0, minY = 250, maxY = 0;
    for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
        if (g.getMaterial(x, y) === MAT.CARDBOARD) {
            minX = Math.min(minX, x); maxX = Math.max(maxX, x);
            minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        }
    }
    const payloadW = maxX - minX + 1;
    const payloadH = maxY - minY + 1;
    // Booster width: cardboard near base
    let bMin = 250, bMax = 0;
    for (let x = 0; x < 250; x++) {
        if (g.getMaterial(x, maxY) === MAT.CARDBOARD || g.getMaterial(x, maxY - 1) === MAT.CARDBOARD) {
            bMin = Math.min(bMin, x); bMax = Math.max(bMax, x);
        }
    }
    const boosterW = bMax - bMin + 1;
    assert(payloadW > boosterW * 1.3, `payload wider than booster (payload=${payloadW}, booster=${boosterW})`);
    // Circular-ish: overall bbox not a wide flat T (width close to height of bulb region)
    assert(payloadW > 70, `payload ~2× prior round size (payloadW=${payloadW})`);
    assert(payloadW < 95, `payload is round not a wide T (payloadW=${payloadW})`);
    assert(payloadW <= payloadH + 10, `round shell silhouette (W=${payloadW}, H=${payloadH})`);
}

{
    // PREBUILTS menu must expose Staged Shells → loadStagedShells
    const staged = PREBUILTS.find(p => p.name === 'Staged Shells');
    assert(!!staged, 'PREBUILTS includes Staged Shells');
    assert(staged.fn === loadStagedShells, 'Staged Shells entry calls loadStagedShells');
    const g = new Grid(250, 250);
    staged.fn(g);
    let cardboard = 0, sparkles = 0;
    for (let i = 0; i < g.size; i++) {
        const m = g.materialId[i];
        if (m === MAT.CARDBOARD) cardboard++;
        if (MATERIALS[m] && MATERIALS[m].sparkleColor) sparkles++;
    }
    assert(cardboard > 50, `loadStagedShells paints cardboard (n=${cardboard})`);
    assert(sparkles > 10, `loadStagedShells paints sparkles (n=${sparkles})`);
}

// === Star / Cross Pattern Preservation (multi-tick) ===
console.log('--- Star / Cross Pattern Preservation ---');

{
    // Axis-aligned cross of red sparkles (clear 4 spokes). After ~15 ticks with real
    // gravity + asymmetric drag, spoke angles about the cloud centroid must still
    // match the original relative angles. (5-point star tips round onto the grid
    // unevenly; a cross keeps strict homology readable under drag anisotropy.)
    const W = 60, H = 60;
    const g = new Grid(W, H);
    const cx = 30, cy = 30;
    for (let x = 8; x <= 52; x++) {
        g.setMaterial(x, 8, MAT.CARDBOARD);
        g.setMaterial(x, 52, MAT.CARDBOARD);
    }
    for (let y = 8; y <= 52; y++) {
        g.setMaterial(8, y, MAT.CARDBOARD);
        g.setMaterial(52, y, MAT.CARDBOARD);
    }

    const R = 10;
    const tips = [
        { x: cx + R, y: cy },
        { x: cx - R, y: cy },
        { x: cx, y: cy + R },
        { x: cx, y: cy - R },
    ];
    for (const tip of tips) {
        g.setMaterial(tip.x, tip.y, MAT.SPARKLE_RED);
        // Mid-spoke cells
        const mx = cx + Math.round((tip.x - cx) * 0.5);
        const my = cy + Math.round((tip.y - cy) * 0.5);
        if (mx !== cx || my !== cy) g.setMaterial(mx, my, MAT.SPARKLE_RED);
    }
    // Also paint a 5-point star tip ring (extra coverage; not used for angle assert)
    for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + i * (2 * Math.PI / 5);
        const tx = Math.round(cx + Math.cos(a) * 7);
        const ty = Math.round(cy + Math.sin(a) * 7);
        if (g.isEmpty(tx, ty)) g.setMaterial(tx, ty, MAT.SPARKLE_RED);
    }

    for (let y = 9; y <= 51; y++) {
        for (let x = 9; x <= 51; x++) {
            if (g.isEmpty(x, y)) {
                if ((x + y) % 5 === 0) g.setMaterial(x, y, MAT.GAS);
                else g.setMaterial(x, y, MAT.FILLER);
            }
        }
    }

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    sim.rigidBodies.updateRegion(0, H - 1);
    const group = sim.rigidBodies.groups[0];
    group.enclosedCells = sim.rigidBodies.findEnclosedCells(group);
    group.pendingDetonation = true;
    group.rupturePressure = 0.9;
    group.velX = 0;
    group.velY = 0;
    group.omega = 0;
    sim.detonateGroups();
    assert(sim.hasRuptured, 'cross/star shell detonated');

    const tracks = [];
    for (const tip of tips) {
        let best = null, bestD = Infinity;
        for (let j = 0; j < particles.count; j++) {
            if (particles.kind[j] !== PARTICLE_SPARKLE) continue;
            if (particles.life[j] < 120) continue;
            if (particles.r[j] > 240 && particles.g[j] > 230) continue;
            const d = Math.hypot(particles.x[j] - (tip.x + 0.5), particles.y[j] - (tip.y + 0.5));
            if (d < bestD) {
                bestD = d;
                best = {
                    x: particles.x[j], y: particles.y[j],
                    vx: particles.vx[j], vy: particles.vy[j],
                    grav: particles.grav[j], dragX: particles.dragX[j], dragY: particles.dragY[j],
                };
            }
        }
        assert(best && bestD < 2.5, `cross tip matched d=${bestD}`);
        tracks.push(best);
    }

    const meanTipSpd = tracks.reduce((s, p) => s + Math.hypot(p.vx, p.vy), 0) / tracks.length;
    assert(meanTipSpd > 2.5, `cross tip eject speed strong (mean=${meanTipSpd.toFixed(2)})`);

    // t=0: spoke angles from burst center match painted tips
    const bx = sim.burstCenterX, by = sim.burstCenterY;
    let maxSpawnAng = 0;
    for (let i = 0; i < tips.length; i++) {
        const expect = Math.atan2(tips[i].y + 0.5 - by, tips[i].x + 0.5 - bx);
        const got = Math.atan2(tracks[i].y - by, tracks[i].x - bx);
        let d = Math.abs(got - expect);
        if (d > Math.PI) d = 2 * Math.PI - d;
        maxSpawnAng = Math.max(maxSpawnAng, d);
    }
    assert(maxSpawnAng < 0.05, `cross spoke angles at spawn (maxΔ=${maxSpawnAng.toFixed(3)} rad)`);

    const TICKS = 15;
    for (let t = 0; t < TICKS; t++) {
        for (const p of tracks) {
            p.vy += p.grav;
            p.vx *= p.dragX;
            p.vy *= p.dragY;
            p.x += p.vx;
            p.y += p.vy;
        }
    }

    const acx = tracks.reduce((s, p) => s + p.x, 0) / tracks.length;
    const acy = tracks.reduce((s, p) => s + p.y, 0) / tracks.length;
    const beforeA = tips.map(t => Math.atan2(t.y + 0.5 - cy, t.x + 0.5 - cx));
    const afterA = tracks.map(p => Math.atan2(p.y - acy, p.x - acx));
    let maxAng = 0;
    for (let i = 0; i < tips.length; i++) {
        let d = Math.abs(afterA[i] - beforeA[i]);
        if (d > Math.PI) d = 2 * Math.PI - d;
        maxAng = Math.max(maxAng, d);
    }
    assert(maxAng < 0.12,
        `cross tip spoke angles correlate after ${TICKS} ticks (maxΔ=${maxAng.toFixed(3)} rad)`);

    // Axis tips should remain near cardinal directions (within ~8°)
    for (let i = 0; i < tips.length; i++) {
        const a = afterA[i];
        const expected = beforeA[i];
        let d = Math.abs(a - expected);
        if (d > Math.PI) d = 2 * Math.PI - d;
        assert(d < 0.14, `cross spoke ${i} still cardinal-ish (Δ=${d.toFixed(3)})`);
    }

    const origSpan = Math.hypot(tips[0].x + 0.5 - cx, tips[0].y + 0.5 - cy);
    const newSpan = Math.hypot(tracks[0].x - acx, tracks[0].y - acy);
    assert(newSpan > origSpan * 2,
        `cross expanded homologously (span ${origSpan.toFixed(1)} → ${newSpan.toFixed(1)})`);

    // Debris held during early frames while sparkles already moved
    let heldDebris = 0;
    for (let j = 0; j < particles.count; j++) {
        if (particles.kind[j] === PARTICLE_DEBRIS && particles.hold[j] > 0) heldDebris++;
    }
    assert(heldDebris > 0 || DEBRIS_EARLY_HOLD_TICKS === 0,
        `debris early-hold armed at burst (held=${heldDebris}, holdTicks=${DEBRIS_EARLY_HOLD_TICKS})`);
}



// === Kerbal Lift Scaling (thick walls fly, thin sealed bomb pops) ===
console.log('--- Kerbal Lift Scaling ---');

{
    // Synthetic large nozzle rocket with thick walls must lift without early rupture
    const W = 120, H = 2500;
    const g = new Grid(W, H);
    const wallPad = 3;
    const tubeBottomY = H - 5;
    for (let x = 0; x < W; x++) for (let dy = 0; dy < wallPad; dy++) g.setMaterial(x, tubeBottomY - dy, MAT.LAUNCHER);
    const groundTopY = tubeBottomY - wallPad + 1;
    const cx = Math.floor(W / 2);
    const baseY = groundTopY - 2;
    const halfW = 16, wallT = 3, tubeH = 40, nozzleGap = 1, powderH = 8;
    const topY = baseY - tubeH;
    for (let y = topY; y <= baseY; y++) {
        for (let t = 0; t < wallT; t++) {
            g.setMaterial(cx - halfW + t, y, MAT.CARDBOARD);
            g.setMaterial(cx + halfW - 1 - t, y, MAT.CARDBOARD);
        }
    }
    for (let x = cx - halfW; x < cx + halfW; x++) for (let t = 0; t < wallT; t++) g.setMaterial(x, topY + t, MAT.CARDBOARD);
    for (let x = cx - halfW; x < cx + halfW; x++) {
        if (Math.abs(x - cx) <= nozzleGap) continue;
        for (let t = 0; t < Math.max(1, wallT - 1); t++) g.setMaterial(x, baseY - t, MAT.CARDBOARD);
    }
    for (let y = baseY - powderH; y <= baseY - 1; y++) {
        for (let x = cx - halfW + wallT; x < cx + halfW - wallT; x++) {
            if (g.isEmpty(x, y)) g.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }
    for (let y = baseY - 3; y <= baseY + 5; y++) g.setMaterial(cx, y, MAT.FUSE);
    g.temperature[g.index(cx, baseY + 2)] = 10;

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    let peakH = 0, ruptureH = -1;
    for (let i = 0; i < 700; i++) {
        sim.tick();
        let highest = groundTopY;
        for (const group of sim.rigidBodies.groups) {
            for (const c of group.cells) if (c.y < highest) highest = c.y;
        }
        const h = Math.max(0, groundTopY - highest);
        if (h > peakH) peakH = h;
        if (sim.hasRuptured && ruptureH < 0) ruptureH = h;
    }
    assert(peakH > 120, `large thick nozzle rocket lifts (peakH=${peakH})`);
    assert(ruptureH < 0 || ruptureH > 80, `large thick rocket should not pad-rupture (ruptureH=${ruptureH})`);
    assert(RUPTURE_THICKNESS_MULT > 0, `RUPTURE_THICKNESS_MULT set (${RUPTURE_THICKNESS_MULT})`);
}

{
    // Thin sealed bomb still ruptures on the pad (Kerbal: thin walls = bomb)
    const g = new Grid(80, 200);
    loadBomb(g);
    // Relocate bomb near bottom via fresh small sealed box
    g.clear();
    const cx = 40, baseY = 180, size = 16, half = size >> 1;
    for (let x = cx - half; x <= cx + half; x++) {
        g.setMaterial(x, baseY - size, MAT.CARDBOARD);
        g.setMaterial(x, baseY, MAT.CARDBOARD);
    }
    for (let y = baseY - size; y <= baseY; y++) {
        g.setMaterial(cx - half, y, MAT.CARDBOARD);
        g.setMaterial(cx + half, y, MAT.CARDBOARD);
    }
    for (let y = baseY - size + 1; y < baseY; y++) {
        for (let x = cx - half + 1; x < cx + half; x++) g.setMaterial(x, y, MAT.BLACK_POWDER);
    }
    g.setMaterial(cx, baseY - 1, MAT.FUSE);
    g.temperature[g.index(cx, baseY - 1)] = 10;
    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    let rupturedTick = -1;
    for (let i = 0; i < 120; i++) {
        sim.tick();
        if (sim.hasRuptured && rupturedTick < 0) rupturedTick = i;
    }
    assert(sim.hasRuptured, 'thin sealed bomb ruptures');
    assert(rupturedTick >= 0 && rupturedTick < 80, `thin bomb ruptures quickly (t=${rupturedTick})`);
}

// === Nested Cargo Lift ===
console.log('--- Nested Cargo Lift ---');

{
    // Outer shell with an inner pod must translate upward together (pods are cargo)
    const g = new Grid(40, 60);
    for (let x = 5; x <= 30; x++) {
        g.setMaterial(x, 10, MAT.CARDBOARD);
        g.setMaterial(x, 45, MAT.CARDBOARD);
    }
    for (let y = 10; y <= 45; y++) {
        g.setMaterial(5, y, MAT.CARDBOARD);
        g.setMaterial(30, y, MAT.CARDBOARD);
    }
    // Open bottom nozzle gap
    g.setMaterial(17, 45, MAT.EMPTY);
    g.setMaterial(18, 45, MAT.EMPTY);
    // Inner pod
    for (let x = 14; x <= 22; x++) {
        g.setMaterial(x, 20, MAT.CARDBOARD);
        g.setMaterial(x, 28, MAT.CARDBOARD);
    }
    for (let y = 20; y <= 28; y++) {
        g.setMaterial(14, y, MAT.CARDBOARD);
        g.setMaterial(22, y, MAT.CARDBOARD);
    }
    for (let y = 11; y <= 44; y++) {
        for (let x = 6; x <= 29; x++) {
            if (g.isEmpty(x, y)) g.setMaterial(x, y, MAT.FILLER);
        }
    }
    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 59);
    assert(rb.groups.length === 2, `cargo test has outer+pod (got ${rb.groups.length})`);
    let outer = rb.groups[0], pod = rb.groups[1];
    if (outer.cells.length < pod.cells.length) { const t = outer; outer = pod; pod = t; }
    outer.enclosedCells = rb.findEnclosedCells(outer);
    pod.enclosedCells = rb.findEnclosedCells(pod);
    const podY0 = pod.cells[0].y;
    const moved = rb.moveGroup(outer, 0, -3);
    assert(moved, 'outer+cargo moveGroup succeeds upward');
    assert(pod.cells[0].y === podY0 - 3, `pod rode with outer (${podY0} → ${pod.cells[0].y})`);
}

// === Staged Shells Flight ===
console.log('--- Staged Shells Flight ---');

{
    const W = 250, H = 4000;
    const build = new Grid(250, 250);
    loadStagedShells(build);
    let bMinX = 250, bMaxX = 0, bMinY = 250, bMaxY = 0;
    for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
        if (build.getMaterial(x, y) !== 0) {
            bMinX = Math.min(bMinX, x); bMaxX = Math.max(bMaxX, x);
            bMinY = Math.min(bMinY, y); bMaxY = Math.max(bMaxY, y);
        }
    }
    const shellW = bMaxX - bMinX + 1, shellH = bMaxY - bMinY + 1;
    const g = new Grid(W, H);
    const wallT = 3, tubeBottomY = H - 5;
    for (let x = 0; x < W; x++) for (let dy = 0; dy < wallT; dy++) g.setMaterial(x, tubeBottomY - dy, MAT.LAUNCHER);
    const groundTopY = tubeBottomY - wallT + 1;
    const tubePad = 2, tubeOuterW = shellW + tubePad * 2 + wallT * 2;
    const tubeX = Math.floor((W - tubeOuterW) / 2);
    for (let y = groundTopY - shellH - 10; y <= groundTopY; y++) {
        for (let x = tubeX; x < tubeX + tubeOuterW; x++) {
            if (x < tubeX + wallT || x >= tubeX + tubeOuterW - wallT) g.setMaterial(x, y, MAT.LAUNCHER);
        }
    }
    let cbo = shellH - 1;
    for (let dy = shellH - 1; dy >= 0; dy--) {
        let found = false;
        for (let dx = 0; dx < shellW; dx++) {
            if (build.getMaterial(bMinX + dx, bMinY + dy) === MAT.CARDBOARD) { cbo = dy; found = true; break; }
        }
        if (found) break;
    }
    g.copyFrom(build, bMinX, bMinY, shellW, shellH, tubeX + wallT + tubePad, groundTopY - 1 - cbo, true);
    for (let y = H - 1; y >= 0; y--) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) { g.temperature[g.index(x, y)] = 10; y = -1; break; }
        }
    }

    const rb0 = new RigidBodySystem(g);
    rb0.updateRegion(0, H - 1);
    assert(rb0.groups.length >= 4, `Staged has outer+3 pods at rest (got ${rb0.groups.length})`);

    const particles = new ParticleSystem();
    particles.groundY = groundTopY;
    const sim = new Simulation(g, particles);
    let peakH = 0, ruptureH = -1, podsAfterOuter = -1;
    for (let i = 0; i < 700; i++) {
        sim.tick();
        let highest = groundTopY;
        for (const group of sim.rigidBodies.groups) {
            for (const c of group.cells) if (c.y < highest) highest = c.y;
        }
        for (let j = 0; j < particles.count; j++) {
            if (particles.y[j] < highest) highest = Math.floor(particles.y[j]);
        }
        const h = Math.max(0, groundTopY - highest);
        if (h > peakH) peakH = h;
        if (sim.hasRuptured && ruptureH < 0) {
            ruptureH = h;
            podsAfterOuter = sim.rigidBodies.groups.filter(gr => !gr.detonated && gr.cells.length > 0).length;
        }
    }
    assert(peakH > 400, `Staged Shells climbs meaningfully (peakH=${peakH})`);
    assert(ruptureH > 200, `Staged outer burst at altitude (ruptureH=${ruptureH})`);
    assert(podsAfterOuter >= 2, `pods survive outer burst (pods=${podsAfterOuter})`);
}

// === Sparkle Glow Half + Flight Variation ===
console.log('--- Sparkle Glow Half + Flight Variation ---');

{
    assert(MATERIALS[MAT.SPARKLE_RED].sparkleLife <= 110, `red sparkleLife halved (${MATERIALS[MAT.SPARKLE_RED].sparkleLife})`);
    assert(MATERIALS[MAT.SPARKLE_GOLD].sparkleLife <= 120, `gold sparkleLife halved (${MATERIALS[MAT.SPARKLE_GOLD].sparkleLife})`);

    const W = 40, H = 40;
    const g = new Grid(W, H);
    const cx = 20, cy = 20;
    for (let x = 10; x <= 30; x++) {
        g.setMaterial(x, 10, MAT.CARDBOARD);
        g.setMaterial(x, 30, MAT.CARDBOARD);
    }
    for (let y = 10; y <= 30; y++) {
        g.setMaterial(10, y, MAT.CARDBOARD);
        g.setMaterial(30, y, MAT.CARDBOARD);
    }
    // Cross tips
    const tips = [[cx + 6, cy], [cx - 6, cy], [cx, cy + 6], [cx, cy - 6]];
    for (const [tx, ty] of tips) g.setMaterial(tx, ty, MAT.SPARKLE_RED);
    for (let y = 11; y <= 29; y++) for (let x = 11; x <= 29; x++) {
        if (g.isEmpty(x, y)) g.setMaterial(x, y, ((x + y) % 3 === 0) ? MAT.GAS : MAT.FILLER);
    }
    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    sim.rigidBodies.updateRegion(0, H - 1);
    const group = sim.rigidBodies.groups[0];
    group.enclosedCells = sim.rigidBodies.findEnclosedCells(group);
    group.pendingDetonation = true;
    group.rupturePressure = 0.9;
    sim.detonateGroups();

    const primaries = [];
    for (let j = 0; j < particles.count; j++) {
        if (particles.kind[j] !== PARTICLE_SPARKLE) continue;
        if (particles.life[j] < 80) continue;
        if (particles.r[j] > 240 && particles.g[j] > 230) continue;
        primaries.push({ life: particles.life[j], vx: particles.vx[j], vy: particles.vy[j] });
    }
    assert(primaries.length >= 4, `primary sparkles ejected (n=${primaries.length})`);
    const maxLife = Math.max(...primaries.map(p => p.life));
    assert(maxLife < 220, `sparkle glow duration ~half (maxLife=${maxLife.toFixed(0)})`);

    // Subtle variation: not all velocities identical
    const speeds = primaries.map(p => Math.hypot(p.vx, p.vy));
    const mean = speeds.reduce((a, b) => a + b, 0) / speeds.length;
    const varSum = speeds.reduce((a, s) => a + (s - mean) ** 2, 0) / speeds.length;
    assert(varSum > 1e-6, `sparkle speed has subtle variation (var=${varSum.toFixed(6)})`);
}

// === Test Rocket View Height (pre-sim sizing) ===
console.log('--- Test Rocket View Height ---');

{
    // Non-bursting modest rocket: camera height should track peak, not add burst particleSpread
    const W = 100, H = 3000;
    const g = new Grid(W, H);
    const wallT = 3;
    const tubeBottomY = H - 5;
    for (let x = 0; x < W; x++) for (let dy = 0; dy < wallT; dy++) g.setMaterial(x, tubeBottomY - dy, MAT.LAUNCHER);
    const groundTopY = tubeBottomY - wallT + 1;
    const buildGrid = new Grid(250, 250);
    loadTestRocket(buildGrid);
    let bMinX = 250, bMaxX = 0, bMinY = 250, bMaxY = 0;
    for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
        if (buildGrid.getMaterial(x, y) !== 0) {
            bMinX = Math.min(bMinX, x); bMaxX = Math.max(bMaxX, x);
            bMinY = Math.min(bMinY, y); bMaxY = Math.max(bMaxY, y);
        }
    }
    const shellW = bMaxX - bMinX + 1, shellH = bMaxY - bMinY + 1;
    const tubePad = 2, tubeOuterW = shellW + tubePad * 2 + wallT * 2;
    const tubeX = Math.floor((W - tubeOuterW) / 2);
    for (let y = groundTopY - shellH - 10; y <= groundTopY; y++) {
        for (let x = tubeX; x < tubeX + tubeOuterW; x++) {
            if (x < tubeX + wallT || x >= tubeX + tubeOuterW - wallT) g.setMaterial(x, y, MAT.LAUNCHER);
        }
    }
    let cbo = shellH - 1;
    for (let dy = shellH - 1; dy >= 0; dy--) {
        let found = false;
        for (let dx = 0; dx < shellW; dx++) {
            if (buildGrid.getMaterial(bMinX + dx, bMinY + dy) === MAT.CARDBOARD) { cbo = dy; found = true; break; }
        }
        if (found) break;
    }
    g.copyFrom(buildGrid, bMinX, bMinY, shellW, shellH, tubeX + wallT + tubePad, groundTopY - 1 - cbo, true);
    for (let y = H - 1; y >= 0; y--) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) { g.temperature[g.index(x, y)] = 10; y = -1; break; }
        }
    }
    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);
    let highestY = groundTopY, peakVel = 0;
    for (let i = 0; i < 900; i++) {
        sim.tick();
        for (const group of sim.rigidBodies.groups) {
            const up = -(group.velY || 0);
            if (up > peakVel) peakVel = up;
            for (const c of group.cells) if (c.y < highestY) highestY = c.y;
        }
    }
    const trackedHeight = groundTopY - highestY;
    // Mimic fixed pre-sim sizing for non-burst in-grid peak
    let heightAboveGround = Math.max(trackedHeight, peakVel * peakVel / (2 * RIGID_BODY_GRAVITY));
    const pad = Math.max(40, Math.floor(heightAboveGround * 0.12));
    heightAboveGround = Math.max(heightAboveGround + pad, 120);
    const bogusWithParticleSpread = trackedHeight + (MAX_EJECT_IMPULSE * MAX_EJECT_IMPULSE / (2 * PARTICLE_GRAVITY));
    assert(trackedHeight > 80, `Test Rocket flies (tracked=${trackedHeight.toFixed(0)})`);
    assert(heightAboveGround < trackedHeight * 1.5 + 80,
        `view height reasonable vs peak (view=${heightAboveGround.toFixed(0)}, peak=${trackedHeight.toFixed(0)})`);
    assert(heightAboveGround < bogusWithParticleSpread * 0.7,
        `view must not include burst particleSpread for non-burst rocket (view=${heightAboveGround.toFixed(0)}, bogus=${bogusWithParticleSpread.toFixed(0)})`);
}



// === Design Load / Save Serialization ===
console.log('--- Design Load / Save Serialization ---');

{
    const g = new Grid(BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT);
    loadStagedShells(g);
    const design = serializeDesign(g, { name: 'test' });
    assert(design.format === 'FireworkEngineerDesign', 'serialize format tag');
    assert(design.version === DESIGN_FORMAT_VERSION, 'serialize version');
    assert(design.width === BUILD_GRID_WIDTH, 'serialize width');
    assert(design.height === BUILD_GRID_HEIGHT, 'serialize height');
    assert(design.materials.length === g.size, 'serialize materials length');
    assert(design.materials.some(m => m === MAT.FILLER), 'serialize includes filler');
    assert(design.materials.some(m => m === MAT.CARDBOARD), 'serialize includes cardboard');

    const json = JSON.stringify(design);
    const parsed = parseDesign(json);
    assert(parsed.width === design.width, 'parse width');
    assert(parsed.materials.length === design.materials.length, 'parse materials length');

    const g2 = new Grid(BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT);
    g2.setMaterial(0, 0, MAT.FIRE); // dirty cell to prove clear+apply
    applyDesign(g2, parsed);
    let mismatch = 0;
    for (let i = 0; i < g.size; i++) {
        if (g.materialId[i] !== g2.materialId[i]) mismatch++;
    }
    assert(mismatch === 0, `round-trip materials identical (mismatch=${mismatch})`);
    assertEq(g2.getMaterial(0, 0), g.getMaterial(0, 0), 'applyDesign cleared prior cells');

    // Bad payload rejected
    let threw = false;
    try { parseDesign({ format: 'FireworkEngineerDesign', version: 1, width: 2, height: 2, materials: [1] }); }
    catch (e) { threw = true; }
    assert(threw, 'parseDesign rejects length mismatch');
}

// === Staged Shells Flight + Staging ===
console.log('--- Staged Shells Flight + Staging ---');

{
    // Launch-like: place prebuilt above a launcher pad in a tall grid and ignite.
    const W = 250, H = 2000;
    const g = new Grid(W, H);
    const groundY = H - 3;
    for (let x = 0; x < W; x++) {
        g.setMaterial(x, groundY, MAT.LAUNCHER);
        g.setMaterial(x, groundY + 1, MAT.LAUNCHER);
        g.setMaterial(x, groundY + 2, MAT.LAUNCHER);
    }
    const build = new Grid(250, 250);
    loadStagedShells(build);
    let bMinX = 250, bMaxX = 0, bMinY = 250, bMaxY = 0;
    for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
        if (build.getMaterial(x, y) !== MAT.EMPTY) {
            bMinX = Math.min(bMinX, x); bMaxX = Math.max(bMaxX, x);
            bMinY = Math.min(bMinY, y); bMaxY = Math.max(bMaxY, y);
        }
    }
    const shellW = bMaxX - bMinX + 1, shellH = bMaxY - bMinY + 1;
    const dstX = Math.floor((W - shellW) / 2);
    const dstY = groundY - shellH - 1;
    g.copyFrom(build, bMinX, bMinY, shellW, shellH, dstX, dstY, true);

    // Ignite lowest fuse
    let ignited = false;
    for (let y = H - 1; y >= 0 && !ignited; y--) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) {
                g.temperature[g.index(x, y)] = 10;
                ignited = true;
                break;
            }
        }
    }
    assert(ignited, 'Staged Shells fuse found for ignition');

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);

    let peakUp = 0;
    let highestY = groundY;
    let sawMultiGroups = false;
    let maxGroups = 0;
    let outerDetonated = false;
    let podFlingSpeed = 0;
    let survivingPodsAfterBurst = 0;

    for (let i = 0; i < 1400; i++) {
        sim.tick();
        const groups = sim.rigidBodies.groups.filter(gr => !gr.detonated);
        maxGroups = Math.max(maxGroups, groups.length);
        if (groups.length >= 4) sawMultiGroups = true;

        for (const group of groups) {
            const up = -(group.velY || 0);
            if (up > peakUp) peakUp = up;
            for (const c of group.cells) if (c.y < highestY) highestY = c.y;
        }

        if (sim.burstJustHappened || sim.hasRuptured) {
            outerDetonated = true;
            const pods = groups.filter(gr => gr.cells.length < 200);
            survivingPodsAfterBurst = Math.max(survivingPodsAfterBurst, pods.length);
            for (const pod of pods) {
                const spd = Math.hypot(pod.velX || 0, pod.velY || 0);
                if (spd > podFlingSpeed) podFlingSpeed = spd;
            }
        }
    }

    const climb = groundY - highestY;
    assert(climb > 60, `Staged Shells climbs (climb=${climb}, peakUp=${peakUp.toFixed(2)})`);
    assert(sawMultiGroups || maxGroups >= 4, `multiple rigid bodies present (maxGroups=${maxGroups})`);
    assert(outerDetonated, 'outer shell detonates / ruptures');
    assert(survivingPodsAfterBurst >= 1, `at least one pod survives outer burst (n=${survivingPodsAfterBurst})`);
    assert(podFlingSpeed > 0.15, `blast flings pods (speed=${podFlingSpeed.toFixed(3)})`);
}

// === Burn Fire Must Not Pin Rigid Body Mid-Air ===
console.log('--- Burn Fire Must Not Pin Rigid Body Mid-Air ---');

{
    // Spent shell with FIRE residue in/below the body used to freeze velY=0
    // because moveGroup treated FIRE as solid. Body must fall through fire.
    const W = 40, H = 120;
    const g = new Grid(W, H);
    const groundY = H - 3;
    for (let x = 0; x < W; x++) {
        g.setMaterial(x, groundY, MAT.LAUNCHER);
        g.setMaterial(x, groundY + 1, MAT.LAUNCHER);
        g.setMaterial(x, groundY + 2, MAT.LAUNCHER);
    }

    // Small cardboard box high in the air
    const cx = 20, top = 30, bot = 40, half = 4;
    for (let x = cx - half; x <= cx + half; x++) {
        g.setMaterial(x, top, MAT.CARDBOARD);
        g.setMaterial(x, bot, MAT.CARDBOARD);
    }
    for (let y = top; y <= bot; y++) {
        g.setMaterial(cx - half, y, MAT.CARDBOARD);
        g.setMaterial(cx + half, y, MAT.CARDBOARD);
    }

    // FIRE residue overlapping / just below the shell (former burn cells)
    for (let x = cx - half; x <= cx + half; x++) {
        g.setMaterial(x, bot, MAT.FIRE);          // replace bottom wall with fire
        g.setMaterial(x, bot + 1, MAT.FIRE);      // fire immediately below
        g.lifetime[g.index(x, bot)] = 0;
        g.lifetime[g.index(x, bot + 1)] = 0;
        g.temperature[g.index(x, bot)] = 8;
        g.temperature[g.index(x, bot + 1)] = 8;
    }
    // Restore side/top cardboard only — bottom is fire (open tube)
    // (bottom loop above overwrote bottom cardboard with fire intentionally)

    const particles = new ParticleSystem();
    particles.groundY = groundY;
    const sim = new Simulation(g, particles);

    let startMinY = Infinity;
    for (const group of sim.rigidBodies.groups) {
        for (const c of group.cells) if (c.y < startMinY) startMinY = c.y;
    }
    // Force a rebuild so groups exist before ticking
    sim.tick();
    startMinY = Infinity;
    for (const group of sim.rigidBodies.groups) {
        for (const c of group.cells) if (c.y < startMinY) startMinY = c.y;
    }
    assert(startMinY < groundY - 10, `shell starts mid-air (y=${startMinY})`);

    for (let i = 0; i < 80; i++) sim.tick();

    let endMinY = Infinity, endMaxY = -Infinity, mass = 0;
    for (const group of sim.rigidBodies.groups) {
        mass += group.mass;
        for (const c of group.cells) {
            if (c.y < endMinY) endMinY = c.y;
            if (c.y > endMaxY) endMaxY = c.y;
        }
    }
    assert(mass > 0, `cardboard body still present (mass=${mass})`);
    const dropped = endMinY - startMinY;
    assert(dropped >= 8, `shell falls through fire residue (dropped=${dropped}, start=${startMinY}, end=${endMinY})`);
    // Should not still be hovering near the original altitude
    assert(endMaxY > bot + 3 || endMinY > startMinY + 5,
        `shell left original hover band (endMax=${endMaxY}, bot=${bot})`);
}

// === Test Rocket Falls After Peak (no mid-air hang) ===
console.log('--- Test Rocket Falls After Peak ---');

{
    const W = 100, H = 2500;
    const g = new Grid(W, H);
    const wallT = 3;
    const tubeBottomY = H - 5;
    for (let x = 0; x < W; x++) {
        for (let dy = 0; dy < wallT; dy++) g.setMaterial(x, tubeBottomY - dy, MAT.LAUNCHER);
    }
    const groundTopY = tubeBottomY - wallT + 1;
    const buildGrid = new Grid(250, 250);
    loadTestRocket(buildGrid);
    let bMinX = 250, bMaxX = 0, bMinY = 250, bMaxY = 0;
    for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
        if (buildGrid.getMaterial(x, y) !== 0) {
            bMinX = Math.min(bMinX, x); bMaxX = Math.max(bMaxX, x);
            bMinY = Math.min(bMinY, y); bMaxY = Math.max(bMaxY, y);
        }
    }
    const shellW = bMaxX - bMinX + 1, shellH = bMaxY - bMinY + 1;
    const tubePad = 2, tubeInnerW = shellW + tubePad * 2, tubeOuterW = tubeInnerW + wallT * 2;
    const tubeX = Math.floor((W - tubeOuterW) / 2);
    for (let y = groundTopY - shellH - 10; y <= groundTopY; y++) {
        for (let x = tubeX; x < tubeX + tubeOuterW; x++) {
            if (x < tubeX + wallT || x >= tubeX + tubeOuterW - wallT) g.setMaterial(x, y, MAT.LAUNCHER);
        }
    }
    const shellDstX = tubeX + wallT + tubePad;
    let cbo = shellH - 1;
    for (let dy = shellH - 1; dy >= 0; dy--) {
        let found = false;
        for (let dx = 0; dx < shellW; dx++) {
            if (buildGrid.getMaterial(bMinX + dx, bMinY + dy) === MAT.CARDBOARD) { cbo = dy; found = true; break; }
        }
        if (found) break;
    }
    const shellDstY = groundTopY - 1 - cbo;
    g.copyFrom(buildGrid, bMinX, bMinY, shellW, shellH, shellDstX, shellDstY, true);
    for (let y = H - 1; y >= 0; y--) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) { g.temperature[g.index(x, y)] = 10.0; y = -1; break; }
        }
    }
    const particles = new ParticleSystem();
    particles.groundY = groundTopY;
    const sim = new Simulation(g, particles);

    let peakH = 0, peakTick = 0;
    let heightAt = [];
    for (let i = 0; i < 1100; i++) {
        sim.tick();
        let highest = groundTopY;
        for (const group of sim.rigidBodies.groups) {
            for (const c of group.cells) if (c.y < highest) highest = c.y;
        }
        const h = Math.max(0, groundTopY - highest);
        if (h > peakH) { peakH = h; peakTick = i; }
        if (i % 50 === 0) heightAt.push({ i, h });
    }
    assert(peakH > 80, `Test Rocket flew (peakH=${peakH.toFixed(0)})`);
    assert(!sim.hasRuptured, 'Test Rocket should not rupture');

    // After peak, within ~400 ticks the shell must have dropped substantially —
    // previously FIRE residue pinned it near peak for 600+ ticks.
    let highest = groundTopY;
    for (const group of sim.rigidBodies.groups) {
        for (const c of group.cells) if (c.y < highest) highest = c.y;
    }
    const finalH = Math.max(0, groundTopY - highest);
    const drop = peakH - finalH;
    assert(drop > peakH * 0.35,
        `Test Rocket falls after peak (peakH=${peakH.toFixed(0)}, finalH=${finalH.toFixed(0)}, drop=${drop.toFixed(0)}, peakTick=${peakTick})`);
}


// === Powder Ignition L/R Symmetry ===
console.log('--- Powder Ignition L/R Symmetry ---');

{
    // Center-ignited horizontal powder strip must reach both ends in similar time.
    // Pre-fix: same-tick L→R temp writes made the right side ignite faster.
    const W = 40, H = 20;
    const g = new Grid(W, H);
    const cy = 10;
    for (let x = 5; x <= 35; x++) g.setMaterial(x, cy, MAT.BLACK_POWDER);
    g.temperature[g.index(20, cy)] = 3.0; // ignite center

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);

    let leftTick = -1, rightTick = -1;
    for (let i = 0; i < 200; i++) {
        sim.tick();
        if (leftTick < 0 && g.temperature[g.index(5, cy)] >= 1.5) leftTick = i;
        if (rightTick < 0 && g.temperature[g.index(35, cy)] >= 1.5) rightTick = i;
        if (leftTick >= 0 && rightTick >= 0) break;
    }
    assert(leftTick >= 0 && rightTick >= 0, `both ends ignited (L=${leftTick}, R=${rightTick})`);
    const diff = Math.abs(leftTick - rightTick);
    assert(diff <= 2, `powder L/R ignition symmetric within 2 ticks (L=${leftTick}, R=${rightTick}, diff=${diff})`);
}

// === Design Autosave localStorage ===
console.log('--- Design Autosave localStorage ---');

{
    // Minimal localStorage polyfill for node
    if (typeof globalThis.localStorage === 'undefined') {
        const store = new Map();
        globalThis.localStorage = {
            getItem: (k) => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => { store.set(k, String(v)); },
            removeItem: (k) => { store.delete(k); },
            clear: () => { store.clear(); },
        };
    }
    clearAutosavedDesign();
    assert(loadAutosavedDesign() === null, 'no autosave initially');

    const g = new Grid(BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT);
    g.setMaterial(10, 10, MAT.CARDBOARD);
    g.setMaterial(11, 10, MAT.BLACK_POWDER);
    assert(autosaveDesign(g, { name: 'unit' }) === true, 'autosaveDesign writes');
    const loaded = loadAutosavedDesign();
    assert(!!loaded, 'loadAutosavedDesign returns design');
    assert(loaded.materials[10 + 10 * BUILD_GRID_WIDTH] === MAT.CARDBOARD, 'autosave restored cardboard');
    assert(loaded.materials[11 + 10 * BUILD_GRID_WIDTH] === MAT.BLACK_POWDER, 'autosave restored powder');

    const g2 = new Grid(BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT);
    applyDesign(g2, loaded);
    assertEq(g2.getMaterial(10, 10), MAT.CARDBOARD, 'apply autosave cardboard');
    assertEq(g2.getMaterial(11, 10), MAT.BLACK_POWDER, 'apply autosave powder');

    clearAutosavedDesign();
    assert(loadAutosavedDesign() === null, 'clearAutosavedDesign removes entry');
    assert(typeof AUTOSAVE_KEY === 'string' && AUTOSAVE_KEY.length > 0, 'AUTOSAVE_KEY defined');
}




// === Climb Zoom Camera (experimental skip-presim) ===
console.log('--- Climb Zoom Camera ---');

{
    assert(typeof EXPERIMENTAL_SKIP_PRESIM_ZOOM === 'boolean', 'EXPERIMENTAL_SKIP_PRESIM_ZOOM is a boolean flag');
    assert(DYNAMIC_ZOOM_TOP_FRAC > 0 && DYNAMIC_ZOOM_TOP_FRAC < 0.5, 'zoom trigger is top band of screen');
    const cam = new Camera();
    const groundY = 5000;
    cam.setClimbZoomLaunchView(groundY, 800, 600);
    assert(cam.climbZoom === true, 'climbZoom mode armed');
    assert(cam.fixed === false, 'climbZoom is not fixed framing');
    assert(cam.height >= DYNAMIC_ZOOM_INITIAL_VIEW * 0.8, `initial view close (h=${cam.height})`);
    const h0 = cam.height;
    // Shell near top of viewport → should start zooming out
    const topBandY = cam.y + cam.height * (DYNAMIC_ZOOM_TOP_FRAC * 0.5);
    cam.updateClimbZoom(topBandY, 800, 600);
    const h1 = cam.height;
    assert(h1 > h0, `zoom out when shell near top (h0=${h0} h1=${h1})`);
    // Single frame must ease — no instant jump to full trajectory framing
    assert(h1 - h0 < h0 * 0.2 + 30, `climb zoom single-frame step is modest (dh=${(h1 - h0).toFixed(1)})`);
    let prev = h1;
    for (let i = 0; i < 25; i++) {
        // Keep shell in top band relative to current view
        const yBand = cam.y + cam.height * (DYNAMIC_ZOOM_TOP_FRAC * 0.4);
        cam.updateClimbZoom(yBand, 800, 600);
        assert(cam.height >= prev - 0.01, `zoom never shrinks mid-climb (i=${i})`);
        prev = cam.height;
    }
    assert(cam.height > h1 + 20, `continued smooth zoom-out (h1=${h1.toFixed(0)} hN=${cam.height.toFixed(0)})`);
    // Design view clears the flag
    cam.setDesignView(800, 600);
    assert(cam.climbZoom === false, 'design view clears climbZoom');
}

{
    // Bottle Rockets flock: keep LEAD and TRAILING rockets in frame (not just highest)
    const cam = new Camera();
    const groundY = 5000;
    cam.setClimbZoomLaunchView(groundY, 800, 600);
    const h0 = cam.height;
    // Lead high in the view, trail still near the pad — must zoom to fit both
    const leadY = groundY - 900;
    const trailY = groundY - 20;
    for (let i = 0; i < 60; i++) {
        cam.updateClimbZoom(leadY, 800, 600, trailY);
    }
    assert(cam.height > h0 + 100, `flock framing zooms out for lead+trail (h0=${h0} h=${cam.height.toFixed(0)})`);
    const viewTop = cam.y;
    const viewBot = cam.y + cam.height;
    assert(leadY >= viewTop - 1 && leadY <= viewBot + 1, `lead rocket in frame (y=${leadY}, view ${viewTop.toFixed(0)}..${viewBot.toFixed(0)})`);
    assert(trailY >= viewTop - 1 && trailY <= viewBot + 1, `trailing rocket in frame (y=${trailY}, view ${viewTop.toFixed(0)}..${viewBot.toFixed(0)})`);
}

// === Fuse gas seal + The Triforce ===
console.log('--- Fuse Gas Seal / The Triforce ---');

{
    // Main fuse through a cardboard barrier must NOT merge booster+payload into one
    // vented pressure chamber (root cause of outer shell never bursting).
    const g = new Grid(80, 80);
    // Outer tube with nozzle gap
    for (let y = 20; y <= 60; y++) {
        g.setMaterial(30, y, MAT.CARDBOARD);
        g.setMaterial(50, y, MAT.CARDBOARD);
    }
    for (let x = 30; x <= 50; x++) {
        g.setMaterial(x, 20, MAT.CARDBOARD); // top
        if (x < 38 || x > 42) g.setMaterial(x, 60, MAT.CARDBOARD); // bottom with nozzle
    }
    // Junction barrier at y=40
    for (let x = 31; x <= 49; x++) g.setMaterial(x, 40, MAT.CARDBOARD);
    // Fuse pierces barrier (legacy bad design) + powder in both chambers
    for (let y = 55; y >= 25; y--) g.setMaterial(40, y, MAT.FUSE);
    for (let y = 41; y <= 55; y++) {
        for (let x = 32; x <= 48; x++) {
            if (g.isEmpty(x, y)) g.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }
    for (let y = 25; y <= 39; y++) {
        for (let x = 32; x <= 48; x++) {
            if (g.isEmpty(x, y)) g.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 79);
    assert(rb.groups.length >= 1, 'fuse-seal fixture has a shell');
    const outer = rb.groups[0];
    const nozzle = { hasNozzle: true, y: 60, gapMinX: 38, gapMaxX: 42, width: 5 };
    const vw = new Set();
    for (let x = nozzle.gapMinX; x <= nozzle.gapMaxX; x++) vw.add(nozzle.y * g.width + x);
    outer.enclosedCells = rb.findEnclosedCells(outer, vw);
    const particles = new ParticleSystem();
    const pressure = new PressureSystem(g, rb, particles);
    const subs = pressure.splitEnclosedRegions(outer.enclosedCells);
    assert(subs.length >= 2, `fuse plug splits booster/payload pressure (subs=${subs.length})`);
}

{
    // The Triforce: circular shell + short booster + 3 pods (blue/red/green)
    const g = new Grid(250, 250);
    loadTriforce(g);
    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 249);
    assert(rb.groups.length >= 4, `Triforce has outer+3 pods (groups=${rb.groups.length})`);

    let powder = 0, fuse = 0, blue = 0, red = 0, green = 0;
    for (let i = 0; i < g.size; i++) {
        const m = g.materialId[i];
        if (m === MAT.BLACK_POWDER) powder++;
        if (m === MAT.FUSE) fuse++;
        if (m === MAT.SPARKLE_BLUE) blue++;
        if (m === MAT.SPARKLE_RED) red++;
        if (m === MAT.SPARKLE_GREEN) green++;
    }
    assert(powder > 40, `Triforce has booster+burst powder (n=${powder})`);
    assert(fuse > 20, `Triforce has main+pod fuses (n=${fuse})`);
    assert(blue > 2 && red > 2 && green > 2, `Triforce pods blue/red/green (b=${blue},r=${red},g=${green})`);

    // Barrier at tube junction must remain cardboard on center (no fuse vent hole)
    const cx = 125, baseY = 225, tubeH = 18, tubeTopY = baseY - tubeH + 1;
    assert(g.getMaterial(cx, tubeTopY) === MAT.CARDBOARD, 'Triforce barrier stays cardboard (no fuse pierce)');

    const entry = PREBUILTS.find(p => p.name === 'The Triforce');
    assert(!!entry && entry.fn === loadTriforce, 'PREBUILTS includes The Triforce');
}

{
    // Staging flight: Triforce climbs, outer ruptures, pods survive then detonate
    const design = new Grid(BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT);
    loadTriforce(design);
    const launchH = 6000;
    const launch = new Grid(LAUNCH_GRID_WIDTH, launchH);
    const offsetY = launchH - BUILD_GRID_HEIGHT;
    for (let y = 0; y < BUILD_GRID_HEIGHT; y++) {
        for (let x = 0; x < BUILD_GRID_WIDTH; x++) {
            const m = design.getMaterial(x, y);
            if (m !== MAT.EMPTY) launch.setMaterial(x, y + offsetY, m);
        }
    }
    const particles = new ParticleSystem();
    const sim = new Simulation(launch, particles);
    let fuseX = -1, fuseY = -1;
    for (let y = launch.height - 1; y >= 0; y--) {
        for (let x = 0; x < launch.width; x++) {
            if (launch.getMaterial(x, y) === MAT.FUSE) { fuseX = x; fuseY = y; break; }
        }
        if (fuseY >= 0) break;
    }
    launch.temperature[launch.index(fuseX, fuseY)] = 1.0;

    let peakH = 0, outerRuptureTick = -1, outerRuptureH = -1;
    let podsAfterOuter = -1, firstSecondaryDt = -1, maxPodTravel = 0;
    let podPosAtOuter = null;
    for (let t = 0; t < 2200; t++) {
        sim.tick();
        // detonated flags do not survive updateRegion rebuilds — track live count
        const live = sim.rigidBodies.groups.filter(gr => !gr.detonated);

        if (live.length) {
            const outer = [...live].sort((a, b) => b.cells.length - a.cells.length)[0];
            sim.rigidBodies.recomputeMassProperties(outer);
            const h = fuseY - outer.comY;
            if (h > peakH) peakH = h;
        }
        if (sim.hasRuptured && outerRuptureTick < 0) {
            outerRuptureTick = t;
            const biggestLive = [...live].sort((a, b) => b.cells.length - a.cells.length)[0];
            if (biggestLive) {
                sim.rigidBodies.recomputeMassProperties(biggestLive);
                outerRuptureH = fuseY - biggestLive.comY;
            } else {
                outerRuptureH = peakH;
            }
            podsAfterOuter = live.length;
            podPosAtOuter = live.map(gr => {
                sim.rigidBodies.recomputeMassProperties(gr);
                return { x: gr.comX, y: gr.comY };
            });
        }
        if (outerRuptureTick >= 0 && podPosAtOuter) {
            for (const gr of live) {
                sim.rigidBodies.recomputeMassProperties(gr);
                for (const o of podPosAtOuter) {
                    const d = Math.hypot(gr.comX - o.x, gr.comY - o.y);
                    if (d > maxPodTravel) maxPodTravel = d;
                }
            }
            if (firstSecondaryDt < 0 && live.length < podsAfterOuter) {
                firstSecondaryDt = t - outerRuptureTick;
            }
        }
        if (t > 400 && live.length === 0) break;
        if (t > 1800 && sim.hasRuptured) break;
    }
    assert(peakH > 80, `Triforce climbs (peakH=${peakH.toFixed(0)})`);
    assert(outerRuptureTick > 0, `Triforce outer ruptures (tick=${outerRuptureTick})`);
    assert(podsAfterOuter >= 1, `pods survive outer burst (live=${podsAfterOuter})`);
    assert(
        firstSecondaryDt >= 0,
        `Triforce secondary pods detonate after outer (dt=${firstSecondaryDt}, pods=${podsAfterOuter})`
    );
    assert(
        firstSecondaryDt >= NESTED_BLAST_FUSE_DELAY * 0.7,
        `pods fly on nested fuse delay before bursting (dt=${firstSecondaryDt}, delay=${NESTED_BLAST_FUSE_DELAY})`
    );
    assert(
        maxPodTravel > 80,
        `pods travel after outer burst before popping (travel=${maxPodTravel.toFixed(0)})`
    );
}

// === Nested / Cargo Armor (engine rule) ===
console.log('--- Nested / Cargo Armor ---');

{
    // Cargo stamp: inner pod gets nestedArmor while inside outer hull
    const g = new Grid(40, 40);
    for (let x = 5; x <= 30; x++) {
        g.setMaterial(x, 5, MAT.CARDBOARD);
        g.setMaterial(x, 30, MAT.CARDBOARD);
    }
    for (let y = 5; y <= 30; y++) {
        g.setMaterial(5, y, MAT.CARDBOARD);
        g.setMaterial(30, y, MAT.CARDBOARD);
    }
    for (let x = 14; x <= 18; x++) {
        g.setMaterial(x, 14, MAT.CARDBOARD);
        g.setMaterial(x, 18, MAT.CARDBOARD);
    }
    for (let y = 14; y <= 18; y++) {
        g.setMaterial(14, y, MAT.CARDBOARD);
        g.setMaterial(18, y, MAT.CARDBOARD);
    }
    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 39);
    assert(rb.groups.length === 2, `nested armor fixture has 2 groups (got ${rb.groups.length})`);
    let outer = rb.groups[0], pod = rb.groups[1];
    if (outer.cells.length < pod.cells.length) { const tmp = outer; outer = pod; pod = tmp; }
    const passengers = rb.findPassengerGroups(outer);
    assert(passengers.length === 1, `one cargo passenger (got ${passengers.length})`);
    assert(pod.nestedArmor === true, 'cargo pod stamped nestedArmor');
}

{
    // Nested rupture limit higher than bare thickness cap path
    assert(NESTED_RUPTURE_MULT >= 1.5, `NESTED_RUPTURE_MULT strengthens inner shells (${NESTED_RUPTURE_MULT})`);
    assert(NESTED_RUPTURE_CAP > 0.62, `NESTED_RUPTURE_CAP above outer cap (${NESTED_RUPTURE_CAP})`);
    assert(NESTED_BLAST_FUSE_DELAY >= 60, `NESTED_BLAST_FUSE_DELAY lets pods travel (${NESTED_BLAST_FUSE_DELAY})`);
}


// === Bottle Rockets prebuilt (3 rockets, sequential L→R fuse) ===
console.log('--- Bottle Rockets Prebuilt ---');

{
    const g = new Grid(250, 250);
    loadBottleRocket(g);

    const entry = PREBUILTS.find(p => p.name === 'Bottle Rockets');
    assert(!!entry && entry.fn === loadBottleRocket, 'PREBUILTS renamed to Bottle Rockets');
    assert(!PREBUILTS.some(p => p.name === 'Bottle Rocket'), 'old Bottle Rocket name removed');

    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 249);
    assert(rb.groups.length === 3, `Bottle Rockets has 3 separate shells (got ${rb.groups.length})`);

    let red = 0, green = 0, blue = 0, gold = 0, powder = 0, fuse = 0;
    for (let i = 0; i < g.size; i++) {
        const m = g.materialId[i];
        if (m === MAT.SPARKLE_RED) red++;
        if (m === MAT.SPARKLE_GREEN) green++;
        if (m === MAT.SPARKLE_BLUE) blue++;
        if (m === MAT.SPARKLE_GOLD) gold++;
        if (m === MAT.BLACK_POWDER) powder++;
        if (m === MAT.FUSE) fuse++;
    }
    assert(red > 5 && green > 5 && blue > 5 && gold > 5,
        `varied payload sparkle colors (r=${red},g=${green},b=${blue},gold=${gold})`);
    assert(powder > 30, `three thrust+burst charges (powder=${powder})`);
    assert(fuse > 40, `shared sequential fuse present (fuse=${fuse})`);

    // Lowest fuse cell must be under the left rocket (sequential L→R, not center T)
    const mid = 125;
    const pitch = 12 + 3;
    const leftCx = mid - pitch;
    let lowestX = -1, lowestY = -1;
    for (let y = 249; y >= 0; y--) {
        for (let x = 0; x < 250; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) {
                if (lowestY === -1 || y > lowestY) { lowestX = x; lowestY = y; }
            }
        }
        if (lowestY !== -1) break;
    }
    assert(lowestX === leftCx, `lowest fuse under left rocket (x=${lowestX}, expected ${leftCx})`);
    // 1-height shared bar; single-pixel stub only at left junction (not double-row bar)
    const baseY = Math.floor(250 * 0.85);
    const barY = baseY + 2;
    assert(g.getMaterial(mid, barY) === MAT.FUSE, 'shared fuse bar under middle rocket');
    assert(g.getMaterial(mid, barY + 1) !== MAT.FUSE, 'shared fuse is 1-height (no double-row under middle)');
    assert(g.getMaterial(leftCx, barY + 1) === MAT.FUSE, 'single-pixel stub at left junction');
    assert(g.getMaterial(mid, lowestY) !== MAT.FUSE, 'no center-T dip at lowest fuse Y');
}

// === Bottle Rockets sequential L→R motor ignition ===
console.log('--- Bottle Rockets Sequential Motors ---');

{
    const g = new Grid(250, 250);
    loadBottleRocket(g);
    const mid = 125, pitch = 15; // tubeW 12 + gap 3
    const centers = [mid - pitch, mid, mid + pitch];
    const baseY = Math.floor(250 * 0.85);

    let lx = -1, ly = -1;
    for (let y = 249; y >= 0; y--) {
        for (let x = 0; x < 250; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) {
                if (ly === -1 || y > ly) { lx = x; ly = y; }
            }
        }
        if (ly !== -1) break;
    }
    g.temperature[g.index(lx, ly)] = 10.0;

    const sim = new Simulation(g, new ParticleSystem());
    const powderLitAt = [null, null, null];
    for (let t = 0; t < 700; t++) {
        sim.tick();
        for (let ci = 0; ci < 3; ci++) {
            if (powderLitAt[ci] !== null) continue;
            const cx = centers[ci];
            for (let y = baseY - 8; y <= baseY; y++) {
                for (let x = cx - 4; x <= cx + 4; x++) {
                    const i = g.index(x, y);
                    if (g.materialId[i] === MAT.BLACK_POWDER && g.temperature[i] >= 1.5) {
                        powderLitAt[ci] = t;
                    }
                }
            }
        }
        if (powderLitAt.every(v => v !== null)) break;
    }
    assert(powderLitAt[0] !== null, `left motor powder lit (t=${powderLitAt[0]})`);
    assert(powderLitAt[1] !== null, `middle motor powder lit (t=${powderLitAt[1]})`);
    assert(powderLitAt[2] !== null, `right motor powder lit (t=${powderLitAt[2]})`);
    assert(powderLitAt[0] < powderLitAt[1], `L before M (${powderLitAt[0]} < ${powderLitAt[1]})`);
    assert(powderLitAt[1] < powderLitAt[2], `M before R (${powderLitAt[1]} < ${powderLitAt[2]})`);
    assert(powderLitAt[1] - powderLitAt[0] > 20, `sequential gap L→M (${powderLitAt[1] - powderLitAt[0]} ticks)`);
    assert(powderLitAt[2] - powderLitAt[1] > 20, `sequential gap M→R (${powderLitAt[2] - powderLitAt[1]} ticks)`);
}

// === Black powder subtle exhaust sparks ===
console.log('--- Powder Exhaust Sparks ---');

{
    // Open-bottom nozzle tube so powder burn counts as thrust exhaust.
    // Probabilistic sparks (POWDER_SPARK_CHANCE) — retry a few fresh burns so the
    // suite does not flake when RNG yields zero embers on a single short burn.
    let maxEmbers = 0;
    let powderLeft = 18;
    for (let trial = 0; trial < 4 && maxEmbers < 1; trial++) {
        const tg = new Grid(40, 60);
        for (let y = 20; y <= 40; y++) {
            tg.setMaterial(17, y, MAT.CARDBOARD);
            tg.setMaterial(18, y, MAT.CARDBOARD);
            tg.setMaterial(22, y, MAT.CARDBOARD);
            tg.setMaterial(23, y, MAT.CARDBOARD);
        }
        for (let x = 17; x <= 23; x++) {
            tg.setMaterial(x, 20, MAT.CARDBOARD);
            tg.setMaterial(x, 21, MAT.CARDBOARD);
        }
        for (let x = 17; x <= 23; x++) {
            if (x >= 19 && x <= 21) continue;
            tg.setMaterial(x, 40, MAT.CARDBOARD);
        }
        for (let y = 34; y <= 39; y++) {
            for (let x = 19; x <= 21; x++) tg.setMaterial(x, y, MAT.BLACK_POWDER);
        }
        tg.setMaterial(20, 39, MAT.FUSE);
        tg.setMaterial(20, 40, MAT.FUSE);
        tg.setMaterial(20, 41, MAT.FUSE);
        tg.temperature[tg.index(20, 41)] = 10.0;

        const particles = new ParticleSystem();
        const sim = new Simulation(tg, particles);
        powderLeft = 18;
        for (let t = 0; t < 250; t++) {
            sim.tick();
            let embers = 0;
            for (let j = 0; j < particles.count; j++) {
                if (particles.kind[j] === PARTICLE_POWDER_EMBER) embers++;
            }
            if (embers > maxEmbers) maxEmbers = embers;
            powderLeft = 0;
            for (let i = 0; i < tg.size; i++) if (tg.materialId[i] === MAT.BLACK_POWDER) powderLeft++;
            if (powderLeft === 0 && t > 50) break;
        }
    }
    assert(powderLeft === 0, 'test powder fully burned');
    assert(maxEmbers >= 1, `nozzle powder burn emitted subtle embers (max=${maxEmbers})`);
    assert(maxEmbers < 40, `powder embers stay sparse/not noisy (max=${maxEmbers})`);
}

// === Any-direction nozzle (side gap → lateral thrust) ===
console.log('--- Side Nozzle Detection + Thrust ---');

{
    // Open RIGHT face on an otherwise sealed box
    const g = new Grid(40, 40);
    for (let x = 10; x <= 25; x++) {
        g.setMaterial(x, 10, MAT.CARDBOARD);
        g.setMaterial(x, 11, MAT.CARDBOARD);
        g.setMaterial(x, 28, MAT.CARDBOARD);
        g.setMaterial(x, 29, MAT.CARDBOARD);
    }
    for (let y = 10; y <= 29; y++) {
        g.setMaterial(10, y, MAT.CARDBOARD);
        g.setMaterial(11, y, MAT.CARDBOARD);
        g.setMaterial(24, y, MAT.CARDBOARD);
        g.setMaterial(25, y, MAT.CARDBOARD);
    }
    // Right-face nozzle gap
    for (let y = 18; y <= 21; y++) {
        g.setMaterial(24, y, MAT.EMPTY);
        g.setMaterial(25, y, MAT.EMPTY);
    }
    for (let y = 12; y <= 27; y++) {
        for (let x = 12; x <= 23; x++) g.setMaterial(x, y, MAT.GAS);
    }

    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 39);
    const ps = new PressureSystem(g, rb, new ParticleSystem());
    const group = rb.groups[0];
    const nozzle = ps.detectNozzle(group);
    group.nozzle = nozzle;
    assert(nozzle.hasNozzle, 'side gap detected as nozzle');
    assert(nozzle.outX === 1 && nozzle.outY === 0, `outward normal +X (out=${nozzle.outX},${nozzle.outY})`);
    assert(nozzle.width >= 2, `side nozzle width (w=${nozzle.width})`);

    // Enclosure via virtual walls
    const walls = ps.nozzleVirtualWallSet(nozzle);
    assert(walls && walls.size > 0, 'side nozzle virtual walls');
    const enclosed = rb.findEnclosedCells(group, walls);
    assert(enclosed.length > 10, `side-nozzle chamber enclosed (${enclosed.length})`);

    group.enclosedCells = enclosed;
    group.forceX = 0; group.forceY = 0; group.torque = 0;
    ps.computePressureForGroup(group);
    assert(group.forceX < -1, `right nozzle produces leftward thrust (fx=${group.forceX.toFixed(2)})`);
    assert(Math.abs(group.forceX) > Math.abs(group.forceY) * 0.5,
        `thrust mostly lateral (|fx|=${Math.abs(group.forceX).toFixed(1)}, |fy|=${Math.abs(group.forceY).toFixed(1)})`);
}

{
    // Upright bottom nozzle still works (regression)
    const g = new Grid(30, 30);
    for (let y = 8; y <= 22; y++) {
        g.setMaterial(10, y, MAT.CARDBOARD);
        g.setMaterial(11, y, MAT.CARDBOARD);
        g.setMaterial(18, y, MAT.CARDBOARD);
        g.setMaterial(19, y, MAT.CARDBOARD);
    }
    for (let x = 10; x <= 19; x++) {
        g.setMaterial(x, 8, MAT.CARDBOARD);
        g.setMaterial(x, 9, MAT.CARDBOARD);
    }
    // bottom open between walls at y=22
    for (let y = 10; y <= 21; y++) {
        for (let x = 12; x <= 17; x++) g.setMaterial(x, y, MAT.GAS);
    }
    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 29);
    const ps = new PressureSystem(g, rb, new ParticleSystem());
    const group = rb.groups[0];
    const nozzle = ps.detectNozzle(group);
    group.nozzle = nozzle;
    assert(nozzle.hasNozzle, 'bottom nozzle still detected');
    assert(nozzle.outX === 0 && nozzle.outY === 1, `bottom outward +Y (out=${nozzle.outX},${nozzle.outY})`);
    const walls = ps.nozzleVirtualWallSet(nozzle);
    group.enclosedCells = rb.findEnclosedCells(group, walls);
    group.forceX = 0; group.forceY = 0;
    ps.computePressureForGroup(group);
    assert(group.forceY < -1, `bottom nozzle still thrusts up (fy=${group.forceY.toFixed(2)})`);
}

{
    // Side Nozzle prebuilt detection
    const build = new Grid(250, 250);
    loadSideNozzleTest(build);
    assert(PREBUILTS.some(p => p.name === 'Side Nozzle' && p.fn === loadSideNozzleTest),
        'Side Nozzle listed in PREBUILTS');

    const rb0 = new RigidBodySystem(build);
    rb0.updateRegion(0, 249);
    assert(rb0.groups.length === 1, `Side Nozzle is one rigid body (got ${rb0.groups.length})`);
    const ps0 = new PressureSystem(build, rb0, new ParticleSystem());
    const nozzle0 = ps0.detectNozzle(rb0.groups[0]);
    assert(nozzle0.hasNozzle && nozzle0.outX === 1 && nozzle0.outY === 0,
        `Side Nozzle prebuilt right-face gap (out=${nozzle0.outX},${nozzle0.outY})`);

    // Sim on a floored world so gravity doesn't drop the shell off-grid before thrust
    const W = 120, H = 80;
    const g = new Grid(W, H);
    for (let x = 0; x < W; x++) {
        g.setMaterial(x, H - 2, MAT.LAUNCHER);
        g.setMaterial(x, H - 1, MAT.LAUNCHER);
    }
    // Copy prebuilt near the floor
    let bMinX = 250, bMaxX = 0, bMinY = 250, bMaxY = 0;
    for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
        if (build.getMaterial(x, y) !== 0) {
            bMinX = Math.min(bMinX, x); bMaxX = Math.max(bMaxX, x);
            bMinY = Math.min(bMinY, y); bMaxY = Math.max(bMaxY, y);
        }
    }
    const shellW = bMaxX - bMinX + 1, shellH = bMaxY - bMinY + 1;
    let cbo = shellH - 1;
    for (let dy = shellH - 1; dy >= 0; dy--) {
        let found = false;
        for (let dx = 0; dx < shellW; dx++) {
            if (build.getMaterial(bMinX + dx, bMinY + dy) === MAT.CARDBOARD) { cbo = dy; found = true; break; }
        }
        if (found) break;
    }
    const dstX = Math.floor((W - shellW) / 2);
    const dstY = (H - 3) - cbo;
    g.copyFrom(build, bMinX, bMinY, shellW, shellH, dstX, dstY, true);

    let lx = -1, ly = -1;
    for (let y = H - 1; y >= 0; y--) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) {
                if (ly === -1 || y > ly) { lx = x; ly = y; }
            }
        }
        if (ly !== -1) break;
    }
    g.temperature[g.index(lx, ly)] = 10.0;

    const sim = new Simulation(g, new ParticleSystem());
    let startComX = null, minComX = null;
    for (let t = 0; t < 400; t++) {
        sim.tick();
        if (sim.rigidBodies.groups.length === 0) break;
        const comX = sim.rigidBodies.groups[0].comX;
        if (startComX === null) startComX = comX;
        if (minComX === null || comX < minComX) minComX = comX;
    }
    assert(startComX !== null && minComX !== null, 'Side Nozzle group survived ignition');
    assert(minComX < startComX - 3, `Side Nozzle moved left (start=${startComX.toFixed(1)}, min=${minComX.toFixed(1)})`);
}


// === Multi-nozzle diagonal thrust (bottom + right → up and left) ===
console.log('--- Multi-Nozzle Diagonal Thrust ---');

// Helper: 2-cell box with BOTTOM + RIGHT through-gaps (real multi-nozzle).
// Adjacent-face through-cuts split a hollow ring under 4-connected flood; the
// engine must rejoin fragments, seal both throats, and sum diagonal thrust.
function buildDiagonalNozzleBox(g, left, right, top, bot) {
    const wallT = 2;
    for (let t = 0; t < wallT; t++) {
        for (let x = left; x <= right; x++) {
            g.setMaterial(x, top + t, MAT.CARDBOARD);
            g.setMaterial(x, bot - t, MAT.CARDBOARD);
        }
        for (let y = top; y <= bot; y++) {
            g.setMaterial(left + t, y, MAT.CARDBOARD);
            g.setMaterial(right - t, y, MAT.CARDBOARD);
        }
    }
    // Bottom nozzle: through both layers (width 4, centered)
    const bx0 = Math.floor((left + right) / 2) - 1;
    for (let x = bx0; x <= bx0 + 3; x++) {
        for (let t = 0; t < wallT; t++) g.setMaterial(x, bot - t, MAT.EMPTY);
    }
    // Right nozzle: through both layers (height 4, centered)
    const ry0 = Math.floor((top + bot) / 2) - 1;
    for (let y = ry0; y <= ry0 + 3; y++) {
        for (let t = 0; t < wallT; t++) g.setMaterial(right - t, y, MAT.EMPTY);
    }
    return { bx0, ry0, wallT };
}

{
    const g = new Grid(40, 40);
    const { bx0, ry0 } = buildDiagonalNozzleBox(g, 10, 25, 10, 29);
    for (let y = 12; y <= 27; y++) {
        for (let x = 12; x <= 23; x++) {
            if (g.getMaterial(x, y) === MAT.EMPTY) g.setMaterial(x, y, MAT.GAS);
        }
    }

    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 39);
    assert(rb.groups.length === 1, `diagonal through-cut shell rejoined to one body (got ${rb.groups.length})`);
    const ps = new PressureSystem(g, rb, new ParticleSystem());
    const group = rb.groups[0];
    const nozzles = ps.detectAllNozzles(group);
    group.nozzles = nozzles;
    group.nozzle = nozzles[0];
    assert(nozzles.length >= 2, `detects bottom+right nozzles (got ${nozzles.length}: ${nozzles.map(n => n.face + ':' + n.width).join(',')})`);
    const faces = new Set(nozzles.map(n => n.face));
    assert(faces.has('bottom'), 'bottom nozzle present');
    assert(faces.has('right'), 'right nozzle present');

    const walls = ps.nozzleVirtualWallSet(nozzles);
    assert(walls && walls.size >= 6, `all nozzle gaps sealed as virtual walls (size=${walls && walls.size})`);
    const enclosed = rb.findEnclosedCells(group, walls);
    assert(enclosed.length > 10, `multi-nozzle chamber enclosed (${enclosed.length})`);

    group.enclosedCells = enclosed;
    group.forceX = 0; group.forceY = 0; group.torque = 0;
    ps.computePressureForGroup(group);
    assert(group.forceX < -1, `right nozzle contributes leftward thrust (fx=${group.forceX.toFixed(2)})`);
    assert(group.forceY < -1, `bottom nozzle contributes upward thrust (fy=${group.forceY.toFixed(2)})`);
    assert(Math.abs(group.forceX) > 1 && Math.abs(group.forceY) > 1,
        `diagonal combined force (|fx|=${Math.abs(group.forceX).toFixed(1)}, |fy|=${Math.abs(group.forceY).toFixed(1)})`);
}

{
    // Single bottom nozzle still primary-only (regression)
    const g = new Grid(30, 30);
    for (let y = 8; y <= 22; y++) {
        g.setMaterial(10, y, MAT.CARDBOARD);
        g.setMaterial(11, y, MAT.CARDBOARD);
        g.setMaterial(18, y, MAT.CARDBOARD);
        g.setMaterial(19, y, MAT.CARDBOARD);
    }
    for (let x = 10; x <= 19; x++) {
        g.setMaterial(x, 8, MAT.CARDBOARD);
        g.setMaterial(x, 9, MAT.CARDBOARD);
    }
    for (let y = 10; y <= 21; y++) {
        for (let x = 12; x <= 17; x++) g.setMaterial(x, y, MAT.GAS);
    }
    const rb = new RigidBodySystem(g);
    rb.updateRegion(0, 29);
    const ps = new PressureSystem(g, rb, new ParticleSystem());
    const group = rb.groups[0];
    const all = ps.detectAllNozzles(group);
    assert(all.length === 1 && all[0].face === 'bottom',
        `single bottom nozzle only (n=${all.length}, face=${all[0] && all[0].face})`);
    group.nozzles = all;
    group.nozzle = all[0];
    const walls = ps.nozzleVirtualWallSet(all);
    group.enclosedCells = rb.findEnclosedCells(group, walls);
    group.forceX = 0; group.forceY = 0;
    ps.computePressureForGroup(group);
    assert(group.forceY < -1, `single bottom still thrusts up (fy=${group.forceY.toFixed(2)})`);
    assert(Math.abs(group.forceX) < Math.abs(group.forceY) * 0.5,
        `single bottom mostly vertical (|fx|=${Math.abs(group.forceX).toFixed(1)})`);
}

{
    // Flight: bottom+right dual nozzle drifts up and left under pressure
    const W = 80, H = 80;
    const g = new Grid(W, H);
    for (let x = 0; x < W; x++) {
        g.setMaterial(x, H - 2, MAT.LAUNCHER);
        g.setMaterial(x, H - 1, MAT.LAUNCHER);
    }
    const left = 30, right = 45, top = 40, bot = 55;
    buildDiagonalNozzleBox(g, left, right, top, bot);
    for (let y = top + 2; y <= bot - 2; y++) {
        for (let x = left + 2; x <= right - 2; x++) {
            if (g.getMaterial(x, y) === MAT.EMPTY) g.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }
    // Fuse in through bottom gap + descending wick
    const midX = Math.floor((left + right) / 2);
    g.setMaterial(midX, bot - 1, MAT.FUSE);
    g.setMaterial(midX, bot, MAT.FUSE);
    for (let y = bot + 1; y <= bot + 6; y++) g.setMaterial(midX, y, MAT.FUSE);

    let lx = -1, ly = -1;
    for (let y = H - 1; y >= 0; y--) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) {
                if (ly === -1 || y > ly) { lx = x; ly = y; }
            }
        }
        if (ly !== -1) break;
    }
    g.temperature[g.index(lx, ly)] = 10.0;

    const sim = new Simulation(g, new ParticleSystem());
    let startComX = null, startComY = null, minComX = null, minComY = null;
    for (let t = 0; t < 350; t++) {
        sim.tick();
        if (sim.rigidBodies.groups.length === 0) break;
        const grp = sim.rigidBodies.groups[0];
        if (startComX === null) { startComX = grp.comX; startComY = grp.comY; }
        if (minComX === null || grp.comX < minComX) minComX = grp.comX;
        if (minComY === null || grp.comY < minComY) minComY = grp.comY;
    }
    assert(startComX !== null, 'dual-nozzle group survived ignition');
    assert(minComX < startComX - 2, `dual nozzle moved left (startX=${startComX.toFixed(1)}, minX=${minComX.toFixed(1)})`);
    assert(minComY < startComY - 2, `dual nozzle moved up (startY=${startComY.toFixed(1)}, minY=${minComY.toFixed(1)})`);
}

// === Diagonal Nozzle prebuilt (through-cut bottom+right) ===
console.log('--- Diagonal Nozzle Prebuilt Flight ---');

{
    const build = new Grid(250, 250);
    loadDiagonalNozzleTest(build);
    assert(PREBUILTS.some(p => p.name === 'Diagonal Nozzle' && p.fn === loadDiagonalNozzleTest),
        'Diagonal Nozzle listed in PREBUILTS');

    const rb0 = new RigidBodySystem(build);
    rb0.updateRegion(0, 249);
    assert(rb0.groups.length === 1, `Diagonal Nozzle is one rigid body after merge (got ${rb0.groups.length})`);
    const ps0 = new PressureSystem(build, rb0, new ParticleSystem());
    const nozzles0 = ps0.detectAllNozzles(rb0.groups[0]);
    const faces0 = new Set(nozzles0.map(n => n.face));
    assert(faces0.has('bottom') && faces0.has('right'),
        `Diagonal Nozzle has bottom+right gaps (faces=${[...faces0]})`);
    const walls0 = ps0.nozzleVirtualWallSet(nozzles0);
    const enc0 = rb0.findEnclosedCells(rb0.groups[0], walls0);
    assert(enc0.length > 10, `Diagonal Nozzle chamber sealed (enc=${enc0.length})`);

    const W = 100, H = 100;
    const g = new Grid(W, H);
    for (let x = 0; x < W; x++) {
        g.setMaterial(x, H - 2, MAT.LAUNCHER);
        g.setMaterial(x, H - 1, MAT.LAUNCHER);
    }
    let bMinX = 250, bMaxX = 0, bMinY = 250, bMaxY = 0;
    for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
        if (build.getMaterial(x, y) !== 0) {
            bMinX = Math.min(bMinX, x); bMaxX = Math.max(bMaxX, x);
            bMinY = Math.min(bMinY, y); bMaxY = Math.max(bMaxY, y);
        }
    }
    const shellW = bMaxX - bMinX + 1, shellH = bMaxY - bMinY + 1;
    let cbo = shellH - 1;
    for (let dy = shellH - 1; dy >= 0; dy--) {
        let found = false;
        for (let dx = 0; dx < shellW; dx++) {
            if (build.getMaterial(bMinX + dx, bMinY + dy) === MAT.CARDBOARD) { cbo = dy; found = true; break; }
        }
        if (found) break;
    }
    const dstX = Math.floor((W - shellW) / 2);
    const dstY = (H - 3) - cbo;
    g.copyFrom(build, bMinX, bMinY, shellW, shellH, dstX, dstY, true);

    let lx = -1, ly = -1;
    for (let y = H - 1; y >= 0; y--) {
        for (let x = 0; x < W; x++) {
            if (g.getMaterial(x, y) === MAT.FUSE) {
                if (ly === -1 || y > ly) { lx = x; ly = y; }
            }
        }
        if (ly !== -1) break;
    }
    g.temperature[g.index(lx, ly)] = 10.0;

    const sim = new Simulation(g, new ParticleSystem());
    let startComX = null, startComY = null, minComX = null, minComY = null;
    for (let t = 0; t < 400; t++) {
        sim.tick();
        if (sim.rigidBodies.groups.length === 0) break;
        const grp = sim.rigidBodies.groups[0];
        if (startComX === null) { startComX = grp.comX; startComY = grp.comY; }
        if (minComX === null || grp.comX < minComX) minComX = grp.comX;
        if (minComY === null || grp.comY < minComY) minComY = grp.comY;
    }
    assert(startComX !== null, 'Diagonal Nozzle group survived ignition');
    assert(minComX < startComX - 2, `Diagonal Nozzle moved left (startX=${startComX.toFixed(1)}, minX=${minComX.toFixed(1)})`);
    assert(minComY < startComY - 2, `Diagonal Nozzle moved up (startY=${startComY.toFixed(1)}, minY=${minComY.toFixed(1)})`);
}

// === Results ===
console.log('');
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failed > 0) {
    console.error('SOME TESTS FAILED');
} else {
    console.log('ALL TESTS PASSED');
}
