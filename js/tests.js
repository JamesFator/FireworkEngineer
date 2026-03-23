import { MAT } from './constants.js';
import { MATERIALS } from './materials.js';
import { Grid } from './grid.js';
import { RigidBodySystem } from './rigidBody.js';
import { PressureSystem } from './pressure.js';
import { ParticleSystem } from './particles.js';
import { Simulation } from './simulation.js';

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
    }

    assert(maxDeltaY > 500, `Star Burst rose significantly (deltaY=${maxDeltaY.toFixed(1)})`);
    assert(particlesEmitted, 'Star Burst exploded and emitted sparkle particles');
}

// === Results ===
console.log('');
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failed > 0) {
    console.error('SOME TESTS FAILED');
} else {
    console.log('ALL TESTS PASSED');
}
