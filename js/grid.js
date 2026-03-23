import { MAT } from './constants.js';

export class Grid {
    constructor(width, height) {
        this.width = width;
        this.height = height;
        this.size = width * height;

        this.materialId = new Uint8Array(this.size);
        this.temperature = new Float32Array(this.size);
        this.pressure = new Float32Array(this.size);
        this.lifetime = new Float32Array(this.size);
        this.velocityX = new Float32Array(this.size);
        this.velocityY = new Float32Array(this.size);
        this.groupId = new Int32Array(this.size).fill(-1);
    }

    index(x, y) {
        return y * this.width + x;
    }

    inBounds(x, y) {
        return x >= 0 && x < this.width && y >= 0 && y < this.height;
    }

    getMaterial(x, y) {
        if (!this.inBounds(x, y)) return MAT.EMPTY;
        return this.materialId[this.index(x, y)];
    }

    setMaterial(x, y, matId) {
        if (!this.inBounds(x, y)) return;
        const i = this.index(x, y);
        this.materialId[i] = matId;
        this.temperature[i] = 0;
        this.pressure[i] = 0;
        this.lifetime[i] = 0;
        this.velocityX[i] = 0;
        this.velocityY[i] = 0;
        this.groupId[i] = -1;
    }

    isEmpty(x, y) {
        if (!this.inBounds(x, y)) return false;
        return this.materialId[this.index(x, y)] === MAT.EMPTY;
    }

    swap(x1, y1, x2, y2) {
        if (!this.inBounds(x1, y1) || !this.inBounds(x2, y2)) return;
        const i1 = this.index(x1, y1);
        const i2 = this.index(x2, y2);

        const arrays = [
            this.materialId, this.temperature, this.pressure,
            this.lifetime, this.velocityX, this.velocityY, this.groupId
        ];
        for (const arr of arrays) {
            const tmp = arr[i1];
            arr[i1] = arr[i2];
            arr[i2] = tmp;
        }
    }

    clear() {
        this.materialId.fill(0);
        this.temperature.fill(0);
        this.pressure.fill(0);
        this.lifetime.fill(0);
        this.velocityX.fill(0);
        this.velocityY.fill(0);
        this.groupId.fill(-1);
    }

    // Copy a region from another grid into this grid at a target position
    // If skipEmpty is true, EMPTY source cells don't overwrite the destination
    copyFrom(srcGrid, srcX, srcY, srcW, srcH, dstX, dstY, skipEmpty = false) {
        for (let dy = 0; dy < srcH; dy++) {
            for (let dx = 0; dx < srcW; dx++) {
                const sx = srcX + dx;
                const sy = srcY + dy;
                const tx = dstX + dx;
                const ty = dstY + dy;
                if (!srcGrid.inBounds(sx, sy) || !this.inBounds(tx, ty)) continue;

                const si = srcGrid.index(sx, sy);
                if (skipEmpty && srcGrid.materialId[si] === 0) continue;

                const ti = this.index(tx, ty);
                this.materialId[ti] = srcGrid.materialId[si];
                this.temperature[ti] = srcGrid.temperature[si];
                this.pressure[ti] = srcGrid.pressure[si];
                this.lifetime[ti] = srcGrid.lifetime[si];
                this.velocityX[ti] = srcGrid.velocityX[si];
                this.velocityY[ti] = srcGrid.velocityY[si];
                this.groupId[ti] = srcGrid.groupId[si];
            }
        }
    }
}
