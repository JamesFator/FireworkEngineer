import { MAT } from './constants.js';

/** Design canvas: a flat array of material ids, index = y * width + x. */
export class Grid {
    constructor(width, height) {
        this.width = width;
        this.height = height;
        this.size = width * height;
        this.materialId = new Uint8Array(this.size);
    }

    index(x, y) {
        return y * this.width + x;
    }

    inBounds(x, y) {
        return x >= 0 && x < this.width && y >= 0 && y < this.height;
    }

    getMaterial(x, y) {
        if (!this.inBounds(x, y)) return MAT.EMPTY;
        return this.materialId[y * this.width + x];
    }

    setMaterial(x, y, matId) {
        if (this.inBounds(x, y)) this.materialId[y * this.width + x] = matId;
    }

    isEmpty(x, y) {
        return this.inBounds(x, y) && this.materialId[y * this.width + x] === MAT.EMPTY;
    }

    clear() {
        this.materialId.fill(MAT.EMPTY);
    }

    /** Bounding box of all non-empty cells (inclusive), or null when empty. */
    bounds() {
        const { width, height, materialId } = this;
        let minX = width, maxX = -1, minY = height, maxY = -1;
        for (let y = 0, i = 0; y < height; y++) {
            for (let x = 0; x < width; x++, i++) {
                if (materialId[i] === MAT.EMPTY) continue;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                maxY = y;
            }
        }
        return maxX < 0 ? null : { minX, minY, maxX, maxY };
    }
}
