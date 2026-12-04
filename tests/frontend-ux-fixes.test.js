const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function createFakeClassList(initial = []) {
    const set = new Set(initial);
    return {
        add(...tokens) { tokens.forEach(t => set.add(t)); },
        remove(...tokens) { tokens.forEach(t => set.delete(t)); },
        toggle(token, force) {
            const next = force === undefined ? !set.has(token) : Boolean(force);
            if (next) set.add(token);
            else set.delete(token);
            return next;
        },
        contains(token) { return set.has(token); }
    };
}

function createFakeElement(tagName = 'div') {
    const attrs = new Map();
    const dataset = {};
    const children = [];
    const el = {
        tagName: tagName.toUpperCase(),
        style: {},
        dataset,
        classList: createFakeClassList(),
        children,
        parentNode: null,
        clientWidth: 1224,
        clientHeight: 520,
        scrollTop: 0,
        offsetHeight: 118,
        textContent: '',
        _innerHTML: '',
        get firstElementChild() { return children[0] || null; },
        get nextElementSibling() {
            if (!this.parentNode) return null;
            const siblings = this.parentNode.children;
            const idx = siblings.indexOf(this);
            return idx >= 0 ? (siblings[idx + 1] || null) : null;
        },
        get childElementCount() { return children.length; },
        set innerHTML(val) {
            this._innerHTML = String(val || '');
            children.length = 0;
            if (this._innerHTML.includes('class="category-title"')) {
                const titleMatch = this._innerHTML.match(/<h2 class="category-title">([^<]*)<\/h2>/);
                const titleEl = createFakeElement('h2');
                titleEl.className = 'category-title';
                titleEl.textContent = titleMatch ? titleMatch[1] : '';
                const collapseBtn = createFakeElement('button');
                collapseBtn.className = 'collapse-btn';
                const countSpan = createFakeElement('span');
                countSpan.className = 'category-count';
                const grid = createFakeElement('div');
                grid.className = 'bookmarks-grid';
                this._parts = {
                    '.category-title': titleEl,
                    '.collapse-btn': collapseBtn,
                    '.category-count': countSpan,
                    '.bookmarks-grid': grid
                };
            } else if (this._innerHTML.includes('class="bookmark-card"')) {
                const card = createFakeElement('a');
                card.className = 'bookmark-card';
                children.push(card);
            }
        },
        get innerHTML() { return this._innerHTML; },
        set className(val) {
            this.classList = createFakeClassList(String(val || '').split(/\s+/).filter(Boolean));
        },
        get className() { return ''; },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) ?? null; },
        addEventListener() {},
        removeEventListener() {},
        appendChild(node) {
            if (node.tagName === 'FRAGMENT') {
                node.children.slice().forEach(c => this.appendChild(c));
                node.children.length = 0;
                return node;
            }
            if (node.parentNode) {
                const oldIdx = node.parentNode.children.indexOf(node);
                if (oldIdx >= 0) node.parentNode.children.splice(oldIdx, 1);
            }
            node.parentNode = this;
            children.push(node);
            return node;
        },
        insertBefore(node, ref) {
            if (node.parentNode) {
                const oldIdx = node.parentNode.children.indexOf(node);
                if (oldIdx >= 0) node.parentNode.children.splice(oldIdx, 1);
            }
            node.parentNode = this;
            if (!ref) {
                children.push(node);
            } else {
                const refIdx = children.indexOf(ref);
                if (refIdx >= 0) children.splice(refIdx, 0, node);
                else children.push(node);
            }
            return node;
        },
        remove() {
            if (!this.parentNode) return;
            const idx = this.parentNode.children.indexOf(this);
            if (idx >= 0) this.parentNode.children.splice(idx, 1);
            this.parentNode = null;
        },
        querySelectorAll(selector) {
            if (selector === '.category-section[data-category-id]') {
                return children.filter(c => c.classList.contains('category-section') && c.dataset.categoryId !== undefined);
            }
            return [];
        },
        querySelector(selector) {
            if (this._parts && this._parts[selector]) return this._parts[selector];
            const idMatch = selector.match(/^\.category-section\[data-category-id="(.+)"\]$/);
            if (idMatch) {
                return children.find(c => c.classList.contains('category-section') && String(c.dataset.categoryId) === idMatch[1]) || null;
            }
            return null;
        },
        focus() {}
    };
    return el;
}

