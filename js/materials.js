import { MAT, MAT_COUNT, FX } from './constants.js';

// kind: 'wall' (gas-tight structure) | 'grain' (burns, makes gas) | 'fuse' (gas-tight, slow
//       travelling flame) | 'star' | 'filler' | 'fire' | 'empty'
// density: mass per cell.  strength: wall strength multiplier.
// spread: ticks for flame to pass to the next packed cell.  burn: ticks a cell burns.
// gas: total gas a cell releases over its burn.
const M = (id, key, name, group, kind, color, density, desc, extra = {}) =>
    ({ id, key, name, group, kind, color, toolColor: color, density, desc, ...extra });

export const MATERIALS = {
    [MAT.EMPTY]: M(MAT.EMPTY, 'eraser', 'Eraser', 'tools', 'empty', null, 0, 'Removes parts.', { toolColor: '#5a6078' }),
    [MAT.CARDBOARD]: M(MAT.CARDBOARD, 'cardboard', 'Cardboard', 'structure', 'wall', '#a87038', 1.0,
        'Light casing. Thicker walls hold more pressure. Also good for fins.', { strength: 1 }),
    [MAT.CLAY]: M(MAT.CLAY, 'clay', 'Clay', 'structure', 'wall', '#8d7f86', 3.0,
        'Heavy, strong and fireproof. Nozzles, plugs, nose weight.', { strength: 2.2, fireproof: true }),
    [MAT.FILLER]: M(MAT.FILLER, 'filler', 'Filler', 'structure', 'filler', '#cdbb94', 0.15,
        'Light packing. Burns away fast and holds a star pattern in place.'),
    [MAT.BLACK_POWDER]: M(MAT.BLACK_POWDER, 'powder', 'Black Powder', 'energetic', 'grain', '#3b3f52', 1.2,
        'Fast lift charge. Big kick, short burn.', { spread: 2, burn: 10, gas: 5 }),
    [MAT.CANDY]: M(MAT.CANDY, 'candy', 'Rocket Candy', 'energetic', 'grain', '#d9a0b4', 1.4,
        'Slow fuel. Long, steady push.', { spread: 8, burn: 64, gas: 6 }),
    [MAT.FLASH]: M(MAT.FLASH, 'flash', 'Flash Powder', 'energetic', 'grain', '#c9d3e6', 1.0,
        'Nearly instant. For hard, wide breaks.', { spread: 0.5, burn: 3, gas: 14 }),
    [MAT.FUSE]: M(MAT.FUSE, 'fuse', 'Fuse', 'ignition', 'fuse', '#d8c060', 0.4,
        'Carries flame 10 cells a second. Lit at the lowest tip on launch.', { spread: 6, burn: 14 }),
    [MAT.DELAY_FUSE]: M(MAT.DELAY_FUSE, 'delay', 'Delay Fuse', 'ignition', 'fuse', '#5fa08a', 0.4,
        'Three times slower than fuse. For burst timing.', { spread: 18, burn: 26 }),
    [MAT.FIRE]: M(MAT.FIRE, 'fire', 'Igniter', 'ignition', 'fire', '#ff5a1f', 0.2,
        'Already burning at launch. Lights whatever it touches.', { burn: 60 }),
    [MAT.SPARKLE_RED]: star(MAT.SPARKLE_RED, 'red', 'Red Star', '#e03a2c', [255, 70, 40]),
    [MAT.SPARKLE_GREEN]: star(MAT.SPARKLE_GREEN, 'green', 'Green Star', '#2fae4a', [50, 255, 90]),
    [MAT.SPARKLE_BLUE]: star(MAT.SPARKLE_BLUE, 'blue', 'Blue Star', '#3a6be0', [70, 130, 255]),
    [MAT.SPARKLE_GOLD]: star(MAT.SPARKLE_GOLD, 'gold', 'Gold Star', '#e0a820', [255, 200, 70]),
    [MAT.STAR_PURPLE]: star(MAT.STAR_PURPLE, 'purple', 'Purple Star', '#a24be0', [200, 90, 255]),
    [MAT.STAR_SILVER]: star(MAT.STAR_SILVER, 'silver', 'Silver Star', '#b8c4dc', [225, 235, 255]),
    [MAT.STAR_CRACKLE]: star(MAT.STAR_CRACKLE, 'crackle', 'Crackle Star', '#e07a28', [255, 170, 70],
        { effect: FX.CRACKLE, starLife: 80, desc: 'Pops into a spray of sparks when it burns out.' }),
    [MAT.STAR_WILLOW]: star(MAT.STAR_WILLOW, 'willow', 'Willow Star', '#b88a3c', [255, 176, 84],
        { effect: FX.WILLOW, starLife: 230, desc: 'Long, drooping golden trails.' }),
    [MAT.STAR_STROBE]: star(MAT.STAR_STROBE, 'strobe', 'Strobe Star', '#e8ecf8', [245, 250, 255],
        { effect: FX.STROBE, starLife: 150, desc: 'Blinks white as it falls.' }),
    [MAT.ASH]: M(MAT.ASH, 'ash', 'Ash', 'internal', 'wall', '#4a4450', 0.3, '', { strength: 0.8, internal: true }),
};

function star(id, key, name, color, rgb, extra = {}) {
    return M(id, key, name, 'stars', 'star', color, 1.1, 'Seal it in to burst, leave it open to pour.', {
        spread: 3, burn: 90, gas: 1.5, sparkleColor: rgb, starLife: 110, effect: FX.NONE, ...extra,
    });
}

// Palette order and headings for the parts panel.
export const MATERIAL_GROUPS = [
    { key: 'structure', name: 'Structure' },
    { key: 'energetic', name: 'Charges' },
    { key: 'ignition', name: 'Ignition' },
    { key: 'stars', name: 'Stars' },
];
export const PLACEABLE_MATERIALS = Object.values(MATERIALS).filter(m => !m.internal);

// Fast lookup tables indexed by material id (hot loops must use these, not MATERIALS).
export const DENSITY = new Float32Array(MAT_COUNT);
export const IS_WALL = new Uint8Array(MAT_COUNT);
export const IS_FUSE = new Uint8Array(MAT_COUNT);
export const IS_GRAIN = new Uint8Array(MAT_COUNT);
export const IS_STAR = new Uint8Array(MAT_COUNT);
for (const m of Object.values(MATERIALS)) {
    DENSITY[m.id] = m.density;
    IS_WALL[m.id] = m.kind === 'wall' ? 1 : 0;
    IS_FUSE[m.id] = m.kind === 'fuse' ? 1 : 0;
    IS_GRAIN[m.id] = m.kind === 'grain' ? 1 : 0;
    IS_STAR[m.id] = m.kind === 'star' ? 1 : 0;
}
