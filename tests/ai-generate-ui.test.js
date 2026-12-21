const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function createClassList() {
    const values = new Set();
    return {
        add(...tokens) { tokens.forEach(token => values.add(token)); },
        remove(...tokens) { tokens.forEach(token => values.delete(token)); },
        toggle(token, force) {
            const next = force === undefined ? !values.has(token) : Boolean(force);
            if (next) values.add(token);
            else values.delete(token);
            return next;
        },
        contains(token) { return values.has(token); }
    };
}

test('AI generate restores buttons and keeps the backend failure visible', async () => {
    const storage = new Map([
        ['aiProvider', 'openai'],
        ['aiModel', 'gpt-6-luna']
    ]);
    global.window = { location: { origin: 'https://bookmarks.example', protocol: 'https:' } };
    global.document = {
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => []
    };
    global.localStorage = {
        getItem: key => storage.get(key) || '',
        setItem: (key, value) => storage.set(key, String(value)),
        removeItem: key => storage.delete(key)
    };

    const dom = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/dom.js')).href);
    const state = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/state.js')).href);
    const hint = { textContent: '', title: '', classList: createClassList() };
    const generateBtn = { disabled: false, setAttribute() {}, removeAttribute() {} };
    const refineBtn = { disabled: false, setAttribute() {}, removeAttribute() {} };
    Object.assign(dom.DOM, {
        bookmarkInputName: { value: 'WorkBuddy2API' },
        bookmarkInputUrl: { value: 'https://example.com/panel/' },
        bookmarkInputDesc: { value: '' },
        bookmarkInputTags: { value: '' },
        bookmarkInputCategory: { value: 'cat-1' },
        aiGenerateBtn: generateBtn,
        aiRefineBtn: refineBtn,
        aiStatusHint: hint,
        bookmarkAiActions: { style: {} },
        categoryRecommendations: null,
        categoryRecChips: null
    });
    state.setCategories([{ id: 'cat-1', name: '工作' }]);
    state.setAiStatus({
        enabled: true,
        provider: 'openai',
        model: 'gpt-5.6-luna-high-fast',
        allowClientProvider: true,
        requestTimeoutMs: 35000
    });
    state.setAiRequestInFlight(false);
    state.setAiLastActionAt(0);

    const originalFetch = global.fetch;
    let capturedRequest = null;
    global.fetch = async (url, options) => {
        capturedRequest = { url, options };
        return {
            ok: false,
            status: 504,
            headers: new Map([['content-type', 'application/json']]),
            async text() {
                return JSON.stringify({ success: false, error: 'OpenAI 网关请求超时' });
            }
        };
    };

    try {
        const bookmarkAiUrl = pathToFileURL(path.resolve(__dirname, '../frontend/modules/bookmark-ai.js')).href;
        const bookmarkAi = await import(`${bookmarkAiUrl}?generate-error-${Date.now()}`);
        await bookmarkAi.handleAiGenerate({ mode: 'default' });

        assert.ok(capturedRequest);
        assert.equal(capturedRequest.url, 'https://bookmarks.example/api/ai?action=generate');
        assert.equal(capturedRequest.options.method, 'POST');
        assert.equal(JSON.parse(capturedRequest.options.body).model, 'gpt-6-luna');
        assert.equal(hint.textContent, '生成失败：OpenAI 网关请求超时');
        assert.equal(hint.title, 'OpenAI 网关请求超时');
        assert.equal(hint.classList.contains('ai-hint-error'), true);
        assert.equal(generateBtn.disabled, false);
        assert.equal(refineBtn.disabled, false);
        assert.equal(state.aiRequestInFlight, false);
    } finally {
        global.fetch = originalFetch;
    }
});

test('AI generate sends the browser-configured timeout only when the server allows it', async () => {
    const storage = new Map([
        ['aiProvider', 'openai'],
        ['aiModel', 'gpt-6-luna'],
        ['aiTimeoutMs', '45000']
    ]);
    global.window = { location: { origin: 'https://bookmarks.example', protocol: 'https:' } };
    global.document = {
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => []
    };
    global.localStorage = {
        getItem: key => storage.get(key) || '',
        setItem: (key, value) => storage.set(key, String(value)),
        removeItem: key => storage.delete(key)
    };

    const dom = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/dom.js')).href);
    const state = await import(pathToFileURL(path.resolve(__dirname, '../frontend/modules/state.js')).href);
    const hint = { textContent: '', title: '', classList: createClassList() };
    const generateBtn = { disabled: false, setAttribute() {}, removeAttribute() {} };
    const refineBtn = { disabled: false, setAttribute() {}, removeAttribute() {} };
    Object.assign(dom.DOM, {
        bookmarkInputName: { value: 'WorkBuddy2API' },
        bookmarkInputUrl: { value: 'https://example.com/panel/' },
        bookmarkInputDesc: { value: '' },
        bookmarkInputTags: { value: '' },
        bookmarkInputCategory: { value: 'cat-1' },
        aiGenerateBtn: generateBtn,
        aiRefineBtn: refineBtn,
        aiStatusHint: hint,
        bookmarkAiActions: { style: {} },
        categoryRecommendations: null,
        categoryRecChips: null
    });
    state.setCategories([{ id: 'cat-1', name: '工作' }]);
    state.setAiStatus({
        enabled: true,
        provider: 'openai',
        model: 'gpt-6-luna',
        allowClientProvider: true,
        allowClientTimeout: true,
        requestTimeoutMs: 35000
    });
    state.setAiRequestInFlight(false);
    state.setAiLastActionAt(0);

    const originalFetch = global.fetch;
    const capturedBodies = [];
    global.fetch = async (_url, options) => {
        capturedBodies.push(JSON.parse(options.body));
        return {
            ok: true,
            status: 200,
            headers: new Map([['content-type', 'application/json']]),
            async text() {
                return JSON.stringify({ success: true, data: { tags: ['API', '控制台'], summary: '接口管理控制台。', category: '', newCategory: '' } });
            }
        };
    };

    try {
        const bookmarkAiUrl = pathToFileURL(path.resolve(__dirname, '../frontend/modules/bookmark-ai.js')).href;
        const bookmarkAi = await import(`${bookmarkAiUrl}?generate-timeout-payload-${Date.now()}`);

        state.setAiLastActionAt(0);
        await bookmarkAi.handleAiGenerate({ mode: 'default' });
        assert.equal(capturedBodies.length, 1);
        assert.equal(capturedBodies[0].model, 'gpt-6-luna');
        assert.equal(capturedBodies[0].timeoutMs, 45000);
        assert.equal(dom.DOM.bookmarkInputDesc.value, '接口管理控制台。');

        state.setAiStatus({
            enabled: true,
            provider: 'openai',
            model: 'gpt-6-luna',
            allowClientProvider: true,
            allowClientTimeout: false,
            requestTimeoutMs: 35000
        });
        state.setAiLastActionAt(0);
        await bookmarkAi.handleAiGenerate({ mode: 'default' });
        assert.equal(capturedBodies.length, 2);
        assert.equal(Object.prototype.hasOwnProperty.call(capturedBodies[1], 'timeoutMs'), false);
    } finally {
        global.fetch = originalFetch;
    }
});
