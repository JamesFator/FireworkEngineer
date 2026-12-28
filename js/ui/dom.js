/** Tiny element builder: el('button', { class: 'x', onclick }, child, 'text') */
export function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else if (k === 'tip') setTip(node, v);
        else node.setAttribute(k, v === true ? '' : v);
    }
    node.append(...children.filter(c => c != null));
    return node;
}

/** Write text only when it changed, so idle HUD updates cost no layout. */
export function setText(node, text) {
    if (node.__text === text) return;
    node.__text = text;
    node.textContent = text;
}

const tips = new WeakMap();
/** tip = { title, key?, desc?, side: 'right'|'left'|'top'|'bottom' } */
export function setTip(node, tip) {
    tips.set(node, tip);
    node.dataset.tip = '';
    if (!node.textContent && !node.hasAttribute('aria-label')) node.setAttribute('aria-label', tip.title);
}

/** One shared tooltip panel, for hover and keyboard focus. */
export class Tooltip {
    constructor(root) {
        this.title = el('b');
        this.key = el('kbd');
        this.desc = el('p');
        this.node = el('div', { class: 'panel tooltip', role: 'tooltip', hidden: true },
            el('div', { class: 'tip-head' }, this.title, this.key), this.desc);
        root.append(this.node);
        this.target = null;
        const find = e => e.target.closest?.('[data-tip]');
        root.addEventListener('pointerover', e => { if (e.pointerType !== 'touch') this.show(find(e)); });
        root.addEventListener('pointerdown', () => this.show(null));
        root.addEventListener('focusin', e => { if (e.target.matches(':focus-visible')) this.show(find(e)); });
        root.addEventListener('focusout', () => this.show(null));
        document.documentElement.addEventListener('pointerleave', () => this.show(null));
    }

    show(target) {
        if (target === this.target) return;
        this.target = target;
        clearTimeout(this.timer);
        if (!target) { this.node.hidden = true; return; }
        // A short wait on first hover, none when sliding along a row of buttons.
        this.timer = setTimeout(() => this.place(target), this.node.hidden ? 220 : 0);
    }

    place(target) {
        if (!target.isConnected) return;
        const tip = tips.get(target);
        setText(this.title, tip.title);
        setText(this.key, tip.key || '');
        this.key.hidden = !tip.key;
        setText(this.desc, tip.desc || '');
        this.desc.hidden = !tip.desc;
        this.node.hidden = false;
        const a = (target.closest('[data-tip-anchor]') && tip.side !== 'bottom' && tip.side !== 'top')
            ? { ...rectOf(target), left: rectOf(target.closest('[data-tip-anchor]')).left, right: rectOf(target.closest('[data-tip-anchor]')).right }
            : rectOf(target);
        const w = this.node.offsetWidth, h = this.node.offsetHeight, gap = 12;
        let x, y;
        if (tip.side === 'right') { x = a.right + gap; y = a.top; }
        else if (tip.side === 'left') { x = a.left - gap - w; y = a.top; }
        else {
            x = (a.left + a.right - w) / 2;
            y = tip.side === 'top' ? a.top - gap - h : a.bottom + gap;
        }
        x = Math.max(8, Math.min(innerWidth - w - 8, x));
        y = Math.max(8, Math.min(innerHeight - h - 8, y));
        this.node.style.left = Math.round(x / 2) * 2 + 'px';
        this.node.style.top = Math.round(y / 2) * 2 + 'px';
    }
}

function rectOf(n) {
    const { left, right, top, bottom } = n.getBoundingClientRect();
    return { left, right, top, bottom };
}
