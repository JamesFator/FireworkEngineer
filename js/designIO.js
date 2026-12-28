import { MAT, MAT_COUNT, BUILD_GRID_WIDTH, BUILD_GRID_HEIGHT } from './constants.js';

export const DESIGN_FORMAT_VERSION = 1;
export const DESIGN_FILE_EXTENSION = '.firework.json';

/** Serialize build-grid materials to a portable JSON design object. */
export function serializeDesign(grid, meta = {}) {
    return {
        format: 'FireworkEngineerDesign',
        version: DESIGN_FORMAT_VERSION,
        width: grid.width,
        height: grid.height,
        materials: Array.from(grid.materialId),
        savedAt: new Date().toISOString(),
        ...meta,
    };
}

/** Validate and return a design object, or throw with a readable message. */
export function parseDesign(raw) {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!data || typeof data !== 'object') throw new Error('Design is not an object');
    if (data.format && data.format !== 'FireworkEngineerDesign') {
        throw new Error(`Unknown design format: ${data.format}`);
    }
    const version = data.version ?? 1;
    if (version !== DESIGN_FORMAT_VERSION) {
        throw new Error(`Unsupported design version: ${version}`);
    }
    const width = data.width ?? BUILD_GRID_WIDTH;
    const height = data.height ?? BUILD_GRID_HEIGHT;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
        throw new Error('Invalid design dimensions');
    }
    if (!Array.isArray(data.materials) || data.materials.length !== width * height) {
        throw new Error(
            `Design materials length mismatch (got ${data.materials?.length}, expected ${width * height})`
        );
    }
    for (let i = 0; i < data.materials.length; i++) {
        const m = data.materials[i];
        if (!Number.isInteger(m) || m < 0 || m > 255) {
            throw new Error(`Invalid material id at index ${i}: ${m}`);
        }
    }
    return { width, height, materials: data.materials, version, meta: data };
}

/** Ids from the old engine (gas, launcher), internal ones and unknown ones load as empty. */
export function sanitizeMaterial(id) {
    if (id >= MAT_COUNT || id === MAT.GAS || id === MAT.LAUNCHER || id === MAT.ASH) return MAT.EMPTY;
    return id;
}

/**
 * Apply a parsed design onto a grid. If dimensions differ from the build grid,
 * clear and paste centered (clipped) so older/smaller designs still load.
 */
export function applyDesign(grid, design) {
    const { width, height, materials } = design;
    grid.clear();

    if (width === grid.width && height === grid.height) {
        for (let i = 0; i < materials.length; i++) grid.materialId[i] = sanitizeMaterial(materials[i]);
        return;
    }

    const ox = Math.floor((grid.width - width) / 2);
    const oy = Math.floor((grid.height - height) / 2);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const tx = ox + x;
            const ty = oy + y;
            if (!grid.inBounds(tx, ty)) continue;
            const m = sanitizeMaterial(materials[y * width + x]);
            if (m !== MAT.EMPTY) grid.setMaterial(tx, ty, m);
        }
    }
}

/** Trigger a browser download of the design JSON. */
export function downloadDesign(designObj, filename = 'firework-design.firework.json') {
    const json = JSON.stringify(designObj);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Open a file picker and resolve with file text.
 * Prefers showOpenFilePicker when available; falls back to hidden <input type=file>.
 */
export function pickDesignFile() {
    const accept = {
        'application/json': ['.json', '.firework.json'],
    };

    if (typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function') {
        return window.showOpenFilePicker({
            multiple: false,
            types: [{ description: 'Firework design', accept }],
        }).then(async ([handle]) => {
            const file = await handle.getFile();
            return file.text();
        });
    }

    return new Promise((resolve, reject) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,.firework.json,application/json';
        input.style.display = 'none';
        const cleanup = () => input.remove();
        input.addEventListener('change', () => {
            const file = input.files && input.files[0];
            cleanup();
            if (!file) {
                reject(new Error('No file selected'));
                return;
            }
            file.text().then(resolve, reject);
        });
        input.addEventListener('cancel', () => {
            cleanup();
            reject(new Error('No file selected'));
        });
        document.body.appendChild(input);
        input.click();
    });
}

/** localStorage key for design autosave (coexists with Save/Load file buttons). */
export const AUTOSAVE_KEY = 'FireworkEngineer.autosave.v1';

/** Persist design JSON to localStorage. Returns true on success. */
export function autosaveDesign(grid, meta = {}) {
    if (typeof localStorage === 'undefined') return false;
    try {
        const design = serializeDesign(grid, { ...meta, autosaved: true });
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(design));
        return true;
    } catch (err) {
        console.warn('Autosave failed:', err);
        return false;
    }
}

/**
 * Load autosaved design from localStorage.
 * Returns parsed design or null if missing/invalid.
 */
export function loadAutosavedDesign() {
    if (typeof localStorage === 'undefined') return null;
    try {
        const raw = localStorage.getItem(AUTOSAVE_KEY);
        if (!raw) return null;
        return parseDesign(raw);
    } catch (err) {
        console.warn('Autosave restore failed:', err);
        return null;
    }
}

/** Remove autosaved design (e.g. after Clear). */
export function clearAutosavedDesign() {
    if (typeof localStorage === 'undefined') return;
    try {
        localStorage.removeItem(AUTOSAVE_KEY);
    } catch (_) { /* ignore */ }
}