test('modal-stack maintains scroll lock across nested modals and closes top-most first', async () => {
    let focusRestored = 0;
    const triggerButton = { isConnected: true, focus() { focusRestored += 1; } };
    const doc = {
        body: { style: { overflow: '' } },
        activeElement: triggerButton
    };
    const origDoc = global.document;
    global.document = doc;
    try {
        const modUrl = pathToFileURL(path.resolve(__dirname, '../frontend/modules/modal-stack.js')).href;
        const { pushModal, popModal, closeTopModal, closeAllModalsInStack, getOpenModalCount } = await import(`${modUrl}?t=${Date.now()}`);

        const outerEl = createFakeElement('div');
        const innerEl = createFakeElement('div');
        let outerClosed = 0;
        let innerClosed = 0;

        pushModal('settingsModal', { element: outerEl, close: () => { outerClosed += 1; popModal('settingsModal'); } });
        assert.equal(doc.body.style.overflow, 'hidden');
        assert.equal(outerEl.getAttribute('aria-hidden'), 'false');

        doc.activeElement = innerEl;
        pushModal('confirmOverlay', { element: innerEl, close: () => { innerClosed += 1; popModal('confirmOverlay'); } });
        assert.equal(getOpenModalCount(), 2);
        assert.equal(doc.body.style.overflow, 'hidden');

        // Pressing Escape / closing top only closes inner modal and preserves scroll lock
        assert.equal(closeTopModal(), true);
        assert.equal(innerClosed, 1);
        assert.equal(outerClosed, 0);
        assert.equal(doc.body.style.overflow, 'hidden');
        assert.equal(focusRestored, 0);

        // Closing outer modal restores body scroll and focus to original trigger
        assert.equal(closeTopModal(), true);
        assert.equal(outerClosed, 1);
        assert.equal(doc.body.style.overflow, '');
        assert.equal(focusRestored, 1);
        assert.equal(closeTopModal(), false);

        pushModal('a', { close: () => popModal('a') });
        pushModal('b', { close: () => popModal('b') });
        closeAllModalsInStack();
        assert.equal(getOpenModalCount(), 0);
        assert.equal(doc.body.style.overflow, '');
    } finally {
        global.document = origDoc;
    }
});

test('VirtualScroll aligns column count with CSS grid, invokes onRender, and skips unchanged ranges', async () => {
    const origDoc = global.document;
    const origWin = global.window;
    const origRO = global.ResizeObserver;
    const origRAF = global.requestAnimationFrame;
    const origCAF = global.cancelAnimationFrame;

    global.document = {
        createElement: tag => createFakeElement(tag),
        createDocumentFragment: () => createFakeElement('fragment')
    };
    global.window = { innerWidth: 1280 };
    global.ResizeObserver = class {
        observe() {}
        disconnect() {}
    };
    global.requestAnimationFrame = () => 1;
    global.cancelAnimationFrame = () => {};

    try {
        const modUrl = pathToFileURL(path.resolve(__dirname, '../frontend/modules/virtual-scroll.js')).href;
        const { createVirtualScroll } = await import(`${modUrl}?t=${Date.now()}`);

        const container = createFakeElement('div');
        let onRenderCalls = 0;
        const vs = createVirtualScroll({
            container,
            itemHeight: 140,
            bufferSize: 1,
            renderItem: item => {
                const card = createFakeElement('a');
                card.className = 'bookmark-card';
                card.textContent = item.name;
                return card;
            },
            onRender: () => {
                onRenderCalls += 1;
            }
        });

        vs.wrapper.clientWidth = 1224;
        vs.wrapper.clientHeight = 520;
        vs.updateViewport();
        assert.equal(vs.columnsCount, 6);

        const items = Array.from({ length: 120 }, (_, i) => ({ id: `id-${i}`, name: `BM ${i}` }));
        vs.setItems(items);
        assert.equal(onRenderCalls, 1);

        // Rendering again without scroll/range change should skip DOM rebuild
        vs.render();
        assert.equal(onRenderCalls, 1);

        // Narrow mobile viewport (<= 380px) uses 2 columns matching responsive CSS
        global.window.innerWidth = 375;
        vs.wrapper.clientWidth = 359;
        vs.updateViewport();
        assert.equal(vs.columnsCount, 2);
        assert.equal(onRenderCalls, 2);
    } finally {
        global.document = origDoc;
        global.window = origWin;
        global.ResizeObserver = origRO;
        global.requestAnimationFrame = origRAF;
        global.cancelAnimationFrame = origCAF;
    }
});

