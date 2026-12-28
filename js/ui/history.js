/** Undo/redo over whole-grid snapshots (62 KB each) plus the design name. */
export class History {
    constructor(limit = 60) {
        this.limit = limit;
        this.undoStack = [];
        this.redoStack = [];
        this.open = null;
    }

    /** Remember the state before an edit. Nested calls keep the first one. */
    begin(grid, name = '') {
        if (!this.open) this.open = { mat: grid.materialId.slice(), name };
    }

    /** Close the edit. Returns true if anything changed; no-op edits leave no undo step. */
    commit(grid) {
        const before = this.open;
        this.open = null;
        if (!before || same(before.mat, grid.materialId)) return false;
        this.undoStack.push(before);
        if (this.undoStack.length > this.limit) this.undoStack.shift();
        this.redoStack.length = 0;
        return true;
    }

    /** Abandon the edit in progress and put the grid back. */
    cancel(grid) {
        if (this.open) grid.materialId.set(this.open.mat);
        this.open = null;
    }

    undo(grid, name = '') { return this._swap(this.undoStack, this.redoStack, grid, name); }
    redo(grid, name = '') { return this._swap(this.redoStack, this.undoStack, grid, name); }

    /** Returns the restored { name } or null when there is nothing to step to. */
    _swap(from, to, grid, name) {
        if (this.open || !from.length) return null;
        const state = from.pop();
        to.push({ mat: grid.materialId.slice(), name });
        grid.materialId.set(state.mat);
        return state;
    }

    clear() {
        this.undoStack.length = this.redoStack.length = 0;
        this.open = null;
    }
}

function same(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}
