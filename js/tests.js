import { MAT } from './constants.js';
import { MATERIALS } from './materials.js';
import { Grid } from './grid.js';
import { RigidBodySystem } from './rigidBody.js';
import { PressureSystem } from './pressure.js';
import { ParticleSystem } from './particles.js';
import { Simulation } from './simulation.js';
import { computeCircleCells, computeSquareCells, floodFill } from './tools.js';
import { loadBottleRocket, loadBomb, loadDelayedFuse } from './prebuilts.js';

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
    // Build a Star Burst firework (circular bulb design) in a launch tube.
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

    // === LAUNCHER tube (U-shape around the firework) ===
    const shellOuterW = 34;
    const tubePad = 3;
    const tubeInnerW = shellOuterW + tubePad * 2;
    const tubeOuterW = tubeInnerW + wallT * 2;
    const ltubeX = Math.floor((W - tubeOuterW) / 2);
    const ltubeH = 60;
    for (let y = groundTopY - ltubeH; y <= groundTopY; y++) {
        for (let x = ltubeX; x < ltubeX + tubeOuterW; x++) {
            const isLeft = x < ltubeX + wallT;
            const isRight = x >= ltubeX + tubeOuterW - wallT;
            if (isLeft || isRight) {
                g.setMaterial(x, y, MAT.LAUNCHER);
            }
        }
    }

    // === FIREWORK SHELL (circular bulb + shorter tube) ===
    const tubeHalfW = 5;
    const tubeH = 25;
    const baseY = groundTopY - 1;
    const tubeTopY = baseY - tubeH + 1;

    const bulbR = 14;
    const overlap = 6;
    const bulbCenterY = tubeTopY - bulbR + overlap;

    // Draw shell outline (union of circle + tube)
    const shellTopY = bulbCenterY - bulbR - wallT;
    for (let y = shellTopY; y <= baseY; y++) {
        const dy = y - bulbCenterY;
        const cir2 = bulbR * bulbR - dy * dy;
        const cor2 = (bulbR + wallT) * (bulbR + wallT) - dy * dy;
        const circInner = cir2 > 0 ? Math.sqrt(cir2) : 0;
        const circOuter = cor2 > 0 ? Math.sqrt(cor2) : 0;

        const inTube = y >= tubeTopY;
        const inner = Math.max(circInner, inTube ? tubeHalfW : 0);
        const outer = Math.max(circOuter, inTube ? tubeHalfW + wallT : 0);
        if (outer < 1) continue;

        for (let x = cx - Math.ceil(outer); x <= cx + Math.ceil(outer); x++) {
            const dx = Math.abs(x - cx);
            if (dx >= inner - 0.5 && dx <= outer + 0.5) {
                if (y === baseY && Math.abs(x - cx) < 2) continue;
                g.setMaterial(x, y, MAT.CARDBOARD);
            }
        }
    }

    // Black powder in the bottom of the tube
    const powderTopY = baseY - 18;
    for (let y = baseY - 1; y >= powderTopY; y--) {
        for (let x = cx - tubeHalfW; x <= cx + tubeHalfW - 1; x++) {
            if (x === cx) continue;
            if (g.isEmpty(x, y)) g.setMaterial(x, y, MAT.BLACK_POWDER);
        }
    }

    // Thermal barrier at tube top — spans full interior width
    const barrierDy = tubeTopY - bulbCenterY;
    const barrierCir2 = bulbR * bulbR - barrierDy * barrierDy;
    const barrierInner = barrierCir2 > 0 ? Math.ceil(Math.sqrt(barrierCir2)) : tubeHalfW;
    for (let x = cx - barrierInner; x <= cx + barrierInner; x++) {
        g.setMaterial(x, tubeTopY, MAT.CARDBOARD);
    }

    // Tube fuse: from nozzle up through tube center, stops at the barrier
    for (let y = baseY; y >= tubeTopY + 1; y--) {
        g.setMaterial(cx, y, MAT.FUSE);
    }

    // Bulb fuse: from just above the barrier up to bulb center
    for (let y = tubeTopY - 1; y >= bulbCenterY; y--) {
        g.setMaterial(cx, y, MAT.FUSE);
    }

    // Burst charge (circular powder at bulb center)
    const burstR = 4;
    for (let dy = -burstR; dy <= burstR; dy++) {
        for (let dx = -burstR; dx <= burstR; dx++) {
            if (dx * dx + dy * dy <= burstR * burstR) {
                g.setMaterial(cx + dx, bulbCenterY + dy, MAT.BLACK_POWDER);
            }
        }
    }

    // Sparkles fill bulb interior (above tube to avoid powder contact)
    const sparkles = [MAT.SPARKLE_RED, MAT.SPARKLE_GOLD, MAT.SPARKLE_BLUE, MAT.SPARKLE_GREEN];
    for (let y = bulbCenterY - bulbR + 1; y < tubeTopY; y++) {
        for (let x = cx - bulbR + 1; x <= cx + bulbR - 1; x++) {
            const dx = x - cx;
            const ddy = y - bulbCenterY;
            if (dx * dx + ddy * ddy < (bulbR - 1) * (bulbR - 1) && g.isEmpty(x, y)) {
                g.setMaterial(x, y, sparkles[Math.floor(Math.random() * sparkles.length)]);
            }
        }
    }

    // External fuse below nozzle (extends into ground for pressure-release)
    for (let y = baseY + 1; y <= baseY + 10; y++) {
        g.setMaterial(cx, y, MAT.FUSE);
    }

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

    // Ignite the lowest fuse cell
    let lowestFuseY = -1;
    for (let y = H - 1; y >= 0; y--) {
        if (g.getMaterial(cx, y) === MAT.FUSE) { lowestFuseY = y; break; }
    }
    g.temperature[g.index(cx, lowestFuseY)] = 10.0;

    // Run simulation
    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);

    let maxDeltaY = 0;
    let particlesEmitted = false;
    let firstParticleTick = -1;

    // Track radial ejection directions — check all particles within
    // a short window after the burst begins (before gravity attenuates them)
    let hasLeft = false, hasRight = false, hasUp = false, hasDown = false;
    let burstVxs = [], burstVys = [];

    for (let i = 0; i < 500; i++) {
        sim.tick();

        // Track upward movement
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

        if (particles.count > 0) {
            particlesEmitted = true;
            if (firstParticleTick === -1) firstParticleTick = i;
        }

        // Capture particle velocities within 10 ticks of first emission
        if (firstParticleTick !== -1 && i - firstParticleTick < 10) {
            for (let j = 0; j < particles.count; j++) {
                burstVxs.push(particles.vx[j]);
                burstVys.push(particles.vy[j]);
            }
        }
    }

    assert(maxDeltaY > 500, `Star Burst rose significantly (deltaY=${maxDeltaY.toFixed(1)})`);
    assert(particlesEmitted, 'Star Burst exploded and emitted sparkle particles');

    // Compute mean velocity (= inherited shell velocity) and check
    // that sparkles spread in all 4 directions relative to the shell.
    // The shell may be falling at burst time, so absolute velocities
    // can all be positive — relative spread is what matters.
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

    // Verify shell cardboard is mostly destroyed after explosion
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
console.log('--- Bottle Rocket Launch + Explosion Test ---');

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

    // Ignite lowest fuse
    for (let y = H - 1; y >= 0; y--) {
        if (g.getMaterial(cx, y) === MAT.FUSE) { g.temperature[g.index(cx, y)] = 10.0; break; }
    }

    const particles = new ParticleSystem();
    const sim = new Simulation(g, particles);

    let maxDeltaY = 0;
    let initialCardboardY = 0, cardboardCount = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (g.getMaterial(x, y) === MAT.CARDBOARD) { initialCardboardY += y; cardboardCount++; }
    }
    const initialAvgY = cardboardCount > 0 ? initialCardboardY / cardboardCount : 0;

    let particlesEmitted = false;
    for (let i = 0; i < 500; i++) {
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

    assert(maxDeltaY > 100, `Bottle Rocket rose significantly (deltaY=${maxDeltaY.toFixed(1)})`);
    assert(particlesEmitted, 'Bottle Rocket emitted particles (burst charge detonated)');
    assert(sim.hasRuptured, 'Bottle Rocket shell ruptured');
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
        if (particles.count > 0) { particlesEmitted = true; break; }
    }

    assert(particlesEmitted, 'Delayed fuse bridged powder gap and detonated burst charge');
    assert(sim.hasRuptured, 'Delayed fuse shell ruptured');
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

// === Results ===
console.log('');
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failed > 0) {
    console.error('SOME TESTS FAILED');
} else {
    console.log('ALL TESTS PASSED');
}