test('HTML includes early anti-FOUC theme script, dialog aria attributes, and zero !important in CSS', () => {
    const root = path.resolve(__dirname, '..');
    const html = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
    assert.match(html, /document\.documentElement\.setAttribute\('data-theme'/);
    assert.doesNotMatch(html, /onchange="selectAllIcons/);
    for (const id of ['engineModal', 'bookmarkModal', 'categoryModal', 'todoModal', 'settingsModal']) {
        assert.match(html, new RegExp(`id="${id}"[^>]*role="dialog"[^>]*aria-modal="true"`));
    }

    const stylesDir = path.join(root, 'frontend/styles');
    const cssFiles = [
        path.join(root, 'frontend/index.css'),
        ...fs.readdirSync(stylesDir).map(name => path.join(stylesDir, name))
    ];
    for (const file of cssFiles) {
        const content = fs.readFileSync(file, 'utf8');
        assert.equal(content.includes('!important'), false, `${path.basename(file)} should not rely on !important`);
    }
});

test('renderBookmarks updates renamed titles, reorders category sections, and removes deleted categories', async () => {
    const origDoc = global.document;
    const origWin = global.window;
    const origLS = global.localStorage;
    const origCSS = global.CSS;
    const origRAF = global.requestAnimationFrame;

    global.window = { location: { origin: 'https://bookmarks.example', protocol: 'https:' } };
    global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    global.CSS = { escape: val => String(val) };
    global.requestAnimationFrame = () => 1;
    global.document = {
        body: { style: {} },
        createElement: tag => createFakeElement(tag),
        createDocumentFragment: () => createFakeElement('fragment'),
        querySelectorAll: () => [],
        querySelector: () => null,
        getElementById: () => null
    };

    try {
        const state = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/state.js')).href);
        const domMod = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/dom.js')).href);
        const renderMod = await import(`${pathToFileURL(path.resolve(__dirname, '../frontend/modules/render.js')).href}?t=${Date.now()}`);

        const container = createFakeElement('main');
        const emptyState = createFakeElement('div');
        Object.assign(domMod.DOM, {
            bookmarksContainer: container,
            emptyState
        });

        state.setCategories([
            { id: 'c1', name: '开发工具' },
            { id: 'c2', name: '文档资料' }
        ]);
        state.setBookmarks([
            { id: 'b1', category_id: 'c1', name: 'GitHub', url: 'https://github.com' },
            { id: 'b2', category_id: 'c2', name: 'MDN', url: 'https://developer.mozilla.org' }
        ]);
        renderMod.renderBookmarks();

        assert.deepEqual(container.children.map(s => s.dataset.categoryId), ['c1', 'c2']);
        assert.equal(container.children[0].querySelector('.category-title').textContent, '开发工具');

        // Rename & reorder categories
        state.setCategories([
            { id: 'c2', name: '文档与规范' },
            { id: 'c1', name: '开发工具' }
        ]);
        renderMod.renderBookmarks();
        assert.deepEqual(container.children.map(s => s.dataset.categoryId), ['c2', 'c1']);
        assert.equal(container.children[0].querySelector('.category-title').textContent, '文档与规范');

        // Delete a category
        state.setCategories([{ id: 'c2', name: '文档与规范' }]);
        renderMod.renderBookmarks();
        assert.deepEqual(container.children.map(s => s.dataset.categoryId), ['c2']);
    } finally {
        global.document = origDoc;
        global.window = origWin;
        global.localStorage = origLS;
        global.CSS = origCSS;
        global.requestAnimationFrame = origRAF;
    }
});

test('mobile CSS avoids Safari sticky transform stacking issues and floating overlay overlap', () => {
    const root = path.resolve(__dirname, '..');
    const bookmarksCss = fs.readFileSync(path.join(root, 'frontend/styles/bookmarks.css'), 'utf8');
    const responsiveCss = fs.readFileSync(path.join(root, 'frontend/styles/responsive.css'), 'utf8');
    const searchCss = fs.readFileSync(path.join(root, 'frontend/styles/search.css'), 'utf8');

    const fadeMatch = bookmarksCss.match(/@keyframes fadeInUp\s*\{([\s\S]*?\n\})/);
    assert.ok(fadeMatch);
    assert.doesNotMatch(fadeMatch[1], /transform:/);

    const collapsedHeaderMatch = bookmarksCss.match(/\.category-section\.collapsed \.category-header\s*\{([^}]*)\}/);
    assert.ok(collapsedHeaderMatch);
    assert.doesNotMatch(collapsedHeaderMatch[1], /position:\s*relative/);

    assert.match(bookmarksCss, /\.collapse-btn svg\s*\{[^}]*pointer-events:\s*none;/);
    assert.match(bookmarksCss, /\.category-fab\s*\{[^}]*background:\s*var\(--modal-surface\);/);
    assert.match(searchCss, /\.web-search-input\s*\{[^}]*text-overflow:\s*ellipsis;/);

    const mobilePerfMatch = responsiveCss.match(/@media \(max-width: 768px\), \(hover: none\) and \(pointer: coarse\)\s*\{([\s\S]*?\n\})/);
    assert.ok(mobilePerfMatch);
    assert.doesNotMatch(mobilePerfMatch[1], /translateZ\(0\)/);
    assert.match(mobilePerfMatch[1], /\[data-wallpaper-tone="light"\]/);

    assert.match(responsiveCss, /\.back-to-top\s*\{[^}]*bottom:\s*calc\(70px \+ env\(safe-area-inset-bottom\)\);/);
});

test('collapsed categories normalize IDs and toggle reliably when tapping header row or collapse button', async () => {
    const origDoc = global.document;
    const origWin = global.window;
    const origLS = global.localStorage;
    const origCSS = global.CSS;

    const storage = new Map([['collapsedCategories', '[12]']]);
    const collapseBtn = createFakeElement('button');
    collapseBtn.className = 'collapse-btn';
    collapseBtn.dataset.category = '12';
    const titleEl = createFakeElement('h2');
    titleEl.className = 'category-title';
    const categoryHeader = createFakeElement('div');
    categoryHeader.className = 'category-header';
    const grid = createFakeElement('div');
    grid.className = 'bookmarks-grid';
    grid.style.display = 'none';
    const section = createFakeElement('section');
    section.className = 'category-section collapsed';
    section.dataset.categoryId = '12';

    for (const [node, matchMap] of [
        [collapseBtn, new Set(['.collapse-btn', '.category-header', '.category-section', 'button, a, input'])],
        [titleEl, new Set(['.category-header', '.category-section'])],
        [categoryHeader, new Set(['.category-header', '.category-section'])]
    ]) {
        node.closest = sel => (matchMap.has(sel) ? (sel === '.category-section' ? section : sel === '.category-header' ? categoryHeader : node) : null);
    }

    categoryHeader.querySelector = sel => (sel === '.collapse-btn' ? collapseBtn : null);
    section.querySelector = sel => {
        if (sel === '.bookmarks-grid') return grid;
        if (sel === '.collapse-btn') return collapseBtn;
        return null;
    };

    global.window = { location: { origin: 'https://bookmarks.example', protocol: 'https:' } };
    global.localStorage = {
        getItem: k => storage.get(k) ?? null,
        setItem: (k, v) => storage.set(k, String(v)),
        removeItem: k => storage.delete(k)
    };
    global.CSS = { escape: val => String(val) };
    global.document = {
        body: { style: {} },
        createElement: tag => createFakeElement(tag),
        querySelectorAll: () => [],
        querySelector: sel => (sel === '.category-section[data-category-id="12"]' ? section : null),
        getElementById: () => null,
        addEventListener() {}
    };

    try {
        const state = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/state.js')).href);
        const apiMod = await import(`${pathToFileURL(path.resolve(__dirname, '../frontend/modules/api.js')).href}?t=${Date.now()}`);
        const bookmarkMod = await import(`${pathToFileURL(path.resolve(__dirname, '../frontend/modules/bookmark.js')).href}?t=${Date.now()}`);

        apiMod.loadCollapsedState();
        assert.equal(state.collapsedCategories.has('12'), true);

        let prevented = 0;
        bookmarkMod.handleBookmarkClick({
            target: titleEl,
            preventDefault() { prevented += 1; },
            stopPropagation() {}
        });

        assert.equal(prevented, 1);
        assert.equal(section.classList.contains('collapsed'), false);
        assert.equal(state.collapsedCategories.has('12'), false);
        assert.equal(grid.style.display, '');
        assert.equal(collapseBtn.getAttribute('aria-expanded'), 'true');
        assert.equal(storage.get('collapsedCategories'), '[]');

        bookmarkMod.handleBookmarkClick({
            target: collapseBtn,
            preventDefault() {},
            stopPropagation() {}
        });
        assert.equal(section.classList.contains('collapsed'), true);
        assert.equal(state.collapsedCategories.has('12'), true);
        assert.equal(grid.style.display, 'none');
        assert.equal(collapseBtn.getAttribute('aria-expanded'), 'false');
    } finally {
        global.document = origDoc;
        global.window = origWin;
        global.localStorage = origLS;
        global.CSS = origCSS;
    }
});
