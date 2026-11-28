const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// 最小浏览器 stub：模块顶层只读取 window.location.origin。
globalThis.window = { location: { origin: 'http://localhost' } };
globalThis.document = { addEventListener() {} };
globalThis.localStorage = { getItem() { return null; }, setItem() {} };

const moduleUrl = pathToFileURL(path.resolve(__dirname, '../frontend/modules/command-palette.js')).href;

async function loadPalette(testName) {
    return import(`${moduleUrl}?${testName}-${Date.now()}`);
}

test('command palette exposes the four core commands', async () => {
    const { buildCommandItems } = await loadPalette('core-commands');
    const items = buildCommandItems('');
    const commands = items.filter(item => item.type === '操作').map(item => item.command);
    assert.deepEqual(commands.sort(), ['add-bookmark', 'focus-web-search', 'open-settings', 'open-todos']);
});

test('command palette query filters by title and subtitle', async () => {
    const state = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/state.js')).href);
    const { buildCommandItems } = await loadPalette('filter');
    state.setBookmarks([
        { id: 'bm-1', name: 'GitHub', url: 'https://github.com', description: '代码托管' },
        { id: 'bm-2', name: '新闻', url: 'https://news.example.com', description: '' }
    ]);
    state.setCategories([]);
    state.setEngines([]);
    try {
        const matched = buildCommandItems('github');
        assert.ok(matched.some(item => item.command === 'bookmark-bm-1'));
        assert.ok(!matched.some(item => item.command === 'bookmark-bm-2'));
        assert.ok(!matched.some(item => item.type === '操作'), '不匹配的静态命令应被过滤');
    } finally {
        state.setBookmarks([]);
    }
});

test('command palette builds bookmark, category and engine entries from live state', async () => {
    const state = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/state.js')).href);
    const { buildCommandItems } = await loadPalette('live-state');
    state.setBookmarks([{ id: 'bm-x', name: '示例', url: 'https://example.com' }]);
    state.setCategories([{ id: 'cat-x', name: '工具' }]);
    state.setEngines([{ id: 'eng-x', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' }]);
    try {
        const items = buildCommandItems('');
        assert.ok(items.some(item => item.command === 'bookmark-bm-x' && item.type === '书签'));
        assert.ok(items.some(item => item.command === 'category-cat-x' && item.type === '分类'));
        assert.ok(items.some(item => item.command === 'engine-eng-x' && item.type === '搜索'));
    } finally {
        state.setBookmarks([]);
        state.setCategories([]);
        state.setEngines([]);
    }
});
